import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import {
  createPluginManager,
  loadManifest,
  validateManifest,
} from "../../../src/plugins/registry.ts";
import type { Audit } from "../../../src/kernel/audit.ts";
import type { Store } from "../../../src/store.ts";
import type { ApprovalGate } from "../../../src/kernel/approval.ts";
import type { CycleManager } from "../../../src/development/cycle-types.ts";

// ============================================================
// Mocks de dependências do core (não inicializam serviços reais)
// ============================================================

function makeMockAudit(): Audit {
  return {
    count: () => 0,
    verify: () => ({ ok: true }),
    log: () => {},
  } as unknown as Audit;
}

function makeMockStore(): Store {
  return {
    getMission: () => undefined,
    listMissions: () => [],
    listStructuredMemory: () => [],
    listExperiences: () => [],
    listInsights: () => [],
    // Campos adicionais que podem ser exigidos pelo tipo Store
    setMission: () => {},
    addStructuredMemory: () => {},
    addExperience: () => {},
    addInsight: () => {},
    getCriteria: () => [],
    getCriterion: () => undefined,
    setCriterion: () => {},
  } as unknown as Store;
}

function makeMockApprovalGate(): ApprovalGate {
  return {
    request: async () => true,
    consume: () => true,
    actionHash: () => "mock-hash",
  } as unknown as ApprovalGate;
}

function makeMockCycleManager(): CycleManager {
  return {
    getCurrentCycle: () => undefined,
    listCycles: () => [],
    createCycle: async () => undefined,
    transitionCycle: async () => undefined,
    completeCycle: async () => undefined,
  } as unknown as CycleManager;
}

// ============================================================
// Testes de integração com Plugin Manager real
// ============================================================

const PLUGIN_DIR = path.resolve("../../plugins/kaggle-integration");

test("plugin-manager: descobre o plugin kaggle-integration no diretório de plugins", () => {
  const manifest = loadManifest(PLUGIN_DIR);
  assert.ok(manifest, "manifesto deve ser carregável");
  assert.equal(manifest.name, "kaggle-integration");
  assert.equal(manifest.version, "1.0.0");
  assert.equal(manifest.main, "index.ts");
});

test("plugin-manager: manifesto é válido segundo validateManifest", () => {
  const manifest = loadManifest(PLUGIN_DIR);
  assert.ok(manifest);
  assert.ok(validateManifest(manifest), "manifesto deve passar na validação");
});

test("plugin-manager: lê permissões do manifesto incluindo requiresApproval", () => {
  const manifest = loadManifest(PLUGIN_DIR);
  assert.ok(manifest);
  assert.ok(Array.isArray(manifest.permissions));
  const writePerms = manifest.permissions?.filter((p) => p.requiresApproval === true) ?? [];
  assert.ok(writePerms.length > 0, "deve haver permissões que exigem aprovação");
  for (const p of writePerms) {
    assert.ok([
      "kaggle.download:dataset",
      "kaggle.download:update",
      "kaggle.notebook:create",
      "kaggle.notebook:version",
      "kaggle.notebook:execute",
      "kaggle.competition:submit",
    ].includes(p.id));
  }
});

test("plugin-manager: carrega o plugin via PluginManager real e registra ferramentas e permissões", async () => {
  const manager = createPluginManager(
    { pluginsDir: "../../plugins", allowHotReload: false, maxLoadTimeMs: 30_000 },
    {
      audit: makeMockAudit(),
      store: makeMockStore(),
      approvalGate: makeMockApprovalGate(),
      cycleManager: makeMockCycleManager(),
      workspace: "/tmp/lucky-workspace",
      home: "/tmp/lucky-home",
      mode: "ask",
    }
  );

  const result = await manager.loadPlugin("kaggle-integration");
  assert.equal(result.success, true, `plugin deve carregar com sucesso: ${result.error}`);

  const state = manager.getPluginState("kaggle-integration");
  assert.ok(state, "estado do plugin deve existir");
  assert.equal(state.status, "loaded", "plugin deve estar carregado");
  assert.ok(state.instance, "instância do plugin deve existir");

  // Verifica que a inicialização foi chamada (logger info seria emitido, mas não verificável aqui)
  // Verifica que as ferramentas foram registradas via exports
  const exports = manager.getPluginExports<{ manifest: unknown; tools: unknown }>("kaggle-integration");
  assert.ok(exports, "exportações do plugin devem estar disponíveis");
  assert.ok(Array.isArray((exports as { tools: unknown[] }).tools), "ferramentas devem ser exportadas");
  const tools = (exports as { tools: unknown[] }).tools as Array<{ name: string; permissions: string[] }>;
  assert.ok(tools.length >= 5, "deve haver pelo menos 5 ferramentas registradas");
  const names = tools.map((t) => t.name);
  assert.ok(names.includes("kaggle.search.datasets"));
  assert.ok(names.includes("kaggle.search.models"));
  assert.ok(names.includes("kaggle.search.notebooks"));
  assert.ok(names.includes("kaggle.search.competitions"));
  assert.ok(names.includes("kaggle.credentials.inspect"));

  // Verifica que as permissões foram declaradas (via manifesto carregado)
  assert.ok((exports as { manifest: unknown }).manifest, "manifesto deve estar nas exportações");
});

test("plugin-manager: encerra o plugin sem exceção", async () => {
  const manager = createPluginManager(
    { pluginsDir: "../../plugins", allowHotReload: false, maxLoadTimeMs: 30_000 },
    {
      audit: makeMockAudit(),
      store: makeMockStore(),
      approvalGate: makeMockApprovalGate(),
      cycleManager: makeMockCycleManager(),
      workspace: "/tmp/lucky-workspace",
      home: "/tmp/lucky-home",
      mode: "ask",
    }
  );

  const loadResult = await manager.loadPlugin("kaggle-integration");
  assert.equal(loadResult.success, true);

  await assert.doesNotReject(() => manager.unloadPlugin("kaggle-integration"));

  const state = manager.getPluginState("kaggle-integration");
  assert.equal(state, undefined, "plugin deve ser descarregado após unload");
});

test("plugin-manager: listPlugins inclui o kaggle-integration após carregamento", async () => {
  const manager = createPluginManager(
    { pluginsDir: "../../plugins", allowHotReload: false, maxLoadTimeMs: 30_000 },
    {
      audit: makeMockAudit(),
      store: makeMockStore(),
      approvalGate: makeMockApprovalGate(),
      cycleManager: makeMockCycleManager(),
      workspace: "/tmp/lucky-workspace",
      home: "/tmp/lucky-home",
      mode: "ask",
    }
  );

  const loadResult = await manager.loadPlugin("kaggle-integration");
  assert.equal(loadResult.success, true, `load deve falhar: ${loadResult.error}`);
  const plugins = manager.listPlugins();
  const kaggle = plugins.find((p) => p.manifest.name === "kaggle-integration");
  assert.ok(kaggle, "kaggle-integration deve aparecer na lista de plugins");
  assert.equal(kaggle.status, "loaded");
});

test("plugin-manager: plugin não encontrado retorna erro adequado", async () => {
  const manager = createPluginManager(
    { pluginsDir: "../../plugins", allowHotReload: false, maxLoadTimeMs: 30_000 },
    {
      audit: makeMockAudit(),
      store: makeMockStore(),
      approvalGate: makeMockApprovalGate(),
      cycleManager: makeMockCycleManager(),
      workspace: "/tmp/lucky-workspace",
      home: "/tmp/lucky-home",
      mode: "ask",
    }
  );

  const result = await manager.loadPlugin("plugin-inexistente-xyz");
  assert.equal(result.success, false);
  assert.ok(result.error);
});

test("plugin-manager: isPluginHealthy retorna true para plugin carregado", async () => {
  const manager = createPluginManager(
    { pluginsDir: "../../plugins", allowHotReload: false, maxLoadTimeMs: 30_000 },
    {
      audit: makeMockAudit(),
      store: makeMockStore(),
      approvalGate: makeMockApprovalGate(),
      cycleManager: makeMockCycleManager(),
      workspace: "/tmp/lucky-workspace",
      home: "/tmp/lucky-home",
      mode: "ask",
    }
  );

  assert.equal(manager.isPluginHealthy("kaggle-integration"), false, "não carregado ainda não é saudável");

  await manager.loadPlugin("kaggle-integration");
  assert.equal(manager.isPluginHealthy("kaggle-integration"), true, "carregado é saudável");
});

test("plugin-manager: getPluginExports retorna undefined para plugin não carregado", async () => {
  const manager = createPluginManager(
    { pluginsDir: "../../plugins", allowHotReload: false, maxLoadTimeMs: 30_000 },
    {
      audit: makeMockAudit(),
      store: makeMockStore(),
      approvalGate: makeMockApprovalGate(),
      cycleManager: makeMockCycleManager(),
      workspace: "/tmp/lucky-workspace",
      home: "/tmp/lucky-home",
      mode: "ask",
    }
  );

  const exports = manager.getPluginExports("kaggle-integration");
  assert.equal(exports, undefined, "exportações devem ser undefined antes do carregamento");
});
