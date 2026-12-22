// SPDX-FileCopyrightText: 2026 Lucky Project
// SPDX-License-Identifier: MIT
// Lucky — escâner de segredos (inspirado em agente-isabella/herramientas/escanear_secretos.py).
// Impede commits/push que contenham chaves de API, tokens, senhas e outros segredos.

import fs from "node:fs";
import path from "node:path";

// --- Padrões de segredos (regex) ---
export const SECRET_PATTERNS: Array<{ name: string; re: RegExp; exemplo?: string }> = [
  { name: "chave de API genérica", re: /["']?(?:sk|pk|api[_-]?key|apikey|secret[_-]?key|access[_-]?token|auth[_-]?token)["']?\s*[:=]\s*["']?[A-Za-z0-9_\-]{20,}["']?/i, exemplo: "sk-..." },
  { name: "Google/Gemini API key", re: /AIza[0-9A-Za-z\-_]{35}/, exemplo: "AIzaSy..." },
  { name: "GitHub token", re: /gh[pousr]_[0-9a-zA-Z]{36,}/, exemplo: "ghp_..." },
  { name: "AWS access key", re: /AKIA[0-9A-Z]{16}/, exemplo: "AKIAIOSFODNN7EXAMPLE" },
  { name: "AWS secret key", re: /["']?(?:aws[_-]?secret[_-]?access[_-]?key|secret[_-]?access[_-]?key)["']?\s*[:=]\s*["']?[A-Za-z0-9/+=]{40,}["']?/i },
  { name: "Chave privada (PEM)", re: /-----BEGIN\s+(RSA\s+)?PRIVATE\s+KEY-----/ },
  { name: "Token de sessão JWT", re: new RegExp("eyJ[A-Za-z0-9_-]+\\.eyJ[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+"), exemplo: "eyJ... (JWT)" },
  { name: "Senha em conexão (URL)", re: new RegExp("(?:postgres|mysql|mongodb|redis)://[^:]+:[^@]+@", "i") },
  { name: "Senha com valor atribuído", re: new RegExp("\\b(?:senha|password|passwd)\\b\\s*[:=]\\s*[\"'][^\"']{6,}[\"']", "i") },
  { name: "Chave privada hex longa (linha sozinha)", re: new RegExp("^[\\s\\t]*[0-9a-f]{64,}[\\s\\t]*$") },
];

// --- Arquivos/extensões ignorados (nunca escaneia) ---
export const IGNORED_PATHS = [
  "node_modules/",
  ".git/",
  ".claude/",
  ".agents/",
  "dist/",
  "tmp/",
  "apalache-0.63.0/",
  "pc-extension/",
  "plugins/",
  "package-lock.json",
];

// --- Arquivos que são permitidos conter hashes longos (manifesto, integrity, skills-lock) ---
export const ALLOWED_LONG_HEX = [
  "src/security/release-manifest.ts",
  "scripts/verify-integrity.ts",
  "test/integrity.test.ts",
  "skills-lock.json",
  "docker-compose.yml",
  "scripts/scan-secrets.ts",
];

// --- Arquivos de teste (podem ter senhas de exemplo) ---
const TEST_FILE_SUFFIX = ".test.ts";

function isIgnored(relPath: string): boolean {
  return IGNORED_PATHS.some((ign) => relPath === ign || relPath.startsWith(ign));
}

function isTestFile(relPath: string): boolean {
  return relPath.endsWith(TEST_FILE_SUFFIX);
}

function isAllowedLongHex(relPath: string): boolean {
  return ALLOWED_LONG_HEX.some((a) => relPath === a);
}

export interface SecretFinding {
  file: string;
  line: number;
  match: string;
  pattern: string;
}

export function scanFile(filePath: string, relPath: string, denylist: Set<string>): SecretFinding[] {
  const findings: SecretFinding[] = [];
  try {
    const content = fs.readFileSync(filePath, "utf8");
    const lines = content.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      for (const word of denylist) {
        if (line.includes(word)) {
          findings.push({ file: relPath, line: i + 1, match: word, pattern: "denylist" });
        }
      }
      // Pula arquivos de teste para todos os padrões de segredo (exemplos de teste são esperados)
      if (isTestFile(relPath)) continue;
      for (const pat of SECRET_PATTERNS) {
        const m = line.match(pat.re);
        if (m) {
          if (pat.name === "Chave privada hex longa (linha sozinha)" && isAllowedLongHex(relPath)) continue;
          // scripts/scan-secrets.ts contém o exemplo AKIA... na própria documentação do regex
          if (relPath === "scripts/scan-secrets.ts" && pat.name === "AWS access key") continue;
          findings.push({ file: relPath, line: i + 1, match: m[0].slice(0, 80), pattern: pat.name });
        }
      }
    }
  } catch {
    // Ignora arquivos binários ou ilegíveis
  }
  return findings;
}

export function walkDir(dir: string, relBase: string, denylist: Set<string>): SecretFinding[] {
  const findings: SecretFinding[] = [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return findings;
  }
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    const relPath = relBase ? path.join(relBase, entry.name) : entry.name;
    if (isIgnored(relPath)) continue;
    if (entry.isDirectory()) {
      findings.push(...walkDir(fullPath, relPath, denylist));
    } else if (entry.isFile()) {
      findings.push(...scanFile(fullPath, relPath, denylist));
    }
  }
  return findings;
}

export function scanSecrets(target = ".", denylistFile?: string): SecretFinding[] {
  const absTarget = path.resolve(target);
  const denylist = new Set<string>();
  if (denylistFile) {
    try {
      const content = fs.readFileSync(denylistFile, "utf8");
      for (const line of content.split("\n")) {
        const w = line.trim();
        if (w && !w.startsWith("#")) denylist.add(w);
      }
    } catch {
      // ignora denylist ausente
    }
  }
  return walkDir(absTarget, "", denylist);
}

// --- CLI (só roda quando executado diretamente) ---
if (import.meta.main) {
  const args = process.argv.slice(2);
  let target = ".";
  let denylistFile: string | undefined;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--denylist" && i + 1 < args.length) {
      denylistFile = args[++i];
    } else if (!args[i].startsWith("--")) {
      target = args[i];
    }
  }

  const findings = scanSecrets(target, denylistFile);

  if (findings.length === 0) {
    console.log("Escâner de segredos: OK (nenhum segredo encontrado).");
    process.exit(0);
  }

  console.error("⚠️  SEGREDOS ENCONTRADOS — commit/bloqueado:");
  for (const f of findings) {
    console.error(`  ${f.file}:${f.line}  [${f.pattern}]  ${f.match}`);
  }
  console.error(`\nTotal: ${findings.length} achado(s). Remova os segredos antes de continuar.`);
  console.error("Dica: use `npx wrangler secret put` (Cloudflare) ou variáveis de ambiente, nunca arquivos versionados.");
  process.exit(1);
}
