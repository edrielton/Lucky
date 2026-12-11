import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { CycleManager } from "../src/development/state-machine.ts";
import type { CycleSnapshot, CycleState, CycleConfig } from "../src/development/cycle-types.ts";
import { randomUUID } from "node:crypto";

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

test("Concorrência: dois owners não podem adquirir lock simultaneamente", async () => {
  const manager = createManager();
  const config = createCycleConfig();
  const cycle = manager.createCycle(config);
  const owner1 = "owner-1";
  const owner2 = "owner-2";

  // Owner 1 adquire lock
  assert.ok(manager.acquireLock(cycle.id, owner1));
  
  // Owner 2 tenta adquirir (deve falhar)
  assert.ok(!manager.acquireLock(cycle.id, owner2), "Owner 2 não deve conseguir lock enquanto owner 1 tem");
});

test("Concorrência: owner correto pode re-adquirir lock", async () => {
  const manager = createManager();
  const config = createCycleConfig();
  const cycle = manager.createCycle(config);
  const owner = "owner";

  assert.ok(manager.acquireLock(cycle.id, owner));
  assert.ok(manager.acquireLock(cycle.id, owner), "Mesmo owner deve poder re-adquirir lock");
});

test("Concorrência: transição falha sem lock válido", async () => {
  const manager = createManager();
  const config = createCycleConfig();
  const cycle = manager.createCycle(config);
  const owner1 = "owner-1";
  const owner2 = "owner-2";

  assert.ok(manager.acquireLock(cycle.id, owner1));
  
  // Owner 2 tenta transicionar sem lock
  assert.throws(() => {
    manager.transition(cycle.id, "ANALYZING", owner2);
  }, /Lock inválido/);
});

test("Concorrência: updateCycle falha sem lock válido", async () => {
  const manager = createManager();
  const config = createCycleConfig();
  const cycle = manager.createCycle(config);
  const owner1 = "owner-1";
  const owner2 = "owner-2";

  assert.ok(manager.acquireLock(cycle.id, owner1));
  
  // Owner 2 tenta update sem lock
  assert.throws(() => {
    manager.updateCycle(cycle.id, owner2, { attempt: 2 });
  }, /Lock inválido/);
});

test("Concorrência: lock expira e permite novo owner", async () => {
  const manager = createManager({ lockTimeoutMs: 10 });
  const config = createCycleConfig();
  const cycle = manager.createCycle(config);
  const owner1 = "owner-1";
  const owner2 = "owner-2";

  assert.ok(manager.acquireLock(cycle.id, owner1));
  assert.ok(!manager.acquireLock(cycle.id, owner2));
  
  // Aguarda expiração
  await new Promise(resolve => setTimeout(resolve, 20));
  
  // Owner 2 agora deve conseguir
  assert.ok(manager.acquireLock(cycle.id, owner2));
});

test("Concorrência: validação de lock falha para owner errado", async () => {
  const manager = createManager();
  const config = createCycleConfig();
  const cycle = manager.createCycle(config);
  const owner1 = "owner-1";
  const owner2 = "owner-2";

  assert.ok(manager.acquireLock(cycle.id, owner1));
  assert.ok(!manager.validateLock(cycle.id, owner2), "Lock não deve validar para owner errado");
  assert.ok(manager.validateLock(cycle.id, owner1), "Lock deve validar para owner correto");
});

test("Concorrência: releaseLock libera lock para outro owner", async () => {
  const manager = createManager();
  const config = createCycleConfig();
  const cycle = manager.createCycle(config);
  const owner1 = "owner-1";
  const owner2 = "owner-2";

  assert.ok(manager.acquireLock(cycle.id, owner1));
  manager.releaseLock(cycle.id, owner1);
  
  // Owner 2 deve conseguir após release
  assert.ok(manager.acquireLock(cycle.id, owner2));
});

test("Concorrência: releaseLock falha se owner errado tentar liberar", async () => {
  const manager = createManager();
  const config = createCycleConfig();
  const cycle = manager.createCycle(config);
  const owner1 = "owner-1";
  const owner2 = "owner-2";

  assert.ok(manager.acquireLock(cycle.id, owner1));
  manager.releaseLock(cycle.id, owner2); // Deve silenciosamente não fazer nada
  
  // Owner 1 ainda deve ter o lock
  assert.ok(!manager.acquireLock(cycle.id, owner2));
  assert.ok(manager.validateLock(cycle.id, owner1));
});

test("Concorrência: múltiplas transições concorrentes com mesmo owner", async () => {
  const manager = createManager();
  const config = createCycleConfig();
  const cycle = manager.createCycle(config);
  const owner = "owner";

  assert.ok(manager.acquireLock(cycle.id, owner));
  
  // Múltiplas transições rápidas
  let current = manager.transition(cycle.id, "ANALYZING", owner);
  assert.equal(current.state, "ANALYZING");
  
  current = manager.transition(cycle.id, "PROPOSING", owner);
  assert.equal(current.state, "PROPOSING");
  
  current = manager.transition(cycle.id, "SANDBOXING", owner);
  assert.equal(current.state, "SANDBOXING");
  
  current = manager.transition(cycle.id, "IMPLEMENTING", owner);
  assert.equal(current.state, "IMPLEMENTING");
  
  manager.releaseLock(cycle.id, owner);
});

test("Concorrência: cleanupExpiredLocks limpa locks expirados", async () => {
  const manager = createManager({ lockTimeoutMs: 10 });
  const config = createCycleConfig();
  const cycle = manager.createCycle(config);
  const owner = "owner";

  assert.ok(manager.acquireLock(cycle.id, owner));
  manager.releaseLock(cycle.id, owner);
  
  // Aguarda expiração
  await new Promise(resolve => setTimeout(resolve, 20));
  
  // Limpa locks expirados
  const cleaned = manager.cleanupExpiredLocks();
  assert.equal(cleaned, 0, "Não havia locks ativos expirados");
  
  // Testa com lock ativo expirado
  assert.ok(manager.acquireLock(cycle.id, owner));
  await new Promise(resolve => setTimeout(resolve, 20));
  const cleaned2 = manager.cleanupExpiredLocks();
  assert.equal(cleaned2, 1, "Um lock expirado deve ter sido limpo");
  
  // Verifica que lock foi limpo
  assert.ok(!manager.validateLock(cycle.id, owner));
});