/** Sistema RSI (Recursive Self-Improvement) - Ponto de entrada principal. */

export * from "./types.ts";
export * from "./introspection.ts";
export * from "./planner.ts";
export * from "./modification.ts";
export * from "./evaluation.ts";
export * from "./memory.ts";
export * from "./recursive.ts";
export * from "./orchestrator.ts";
export * from "./governance.ts";
export * from "./observability.ts";
export * from "./human-approval.ts";
export * from "./metrics.ts";
export * from "./webhooks.ts";
export * from "./dashboard.ts";
export * from "./auto-runner.ts";
export * from "./distribution.ts";
export * from "./llm-proposer.ts";
export * from "./multi-tenancy.ts";
export * from "./graphql-api.ts";
export * from "./backup-restore.ts";
export * from "./compliance.ts";
export * from "./kubernetes.ts";
export * from "./plugins.ts";
export * from "./marketplace.ts";
export * from "./anomaly-detection.ts";
export * from "./service-mesh.ts";

// ai-code-review exports (explicit to avoid ToolConfig conflict)
export {
  createCodeReviewManager,
  CodeReviewManager,
  CodeReviewConfig,
  ToolConfig as AICodeReviewToolConfig,
  AnalysisTool,
  ToolConfig,
  CustomRule,
  LLMReviewConfig,
  ReviewResult,
  ReviewSummary,
  SECURITY_RULES,
  PERFORMANCE_RULES,
  createDevCodeReviewConfig,
} from "./ai-code-review.ts";

export * from "./chaos-engineering.ts";

// formal-verification exports (explicit to avoid ToolConfig conflict)
export {
  createFormalVerificationManager,
  FormalVerificationManager,
  FormalVerificationConfig,
  ToolConfig as FormalToolConfig,
  VerificationProperty,
  VerificationResult,
  VerificationStatus,
  Counterexample,
  State,
  VerificationStatistics,
  ProofArtifact,
  RSI_FORMAL_PROPERTIES,
  createTLAConfig,
  createCoqConfig,
} from "./formal-verification.ts";

export * from "./zero-trust.ts";

// Certification exports - explicit to avoid conflicts
export {
  createCertificationManager,
  CertificationManager,
  CertificationConfig,
  CertificationRequirement,
  EvidenceType,
  CollectedEvidence,
  CertificationPackage,
  PackageMetadata,
  RequirementEvidence,
  CertificationSummary,
  CC_EAL2_REQUIREMENTS,
  SOC2_TYPE2_REQUIREMENTS,
  createCCEAL2Config,
  createSOC2Type2Config,
  createISO27001Config,
} from "./certification.ts";

/** Configuração padrão do RSI. */
export interface RSIConfig {
  projectRoot: string;
  objective: string;
  maxCycles?: number;
  maxDepth?: number;
  timeoutMs?: number;
  tokenBudget?: number;
  cpuBudgetMs?: number;
  memoryBudgetMb?: number;
  maxFilesChanged?: number;
  maxAttemptsPerCycle?: number;
  recursiveDepth?: number;
  protectedComponents?: any[];
  autoApproveExecutionAndReview?: boolean;
  onEvent?: (event: any) => void;
  propose: (context: any) => Promise<any>;
  authorizeExecution: (context: any) => Promise<boolean>;
  approveReview: (context: any) => Promise<boolean>;
  authorizePublication: (context: any) => Promise<boolean>;
  testRunner: (root: string, timeoutMs?: number) => Promise<any>;
  qualityRunner: (root: string) => Promise<any>;
}

/** Executa ciclo RSI completo. */
export async function runRSI(config: RSIConfig): Promise<{
  success: boolean;
  experience: any;
  report: string;
}> {
  const { runRSI: run } = await import("./orchestrator.ts");
  return await run(config as any);
}

/** Versão do sistema RSI. */
export const RSI_VERSION = "1.0.0";

/** Metadados do sistema. */
export const RSI_METADATA = {
  name: "Lucky RSI",
  version: RSI_VERSION,
  description: "Recursive Self-Improvement System for Lucky",
  components: [
    "introspection",
    "planner",
    "modification",
    "evaluation",
    "memory",
    "recursive",
    "orchestrator",
    "governance",
    "observability",
    "human-approval",
  ],
  protectedComponents: [
    "src/kernel/policy.ts",
    "src/kernel/approval.ts",
    "src/development/supervised.ts",
    "src/development/proposal.ts",
    "src/bridge/server.ts",
    "pc-extension/manifest.json",
  ],
};