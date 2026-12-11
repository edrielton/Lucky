import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { CycleManager, executeCycleStep, executeCycleStepFull } from "../src/development/state-machine.ts";
import type { CycleSnapshot, CycleState, CycleConfig, CycleExecutionContext } from "../src/development/cycle-types.ts";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

function createManager(options: { db?: DatabaseSync; onTransition?: (event: { cycleId: string; fromState: CycleState; toState: CycleState; timestamp: string; metadata?: Record<string, unknown> }) => void; lockTimeoutMs?: number } = {}): CycleManager {
  const db = new DatabaseSync(":memory:");
  return new CycleManager({ db, ...options });
}

function createCycleConfig(type: "correction" | "evolution" = "correction"): CycleConfig {
  const now = new Date().toISOString();
  return {
    type,
    projectRoot: "/tmp/test",
    objective: "Test objective",
    maxAttempts: 3,
    timeoutMs: 60_000,
    autoApproveExecutionAndReview: false,
    id: randomUUID(),
    createdAt: now,
    updatedAt: now,
  };
}

test("Interrupção e retomada: ciclo interrompido em PROPOSING pode ser retomado", async () => {
  const manager = createManager();
  const config = createCycleConfig();
  const cycle = manager.createCycle(config);
  const owner = "test-owner";

  // Adquire lock e transiciona para PROPOSING
  assert.ok(manager.acquireLock(cycle.id, owner));
  manager.transition(cycle.id, "ANALYZING", owner);
  manager.transition(cycle.id, "PROPOSING", owner);
  manager.releaseLock(cycle.id, owner);

  // Simula interrupção (processo morre antes de completar)
  // Tenta retomar
  const resumed = manager.resumeCycle(cycle.id, owner);
  assert.ok(resumed, "Ciclo deve ser retomável em PROPOSING");
  assert.equal(resumed?.state, "PROPOSING");
  assert.ok(resumed?.id === cycle.id);
});

test("Interrupção e retomada: ciclo interrompido em IMPLEMENTING pode ser retomado", async () => {
  const manager = createManager();
  const config = createCycleConfig();
  const cycle = manager.createCycle(config);
  const owner = "test-owner";

  assert.ok(manager.acquireLock(cycle.id, owner));
  manager.transition(cycle.id, "ANALYZING", owner);
  manager.transition(cycle.id, "PROPOSING", owner);
  manager.transition(cycle.id, "SANDBOXING", owner);
  manager.transition(cycle.id, "IMPLEMENTING", owner);
  manager.releaseLock(cycle.id, owner);

  const resumed = manager.resumeCycle(cycle.id, owner);
  assert.ok(resumed, "Ciclo deve ser retomável em IMPLEMENTING");
  assert.equal(resumed?.state, "IMPLEMENTING");
});

test("Interrupção e retomada: ciclo NÃO pode ser retomado se estiver em COMPLETED", async () => {
  const manager = createManager();
  const config = createCycleConfig();
  const cycle = manager.createCycle(config);
  const owner = "test-owner";

  assert.ok(manager.acquireLock(cycle.id, owner));
  // Completa o ciclo todo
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
  assert.equal(resumed, null, "Ciclo COMPLETED não deve ser retomável");
});

test("Interrupção e retomada: ciclo NÃO pode ser retomado se estiver em FAILED", async () => {
  const manager = createManager();
  const config = createCycleConfig();
  const cycle = manager.createCycle(config);
  const owner = "test-owner";

  assert.ok(manager.acquireLock(cycle.id, owner));
  manager.transition(cycle.id, "ANALYZING", owner);
  manager.failCycle(cycle.id, owner, "Erro simulado");
  manager.releaseLock(cycle.id, owner);

  const resumed = manager.resumeCycle(cycle.id, owner);
  assert.equal(resumed, null, "Ciclo FAILED não deve ser retomável");
});

test("Interrupção e retomada: persistência de dados durante interrupção", async () => {
  const manager = createManager();
  const config = createCycleConfig();
  const cycle = manager.createCycle(config);
  const owner = "test-owner";

  assert.ok(manager.acquireLock(cycle.id, owner));
  manager.transition(cycle.id, "ANALYZING", owner);
  
  // Atualiza dados do ciclo
  manager.updateCycle(cycle.id, owner, {
    sandboxPath: "/tmp/sandbox",
    baselinePath: "/tmp/baseline",
    attempt: 1,
  });
  manager.releaseLock(cycle.id, owner);

  // Retoma e verifica se dados persistem
  const resumed = manager.resumeCycle(cycle.id, owner);
  assert.ok(resumed);
  assert.equal(resumed?.sandboxPath, "/tmp/sandbox");
  assert.equal(resumed?.baselinePath, "/tmp/baseline");
  assert.equal(resumed?.attempt, 1);
});

test("Interrupção e retomada: executeCycleStepFull persiste estado após erro", async () => {
  const manager = createManager();
  const config = createCycleConfig();
  const cycle = manager.createCycle(config);
  const owner = "test-owner";

  const context: CycleExecutionContext = {
    manager,
    cycleId: cycle.id,
    owner,
    config,
    state: cycle,
  };

  // Executa uma step que falha
  try {
    await executeCycleStepFull(context, "ANALYZING", async (state) => {
      throw new Error("Erro simulado na step");
    });
  } catch (e) {
    // Esperado
  }

  // Verifica se o ciclo foi marcado como FAILED
  const failed = manager.getCycle(cycle.id);
  assert.ok(failed);
  assert.equal(failed?.state, "FAILED");
  assert.ok(failed?.error?.includes("Erro simulado"));
});

test("Interrupção e retomada: lock expira e permite retomada por outro owner", async () => {
  const manager = createManager({ lockTimeoutMs: 10 }); // 10ms
  const config = createCycleConfig();
  const cycle = manager.createCycle(config);
  const owner1 = "owner-1";
  const owner2 = "owner-2";

  assert.ok(manager.acquireLock(cycle.id, owner1));
  manager.transition(cycle.id, "ANALYZING", owner1);
  manager.releaseLock(cycle.id, owner1);

  // Aguarda lock expirar
  await new Promise(resolve => setTimeout(resolve, 20));

  // Outro owner deve conseguir adquirir lock
  assert.ok(manager.acquireLock(cycle.id, owner2));
  manager.transition(cycle.id, "PROPOSING", owner2);
  manager.releaseLock(cycle.id, owner2);

  const resumed = manager.resumeCycle(cycle.id, owner2);
  assert.ok(resumed);
  assert.equal(resumed?.state, "PROPOSING");
});