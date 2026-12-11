/** Suporte a Certificação Formal (P8.5).
 * Common Criteria, FIPS 140-3, SOC2 Type II, ISO 27001, documentação de evidências. */

import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { EvolutionExperience, EvaluationResult, HumanDecision } from "./types.ts";

/** Tipos de certificação suportados. */
export type CertificationType = 
  | "COMMON_CRITERIA_EAL2" 
  | "COMMON_CRITERIA_EAL3" 
  | "COMMON_CRITERIA_EAL4"
  | "FIPS_140_3_LEVEL_1"
  | "FIPS_140_3_LEVEL_2"
  | "FIPS_140_3_LEVEL_3"
  | "SOC2_TYPE_I"
  | "SOC2_TYPE_II"
  | "ISO_27001"
  | "ISO_27001_ANNEX_A"
  | "PCI_DSS"
  | "HIPAA"
  | "GDPR"
  | "LGPD"
  | "CUSTOM";

/** Configuração de certificação. */
export interface CertificationConfig {
  /** Tipo de certificação alvo. */
  targetCertification: CertificationType;
  /** Diretório para artefatos de evidência. */
  evidenceDir: string;
  /** Período de avaliação (dias). */
  assessmentPeriodDays: number;
  /** Requisitos mapeados. */
  requirements: CertificationRequirement[];
  /** Auditor responsável. */
  auditor?: {
    name: string;
    organization: string;
    contact: string;
    credentials: string[];
  };
  /** Gera relatório de conformidade. */
  generateReport: boolean;
}

/** Requisito de certificação. */
export interface CertificationRequirement {
  /** ID do requisito (ex: CC:FDP_ACC.1). */
  id: string;
  /** Título. */
  title: string;
  /** Descrição. */
  description: string;
  /** Categoria. */
  category: string;
  /** Nível de criticidade. */
  criticality: "mandatory" | "recommended" | "optional";
  /** Evidências necessárias. */
  evidenceTypes: EvidenceType[];
  /** Critérios de satisfação. */
  satisfactionCriteria: string[];
  /** Referência normativa. */
  normativeReference: string;
}

/** Tipos de evidência. */
export type EvidenceType = 
  | "source_code"
  | "design_document"
  | "test_results"
  | "audit_log"
  | "configuration"
  | "policy_document"
  | "procedure_document"
  | "incident_report"
  | "risk_assessment"
  | "penetration_test"
  | "code_review"
  | "static_analysis"
  | "dynamic_analysis"
  | "fuzzing_results"
  | "formal_verification"
  | "architecture_diagram"
  | "data_flow_diagram"
  | "trust_boundary_analysis"
  | "crypto_module_validation"
  | "key_management_log"
  | "access_control_matrix"
  | "training_records";

/** Evidência coletada. */
export interface CollectedEvidence {
  id: string;
  requirementId: string;
  type: EvidenceType;
  title: string;
  description: string;
  filePath?: string;
  contentHash: string;
  collectedAt: string;
  collectedBy: string;
  cycleId?: string;
  metadata: Record<string, any>;
  verified: boolean;
  verifiedAt?: string;
  verifiedBy?: string;
}

/** Pacote de certificação. */
export interface CertificationPackage {
  metadata: PackageMetadata;
  requirements: RequirementEvidence[];
  summary: CertificationSummary;
  signature: string;
}

/** Metadados do pacote. */
export interface PackageMetadata {
  packageId: string;
  certificationType: CertificationType;
  targetVersion: string;
  generatedAt: string;
  generatedBy: string;
  assessmentPeriod: {
    start: string;
    end: string;
  };
  version: string;
  contentHash: string;
}

/** Evidência por requisito. */
export interface RequirementEvidence {
  requirementId: string;
  requirementTitle: string;
  status: "satisfied" | "partially_satisfied" | "not_satisfied" | "not_applicable";
  evidence: CollectedEvidence[];
  gaps: string[];
  assessorNotes: string;
  lastAssessed: string;
}

/** Resumo de certificação. */
export interface CertificationSummary {
  totalRequirements: number;
  satisfied: number;
  partiallySatisfied: number;
  notSatisfied: number;
  notApplicable: number;
  complianceRate: number;
  criticalGaps: number;
  overallStatus: "ready" | "needs_work" | "not_ready";
}

/** Gerenciador de certificação. */
export class CertificationManager {
  private config: CertificationConfig;
  private db: DatabaseSync;
  private evidence: Map<string, CollectedEvidence> = new Map();
  private currentPackage: CertificationPackage | null = null;

  constructor(config: CertificationConfig, db: DatabaseSync) {
    this.config = config;
    this.db = db;
    this.ensureDirectories();
    this.initializeSchema();
  }

  private ensureDirectories(): void {
    fs.mkdirSync(this.config.evidenceDir, { recursive: true });
    fs.mkdirSync(path.join(this.config.evidenceDir, "packages"), { recursive: true });
    fs.mkdirSync(path.join(this.config.evidenceDir, "evidence"), { recursive: true });
  }

  private initializeSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS certification_evidence (
        id TEXT PRIMARY KEY,
        requirement_id TEXT NOT NULL,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        file_path TEXT,
        content_hash TEXT NOT NULL,
        collected_at TEXT NOT NULL,
        collected_by TEXT NOT NULL,
        cycle_id TEXT,
        metadata TEXT NOT NULL DEFAULT '{}',
        verified INTEGER NOT NULL DEFAULT 0,
        verified_at TEXT,
        verified_by TEXT
      );
    `);

    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_cert_evidence_req ON certification_evidence(requirement_id);
    `);
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_cert_evidence_type ON certification_evidence(type);
    `);
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_cert_evidence_cycle ON certification_evidence(cycle_id);
    `);

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS certification_packages (
        id TEXT PRIMARY KEY,
        certification_type TEXT NOT NULL,
        target_version TEXT NOT NULL,
        generated_at TEXT NOT NULL,
        generated_by TEXT NOT NULL,
        assessment_start TEXT NOT NULL,
        assessment_end TEXT NOT NULL,
        version TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        package_data TEXT NOT NULL,
        signature TEXT NOT NULL
      );
    `);
  }

  /** Inicia nova avaliação de certificação. */
  startAssessment(): void {
    const start = new Date();
    const end = new Date(start.getTime() + this.config.assessmentPeriodDays * 24 * 60 * 60 * 1000);

    this.currentPackage = {
      metadata: {
        packageId: `cert-${randomUUID()}`,
        certificationType: this.config.targetCertification,
        targetVersion: "1.0",
        generatedAt: new Date().toISOString(),
        generatedBy: this.config.auditor?.name || "system",
        assessmentPeriod: {
          start: start.toISOString(),
          end: end.toISOString(),
        },
        version: "1.0",
        contentHash: "",
      },
      requirements: this.config.requirements.map(req => ({
        requirementId: req.id,
        requirementTitle: req.title,
        status: "not_satisfied" as const,
        evidence: [],
        gaps: [],
        assessorNotes: "",
        lastAssessed: new Date().toISOString(),
      })),
      summary: {
        totalRequirements: this.config.requirements.length,
        satisfied: 0,
        partiallySatisfied: 0,
        notSatisfied: this.config.requirements.length,
        notApplicable: 0,
        complianceRate: 0,
        criticalGaps: 0,
        overallStatus: "not_ready",
      },
      signature: "",
    };

    console.log(`[Certification] Avaliação iniciada: ${this.config.targetCertification}`);
  }

  /** Coleta evidência automaticamente de um ciclo RSI. */
  async collectEvidenceFromCycle(
    experience: EvolutionExperience,
    requirementId: string,
    evidenceType: EvidenceType,
    collector: string
  ): Promise<CollectedEvidence | null> {
    const req = this.config.requirements.find(r => r.id === requirementId);
    if (!req || !req.evidenceTypes.includes(evidenceType)) {
      return null;
    }

    let content = "";
    let filePath: string | undefined;
    let title = "";
    let description = "";

    switch (evidenceType) {
      case "test_results":
        content = JSON.stringify({
          testPassRate: experience.metrics?.testPassRate,
          testResult: experience.implementation?.testResult,
        }, null, 2);
        title = `Resultados de Testes - Ciclo ${experience.cycleId}`;
        description = `Taxa de sucesso: ${experience.metrics?.testPassRate}%`;
        break;

      case "static_analysis":
        content = JSON.stringify(experience.implementation?.staticAnalysis, null, 2);
        title = `Análise Estática - Ciclo ${experience.cycleId}`;
        description = experience.implementation?.staticAnalysis?.ok ? "Sem erros" : `Erros: ${experience.implementation?.staticAnalysis?.errors.join(", ")}`;
        break;

      case "audit_log":
        content = JSON.stringify(experience.humanDecisions, null, 2);
        title = `Log de Auditoria - Ciclo ${experience.cycleId}`;
        description = `${experience.humanDecisions.length} decisões humanas registradas`;
        break;

      case "code_review":
        content = JSON.stringify({
          proposal: experience.proposal,
          evaluation: experience.evaluation,
        }, null, 2);
        title = `Revisão de Código - Ciclo ${experience.cycleId}`;
        description = `Proposta: ${experience.proposal?.strategy}, Avaliação: ${experience.evaluation?.status}`;
        break;

      case "risk_assessment":
        content = JSON.stringify({
          risks: experience.proposal?.risks,
          securityAssessment: experience.evaluation?.securityAssessment,
        }, null, 2);
        title = `Avaliação de Risco - Ciclo ${experience.cycleId}`;
        description = `${experience.proposal?.risks?.length || 0} riscos identificados`;
        break;

      case "configuration":
        content = JSON.stringify({
          config: experience.introspection?.summary,
        }, null, 2);
        title = `Configuração do Sistema - Ciclo ${experience.cycleId}`;
        description = `Módulos: ${experience.introspection?.summary?.totalModules}`;
        break;

      default:
        return null;
    }

    const hash = createHash("sha256").update(content).digest("hex");
    const evidenceId = `ev-${randomUUID()}`;

    // Salva arquivo
    filePath = path.join(this.config.evidenceDir, "evidence", `${evidenceId}.json`);
    fs.writeFileSync(filePath, JSON.stringify({
      evidenceId,
      requirementId,
      type: evidenceType,
      title,
      description,
      content,
      cycleId: experience.cycleId,
      collectedAt: new Date().toISOString(),
    }, null, 2));

    const evidence: CollectedEvidence = {
      id: evidenceId,
      requirementId,
      type: evidenceType,
      title,
      description,
      filePath,
      contentHash: hash,
      collectedAt: new Date().toISOString(),
      collectedBy: collector,
      cycleId: experience.cycleId,
      metadata: {
        cycleOutcome: experience.outcome,
        cyclePhase: experience.phase,
      },
      verified: false,
    };

    this.evidence.set(evidenceId, evidence);
    this.persistEvidence(evidence);

    // Atualiza pacote atual
    this.updatePackageEvidence(requirementId, evidence);

    console.log(`[Certification] Evidência coletada: ${evidenceType} para ${requirementId}`);
    return evidence;
  }

  /** Adiciona evidência manual. */
  addManualEvidence(
    requirementId: string,
    evidenceType: EvidenceType,
    title: string,
    description: string,
    content: string,
    collector: string,
    metadata: Record<string, any> = {}
  ): CollectedEvidence {
    const hash = createHash("sha256").update(content).digest("hex");
    const evidenceId = `ev-${randomUUID()}`;

    const filePath = path.join(this.config.evidenceDir, "evidence", `${evidenceId}.json`);
    fs.writeFileSync(filePath, JSON.stringify({
      evidenceId,
      requirementId,
      type: evidenceType,
      title,
      description,
      content,
      collectedAt: new Date().toISOString(),
    }, null, 2));

    const evidence: CollectedEvidence = {
      id: evidenceId,
      requirementId,
      type: evidenceType,
      title,
      description,
      filePath,
      contentHash: hash,
      collectedAt: new Date().toISOString(),
      collectedBy: collector,
      metadata,
      verified: false,
    };

    this.evidence.set(evidenceId, evidence);
    this.persistEvidence(evidence);
    this.updatePackageEvidence(requirementId, evidence);

    return evidence;
  }

  /** Verifica evidência. */
  verifyEvidence(evidenceId: string, verifier: string): boolean {
    const evidence = this.evidence.get(evidenceId);
    if (!evidence) return false;

    evidence.verified = true;
    evidence.verifiedAt = new Date().toISOString();
    evidence.verifiedBy = verifier;

    this.db.prepare(`
      UPDATE certification_evidence SET verified = 1, verified_at = ?, verified_by = ? WHERE id = ?
    `).run(evidence.verifiedAt, verifier, evidenceId);

    this.updatePackageEvidence(evidence.requirementId, evidence);
    return true;
  }

  /** Atualiza evidência no pacote. */
  private updatePackageEvidence(requirementId: string, evidence: CollectedEvidence): void {
    if (!this.currentPackage) return;

    const reqEvidence = this.currentPackage.requirements.find(r => r.requirementId === requirementId);
    if (!reqEvidence) return;

    // Adiciona ou atualiza evidência
    const existingIdx = reqEvidence.evidence.findIndex(e => e.id === evidence.id);
    if (existingIdx >= 0) {
      reqEvidence.evidence[existingIdx] = evidence;
    } else {
      reqEvidence.evidence.push(evidence);
    }

    // Reavalia status
    this.reassessRequirement(reqEvidence);
    this.updateSummary();
  }

  /** Reavalia requisito baseado nas evidências. */
  private reassessRequirement(reqEvidence: RequirementEvidence): void {
    const req = this.config.requirements.find(r => r.id === reqEvidence.requirementId);
    if (!req) return;

    const verifiedEvidence = reqEvidence.evidence.filter(e => e.verified);
    const requiredTypes = new Set(req.evidenceTypes);
    const coveredTypes = new Set(verifiedEvidence.map(e => e.type));

    let allCovered = true;
    for (const t of requiredTypes) {
      if (!coveredTypes.has(t)) {
        allCovered = false;
        break;
      }
    }

    if (allCovered && verifiedEvidence.length > 0) {
      reqEvidence.status = "satisfied";
    } else if (verifiedEvidence.length > 0) {
      reqEvidence.status = "partially_satisfied";
      reqEvidence.gaps = [...requiredTypes].filter(t => !coveredTypes.has(t));
    } else {
      reqEvidence.status = "not_satisfied";
      reqEvidence.gaps = [...requiredTypes];
    }

    reqEvidence.lastAssessed = new Date().toISOString();
  }

  /** Atualiza resumo. */
  private updateSummary(): void {
    if (!this.currentPackage) return;

    const s = this.currentPackage.summary;
    s.totalRequirements = this.currentPackage.requirements.length;
    s.satisfied = this.currentPackage.requirements.filter(r => r.status === "satisfied").length;
    s.partiallySatisfied = this.currentPackage.requirements.filter(r => r.status === "partially_satisfied").length;
    s.notSatisfied = this.currentPackage.requirements.filter(r => r.status === "not_satisfied").length;
    s.notApplicable = this.currentPackage.requirements.filter(r => r.status === "not_applicable").length;
    
    const applicable = s.totalRequirements - s.notApplicable;
    s.complianceRate = applicable > 0 ? ((s.satisfied + s.partiallySatisfied * 0.5) / applicable) * 100 : 0;
    
    s.criticalGaps = this.currentPackage.requirements
      .filter(r => r.status === "not_satisfied")
      .reduce((sum, r) => sum + r.gaps.length, 0);

    s.overallStatus = s.notSatisfied === 0 && s.criticalGaps === 0 ? "ready" 
      : s.satisfied > applicable * 0.8 ? "needs_work" 
      : "not_ready";
  }

  /** Finaliza e gera pacote de certificação. */
  async finalizePackage(): Promise<CertificationPackage> {
    if (!this.currentPackage) {
      throw new Error("Nenhuma avaliação em andamento");
    }

    // Calcula hash do conteúdo
    const contentForHash = JSON.stringify({
      metadata: { ...this.currentPackage.metadata, contentHash: "" },
      requirements: this.currentPackage.requirements,
      summary: this.currentPackage.summary,
    });
    this.currentPackage.metadata.contentHash = createHash("sha256").update(contentForHash).digest("hex");

    // Assina (se tiver chave privada)
    // this.currentPackage.signature = this.signPackage(this.currentPackage);

    // Salva pacote
    const packagePath = path.join(this.config.evidenceDir, "packages", `${this.currentPackage.metadata.packageId}.json`);
    fs.writeFileSync(packagePath, JSON.stringify(this.currentPackage, null, 2));

    // Persiste no banco
    this.db.prepare(`
      INSERT INTO certification_packages (id, certification_type, target_version, generated_at, generated_by, assessment_start, assessment_end, version, content_hash, package_data, signature)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      this.currentPackage.metadata.packageId,
      this.currentPackage.metadata.certificationType,
      this.currentPackage.metadata.targetVersion,
      this.currentPackage.metadata.generatedAt,
      this.currentPackage.metadata.generatedBy,
      this.currentPackage.metadata.assessmentPeriod.start,
      this.currentPackage.metadata.assessmentPeriod.end,
      this.currentPackage.metadata.version,
      this.currentPackage.metadata.contentHash,
      JSON.stringify(this.currentPackage),
      this.currentPackage.signature
    );

    console.log(`[Certification] Pacote gerado: ${this.currentPackage.metadata.packageId} - Status: ${this.currentPackage.summary.overallStatus}`);
    
    const pkg = this.currentPackage;
    this.currentPackage = null;
    return pkg;
  }

  /** Gera relatório de conformidade. */
  generateReport(): string {
    if (!this.currentPackage) {
      return "Nenhuma avaliação em andamento";
    }

    const p = this.currentPackage;
    const lines: string[] = [];
    
    lines.push(`# Relatório de Conformidade - ${p.metadata.certificationType}`);
    lines.push(`**Pacote:** ${p.metadata.packageId}`);
    lines.push(`**Gerado em:** ${p.metadata.generatedAt}`);
    lines.push(`**Período:** ${p.metadata.assessmentPeriod.start} a ${p.metadata.assessmentPeriod.end}`);
    lines.push(`**Auditor:** ${p.metadata.generatedBy}`);
    lines.push("");

    lines.push(`## Resumo Executivo`);
    lines.push(`- **Status Geral:** ${p.summary.overallStatus.toUpperCase()}`);
    lines.push(`- **Taxa de Conformidade:** ${p.summary.complianceRate.toFixed(1)}%`);
    lines.push(`- **Requisitos Totais:** ${p.summary.totalRequirements}`);
    lines.push(`- **Satisfeitos:** ${p.summary.satisfied}`);
    lines.push(`- **Parcialmente Satisfeitos:** ${p.summary.partiallySatisfied}`);
    lines.push(`- **Não Satisfeitos:** ${p.summary.notSatisfied}`);
    lines.push(`- **Não Aplicáveis:** ${p.summary.notApplicable}`);
    lines.push(`- **Gaps Críticos:** ${p.summary.criticalGaps}`);
    lines.push("");

    lines.push(`## Detalhamento por Requisito`);
    for (const req of p.requirements) {
      const statusIcon = req.status === "satisfied" ? "✅" : req.status === "partially_satisfied" ? "⚠️" : req.status === "not_applicable" ? "➖" : "❌";
      lines.push(`### ${statusIcon} ${req.requirementId} - ${req.requirementTitle}`);
      lines.push(`**Status:** ${req.status}`);
      lines.push(`**Evidências:** ${req.evidence.length} (${req.evidence.filter(e => e.verified).length} verificadas)`);
      
      if (req.gaps.length > 0) {
        lines.push(`**Gaps:** ${req.gaps.join(", ")}`);
      }
      
      if (req.assessorNotes) {
        lines.push(`**Notas:** ${req.assessorNotes}`);
      }
      lines.push("");
    }

    return lines.join("\n");
  }

  /** Persiste evidência no banco. */
  private persistEvidence(evidence: CollectedEvidence): void {
    this.db.prepare(`
      INSERT OR REPLACE INTO certification_evidence (id, requirement_id, type, title, description, file_path, content_hash, collected_at, collected_by, cycle_id, metadata, verified, verified_at, verified_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      evidence.id,
      evidence.requirementId,
      evidence.type,
      evidence.title,
      evidence.description,
      evidence.filePath || null,
      evidence.contentHash,
      evidence.collectedAt,
      evidence.collectedBy,
      evidence.cycleId || null,
      JSON.stringify(evidence.metadata),
      evidence.verified ? 1 : 0,
      evidence.verifiedAt || null,
      evidence.verifiedBy || null
    );
  }

  /** Obtém pacotes salvos. */
  listPackages(): PackageMetadata[] {
    const rows = this.db.prepare("SELECT * FROM certification_packages ORDER BY generated_at DESC").all() as any[];
    return rows.map(r => JSON.parse(r.package_data).metadata);
  }

  /** Carrega pacote existente. */
  loadPackage(packageId: string): CertificationPackage | null {
    const row = this.db.prepare("SELECT package_data FROM certification_packages WHERE id = ?").get(packageId) as any;
    if (!row) return null;
    return JSON.parse(row.package_data);
  }
}

/** Cria gerenciador de certificação. */
export function createCertificationManager(config: CertificationConfig, db: DatabaseSync): CertificationManager {
  return new CertificationManager(config, db);
}

/** Requisitos pré-definidos para Common Criteria EAL2. */
export const CC_EAL2_REQUIREMENTS: CertificationRequirement[] = [
  // ADV: Development
  { id: "ADV_ARC.1", title: "Security Architecture Description", description: "Descrição da arquitetura de segurança", category: "Development", criticality: "mandatory", evidenceTypes: ["architecture_diagram", "design_document"], satisfactionCriteria: ["Arquitetura documentada", "Fronteiras de confiança identificadas"], normativeReference: "CC Part 3" },
  { id: "ADV_FSP.2", title: "Functional Specification", description: "Especificação funcional completa", category: "Development", criticality: "mandatory", evidenceTypes: ["design_document", "source_code"], satisfactionCriteria: ["Todas as interfaces especificadas", "Comportamento definido"], normativeReference: "CC Part 3" },
  { id: "ADV_TDS.1", title: "Basic Design", description: "Design básico dos subsistemas", category: "Development", criticality: "mandatory", evidenceTypes: ["design_document", "architecture_diagram"], satisfactionCriteria: ["Subsistemas identificados", "Interfaces internas definidas"], normativeReference: "CC Part 3" },

  // AGD: Guidance
  { id: "AGD_OPE.1", title: "Operational User Guidance", description: "Guia operacional do usuário", category: "Guidance", criticality: "mandatory", evidenceTypes: ["procedure_document"], satisfactionCriteria: ["Procedimentos de operação documentados"], normativeReference: "CC Part 3" },
  { id: "AGD_PRE.1", title: "Preparative Procedures", description: "Procedimentos de preparação", category: "Guidance", criticality: "mandatory", evidenceTypes: ["procedure_document", "configuration"], satisfactionCriteria: ["Instalação/configuração documentada"], normativeReference: "CC Part 3" },

  // ALC: Life-cycle
  { id: "ALC_CMC.2", title: "CM Capabilities", description: "Capacidades de gestão de configuração", category: "Life-cycle", criticality: "mandatory", evidenceTypes: ["configuration", "audit_log"], satisfactionCriteria: ["Controle de versão", "Rastreabilidade"], normativeReference: "CC Part 3" },
  { id: "ALC_CMS.2", title: "CM Scope", description: "Escopo da gestão de configuração", category: "Life-cycle", criticality: "mandatory", evidenceTypes: ["configuration"], satisfactionCriteria: ["Itens de configuração identificados"], normativeReference: "CC Part 3" },
  { id: "ALC_DEL.1", title: "Delivery Procedures", description: "Procedimentos de entrega", category: "Life-cycle", criticality: "mandatory", evidenceTypes: ["procedure_document"], satisfactionCriteria: ["Entrega segura documentada"], normativeReference: "CC Part 3" },

  // ASE: Security Target Evaluation
  { id: "ASE_CCL.1", title: "Conformance Claims", description: "Reivindicações de conformidade", category: "Security Target", criticality: "mandatory", evidenceTypes: ["design_document"], satisfactionCriteria: ["Perfil de proteção referenciado"], normativeReference: "CC Part 3" },
  { id: "ASE_ECD.1", title: "Extended Components Definition", description: "Definição de componentes estendidos", category: "Security Target", criticality: "optional", evidenceTypes: ["design_document"], satisfactionCriteria: ["Componentes customizados definidos"], normativeReference: "CC Part 3" },
  { id: "ASE_INT.1", title: "ST Introduction", description: "Introdução do Security Target", category: "Security Target", criticality: "mandatory", evidenceTypes: ["design_document"], satisfactionCriteria: ["Referência, TOE, escopo definidos"], normativeReference: "CC Part 3" },
  { id: "ASE_OBJ.2", title: "Security Objectives", description: "Objetivos de segurança", category: "Security Target", criticality: "mandatory", evidenceTypes: ["design_document", "risk_assessment"], satisfactionCriteria: ["Objetivos para TOE e ambiente"], normativeReference: "CC Part 3" },
  { id: "ASE_REQ.2", title: "Security Requirements", description: "Requisitos de segurança", category: "Security Target", criticality: "mandatory", evidenceTypes: ["design_document", "source_code"], satisfactionCriteria: ["SFRs e SARs definidos"], normativeReference: "CC Part 3" },
  { id: "ASE_TSS.1", title: "TOE Summary Specification", description: "Especificação resumida do TOE", category: "Security Target", criticality: "mandatory", evidenceTypes: ["design_document", "source_code"], satisfactionCriteria: ["Funções de segurança descritas"], normativeReference: "CC Part 3" },

  // ATE: Tests
  { id: "ATE_COV.1", title: "Coverage of Testing", description: "Cobertura de testes", category: "Tests", criticality: "mandatory", evidenceTypes: ["test_results", "code_review"], satisfactionCriteria: ["Testes cobrem SFRs"], normativeReference: "CC Part 3" },
  { id: "ATE_FUN.1", title: "Functional Testing", description: "Testes funcionais", category: "Tests", criticality: "mandatory", evidenceTypes: ["test_results"], satisfactionCriteria: ["Testes de funções de segurança"], normativeReference: "CC Part 3" },
  { id: "ATE_IND.2", title: "Independent Testing", description: "Testes independentes", category: "Tests", criticality: "mandatory", evidenceTypes: ["test_results", "penetration_test"], satisfactionCriteria: ["Testes por terceira parte"], normativeReference: "CC Part 3" },

  // AVA: Vulnerability Assessment
  { id: "AVA_VAN.2", title: "Vulnerability Analysis", description: "Análise de vulnerabilidades", category: "Vulnerability", criticality: "mandatory", evidenceTypes: ["penetration_test", "fuzzing_results", "static_analysis", "dynamic_analysis"], satisfactionCriteria: ["Análise de vulnerabilidades realizada", "Nenhuma vulnerabilidade explorável"], normativeReference: "CC Part 3" },
];

/** Requisitos pré-definidos para SOC2 Type II. */
export const SOC2_TYPE2_REQUIREMENTS: CertificationRequirement[] = [
  // CC1: Control Environment
  { id: "CC1.1", title: "Commitment to Integrity and Ethical Values", description: "Compromisso com integridade e valores éticos", category: "Control Environment", criticality: "mandatory", evidenceTypes: ["policy_document", "procedure_document"], satisfactionCriteria: ["Código de conduta", "Política de ética"], normativeReference: "SOC2 CC1.1" },
  { id: "CC1.2", title: "Board Independence and Oversight", description: "Independência e supervisão do conselho", category: "Control Environment", criticality: "mandatory", evidenceTypes: ["policy_document", "audit_log"], satisfactionCriteria: ["Estrutura de governança"], normativeReference: "SOC2 CC1.2" },
  { id: "CC1.3", title: "Management Philosophy and Operating Style", description: "Filosofia de gestão e estilo operacional", category: "Control Environment", criticality: "mandatory", evidenceTypes: ["policy_document"], satisfactionCriteria: ["Políticas de gestão"], normativeReference: "SOC2 CC1.3" },
  { id: "CC1.4", title: "Organizational Structure", description: "Estrutura organizacional", category: "Control Environment", criticality: "mandatory", evidenceTypes: ["design_document"], satisfactionCriteria: ["Organograma, papéis e responsabilidades"], normativeReference: "SOC2 CC1.4" },
  { id: "CC1.5", title: "Human Resources Policies", description: "Políticas de recursos humanos", category: "Control Environment", criticality: "mandatory", evidenceTypes: ["policy_document", "procedure_document"], satisfactionCriteria: ["Contratação, treinamento, desligamento"], normativeReference: "SOC2 CC1.5" },

  // CC2: Communication and Information
  { id: "CC2.1", title: "Information Quality", description: "Qualidade da informação", category: "Communication", criticality: "mandatory", evidenceTypes: ["procedure_document", "audit_log"], satisfactionCriteria: ["Informação relevante e oportuna"], normativeReference: "SOC2 CC2.1" },
  { id: "CC2.2", title: "Internal Communication", description: "Comunicação interna", category: "Communication", criticality: "mandatory", evidenceTypes: ["procedure_document"], satisfactionCriteria: ["Canais de comunicação definidos"], normativeReference: "SOC2 CC2.2" },
  { id: "CC2.3", title: "External Communication", description: "Comunicação externa", category: "Communication", criticality: "mandatory", evidenceTypes: ["procedure_document"], satisfactionCriteria: ["Comunicação com partes externas"], normativeReference: "SOC2 CC2.3" },

  // CC3: Risk Assessment
  { id: "CC3.1", title: "Risk Identification", description: "Identificação de riscos", category: "Risk Assessment", criticality: "mandatory", evidenceTypes: ["risk_assessment"], satisfactionCriteria: ["Riscos identificados e documentados"], normativeReference: "SOC2 CC3.1" },
  { id: "CC3.2", title: "Risk Analysis", description: "Análise de riscos", category: "Risk Assessment", criticality: "mandatory", evidenceTypes: ["risk_assessment"], satisfactionCriteria: ["Probabilidade e impacto avaliados"], normativeReference: "SOC2 CC3.2" },
  { id: "CC3.3", title: "Risk Response", description: "Resposta a riscos", category: "Risk Assessment", criticality: "mandatory", evidenceTypes: ["risk_assessment", "policy_document"], satisfactionCriteria: ["Estratégias de mitigação"], normativeReference: "SOC2 CC3.3" },
  { id: "CC3.4", title: "Fraud Risk Assessment", description: "Avaliação de risco de fraude", category: "Risk Assessment", criticality: "mandatory", evidenceTypes: ["risk_assessment"], satisfactionCriteria: ["Risco de fraude avaliado"], normativeReference: "SOC2 CC3.4" },

  // CC4: Monitoring
  { id: "CC4.1", title: "Ongoing Monitoring", description: "Monitoramento contínuo", category: "Monitoring", criticality: "mandatory", evidenceTypes: ["audit_log", "test_results"], satisfactionCriteria: ["Monitoramento de controles implementado"], normativeReference: "SOC2 CC4.1" },
  { id: "CC4.2", title: "Separate Evaluations", description: "Avaliações separadas", category: "Monitoring", criticality: "mandatory", evidenceTypes: ["audit_log", "penetration_test"], satisfactionCriteria: ["Auditorias internas/externas"], normativeReference: "SOC2 CC4.2" },

  // CC5: Control Activities
  { id: "CC5.1", title: "Control Selection and Development", description: "Seleção e desenvolvimento de controles", category: "Control Activities", criticality: "mandatory", evidenceTypes: ["policy_document", "design_document"], satisfactionCriteria: ["Controles alinhados a riscos"], normativeReference: "SOC2 CC5.1" },
  { id: "CC5.2", title: "Technology Controls", description: "Controles de tecnologia", category: "Control Activities", criticality: "mandatory", evidenceTypes: ["design_document", "configuration", "audit_log"], satisfactionCriteria: ["Controles de acesso, criptografia, integridade"], normativeReference: "SOC2 CC5.2" },
  { id: "CC5.3", title: "Policies and Procedures", description: "Políticas e procedimentos", category: "Control Activities", criticality: "mandatory", evidenceTypes: ["policy_document", "procedure_document"], satisfactionCriteria: ["Documentados e comunicados"], normativeReference: "SOC2 CC5.3" },

  // CC6: Logical and Physical Access
  { id: "CC6.1", title: "Logical Access Security", description: "Segurança de acesso lógico", category: "Access Control", criticality: "mandatory", evidenceTypes: ["access_control_matrix", "audit_log", "configuration"], satisfactionCriteria: ["Autenticação, autorização, MFA"], normativeReference: "SOC2 CC6.1" },
  { id: "CC6.2", title: "Credential Management", description: "Gerenciamento de credenciais", category: "Access Control", criticality: "mandatory", evidenceTypes: ["key_management_log", "audit_log"], satisfactionCriteria: ["Ciclo de vida de credenciais"], normativeReference: "SOC2 CC6.2" },
  { id: "CC6.3", title: "Network Segmentation", description: "Segmentação de rede", category: "Access Control", criticality: "mandatory", evidenceTypes: ["architecture_diagram", "configuration"], satisfactionCriteria: ["Zonas de segurança definidas"], normativeReference: "SOC2 CC6.3" },
  { id: "CC6.4", title: "Physical Access", description: "Acesso físico", category: "Access Control", criticality: "mandatory", evidenceTypes: ["procedure_document"], satisfactionCriteria: ["Controles físicos documentados"], normativeReference: "SOC2 CC6.4" },
  { id: "CC6.5", title: "Transmission Security", description: "Segurança de transmissão", category: "Access Control", criticality: "mandatory", evidenceTypes: ["configuration", "audit_log"], satisfactionCriteria: ["TLS, criptografia em trânsito"], normativeReference: "SOC2 CC6.5" },
  { id: "CC6.6", title: "Encryption", description: "Criptografia", category: "Access Control", criticality: "mandatory", evidenceTypes: ["crypto_module_validation", "configuration"], satisfactionCriteria: ["Dados em repouso criptografados"], normativeReference: "SOC2 CC6.6" },
  { id: "CC6.7", title: "Data Classification", description: "Classificação de dados", category: "Access Control", criticality: "mandatory", evidenceTypes: ["policy_document", "data_flow_diagram"], satisfactionCriteria: ["Dados classificados e protegidos"], normativeReference: "SOC2 CC6.7" },
  { id: "CC6.8", title: "Data Retention and Disposal", description: "Retenção e descarte de dados", category: "Access Control", criticality: "mandatory", evidenceTypes: ["policy_document", "procedure_document", "audit_log"], satisfactionCriteria: ["Políticas de retenção implementadas"], normativeReference: "SOC2 CC6.8" },

  // CC7: System Operations
  { id: "CC7.1", title: "System Monitoring", description: "Monitoramento do sistema", category: "System Operations", criticality: "mandatory", evidenceTypes: ["audit_log", "test_results"], satisfactionCriteria: ["Monitoramento de anomalias"], normativeReference: "SOC2 CC7.1" },
  { id: "CC7.2", title: "Incident Response", description: "Resposta a incidentes", category: "System Operations", criticality: "mandatory", evidenceTypes: ["incident_report", "procedure_document"], satisfactionCriteria: ["Plano de resposta a incidentes"], normativeReference: "SOC2 CC7.2" },
  { id: "CC7.3", title: "Vulnerability Management", description: "Gerenciamento de vulnerabilidades", category: "System Operations", criticality: "mandatory", evidenceTypes: ["penetration_test", "static_analysis", "dynamic_analysis", "fuzzing_results"], satisfactionCriteria: ["Scans regulares, patch management"], normativeReference: "SOC2 CC7.3" },
  { id: "CC7.4", title: "Data Backup and Recovery", description: "Backup e recuperação de dados", category: "System Operations", criticality: "mandatory", evidenceTypes: ["procedure_document", "test_results"], satisfactionCriteria: ["Backups testados, RPO/RTO definidos"], normativeReference: "SOC2 CC7.4" },
  { id: "CC7.5", title: "Change Management", description: "Gerenciamento de mudanças", category: "System Operations", criticality: "mandatory", evidenceTypes: ["audit_log", "procedure_document"], satisfactionCriteria: ["Processo de change control"], normativeReference: "SOC2 CC7.5" },

  // CC8: Change Management
  { id: "CC8.1", title: "Change Authorization", description: "Autorização de mudanças", category: "Change Management", criticality: "mandatory", evidenceTypes: ["audit_log", "procedure_document"], satisfactionCriteria: ["Mudanças autorizadas e documentadas"], normativeReference: "SOC2 CC8.1" },
  { id: "CC8.2", title: "Change Testing", description: "Teste de mudanças", category: "Change Management", criticality: "mandatory", evidenceTypes: ["test_results", "code_review"], satisfactionCriteria: ["Mudanças testadas antes de produção"], normativeReference: "SOC2 CC8.2" },
];

/** Configuração padrão para Common Criteria EAL2. */
export function createCCEAL2Config(evidenceDir: string, auditor?: any): CertificationConfig {
  return {
    targetCertification: "COMMON_CRITERIA_EAL2",
    evidenceDir,
    assessmentPeriodDays: 90,
    requirements: CC_EAL2_REQUIREMENTS,
    auditor,
    generateReport: true,
  };
}

/** Configuração padrão para SOC2 Type II. */
export function createSOC2Type2Config(evidenceDir: string, auditor?: any): CertificationConfig {
  return {
    targetCertification: "SOC2_TYPE_II",
    evidenceDir,
    assessmentPeriodDays: 365, // Tipo II requer período
    requirements: SOC2_TYPE2_REQUIREMENTS,
    auditor,
    generateReport: true,
  };
}

/** Configuração padrão para ISO 27001. */
export function createISO27001Config(evidenceDir: string, auditor?: any): CertificationConfig {
  // ISO 27001 Annex A controls - versão simplificada
  return {
    targetCertification: "ISO_27001",
    evidenceDir,
    assessmentPeriodDays: 180,
    requirements: [
      // A.5 Políticas de segurança
      { id: "A.5.1.1", title: "Políticas de segurança da informação", description: "Estabelecer, aprovar e comunicar políticas de segurança da informação", category: "Security Policies", criticality: "mandatory", evidenceTypes: ["policy_document"], satisfactionCriteria: ["Políticas definidas, aprovadas, comunicadas"], normativeReference: "ISO 27001 A.5.1.1" },
      { id: "A.5.1.2", title: "Revisão de políticas", description: "Revisar políticas de segurança em intervalos planejados", category: "Security Policies", criticality: "mandatory", evidenceTypes: ["policy_document", "audit_log"], satisfactionCriteria: ["Revisão periódica documentada"], normativeReference: "ISO 27001 A.5.1.2" },
      // A.6 Organização
      { id: "A.6.1.1", title: "Funções e responsabilidades", description: "Definir e atribuir funções e responsabilidades de segurança", category: "Organization", criticality: "mandatory", evidenceTypes: ["design_document", "policy_document"], satisfactionCriteria: ["Papéis definidos (DPO, CISO, etc.)"], normativeReference: "ISO 27001 A.6.1.1" },
      { id: "A.6.1.2", title: "Segregação de funções", description: "Separar funções conflitantes para reduzir riscos", category: "Organization", criticality: "mandatory", evidenceTypes: ["access_control_matrix", "policy_document"], satisfactionCriteria: ["Conflitos de interesse evitados"], normativeReference: "ISO 27001 A.6.1.2" },
      // A.8 Gestão de ativos
      { id: "A.8.1.1", title: "Inventário de ativos", description: "Manter inventário atualizado de ativos de informação", category: "Asset Management", criticality: "mandatory", evidenceTypes: ["design_document"], satisfactionCriteria: ["Inventário mantido"], normativeReference: "ISO 27001 A.8.1.1" },
      { id: "A.8.2.1", title: "Classificação da informação", description: "Classificar informação baseada em valor e sensibilidade", category: "Asset Management", criticality: "mandatory", evidenceTypes: ["policy_document", "data_flow_diagram"], satisfactionCriteria: ["Esquema de classificação"], normativeReference: "ISO 27001 A.8.2.1" },
      // A.9 Controle de acesso
      { id: "A.9.1.1", title: "Política de controle de acesso", description: "Estabelecer política de controle de acesso", category: "Access Control", criticality: "mandatory", evidenceTypes: ["policy_document", "access_control_matrix"], satisfactionCriteria: ["Política definida"], normativeReference: "ISO 27001 A.9.1.1" },
      { id: "A.9.2.1", title: "Registro de usuários", description: "Gerenciar registro e desligamento de usuários", category: "Access Control", criticality: "mandatory", evidenceTypes: ["audit_log", "procedure_document"], satisfactionCriteria: ["Provisionamento/desprovisionamento"], normativeReference: "ISO 27001 A.9.2.1" },
      { id: "A.9.4.1", title: "Uso de autenticação secreta", description: "Controlar uso de autenticação por senhas e chaves", category: "Access Control", criticality: "mandatory", evidenceTypes: ["configuration", "key_management_log"], satisfactionCriteria: ["MFA, senhas fortes"], normativeReference: "ISO 27001 A.9.4.1" },
      // A.12 Operações
      { id: "A.12.1.1", title: "Procedimentos operacionais documentados", description: "Documentar procedimentos operacionais de segurança", category: "Operations", criticality: "mandatory", evidenceTypes: ["procedure_document"], satisfactionCriteria: ["Procedimentos documentados"], normativeReference: "ISO 27001 A.12.1.1" },
      { id: "A.12.4.1", title: "Registro de eventos", description: "Registrar eventos de segurança e falhas", category: "Operations", criticality: "mandatory", evidenceTypes: ["audit_log"], satisfactionCriteria: ["Logs de auditoria completos"], normativeReference: "ISO 27001 A.12.4.1" },
      { id: "A.12.6.1", title: "Gerenciamento de vulnerabilidades", description: "Identificar e tratar vulnerabilidades técnicas", category: "Operations", criticality: "mandatory", evidenceTypes: ["penetration_test", "static_analysis", "fuzzing_results"], satisfactionCriteria: ["Scans regulares"], normativeReference: "ISO 27001 A.12.6.1" },
      // A.13 Comunicações
      { id: "A.13.1.1", title: "Controles de rede", description: "Gerenciar controles de segurança de rede", category: "Communications", criticality: "mandatory", evidenceTypes: ["architecture_diagram", "configuration"], satisfactionCriteria: ["Segmentação, firewall"], normativeReference: "ISO 27001 A.13.1.1" },
      { id: "A.13.2.1", title: "Proteção de dados em trânsito", description: "Proteger informações em redes de comunicação", category: "Communications", criticality: "mandatory", evidenceTypes: ["crypto_module_validation", "configuration"], satisfactionCriteria: ["TLS, criptografia"], normativeReference: "ISO 27001 A.13.2.1" },
      // A.14 Aquisição/Desenvolvimento
      { id: "A.14.2.1", title: "Requisitos de segurança no desenvolvimento", description: "Incluir requisitos de segurança no ciclo de desenvolvimento", category: "Development", criticality: "mandatory", evidenceTypes: ["design_document", "source_code"], satisfactionCriteria: ["Requisitos incluídos no SDLC"], normativeReference: "ISO 27001 A.14.2.1" },
      { id: "A.14.2.5", title: "Testes de segurança no desenvolvimento", description: "Realizar testes de segurança durante o desenvolvimento", category: "Development", criticality: "mandatory", evidenceTypes: ["test_results", "static_analysis", "dynamic_analysis", "code_review"], satisfactionCriteria: ["Testes de segurança executados"], normativeReference: "ISO 27001 A.14.2.5" },
      // A.16 Incidentes
      { id: "A.16.1.1", title: "Gerenciamento de incidentes", description: "Estabelecer processo de gerenciamento de incidentes", category: "Incidents", criticality: "mandatory", evidenceTypes: ["incident_report", "procedure_document"], satisfactionCriteria: ["Processo definido"], normativeReference: "ISO 27001 A.16.1.1" },
      // A.18 Compliance
      { id: "A.18.1.1", title: "Identificação de legislação aplicável", description: "Identificar requisitos legais e regulatórios aplicáveis", category: "Compliance", criticality: "mandatory", evidenceTypes: ["policy_document", "risk_assessment"], satisfactionCriteria: ["Leis/regulamentos identificados"], normativeReference: "ISO 27001 A.18.1.1" },
      { id: "A.18.2.1", title: "Revisão independente", description: "Realizar revisões independentes de conformidade", category: "Compliance", criticality: "mandatory", evidenceTypes: ["audit_log", "penetration_test"], satisfactionCriteria: ["Auditorias independentes realizadas"], normativeReference: "ISO 27001 A.18.2.1" },
    ],
    auditor,
    generateReport: true,
  };
}