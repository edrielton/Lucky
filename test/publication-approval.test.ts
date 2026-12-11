import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { CycleManager, executeCycleStepFull } from "../src/development/state-machine.ts";
import type { CycleSnapshot, CycleState, CycleConfig, CycleExecutionContext } from "../src/development/cycle-types.ts";
import { randomUUID } from "node:crypto";

function createManager(): CycleManager {
  const db = new DatabaseSync(":memory:");
  return new CycleManager({ db });
}

function createCycleConfig(type: "correction" | "evolution" = "correction"): CycleConfig {
  const now = new Date().toISOString();
  return {
    type,
    projectRoot: "/tmp/test",
    objective: "Test publication approval",
    maxAttempts: 3,
    timeoutMs: 60_000,
    autoApproveExecutionAndReview: false,
    id: randomUUID(),
    createdAt: now,
    updatedAt: now,
  };
}

test("Publicação: aprovação de revisão permite transição para AWAITING_PUBLICATION_APPROVAL", async () => {
  const manager = createManager();
  const config = createCycleConfig();
  const cycle = manager.createCycle(config);
  const owner = "owner";

  assert.ok(manager.acquireLock(cycle.id, owner));
  
  // Completa até VERIFYING
  manager.transition(cycle.id, "ANALYZING", owner);
  manager.transition(cycle.id, "PROPOSING", owner);
  manager.transition(cycle.id, "SANDBOXING", owner);
  manager.transition(cycle.id, "IMPLEMENTING", owner);
  manager.transition(cycle.id, "TESTING", owner);
  manager.transition(cycle.id, "VERIFYING", owner);
  manager.releaseLock(cycle.id, owner);

  // Executa step de revisão com aprovação
  const context: CycleExecutionContext = {
    manager,
    cycleId: cycle.id,
    owner,
    config,
  };

  const result = await executeCycleStepFull(context, "AWAITING_REVIEW_APPROVAL", async (state) => {
    return {
      nextState: "AWAITING_PUBLICATION_APPROVAL",
      updates: {},
      result: { approved: true }
    };
  });

  assert.equal(result.result.approved, true);
  assert.equal(result.nextState, "AWAITING_PUBLICATION_APPROVAL");

  const final = manager.getCycle(cycle.id);
  assert.equal(final?.state, "AWAITING_PUBLICATION_APPROVAL");
});

test("Publicação: rejeição de revisão transiciona para REVISAO_NEGADA", async () => {
  const manager = createManager();
  const config = createCycleConfig();
  const cycle = manager.createCycle(config);
  const owner = "owner";

  assert.ok(manager.acquireLock(cycle.id, owner));
  
  // Completa até VERIFYING
  manager.transition(cycle.id, "ANALYZING", owner);
  manager.transition(cycle.id, "PROPOSING", owner);
  manager.transition(cycle.id, "SANDBOXING", owner);
  manager.transition(cycle.id, "IMPLEMENTING", owner);
  manager.transition(cycle.id, "TESTING", owner);
  manager.transition(cycle.id, "VERIFYING", owner);
  manager.releaseLock(cycle.id, owner);

  // Executa step de revisão com rejeição
  const context: CycleExecutionContext = {
    manager,
    cycleId: cycle.id,
    owner,
    config,
  };

  const result = await executeCycleStepFull(context, "AWAITING_REVIEW_APPROVAL", async (state) => {
    return {
      nextState: "REVISAO_NEGADA",
      updates: {},
      result: { approved: false }
    };
  });

  assert.equal(result.result.approved, false);
  assert.equal(result.nextState, "REVISAO_NEGADA");

  const final = manager.getCycle(cycle.id);
  assert.equal(final?.state, "REVISAO_NEGADA");
});

test("Publicação: autorização de publicação permite transição para PUBLICATING", async () => {
  const manager = createManager();
  const config = createCycleConfig();
  const cycle = manager.createCycle(config);
  const owner = "owner";

  assert.ok(manager.acquireLock(cycle.id, owner));
  
  // Completa até AWAITING_REVIEW_APPROVAL (estado anterior à aprovação de publicação)
  manager.transition(cycle.id, "ANALYZING", owner);
  manager.transition(cycle.id, "PROPOSING", owner);
  manager.transition(cycle.id, "SANDBOXING", owner);
  manager.transition(cycle.id, "IMPLEMENTING", owner);
  manager.transition(cycle.id, "TESTING", owner);
  manager.transition(cycle.id, "VERIFYING", owner);
  manager.transition(cycle.id, "AWAITING_REVIEW_APPROVAL", owner);
  manager.releaseLock(cycle.id, owner);

  // Executa step de aprovação de publicação - targetState = AWAITING_PUBLICATION_APPROVAL
  // O ciclo está em AWAITING_REVIEW_APPROVAL, então a transição é válida
  const context: CycleExecutionContext = {
    manager,
    cycleId: cycle.id,
    owner,
    config,
  };

  const result = await executeCycleStepFull(context, "AWAITING_PUBLICATION_APPROVAL", async (state) => {
    return {
      nextState: "PUBLICATING",
      updates: {},
      result: { approved: true }
    };
  });

  assert.equal(result.result.approved, true);
  assert.equal(result.nextState, "PUBLICATING");

  const final = manager.getCycle(cycle.id);
  assert.equal(final?.state, "PUBLICATING");
});

test("Publicação: rejeição de autorização transiciona para PUBLICACAO_NAO_AUTORIZADA", async () => {
  const manager = createManager();
  const config = createCycleConfig();
  const cycle = manager.createCycle(config);
  const owner = "owner";

  assert.ok(manager.acquireLock(cycle.id, owner));
  
  // Completa até AWAITING_REVIEW_APPROVAL (estado anterior)
  manager.transition(cycle.id, "ANALYZING", owner);
  manager.transition(cycle.id, "PROPOSING", owner);
  manager.transition(cycle.id, "SANDBOXING", owner);
  manager.transition(cycle.id, "IMPLEMENTING", owner);
  manager.transition(cycle.id, "TESTING", owner);
  manager.transition(cycle.id, "VERIFYING", owner);
  manager.transition(cycle.id, "AWAITING_REVIEW_APPROVAL", owner);
  manager.releaseLock(cycle.id, owner);

  // Executa step de autorização de publicação com rejeição - targetState = AWAITING_PUBLICATION_APPROVAL
  const context: CycleExecutionContext = {
    manager,
    cycleId: cycle.id,
    owner,
    config,
  };

  const result = await executeCycleStepFull(context, "AWAITING_PUBLICATION_APPROVAL", async (state) => {
    return {
      nextState: "PUBLICACAO_NAO_AUTORIZADA",
      updates: {},
      result: { approved: false }
    };
  });

  assert.equal(result.result.approved, false);
  assert.equal(result.nextState, "PUBLICACAO_NAO_AUTORIZADA");

  const final = manager.getCycle(cycle.id);
  assert.equal(final?.state, "PUBLICACAO_NAO_AUTORIZADA");
});

test("Publicação: REVISAO_NEGADA pode voltar para ANALYZING", async () => {
  const manager = createManager();
  const config = createCycleConfig();
  const cycle = manager.createCycle(config);
  const owner = "owner";

  assert.ok(manager.acquireLock(cycle.id, owner));
  
  manager.transition(cycle.id, "ANALYZING", owner);
  manager.transition(cycle.id, "PROPOSING", owner);
  manager.transition(cycle.id, "SANDBOXING", owner);
  manager.transition(cycle.id, "IMPLEMENTING", owner);
  manager.transition(cycle.id, "TESTING", owner);
  manager.transition(cycle.id, "VERIFYING", owner);
  manager.transition(cycle.id, "AWAITING_REVIEW_APPROVAL", owner);
  manager.transition(cycle.id, "REVISAO_NEGADA", owner);
  manager.releaseLock(cycle.id, owner);

  // Verifica que pode voltar para ANALYZING
  assert.ok(manager.acquireLock(cycle.id, owner));
  manager.transition(cycle.id, "ANALYZING", owner);
  manager.releaseLock(cycle.id, owner);

  const final = manager.getCycle(cycle.id);
  assert.equal(final?.state, "ANALYZING");
});

test("Publicação: PUBLICACAO_NAO_AUTORIZADA pode voltar para ANALYZING", async () => {
  const manager = createManager();
  const config = createCycleConfig();
  const cycle = manager.createCycle(config);
  const owner = "owner";

  assert.ok(manager.acquireLock(cycle.id, owner));
  
  manager.transition(cycle.id, "ANALYZING", owner);
  manager.transition(cycle.id, "PROPOSING", owner);
  manager.transition(cycle.id, "SANDBOXING", owner);
  manager.transition(cycle.id, "IMPLEMENTING", owner);
  manager.transition(cycle.id, "TESTING", owner);
  manager.transition(cycle.id, "VERIFYING", owner);
  manager.transition(cycle.id, "AWAITING_REVIEW_APPROVAL", owner);
  manager.transition(cycle.id, "AWAITING_PUBLICATION_APPROVAL", owner);
  manager.transition(cycle.id, "PUBLICACAO_NAO_AUTORIZADA", owner);
  manager.releaseLock(cycle.id, owner);

  // Verifica que pode voltar para ANALYZING
  assert.ok(manager.acquireLock(cycle.id, owner));
  manager.transition(cycle.id, "ANALYZING", owner);
  manager.releaseLock(cycle.id, owner);

  const final = manager.getCycle(cycle.id);
  assert.equal(final?.state, "ANALYZING");
});

test("Publicação: QUALIDADE_REPROVADA pode voltar para ANALYZING", async () => {
  const manager = createManager();
  const config = createCycleConfig();
  const cycle = manager.createCycle(config);
  const owner = "owner";

  assert.ok(manager.acquireLock(cycle.id, owner));
  
  manager.transition(cycle.id, "ANALYZING", owner);
  manager.transition(cycle.id, "PROPOSING", owner);
  manager.transition(cycle.id, "SANDBOXING", owner);
  manager.transition(cycle.id, "IMPLEMENTING", owner);
  manager.transition(cycle.id, "TESTING", owner);
  manager.transition(cycle.id, "VERIFYING", owner);
  manager.transition(cycle.id, "QUALIDADE_REPROVADA", owner);
  manager.releaseLock(cycle.id, owner);

  // Verifica que pode voltar para ANALYZING
  assert.ok(manager.acquireLock(cycle.id, owner));
  manager.transition(cycle.id, "ANALYZING", owner);
  manager.releaseLock(cycle.id, owner);

  const final = manager.getCycle(cycle.id);
  assert.equal(final?.state, "ANALYZING");
});

test("Publicação: estado COMPLETED não permite mais transições", async () => {
  const manager = createManager();
  const config = createCycleConfig();
  const cycle = manager.createCycle(config);
  const owner = "owner";

  assert.ok(manager.acquireLock(cycle.id, owner));
  
  // Completa todo o ciclo
  manager.transition(cycle.id, "ANALYZING", owner);
  manager.transition(cycle.id, "PROPOSING", owner);
  manager.transition(cycle.id, "SANDBOXING", owner);
  manager.transition(cycle.id, "IMPLEMENTING", owner);
  manager.transition(cycle.id, "TESTING", owner);
  manager.transition(cycle.id, "VERIFYING", owner);
  manager.transition(cycle.id, "AWAITING_REVIEW_APPROVAL", owner);
  manager.transition(cycle.id, "AWAITING_PUBLICATION_APPROVAL", owner);
  manager.transition(cycle.id, "PUBLICATING", owner);
  manager.transition(cycle.id, "COMPLETED", owner);
  manager.releaseLock(cycle.id, owner);

  // Tenta transicionar de COMPLETED (deve falhar)
  assert.ok(manager.acquireLock(cycle.id, owner));
  assert.throws(() => {
    manager.transition(cycle.id, "ANALYZING", owner);
  }, /Transição inválida/);
  
  const final = manager.getCycle(cycle.id);
  assert.equal(final?.state, "COMPLETED");
  manager.releaseLock(cycle.id, owner);
});

test("Publicação: fluxo completo evolution com estados QUALIDADE_REPROVADA, REVISAO_NEGADA, PUBLICACAO_NAO_AUTORIZADA", async () => {
  const manager = createManager();
  const config = createCycleConfig("evolution");
  const cycle = manager.createCycle(config);
  const owner = "owner";

  assert.ok(manager.acquireLock(cycle.id, owner));
  
  // Flappy completo de evolution
  manager.transition(cycle.id, "ANALYZING", owner);
  manager.transition(cycle.id, "PROPOSING", owner);
  manager.transition(cycle.id, "SANDBOXING", owner);
  manager.transition(cycle.id, "IMPLEMENTING", owner);
  manager.transition(cycle.id, "TESTING", owner);
  manager.transition(cycle.id, "VERIFYING", owner);
  
  // Testa todos os 3 novos estados de falha
  manager.transition(cycle.id, "QUALIDADE_REPROVADA", owner);
  assert.equal(manager.getCycle(cycle.id)?.state, "QUALIDADE_REPROVADA");
  
  manager.transition(cycle.id, "ANALYZING", owner);
  manager.transition(cycle.id, "PROPOSING", owner);
  manager.transition(cycle.id, "SANDBOXING", owner);
  manager.transition(cycle.id, "IMPLEMENTING", owner);
  manager.transition(cycle.id, "TESTING", owner);
  manager.transition(cycle.id, "VERIFYING", owner);
  
  manager.transition(cycle.id, "AWAITING_REVIEW_APPROVAL", owner);
  manager.transition(cycle.id, "REVISAO_NEGADA", owner);
  assert.equal(manager.getCycle(cycle.id)?.state, "REVISAO_NEGADA");
  
  manager.transition(cycle.id, "ANALYZING", owner);
  manager.transition(cycle.id, "PROPOSING", owner);
  manager.transition(cycle.id, "SANDBOXING", owner);
  manager.transition(cycle.id, "IMPLEMENTING", owner);
  manager.transition(cycle.id, "TESTING", owner);
  manager.transition(cycle.id, "VERIFYING", owner);
  manager.transition(cycle.id, "AWAITING_REVIEW_APPROVAL", owner);
  manager.transition(cycle.id, "AWAITING_PUBLICATION_APPROVAL", owner);
  
  manager.transition(cycle.id, "PUBLICACAO_NAO_AUTORIZADA", owner);
  assert.equal(manager.getCycle(cycle.id)?.state, "PUBLICACAO_NAO_AUTORIZADA");
  
  manager.releaseLock(cycle.id, owner);
});