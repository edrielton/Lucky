/**
 * Ponto de entrada do plugin kaggle-integration (FASE 1 — Infraestrutura).
 *
 * Expõe ferramentas somente-leitura para pesquisa e inspeção de credenciais,
 * declarando todas as permissões do plugin. Operações de gravação/remota
 * (download, notebook, competição) são implementadas nas fases subsequentes.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Tool, ToolContext, ToolResult, PluginManifest, PluginPermission, PluginContext, PluginRegistrar, PluginCommand } from "../../src/plugins/types.ts";
import { SpawnKaggleRunner, KaggleClient, type KaggleCommandResult } from "./cli-adapter.ts";
import { CredentialManager, type AuthenticationStatus } from "./credentials.ts";
import { SecurityPolicy, DEFAULT_RESEARCH_LIMITS, sanitizeError, type ResearchLimits } from "./policy.ts";

export { DEFAULT_RESEARCH_LIMITS, SecurityPolicy, sanitizeError };
export type { ResearchLimits };

/** Caminho padrão do binário Kaggle CLI 2.2.6. */
const DEFAULT_KAGGLE_CLI_PATH = "~/Lucky/.venv-kaggle/bin/kaggle";

/** Expande ~ para o diretório home do usuário. */
export function expandHome(p: string): string {
  if (p.startsWith("~/") || p === "~") {
    const home = os.homedir();
    return p === "~" ? home : path.join(home, p.slice(2));
  }
  return p;
}

/** Constrói o ambiente de processo restrito para a CLI Kaggle. */
export function buildEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { PYTHONIOENCODING: "utf-8" };
  const allowlist = [
    "PATH", "HOME", "USERPROFILE", "SYSTEMROOT", "COMSPEC", "PATHEXT", "TEMP", "TMP",
    "SSL_CERT_FILE", "SSL_CERT_DIR", "REQUESTS_CA_BUNDLE", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY",
    "KAGGLE_API_TOKEN", "KAGGLE_USERNAME", "KAGGLE_KEY", "KAGGLE_CONFIG_DIR",
  ];
  for (const key of allowlist) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  return env;
}

/** Manifesto do plugin (deve casar com plugin.json). */
export const manifest: PluginManifest = {
  name: "kaggle-integration",
  version: "1.0.0",
  description: "Integração com Kaggle CLI 2.2.6 para pesquisa, datasets, notebooks e competições",
  author: "Lucky Team",
  license: "MIT",
  luckyVersion: ">=0.4.0",
  main: "index.ts",
  permissions: [
    { id: "kaggle.search:datasets", description: "Pesquisar e listar datasets públicos", riskLevel: "low" },
    { id: "kaggle.search:models", description: "Pesquisar e listar modelos públicos", riskLevel: "low" },
    { id: "kaggle.search:notebooks", description: "Pesquisar e listar notebooks públicos", riskLevel: "low" },
    { id: "kaggle.search:competitions", description: "Consultar competições públicas", riskLevel: "low" },
    { id: "kaggle.download:dataset", description: "Baixar arquivo de dataset para diretório isolado", riskLevel: "medium", requiresApproval: true },
    { id: "kaggle.download:update", description: "Atualizar dataset existente (re-download com force)", riskLevel: "medium", requiresApproval: true },
    { id: "kaggle.notebook:create", description: "Criar novo notebook no Kaggle", riskLevel: "high", requiresApproval: true },
    { id: "kaggle.notebook:version", description: "Versionar notebook existente (push de nova versão)", riskLevel: "high", requiresApproval: true },
    { id: "kaggle.notebook:execute", description: "Executar notebook remotamente no Kaggle", riskLevel: "high", requiresApproval: true },
    { id: "kaggle.competition:submit", description: "Enviar submissão a competição (arquivo ou kernel)", riskLevel: "high", requiresApproval: true },
    { id: "kaggle.monitor:execution", description: "Monitorar execução e coletar resultados (somente leitura)", riskLevel: "low" },
    { id: "kaggle.credentials:inspect", description: "Verificar se credenciais Kaggle estão configuradas (sem expor valores)", riskLevel: "low" },
  ],
  tags: ["kaggle", "datasets", "notebooks", "competitions", "ml"],
  defaultConfig: {
    enabled: true,
    kaggleCliPath: DEFAULT_KAGGLE_CLI_PATH,
    quarantineDir: "./plugins/kaggle-integration/quarantine",
    maxDownloadBytes: 26214400,
    maxCsvBytes: 2097152,
    processTimeoutMs: 30000,
    maxOutputBytes: 1048576,
    maxResults: 20,
  },
};

/** Estado capturado no initialize (configuração do plugin). */
let pluginConfig: Record<string, unknown> = { ...manifest.defaultConfig };
let pluginWorkspace: string = os.tmpdir();

/** Injeção de dependência para testes: substitui SpawnKaggleRunner quando definido.
 *
 * NOTA: Este é um mecanismo exclusivo para testes. NÃO faz parte da API pública
 * do plugin (não está no objeto `exports` retornado por getPluginExports()).
 * É um named export com prefixo `__` por convenção de uso interno/testes apenas.
 */
let _runnerForTest: typeof SpawnKaggleRunner | null = null;

/** Sobrescreve o runner usado pelas ferramentas (apenas para testes). */
export function __setRunnerForTest(runner: typeof SpawnKaggleRunner | null): void {
  _runnerForTest = runner;
}

/** Resolve o runner a ser usado (injeção de teste ou SpawnKaggleRunner real). */
function resolveRunner(cliPath: string): SpawnKaggleRunner {
  return new (_runnerForTest ?? SpawnKaggleRunner)(cliPath);
}

/** Ferramentas expostas pelo plugin (FASE 1: somente leitura). */
export const tools: Tool[] = [
  {
    name: "kaggle.search.datasets",
    description: "Pesquisa datasets públicos no Kaggle",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Termo de busca" },
        limit: { type: "number", description: "Máximo de resultados (padrão 20, máximo 200)" },
      },
      required: ["query"],
    },
    risk: "read",
    permissions: ["kaggle.search:datasets"],
    async run(args: Record<string, unknown>, _ctx: ToolContext): Promise<ToolResult> {
      const policy = new SecurityPolicy();
      const query = policy.validateQuery(String(args.query ?? ""));
      const limit = Math.min(Math.max(Number(args.limit ?? 20), 1), 200);
      const cliPath = expandHome(String(pluginConfig.kaggleCliPath ?? DEFAULT_KAGGLE_CLI_PATH));
      const client = new KaggleClient({
        runner: resolveRunner(cliPath),
        cwd: pluginWorkspace,
        env: buildEnv(),
      });
      const result = await client.execute(["datasets", "list", "-s", query, "--page-size", String(limit), "--format", "json"]);
      return { ok: true, output: result.stdout };
    },
  },
  {
    name: "kaggle.search.models",
    description: "Pesquisa modelos públicos no Kaggle",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Termo de busca" },
        limit: { type: "number", description: "Máximo de resultados (padrão 20, máximo 200)" },
      },
      required: ["query"],
    },
    risk: "read",
    permissions: ["kaggle.search:models"],
    async run(args: Record<string, unknown>, _ctx: ToolContext): Promise<ToolResult> {
      const policy = new SecurityPolicy();
      const query = policy.validateQuery(String(args.query ?? ""));
      const limit = Math.min(Math.max(Number(args.limit ?? 20), 1), 200);
      const cliPath = expandHome(String(pluginConfig.kaggleCliPath ?? DEFAULT_KAGGLE_CLI_PATH));
      const client = new KaggleClient({
        runner: resolveRunner(cliPath),
        cwd: pluginWorkspace,
        env: buildEnv(),
      });
      const result = await client.execute(["models", "list", "-s", query, "--page-size", String(limit), "--format", "json"]);
      return { ok: true, output: result.stdout };
    },
  },
  {
    name: "kaggle.search.notebooks",
    description: "Pesquisa notebooks públicos no Kaggle",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Termo de busca" },
        limit: { type: "number", description: "Máximo de resultados (padrão 20, máximo 200)" },
      },
      required: ["query"],
    },
    risk: "read",
    permissions: ["kaggle.search:notebooks"],
    async run(args: Record<string, unknown>, _ctx: ToolContext): Promise<ToolResult> {
      const policy = new SecurityPolicy();
      const query = policy.validateQuery(String(args.query ?? ""));
      const limit = Math.min(Math.max(Number(args.limit ?? 20), 1), 200);
      const cliPath = expandHome(String(pluginConfig.kaggleCliPath ?? DEFAULT_KAGGLE_CLI_PATH));
      const client = new KaggleClient({
        runner: resolveRunner(cliPath),
        cwd: pluginWorkspace,
        env: buildEnv(),
      });
      const result = await client.execute(["kernels", "list", "-s", query, "--page-size", String(limit), "--format", "json"]);
      return { ok: true, output: result.stdout };
    },
  },
  {
    name: "kaggle.search.competitions",
    description: "Consulta competições públicas no Kaggle",
    parameters: {
      type: "object",
      properties: {
        search: { type: "string", description: "Termo de busca" },
        limit: { type: "number", description: "Máximo de resultados (padrão 20, máximo 200)" },
      },
      required: [],
    },
    risk: "read",
    permissions: ["kaggle.search:competitions"],
    async run(args: Record<string, unknown>, _ctx: ToolContext): Promise<ToolResult> {
      const policy = new SecurityPolicy();
      const search = args.search ? policy.validateQuery(String(args.search)) : "";
      const limit = Math.min(Math.max(Number(args.limit ?? 20), 1), 200);
      const cliPath = expandHome(String(pluginConfig.kaggleCliPath ?? DEFAULT_KAGGLE_CLI_PATH));
      const client = new KaggleClient({
        runner: resolveRunner(cliPath),
        cwd: pluginWorkspace,
        env: buildEnv(),
      });
      const argsList: string[] = ["competitions", "list", "--page-size", String(limit), "--format", "json"];
      if (search) argsList.splice(2, 0, "-s", search);
      const result = await client.execute(argsList);
      return { ok: true, output: result.stdout };
    },
  },
  {
    name: "kaggle.credentials.inspect",
    description: "Verifica se credenciais Kaggle estão configuradas (sem expor valores)",
    parameters: { type: "object", properties: {}, required: [] },
    risk: "read",
    permissions: ["kaggle.credentials:inspect"],
    async run(_args: Record<string, unknown>, _ctx: ToolContext): Promise<ToolResult> {
      const authenticate = async () => {
        const cliPath = expandHome(String(pluginConfig.kaggleCliPath ?? DEFAULT_KAGGLE_CLI_PATH));
        const client = new KaggleClient({
          runner: resolveRunner(cliPath),
          cwd: pluginWorkspace,
          env: buildEnv(),
        });
        await client.execute(["datasets", "list", "--mine", "--page-size", "1", "--format", "json"]);
      };
      const manager = new CredentialManager(authenticate, {
        env: buildEnv(),
        fileProbe: (file) => probeFile(file),
      });
      const inspection = manager.inspect();
      return { ok: true, output: JSON.stringify({ configured: inspection.configured, source: inspection.source, secure: inspection.secure }) };
    },
  },
  {
    name: "kaggle.cli.ping",
    description: "Verifica se o binário da Kaggle CLI 2.2.6 é acessível (não autentica)",
    parameters: { type: "object", properties: {}, required: [] },
    risk: "read",
    permissions: ["kaggle.credentials:inspect"],
    async run(_args: Record<string, unknown>, _ctx: ToolContext): Promise<ToolResult> {
      const cliPath = expandHome(String(pluginConfig.kaggleCliPath ?? DEFAULT_KAGGLE_CLI_PATH));
      const client = new KaggleClient({
        runner: resolveRunner(cliPath),
        cwd: pluginWorkspace,
        env: buildEnv(),
      });
      const ok = await client.ping();
      return { ok, output: ok ? "CLI Kaggle acessível" : "CLI Kaggle inacessível" };
    },
  },
];

/** Comandos CLI expostos pelo plugin (FASE 1: nenhum comando de gravação ainda). */
export const commands: PluginCommand[] = [];

/** Hooks do plugin (nenhum na FASE 1). */
export const hooks: never[] = [];

/** Exportações do plugin. */
export const exports = {
  manifest,
  tools,
  SecurityPolicy,
  DEFAULT_RESEARCH_LIMITS,
  sanitizeError,
  CredentialManager,
  KaggleClient,
  SpawnKaggleRunner,
};

/** Inicializa o plugin. */
export async function initialize(context: PluginContext): Promise<void> {
  const registrar: PluginRegistrar = context.registrar;

  // Captura configuração e workspace para uso nas ferramentas
  pluginConfig = { ...manifest.defaultConfig, ...context.config };
  pluginWorkspace = context.core.agentState.workspace;

  // Declara todas as permissões do manifesto
  for (const perm of manifest.permissions ?? []) {
    registrar.declarePermission(perm);
  }

  // Nota: as ferramentas já foram registradas pelo Plugin Manager loader
  // antes de initialize ser chamado. Não registramos novamente aqui para
  // evitar erro "Ferramenta já registrada".

  context.logger.info("Plugin kaggle-integration inicializado (FASE 1 — infraestrutura)");
}

/** Finaliza o plugin. */
export async function shutdown(_context: PluginContext): Promise<void> {
  // Nada a limpar na FASE 1
}

/** Sonda um arquivo de credencial sem ler seu conteúdo. */
export function probeFile(file: string): { exists: boolean; mode: number | null; symbolicLink: boolean } {
  try {
    const stat = fs.lstatSync(file);
    return { exists: true, mode: stat.mode & 0o777, symbolicLink: stat.isSymbolicLink() };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { exists: false, mode: null, symbolicLink: false };
    }
    throw error;
  }
}
