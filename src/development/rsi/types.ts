/** Tipos compartilhados para o sistema RSI (Recursive Self-Improvement). */

export type { TestRunResult } from "../../testing/runner.ts";
export type { QualityGateResult } from "../../testing/quality.ts";
export type { StateChange } from "../state.ts";
export type { CycleState, CycleType, CycleSnapshot, CycleConfig, CycleExecutionContext, CycleManager, CycleManagerOptions } from "../cycle-types.ts";
export type { CorrectionProposal, ProposedFileChange, DevelopmentAuditEvent } from "../cycle-types.ts";
import type { TestRunResult } from "../../testing/runner.ts";
import type { QualityGateResult } from "../../testing/quality.ts";
import type { StateChange } from "../state.ts";
import type { CycleState, CycleType, CycleSnapshot } from "../cycle-types.ts";
import type { CorrectionProposal, ProposedFileChange, DevelopmentAuditEvent } from "../cycle-types.ts";

/** Tipos de diagnóstico do motor de introspecção. */
export type DiagnosticType =
  | "coupling"
  | "duplication"
  | "complexity"
  | "test_coverage"
  | "missing_tests"
  | "performance"
  | "architecture"
  | "security"
  | "recurring_failure";

/** Gravidade do diagnóstico. */
export type DiagnosticSeverity = "critical" | "high" | "medium" | "low" | "info";

/** Tipo de evidência. */
export type EvidenceType = "confirmed" | "hypothesis" | "potential_risk" | "insufficient_info";

/** Diagnóstico estruturado. */
export interface Diagnostic {
  id: string;
  component: string;
  type: DiagnosticType;
  problem: string;
  evidence: { type: EvidenceType; description: string; source: string }[];
  severity: DiagnosticSeverity;
  impact: string;
  probableCause: string;
  confidence: number; // 0-1
  suggestion: string;
  validationCriteria: string[];
  timestamp: string;
}

/** Resultado da introspecção. */
export interface IntrospectionResult {
  projectRoot: string;
  timestamp: string;
  modules: ModuleInfo[];
  diagnostics: Diagnostic[];
  summary: IntrospectionSummary;
}

/** Informação de módulo. */
export interface ModuleInfo {
  path: string;
  responsibilities: string[];
  dependencies: string[];
  dependents: string[];
  couplingScore: number;
  complexityScore: number;
  testCoverage: number;
  hasTests: boolean;
  fileCount: number;
  linesOfCode: number;
}

/** Resumo da introspecção. */
export interface IntrospectionSummary {
  totalModules: number;
  totalDiagnostics: number;
  criticalCount: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  infoCount: number;
  avgCoupling: number;
  avgComplexity: number;
  avgTestCoverage: number;
  modulesWithoutTests: number;
}

/** Proposta de melhoria. */
export interface ImprovementProposal {
  improvementId: string;
  problem: string;
  hypothesis: string;
  objective: string;
  strategy: string;
  affectedFiles: string[];
  risks: RiskAssessment[];
  acceptanceCriteria: AcceptanceCriterion[];
  currentMetrics: Record<string, number>;
  expectedMetrics: Record<string, number>;
  rollbackPlan: string;
  dependencies: string[];
  priority: "critical" | "high" | "medium" | "low";
  estimatedEffort: "small" | "medium" | "large";
  createdAt: string;
  status: "draft" | "planned" | "implementing" | "testing" | "evaluating" | "approved" | "rejected" | "rolled_back";
  /** Categoria da proposta para classificação e detecção de loops. */
  category?: "introspection" | "planner" | "modification" | "evaluation" | "memory" | "orchestrator" | "governance" | "observability" | "recursive" | string;
}

/** Avaliação de risco. */
export interface RiskAssessment {
  type: "regression" | "security" | "performance" | "complexity" | "breaking_change" | "dependency";
  description: string;
  likelihood: "very_high" | "high" | "medium" | "low" | "very_low";
  impact: "critical" | "high" | "medium" | "low";
  mitigation: string;
}

/** Critério de aceitação. */
export interface AcceptanceCriterion {
  id: string;
  description: string;
  metric: string;
  currentValue: number;
  targetValue: number;
  operator: ">=" | "<=" | "==" | ">" | "<";
  weight: number; // 0-1
}

/** Resultado da implementação. */
export interface ImplementationResult {
  improvementId: string;
  success: boolean;
  appliedFiles: string[];
  createdFiles: string[];
  removedFiles: string[];
  diff: string;
  staticAnalysis: StaticAnalysisResult;
  testResult: TestRunResult | null;
  error?: string;
  timestamp: string;
}

/** Resultado de uma etapa do ciclo (para executeCycleStepFull). */
export interface StepResult<T> {
  nextState?: RSIState;
  updates?: any;
  result: T;
}

/** Resultado de análise estática. */
export interface StaticAnalysisResult {
  ok: boolean;
  errors: StaticAnalysisError[];
  warnings: StaticAnalysisWarning[];
}

/** Erro de análise estática. */
export interface StaticAnalysisError {
  file: string;
  line: number;
  column: number;
  message: string;
  code: string;
}

/** Aviso de análise estática. */
export interface StaticAnalysisWarning {
  file: string;
  line: number;
  column: number;
  message: string;
  code: string;
}

/** Resultado de avaliação independente. */
export interface EvaluationResult {
  evaluationId: string;
  improvementId: string;
  status: "approved" | "rejected" | "inconclusive" | "blocked" | "needs_human_review";
  baselineResult: TestRunResult;
  modifiedResult: TestRunResult;
  metricsComparison: MetricsComparison[];
  regressions: Regression[];
  securityAssessment: SecurityAssessment;
  criteriaMet: boolean;
  details: string;
  timestamp: string;
}

/** Comparação de métricas. */
export interface MetricsComparison {
  metric: string;
  baseline: number;
  modified: number;
  delta: number;
  deltaPercent: number;
  improved: boolean;
}

/** Regressão detectada. */
export interface Regression {
  testFile: string;
  testName: string;
  baselineStatus: "passed" | "failed" | "skipped";
  modifiedStatus: "passed" | "failed" | "skipped";
  errorMessage?: string;
}

/** Avaliação de segurança. */
export interface SecurityAssessment {
  ok: boolean;
  issues: SecurityIssue[];
}

/** Problema de segurança. */
export interface SecurityIssue {
  type: "secret_exposure" | "permission_escalation" | "path_traversal" | "injection" | "unsafe_dependency" | "policy_violation";
  file: string;
  line: number;
  description: string;
  severity: "critical" | "high" | "medium" | "low";
}

/** Experiência de evolução para memória. */
export interface EvolutionExperience {
  id: string;
  cycleId: string;
  cycleType: "rsi" | "correction" | "evolution";
  phase: string;
  introspection: IntrospectionResult | null;
  diagnosis: Diagnostic[];
  proposal: ImprovementProposal | null;
  implementation: ImplementationResult | null;
  evaluation: EvaluationResult | null;
  humanDecisions: HumanDecision[];
  outcome: "success" | "partial" | "failed" | "rolled_back" | "inconclusive";
  metrics: Record<string, number>;
  lessons: Lesson[];
  createdAt: string;
  updatedAt: string;
}

/** Decisão humana. */
export interface HumanDecision {
  type: "execution_authorization" | "review_approval" | "publication_authorization";
  cycleId: string;
  approved: boolean;
  reason?: string;
  authorizedBy: string;
  timestamp: string;
  artifactHash: string;
}

/** Lição aprendida. */
export interface Lesson {
  type: "success_pattern" | "failure_pattern" | "risk_identified" | "strategy_effective" | "strategy_ineffective";
  description: string;
  context: string;
  confidence: "observed" | "inferred" | "confirmed";
  applicableComponents: string[];
  createdAt: string;
}

/** Componente protegido. */
export interface ProtectedComponent {
  path: string;
  reason: string;
  protectionLevel: "critical" | "high" | "medium";
  allowedOperations: ("read" | "analyze" | "propose" | "modify" | "test")[];
}

/** Configuração do orquestrador RSI. */
export interface RSIOrchestratorConfig {
  projectRoot: string;
  objective: string;
  maxCycles: number;
  maxDepth: number;
  timeoutMs: number;
  tokenBudget: number;
  cpuBudgetMs: number;
  memoryBudgetMb: number;
  maxFilesChanged: number;
  maxAttemptsPerCycle: number;
  recursiveDepth: number;
  protectedComponents: ProtectedComponent[];
  autoApproveExecutionAndReview: boolean;
  onEvent?: (event: RSIEvent) => void;
  propose: (context: ProposeContext) => Promise<ImprovementProposal | null>;
  authorizeExecution: (context: ExecutionAuthContext) => Promise<boolean>;
  approveReview: (context: ReviewContext) => Promise<boolean>;
  authorizePublication: (context: PublicationContext) => Promise<boolean>;
  testRunner: (root: string, timeoutMs?: number) => Promise<TestRunResult>;
  qualityRunner: (root: string) => Promise<QualityGateResult>;
}

/** Contexto para proposição. */
export interface ProposeContext {
  objective: string;
  introspection: IntrospectionResult;
  diagnosis: Diagnostic[];
  previousExperiences: EvolutionExperience[];
  attempt: number;
  sandboxPath: string;
}

/** Contexto para autorização de execução. */
export interface ExecutionAuthContext {
  improvementId: string;
  proposal: ImprovementProposal;
  attempt: number;
  summary: string;
  changes: ProposedFileChange[];
  sandboxPath: string;
  proposalHash: string;
  cycleId: string;
}

/** Contexto para revisão. */
export interface ReviewContext {
  improvementId: string;
  summary: string;
  sandboxPath: string;
  baselinePath: string;
  testReport: TestRunResult;
  quality: QualityGateResult;
  attempts: number;
  proposalHash: string;
  changes: StateChange[];
  finalHash: string;
  cycleId: string;
}

/** Contexto para autorização de publicação. */
export interface PublicationContext {
  improvementId: string;
  sandboxPath: string;
  baselinePath: string;
  testReport: TestRunResult;
  quality: QualityGateResult;
  attempts: number;
  changes: StateChange[];
  finalHash: string;
  cycleId: string;
}

/** Evento RSI. */
export interface RSIEvent {
  type: "introspection_start" | "introspection_complete" | "diagnosis_complete" |
    "hypothesis_formulated" | "planning_complete" | "baseline_captured" |
    "sandbox_created" | "implementation_start" | "implementation_complete" |
    "static_analysis_complete" | "testing_complete" | "evaluation_start" |
    "evaluation_complete" | "quality_gate_start" | "quality_gate_complete" |
    "human_review_requested" | "human_review_complete" | "approval_requested" |
    "approval_complete" | "staging_complete" | "publication_authorization_requested" |
    "publication_authorized" | "publication_complete" | "post_validation_complete" | "memory_updated" |
    "cycle_complete" | "cycle_failed" | "rollback_initiated" | "rollback_complete";
  timestamp: string;
  cycleId: string;
  phase: string;
  data?: Record<string, unknown>;
}

/** Estado do ciclo RSI. */
export type RSIState =
  | "IDLE"
  | "INTROSPECTION"
  | "DIAGNOSIS"
  | "HYPOTHESIS"
  | "PLANNING"
  | "BASELINE_CAPTURE"
  | "SANDBOX_CREATION"
  | "IMPLEMENTATION"
  | "STATIC_ANALYSIS"
  | "TESTING"
  | "INDEPENDENT_EVALUATION"
  | "QUALITY_GATE"
  | "HUMAN_REVIEW"
  | "APPROVAL"
  | "STAGING"
  | "HUMAN_PUBLICATION_AUTHORIZATION"
  | "PUBLICATION"
  | "PUBLICATING"
  | "POST_PUBLICATION_VALIDATION"
  | "MEMORY_UPDATE"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED"
  | "ROLLED_BACK";

/** Configuração de limites. */
export interface RSILimits {
  maxCycles: number;
  maxDepth: number;
  timeoutMs: number;
  tokenBudget: number;
  cpuBudgetMs: number;
  memoryBudgetMb: number;
  maxFilesChanged: number;
  maxAttemptsPerCycle: number;
  recursiveDepth: number;
}