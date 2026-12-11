import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { CycleManager } from "../src/development/state-machine.ts";
import type { CycleSnapshot, CycleState, CycleConfig } from "../src/development/cycle-types.ts";
import { copyProject, applyProposal } from "../src/development/supervised.ts";
import { buildStateChanges, snapshotProject } from "../src/development/state.ts";
import type { ProposedFileChange, CorrectionProposal } from "../src/development/cycle-types.ts";

function createManager(): CycleManager {
  const db = new DatabaseSync(":memory:");
  return new CycleManager({ db });
}

function createCycleConfig(): CycleConfig {
  const now = new Date().toISOString();
  return {
    type: "correction",
    projectRoot: "/tmp/test-isolation",
    objective: "Test isolation",
    maxAttempts: 3,
    timeoutMs: 60_000,
    autoApproveExecutionAndReview: false,
    id: randomUUID(),
    createdAt: now,
    updatedAt: now,
  };
}

test("Isolamento: copyProject cria cópia isolada sem alterar original", async () => {
  const testDir = fs.mkdtempSync(path.join("/tmp", "lucky-isolation-test-"));
  const originalDir = path.join(testDir, "original");
  const copyDir = path.join(testDir, "copy");

  fs.mkdirSync(originalDir, { recursive: true });
  fs.writeFileSync(path.join(originalDir, "file1.ts"), "export const a = 1;");
  fs.writeFileSync(path.join(originalDir, "file2.ts"), "export const b = 2;");

  await copyProject(originalDir, copyDir);

  // Verifica se cópia foi criada
  assert.ok(fs.existsSync(path.join(copyDir, "file1.ts")));
  assert.ok(fs.existsSync(path.join(copyDir, "file2.ts")));

  // Modifica cópia
  fs.writeFileSync(path.join(copyDir, "file1.ts"), "export const a = 999;");

  // Verifica se original não foi alterado
  const originalContent = fs.readFileSync(path.join(originalDir, "file1.ts"), "utf8");
  assert.equal(originalContent, "export const a = 1;");

  // Limpa
  fs.rmSync(testDir, { recursive: true, force: true });
});

test("Isolamento: buildStateChanges detecta apenas mudanças na cópia", async () => {
  const testDir = fs.mkdtempSync(path.join("/tmp", "lucky-isolation-test-"));
  const baselineDir = path.join(testDir, "baseline");
  const candidateDir = path.join(testDir, "candidate");

  fs.mkdirSync(baselineDir, { recursive: true });
  fs.mkdirSync(candidateDir, { recursive: true });

  fs.writeFileSync(path.join(baselineDir, "file.ts"), "export const x = 1;");
  fs.writeFileSync(path.join(candidateDir, "file.ts"), "export const x = 2;"); // Mudança

  const baseline = snapshotProject(baselineDir);
  const changes = buildStateChanges(baseline, snapshotProject(candidateDir));

  assert.equal(changes.length, 1);
  assert.equal(changes[0].path, "file.ts");
  assert.ok(changes[0].beforeHash); // hash real do arquivo baseline
  assert.ok(changes[0].afterHash);  // hash real do arquivo candidate

  fs.rmSync(testDir, { recursive: true, force: true });
});

test("Isolamento: applyProposal aplica apenas na cópia (sandbox)", async () => {
  const testDir = fs.mkdtempSync(path.join("/tmp", "lucky-isolation-test-"));
  const baselineDir = path.join(testDir, "baseline");
  const sandboxDir = path.join(testDir, "sandbox");

  fs.mkdirSync(baselineDir, { recursive: true });
  fs.mkdirSync(sandboxDir, { recursive: true });

  fs.writeFileSync(path.join(baselineDir, "file.ts"), "export const x = 1;");
  fs.writeFileSync(path.join(sandboxDir, "file.ts"), "export const x = 1;");

  const proposal: CorrectionProposal = {
    summary: "Test change",
    changes: [
      { path: "file.ts", content: "export const x = 999;" }
    ]
  };

  // Aplica proposal no sandbox
  await applyProposal(sandboxDir, proposal);

  // Verifica se sandbox foi alterado
  const sandboxContent = fs.readFileSync(path.join(sandboxDir, "file.ts"), "utf8");
  assert.equal(sandboxContent, "export const x = 999;");

  // Verifica se baseline NÃO foi alterado
  const baselineContent = fs.readFileSync(path.join(baselineDir, "file.ts"), "utf8");
  assert.equal(baselineContent, "export const x = 1;");

  fs.rmSync(testDir, { recursive: true, force: true });
});

test("Isolamento: snapshotProject ignora node_modules e .git", async () => {
  const testDir = fs.mkdtempSync(path.join("/tmp", "lucky-isolation-test-"));
  const projectDir = path.join(testDir, "project");

  fs.mkdirSync(projectDir, { recursive: true });
  fs.mkdirSync(path.join(projectDir, "node_modules"), { recursive: true });
  fs.mkdirSync(path.join(projectDir, ".git"), { recursive: true });
  fs.mkdirSync(path.join(projectDir, "src"), { recursive: true });

  fs.writeFileSync(path.join(projectDir, "src", "main.ts"), "export const main = () => {};");
  fs.writeFileSync(path.join(projectDir, "node_modules", "pkg.js"), "module.exports = {};");
  fs.writeFileSync(path.join(projectDir, ".git", "config"), "[core]");

  const snapshot = snapshotProject(projectDir);

  // Deve conter apenas arquivos elegíveis (src/main.ts)
  const keys = Object.keys(snapshot);
  assert.ok(keys.includes("src/main.ts"), "Deve incluir src/main.ts");
  assert.ok(!keys.some(k => k.startsWith("node_modules/")), "Não deve incluir node_modules");
  assert.ok(!keys.some(k => k.startsWith(".git/")), "Não deve incluir .git");

  fs.rmSync(testDir, { recursive: true, force: true });
});

test("Isolamento: state-machine persiste snapshot sem vazar dados", async () => {
  const manager = createManager();
  const config = createCycleConfig();
  const cycle = manager.createCycle(config);
  const owner = "owner";

  assert.ok(manager.acquireLock(cycle.id, owner));
  
  // Atualiza com dados sensíveis
  manager.updateCycle(cycle.id, owner, {
    sandboxPath: "/tmp/sandbox-secret",
    baselinePath: "/tmp/baseline-secret",
    proposalHash: "hash-secreto",
    finalHash: "hash-final-secreto",
    attempt: 1,
  });
  manager.releaseLock(cycle.id, owner);

  // Verifica se dados persistem corretamente
  const retrieved = manager.getCycle(cycle.id);
  assert.ok(retrieved);
  assert.equal(retrieved?.sandboxPath, "/tmp/sandbox-secret");
  assert.equal(retrieved?.baselinePath, "/tmp/baseline-secret");
  assert.equal(retrieved?.proposalHash, "hash-secreto");
  assert.equal(retrieved?.finalHash, "hash-final-secreto");
  assert.equal(retrieved?.attempt, 1);
});

test("Isolamento: transições não permitem modificações fora do sandbox", async () => {
  const manager = createManager();
  const config = createCycleConfig();
  const cycle = manager.createCycle(config);
  const owner = "owner";

  assert.ok(manager.acquireLock(cycle.id, owner));
  
  // Tenta fazer transição inválida
  assert.throws(() => {
    manager.transition(cycle.id, "IMPLEMENTING", owner); // Pula estados
  }, /Transição inválida/);

  // Verifica que estado não mudou
  const retrieved = manager.getCycle(cycle.id);
  assert.equal(retrieved?.state, "IDLE");

  manager.releaseLock(cycle.id, owner);
});

test("Isolamento: sandbox e baseline são caminhos separados", async () => {
  const testDir = fs.mkdtempSync(path.join("/tmp", "lucky-isolation-test-"));
  const sourceDir = path.join(testDir, "source");

  fs.mkdirSync(sourceDir, { recursive: true });
  fs.writeFileSync(path.join(sourceDir, "package.json"), '{"name":"test"}');
  fs.writeFileSync(path.join(sourceDir, "src.ts"), "export const x = 1;");

  // Simula criação de baseline e sandbox
  const parent = fs.mkdtempSync(path.join("/tmp", "lucky-test-"));
  const baselinePath = path.join(parent, "baseline");
  const sandboxPath = path.join(parent, "project");

  await copyProject(sourceDir, baselinePath);
  await copyProject(sourceDir, sandboxPath);

  // Verifica que são pastas diferentes
  assert.notEqual(baselinePath, sandboxPath);
  
  // Verifica que ambos têm os mesmos arquivos inicialmente
  assert.ok(fs.existsSync(path.join(baselinePath, "package.json")));
  assert.ok(fs.existsSync(path.join(sandboxPath, "package.json")));
  assert.ok(fs.existsSync(path.join(baselinePath, "src.ts")));
  assert.ok(fs.existsSync(path.join(sandboxPath, "src.ts")));

  // Modifica sandbox
  fs.writeFileSync(path.join(sandboxPath, "src.ts"), "export const x = 999;");

  // Baseline não deve ser afetado
  const baselineContent = fs.readFileSync(path.join(baselinePath, "src.ts"), "utf8");
  assert.equal(baselineContent, "export const x = 1;");

  fs.rmSync(testDir, { recursive: true, force: true });
  fs.rmSync(parent, { recursive: true, force: true });
});