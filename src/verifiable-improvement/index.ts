/**
 * Verifiable Self-Improvement (Fase 5)
 * 
 * "Melhoria auto-verificável: cada mudança vem com prova matemática,
 * certificado formal, e evidência auditável de conformidade."
 */

export * from "./types.ts";
export * from "./engine.ts";
export * from "./dashboard/index.ts";
export * from "./policy/index.ts";
export * from "./integrations/index.ts";

// Re-export main types for convenience (all defined in types.ts)
export type {
  VerifiabilityLevel,
  VerifiableImprovementProof,
  VerificationPipeline,
  VerificationContext,
  ProofValidationResult,
  VerifiableImprovementConfig,
  CRITICAL_VERIFICATION_PROPERTIES,
  // Dashboard types
  DashboardView,
  TimeRange,
  VerificationSummary,
  CertificationDashboardSummary,
  ImprovementDashboardMetrics,
  ProofDetail,
  TimelineEvent,
  DashboardConfig,
  DashboardFilters,
  DashboardState,
  ChartDataPoint,
  VerificationTrend,
  CertificationProgress,
  ExportFormat,
  DEFAULT_DASHBOARD_CONFIG,
  // Policy types
  RollbackTrigger,
  RollbackSeverity,
  RollbackPolicyRule,
  RollbackDecision,
  RollbackExecutionResult,
  // Integration types
  WebhookEventType,
  WebhookPayload,
  WebhookConfig,
  WebhookFilter,
  WebhookDeliveryResult,
} from "./types.ts";