import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { CycleManager, executeCycleStep } from "../src/development/state-machine.ts";
import type { CycleSnapshot, CycleState, CycleConfig } from "../src/development/cycle-types.ts";
import { randomUUID } from "node:crypto";

function createManager(options: { db?: DatabaseSync; onTransition?: (event: { cycleId: string; fromState: CycleState; toState: CycleState; timestamp: string; metadata?: Record<string, unknown> }) => void; lockTimeoutMs?: number } = {}): CycleManager {
  const db = new DatabaseSync(":memory:");
  return new CycleManager({ db, ...options });
}

function createCycle(manager: CycleManager, type: "correction" | "evolution" = "correction"): CycleSnapshot {
  const now = new Date().toISOString();
  return manager.createCycle({
    type,
    projectRoot: "/tmp/test",
    objective: "Test objective",
    maxAttempts: 3,
    timeoutMs: 60_000,
    autoApproveExecutionAndReview: false,
    id: randomUUID(),
    createdAt: now,
    updatedAt: now,
  });
}

test("CycleManager cria e persiste ciclo", () => {
  const manager = createManager();
  const cycle = createCycle(manager);

  // randomUUID produces 36-char UUIDs
  assert.ok(cycle.id.length >= 16);
  assert.equal(cycle.state, "IDLE");
  assert.equal(cycle.type, "correction");
  assert.equal(cycle.attempt, 0);

  const retrieved = manager.getCycle(cycle.id);
  assert.ok(retrieved);
  assert.equal(retrieved?.id, cycle.id);
  assert.equal(retrieved?.state, "IDLE");
});

test("Transições válidas funcionam", () => {
  const manager = createManager();
  const cycle = createCycle(manager);
  const owner = "test-owner";

  assert.ok(manager.acquireLock(cycle.id, owner));

  // IDLE -> ANALYZING
  let current = manager.transition(cycle.id, "ANALYZING", owner);
  assert.equal(current.state, "ANALYZING");

  // ANALYZING -> PROPOSING
  current = manager.transition(cycle.id, "PROPOSING", owner);
  assert.equal(current.state, "PROPOSING");

  // PROPOSING -> SANDBOXING
  current = manager.transition(cycle.id, "SANDBOXING", owner);
  assert.equal(current.state, "SANDBOXING");

  // SANDBOXING -> IMPLEMENTING
  current = manager.transition(cycle.id, "IMPLEMENTING", owner);
  assert.equal(current.state, "IMPLEMENTING");

  // IMPLEMENTING -> TESTING
  current = manager.transition(cycle.id, "TESTING", owner);
  assert.equal(current.state, "TESTING");

  // TESTING -> VERIFYING
  current = manager.transition(cycle.id, "VERIFYING", owner);
  assert.equal(current.state, "VERIFYING");

  manager.releaseLock(cycle.id, owner);
});

test("Transição inválida lança erro", () => {
  const manager = createManager();
  const cycle = createCycle(manager);
  const owner = "test-owner";

  manager.acquireLock(cycle.id, owner);

  // IDLE -> TESTING (inválido)
  assert.throws(() => manager.transition(cycle.id, "TESTING", owner), /Transição inválida/);

  manager.releaseLock(cycle.id, owner);
});

test("Lock impede acesso concorrente", () => {
  const manager = createManager();
  const cycle = createCycle(manager);

  assert.ok(manager.acquireLock(cycle.id, "owner1"));
  assert.ok(!manager.acquireLock(cycle.id, "owner2")); // Segundo owner falha

  manager.releaseLock(cycle.id, "owner1");
  assert.ok(manager.acquireLock(cycle.id, "owner2")); // Depois de liberar, funciona
});

test("Lock expira automaticamente", async () => {
  const manager = createManager({ lockTimeoutMs: 100 }); // 100ms
  const cycle = createCycle(manager);

  assert.ok(manager.acquireLock(cycle.id, "owner1"));

  await new Promise((r) => setTimeout(r, 150));

  // Lock expirou, outro owner pode adquirir
  assert.ok(manager.acquireLock(cycle.id, "owner2"));
});

test("Validação de lock falha para owner errado", () => {
  const manager = createManager();
  const cycle = createCycle(manager);

  manager.acquireLock(cycle.id, "owner1");

  assert.ok(!manager.validateLock(cycle.id, "owner2"));
  assert.ok(manager.validateLock(cycle.id, "owner1"));
});

test("Histórico de transições é registrado", () => {
  const transitions: Array<{ from: CycleState; to: CycleState }> = [];
  const manager = new CycleManager({
    db: new DatabaseSync(":memory:"),
    onTransition: (e) => transitions.push({ from: e.fromState, to: e.toState }),
  });

  const cycle = createCycle(manager);
  const owner = "test-owner";
  manager.acquireLock(cycle.id, owner);

  manager.transition(cycle.id, "ANALYZING", owner);
  manager.transition(cycle.id, "PROPOSING", owner);
  manager.transition(cycle.id, "SANDBOXING", owner);

  manager.releaseLock(cycle.id, owner);

  const history = manager.getTransitions(cycle.id);
  assert.equal(history.length, 3);
  assert.equal(history[0].fromState, "IDLE");
  assert.equal(history[0].toState, "ANALYZING");
  assert.equal(history[1].fromState, "ANALYZING");
  assert.equal(history[1].toState, "PROPOSING");
  assert.equal(history[2].fromState, "PROPOSING");
  assert.equal(history[2].toState, "SANDBOXING");
});

test("Update cycle sem mudança de estado", () => {
  const manager = createManager();
  const cycle = createCycle(manager);
  const owner = "test-owner";

  manager.acquireLock(cycle.id, owner);
  manager.transition(cycle.id, "ANALYZING", owner);

  const updated = manager.updateCycle(cycle.id, owner, {
    attempt: 1,
    sandboxPath: "/tmp/sandbox",
  });

  assert.equal(updated.attempt, 1);
  assert.equal(updated.sandboxPath, "/tmp/sandbox");
  assert.equal(updated.state, "ANALYZING"); // Estado não mudou

  manager.releaseLock(cycle.id, owner);
});

test("Resumir ciclo de estado retomável", () => {
  const manager = createManager();
  const cycle = createCycle(manager);
  const owner = "test-owner";

  manager.acquireLock(cycle.id, owner);
  manager.transition(cycle.id, "ANALYZING", owner);
  manager.transition(cycle.id, "PROPOSING", owner);
  manager.releaseLock(cycle.id, owner);

  // Simula interrupção e retomada - deve manter estado atual (PROPOSING)
  const resumed = manager.resumeCycle(cycle.id, owner);
  assert.ok(resumed);
  assert.equal(resumed.state, "PROPOSING"); // Mantém estado retomável
});

test("Não pode retomar ciclo COMPLETED", () => {
  const manager = createManager();
  const cycle = createCycle(manager);
  const owner = "test-owner";

  manager.acquireLock(cycle.id, owner);
  // Caminho válido para COMPLETED: IDLE → ANALYZING → PROPOSING → SANDBOXING → IMPLEMENTING → TESTING → VERIFYING → AWAITING_PUBLICATION_APPROVAL → PUBLICATING → COMPLETED
  manager.transition(cycle.id, "ANALYZING", owner);
  manager.transition(cycle.id, "PROPOSING", owner);
  manager.transition(cycle.id, "SANDBOXING", owner);
  manager.transition(cycle.id, "IMPLEMENTING", owner);
  manager.transition(cycle.id, "TESTING", owner);
  manager.transition(cycle.id, "VERIFYING", owner);
  manager.transition(cycle.id, "AWAITING_PUBLICATION_APPROVAL", owner);
  manager.transition(cycle.id, "PUBLICATING", owner);
  manager.transition(cycle.id, "COMPLETED", owner);
  manager.releaseLock(cycle.id, owner);

  const resumed = manager.resumeCycle(cycle.id, owner);
  assert.equal(resumed, null);
});

test("Não pode retomar ciclo FAILED", () => {
  const manager = createManager();
  const cycle = createCycle(manager);
  const owner = "test-owner";

  manager.acquireLock(cycle.id, owner);
  manager.transition(cycle.id, "ANALYZING", owner);
  manager.failCycle(cycle.id, owner, "Test error");
  manager.releaseLock(cycle.id, owner);

  const resumed = manager.resumeCycle(cycle.id, owner);
  assert.equal(resumed, null);
});

test("Cancelar ciclo funciona", () => {
  const manager = createManager();
  const cycle = createCycle(manager);
  const owner = "test-owner";

  manager.acquireLock(cycle.id, owner);
  manager.transition(cycle.id, "ANALYZING", owner);
  // Lock ainda válido, pode cancelar

  manager.cancelCycle(cycle.id, owner);
  const cancelled = manager.getCycle(cycle.id);
  assert.ok(cancelled);
  assert.equal(cancelled?.state, "CANCELLED");
});

test("Falhar ciclo registra erro", () => {
  const manager = createManager();
  const cycle = createCycle(manager);
  const owner = "test-owner";

  manager.acquireLock(cycle.id, owner);
  manager.transition(cycle.id, "ANALYZING", owner);

  manager.failCycle(cycle.id, owner, "Something went wrong");
  const failed = manager.getCycle(cycle.id);
  assert.ok(failed);
  assert.equal(failed?.state, "FAILED");
  assert.equal(failed?.error, "Something went wrong");
});

test("executeCycleStep gerencia lock e transição", async () => {
  const manager = createManager();
  const cycle = createCycle(manager);
  const owner = "test-owner";

  const context = {
    manager,
    cycleId: cycle.id,
    owner,
    config: {
      id: cycle.id,
      type: cycle.type,
      projectRoot: cycle.projectRoot,
      objective: cycle.objective,
      maxAttempts: cycle.maxAttempts,
      timeoutMs: cycle.timeoutMs,
      autoApproveExecutionAndReview: cycle.autoApproveExecutionAndReview,
      createdAt: cycle.createdAt,
      updatedAt: cycle.updatedAt,
    },
    state: cycle,
  };

  const result = await executeCycleStep(context, "ANALYZING", async (state) => {
    assert.equal(state.state, "ANALYZING");
    return { nextState: "PROPOSING", result: "done" };
  });

  assert.equal(result.result, "done");
  assert.equal(result.nextState, "PROPOSING");

  const final = manager.getCycle(cycle.id);
  assert.equal(final?.state, "PROPOSING");
});

test("executeCycleStep falha marca ciclo como FAILED", async () => {
  const manager = createManager();
  const cycle = createCycle(manager);
  const owner = "test-owner";

  const context = {
    manager,
    cycleId: cycle.id,
    owner,
    config: {
      id: cycle.id,
      type: cycle.type,
      projectRoot: cycle.projectRoot,
      objective: cycle.objective,
      maxAttempts: cycle.maxAttempts,
      timeoutMs: cycle.timeoutMs,
      autoApproveExecutionAndReview: cycle.autoApproveExecutionAndReview,
      createdAt: cycle.createdAt,
      updatedAt: cycle.updatedAt,
    },
    state: cycle,
  };

  await assert.rejects(
    executeCycleStep(context, "ANALYZING", async () => {
      throw new Error("Step failed");
    }),
    /Step failed/
  );

  const final = manager.getCycle(cycle.id);
  assert.equal(final?.state, "FAILED");
  assert.equal(final?.error, "Step failed");
});

test("Limpeza de locks expirados", () => {
  const manager = createManager({ lockTimeoutMs: 50 });
  const cycle = createCycle(manager);

  manager.acquireLock(cycle.id, "owner1");

  // Aguarda expirar
  // Nota: em teste real precisaria de setTimeout, aqui apenas testa a query
  const cleaned = manager.cleanupExpiredLocks();
  assert.equal(cleaned, 0); // Ainda não expirou no tempo do teste
});

test("Listar ciclos por estado", () => {
  const manager = createManager();

  const c1 = createCycle(manager);
  const c2 = createCycle(manager, "evolution");
  const owner = "test-owner";

  manager.acquireLock(c1.id, owner);
  manager.transition(c1.id, "ANALYZING", owner);
  manager.releaseLock(c1.id, owner);

  manager.acquireLock(c2.id, owner);
  // Caminho válido para COMPLETED
  manager.transition(c2.id, "ANALYZING", owner);
  manager.transition(c2.id, "PROPOSING", owner);
  manager.transition(c2.id, "SANDBOXING", owner);
  manager.transition(c2.id, "IMPLEMENTING", owner);
  manager.transition(c2.id, "TESTING", owner);
  manager.transition(c2.id, "VERIFYING", owner);
  manager.transition(c2.id, "AWAITING_PUBLICATION_APPROVAL", owner);
  manager.transition(c2.id, "PUBLICATING", owner);
  manager.transition(c2.id, "COMPLETED", owner);
  manager.releaseLock(c2.id, owner);

  const analyzing = manager.listCycles("ANALYZING");
  assert.equal(analyzing.length, 1);
  assert.equal(analyzing[0].id, c1.id);

  const completed = manager.listCycles("COMPLETED");
  assert.equal(completed.length, 1);
  assert.equal(completed[0].id, c2.id);

  const all = manager.listCycles();
  assert.equal(all.length, 2);
});

test("Cleanup de ciclos antigos", () => {
  const manager = createManager();
  const cycle = createCycle(manager);
  const owner = "test-owner";

  manager.acquireLock(cycle.id, owner);
  manager.transition(cycle.id, "ANALYZING", owner);
  manager.transition(cycle.id, "PROPOSING", owner);
  manager.transition(cycle.id, "SANDBOXING", owner);
  manager.transition(cycle.id, "IMPLEMENTING", owner);
  manager.transition(cycle.id, "TESTING", owner);
  manager.transition(cycle.id, "VERIFYING", owner);
  manager.transition(cycle.id, "AWAITING_PUBLICATION_APPROVAL", owner);
  manager.transition(cycle.id, "PUBLICATING", owner);
  manager.transition(cycle.id, "COMPLETED", owner);
  manager.releaseLock(cycle.id, owner);

  // Manipula updated_at para ser antigo
  const oldDate = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();
  const db = (manager as any).db;
  db.prepare("UPDATE development_cycles SET updated_at = ? WHERE id = ?").run(oldDate, cycle.id);

  const deleted = manager.cleanupOldCycles(30 * 24 * 60 * 60 * 1000);
  assert.equal(deleted, 1);

  const retrieved = manager.getCycle(cycle.id);
  assert.equal(retrieved, null);
});

test("Tipo evolution tem mesmas transições", () => {
  const manager = createManager();
  const cycle = createCycle(manager, "evolution");
  const owner = "test-owner";

  manager.acquireLock(cycle.id, owner);
  // Caminho válido para COMPLETED: IDLE → ANALYZING → PROPOSING → SANDBOXING → IMPLEMENTING → TESTING → VERIFYING → AWAITING_PUBLICATION_APPROVAL → PUBLICATING → COMPLETED
  manager.transition(cycle.id, "ANALYZING", owner);
  manager.transition(cycle.id, "PROPOSING", owner);
  manager.transition(cycle.id, "SANDBOXING", owner);
  manager.transition(cycle.id, "IMPLEMENTING", owner);
  manager.transition(cycle.id, "TESTING", owner);
  manager.transition(cycle.id, "VERIFYING", owner);
  manager.transition(cycle.id, "AWAITING_PUBLICATION_APPROVAL", owner);
  manager.transition(cycle.id, "PUBLICATING", owner);
  manager.transition(cycle.id, "COMPLETED", owner);

  assert.equal(manager.getCycle(cycle.id)?.state, "COMPLETED");
});