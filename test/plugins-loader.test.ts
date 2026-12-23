import { describe, it } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  createPluginManagerFromCore,
  loadPlugin,
  discoverPlugins,
  validateDependencies,
  createTestPluginContext,
  createPluginStructure,
  PLUGIN_TEMPLATE,
} from "../src/plugins/loader.ts";

// Mocks simples para dependências do core
function makeMockCore(overrides: Record<string, unknown> = {}): any {
  return {
    audit: { count: () => 0, verify: () => ({ ok: true }) },
    store: {
      getMission: () => undefined,
      listMissions: () => [],
      listStructuredMemory: () => [],
      listExperiences: () => [],
      listInsights: () => [],
    },
    approvalGate: {
      request: async () => true,
      consume: () => true,
    },
    cycleManager: {},
    workspace: "/tmp/lucky-workspace",
    home: "/tmp/lucky-home",
    mode: "ask",
    ...overrides,
  };
}

describe("plugins/loader", () => {
  it("createPluginManagerFromCore deve criar manager válido", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-plugins-"));
    try {
      const manager = createPluginManagerFromCore(tmpDir, makeMockCore());
      assert.ok(manager);
      assert.strictEqual(typeof manager.loadAll, "function");
      assert.strictEqual(typeof manager.listPlugins, "function");
      assert.strictEqual(typeof manager.getPluginState, "function");
      assert.strictEqual(typeof manager.isPluginHealthy, "function");
      assert.strictEqual(typeof manager.shutdownAll, "function");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("discoverPlugins deve retornar array vazio para diretório inexistente", () => {
    const result = discoverPlugins("/caminho/inexistente/lucky-plugins");
    assert.strictEqual(result.length, 0);
  });

  it("discoverPlugins deve encontrar plugins com manifesto válido", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-discover-"));
    try {
      const pluginDir = path.join(tmpDir, "meu-plugin");
      fs.mkdirSync(pluginDir, { recursive: true });
      fs.writeFileSync(
        path.join(pluginDir, "plugin.json"),
        JSON.stringify({
          name: "meu-plugin",
          version: "1.0.0",
          description: "Teste",
          luckyVersion: ">=0.3.0",
          main: "index.ts",
        })
      );

      const result = discoverPlugins(tmpDir);
      assert.strictEqual(result.length, 1);
      assert.strictEqual(result[0].manifest.name, "meu-plugin");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("validateDependencies deve retornar válido sem dependências", () => {
    const manifest = {
      name: "plugin-sem-dep",
      version: "1.0.0",
      description: "Teste",
      luckyVersion: ">=0.3.0",
      main: "index.ts",
    };
    const loaded = new Map();
    const result = validateDependencies(manifest, loaded);
    assert.ok(result.valid);
    assert.strictEqual(result.missing.length, 0);
    assert.strictEqual(result.versionMismatch.length, 0);
  });

  it("validateDependencies deve detectar dependência ausente", () => {
    const manifest = {
      name: "plugin-com-dep",
      version: "1.0.0",
      description: "Teste",
      luckyVersion: ">=0.3.0",
      main: "index.ts",
      dependencies: { "outro-plugin": ">=1.0.0" },
    };
    const loaded = new Map();
    const result = validateDependencies(manifest, loaded);
    assert.ok(!result.valid);
    assert.ok(result.missing.includes("outro-plugin@>=1.0.0"));
  });

  it("createTestPluginContext deve criar contexto válido", () => {
    const ctx = createTestPluginContext("plugin-teste", "/tmp/plugin");
    assert.strictEqual(ctx.pluginId, "plugin-teste");
    assert.strictEqual(ctx.pluginDir, "/tmp/plugin");
    assert.ok(ctx.logger);
    assert.ok(ctx.registrar);
    assert.ok(ctx.eventBus);
    assert.ok(ctx.core);
  });

  it("PLUGIN_TEMPLATE deve ter manifesto válido", () => {
    assert.ok(PLUGIN_TEMPLATE.manifest.name);
    assert.ok(PLUGIN_TEMPLATE.manifest.version);
    assert.ok(PLUGIN_TEMPLATE.manifest.luckyVersion);
    assert.ok(PLUGIN_TEMPLATE.manifest.main);
  });

  it("createPluginStructure deve criar arquivos de plugin", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-struct-"));
    try {
      createPluginStructure(tmpDir, "plugin-teste");
      const pluginDir = path.join(tmpDir, "plugin-teste");
      assert.ok(fs.existsSync(path.join(pluginDir, "plugin.json")));
      assert.ok(fs.existsSync(path.join(pluginDir, "index.ts")));
      assert.ok(fs.existsSync(path.join(pluginDir, "package.json")));
      assert.ok(fs.existsSync(path.join(pluginDir, "tsconfig.json")));
      assert.ok(fs.existsSync(path.join(pluginDir, "test", "index.test.ts")));

      // Verifica que o plugin.json tem manifesto válido
      const manifest = JSON.parse(fs.readFileSync(path.join(pluginDir, "plugin.json"), "utf8"));
      assert.ok(manifest.name);
      assert.ok(manifest.version);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
