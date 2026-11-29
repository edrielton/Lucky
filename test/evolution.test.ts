import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runSupervisedEvolution, type SupervisedEvolutionOptions } from "../src/development/evolution.ts";
import type { TestRunResult } from "../src/testing/runner.ts";
import type { QualityGateResult } from "../src/testing/quality.ts";

function fixture(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-evolution-"));
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "lucky", type: "module" }));
  fs.writeFileSync(path.join(root, "value.txt"), "old\n");
  return root;
}

function tests(ok: boolean): TestRunResult {
  return { ok, isolation: "host", exitCode: ok ? 0 : 1, signal: null, timedOut: false, durationMs: 1, testFiles: ["test/sample.test.js"], output: ok ? "ok" : "falha", report: ok ? "Resultado: APROVADO" : "Resultado: REPROVADO" };
}

function quality(ok: boolean): QualityGateResult {
  return { ok, checks: [], report: ok ? "PORTÃO DE QUALIDADE: APROVADO" : "PORTÃO DE QUALIDADE: REPROVADO" };
}

function options(root: string, overrides: Partial<SupervisedEvolutionOptions> = {}): SupervisedEvolutionOptions {
  let baseline = true;
  return {
    projectRoot: root,
    objective: "melhorar a implementação",
    sandboxGuard: () => {},
    testRunner: async (sandboxPath) => {
      if (baseline) { baseline = false; return tests(true); }
      return tests(fs.readFileSync(path.join(sandboxPath, "value.txt"), "utf8") === "good\n");
    },
    qualityRunner: async () => quality(true),
    propose: async () => ({ summary: "manter baseline", changes: [{ path: "value.txt", content: "good\n" }] }),
    authorizeExecution: async () => true,
    approveReview: async () => true,
    authorizePublication: async () => false,
    ...overrides,
  };
}

test("evolução exige baseline aprovada antes de solicitar proposta", async () => {
  const root = fixture();
  let proposed = false;
  const result = await runSupervisedEvolution(options(root, {
    testRunner: async () => tests(false),
    propose: async () => { proposed = true; return null; },
  }));

  assert.equal(result.status, "BASELINE_REPROVADA");
  assert.equal(proposed, false);
  assert.equal(result.quality, undefined);
});

test("evolução termina sem alterações quando não há proposta", async () => {
  const root = fixture();
  const result = await runSupervisedEvolution(options(root, { propose: async () => null }));
  assert.equal(result.status, "PROPOSTA_RECUSADA");
  assert.equal(fs.readFileSync(path.join(root, "value.txt"), "utf8"), "old\n");
});

test("evolução não aplica proposta sem autorização de execução", async () => {
  const root = fixture();
  let reviewed = false;
  const result = await runSupervisedEvolution(options(root, {
    propose: async () => ({ summary: "mudança", changes: [{ path: "value.txt", content: "candidate\n" }] }),
    authorizeExecution: async () => false,
    approveReview: async () => { reviewed = true; return true; },
  }));

  assert.equal(result.status, "EXECUCAO_NAO_AUTORIZADA");
  assert.equal(reviewed, false);
  assert.equal(fs.readFileSync(path.join(root, "value.txt"), "utf8"), "old\n");
});

test("qualidade reprovada impede revisão e publicação", async () => {
  const root = fixture();
  let reviewed = false;
  let publication = false;
  const result = await runSupervisedEvolution(options(root, {
    qualityRunner: async () => quality(false),
    approveReview: async () => { reviewed = true; return true; },
    authorizePublication: async () => { publication = true; return true; },
  }));

  assert.equal(result.status, "QUALIDADE_REPROVADA");
  assert.equal(reviewed, false);
  assert.equal(publication, false);
  assert.equal(fs.readFileSync(path.join(root, "value.txt"), "utf8"), "old\n");
});

test("evolução acumula duas tentativas e registra transições", async () => {
  const root = fixture();
  const events: string[] = [];
  let finalHash = "";
  const result = await runSupervisedEvolution(options(root, {
    propose: async ({ attempt }) => ({
      summary: `tentativa ${attempt}`,
      changes: [{ path: "value.txt", content: attempt === 1 ? "intermediate\n" : "good\n" }],
    }),
    approveReview: async (context) => { finalHash = context.finalHash; return true; },
    onEvent: (event) => events.push(event.type),
  }));

  assert.equal(result.status, "PUBLICACAO_NAO_AUTORIZADA");
  assert.equal(result.attempts, 2);
  assert.equal(result.finalHash, finalHash);
  assert.ok(events.includes("proposal"));
  assert.ok(events.includes("execution"));
  assert.ok(events.includes("tests"));
  assert.ok(events.includes("quality"));
  assert.ok(events.includes("review"));
  assert.ok(events.includes("publication"));
  assert.equal(fs.readFileSync(path.join(root, "value.txt"), "utf8"), "old\n");
});

test("revisão negada impede autorização de publicação", async () => {
  const root = fixture();
  let publication = false;
  const result = await runSupervisedEvolution(options(root, {
    approveReview: async () => false,
    authorizePublication: async () => { publication = true; return true; },
  }));

  assert.equal(result.status, "REVISAO_NEGADA");
  assert.equal(publication, false);
});

test("autorização PUBLICAR promove somente o estado validado", async () => {
  const root = fixture();
  const result = await runSupervisedEvolution(options(root, {
    propose: async () => ({ summary: "candidato validado", changes: [{ path: "value.txt", content: "good\n" }] }),
    authorizePublication: async () => true,
  }));

  assert.equal(result.status, "PUBLICADO");
  assert.equal(fs.readFileSync(path.join(root, "value.txt"), "utf8"), "good\n");
  assert.ok(result.publication);
  assert.equal(result.publication?.finalHash, result.finalHash);
});

test("publicação negada preserva o original e o estado aprovado", async () => {
  const root = fixture();
  const result = await runSupervisedEvolution(options(root, {
    propose: async () => ({ summary: "candidato validado", changes: [{ path: "value.txt", content: "good\n" }] }),
    authorizePublication: async () => false,
  }));

  assert.equal(result.status, "PUBLICACAO_NAO_AUTORIZADA");
  assert.equal(result.changes.length, 1);
  assert.match(result.finalHash ?? "", /^[a-f0-9]{64}$/);
  assert.ok(fs.existsSync(result.baselinePath));
  assert.equal(fs.readFileSync(path.join(root, "value.txt"), "utf8"), "old\n");
  assert.equal(fs.readFileSync(path.join(result.sandboxPath, "value.txt"), "utf8"), "good\n");
});

test("evolução bloqueia reescrita de arquivos pelo runner antes do quality gate", async () => {
  const root = fixture();
  let runs = 0;
  let qualityCalled = false;
  let reviewCalled = false;
  const events: string[] = [];
  const result = await runSupervisedEvolution(options(root, {
    testRunner: async (sandboxPath) => {
      runs++;
      if (runs === 2) fs.writeFileSync(path.join(sandboxPath, "value.txt"), "runner\n");
      return tests(true);
    },
    qualityRunner: async () => { qualityCalled = true; return quality(true); },
    approveReview: async () => { reviewCalled = true; return true; },
    onEvent: (event) => events.push(event.type),
  }));

  assert.equal(result.status, "REPROVADO");
  assert.equal(qualityCalled, false);
  assert.equal(reviewCalled, false);
  assert.ok(events.includes("exception"));
  assert.equal(fs.readFileSync(path.join(root, "value.txt"), "utf8"), "old\n");
});

test("falha de auditoria depois da promoção preserva estado PUBLICADO e informa o erro", async () => {
  const root = fixture();
  const result = await runSupervisedEvolution(options(root, {
    authorizePublication: async () => true,
    onEvent: (event) => {
      if (event.type === "publication" && event.report === "PUBLICADO") throw new Error("falha controlada de auditoria");
    },
  }));

  assert.equal(result.status, "PUBLICADO");
  assert.match(result.report, /publicad[oa].*auditoria|auditoria.*publicad[oa]/i);
  assert.equal(fs.readFileSync(path.join(root, "value.txt"), "utf8"), "good\n");
  assert.ok(result.publication);
});
