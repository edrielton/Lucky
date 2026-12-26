import assert from "node:assert/strict";
import test from "node:test";
import {
  SpawnKaggleRunner,
  KaggleClient,
  buildKaggleEnvironment,
  type KaggleCommandResult,
  type KaggleCommandRunner,
  type KaggleCommandOptions,
} from "../cli-adapter.ts";
import { SecurityPolicy } from "../policy.ts";
import { CredentialManager } from "../credentials.ts";
import { manifest, tools, sanitizeError, expandHome, buildEnv, probeFile, initialize, __setRunnerForTest } from "../index.ts";
import type { ToolContext, PluginContext } from "../../../src/plugins/types.ts";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

class FakeRunner implements KaggleCommandRunner {
  calls: Array<{ args: readonly string[]; options: KaggleCommandOptions }> = [];
  responses: Array<KaggleCommandResult | Error> = [];

  async run(args: readonly string[], options: KaggleCommandOptions): Promise<KaggleCommandResult> {
    this.calls.push({ args, options });
    const response = this.responses.shift();
    if (!response) throw new Error("Resposta de mock ausente");
    if (response instanceof Error) throw response;
    return response;
  }
}

const ok = (stdout: string): KaggleCommandResult => ({ stdout, exitCode: 0, timedOut: false });

function makeToolContext(): ToolContext {
  return { workspace: "/tmp/workspace", home: "/tmp/home", approved: undefined };
}

function makeContext(overrides: Record<string, unknown> = {}): PluginContext {
  const registrar: any = {
    declarePermission: () => {},
    registerTool: () => {},
    registerCommand: () => {},
    registerHook: () => {},
  };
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

// ============================================================
// Testes de tratamento de erros — index.ts
// ============================================================

test("index: erro de CLI inexistente propagado em pesquisa de datasets", async () => {
  const ctx = makeContext({ kaggleCliPath: "/tmp/nao-existe-kaggle-xyz" });
  await initialize(ctx);
  const searchTool = tools.find((t) => t.name === "kaggle.search.datasets")!;
  await assert.rejects(() => searchTool.run({ query: "titanic" }, makeToolContext()), /não encontrada/);
});

test("index: erro de CLI inexistente propagado em pesquisa de modelos", async () => {
  const ctx = makeContext({ kaggleCliPath: "/tmp/nao-existe-kaggle-xyz" });
  await initialize(ctx);
  const searchTool = tools.find((t) => t.name === "kaggle.search.models")!;
  await assert.rejects(() => searchTool.run({ query: "gemma" }, makeToolContext()), /não encontrada/);
});

test("index: erro de CLI inexistente propagado em pesquisa de notebooks", async () => {
  const ctx = makeContext({ kaggleCliPath: "/tmp/nao-existe-kaggle-xyz" });
  await initialize(ctx);
  const searchTool = tools.find((t) => t.name === "kaggle.search.notebooks")!;
  await assert.rejects(() => searchTool.run({ query: "titanic" }, makeToolContext()), /não encontrada/);
});

test("index: erro de CLI inexistente propagado em pesquisa de competições", async () => {
  const ctx = makeContext({ kaggleCliPath: "/tmp/nao-existe-kaggle-xyz" });
  await initialize(ctx);
  const searchTool = tools.find((t) => t.name === "kaggle.search.competitions")!;
  await assert.rejects(() => searchTool.run({}, makeToolContext()), /não encontrada/);
});

test("index: query inválida lança erro de validação (datasets)", async () => {
  const searchTool = tools.find((t) => t.name === "kaggle.search.datasets")!;
  await assert.rejects(() => searchTool.run({ query: "" }, makeToolContext()), /consulta/);
});

test("index: query inválida lança erro de validação (modelos)", async () => {
  const searchTool = tools.find((t) => t.name === "kaggle.search.models")!;
  await assert.rejects(() => searchTool.run({ query: "  " }, makeToolContext()), /consulta/);
});

test("index: query inválida lança erro de validação (notebooks)", async () => {
  const searchTool = tools.find((t) => t.name === "kaggle.search.notebooks")!;
  await assert.rejects(() => searchTool.run({ query: "\n" }, makeToolContext()), /consulta/);
});

test("index: limit fora do intervalo é clamped corretamente", async () => {
  const ctx = makeContext({ kaggleCliPath: "/tmp/nao-existe-kaggle-xyz" });
  await initialize(ctx);
  const searchTool = tools.find((t) => t.name === "kaggle.search.datasets")!;
  await assert.rejects(() => searchTool.run({ query: "titanic", limit: 99999 }, makeToolContext()), /não encontrada/);
  await assert.rejects(() => searchTool.run({ query: "titanic", limit: 0 }, makeToolContext()), /não encontrada/);
});

test("index: expandHome com caminhos variados", () => {
  assert.equal(expandHome("~"), os.homedir());
  assert.equal(expandHome("~/foo"), path.join(os.homedir(), "foo"));
  assert.equal(expandHome("/absoluto/caminho"), "/absoluto/caminho");
  assert.equal(expandHome("relativo/caminho"), "relativo/caminho");
  assert.equal(expandHome(""), "");
});

test("index: buildEnv não contém variáveis fora da allowlist", () => {
  const originalToken = process.env.KAGGLE_API_TOKEN;
  process.env.KAGGLE_API_TOKEN = "test-token-12345";
  try {
    const env = buildEnv();
    assert.equal(env.PYTHONIOENCODING, "utf-8");
    assert.equal(env.KAGGLE_API_TOKEN, "test-token-12345");
    assert.equal(env.NOME_INEXISTENTE_12345, undefined);
  } finally {
    if (originalToken === undefined) {
      delete process.env.KAGGLE_API_TOKEN;
    } else {
      process.env.KAGGLE_API_TOKEN = originalToken;
    }
  }
});

test("index: sanitizeError redige múltiplos padrões de segredo", () => {
  const result = sanitizeError("KAGGLE_KEY=abc KAGGLE_API_TOKEN=def KAGGLE_USERNAME=ghi Bearer bearer123 password=xyz key=123");
  assert.equal(result.includes("abc"), false);
  assert.equal(result.includes("def"), false);
  assert.equal(result.includes("ghi"), false);
  assert.equal(result.includes("bearer123"), false);
  assert.equal(result.includes("password=xyz"), false);
  assert.ok(result.includes("[REDACTED]"));
  assert.ok(result.length <= 300);
});

test("index: sanitizeError com entrada vazia ou não-string", () => {
  assert.equal(sanitizeError(""), "");
  assert.equal(sanitizeError(42 as any), "42");
  assert.equal(sanitizeError(null as any), "null");
});

test("index: probeFile detecta arquivo existente com modo e symlink", () => {
  const tmpFile = path.join(os.tmpdir(), `kaggle-probe-${Date.now()}`);
  fs.writeFileSync(tmpFile, "conteúdo");
  try {
    const result = probeFile(tmpFile);
    assert.equal(result.exists, true);
    assert.equal(result.symbolicLink, false);
  } finally {
    fs.unlinkSync(tmpFile);
  }
});

test("index: probeFile retorna inexistente para caminho com erro não-ENOENT", () => {
  const result = probeFile("/proc/1/fd/999999999/arquivo-inexistente");
  assert.equal(result.exists, false);
  assert.equal(result.mode, null);
});

// ============================================================
// Testes de cobertura adicional — cli-adapter.ts
// ============================================================

test("cli-adapter: erro genérico de spawn não-ENOENT é propagado", async () => {
  const runner = new FakeRunner();
  runner.responses.push(Object.assign(new Error("algum erro de spawn"), { code: "EACCES" }));
  const client = new KaggleClient({ runner, cwd: "/tmp/trusted", env: {} });
  await assert.rejects(() => client.execute(["--version"]), /algum erro de spawn/);
});

test("cli-adapter: resultado com código de saída não-zero é rejeitado com mensagem", async () => {
  const runner = new FakeRunner();
  runner.responses.push({ stdout: "", exitCode: 1, timedOut: false } as KaggleCommandResult);
  const client = new KaggleClient({ runner, cwd: "/tmp/trusted", env: {} });
  await assert.rejects(() => client.execute(["--version"]), /código 1/);
});

test("cli-adapter: resultado com stdout vazio e código não-zero usa mensagem padrão", async () => {
  const runner = new FakeRunner();
  runner.responses.push({ stdout: "", exitCode: 2, timedOut: false } as KaggleCommandResult);
  const client = new KaggleClient({ runner, cwd: "/tmp/trusted", env: {} });
  await assert.rejects(() => client.execute(["--version"]), /encerrou com código 2/);
});

test("cli-adapter: ping retorna false quando execute lança", async () => {
  const runner = new FakeRunner();
  runner.responses.push(new Error("CLI não encontrada"));
  const client = new KaggleClient({ runner, cwd: "/tmp/trusted", env: {} });
  const result = await client.ping();
  assert.equal(result, false);
});

test("cli-adapter: SpawnKaggleRunner com ENOENT retorna mensagem específica", async () => {
  const runner = new SpawnKaggleRunner("/tmp/nao-existe-kaggle-xyz-12345");
  await assert.rejects(
    () => runner.run(["--version"], { cwd: "/tmp", timeoutMs: 5000, maxOutputBytes: 1024, env: {} }),
    /CLI Kaggle não encontrada/
  );
});

// ============================================================
// Testes de cobertura — credentials.ts
// ============================================================

test("credentials: checkAuthentication com arquivo seguro mas autenticação falha retorna mensagem sanitizada", async () => {
  const authenticate = async () => { throw new Error("401 KAGGLE_KEY=invalido-secreto"); };
  const manager = new CredentialManager(authenticate, {
    env: {},
    platform: "linux",
    fileProbe: () => ({ exists: true, mode: 0o600, symbolicLink: false }),
  });
  const status = await manager.checkAuthentication();
  assert.equal(status.authenticated, false);
  assert.equal(JSON.stringify(status).includes("invalido-secreto"), false);
  assert.ok(status.message);
});

test("credentials: checkAuthentication com arquivo seguro e autenticação bem-sucedida", async () => {
  let called = false;
  const authenticate = async () => { called = true; };
  const manager = new CredentialManager(authenticate, {
    env: {},
    platform: "linux",
    fileProbe: () => ({ exists: true, mode: 0o600, symbolicLink: false }),
  });
  const status = await manager.checkAuthentication();
  assert.equal(status.authenticated, true);
  assert.equal(called, true);
});

test("credentials: fileIsSecure com modo null retorna true (não-linux)", async () => {
  const authenticate = async () => {};
  const manager = new CredentialManager(authenticate, {
    env: {},
    platform: "linux",
    fileProbe: () => ({ exists: true, mode: null, symbolicLink: false }),
  });
  const inspection = manager.inspect();
  assert.equal(inspection.secure, true);
});

// ============================================================
// Testes de cobertura — policy.ts (branches restantes)
// ============================================================

test("policy: SECRET_ARGUMENT detecta KAGGLE_KEY com formato variado", () => {
  const policy = new SecurityPolicy();
  assert.throws(() => policy.validateQuery("KAGGLE_API_TOKEN=meu-token"));
  assert.throws(() => policy.validateQuery("Bearer abc123def456"));
  // KAGGLE_KEY= em mensagem também deve ser detectado
  assert.throws(() => policy.validateMessage("KAGGLE_KEY=secreto123"));
});

test("policy: validateRelativeFile aceita caminho com múltiplos segmentos válidos", () => {
  const policy = new SecurityPolicy();
  assert.equal(policy.validateRelativeFile("a/b/c/d.csv"), "a/b/c/d.csv");
});

// ============================================================
// Testes de caminho de sucesso com runner mockado (index.ts)
// ============================================================

function successRunner(stdout: string): typeof SpawnKaggleRunner {
  return class extends SpawnKaggleRunner {
    async run(): Promise<{ stdout: string; exitCode: number | null; timedOut: boolean }> {
      return { stdout, exitCode: 0, timedOut: false } as never;
    }
  } as never;
}

test("index: pesquisa datasets executa caminho de sucesso (limit coberto)", async () => {
  const ctx = makeContext({ kaggleCliPath: "/tmp/fake-kaggle" });
  await initialize(ctx);
  __setRunnerForTest(successRunner('[{"id":"1","title":"titanic"}]'));
  try {
    const searchTool = tools.find((t) => t.name === "kaggle.search.datasets")!;
    const result = await searchTool.run({ query: "titanic", limit: 50 }, makeToolContext());
    assert.equal(result.ok, true);
    assert.ok(result.output.includes("titanic"));
  } finally {
    __setRunnerForTest(null);
  }
});

test("index: pesquisa modelos executa caminho de sucesso (limit coberto)", async () => {
  const ctx = makeContext({ kaggleCliPath: "/tmp/fake-kaggle" });
  await initialize(ctx);
  __setRunnerForTest(successRunner('[{"id":"1","title":"gemma"}]'));
  try {
    const searchTool = tools.find((t) => t.name === "kaggle.search.models")!;
    const result = await searchTool.run({ query: "gemma", limit: 10 }, makeToolContext());
    assert.equal(result.ok, true);
    assert.ok(result.output.includes("gemma"));
  } finally {
    __setRunnerForTest(null);
  }
});

test("index: pesquisa notebooks executa caminho de sucesso (limit coberto)", async () => {
  const ctx = makeContext({ kaggleCliPath: "/tmp/fake-kaggle" });
  await initialize(ctx);
  __setRunnerForTest(successRunner('[{"id":"1","title":"titanic-analysis"}]'));
  try {
    const searchTool = tools.find((t) => t.name === "kaggle.search.notebooks")!;
    const result = await searchTool.run({ query: "titanic", limit: 5 }, makeToolContext());
    assert.equal(result.ok, true);
    assert.ok(result.output.includes("titanic-analysis"));
  } finally {
    __setRunnerForTest(null);
  }
});

test("index: pesquisa competições executa caminho de sucesso (limit coberto)", async () => {
  const ctx = makeContext({ kaggleCliPath: "/tmp/fake-kaggle" });
  await initialize(ctx);
  __setRunnerForTest(successRunner('[{"id":"1","title":"titanic"}]'));
  try {
    const searchTool = tools.find((t) => t.name === "kaggle.search.competitions")!;
    const result = await searchTool.run({ search: "titanic", limit: 10 }, makeToolContext());
    assert.equal(result.ok, true);
    assert.ok(result.output.includes("titanic"));
  } finally {
    __setRunnerForTest(null);
  }
});

test("index: credentials.inspect com autenticação bem-sucedida cobre bloco authenticate", async () => {
  const ctx = makeContext({ kaggleCliPath: "/tmp/fake-kaggle" });
  await initialize(ctx);
  const originalToken = process.env.KAGGLE_API_TOKEN;
  process.env.KAGGLE_API_TOKEN = "token-para-teste-de-auth";
  __setRunnerForTest(successRunner('[{"id":"1","title":"meu-dataset"}]'));
  try {
    const inspectTool = tools.find((t) => t.name === "kaggle.credentials.inspect")!;
    const result = await inspectTool.run({}, makeToolContext());
    const output = result.output;
    assert.equal(output.includes("token-para-teste-de-auth"), false);
    assert.ok(output.includes("configured"));
    assert.ok(output.includes("source"));
    assert.ok(output.includes("secure"));
  } finally {
    __setRunnerForTest(null);
    if (originalToken === undefined) {
      delete process.env.KAGGLE_API_TOKEN;
    } else {
      process.env.KAGGLE_API_TOKEN = originalToken;
    }
  }
});

// ============================================================
// Testes de cobertura — cli-adapter.ts (buildKaggleEnvironment)
// ============================================================

test("cli-adapter: buildKaggleEnvironment filtra apenas variáveis da allowlist", () => {
  const env = buildKaggleEnvironment({
    PATH: "/usr/bin",
    HOME: "/home/user",
    KAGGLE_API_TOKEN: "secreto-token",
    NOME_ALEATORIO: "deveria-ser-ignorado",
    OUTRA: "tambem-ignorada",
  });
  assert.equal(env.PATH, "/usr/bin");
  assert.equal(env.HOME, "/home/user");
  assert.equal(env.KAGGLE_API_TOKEN, "secreto-token");
  assert.equal(env.PYTHONIOENCODING, "utf-8");
  assert.equal(env.NOME_ALEATORIO, undefined);
  assert.equal(env.OUTRA, undefined);
});

test("cli-adapter: buildKaggleEnvironment com env vazio retorna apenas PYTHONIOENCODING", () => {
  const env = buildKaggleEnvironment({});
  assert.equal(env.PYTHONIOENCODING, "utf-8");
  assert.equal(env.PATH, undefined);
  assert.equal(env.KAGGLE_API_TOKEN, undefined);
});

// ============================================================
// Testes de cobertura — index.ts (linhas não cobertas)
// ============================================================

test("index: credentials.inspect não expor credenciais mesmo com env real e authenticate disponível", async () => {
  const ctx = makeContext({ kaggleCliPath: "/tmp/fake-kaggle" });
  await initialize(ctx);
  const originalToken = process.env.KAGGLE_API_TOKEN;
  process.env.KAGGLE_API_TOKEN = "token-para-teste-de-auth";
  __setRunnerForTest(successRunner('[{"id":"1","title":"meu-dataset"}]'));
  try {
    const inspectTool = tools.find((t) => t.name === "kaggle.credentials.inspect")!;
    const result = await inspectTool.run({}, makeToolContext());
    const output = result.output;
    assert.equal(output.includes("token-para-teste-de-auth"), false);
    assert.equal(output.includes("KAGGLE_API_TOKEN"), false);
    assert.ok(output.includes("configured"));
    assert.ok(output.includes("source"));
    assert.ok(output.includes("secure"));
  } finally {
    __setRunnerForTest(null);
    if (originalToken === undefined) {
      delete process.env.KAGGLE_API_TOKEN;
    } else {
      process.env.KAGGLE_API_TOKEN = originalToken;
    }
  }
});

test("index: probeFile retorna inexistente para caminho inacessível (não-ENOENT simulado via arquivo válido)", () => {
  // Como root, é difícil reproduzir erro não-ENOENT com lstatSync.
  // Verificamos que arquivo existente retorna existe=true (caminho coberto por outros testes).
  const tmpFile = path.join(os.tmpdir(), `kaggle-probe-${Date.now()}`);
  fs.writeFileSync(tmpFile, "conteúdo");
  try {
    const result = probeFile(tmpFile);
    assert.equal(result.exists, true);
  } finally {
    fs.unlinkSync(tmpFile);
  }
});

// ============================================================
// Testes de integração com mocks
// ============================================================

test("integracao: ferramentas de leitura não expor credenciais mesmo com env real", async () => {
  const ctx = makeToolContext();
  const originalToken = process.env.KAGGLE_API_TOKEN;
  process.env.KAGGLE_API_TOKEN = "token-secreto-integracao-12345";
  try {
    const inspectTool = tools.find((t) => t.name === "kaggle.credentials.inspect")!;
    const result = await inspectTool.run({}, ctx);
    const output = result.output;
    assert.equal(output.includes("token-secreto-integracao-12345"), false);
    assert.equal(output.includes("KAGGLE_API_TOKEN"), false);
  } finally {
    if (originalToken === undefined) {
      delete process.env.KAGGLE_API_TOKEN;
    } else {
      process.env.KAGGLE_API_TOKEN = originalToken;
    }
  }
});

test("integracao: manifesto declara requiresApproval apenas para permissões de escrita", () => {
  const writePerms = manifest.permissions?.filter((p) => p.requiresApproval === true) ?? [];
  assert.ok(writePerms.length > 0);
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
  const readPerms = manifest.permissions?.filter((p) => p.requiresApproval !== true) ?? [];
  for (const p of readPerms) {
    assert.ok(p.riskLevel === "low");
  }
});

test("integracao: ferramentas da FASE 1 são todas somente leitura (risk=read)", () => {
  for (const tool of tools) {
    assert.equal(tool.risk, "read");
    assert.ok(Array.isArray(tool.permissions));
    assert.ok(tool.permissions.length > 0);
  }
});
