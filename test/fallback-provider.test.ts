import { describe, it } from "node:test";
import assert from "node:assert";

// Stubs de provedores para teste
function stubProvider(name: string, shouldFail: boolean, reply: { content: string; toolCalls: never[] }) {
  return {
    name,
    async chat() {
      if (shouldFail) throw new Error(`${name} indisponível`);
      return reply;
    },
  } as { name: string; chat: () => Promise<{ content: string; toolCalls: never[] }> };
}

describe("FallbackProvider", () => {
  it("deve retornar a resposta do primeiro provedor disponível", async () => {
    // Import dinâmico para testar o módulo real
    const mod = await import("../src/model/fallback.ts");
    const FallbackProvider = mod.FallbackProvider;

    const p1 = stubProvider("p1", false, { content: "resposta do p1", toolCalls: [] });
    const p2 = stubProvider("p2", true, { content: "resposta do p2", toolCalls: [] });

    const fb = new FallbackProvider([p1, p2]);
    assert.strictEqual(fb.name, "fallback:p1,p2");

    const reply = await fb.chat([{ role: "user", content: "oi" }], []);
    assert.strictEqual(reply.content, "resposta do p1");
  });

  it("deve tentar o próximo provedor se o primeiro falhar", async () => {
    const mod = await import("../src/model/fallback.ts");
    const FallbackProvider = mod.FallbackProvider;

    const p1 = stubProvider("p1", true, { content: "nunca", toolCalls: [] });
    const p2 = stubProvider("p2", false, { content: "resposta do p2", toolCalls: [] });

    const fb = new FallbackProvider([p1, p2]);
    const reply = await fb.chat([{ role: "user", content: "oi" }], []);
    assert.strictEqual(reply.content, "resposta do p2");
  });

  it("deve lançar erro se todos os provedores falharem", async () => {
    const mod = await import("../src/model/fallback.ts");
    const FallbackProvider = mod.FallbackProvider;

    const p1 = stubProvider("p1", true, { content: "nunca", toolCalls: [] });
    const p2 = stubProvider("p2", true, { content: "nunca", toolCalls: [] });

    const fb = new FallbackProvider([p1, p2]);
    await assert.rejects(
      fb.chat([{ role: "user", content: "oi" }], []),
      /provedores.*falharam/i
    );
  });

  it("deve funcionar com um único provedor", async () => {
    const mod = await import("../src/model/fallback.ts");
    const FallbackProvider = mod.FallbackProvider;

    const p1 = stubProvider("p1", false, { content: "solo", toolCalls: [] });
    const fb = new FallbackProvider([p1]);
    const reply = await fb.chat([{ role: "user", content: "oi" }], []);
    assert.strictEqual(reply.content, "solo");
  });

  it("deve rejeitar lista vazia de provedores", async () => {
    const mod = await import("../src/model/fallback.ts");
    const FallbackProvider = mod.FallbackProvider;

    assert.throws(() => new FallbackProvider([]), /pelo menos um/);
  });
});
