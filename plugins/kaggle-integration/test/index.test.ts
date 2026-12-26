import assert from "node:assert/strict";
import test from "node:test";
import {
  manifest,
  tools,
  commands,
  hooks,
  exports,
  initialize,
  shutdown,
  sanitizeError,
  SecurityPolicy,
  DEFAULT_RESEARCH_LIMITS,
} from "../index.ts";
import type { PluginManifest, PluginPermission, Tool, PluginCommand, PluginHook } from "../../../src/plugins/types.ts";

// Registrar simulado para testar initialize
function makeRegistrar() {
  const declared: PluginPermission[] = [];
  const registered: Tool[] = [];
  const registeredCommands: PluginCommand[] = [];
  const registeredHooks: PluginHook[] = [];
  return {
    declarePermission: (p: PluginPermission) => declared.push(p),
    registerTool: (t: Tool) => registered.push(t),
    registerCommand: (c: PluginCommand) => registeredCommands.push(c),
    registerHook: (h: PluginHook) => registeredHooks.push(h),
    declared,
    registered,
    registeredCommands,
    registeredHooks,
  };
}

function makeContext(overrides: Record<string, unknown> = {}) {
  const registrar = makeRegistrar();
  return {
    pluginId: "kaggle-integration",
    pluginDir: "/tmp/lucky-plugin-kaggle-integration",
    config: { ...manifest.defaultConfig, ...overrides },
    logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    core: {
      agentState: {
        workspace: "/tmp/lucky-workspace",
        home: "/tmp/lucky-home",
        mode: "ask",
      },
      store: {
        getMission: () => undefined,
        listMissions: () => [],
        listStructuredMemory: () => [],
        listExperiences: () => [],
        listInsights: () => [],
      },
      audit: { count: () => 0, verify: () => ({ ok: true }) },
    },
    registrar,
    eventBus: { emit: () => {}, on: () => () => {}, once: () => () => {} },
    get registrarMock() { return registrar; },
  };
}

test("index: manifesto é exportado e tem campos obrigatórios", () => {
  assert.equal(manifest.name, "kaggle-integration");
  assert.equal(manifest.version, "1.0.0");
  assert.equal(manifest.luckyVersion, ">=0.4.0");
  assert.equal(manifest.main, "index.ts");
  assert.ok(Array.isArray(manifest.permissions));
  assert.ok(manifest.permissions.length > 0);
  for (const perm of manifest.permissions) {
    assert.ok(perm.id);
    assert.ok(perm.description);
    assert.ok(["low", "medium", "high", "critical"].includes(perm.riskLevel));
  }
});

test("index: manifesto declara permissões com requiresApproval para escrita", () => {
  const writePerms = manifest.permissions?.filter((p) => p.requiresApproval === true) ?? [];
  assert.ok(writePerms.length > 0, "deve haver permissões que exigem aprovação");
  for (const p of writePerms) {
    assert.ok(["kaggle.download:dataset", "kaggle.download:update", "kaggle.notebook:create", "kaggle.notebook:version", "kaggle.notebook:execute", "kaggle.competition:submit"].includes(p.id));
  }
  const readPerms = manifest.permissions?.filter((p) => p.requiresApproval !== true) ?? [];
  for (const p of readPerms) {
    assert.ok(p.riskLevel === "low");
  }
});

test("index: ferramentas são exportadas e têm tipo read", () => {
  assert.ok(Array.isArray(tools));
  assert.ok(tools.length >= 5);
  const names = tools.map((t) => t.name);
  assert.ok(names.includes("kaggle.search.datasets"));
  assert.ok(names.includes("kaggle.search.models"));
  assert.ok(names.includes("kaggle.search.notebooks"));
  assert.ok(names.includes("kaggle.search.competitions"));
  assert.ok(names.includes("kaggle.credentials.inspect"));
  assert.ok(names.includes("kaggle.cli.ping"));
  for (const tool of tools) {
    assert.equal(tool.risk, "read");
    assert.ok(Array.isArray(tool.permissions));
  }
});

test("index: comandos e hooks estão vazios na FASE 1", () => {
  assert.equal(commands.length, 0);
  assert.equal(hooks.length, 0);
});

test("index: exports contém manifesto, ferramentas, política e utilitários", () => {
  assert.equal(exports.manifest, manifest);
  assert.equal(exports.tools, tools);
  assert.equal(exports.SecurityPolicy, SecurityPolicy);
  assert.equal(exports.DEFAULT_RESEARCH_LIMITS, DEFAULT_RESEARCH_LIMITS);
  assert.equal(typeof exports.sanitizeError, "function");
  assert.equal(typeof exports.CredentialManager, "function");
  assert.equal(typeof exports.KaggleClient, "function");
  assert.equal(typeof exports.SpawnKaggleRunner, "function");
});

test("index: initialize declara todas as permissões e captura config", async () => {
  const ctx = makeContext() as any;
  await initialize(ctx);
  const reg = ctx.registrarMock;
  assert.equal(reg.declared.length, manifest.permissions?.length);
  for (const perm of manifest.permissions ?? []) {
    assert.ok(reg.declared.some((p: { id: string }) => p.id === perm.id), `permissão ${perm.id} declarada`);
  }
  // Ferramentas são registradas pelo Plugin Manager loader, não por initialize.
  // Aqui verificamos que o pluginConfig foi capturado.
  assert.equal(ctx.config.kaggleCliPath, (manifest.defaultConfig as Record<string, unknown>).kaggleCliPath);
  assert.equal(reg.registeredCommands.length, 0);
  assert.equal(reg.registeredHooks.length, 0);
});

test("index: shutdown não lança exceção", async () => {
  const ctx = makeContext() as any;
  await assert.doesNotReject(() => shutdown(ctx));
});

test("index: ferramentas não expõem credenciais nos retornos", async () => {
  const ctx = makeContext({ kaggleCliPath: "/tmp/inexistente-kaggle" }) as any;
  // credentials.inspect não deve conter segredos
  const inspectTool = tools.find((t) => t.name === "kaggle.credentials.inspect")!;
  const result = await inspectTool.run({}, ctx.core.agentState);
  const output = result.output;
  assert.equal(output.includes("KAGGLE_API_TOKEN"), false);
  assert.equal(output.includes("KAGGLE_KEY"), false);
  assert.equal(output.includes("KAGGLE_USERNAME"), false);
  assert.ok(output.includes("configured") || output.includes("source") || output.includes("secure"));
});

test("index: ping retorna ok=false quando CLI não está instalada", async () => {
  const ctx = makeContext({ kaggleCliPath: "/tmp/inexistente-kaggle-cli" }) as any;
  const pingTool = tools.find((t) => t.name === "kaggle.cli.ping")!;
  const result = await pingTool.run({}, ctx.core.agentState);
  assert.equal(result.ok, false);
  assert.ok(result.output.includes("inacessível"));
});

test("index: sanitizeError remove segredos comuns", () => {
  const result = sanitizeError("erro KAGGLE_KEY=meu-secreto aqui");
  assert.equal(result.includes("meu-secreto"), false);
  assert.ok(result.includes("[REDACTED]"));
});

test("index: DEFAULT_RESEARCH_LIMITS tem limites definidos", () => {
  assert.ok(DEFAULT_RESEARCH_LIMITS.maxResults > 0);
  assert.ok(DEFAULT_RESEARCH_LIMITS.maxDownloadBytes > 0);
  assert.ok(DEFAULT_RESEARCH_LIMITS.processTimeoutMs > 0);
});
