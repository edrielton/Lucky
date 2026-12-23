import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createPluginManager, loadManifest, validateManifest, hashPluginDir } from "./registry.ts";
import type {
  PluginManager,
  PluginManagerConfig,
  PluginManifest,
  PluginState,
  PluginLoadResult,
  PluginContext,
  PluginInstance,
  PluginLogger,
  PluginRegistrar,
  PluginEventBus,
  PluginPermission,
  PluginCommand,
  PluginHook,
  PluginHookName,
  PluginHookContext,
  PluginHookResult,
  PluginEvent,
  PluginResearchProvider,
  PluginSearchResult,
  PluginResourceDetails,
  PluginResourceFile,
  PluginDownloadResult,
  PluginCommandContext,
  Mode,
} from "./types.ts";
import type { Audit } from "../kernel/audit.ts";
import type { Store } from "../store.ts";
import type { ApprovalGate } from "../kernel/approval.ts";
import type { CycleManager, CycleSnapshot } from "../development/cycle-types.ts";

/** Carrega manifesto de plugin do diretório. */
export { loadManifest, validateManifest, hashPluginDir } from "./registry.ts";

/** Cria PluginManager com todas as dependências do core. */
export function createPluginManagerFromCore(
  pluginsDir: string,
  core: {
    audit: Audit;
    store: Store;
    approvalGate: ApprovalGate;
    cycleManager: CycleManager;
    workspace: string;
    home: string;
    mode: string;
  }
): PluginManager {
  return createPluginManager(
    {
      pluginsDir,
      allowHotReload: true,
      maxLoadTimeMs: 30_000,
    },
    {
      audit: core.audit,
      store: core.store,
      approvalGate: core.approvalGate,
      cycleManager: core.cycleManager,
      workspace: core.workspace,
      home: core.home,
      mode: core.mode as "plan" | "ask" | "auto",
    }
  );
}

/** Carrega plugin individual (para uso em testes ou carregamento manual). */
export async function loadPlugin(
  pluginDir: string,
  manager: PluginManager
): Promise<PluginLoadResult> {
  const manifest = loadManifest(pluginDir);
  if (!manifest || !validateManifest(manifest)) {
    return { success: false, pluginId: path.basename(pluginDir), error: "Manifesto inválido" };
  }
  return manager.loadPlugin(manifest.name);
}

/** Descobre todos os plugins disponíveis no diretório. */
export function discoverPlugins(pluginsDir: string): Array<{ dir: string; manifest: PluginManifest }> {
  if (!fs.existsSync(pluginsDir)) return [];
  const result: Array<{ dir: string; manifest: PluginManifest }> = [];

  for (const entry of fs.readdirSync(pluginsDir, { withFileTypes: true })) {
    if (entry.isDirectory() && !entry.name.startsWith(".")) {
      const dir = path.join(pluginsDir, entry.name);
      const manifest = loadManifest(dir);
      if (manifest && validateManifest(manifest)) {
        result.push({ dir, manifest });
      }
    }
  }
  return result;
}

/** Valida dependências entre plugins. */
export function validateDependencies(
  manifest: PluginManifest,
  loadedPlugins: Map<string, { manifest: PluginManifest; status: string }>
): { valid: boolean; missing: string[]; versionMismatch: string[] } {
  const missing: string[] = [];
  const versionMismatch: string[] = [];

  if (manifest.dependencies) {
    for (const [depName, depVersion] of Object.entries(manifest.dependencies)) {
      const dep = loadedPlugins.get(depName);
      if (!dep || dep.status !== "loaded") {
        missing.push(`${depName}@${depVersion}`);
        continue;
      }
      if (!semverSatisfies(dep.manifest.version, depVersion)) {
        versionMismatch.push(`${depName}: tem ${dep.manifest.version}, precisa ${depVersion}`);
      }
    }
  }

  return { valid: missing.length === 0 && versionMismatch.length === 0, missing, versionMismatch };
}

/** Cria contexto de plugin para testes. */
export function createTestPluginContext(
  pluginId: string,
  pluginDir: string,
  config: Record<string, unknown> = {},
  core?: { audit?: any; store?: any; approvalGate?: any; cycleManager?: any; workspace?: string; home?: string; mode?: string }
): PluginContext {
  const logger: PluginLogger = {
    debug: (msg, meta) => console.debug(`[${pluginId}] ${msg}`, meta ?? ""),
    info: (msg, meta) => console.info(`[${pluginId}] ${msg}`, meta ?? ""),
    warn: (msg, meta) => console.warn(`[${pluginId}] ${msg}`, meta ?? ""),
    error: (msg, meta) => console.error(`[${pluginId}] ${msg}`, meta ?? ""),
  };

  const registrar: PluginRegistrar = {
    registerTool: () => {},
    unregisterTool: () => {},
    registerCommand: () => {},
    unregisterCommand: () => {},
    registerHook: () => {},
    registerModelProvider: () => {},
    registerResearchProvider: () => {},
    declarePermission: () => {},
  };

  const eventBus: PluginEventBus = {
    emit: () => {},
    on: () => () => {},
    once: () => () => {},
  };

  const readonlyCore = core
    ? {
        agentState: {
          workspace: core.workspace ?? os.tmpdir(),
          home: core.home ?? path.join(os.tmpdir(), ".lucky"),
          mode: (core.mode ?? "ask") as Mode,
        },
        store: core.store ?? { getMission: () => undefined, listMissions: () => [], listStructuredMemory: () => [], listExperiences: () => [], listInsights: () => [] },
        audit: core.audit ?? { count: () => 0, verify: () => ({ ok: true }) },
        currentCycle: core.cycleManager ? undefined : undefined,
      }
    : {
        agentState: { workspace: os.tmpdir(), home: path.join(os.tmpdir(), ".lucky"), mode: "ask" as Mode },
        store: { getMission: () => undefined, listMissions: () => [], listStructuredMemory: () => [], listExperiences: () => [], listInsights: () => [] },
        audit: { count: () => 0, verify: () => ({ ok: true }) },
      };

  return {
    pluginId,
    pluginDir,
    config,
    logger,
    core: readonlyCore,
    registrar,
    eventBus,
  };
}

/** Verifica versão semver simplificada. */
function semverSatisfies(version: string, range: string): boolean {
  if (range === "*" || range === "") return true;
  if (range.startsWith("^")) {
    const [major] = range.slice(1).split(".").map(Number);
    const [vMajor] = version.split(".").map(Number);
    return vMajor === major;
  }
  if (range.startsWith("~")) {
    const [major, minor] = range.slice(1).split(".").map(Number);
    const [vMajor, vMinor] = version.split(".").map(Number);
    return vMajor === major && vMinor === minor;
  }
  return version === range;
}

/** Template para criar novo plugin. */
export const PLUGIN_TEMPLATE = {
  manifest: {
    name: "meu-plugin",
    version: "1.0.0",
    description: "Descrição do plugin",
    author: "Seu Nome",
    license: "MIT",
    luckyVersion: ">=0.3.0",
    main: "index.ts",
    permissions: [
      { id: "fs.read:workspace", description: "Leitura no workspace", riskLevel: "low" },
      { id: "fs.write:workspace", description: "Escrita no workspace", riskLevel: "medium", requiresApproval: true },
    ],
    tags: ["utility"],
    defaultConfig: { enabled: true },
  } satisfies PluginManifest,

  indexTs: `
import type { Tool, PluginInstance, PluginContext, PluginCommand, PluginHook } from "../plugins/types.ts";

export const tools: Tool[] = [
  {
    name: "minha_ferramenta",
    description: "Descrição da ferramenta",
    parameters: { type: "object", properties: { arg1: { type: "string" } }, required: ["arg1"] },
    risk: "read",
    permissions: ["minha_permissao:read"],
    async run(args, ctx) {
      return { ok: true, output: \`Executado com \${args.arg1}\` };
    },
  },
];

export const commands: PluginCommand[] = [
  {
    name: "meu-comando",
    description: "Descrição do comando",
    argsSchema: { type: "object", properties: { param: { type: "string" } } },
    async handler(args, ctx) {
      ctx.output(\`Comando executado: \${args.param}\`);
    },
  },
];

export const hooks = [] as PluginHook[];

export const initialize = async (context: PluginContext): Promise<void> => {
  context.logger.info("Plugin inicializado");
};

export const shutdown = async (context: PluginContext): Promise<void> => {
  context.logger.info("Plugin finalizado");
};

export const exports = {
  minhaFuncao: () => "exportado",
};
`,

  pluginJson: `{
  "name": "meu-plugin",
  "version": "1.0.0",
  "description": "Descrição do plugin",
  "author": "Seu Nome",
  "license": "MIT",
  "luckyVersion": ">=0.3.0",
  "main": "index.ts",
  "permissions": [
    { "id": "fs.read:workspace", "description": "Leitura no workspace", "riskLevel": "low" },
    { "id": "fs.write:workspace", "description": "Escrita no workspace", "riskLevel": "medium", "requiresApproval": true }
  ],
  "tags": ["utility"],
  "defaultConfig": { "enabled": true }
}`,
};

/** Cria estrutura de plugin no diretório. */
export function createPluginStructure(pluginsDir: string, pluginName: string): void {
  const pluginDir = path.join(pluginsDir, pluginName);
  fs.mkdirSync(pluginDir, { recursive: true });

  // package.json
  const packageJson = {
    name: `lucky-plugin-${pluginName}`,
    version: "1.0.0",
    description: `Lucky plugin: ${pluginName}`,
    type: "module",
    main: "index.ts",
    scripts: {
      test: "node --experimental-strip-types --test test/*.test.ts",
      typecheck: "tsc --noEmit",
    },
    devDependencies: {
      "@types/node": "^22.0.0",
      typescript: "^5.8.0",
    },
    lucky: {
      manifest: PLUGIN_TEMPLATE.manifest,
    },
  };
  fs.writeFileSync(path.join(pluginDir, "package.json"), JSON.stringify(packageJson, null, 2));

  // plugin.json (manifesto explícito)
  fs.writeFileSync(path.join(pluginDir, "plugin.json"), PLUGIN_TEMPLATE.pluginJson);

  // index.ts
  fs.writeFileSync(path.join(pluginDir, "index.ts"), PLUGIN_TEMPLATE.indexTs.trim());

  // tsconfig.json
  const tsconfig = {
    compilerOptions: {
      target: "ES2023",
      module: "nodenext",
      moduleResolution: "nodenext",
      strict: true,
      noEmit: true,
      allowImportingTsExtensions: true,
      erasableSyntaxOnly: true,
      skipLibCheck: true,
      types: ["node"],
    },
    include: ["index.ts"],
  };
  fs.writeFileSync(path.join(pluginDir, "tsconfig.json"), JSON.stringify(tsconfig, null, 2));

  // test/
  const testDir = path.join(pluginDir, "test");
  fs.mkdirSync(testDir, { recursive: true });
  fs.writeFileSync(
    path.join(testDir, "index.test.ts"),
    `import { test } from "node:test";
import assert from "node:assert/strict";

test("plugin carrega", () => {
  assert.ok(true);
});`
  );
}

/** Exporta tipos para conveniência. */
export type {
  PluginManager,
  PluginManagerConfig,
  PluginManifest,
  PluginState,
  PluginInstance,
  PluginContext,
  PluginLogger,
  PluginRegistrar,
  PluginEventBus,
  PluginPermission,
  PluginCommand,
  PluginHook,
  PluginHookName,
  PluginHookContext,
  PluginHookResult,
  PluginEvent,
  PluginResearchProvider,
  PluginSearchResult,
  PluginResourceDetails,
  PluginResourceFile,
  PluginDownloadResult,
  PluginCommandContext,
} from "./types.ts";