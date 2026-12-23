import { describe, it } from "node:test";
import assert from "node:assert";

describe("evolução — modo --dry-run", () => {
  it("runSupervisedEvolution com dryRun=true gera propostas sem aplicar nem publicar", async () => {
    const mod = await import("../src/development/evolution.ts");
    const { runSupervisedEvolution } = mod;

    let propostasGeradas: Array<{ attempt: number; summary: string }> = [];

    const result = await runSupervisedEvolution({
      projectRoot: process.cwd(),
      objective: "teste dry-run",
      maxAttempts: 2,
      autoApproveExecutionAndReview: false,
      dryRun: true,
      propose: async (ctx) => {
        propostasGeradas.push({ attempt: ctx.attempt, summary: `proposta ${ctx.attempt}` });
        return {
          summary: `proposta ${ctx.attempt}`,
          changes: [{ path: "test.ts", content: "conteúdo de teste" }],
        };
      },
      authorizeExecution: async () => true,
      approveReview: async () => true,
      authorizePublication: async () => true,
      testRunner: async () => ({ ok: true, report: "ok", testFiles: [], output: "", exitCode: 0, signal: null, timedOut: false, durationMs: 0, isolation: "host" }),
      qualityRunner: async () => ({ ok: true, checks: [], report: "ok" }),
    });

    // dry-run deve retornar status DRY_RUN
    assert.strictEqual(result.status, "DRY_RUN");
    // Deve ter gerado propostas (maxAttempts = 2)
    assert.strictEqual(propostasGeradas.length, 2);
    // Não deve ter publicado (sandboxPath vazio)
    assert.strictEqual(result.sandboxPath, "");
    assert.strictEqual(result.baselinePath, "");
    // Relatório deve mencionar dry-run
    assert.ok(result.report.includes("dry-run"));
  });
});
