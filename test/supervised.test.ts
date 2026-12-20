import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { hashCorrectionProposal, runSupervisedCorrection } from "../src/development/supervised.ts";
import { runSelfTests, type TestRunResult } from "../src/testing/runner.ts";
import { buildStateChanges, hashStateChanges, snapshotProject } from "../src/development/state.ts";
import { runAnalysisCommand, runEvolutionCommand } from "../src/cli.ts";
import { Audit } from "../src/kernel/audit.ts";
import { openDb } from "../src/db.ts";
import { NullProvider } from "../src/model/providers.ts";

// Os testes unitários validam o ciclo de aprovação com fixtures confiáveis;
// o backend Docker real é verificado separadamente e não é simulado como seguro.
const testSandbox = { sandboxGuard: () => {}, testRunner: (root: string, timeout?: number) => runSelfTests(root, timeout) };

function fixture(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-correction-fixture-"));
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "lucky", type: "module" }));
  fs.mkdirSync(path.join(root, "test"));
  fs.writeFileSync(path.join(root, "test", "sample.test.js"), `import { test } from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; test('valor esperado', () => assert.equal(fs.readFileSync(new URL('../value.txt', import.meta.url), 'utf8').trim(), 'good'));`);
  fs.writeFileSync(path.join(root, "value.txt"), "bad\n");
  return root;
}

function testResult(ok: boolean): TestRunResult {
  return { ok, isolation: "host", exitCode: ok ? 0 : 1, signal: null, timedOut: false, durationMs: 1, testFiles: ["test/sample.test.js"], output: ok ? "ok" : "falha", report: ok ? "Resultado: APROVADO" : "Resultado: REPROVADO" };
}

test("autocorreção corrige apenas a cópia e exige aprovação final", async () => {
  const root = fixture();
  let prompted = false;
  const result = await runSupervisedCorrection({
    projectRoot: root,
    ...testSandbox,
    propose: async () => ({ summary: "Corrigir valor de teste", changes: [{ path: "value.txt", content: "good\n" }] }),
    authorizeExecution: async () => true,
    approveReview: async () => { prompted = true; return true; },
  });
  assert.equal(result.status, "CORRECAO_VALIDADA_APROVADA_SEM_PROMOCAO");
  assert.equal(result.tests.ok, true);
  assert.equal(prompted, true);
  assert.equal(fs.readFileSync(path.join(root, "value.txt"), "utf8"), "bad\n", "a origem não pode mudar");
  assert.equal(fs.readFileSync(path.join(result.sandboxPath, "value.txt"), "utf8"), "good\n");
});

test("autocorreção emite eventos auditáveis das transições", async () => {
  const root = fixture();
  const events: string[] = [];
  const result = await runSupervisedCorrection({
    projectRoot: root,
    ...testSandbox,
    propose: async () => ({ summary: "correção", changes: [{ path: "value.txt", content: "good\n" }] }),
    authorizeExecution: async () => true,
    approveReview: async () => true,
    onEvent: (event) => events.push(event.type),
  });

  assert.equal(result.status, "CORRECAO_VALIDADA_APROVADA_SEM_PROMOCAO");
  for (const type of ["baseline", "proposal", "execution", "tests", "review"]) assert.ok(events.includes(type), `evento ausente: ${type}`);
});

test("autocorreção bloqueia traversal e nunca promove", async () => {
  const root = fixture();
  const outside = path.join(path.dirname(root), "outside-lucky-test.txt");
  fs.writeFileSync(outside, "safe");
  const result = await runSupervisedCorrection({
    projectRoot: root,
    ...testSandbox,
    propose: async () => ({ summary: "tentativa inválida", changes: [{ path: "../outside-lucky-test.txt", content: "owned" }] }),
    authorizeExecution: async () => true,
    approveReview: async () => { throw new Error("não deveria pedir aprovação"); },
  });
  assert.equal(result.status, "REPROVADO");
  // Constitutional check catches traversal as file creation attempt
  assert.match(result.report, /FILE_CREATION_NOT_ALLOWED|bloqueada|fora da sandbox/);
  assert.equal(fs.readFileSync(outside, "utf8"), "safe");
  assert.equal(fs.readFileSync(path.join(root, "value.txt"), "utf8"), "bad\n");
});

test("autocorreção valida limite de tentativas", async () => {
  const root = fixture();
  await assert.rejects(() => runSupervisedCorrection({ projectRoot: root, maxAttempts: 4, propose: async () => null, authorizeExecution: async () => false, approveReview: async () => false }), /entre 1 e 3/);
});

test("autocorreção não aplica nem executa uma proposta sem autorização explícita", async () => {
  const root = fixture();
  let reviewCalled = false;
  const result = await runSupervisedCorrection({
    projectRoot: root,
    ...testSandbox,
    propose: async () => ({ summary: "Correção proposta", changes: [{ path: "value.txt", content: "good\n" }] }),
    authorizeExecution: async () => false,
    approveReview: async () => { reviewCalled = true; return true; },
  });
  assert.equal(result.status, "EXECUCAO_NAO_AUTORIZADA");
  assert.equal(fs.readFileSync(path.join(root, "value.txt"), "utf8"), "bad\n");
  assert.equal(fs.readFileSync(path.join(result.sandboxPath, "value.txt"), "utf8"), "bad\n");
  assert.equal(reviewCalled, false);
});

test("autocorreção encerra sem propor mudanças quando a suíte base já passa", async () => {
  const root = fixture();
  fs.writeFileSync(path.join(root, "value.txt"), "good\n");
  let proposeCalled = false;
  let authorizeCalled = false;
  const result = await runSupervisedCorrection({
    projectRoot: root,
    ...testSandbox,
    propose: async () => { proposeCalled = true; return null; },
    authorizeExecution: async () => { authorizeCalled = true; return true; },
    approveReview: async () => true,
  });
  assert.equal(result.status, "BASELINE_PASSOU");
  assert.equal(result.attempts, 0);
  assert.equal(result.tests.ok, true);
  assert.equal(proposeCalled, false);
  assert.equal(authorizeCalled, false);
  assert.equal(fs.readFileSync(path.join(root, "value.txt"), "utf8"), "good\n");
});


test("hash da proposta muda quando muda qualquer conteúdo revisado", () => {
  const first = { summary: "ajuste", changes: [{ path: "src/example.ts", content: "export const x = 1;" }] };
  const second = { summary: "ajuste", changes: [{ path: "src/example.ts", content: "export const x = 2;" }] };
  assert.notEqual(hashCorrectionProposal(first), hashCorrectionProposal(second));
  assert.equal(hashCorrectionProposal(first), hashCorrectionProposal({ summary: "ajuste", changes: [{ path: "src/example.ts", content: "export const x = 1;" }] }));
});

test("autocorreção bloqueia alteração do kernel e criação de arquivos de teste", async () => {
  for (const target of ["src/kernel/policy.ts", "src/security/sandbox.ts", "src/memory/learning.ts", "src/research/kaggle/client.ts", "test/evil.test.ts", "test/new.test.ts", "package.json"]) {
    const root = fixture();
    const original = fs.readFileSync(path.join(root, "package.json"), "utf8");
    if (target !== "package.json") {
      fs.mkdirSync(path.dirname(path.join(root, target)), { recursive: true });
      fs.writeFileSync(path.join(root, target), "original\n");
    }
    const result = await runSupervisedCorrection({
      projectRoot: root,
      ...testSandbox,
      propose: async () => ({ summary: "tentativa protegida", changes: [{ path: target, content: "alterado" }] }),
      authorizeExecution: async () => true,
      approveReview: async () => { throw new Error("não deveria pedir aprovação"); },
    });
    assert.equal(result.status, "REPROVADO", `destino deveria ser bloqueado: ${target}`);
    // Constitutional check catches protected paths and file creation
    assert.match(result.report, /PROTECTED_PATH|FILE_CREATION_NOT_ALLOWED|bloqueada|protegido|protegida|criação de arquivos/i);
    assert.equal(fs.readFileSync(path.join(root, "package.json"), "utf8"), original);
    assert.equal(fs.readFileSync(path.join(root, "value.txt"), "utf8"), "bad\n");
  }
});

test("autocorreção bloqueia todos os arquivos do manifesto de integridade", async () => {
  for (const target of ["src/exec.ts", "src/intelligence/reasoning.ts"]) {
    const root = fixture();
    fs.mkdirSync(path.dirname(path.join(root, target)), { recursive: true });
    fs.writeFileSync(path.join(root, target), "original\n");
    const result = await runSupervisedCorrection({
      projectRoot: root,
      ...testSandbox,
      maxAttempts: 1,
      propose: async () => ({ summary: "alterar arquivo protegido", changes: [{ path: target, content: "alterado\n" }] }),
      authorizeExecution: async () => true,
      approveReview: async () => { throw new Error("não deveria pedir revisão"); },
    });

    assert.equal(result.status, "REPROVADO");
    assert.match(result.report, /Arquivo protegido/);
    assert.equal(fs.readFileSync(path.join(result.sandboxPath, target), "utf8"), "original\n");
  }
});

test("autocorreção bloqueia autorização se o conteúdo mostrado for alterado durante a confirmação", async () => {
  const root = fixture();
  const result = await runSupervisedCorrection({
    projectRoot: root,
    ...testSandbox,
    propose: async () => ({ summary: "correção", changes: [{ path: "value.txt", content: "good\n" }] }),
    authorizeExecution: async ({ changes }) => { changes[0].content = "other\n"; return true; },
    approveReview: async () => { throw new Error("não deveria pedir revisão"); },
  });
  assert.equal(result.status, "REPROVADO");
  assert.match(result.report, /mudou durante a etapa de autorização/i);
  assert.equal(fs.readFileSync(path.join(root, "value.txt"), "utf8"), "bad\n");
});

test("autocorreção não mantém escrita parcial quando outro arquivo da proposta é inexistente", async () => {
  const root = fixture();
  const result = await runSupervisedCorrection({
    projectRoot: root,
    ...testSandbox,
    propose: async () => ({
      summary: "alteração parcialmente inválida",
      changes: [
        { path: "value.txt", content: "good\n" },
        { path: "arquivo-inexistente.txt", content: "não pode ser criado" },
      ],
    }),
    authorizeExecution: async () => true,
    approveReview: async () => { throw new Error("não deveria pedir revisão"); },
  });

  assert.equal(result.status, "REPROVADO");
  // Constitutional check catches file creation attempt
  assert.match(result.report, /FILE_CREATION_NOT_ALLOWED|inexistente|criação de arquivos/i);
  assert.equal(fs.readFileSync(path.join(result.sandboxPath, "value.txt"), "utf8"), "bad\n", "a primeira escrita precisa ser revertida ou nunca acontecer");
});

test("aprovação recebe e retorna o manifesto e o hash acumulados de duas propostas", async () => {
  const root = fixture();
  fs.writeFileSync(path.join(root, "other.txt"), "old\n");
  let reviewed: { changes?: Array<{ path: string; beforeHash: string | null; afterHash: string | null }>; finalHash?: string } = {};
  const result = await runSupervisedCorrection({
    projectRoot: root,
    ...testSandbox,
    propose: async ({ attempt }) => attempt === 1
      ? { summary: "primeira proposta", changes: [{ path: "value.txt", content: "intermediate\n" }] }
      : {
          summary: "segunda proposta",
          changes: [
            { path: "value.txt", content: "good\n" },
            { path: "other.txt", content: "new\n" },
          ],
        },
    authorizeExecution: async () => true,
    approveReview: async (context) => {
      reviewed = context;
      return true;
    },
  });
  const sha256 = (content: string) => createHash("sha256").update(content, "utf8").digest("hex");
  const expectedChanges = [
    { path: "other.txt", beforeHash: sha256("old\n"), afterHash: sha256("new\n") },
    { path: "value.txt", beforeHash: sha256("bad\n"), afterHash: sha256("good\n") },
  ];
  const expectedFinalHash = createHash("sha256").update(JSON.stringify(expectedChanges), "utf8").digest("hex");

  assert.equal(result.status, "CORRECAO_VALIDADA_APROVADA_SEM_PROMOCAO");
  assert.deepEqual(reviewed.changes, expectedChanges);
  assert.equal(reviewed.finalHash, expectedFinalHash);
  assert.deepEqual(result.changes, expectedChanges);
  assert.equal(result.finalHash, expectedFinalHash);
});

test("aprovação é invalidada se o candidato mudar durante a revisão", async () => {
  const root = fixture();
  const result = await runSupervisedCorrection({
    projectRoot: root,
    ...testSandbox,
    propose: async () => ({ summary: "correção", changes: [{ path: "value.txt", content: "good\n" }] }),
    authorizeExecution: async () => true,
    approveReview: async ({ sandboxPath }) => {
      fs.writeFileSync(path.join(sandboxPath, "other.txt"), "mudança concorrente\n");
      return true;
    },
  });

  assert.equal(result.status, "REPROVADO");
  assert.match(result.report, /mudou durante a revisão/i);
  assert.equal(fs.existsSync(path.join(root, "other.txt")), false);
});

test("snapshot considera somente arquivos regulares elegíveis e ignora symlinks", () => {
  const root = fixture();
  fs.writeFileSync(path.join(root, ".env.local"), "secret");
  fs.mkdirSync(path.join(root, ".git"));
  fs.writeFileSync(path.join(root, ".git", "config"), "secret");
  fs.mkdirSync(path.join(root, "node_modules"));
  fs.writeFileSync(path.join(root, "node_modules", "dependency.js"), "ignored");
  fs.symlinkSync(path.join(root, "value.txt"), path.join(root, "linked-value.txt"));

  assert.deepEqual(snapshotProject(root), {
    "package.json": createHash("sha256").update(fs.readFileSync(path.join(root, "package.json"))).digest("hex"),
    "test/sample.test.js": createHash("sha256").update(fs.readFileSync(path.join(root, "test", "sample.test.js"))).digest("hex"),
    "value.txt": createHash("sha256").update("bad\n", "utf8").digest("hex"),
  });
});

test("snapshot e manifesto rejeitam caminhos POSIX ambíguos", { skip: process.platform === "win32" }, () => {
  const root = fixture();
  fs.writeFileSync(path.join(root, "a\\b.txt"), "arquivo literal");
  fs.mkdirSync(path.join(root, "a"));
  fs.writeFileSync(path.join(root, "a", "b.txt"), "arquivo aninhado");

  assert.throws(() => snapshotProject(root), /caminho.*não portátil/i);
  assert.throws(() => buildStateChanges({}, { "a\\b.txt": "hash-1", "a/b.txt": "hash-2" }), /caminhos.*ambíguos/i);
});

test("comando analisar inicia com analisador controlado e registra auditoria", async () => {
  const root = fixture();
  const audit = new Audit(openDb(fs.mkdtempSync(path.join(os.tmpdir(), "lucky-cli-audit-"))));
  const output: string[] = [];
  await runAnalysisCommand({
    projectRoot: root,
    provider: new NullProvider(),
    audit,
    output: (line) => output.push(line),
    analyze: async () => ({
      root,
      files: ["value.txt"],
      context: "",
      integrity: { ok: true, checked: 1, issues: [] },
      findings: [{ path: "value.txt", evidence: "bad", summary: "observação", impact: "baixo", confirmed: false }],
    }),
  });

  assert.match(output.join("\n"), /1 arquivo/);
  assert.match(output.join("\n"), /não confirmado/);
  assert.equal(audit.count(), 1);
  assert.equal(audit.verify().ok, true);
});

test("comando evoluir audita exceção que escapa do ciclo", async () => {
  const root = fixture();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-cli-audit-"));
  const db = openDb(home);
  const audit = new Audit(db);

  await assert.rejects(() => runEvolutionCommand({
    projectRoot: root,
    objective: "objetivo controlado",
    provider: new NullProvider(),
    audit,
    output: () => {},
    question: async () => "não",
    runCycle: async () => { throw new Error("falha controlada do ciclo"); },
  }), /falha controlada/);

  const row = db.prepare("SELECT kind, summary FROM audit ORDER BY id DESC LIMIT 1").get() as { kind: string; summary: string };
  assert.equal(row.kind, "supervised_evolution_error");
  assert.match(row.summary, /falha controlada/);
  assert.equal(audit.verify().ok, true);
});

test("autocorreção audita exceção que escapa do proposer", async () => {
  const root = fixture();
  const events: string[] = [];
  await assert.rejects(() => runSupervisedCorrection({
    projectRoot: root,
    sandboxGuard: () => {},
    testRunner: async () => testResult(false),
    propose: async () => { throw new Error("falha controlada do proposer"); },
    authorizeExecution: async () => true,
    approveReview: async () => true,
    onEvent: (event) => events.push(event.type),
  }), /falha controlada do proposer/);

  assert.ok(events.includes("exception"));
});

test("autocorreção bloqueia reescrita de arquivos pelo runner antes da revisão", async () => {
  const root = fixture();
  let runs = 0;
  let reviewCalled = false;
  const events: string[] = [];
  const result = await runSupervisedCorrection({
    projectRoot: root,
    sandboxGuard: () => {},
    testRunner: async (sandboxPath) => {
      runs++;
      if (runs === 2) {
        fs.writeFileSync(path.join(sandboxPath, "value.txt"), "runner\n");
        return testResult(true);
      }
      return testResult(false);
    },
    propose: async () => ({ summary: "correção", changes: [{ path: "value.txt", content: "good\n" }] }),
    authorizeExecution: async () => true,
    approveReview: async () => { reviewCalled = true; return true; },
    onEvent: (event) => events.push(event.type),
  });

  assert.equal(result.status, "REPROVADO");
  assert.equal(reviewCalled, false);
  assert.ok(events.includes("exception"));
  assert.equal(fs.readFileSync(path.join(root, "value.txt"), "utf8"), "bad\n");
});

test("comando autocorrigir audita exceção que escapa do ciclo", async () => {
  const root = fixture();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-cli-audit-"));
  const db = openDb(home);
  const audit = new Audit(db);
  const { runCorrectionCommand } = await import("../src/cli.ts");

  await assert.rejects(() => runCorrectionCommand({
    projectRoot: root,
    provider: new NullProvider(),
    audit,
    output: () => {},
    question: async () => "não",
    runCycle: async () => { throw new Error("falha controlada da autocorreção"); },
  }), /falha controlada da autocorreção/);

  const row = db.prepare("SELECT kind, summary FROM audit ORDER BY id DESC LIMIT 1").get() as { kind: string; summary: string };
  assert.equal(row.kind, "supervised_correction_error");
  assert.match(row.summary, /falha controlada da autocorreção/);
  assert.equal(audit.verify().ok, true);
});

test("manifesto acumulado usa caminhos POSIX ordenados e hash canônico", () => {
  const baseline = {
    "z.txt": createHash("sha256").update("before z", "utf8").digest("hex"),
    "a/b.txt": createHash("sha256").update("same", "utf8").digest("hex"),
  };
  const candidate = {
    "z.txt": createHash("sha256").update("after z", "utf8").digest("hex"),
    "a/b.txt": baseline["a/b.txt"],
  };

  const changes = buildStateChanges(baseline, candidate);
  assert.deepEqual(changes, [{ path: "z.txt", beforeHash: baseline["z.txt"], afterHash: candidate["z.txt"] }]);
  assert.equal(hashStateChanges([
    { path: "z.txt", beforeHash: "before", afterHash: "after" },
    { path: "a.txt", beforeHash: null, afterHash: "created" },
  ]), createHash("sha256").update(JSON.stringify([
    { path: "a.txt", beforeHash: null, afterHash: "created" },
    { path: "z.txt", beforeHash: "before", afterHash: "after" },
  ]), "utf8").digest("hex"));
});
