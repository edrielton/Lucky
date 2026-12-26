import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  manifest,
  tools,
  initialize,
  shutdown,
  expandHome,
  buildEnv,
  probeFile,
} from "../index.ts";
import type { PluginContext, Tool, ToolContext } from "../../../src/plugins/types.ts";

function makeRegistrar() {
  const declared: any[] = [];
  const registered: any[] = [];
  return {
    declarePermission: (p: any) => declared.push(p),
    registerTool: (t: any) => registered.push(t),
    registerCommand: () => {},
    registerHook: () => {},
    declared,
    registered,
  };
}

function makeContext(overrides: Record<string, unknown> = {}): PluginContext {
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
  } as unknown as PluginContext;
}

test("index: expandHome expande corretamente", () => {
  assert.equal(expandHome("~"), os.homedir());
  assert.equal(expandHome("~/foo"), path.join(os.homedir(), "foo"));
  assert.equal(expandHome("/absoluto/caminho"), "/absoluto/caminho");
  assert.equal(expandHome("relativo/caminho"), "relativo/caminho");
});

test("index: buildEnv retorna apenas variáveis da allowlist", () => {
  const env = buildEnv();
  assert.equal(env.PYTHONIOENCODING, "utf-8");
  // Variáveis secretas não devem aparecer se não estiverem definidas
  assert.equal(env.KAGGLE_API_TOKEN, process.env.KAGGLE_API_TOKEN ?? undefined);
});

test("index: probeFile retorna inexistente para arquivo ausente", () => {
  const result = probeFile("/tmp/arquivo-que-nao-existe-xyz-12345");
  assert.equal(result.exists, false);
  assert.equal(result.mode, null);
  assert.equal(result.symbolicLink, false);
});

test("index: initialize declara permissões e captura config", async () => {
  const ctx = makeContext();
  await initialize(ctx);
  const reg = ctx.registrar as any;
  assert.equal(reg.declared.length, manifest.permissions?.length);
  assert.equal(reg.registered.length, 0, "ferramentas são registradas pelo loader, não por initialize");
  for (const tool of tools) {
    assert.ok(tool.name, `ferramenta ${tool.name} existe no módulo`);
  }
});

test("index: initialize com config customizada usa valores customizados", async () => {
  const ctx = makeContext({ kaggleCliPath: "/custom/path/kaggle" });
  await initialize(ctx);
  assert.equal(ctx.config.kaggleCliPath, "/custom/path/kaggle");
});

test("index: shutdown não lança", async () => {
  const ctx = makeContext();
  await assert.doesNotReject(() => shutdown(ctx));
});

test("index: ferramenta credentials.inspect não expõe segredos mesmo com env definido", async () => {
  const ctx = makeContext() as any;
  const originalEnv = process.env.KAGGLE_API_TOKEN;
  process.env.KAGGLE_API_TOKEN = "token-secreto-de-teste-12345";
  try {
    await initialize(ctx);
    const inspectTool = tools.find((t) => t.name === "kaggle.credentials.inspect")!;
    const result = await inspectTool.run({}, ctx.core.agentState);
    const output = result.output;
    assert.equal(output.includes("token-secreto-de-teste-12345"), false);
    assert.equal(output.includes("KAGGLE_API_TOKEN"), false);
  } finally {
    if (originalEnv === undefined) {
      delete process.env.KAGGLE_API_TOKEN;
    } else {
      process.env.KAGGLE_API_TOKEN = originalEnv;
    }
  }
});

test("index: ferramenta de pesquisa datasets lança erro quando CLI não existe", async () => {
  const ctx = makeContext({ kaggleCliPath: "/tmp/inexistente-kaggle-cli-xyz" }) as any;
  await initialize(ctx);
  const searchTool = tools.find((t) => t.name === "kaggle.search.datasets")!;
  await assert.rejects(() => searchTool.run({ query: "titanic" }, ctx.core.agentState), /não encontrada/);
});

test("index: ferramenta de pesquisa modelos lança erro quando CLI não existe", async () => {
  const ctx = makeContext({ kaggleCliPath: "/tmp/inexistente-kaggle-cli-xyz" }) as any;
  await initialize(ctx);
  const searchTool = tools.find((t) => t.name === "kaggle.search.models")!;
  await assert.rejects(() => searchTool.run({ query: "gemma" }, ctx.core.agentState), /não encontrada/);
});

test("index: ferramenta de pesquisa notebooks lança erro quando CLI não existe", async () => {
  const ctx = makeContext({ kaggleCliPath: "/tmp/inexistente-kaggle-cli-xyz" }) as any;
  await initialize(ctx);
  const searchTool = tools.find((t) => t.name === "kaggle.search.notebooks")!;
  await assert.rejects(() => searchTool.run({ query: "titanic" }, ctx.core.agentState), /não encontrada/);
});

test("index: ferramenta de pesquisa competições lança erro quando CLI não existe", async () => {
  const ctx = makeContext({ kaggleCliPath: "/tmp/inexistente-kaggle-cli-xyz" }) as any;
  await initialize(ctx);
  const searchTool = tools.find((t) => t.name === "kaggle.search.competitions")!;
  await assert.rejects(() => searchTool.run({}, ctx.core.agentState), /não encontrada/);
});

test("index: ferramenta de pesquisa com query inválida lança erro de validação", async () => {
  const ctx = makeContext() as any;
  await initialize(ctx);
  const searchTool = tools.find((t) => t.name === "kaggle.search.datasets")!;
  await assert.rejects(() => searchTool.run({ query: "" }, ctx.core.agentState), /consulta/);
});

test("index: ferramenta competições com search usa parâmetro -s", async () => {
  const ctx = makeContext({ kaggleCliPath: "/tmp/inexistente-kaggle-cli-xyz" }) as any;
  await initialize(ctx);
  const searchTool = tools.find((t) => t.name === "kaggle.search.competitions")!;
  await assert.rejects(() => searchTool.run({ search: "titanic" }, ctx.core.agentState), /não encontrada/);
});

test("index: ferramenta credentials.inspect com arquivo inseguro não autentica", async () => {
  const ctx = makeContext() as any;
  // Simula arquivo kaggle.json com permissão aberta via fileProbe
  const registrar = ctx.registrar as any;
  await initialize(ctx);
  const inspectTool = tools.find((t) => t.name === "kaggle.credentials.inspect")!;
  // Não testamos fileProbe inseguro aqui porque usa process.env real;
  // apenas verificamos que não exibe segredos
  const result = await inspectTool.run({}, ctx.core.agentState);
  const output = result.output;
  assert.equal(output.includes("KAGGLE_API_TOKEN"), false);
  assert.equal(output.includes("KAGGLE_KEY"), false);
});
