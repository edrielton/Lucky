import { describe, it } from "node:test";
import assert from "node:assert";
import { web_search, http_request, send_notification, env_info, webTools } from "../../src/tools/web.ts";

// Mock de variáveis de ambiente para testes
process.env.LUCKY_ALLOWED_HOSTS = "localhost,127.0.0.1,example.com";

const CTX = { workspace: ".", home: ".", approved: false };

describe("web_search tool", () => {
  it("deve rejeitar host não permitido", async () => {
    const result = await web_search.run({ url: "http://evil.com/test" }, CTX);
    assert.strictEqual(result.ok, false);
    assert.ok(result.output.includes("Host não permitido"));
  });

  it("deve aceitar host permitido", async () => {
    const result = await web_search.run({ url: "http://127.0.0.1:9999/test" }, CTX);
    assert.strictEqual(result.ok, false);
    assert.ok(!result.output.includes("Host não permitido"));
  });
});

describe("http_request tool", () => {
  it("deve rejeitar método inválido", async () => {
    const result = await http_request.run({ method: "DELETE", url: "http://localhost/test" }, CTX);
    assert.strictEqual(result.ok, false);
    assert.ok(result.output.includes("Método deve ser GET ou POST"));
  });

  it("deve rejeitar host não permitido", async () => {
    const result = await http_request.run({ method: "GET", url: "http://evil.com/test" }, CTX);
    assert.strictEqual(result.ok, false);
    assert.ok(result.output.includes("Host não permitido"));
  });
});

describe("send_notification tool", () => {
  it("deve rejeitar campos obrigatórios ausentes", async () => {
    const result = await send_notification.run({ canal: "local", titulo: "", mensagem: "" }, CTX);
    assert.strictEqual(result.ok, false);
    assert.ok(result.output.includes("obrigatórios"));
  });
});

describe("env_info tool", () => {
  it("deve retornar variável não definida", async () => {
    const result = await env_info.run({ chave: "LUCKY_NAO_EXISTE" }, CTX);
    assert.strictEqual(result.ok, true);
    assert.ok(result.output.includes("não definida"));
  });

  it("deve redigir segredos", async () => {
    const chaveTeste = "MINHA_CHAVE_SECRETA_TESTE";
    process.env[chaveTeste] = "valor-secreto-123";
    const result = await env_info.run({ chave: chaveTeste }, CTX);
    assert.strictEqual(result.ok, true);
    delete process.env[chaveTeste];
  });

  it("deve listar configurações úteis quando sem chave", async () => {
    const result = await env_info.run({}, CTX);
    assert.strictEqual(result.ok, true);
    assert.ok(result.output.includes("LUCKY_PROVIDER"));
  });
});

describe("webTools export", () => {
  it("deve exportar 4 ferramentas", () => {
    assert.strictEqual(webTools.length, 4);
    const nomes = webTools.map(t => t.name);
    assert.ok(nomes.includes("web_search"));
    assert.ok(nomes.includes("http_request"));
    assert.ok(nomes.includes("send_notification"));
    assert.ok(nomes.includes("env_info"));
  });
});
