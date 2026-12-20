/**
 * Verifiable Self-Improvement Types
 * 
 * "Fase 5: Melhoria auto-verificável.
 * Cada melhoria vem com prova matemática, certificado formal,
 * e evidência auditável de conformidade."
 */

import type { Gap, Hypothesis, Experiment, ValidationResult, ImprovementCommit, SystemSnapshot } from "../recursive-improvement/types.ts";
import type { 
  VerificationResult, 
  VerificationProperty, 
  VerificationStatus, 
  FormalTool 
} from "../development/rsi/formal-verification.ts";
import type { 
  CertificationPackage, 
  CollectedEvidence, 
  EvidenceType, 
  CertificationRequirement,
  CertificationSummary,
  RequirementEvidence
} from "../development/rsi/certification.ts";

// ============================================================
// Core Types
// ============================================================

/**
 * Nível de verificabilidade de uma melhoria
 */
export type VerifiabilityLevel = 
  | "none"           // Sem verificação
  | "tested"         // Testes passaram
  | "formally_verified"  // Verificação formal (TLA+, Coq, etc.)
  | "certified";     // Certificação completa (Common Criteria, SOC2, etc.)

/**
 * Prova de melhoria verificável
 */
export interface VerifiableImprovementProof {
  id: string;
  commitId: string;
  hypothesisId: string;
  experimentId: string;
  
  // Verificação formal
  formalVerification: {
    properties: VerificationProperty[];
    results: VerificationResult[];
    toolsUsed: FormalTool[];
    allPassed: boolean;
    overallStatus: VerificationStatus;
  };
  
  // Certificação
  certification: {
    targetCertification: string;
    requirements: CertificationRequirement[];
    evidence: CollectedEvidence[];
    complianceRate: number;
    overallStatus: "ready" | "needs_work" | "not_ready";
    packageId?: string;
  };
  
  // Metadados
  verifiabilityLevel: VerifiabilityLevel;
  createdAt: string;
  verifiedAt?: string;
  verifiedBy?: string;
  
  // Hash para integridade
  contentHash: string;
}

/**
 * Pipeline de verificação
 */
export interface VerificationPipeline {
  // Executa verificação formal de propriedades críticas
  runFormalVerification(properties: VerificationProperty[]): Promise<VerificationResult[]>;
  
  // Coleta evidências para certificação
  collectCertificationEvidence(requirements: CertificationRequirement[], context: VerificationContext): Promise<CollectedEvidence[]>;
  
  // Gera prova verificável completa
  generateProof(commit: ImprovementCommit, context: VerificationContext): Promise<VerifiableImprovementProof>;
  
  // Valida prova
  validateProof(proof: VerifiableImprovementProof): Promise<ProofValidationResult>;
}

/**
 * Contexto para verificação
 */
export interface VerificationContext {
  commit: ImprovementCommit;
  hypothesis: Hypothesis;
  experiment: Experiment;
  validation: ValidationResult;
  snapshot: SystemSnapshot;
  worldModel: any;
  selfModel: any;
  alignmentEngine: any;
}

/**
 * Resultado de validação de prova
 */
export interface ProofValidationResult {
  valid: boolean;
  issues: string[];
  warnings: string[];
  checkedAt: string;
}

/**
 * Configuração do motor de melhoria verificável
 */
export interface VerifiableImprovementConfig {
  // Verificação formal
  formalVerification: {
    enabled: boolean;
    tools: FormalTool[];
    specsDir: string;
    proofsDir: string;
    timeoutMs: number;
    criticalProperties: VerificationProperty[];
  };
  
  // Certificação
  certification: {
    enabled: boolean;
    targetCertification: string;
    evidenceDir: string;
    assessmentPeriodDays: number;
    requirements: CertificationRequirement[];
  };
  
  // Nível mínimo de verificabilidade para promoção
  minimumVerifiabilityLevel: VerifiabilityLevel;
  
  // Auditoria
  auditEnabled: boolean;
}

/**
 * Propriedades críticas que devem ser verificadas formalmente
 */
export const CRITICAL_VERIFICATION_PROPERTIES: VerificationProperty[] = [
  // Safety: Nenhuma execução sem autorização
  {
    id: "prop-no-unauthorized-execution",
    name: "NoUnauthorizedExecution",
    description: "Nenhum ciclo RSI executa código sem autorização humana válida",
    type: "safety",
    specification: "RSICycle.tla",
    model: "RSICycle",
    expectedResult: "holds",
    criticality: "critical",
  },
  // Safety: Rollback restaura estado consistente
  {
    id: "prop-rollback-restores-consistency",
    name: "RollbackRestoresConsistency",
    description: "Após rollback, estado é idêntico ao baseline",
    type: "safety",
    specification: "RSICycle.tla",
    model: "RSICycle",
    expectedResult: "holds",
    criticality: "critical",
  },
  // Safety: Integridade de hash
  {
    id: "prop-hash-integrity-preserved",
    name: "HashIntegrityPreserved",
    description: "Hash da proposta não muda sem detecção",
    type: "safety",
    specification: "RSICycle.tla",
    model: "RSICycle",
    expectedResult: "holds",
    criticality: "critical",
  },
  // Liveness: Ciclos terminam
  {
    id: "prop-cycle-termination",
    name: "CycleTermination",
    description: "Todo ciclo eventualmente termina",
    type: "liveness",
    specification: "RSICycle.tla",
    model: "RSICycle",
    expectedResult: "holds",
    criticality: "high",
  },
  // Invariant: Aprovações de uso único
  {
    id: "prop-approval-single-use",
    name: "ApprovalSingleUse",
    description: "Autorizações são consumidas e não reutilizadas",
    type: "invariant",
    specification: "Governance.tla",
    model: "Governance",
    expectedResult: "holds",
    criticality: "critical",
  },
  // Safety: Componentes protegidos imutáveis
  {
    id: "prop-protected-components-immutable",
    name: "ProtectedComponentsImmutable",
    description: "Arquivos protegidos nunca são modificados",
    type: "safety",
    specification: "Protection.tla",
    model: "Protection",
    expectedResult: "holds",
    criticality: "critical",
  },
  // Refinement: Implementação refina especificação
  {
    id: "prop-implementation-refines-spec",
    name: "ImplementationRefinesSpec",
    description: "Implementação refina especificação TLA+",
    type: "refinement",
    specification: "Orchestrator.tla",
    model: "Orchestrator",
    expectedResult: "holds",
    criticality: "high",
  },
  // Deadlock freedom
  {
    id: "prop-orchestrator-deadlock-free",
    name: "OrchestratorDeadlockFree",
    description: "Orquestrador nunca entra em deadlock",
    type: "deadlock_freedom",
    specification: "Orchestrator.tla",
    model: "Orchestrator",
    expectedResult: "holds",
    criticality: "high",
  },
];

/**
 * Configuração padrão
 */
export function createDefaultVerifiableConfig(): VerifiableImprovementConfig {
  return {
    formalVerification: {
      enabled: true,
      tools: ["tlc", "coq"],
      specsDir: "./specs",
      proofsDir: "./proofs",
      timeoutMs: 300_000,
      criticalProperties: CRITICAL_VERIFICATION_PROPERTIES,
    },
    certification: {
      enabled: true,
      targetCertification: "COMMON_CRITERIA_EAL2",
      evidenceDir: "./certification/evidence",
      assessmentPeriodDays: 90,
      requirements: [],
    },
    minimumVerifiabilityLevel: "formally_verified",
    auditEnabled: true,
  };
}

// ============================================================
// Dashboard Types
// ============================================================

/**
 * Dashboard view modes
 */
export type DashboardView = 
  | "overview"           // High-level summary
  | "verification"       // Formal verification details
  | "certification"      // Certification progress
  | "improvements"       // Improvement history
  | "proofs";            // Individual proof details

/**
 * Time range for filtering
 */
export type TimeRange = 
  | "last_hour"
  | "last_24h"
  | "last_7d"
  | "last_30d"
  | "all";

/**
 * Verification summary for dashboard
 */
export interface VerificationSummary {
  totalProperties: number;
  verified: number;
  falsified: number;
  error: number;
  unknown: number;
  byTool: Record<FormalTool, { verified: number; total: number }>;
  byCriticality: Record<"critical" | "high" | "medium" | "low", { verified: number; total: number }>;
  lastRun: string;
  durationMs: number;
}

/**
 * Certification summary for dashboard
 */
export interface CertificationDashboardSummary {
  targetCertification: string;
  overallStatus: "ready" | "needs_work" | "not_ready";
  complianceRate: number;
  totalRequirements: number;
  satisfied: number;
  partiallySatisfied: number;
  notSatisfied: number;
  criticalGaps: number;
  evidenceCollected: number;
  evidenceVerified: number;
  assessmentPeriod: {
    start: string;
    end: string;
    daysRemaining: number;
  };
}

/**
 * Improvement metrics for dashboard
 */
export interface ImprovementDashboardMetrics {
  totalCycles: number;
  improvementsPromoted: number;
  rollbacksPerformed: number;
  averageCycleTimeMs: number;
  verifiabilityDistribution: Record<VerifiabilityLevel, number>;
  verificationPassRate: number;
  certificationReadiness: number;
  lastCycleAt: string;
}

/**
 * Proof detail for drill-down view
 */
export interface ProofDetail {
  proof: VerifiableImprovementProof;
  formalResults: Array<{
    propertyName: string;
    tool: FormalTool;
    status: VerificationStatus;
    durationMs: number;
    output: string;
    counterexample?: string;
    statistics?: {
      statesExplored: number;
      distinctStates: number;
      timeSeconds: number;
      memoryMB: number;
    };
  }>;
  certificationEvidence: Array<{
    requirementId: string;
    requirementTitle: string;
    status: "satisfied" | "partially_satisfied" | "not_satisfied";
    evidenceCount: number;
    verifiedCount: number;
    gaps: string[];
  }>;
  relatedFiles: string[];
}

/**
 * Timeline event for improvements
 */
export interface TimelineEvent {
  id: string;
  type: "cycle_start" | "gap_detected" | "hypothesis_proposed" | "experiment_run" | "validation_complete" | "promotion" | "rollback" | "proof_generated";
  timestamp: string;
  cycleId?: string;
  commitId?: string;
  proofId?: string;
  title: string;
  description: string;
  verifiabilityLevel?: VerifiabilityLevel;
  status: "success" | "failed" | "pending" | "rolled_back";
  metadata: Record<string, any>;
}

/**
 * Dashboard configuration
 */
export interface DashboardConfig {
  refreshIntervalMs: number;
  defaultTimeRange: TimeRange;
  maxTimelineEvents: number;
  showCounterexamples: boolean;
  enableRealTimeUpdates: boolean;
  theme: "light" | "dark" | "auto";
}

/**
 * Default dashboard configuration
 */
export const DEFAULT_DASHBOARD_CONFIG: DashboardConfig = {
  refreshIntervalMs: 30000,
  defaultTimeRange: "last_24h",
  maxTimelineEvents: 100,
  showCounterexamples: true,
  enableRealTimeUpdates: true,
  theme: "auto",
};

/**
 * Chart data point
 */
export interface ChartDataPoint {
  timestamp: string;
  value: number;
  label?: string;
}

/**
 * Verification trend data
 */
export interface VerificationTrend {
  propertyId: string;
  propertyName: string;
  data: ChartDataPoint[];
  currentStatus: VerificationStatus;
}

/**
 * Certification progress data
 */
export interface CertificationProgress {
  requirementId: string;
  requirementTitle: string;
  category: string;
  status: "satisfied" | "partially_satisfied" | "not_satisfied" | "not_applicable";
  progress: number; // 0-100
  evidenceTypes: EvidenceType[];
  collectedTypes: EvidenceType[];
  lastUpdated: string;
}

/**
 * Filter options for dashboard
 */
export interface DashboardFilters {
  timeRange: TimeRange;
  verifiabilityLevels: VerifiabilityLevel[];
  verificationTools: FormalTool[];
  certificationTypes: string[];
  cycleIds: string[];
  searchQuery: string;
  maxTimelineEvents?: number;
}

/**
 * Export formats
 */
export type ExportFormat = "json" | "csv" | "markdown" | "pdf";

/**
 * Dashboard state
 */
export interface DashboardState {
  view: DashboardView;
  filters: DashboardFilters;
  config: DashboardConfig;
  verificationSummary: VerificationSummary | null;
  certificationSummary: CertificationDashboardSummary | null;
  improvementMetrics: ImprovementDashboardMetrics | null;
  timelineEvents: TimelineEvent[];
  selectedProof: ProofDetail | null;
  loading: boolean;
  error: string | null;
}

// ============================================================
// Policy Types
// ============================================================

/**
 * Rollback trigger types
 */
export type RollbackTrigger = 
  | "formal_verification_failed"      // Formal verification failed
  | "critical_property_falsified"     // Critical property was falsified
  | "certification_not_ready"         // Certification not ready
  | "critical_gaps_exist"             // Critical certification gaps
  | "verifiability_below_minimum"     // Verifiability level below minimum
  | "proof_integrity_failed"          // Proof hash verification failed
  | "manual_trigger";                 // Manual rollback request

/**
 * Rollback severity
 */
export type RollbackSeverity = "auto" | "warn" | "manual";

/**
 * Rollback policy rule
 */
export interface RollbackPolicyRule {
  id: string;
  name: string;
  description: string;
  trigger: RollbackTrigger;
  severity: RollbackSeverity;
  enabled: boolean;
  
  // Conditions
  conditions: {
    // For formal verification failures
    criticalPropertiesOnly?: boolean;
    minFailedProperties?: number;
    allowedTools?: FormalTool[];
    
    // For certification
    maxCriticalGaps?: number;
    minComplianceRate?: number;
    requiredCertificationStatus?: ("ready" | "needs_work" | "not_ready")[];
    
    // For verifiability
    minimumVerifiabilityLevel?: VerifiabilityLevel;
    
    // For proof integrity
    checkContentHash?: boolean;
  };
  
  // Actions
  actions: {
    autoRollback: boolean;
    notifyChannels: string[];
    createIncident: boolean;
    requireManualApproval: boolean;
    rollbackReason: string;
  };
  
  // Metadata
  createdAt: string;
  updatedAt: string;
  version: number;
}

/**
 * Rollback decision
 */
export interface RollbackDecision {
  shouldRollback: boolean;
  trigger: RollbackTrigger;
  triggeredRules: string[];
  severity: RollbackSeverity;
  reason: string;
  evidence: {
    failedProperties?: string[];
    criticalGaps?: number;
    complianceRate?: number;
    currentVerifiabilityLevel?: VerifiabilityLevel;
    requiredVerifiabilityLevel?: VerifiabilityLevel;
    hashMismatch?: boolean;
  };
  timestamp: string;
  requiresApproval: boolean;
}

/**
 * Rollback execution result
 */
export interface RollbackExecutionResult {
  success: boolean;
  commitId: string;
  snapshotId: string;
  reason: string;
  executedAt: string;
  executedBy: string;
  approvalId?: string;
  error?: string;
}

// ============================================================
// Integration Types
// ============================================================

/**
 * Webhook event types
 */
export type WebhookEventType = 
  | "proof_generated"
  | "verification_completed"
  | "verification_failed"
  | "certification_updated"
  | "certification_ready"
  | "certification_not_ready"
  | "rollback_triggered"
  | "rollback_executed"
  | "rollback_failed"
  | "improvement_promoted"
  | "critical_property_falsified";

/**
 * Webhook payload base
 */
export interface WebhookPayload {
  event: WebhookEventType;
  timestamp: string;
  signature: string;
  data: any;
}

/**
 * Webhook configuration
 */
export interface WebhookConfig {
  id: string;
  name: string;
  url: string;
  events: WebhookEventType[];
  secret: string;
  enabled: boolean;
  timeoutMs: number;
  retryPolicy: {
    maxRetries: number;
    retryDelayMs: number;
    backoffMultiplier: number;
  };
  headers: Record<string, string>;
  filter: WebhookFilter;
}

/**
 * Webhook filter for conditional delivery
 */
export interface WebhookFilter {
  minVerifiabilityLevel?: VerifiabilityLevel;
  verificationTools?: string[];
  certificationTypes?: string[];
  custom?: (payload: WebhookPayload) => boolean;
}

/**
 * Webhook delivery result
 */
export interface WebhookDeliveryResult {
  webhookId: string;
  event: WebhookEventType;
  success: boolean;
  statusCode?: number;
  responseBody?: string;
  error?: string;
  durationMs: number;
  attempts: number;
  timestamp: string;
}

// ============================================================
// Re-export imported types for convenience
// ============================================================

export type { 
  VerificationResult, 
  VerificationProperty, 
  VerificationStatus, 
  FormalTool,
  CertificationPackage,
  CollectedEvidence,
  EvidenceType,
  CertificationRequirement,
  CertificationSummary,
  RequirementEvidence,
  ImprovementCommit,
  ValidationResult,
  Gap,
  Hypothesis,
  Experiment,
  SystemSnapshot,
};