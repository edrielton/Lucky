import { describe, it } from "node:test";
import assert from "node:assert";
import {
  RLTrainer,
  DEFAULT_RL_CONFIG,
  createRLTrainer,
  extractPreviousFailures,
} from "../src/development/rl-online.ts";
import type { CorrectionProposal } from "../src/development/cycle-types.ts";
import type { ProposalContext } from "../src/development/proposal.ts";

describe("development/rl-online — TODO A4/A5/A6", () => {
  it("DEFAULT_RL_CONFIG deve ter valores válidos", () => {
    assert.strictEqual(DEFAULT_RL_CONFIG.algorithm, "PPO");
    assert.ok(DEFAULT_RL_CONFIG.learningRate > 0);
    assert.ok(DEFAULT_RL_CONFIG.gamma > 0 && DEFAULT_RL_CONFIG.gamma <= 1);
    assert.ok(DEFAULT_RL_CONFIG.checkpointPath);
  });

  it("createRLTrainer deve criar instância com config customizada", () => {
    const trainer = createRLTrainer(
      { maxSteps: 10, batchSize: 4 } as any,
      undefined as any,
      undefined as any
    );
    const stats = trainer.getStats();
    assert.strictEqual(stats.stepCount, 0);
    assert.strictEqual(stats.bufferSize, 0);
    assert.strictEqual(stats.consecutiveFailures, 0);
    assert.strictEqual(stats.cycleId, "");
  });

  it("startCycle deve resetar estado do ciclo", () => {
    const trainer = createRLTrainer({ maxSteps: 5 } as any, undefined as any, undefined as any);
    trainer.startCycle("ciclo-teste-1");
    const stats = trainer.getStats();
    assert.strictEqual(stats.cycleId, "ciclo-teste-1");
    assert.strictEqual(stats.stepCount, 0);
    assert.strictEqual(stats.consecutiveFailures, 0);
  });

  it("reset deve limpar stepCount e consecutiveFailures mas manter buffer", () => {
    const trainer = createRLTrainer({ maxSteps: 5 } as any, undefined as any, undefined as any);
    trainer.startCycle("ciclo-teste-2");
    trainer.reset();
    const stats = trainer.getStats();
    assert.strictEqual(stats.stepCount, 0);
    assert.strictEqual(stats.consecutiveFailures, 0);
    assert.strictEqual(stats.cycleId, "");
  });

  it("getStats deve retornar dados consistentes após startCycle", () => {
    const trainer = createRLTrainer({ maxSteps: 5 } as any, undefined as any, undefined as any);
    trainer.startCycle("ciclo-hash");
    const stats = trainer.getStats();
    assert.strictEqual(stats.cycleId, "ciclo-hash");
  });

  it("extractPreviousFailures deve extrair falhas de experiências com outcome=failed", () => {
    const experiences = [
      {
        outcome: "success",
        lessons: [],
      } as any,
      {
        outcome: "failed",
        lessons: [{ description: "Erro de permissão ao escrever arquivo" } as any],
      } as any,
      {
        outcome: "rolled_back",
        lessons: [{ description: "Timeout executando comando" } as any],
      } as any,
      {
        outcome: "partial",
        lessons: [],
      } as any,
    ];
    const failures = extractPreviousFailures(experiences);
    assert.strictEqual(failures.length, 2);
    assert.ok(failures.includes("Erro de permissão ao escrever arquivo"));
    assert.ok(failures.includes("Timeout executando comando"));
  });

  it("extractPreviousFailures deve retornar array vazio para experiences sem falhas", () => {
    const experiences = [
      { outcome: "success", lessons: [] } as any,
    ];
    const failures = extractPreviousFailures(experiences);
    assert.strictEqual(failures.length, 0);
  });

  it("extractPreviousFailures deve retornar array vazio para entrada vazia", () => {
    const failures = extractPreviousFailures([]);
    assert.strictEqual(failures.length, 0);
  });

  it("selectBestProposal deve retornar a primeira proposta quando não há policy network", () => {
    const trainer = createRLTrainer({ maxSteps: 5 } as any, undefined as any, undefined as any);
    const p1: CorrectionProposal = { summary: "proposta 1", changes: [] };
    const p2: CorrectionProposal = { summary: "proposta 2", changes: [] };
    const p3: CorrectionProposal = { summary: "proposta 3", changes: [] };
    const context: ProposalContext = { attempt: 1, previousReport: { report: "r", output: "o", testFiles: [] }, sandboxPath: "/tmp" };
    const selected = trainer.selectBestProposal([p1, p2, p3], context);
    assert.strictEqual(selected, p1);
  });

  it("selectBestProposal deve retornar null para lista vazia", () => {
    const trainer = createRLTrainer({ maxSteps: 5 } as any, undefined as any, undefined as any);
    const context: ProposalContext = { attempt: 1, previousReport: { report: "r", output: "o", testFiles: [] }, sandboxPath: "/tmp" };
    const selected = trainer.selectBestProposal([], context);
    assert.strictEqual(selected, null);
  });

  it("selectBestProposal deve usar policy network quando disponível", () => {
    const trainer = createRLTrainer({ maxSteps: 5 } as any, undefined as any, undefined as any);
    const p1: CorrectionProposal = { summary: "proposta 1", changes: [] };
    const p2: CorrectionProposal = { summary: "proposta 2", changes: [] };
    const context: ProposalContext = { attempt: 1, previousReport: { report: "r", output: "o", testFiles: [] }, sandboxPath: "/tmp" };

    // Mock de policy network que seleciona a segunda proposta (logit mais alto para índice 1)
    const mockPolicyNetwork = {
      forward: () => ({ logits: [0.1, 0.9], value: 0.5 }),
      backward: () => {},
      save: async () => {},
      load: async () => {},
      getParams: () => 0,
    };
    (trainer as any).policyNetwork = mockPolicyNetwork;

    const selected = trainer.selectBestProposal([p1, p2], context);
    assert.strictEqual(selected, p2);
  });
});
