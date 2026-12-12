import fs from "node:fs";
import path from "node:path";
import type { Decision, Mode, Tool } from "../types.ts";

const SHELL_META = /[;&|<>`$\n\r]/;

// Allow-list padrão de comandos permitidos (exatos, sem argumentos variáveis)
const DEFAULT_ALLOWED_COMMANDS = [
  "git status",
  "git diff",
  "git log --oneline -20",
  "git log --oneline -10",
  "git log --oneline -5",
  "git log --oneline",
  "npm test",
  "npm run typecheck",
  "npm run qa",
  "npm run selftest",
  "node --version",
  "npm --version",
];

// Carrega allow-list de LUCKY_ALLOWED_COMMANDS (newline-separated) ou usa padrão
function loadAllowedCommands(): Set<string> {
  const env = process.env.LUCKY_ALLOWED_COMMANDS;
  if (env && env.trim()) {
    const custom = env.split(/\r?\n/).map(c => c.trim()).filter(c => c.length > 0);
    if (custom.length > 0) return new Set(custom);
  }
  return new Set(DEFAULT_ALLOWED_COMMANDS);
}

const ALLOWED_COMMANDS = loadAllowedCommands();

// Arquivos sensíveis bloqueados para leitura
const BLOCKED_READ = [
  /^\.env($|\.)/,
  /^id_rsa$/,
  /^id_ed25519$/,
  /\.pem$/,
  /\.key$/,
  /\.crt$/,
  /\.p12$/,
  /\.pfx$/,
  /\.kdbx$/,
];

function isBlockedRead(relativePath: string): boolean {
  const basename = path.basename(relativePath);
  return BLOCKED_READ.some((pattern) => pattern.test(basename));
}

/** Resolve um caminho garantindo que ele fica dentro do workspace (inclusive via symlink). */
export function resolveInside(workspace: string, p: string): string {
  const root = fs.realpathSync(workspace);
  const target = path.resolve(root, p);
  let probe = target;
  while (!fs.existsSync(probe)) probe = path.dirname(probe);
  const real = path.join(fs.realpathSync(probe), path.relative(probe, target));
  const rel = path.relative(root, real);
  if (rel.startsWith("..") || path.isAbsolute(rel)) throw new Error(`Caminho fora do workspace: ${p}`);
  return real;
}

export function decideCommand(cmd: string): Decision {
  const c = cmd.trim();
  if (!c) return { action: "deny", reason: "Comando vazio" };
  if (c.includes("\0")) return { action: "deny", reason: "Caractere NUL não permitido" };
  if (SHELL_META.test(c)) return { action: "deny", reason: "Metacaracteres de shell não são permitidos" };
  if (ALLOWED_COMMANDS.has(c)) return { action: "allow" };
  return { action: "ask", reason: "Comando não está na lista de permitidos" };
}

/** Decisão determinística: não depende do que o modelo "prometeu". */
export function decide(tool: Tool, args: Record<string, unknown>, mode: Mode, workspace: string): Decision {
  try {
    if (tool.name === "read_file" || tool.name === "write_file") resolveInside(workspace, String(args.path ?? ""));
    if (tool.name === "list_dir") resolveInside(workspace, String(args.path ?? "."));
  } catch (e) {
    return { action: "deny", reason: (e as Error).message };
  }
  if (tool.name === "read_file") {
    const relativePath = String(args.path ?? "");
    const fullPath = path.resolve(workspace, relativePath);
    const rel = path.relative(workspace, fullPath);
    if (!rel.startsWith("..") && isBlockedRead(rel)) {
      return { action: "deny", reason: `Leitura de arquivo sensível bloqueada: ${rel}` };
    }
  }
  if (tool.name === "run_command") {
    const c = decideCommand(String(args.command ?? ""));
    if (c.action !== "ask") return c;
  } else if (tool.risk === "read") {
    return { action: "allow" };
  }
  if (mode === "plan") return { action: "deny", reason: "Modo plan: somente leitura" };
  if (tool.risk === "write_reversible" && mode === "auto") return { action: "allow" };
  return { action: "ask", reason: `${tool.name} (${tool.risk})` };
}
