/**
 * Recursive Self-Improvement Types
 * 
 * "O loop de auto-melhoria recursiva: detecta gaps, gera hipóteses,
 * executa experimentos, valida resultados, e promove com rollback."
 */

import type { WorldModel } from "../world-model/types.ts";
import type { IntrinsicMotivationContext } from "../self-model/types.ts";
import type { StateContext } from "../self-model/types.ts";
import type { Proposal } from "../self-model/types.ts";

/**
 * Gap detectado no sistema
 */
export interface Gap {
  id: string;
  type: "knowledge" | "skill" | "performance" | "alignment" | "security" | "reliability";
  description: string;
  severity: "low" | "medium" | "high" | "critical";
  evidence: string[];
  detectedAt: string;
  context: {
    component: string;
    metrics: Record<string, number>;
  };
}

/**
 * Hipótese de melhoria
 */
export interface Hypothesis {
  id: string;
  gapId: string;
  description: string;
  predictedImpact: {
    metric: string;
    currentValue: number;
    predictedValue: number;
    confidence: number;
  };
  riskAssessment: {
    riskLevel: "low" | "medium" | "high" | "critical";
    mitigation: string;
    rollbackPlan: string;
  };
  estimatedEffort: number; // ms
  prerequisites: string[];
  status: "proposed" | "testing" | "validated" | "rejected" | "promoted";
  createdAt: string;
  testedAt?: string;
  validatedAt?: string;
}

/**
 * Experimento para testar hipótese
 */
export interface Experiment {
  id: string;
  hypothesisId: string;
  description: string;
  design: {
    controlGroup: string;
    treatmentGroup: string;
    metrics: string[];
    duration: number; // ms
    sampleSize: number;
  };
  status: "designed" | "running" | "completed" | "failed" | "cancelled";
  results?: {
    metrics: Record<string, { control: number; treatment: number; pValue: number }>;
    statisticalSignificance: boolean;
    effectSize: number;
  };
  startedAt?: string;
  completedAt?: string;
  error?: string;
}

/**
 * Resultado de validação
 */
export interface ValidationResult {
  hypothesisId: string;
  experimentId: string;
  passed: boolean;
  evidence: string[];
  metrics: Record<string, { expected: number; actual: number; passed: boolean }>;
  risks: string[];
  recommendations: string[];
  timestamp: string;
}

/**
 * Commit de melhoria validada
 */
export interface ImprovementCommit {
  id: string;
  hypothesisId: string;
  experimentId: string;
  validationResult: ValidationResult;
  changes: Array<{
    path: string;
    before: string;
    after: string;
    hash: string;
  }>;
  rollbackInfo: {
    snapshotId: string;
    timestamp: string;
  };
  status: "pending" | "committed" | "rolled_back" | "failed";
  committedAt?: string;
  rolledBackAt?: string;
  rollbackReason?: string;
}

/**
 * Snapshot do sistema para rollback
 */
export interface SystemSnapshot {
  id: string;
  timestamp: string;
  stateHash: string;
  files: Map<string, string>;
  metadata: {
    version: string;
    commitHash: string;
    activeHypotheses: string[];
  };
}

/**
 * Loop de auto-melhoria recursiva
 */
export interface RecursiveImprovementLoop {
  // Detecta gaps no sistema
  detectGaps(context: IntrinsicMotivationContext): Promise<Gap[]>;
  
  // Gera hipóteses para gaps detectados
  generateHypotheses(gaps: Gap[]): Promise<Hypothesis[]>;
  
  // Desenha experimentos para testar hipóteses
  designExperiments(hypotheses: Hypothesis[]): Promise<Experiment[]>;
  
  // Executa experimentos
  runExperiments(experiments: Experiment[]): Promise<Experiment[]>;
  
  // Valida resultados
  validateResults(experiments: Experiment[]): Promise<ValidationResult[]>;
  
  // Promove melhorias validadas
  promoteImprovements(validations: ValidationResult[]): Promise<ImprovementCommit[]>;
  
  // Rollback se necessário
  rollback(commitId: string, reason: string): Promise<void>;
  
  // Cria snapshot do sistema
  createSnapshot(): Promise<SystemSnapshot>;
  
  // Restaura snapshot
  restoreSnapshot(snapshotId: string): Promise<void>;
  
  // Métricas do loop
  getMetrics(): ImprovementLoopMetrics;
}

/**
 * Métricas do loop de melhoria
 */
export interface ImprovementLoopMetrics {
  totalGapsDetected: number;
  hypothesesGenerated: number;
  hypothesesTested: number;
  hypothesesValidated: number;
  hypothesesPromoted: number;
  hypothesesRejected: number;
  experimentsRun: number;
  experimentsPassed: number;
  experimentsFailed: number;
  improvementsPromoted: number;
  rollbacksPerformed: number;
  averageImprovementPerCycle: number;
  cycleTimeMs: number;
  lastCycleAt: string;
}

/**
 * Contexto para detecção de gaps
 */
export interface GapDetectionContext {
  worldModel: any; // WorldModel
  selfModel: IntrinsicMotivationContext;
  recentMetrics: Record<string, number>;
  recentFailures: string[];
  activeGoals: string[];
}