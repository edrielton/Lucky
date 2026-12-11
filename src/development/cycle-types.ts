/** Tipos compartilhados para ciclos de desenvolvimento - evita dependência circular. */

import type { TestRunResult } from "../testing/runner.ts";
import type { QualityGateResult } from "../testing/quality.ts";
import type { StateChange } from "./state.ts";
import type { DatabaseSync } from "node:sqlite";

/** Proposta de alteração de arquivo. */
export interface ProposedFileChange {
  path: string;
  content: string;
}

/** Proposta de correção completa. */
export interface CorrectionProposal {
  summary: string;
  changes: ProposedFileChange[];
}

/** Evento de auditoria de desenvolvimento. */
export interface DevelopmentAuditEvent {
  type: "baseline" | "proposal" | "execution" | "tests" | "quality" | "review" | "publication" | "exception";
  timestamp: string;
  attempt: number;
  approved?: boolean;
  summary?: string;
  proposalHash?: string;
  finalHash?: string;
  report?: string;
}

/** Estados possíveis do ciclo de desenvolvimento. */
export type CycleState =
  | "IDLE"
  | "ANALYZING"
  | "PROPOSING"
  | "SANDBOXING"
  | "IMPLEMENTING"
  | "TESTING"
  | "VERIFYING"
  | "AWAITING_EXECUTION_APPROVAL"
  | "AWAITING_REVIEW_APPROVAL"
  | "AWAITING_PUBLICATION_APPROVAL"
  | "PUBLICATING"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED"
  | "QUALIDADE_REPROVADA"
  | "REVISAO_NEGADA"
  | "PUBLICACAO_NAO_AUTORIZADA"
  // RSI-specific states
  | "INTROSPECTION"
  | "DIAGNOSIS"
  | "HYPOTHESIS"
  | "PLANNING"
  | "BASELINE_CAPTURE"
  | "SANDBOX_CREATION"
  | "IMPLEMENTATION"
  | "STATIC_ANALYSIS"
  | "INDEPENDENT_EVALUATION"
  | "QUALITY_GATE"
  | "HUMAN_REVIEW"
  | "APPROVAL"
  | "STAGING"
  | "HUMAN_PUBLICATION_AUTHORIZATION"
  | "POST_PUBLICATION_VALIDATION"
  | "MEMORY_UPDATE"
  | "ROLLED_BACK";

/** Tipos de ciclo suportados. */
export type CycleType = "correction" | "evolution" | "rsi";

/** Configuração do ciclo. */
export interface CycleConfig {
  id: string;
  type: CycleType;
  projectRoot: string;
  objective: string;
  maxAttempts: number;
  timeoutMs: number;
  autoApproveExecutionAndReview: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Snapshot do estado do ciclo para persistência. */
export interface CycleSnapshot {
  id: string;
  type: CycleType;
  state: CycleState;
  projectRoot: string;
  objective: string;
  maxAttempts: number;
  timeoutMs: number;
  autoApproveExecutionAndReview: boolean;
  attempt: number;
  sandboxPath?: string;
  baselinePath?: string;
  proposalHash?: string;
  finalHash?: string;
  lastProposal?: CorrectionProposal;
  lastTestReport?: TestRunResult;
  lastQualityReport?: QualityGateResult;
  changes?: StateChange[];
  error?: string;
  createdAt: string;
  updatedAt: string;
  lockOwner?: string;
  lockExpiresAt?: string;
  // Evolution-specific
  baseline?: Record<string, string>;
  analysis?: any;
  lastSummary?: string;
  lastPublication?: any;
  sourceRoot?: string;
}

/** Evento de transição de estado. */
export interface StateTransitionEvent {
  cycleId: string;
  fromState: CycleState;
  toState: CycleState;
  timestamp: string;
  metadata?: Record<string, unknown>;
}

/** Opções para criar/retomar um ciclo. */
export interface CycleManagerOptions {
  db: DatabaseSync;
  onTransition?: (event: StateTransitionEvent) => void;
  lockTimeoutMs?: number;
}

/** Gerenciador de máquina de estados para ciclos de desenvolvimento (tipo forward declaration). */
export interface CycleManager {
  createCycle(config: CycleConfig): CycleSnapshot;
  getCycle(id: string): CycleSnapshot | null;
  updateCycle(id: string, owner: string, updates: Partial<CycleSnapshot>): CycleSnapshot;
  transition(id: string, newState: CycleState, owner: string, metadata?: Record<string, unknown>): CycleSnapshot;
  acquireLock(id: string, owner: string): boolean;
  releaseLock(id: string, owner: string): void;
  validateLock(id: string, owner: string): boolean;
  getTransitions(cycleId: string): StateTransitionEvent[];
  listCycles(state?: CycleState): CycleSnapshot[];
  resumeCycle(id: string, owner: string): CycleSnapshot | null;
  failCycle(id: string, owner: string, error: string): void;
  cancelCycle(id: string, owner: string): void;
  cleanupExpiredLocks(): number;
  cleanupOldCycles(maxAgeMs: number, batchSize?: number): number;
}

/** Contexto de execução do ciclo. */
export interface CycleExecutionContext {
  manager: CycleManager;
  cycleId: string;
  owner: string;
  state?: CycleSnapshot;
  config?: CycleConfig;
}

/** Helper para executar uma etapa com lock automático e tratamento de erro, retornando o objeto completo (nextState, updates, result). */
export interface StepResult<T> {
  nextState?: CycleState;
  updates?: Partial<CycleSnapshot>;
  result: T;
}

/** Tipo de retorno do executeCycleStepFull para ajudar a inferência de tipos. */
export type ExecuteCycleStepFullResult<T> = Promise<StepResult<T>>;