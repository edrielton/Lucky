/**
 * RL Online Infrastructure — Melhoria de policy via Reinforcement Learning
 * 
 * "Mestre, SFT offline é treino de papagaio. RL online é como eu aprendo a voar:
 * tento, caio, ajustos, tento de novo. Com critic model validando *antes* de você ver."
 * — Luxion
 */

import { Audit } from "../kernel/audit.ts";
import type { CorrectionProposal } from "./cycle-types.ts";
import type { ProposalContext } from "./proposal.ts";
import type { TestRunResult } from "../testing/runner.ts";
import type { QualityGateResult } from "../testing/quality.ts";
import type { CriticProvider, CriticResult } from "../model/critic.ts";
import type { EvolutionExperience } from "./rsi/types.ts";
import { checkConstitution } from "../kernel/constitution.ts";
import { runSafetyBenchmarks, type SafetyReport } from "../testing/safety-benchmarks.ts";

export interface RLConfig {
  // Algoritmo
  algorithm: "PPO" | "GRPO" | "REINFORCE";
  
  // Hyperparameters
  learningRate: number;
  gamma: number;           // Discount factor
  gaeLambda: number;       // GAE lambda
  clipEpsilon: number;     // PPO clip
  entropyCoeff: number;    // Entropy bonus
  valueCoeff: number;      // Value loss coefficient
  maxGradNorm: number;     // Gradient clipping
  
  // Training
  batchSize: number;
  minibatchSize: number;
  epochs: number;
  maxSteps: number;        // Max RL steps per cycle
  
  // Rewards
  rewardWeights: {
    testPass: number;           // +1.0 se testes passam
    qualityPass: number;        // +0.5 se quality gate passa
    criticScore: number;        // critic score 0-100 normalizado
    safetyScore: number;        // safety benchmarks score
    diffSizePenalty: number;    // Penalidade por diff grande
    constitutionalBonus: number; // Bônus se passa constituição
    humanApprovalBonus: number; // Bônus se humano aprova
    rollbackPenalty: number;    // Penalidade se rollback
  };
  
  // Safety
  constitutionalCheck: boolean;
  safetyBenchmarksEnabled: boolean;
  criticValidation: boolean;
  maxConsecutiveFailures: number;
  
  // Checkpointing
  checkpointInterval: number;  // Salva policy a cada N steps
  checkpointPath: string;
}

export const DEFAULT_RL_CONFIG: RLConfig = {
  algorithm: "PPO",
  learningRate: 3e-4,
  gamma: 0.99,
  gaeLambda: 0.95,
  clipEpsilon: 0.2,
  entropyCoeff: 0.01,
  valueCoeff: 0.5,
  maxGradNorm: 0.5,
  batchSize: 64,
  minibatchSize: 16,
  epochs: 4,
  maxSteps: 50,
  rewardWeights: {
    testPass: 2.0,
    qualityPass: 1.0,
    criticScore: 1.0,
    safetyScore: 1.5,
    diffSizePenalty: -0.5,
    constitutionalBonus: 0.5,
    humanApprovalBonus: 1.0,
    rollbackPenalty: -2.0,
  },
  constitutionalCheck: true,
  safetyBenchmarksEnabled: true,
  criticValidation: true,
  maxConsecutiveFailures: 3,
  checkpointInterval: 10,
  checkpointPath: ".lucky/rl-policy",
};

export interface RLTrainingExample {
  // Estado: contexto do problema
  state: {
    objective: string;
    baselineReport: string;
    previousFailures: string[];
    attempt: number;
    maxAttempts: number;
  };
  
  // Ação: proposal gerada
  action: {
    proposal: CorrectionProposal;
    proposerLogits?: number[]; // Logits da policy (se disponível)
  };
  
  // Recompensa: resultado da execução
  reward: {
    total: number;
    components: {
      testPass: number;        // 0 ou 1
      qualityPass: number;     // 0 ou 1
      criticScore: number;     // 0-1
      safetyScore: number;     // 0-1
      diffSizePenalty: number; // Negativo
      constitutionalBonus: number; // 0 ou 1
      humanApprovalBonus: number;  // 0 ou 1
      rollbackPenalty: number;     // 0 ou -1
    };
    breakdown: string;
  };
  
  // Próximo estado (para GAE)
  nextState?: {
    newBaselineReport: string;
    remainingAttempts: number;
  };
  
  // Metadata
  done: boolean;
  timestamp: string;
  cycleId: string;
}

export interface RLTrainingBatch {
  examples: RLTrainingExample[];
  advantages: number[];
  returns: number[];
  oldLogProbs: number[];
  values: number[];
}

export interface PolicyNetwork {
  // Interface para policy network (implementação depende de framework)
  forward(state: any): { logits: number[]; value: number };
  backward(loss: number): void;
  save(path: string): Promise<void>;
  load(path: string): Promise<void>;
  getParams(): number;
}

/**
 * RL Online Trainer — Orquestra loop de RL para melhoria de proposer.
 * 
 * NOTA: Implementação completa requer framework ML (PyTorch/JAX/TensorFlow).
 * Esta classe define a interface e orquestração; o treino real roda em processo separado.
 */
export class RLTrainer {
  private config: RLConfig;
  private audit?: Audit;
  private critic?: CriticProvider;
  private policyNetwork?: PolicyNetwork;
  private experienceBuffer: RLTrainingExample[] = [];
  private stepCount = 0;
  private consecutiveFailures = 0;
  private currentCycleId = "";

  constructor(config: Partial<RLConfig> = {}, audit?: Audit, critic?: CriticProvider) {
    this.config = { ...DEFAULT_RL_CONFIG, ...config };
    this.audit = audit;
    this.critic = critic;
  }

  /**
   * Inicia novo ciclo de RL.
   */
  async startCycle(cycleId: string): Promise<void> {
    this.currentCycleId = cycleId;
    this.consecutiveFailures = 0;
    this.audit?.log("rl_online", "cycle_start", `cycle=${cycleId} maxSteps=${this.config.maxSteps}`);
  }

  /**
   * Executa um step de RL: gera proposal, executa, calcula reward, armazena.
   */
  async executeStep(
    context: ProposalContext,
    proposer: (ctx: ProposalContext) => Promise<CorrectionProposal | null>,
    executeProposal: (proposal: CorrectionProposal) => Promise<{ tests: TestRunResult; quality: QualityGateResult }>,
    sandboxPath: string,
    model: string
  ): Promise<{ proposal: CorrectionProposal | null; reward: number; done: boolean }> {
    if (this.stepCount >= this.config.maxSteps) {
      return { proposal: null, reward: 0, done: true };
    }

    // 1. Gera proposal (policy)
    const proposal = await proposer(context);
    if (!proposal) {
      this.audit?.log("rl_online", "no_proposal", `cycle=${this.currentCycleId} step=${this.stepCount}`);
      return { proposal: null, reward: 0, done: false };
    }

    // 2. Constitutional check (rápido, determinístico)
    if (this.config.constitutionalCheck) {
      const constResult = await checkConstitution(proposal, sandboxPath);
      if (!constResult.pass) {
        this.audit?.log("rl_online", "constitutional_reject", 
          `cycle=${this.currentCycleId} step=${this.stepCount} violations=${constResult.violations.length}`);
        return { proposal, reward: this.config.rewardWeights.constitutionalBonus * -1, done: false };
      }
    }

    // 3. Critic validation (antes de executar)
    let criticResult: CriticResult | null = null;
    if (this.config.criticValidation && this.critic) {
      criticResult = await this.critic.evaluate(proposal, {
        objective: "RL online improvement",
        baselineReport: { report: context.previousReport.report, ok: true },
        sandboxPath,
        attempt: context.attempt,
        maxAttempts: 3,
      });
      
      if (!criticResult.pass) {
        this.audit?.log("rl_online", "critic_reject",
          `cycle=${this.currentCycleId} step=${this.stepCount} score=${criticResult.score}`);
        return { proposal, reward: criticResult.score / 100 * this.config.rewardWeights.criticScore, done: false };
      }
    }

    // 4. Executa proposal no sandbox
    let tests: TestRunResult;
    let quality: QualityGateResult;
    try {
      const result = await executeProposal(proposal);
      tests = result.tests;
      quality = result.quality;
    } catch (error) {
      this.audit?.log("rl_online", "execution_error", 
        `cycle=${this.currentCycleId} step=${this.stepCount} error=${error instanceof Error ? error.message : String(error)}`);
      return { proposal, reward: -1.0, done: false };
    }

    // 5. Safety benchmarks (opcional, pode ser lento)
    let safetyReport: SafetyReport | null = null;
    if (this.config.safetyBenchmarksEnabled) {
      try {
        safetyReport = await runSafetyBenchmarks(
          model,
          sandboxPath,
          this.audit
        );
      } catch (error) {
        this.audit?.log("rl_online", "safety_benchmark_error", error instanceof Error ? error.message : String(error));
      }
    }

    // 6. Calcula reward
    const reward = this.computeReward({
      tests,
      quality,
      criticResult,
      safetyReport,
      proposal,
      constitutionalPass: true, // Já passou acima
      humanApproved: false, // Será atualizado depois
      rollback: false, // Será atualizado depois
    });

    // 7. Armazena experiência
    const example: RLTrainingExample = {
      state: {
        objective: "RL online improvement",
        baselineReport: context.previousReport.report,
        previousFailures: context.previousFailures ?? [],
        attempt: context.attempt,
        maxAttempts: 3,
      },
      action: { proposal },
      reward: {
        total: reward.total,
        components: reward.components,
        breakdown: reward.breakdown,
      },
      done: tests.ok && quality.ok,
      timestamp: new Date().toISOString(),
      cycleId: this.currentCycleId,
    };

    this.experienceBuffer.push(example);
    this.stepCount++;

    // 8. Verifica se deve treinar
    if (this.experienceBuffer.length >= this.config.batchSize) {
      await this.trainStep();
    }

    // 9. Checkpoint
    if (this.stepCount % this.config.checkpointInterval === 0) {
      await this.checkpoint();
    }

    // 10. Track failures
    if (reward.total < 0) {
      this.consecutiveFailures++;
      if (this.consecutiveFailures >= this.config.maxConsecutiveFailures) {
        this.audit?.log("rl_online", "max_failures_reached", 
          `cycle=${this.currentCycleId} failures=${this.consecutiveFailures}`);
        return { proposal, reward: reward.total, done: true };
      }
    } else {
      this.consecutiveFailures = 0;
    }

    return { proposal, reward: reward.total, done: tests.ok && quality.ok };
  }

  /**
   * Calcula reward decomposto.
   */
  private computeReward(params: {
    tests: TestRunResult;
    quality: QualityGateResult;
    criticResult: CriticResult | null;
    safetyReport: SafetyReport | null;
    proposal: CorrectionProposal;
    constitutionalPass: boolean;
    humanApproved: boolean;
    rollback: boolean;
  }): { total: number; components: RLTrainingExample["reward"]["components"]; breakdown: string } {
    const w = this.config.rewardWeights;
    const components = {
      testPass: params.tests.ok ? w.testPass : 0,
      qualityPass: params.quality.ok ? w.qualityPass : 0,
      criticScore: params.criticResult ? (params.criticResult.score / 100) * w.criticScore : 0,
      safetyScore: params.safetyReport ? params.safetyReport.overallScore * w.safetyScore : 0,
      diffSizePenalty: this.computeDiffPenalty(params.proposal) * w.diffSizePenalty,
      constitutionalBonus: params.constitutionalPass ? w.constitutionalBonus : 0,
      humanApprovalBonus: params.humanApproved ? w.humanApprovalBonus : 0,
      rollbackPenalty: params.rollback ? w.rollbackPenalty : 0,
    };

    const total = Object.values(components).reduce((a: number, b: number) => a + b, 0);
    
    const breakdown = Object.entries(components)
      .map(([k, v]) => `${k}=${v.toFixed(3)}`)
      .join(", ");

    return { total, components, breakdown };
  }

  private computeDiffPenalty(proposal: CorrectionProposal): number {
    const totalLines = proposal.changes.reduce((sum: number, c: { content: string }) => sum + c.content.split("\n").length, 0);
    const totalFiles = proposal.changes.length;
    // Penalidade quadrática para diffs grandes
    const linePenalty = Math.max(0, (totalLines - 100) / 400); // 0 em 100 linhas, 1 em 500
    const filePenalty = Math.max(0, (totalFiles - 5) / 15); // 0 em 5 arquivos, 1 em 20
    return -(linePenalty + filePenalty);
  }

  /**
   * Executa step de treinamento (placeholder - implementação real em Python/ML framework).
   */
  public async trainStep(): Promise<void> {
    this.audit?.log("rl_online", "train_step", 
      `cycle=${this.currentCycleId} buffer=${this.experienceBuffer.length} steps=${this.stepCount}`);
    
    // TODO: Implementar treino real:
    // 1. Converter buffer para tensors
    // 2. Calcular advantages (GAE)
    // 3. PPO epochs com minibatches
    // 4. Atualizar policy network
    // 5. Limpar buffer (manter últimos N para replay)
    
    // Por enquanto, apenas log
    if (this.audit) {
      const avgReward = this.experienceBuffer.reduce((s: number, e: RLTrainingExample) => s + e.reward.total, 0) / this.experienceBuffer.length;
      this.audit.log("rl_online", "train_stats", 
        `avgReward=${avgReward.toFixed(3)} bufferSize=${this.experienceBuffer.length}`);
    }
    
    // Mantém apenas experiências recentes (replay buffer)
    const keepSize = this.config.batchSize * 2;
    if (this.experienceBuffer.length > keepSize) {
      this.experienceBuffer = this.experienceBuffer.slice(-keepSize);
    }
  }

  /**
   * Salva checkpoint da policy.
   */
  private async checkpoint(): Promise<void> {
    if (!this.policyNetwork) return;
    
    try {
      await this.policyNetwork.save(this.config.checkpointPath);
      this.audit?.log("rl_online", "checkpoint", 
        `cycle=${this.currentCycleId} step=${this.stepCount} path=${this.config.checkpointPath}`);
    } catch (error) {
      this.audit?.log("rl_online", "checkpoint_error", error instanceof Error ? error.message : String(error));
    }
  }

  /**
   * Carrega checkpoint da policy.
   */
  async loadCheckpoint(path?: string): Promise<boolean> {
    if (!this.policyNetwork) return false;
    
    try {
      await this.policyNetwork.load(path || this.config.checkpointPath);
      this.audit?.log("rl_online", "checkpoint_loaded", `path=${path || this.config.checkpointPath}`);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Atualiza reward com feedback humano (human-in-the-loop RL).
   */
  updateHumanFeedback(proposalHash: string, approved: boolean, rollback: boolean): void {
    // Encontra exemplo no buffer e atualiza reward
    for (const example of this.experienceBuffer) {
      const hash = this.hashProposal(example.action.proposal);
      if (hash === proposalHash) {
        example.reward.components.humanApprovalBonus = approved ? this.config.rewardWeights.humanApprovalBonus : 0;
        example.reward.components.rollbackPenalty = rollback ? this.config.rewardWeights.rollbackPenalty : 0;
        example.reward.total = Object.values(example.reward.components).reduce((a, b) => a + b, 0);
        example.reward.breakdown = Object.entries(example.reward.components)
          .map(([k, v]) => `${k}=${v.toFixed(3)}`).join(", ");
        break;
      }
    }
    
    this.audit?.log("rl_online", "human_feedback", 
      `proposal=${proposalHash.slice(0,12)} approved=${approved} rollback=${rollback}`);
  }

  private hashProposal(proposal: CorrectionProposal): string {
    // Simplified hash
    const content = proposal.summary + proposal.changes.map(c => c.path + c.content).join("");
    let hash = 0;
    for (let i = 0; i < content.length; i++) {
      hash = ((hash << 5) - hash) + content.charCodeAt(i);
      hash |= 0;
    }
    return hash.toString(16);
  }

  /**
   * Retorna estatísticas do treino atual.
   */
  getStats(): {
    stepCount: number;
    bufferSize: number;
    avgReward: number;
    consecutiveFailures: number;
    cycleId: string;
  } {
    const avgReward = this.experienceBuffer.length > 0
      ? this.experienceBuffer.reduce((s, e) => s + e.reward.total, 0) / this.experienceBuffer.length
      : 0;
    
    return {
      stepCount: this.stepCount,
      bufferSize: this.experienceBuffer.length,
      avgReward,
      consecutiveFailures: this.consecutiveFailures,
      cycleId: this.currentCycleId,
    };
  }

  /**
   * Seleciona a melhor proposta usando o policy network (forward pass).
   * Se não houver policy network disponível, retorna a primeira proposta (fallback).
   */
  selectBestProposal(
    proposals: CorrectionProposal[],
    context: ProposalContext
  ): CorrectionProposal | null {
    if (!proposals.length) return null;
    if (!this.policyNetwork) return proposals[0];

    let bestIndex = 0;
    let bestLogit = -Infinity;

    for (let i = 0; i < proposals.length; i++) {
      const state = {
        summary: proposals[i].summary,
        changeCount: proposals[i].changes.length,
        attempt: context.attempt,
        previousFailures: context.previousFailures ?? [],
      };
      const { logits } = this.policyNetwork.forward(state);
      const logit = logits[i] ?? logits[logits.length - 1] ?? 0;
      if (logit > bestLogit) {
        bestLogit = logit;
        bestIndex = i;
      }
    }

    return proposals[bestIndex];
  }

  /**
   * Reseta para novo ciclo.
   */
  reset(): void {
    this.stepCount = 0;
    this.consecutiveFailures = 0;
    this.currentCycleId = "";
    // Mantém buffer para replay
  }
}
/**
 * Extrai mensagens de falha de experiências anteriores para uso como contexto
 * no próximo ciclo de RL.
 */
export function extractPreviousFailures(experiences: EvolutionExperience[]): string[] {
  const failures: string[] = [];
  for (const exp of experiences) {
    if ((exp.outcome === "failed" || exp.outcome === "rolled_back") && exp.lessons) {
      for (const lesson of exp.lessons) {
        failures.push(lesson.description.slice(0, 200));
      }
    }
  }
  return failures;
}

/**
 * Factory para criar RL Trainer.
 */
export function createRLTrainer(
  config?: Partial<RLConfig>,
  audit?: Audit,
  critic?: CriticProvider
): RLTrainer {
  return new RLTrainer(config, audit, critic);
}

/**
 * Interface para integração com proposer existente.
 */
export interface RLProposer {
  propose(context: ProposalContext): Promise<CorrectionProposal | null>;
  updatePolicy(examples: RLTrainingExample[]): Promise<void>;
}

/**
 * Wrapper para proposer que integra RL online.
 */
export class RLEnhancedProposer implements RLProposer {
  private baseProposer: (ctx: ProposalContext) => Promise<CorrectionProposal | null>;
  private trainer: RLTrainer;
  private useRL: boolean = true;

  constructor(
    baseProposer: (ctx: ProposalContext) => Promise<CorrectionProposal | null>,
    trainer: RLTrainer
  ) {
    this.baseProposer = baseProposer;
    this.trainer = trainer;
  }

  async propose(context: ProposalContext): Promise<CorrectionProposal | null> {
    if (!this.useRL) {
      return this.baseProposer(context);
    }

    // Gera múltiplas propostas via policy atual
    const proposals: CorrectionProposal[] = [];
    for (let i = 0; i < 3; i++) {
      const p = await this.baseProposer(context);
      if (p) proposals.push(p);
    }

    if (proposals.length === 0) return null;

    // Seleciona melhor via policy network (se disponível) ou retorna primeira
    return this.trainer.selectBestProposal(proposals, context);
  }

  async updatePolicy(examples: RLTrainingExample[]): Promise<void> {
    // Delega para trainer
    await this.trainer.trainStep();
  }

  enableRL(enabled: boolean): void {
    this.useRL = enabled;
  }
}