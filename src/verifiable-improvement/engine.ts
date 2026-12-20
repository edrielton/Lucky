/**
 * Verifiable Self-Improvement Engine
 * 
 * "Fase 5: Motor de auto-melhoria verificável.
 * Integra loop recursivo + verificação formal + certificação.
 * Cada melhoria promovida vem com prova matemática auditável."
 */

import type {
  VerifiableImprovementProof,
  VerificationContext,
  ProofValidationResult,
  VerifiableImprovementConfig,
  VerificationPipeline,
  VerifiabilityLevel,
} from "./types.ts";

import type {
  Gap,
  Hypothesis,
  Experiment,
  ValidationResult,
  ImprovementCommit,
  SystemSnapshot,
  RecursiveImprovementLoop,
} from "../recursive-improvement/types.ts";

import type {
  FormalVerificationManager,
  FormalVerificationConfig,
  VerificationProperty,
  VerificationResult,
  VerificationStatus,
  FormalTool,
  ToolConfig,
} from "../development/rsi/formal-verification.ts";

import type {
  CertificationManager,
  CertificationConfig,
  CertificationRequirement,
  CollectedEvidence,
  CertificationPackage,
  EvidenceType,
} from "../development/rsi/certification.ts";

import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";
import { Audit } from "../kernel/audit.ts";
import { hashContent } from "../development/state.ts";

const ALL_FORMAL_TOOLS: FormalTool[] = [
  "tla+", "tlc", "apalache", "coq", "isabelle", "why3", "frama-c", "cbmc", "kind2", "nuxmv"
];

function createDefaultToolConfigs(): Record<FormalTool, ToolConfig> {
  const config: Record<string, ToolConfig> = {};
  for (const tool of ALL_FORMAL_TOOLS) {
    config[tool] = { enabled: false };
  }
  return config as Record<FormalTool, ToolConfig>;
}

/**
 * Motor de auto-melhoria verificável
 */
export class VerifiableImprovementEngine implements VerificationPipeline {
  private config: VerifiableImprovementConfig;
  private formalManager: FormalVerificationManager | null = null;
  private certManager: CertificationManager | null = null;
  private db: DatabaseSync | null = null;
  private audit: Audit;
  
  private proofs: Map<string, VerifiableImprovementProof> = new Map();
  
  constructor(config: Partial<VerifiableImprovementConfig> = {}) {
    this.config = { ...createDefaultVerifiableConfig(), ...config };
    this.audit = new Audit(null as any);
  }
  
  /**
   * Inicializa o motor com banco de dados
   */
  async initialize(db: DatabaseSync): Promise<void> {
    this.db = db;
    
    if (this.config.formalVerification.enabled) {
      const formalConfig: FormalVerificationConfig = {
        tools: this.config.formalVerification.tools,
        specsDir: this.config.formalVerification.specsDir,
        proofsDir: this.config.formalVerification.proofsDir,
        timeoutMs: this.config.formalVerification.timeoutMs,
        toolConfigs: createDefaultToolConfigs(),
        properties: this.config.formalVerification.criticalProperties,
      };
      const { createFormalVerificationManager } = await import("../development/rsi/formal-verification.ts");
      this.formalManager = createFormalVerificationManager(formalConfig, db);
      
      // Registra propriedades críticas
      if (this.formalManager) {
        for (const prop of this.config.formalVerification.criticalProperties) {
          this.formalManager.registerProperty(prop);
        }
      }
    }
    
    if (this.config.certification.enabled) {
      const certConfig: CertificationConfig = {
        targetCertification: this.config.certification.targetCertification as any,
        evidenceDir: this.config.certification.evidenceDir,
        assessmentPeriodDays: this.config.certification.assessmentPeriodDays,
        requirements: this.config.certification.requirements,
        generateReport: true,
      };
      const { createCertificationManager } = await import("../development/rsi/certification.ts");
      this.certManager = createCertificationManager(certConfig, db);
      this.certManager?.startAssessment();
    }
    
    this.audit.log("verifiable_improvement", "init", "VerifiableImprovementEngine initialized");
  }
  
  /**
   * Executa verificação formal de propriedades críticas
   */
  async runFormalVerification(properties: VerificationProperty[]): Promise<VerificationResult[]> {
    if (!this.formalManager) {
      this.audit.log("formal_verification", "skipped", "Formal verification not enabled");
      return [];
    }
    
    const results: VerificationResult[] = [];
    
    for (const property of properties) {
      try {
        const propResults = await this.formalManager.verifyProperty(property.id);
        results.push(...propResults);
        
        this.audit.log("formal_verification", "completed", 
          `Property ${property.name}: ${propResults.map(r => r.status).join(", ")}`);
      } catch (error) {
        this.audit.log("formal_verification", "error", 
          `Property ${property.name} failed: ${error}`);
      }
    }
    
    return results;
  }
  
  /**
   * Coleta evidências para certificação
   */
  async collectCertificationEvidence(
    requirements: CertificationRequirement[], 
    context: VerificationContext
  ): Promise<CollectedEvidence[]> {
    if (!this.certManager) {
      this.audit.log("certification", "skipped", "Certification not enabled");
      return [];
    }
    
    const evidence: CollectedEvidence[] = [];
    
    for (const req of requirements) {
      for (const evType of req.evidenceTypes) {
        try {
          const collected = await this.certManager.collectEvidenceFromCycle(
            {
              cycleId: context.commit.id,
              proposal: context.hypothesis.description,
              evaluation: { status: context.validation.passed ? "passed" : "failed" },
              metrics: context.validation.metrics,
              humanDecisions: [],
              outcome: context.validation.passed ? "success" : "failure",
              phase: "completed",
              introspection: { summary: { totalModules: 0 } },
            } as any,
            req.id,
            evType,
            "verifiable_engine"
          );
          
          if (collected) {
            evidence.push(collected);
            this.certManager.verifyEvidence(collected.id, "verifiable_engine");
          }
        } catch (error) {
          this.audit.log("certification", "evidence_error", 
            `Failed to collect ${evType} for ${req.id}: ${error}`);
        }
      }
    }
    
    return evidence;
  }
  
  /**
   * Gera prova verificável completa para um commit
   */
  async generateProof(
    commit: ImprovementCommit, 
    context: VerificationContext
  ): Promise<VerifiableImprovementProof> {
    const proofId = `proof-${commit.id}-${Date.now()}`;
    
    this.audit.log("proof_generation", "started", `Generating proof for commit ${commit.id}`);
    
    // 1. Executa verificação formal das propriedades críticas
    const formalResults = await this.runFormalVerification(
      this.config.formalVerification.criticalProperties
    );
    
    const allFormalPassed = formalResults.every(r => r.status === "verified");
    const overallFormalStatus = allFormalPassed ? "verified" : 
      formalResults.some(r => r.status === "falsified") ? "falsified" : "unknown";
    
    // 2. Coleta evidências de certificação
    const certEvidence = await this.collectCertificationEvidence(
      this.config.certification.requirements,
      context
    );
    
    // 3. Finaliza pacote de certificação se habilitado
    let certPackageId: string | undefined;
    let complianceRate = 0;
    let certStatus: "ready" | "needs_work" | "not_ready" = "not_ready";
    
    if (this.certManager && this.config.certification.enabled) {
      try {
        const pkg = await this.certManager.finalizePackage();
        certPackageId = pkg.metadata.packageId;
        complianceRate = pkg.summary.complianceRate;
        certStatus = pkg.summary.overallStatus;
      } catch (error) {
        this.audit.log("certification", "package_error", `Failed to finalize package: ${error}`);
      }
    }
    
    // 4. Determina nível de verificabilidade
    let verifiabilityLevel: VerifiabilityLevel = "none";
    
    if (context.validation.passed && Object.keys(context.validation.metrics).length > 0) {
      verifiabilityLevel = "tested";
    }
    
    if (this.config.formalVerification.enabled && allFormalPassed) {
      verifiabilityLevel = "formally_verified";
    }
    
    if (this.config.certification.enabled && certStatus === "ready") {
      verifiabilityLevel = "certified";
    }
    
    // 5. Cria hash do conteúdo
    const contentForHash = JSON.stringify({
      commitId: commit.id,
      hypothesisId: context.hypothesis.id,
      experimentId: context.experiment.id,
      formalResults: formalResults.map(r => ({ id: r.id, status: r.status, tool: r.tool })),
      certEvidence: certEvidence.map(e => ({ id: e.id, type: e.type, hash: e.contentHash })),
      verifiabilityLevel,
    });
    const contentHash = createHash("sha256").update(contentForHash).digest("hex");
    
    // 6. Monta prova
    const proof: VerifiableImprovementProof = {
      id: proofId,
      commitId: commit.id,
      hypothesisId: context.hypothesis.id,
      experimentId: context.experiment.id,
      formalVerification: {
        properties: this.config.formalVerification.criticalProperties,
        results: formalResults,
        toolsUsed: this.config.formalVerification.tools,
        allPassed: allFormalPassed,
        overallStatus: overallFormalStatus,
      },
      certification: {
        targetCertification: this.config.certification.targetCertification,
        requirements: this.config.certification.requirements,
        evidence: certEvidence,
        complianceRate,
        overallStatus: certStatus,
        packageId: certPackageId,
      },
      verifiabilityLevel,
      createdAt: new Date().toISOString(),
      verifiedAt: new Date().toISOString(),
      verifiedBy: "verifiable_engine",
      contentHash,
    };
    
    this.proofs.set(proofId, proof);
    
    // Persiste no banco
    if (this.db) {
      this.persistProof(proof);
    }
    
    this.audit.log("proof_generation", "completed", 
      `Proof ${proofId} generated: level=${verifiabilityLevel}, formal=${allFormalPassed}, cert=${certStatus}`);
    
    return proof;
  }
  
  /**
   * Valida uma prova
   */
  async validateProof(proof: VerifiableImprovementProof): Promise<ProofValidationResult> {
    const issues: string[] = [];
    const warnings: string[] = [];
    
    // Verifica integridade do hash
    const contentForHash = JSON.stringify({
      commitId: proof.commitId,
      hypothesisId: proof.hypothesisId,
      experimentId: proof.experimentId,
      formalResults: proof.formalVerification.results.map(r => ({ id: r.id, status: r.status, tool: r.tool })),
      certEvidence: proof.certification.evidence.map(e => ({ id: e.id, type: e.type, hash: e.contentHash })),
      verifiabilityLevel: proof.verifiabilityLevel,
    });
    const expectedHash = createHash("sha256").update(contentForHash).digest("hex");
    
    if (proof.contentHash !== expectedHash) {
      issues.push("Hash de integridade não confere - prova pode ter sido alterada");
    }
    
    // Verifica verificação formal
    if (this.config.formalVerification.enabled) {
      if (!proof.formalVerification.allPassed) {
        const failedProps = proof.formalVerification.results
          .filter(r => r.status === "falsified" || r.status === "error")
          .map(r => r.propertyName);
        if (failedProps.length > 0) {
          issues.push(`Propriedades formais falharam: ${failedProps.join(", ")}`);
        }
      }
      
      const criticalFailed = proof.formalVerification.results
        .filter(r => {
          const prop = proof.formalVerification.properties.find(p => p.name === r.propertyName);
          return prop?.criticality === "critical" && (r.status === "falsified" || r.status === "error");
        });
      
      if (criticalFailed.length > 0) {
        issues.push(`Propriedades CRÍTICAS falharam: ${criticalFailed.map(r => r.propertyName).join(", ")}`);
      }
    }
    
    // Verifica certificação
    if (this.config.certification.enabled) {
      if (proof.certification.overallStatus === "not_ready") {
        warnings.push("Certificação não está pronta - gaps críticos existem");
      }
      
      if (proof.certification.complianceRate < 80) {
        warnings.push(`Taxa de conformidade baixa: ${proof.certification.complianceRate.toFixed(1)}%`);
      }
    }
    
    // Verifica nível mínimo
    const levelOrder: VerifiabilityLevel[] = ["none", "tested", "formally_verified", "certified"];
    const currentIndex = levelOrder.indexOf(proof.verifiabilityLevel);
    const requiredIndex = levelOrder.indexOf(this.config.minimumVerifiabilityLevel);
    
    if (currentIndex < requiredIndex) {
      issues.push(
        `Nível de verificabilidade (${proof.verifiabilityLevel}) abaixo do mínimo ` +
        `requerido (${this.config.minimumVerifiabilityLevel})`
      );
    }
    
    return {
      valid: issues.length === 0,
      issues,
      warnings,
      checkedAt: new Date().toISOString(),
    };
  }
  
  /**
   * Executa pipeline completo: roda ciclo recursivo + verifica + certifica
   */
  async runVerifiedCycle(
    improvementLoop: RecursiveImprovementLoop,
    context: any
  ): Promise<{
    gaps: Gap[];
    hypotheses: Hypothesis[];
    experiments: Experiment[];
    validations: ValidationResult[];
    commits: ImprovementCommit[];
    proofs: VerifiableImprovementProof[];
  }> {
    this.audit.log("verified_cycle", "started", "Starting verified improvement cycle");
    
    // 1. Executa ciclo recursivo usando métodos individuais da interface
    const gaps = await improvementLoop.detectGaps(context);
    const hypotheses = await improvementLoop.generateHypotheses(gaps);
    const designedExperiments = await improvementLoop.designExperiments(hypotheses);
    const executedExperiments = await improvementLoop.runExperiments(designedExperiments);
    const validations = await improvementLoop.validateResults(executedExperiments);
    const commits = await improvementLoop.promoteImprovements(validations);
    
    // 2. Para cada commit promovido, gera prova
    const proofs: VerifiableImprovementProof[] = [];
    
    for (const commit of commits) {
      if (commit.status === "committed") {
        // Encontra hipótese, experimento e validação relacionados
        const hypothesis = hypotheses.find((h: Hypothesis) => h.id === commit.hypothesisId);
        const experiment = executedExperiments.find((e: Experiment) => e.id === commit.experimentId);
        const validation = validations.find((v: ValidationResult) => v.hypothesisId === commit.hypothesisId);
        const snapshot = await improvementLoop.createSnapshot();
        
        if (hypothesis && experiment && validation) {
          const verificationContext: VerificationContext = {
            commit,
            hypothesis,
            experiment,
            validation,
            snapshot,
            worldModel: context.worldModel,
            selfModel: context.selfModel,
            alignmentEngine: context.alignmentEngine,
          };
          
          const proof = await this.generateProof(commit, verificationContext);
          const validationResult = await this.validateProof(proof);
          
          if (!validationResult.valid) {
            this.audit.log("proof_validation", "failed", 
              `Proof for ${commit.id} invalid: ${validationResult.issues.join("; ")}`);
            
            // Se nível mínimo não atingido, faz rollback
            if (this.config.minimumVerifiabilityLevel !== "none") {
              await improvementLoop.rollback(commit.id, 
                `Proof validation failed: ${validationResult.issues.join("; ")}`);
              commit.status = "rolled_back";
            }
          } else {
            proofs.push(proof);
          }
        }
      }
    }
    
    this.audit.log("verified_cycle", "completed", 
      `Cycle completed: ${commits.length} commits, ${proofs.length} verified`);
    
    return {
      gaps,
      hypotheses,
      experiments: executedExperiments,
      validations,
      commits,
      proofs,
    };
  }
  
  /**
   * Obtém prova por ID
   */
  getProof(proofId: string): VerifiableImprovementProof | undefined {
    return this.proofs.get(proofId);
  }
  
  /**
   * Lista todas as provas
   */
  getAllProofs(): VerifiableImprovementProof[] {
    return Array.from(this.proofs.values());
  }
  
  /**
   * Obtém provas por commit
   */
  getProofsByCommit(commitId: string): VerifiableImprovementProof[] {
    return Array.from(this.proofs.values()).filter(p => p.commitId === commitId);
  }
  
  /**
   * Gera relatório de verificabilidade
   */
  generateReport(): string {
    const proofs = this.getAllProofs();
    const lines: string[] = [];
    
    lines.push("# Relatório de Auto-Melhoria Verificável (Fase 5)");
    lines.push(`**Gerado em:** ${new Date().toISOString()}`);
    lines.push(`**Total de provas:** ${proofs.length}`);
    lines.push("");
    
    // Resumo por nível
    const byLevel = proofs.reduce((acc, p) => {
      const level = p.verifiabilityLevel;
      acc[level] = (acc[level] || 0) + 1;
      return acc;
    }, {} as Record<VerifiabilityLevel, number>);
    
    lines.push("## Resumo por Nível de Verificabilidade");
    for (const [level, count] of Object.entries(byLevel)) {
      const icon = level === "certified" ? "🏆" : level === "formally_verified" ? "✅" : level === "tested" ? "🧪" : "❌";
      lines.push(`- ${icon} ${level}: ${count}`);
    }
    lines.push("");
    
    // Detalhes
    lines.push("## Detalhes das Provas");
    for (const proof of proofs) {
      const formalIcon = proof.formalVerification.allPassed ? "✅" : "❌";
      const certIcon = proof.certification.overallStatus === "ready" ? "🏆" : 
                       proof.certification.overallStatus === "needs_work" ? "⚠️" : "❌";
      
      lines.push(`### ${proof.id}`);
      lines.push(`- **Commit:** ${proof.commitId}`);
      lines.push(`- **Nível:** ${proof.verifiabilityLevel}`);
      lines.push(`- **Verificação Formal:** ${formalIcon} ${proof.formalVerification.allPassed ? "Todas passaram" : "Algumas falharam"}`);
      lines.push(`- **Certificação:** ${certIcon} ${proof.certification.overallStatus} (${proof.certification.complianceRate.toFixed(1)}%)`);
      lines.push(`- **Criado em:** ${proof.createdAt}`);
      lines.push(`- **Hash:** ${proof.contentHash.slice(0, 16)}...`);
      lines.push("");
    }
    
    return lines.join("\n");
  }
  
  private persistProof(proof: VerifiableImprovementProof): void {
    if (!this.db) return;
    
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS verifiable_proofs (
        id TEXT PRIMARY KEY,
        commit_id TEXT NOT NULL,
        hypothesis_id TEXT NOT NULL,
        experiment_id TEXT NOT NULL,
        verifiability_level TEXT NOT NULL,
        formal_results TEXT NOT NULL,
        certification_data TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        verified_at TEXT NOT NULL,
        verified_by TEXT NOT NULL
      );
    `);
    
    const params: SQLInputValue[] = [
      proof.id,
      proof.commitId,
      proof.hypothesisId,
      proof.experimentId,
      proof.verifiabilityLevel,
      JSON.stringify(proof.formalVerification),
      JSON.stringify(proof.certification),
      proof.contentHash,
      proof.createdAt,
      proof.verifiedAt || "",
      proof.verifiedBy || "",
    ];
    
    this.db.prepare(`
      INSERT INTO verifiable_proofs (id, commit_id, hypothesis_id, experiment_id, verifiability_level, formal_results, certification_data, content_hash, created_at, verified_at, verified_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(...params);
  }
}

/**
 * Factory para criar engine de melhoria verificável
 */
export function createVerifiableImprovementEngine(config?: Partial<VerifiableImprovementConfig>): VerifiableImprovementEngine {
  return new VerifiableImprovementEngine(config);
}

/**
 * Importa configuração padrão
 */
import { createDefaultVerifiableConfig } from "./types.ts";