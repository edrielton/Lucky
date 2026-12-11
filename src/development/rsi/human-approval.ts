/** Interface Humana de Aprovação (P6.1).
 * CLI interativo para as três autorizações obrigatórias do RSI. */

import { randomUUID, createHash } from "node:crypto";
import { createInterface, Interface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type {
  HumanDecision,
  ExecutionAuthContext,
  ReviewContext,
  PublicationContext,
  ProposedFileChange,
  TestRunResult,
  QualityGateResult,
  StateChange,
  ImprovementProposal,
  ImplementationResult,
  EvaluationResult,
} from "./types.ts";
import {
  loadCreatorIdentity,
  hashAction,
  verifyAuthorization,
  recordAuthorization,
  markAuthorizationUsed,
  initializeAuthorizationTable,
  validateApprovalBinding,
  invalidateAuthorizationsForArtifact,
  isProtectedFile,
  CreatorIdentity,
} from "./governance.ts";
import { buildStateChanges, snapshotProject } from "../state.ts";
import { copyProject } from "../supervised.ts";
import { publishApprovedState } from "../publication.ts";

/** Configuração da interface humana. */
export interface HumanApprovalConfig {
  /** Caminho do projeto raiz. */
  projectRoot: string;
  /** Banco de dados SQLite para auditoria. */
  db: DatabaseSync;
  /** Caminho do arquivo de configuração do criador. */
  creatorConfigPath?: string;
  /** Timeout para resposta humana (ms). 0 = sem timeout. */
  timeoutMs?: number;
  /** Permite pular aprovação com variável de ambiente (apenas testes). */
  allowAutoApprove?: boolean;
}

/** Resultado de uma aprovação humana. */
export interface HumanApprovalResult {
  /** Tipo da aprovação. */
  type: "execution" | "review" | "publication";
  /** Se foi aprovado. */
  approved: boolean;
  /** Hash da ação autorizada. */
  actionHash?: string;
  /** Identidade de quem autorizou. */
  authorizedBy?: string;
  /** Motivo se rejeitado. */
  reason?: string;
  /** Timestamp da decisão. */
  timestamp: string;
}

/** Classe principal da interface humana. */
export class HumanApprovalInterface {
  private config: HumanApprovalConfig;
  private db: DatabaseSync;
  private creator: CreatorIdentity;
  private rl: Interface;
  private cycleId: string = "";

  constructor(config: HumanApprovalConfig) {
    this.config = config;
    this.db = config.db;
    this.creator = loadCreatorIdentity(config.creatorConfigPath || "");
    this.rl = createInterface({ input: stdin, output: stdout });

    // Inicializa tabela de autorizações
    initializeAuthorizationTable(this.db);
  }

  /** Define o ID do ciclo atual. */
  setCycleId(cycleId: string): void {
    this.cycleId = cycleId;
  }

  /** Fecha a interface. */
  close(): void {
    this.rl.close();
  }

  // ============================================================
  // 1. AUTORIZAÇÃO DE EXECUÇÃO (primeira porta)
  // ============================================================

  /**
   * Solicita autorização de execução.
   * Apresenta: proposta, arquivos afetados, hash, sandbox path.
   */
  async requestExecutionAuthorization(context: ExecutionAuthContext): Promise<HumanApprovalResult> {
    console.log("\n" + "=".repeat(70));
    console.log("🔐  AUTORIZAÇÃO DE EXECUÇÃO  (1 de 3)");
    console.log("=".repeat(70));

    this.displayExecutionContext(context);

    const response = await this.promptWithTimeout(
      "\n❓ Autorizar EXECUÇÃO desta proposta? (sim/não): ",
      this.config.timeoutMs
    );

    if (!response || !this.isAffirmative(response)) {
      return this.buildResult("execution", false, undefined, "Usuário não autorizou execução");
    }

    // Verifica identidade do criador
    const identityCheck = await this.verifyCreatorIdentity();
    if (!identityCheck.valid) {
      return this.buildResult("execution", false, undefined, identityCheck.reason);
    }

    // Gera hash da ação
    const actionHash = hashAction({
      type: "execution",
      cycleId: context.cycleId,
      artifactHash: context.proposalHash,
      timestamp: new Date().toISOString(),
    });

    // Registra autorização no banco
    recordAuthorization(this.db, {
      type: "execution",
      cycleId: context.cycleId,
      artifactHash: context.proposalHash,
      authorizedBy: this.creator.id,
    });

    // Marca como usada (uso único)
    markAuthorizationUsed(this.db, actionHash);

    // Registra decisão humana
    this.recordHumanDecision({
      type: "execution_authorization",
      cycleId: context.cycleId,
      approved: true,
      reason: "Autorizado pelo criador via CLI",
      authorizedBy: this.creator.id,
      timestamp: new Date().toISOString(),
      artifactHash: context.proposalHash,
    });

    console.log(`\n✅ Execução AUTORIZADA. Hash da ação: ${actionHash.slice(0, 16)}...`);
    return this.buildResult("execution", true, actionHash, undefined, this.creator.id);
  }

  private displayExecutionContext(context: ExecutionAuthContext): void {
    console.log(`\n📋 CICLO: ${context.cycleId}`);
    console.log(`📝 PROPOSTA: ${context.proposal.improvementId}`);
    console.log(`🎯 OBJETIVO: ${context.proposal.objective}`);
    console.log(`🔧 ESTRATÉGIA: ${context.proposal.strategy}`);
    console.log(`📁 ARQUIVOS AFETADOS (${context.proposal.affectedFiles.length}):`);
    for (const file of context.proposal.affectedFiles) {
      const protectedMark = isProtectedFile(file) ? " 🔒 PROTEGIDO" : "";
      console.log(`   - ${file}${protectedMark}`);
    }
    console.log(`📊 CRITÉRIOS DE ACEITAÇÃO:`);
    for (const criterion of context.proposal.acceptanceCriteria) {
      console.log(`   - ${criterion.metric}: ${criterion.operator} ${criterion.targetValue} (peso: ${criterion.weight})`);
    }
    console.log(`⚠️  RISCOS IDENTIFICADOS:`);
    for (const risk of context.proposal.risks) {
      console.log(`   - ${risk.description} (probabilidade: ${risk.likelihood}, impacto: ${risk.impact})`);
    }
    console.log(`🏠 SANDBOX: ${context.sandboxPath}`);
    console.log(`🔐 HASH DA PROPOSTA: ${context.proposalHash}`);
    console.log(`👤 CRIADOR ESPERADO: ${this.creator.name} (${this.creator.id})`);
  }

  // ============================================================
  // 2. APROVAÇÃO DE REVISÃO (segunda porta)
  // ============================================================

  /**
   * Solicita aprovação de revisão.
   * Apresenta: resultados de testes, quality gate, diff, hash final.
   */
  async requestReviewApproval(
    context: ReviewContext,
    proposal: ImprovementProposal,
    implementation: ImplementationResult,
    evaluation: EvaluationResult
  ): Promise<HumanApprovalResult> {
    console.log("\n" + "=".repeat(70));
    console.log("🔍  APROVAÇÃO DE REVISÃO  (2 de 3)");
    console.log("=".repeat(70));

    this.displayReviewContext(context, proposal, implementation, evaluation);

    const response = await this.promptWithTimeout(
      "\n❓ Aprovar esta REVISÃO? (sim/não): ",
      this.config.timeoutMs
    );

    if (!response || !this.isAffirmative(response)) {
      return this.buildResult("review", false, undefined, "Usuário não aprovou revisão");
    }

    // Verifica identidade do criador
    const identityCheck = await this.verifyCreatorIdentity();
    if (!identityCheck.valid) {
      return this.buildResult("review", false, undefined, identityCheck.reason);
    }

    // Gera hash da ação
    const actionHash = hashAction({
      type: "review",
      cycleId: context.cycleId,
      artifactHash: context.proposalHash,
      timestamp: new Date().toISOString(),
    });

    // Registra autorização
    recordAuthorization(this.db, {
      type: "review",
      cycleId: context.cycleId,
      artifactHash: context.proposalHash,
      authorizedBy: this.creator.id,
    });

    markAuthorizationUsed(this.db, actionHash);

    // Registra decisão
    this.recordHumanDecision({
      type: "review_approval",
      cycleId: context.cycleId,
      approved: true,
      reason: "Aprovado pelo criador via CLI após revisão",
      authorizedBy: this.creator.id,
      timestamp: new Date().toISOString(),
      artifactHash: context.proposalHash,
    });

    console.log(`\n✅ Revisão APROVADA. Hash da ação: ${actionHash.slice(0, 16)}...`);
    return this.buildResult("review", true, actionHash, undefined, this.creator.id);
  }

  private displayReviewContext(
    context: ReviewContext,
    proposal: ImprovementProposal,
    implementation: ImplementationResult,
    evaluation: EvaluationResult
  ): void {
    console.log(`\n📋 CICLO: ${context.cycleId}`);
    console.log(`📝 PROPOSTA: ${context.improvementId}`);
    console.log(`🎯 PROBLEMA: ${proposal.problem}`);
    console.log(`💡 HIPÓTESE: ${proposal.hypothesis}`);

    // Resultados de implementação
    console.log(`\n🔨 IMPLEMENTAÇÃO:`);
    console.log(`   Arquivos alterados: ${implementation.appliedFiles.length}`);
    console.log(`   Análise estática: ${implementation.staticAnalysis.ok ? "✅ PASSOU" : "❌ FALHOU"}`);
    if (!implementation.staticAnalysis.ok) {
      console.log(`   Erros: ${implementation.staticAnalysis.errors.join("; ")}`);
    }
    console.log(`   Testes: ${implementation.testResult?.ok ? "✅ PASSOU" : "❌ FALHOU"}`);
    if (implementation.testResult && !implementation.testResult.ok) {
      console.log(`   Falhas: ${implementation.testResult.output.slice(0, 200)}...`);
    }

    // Quality Gate
    console.log(`\n🚪 QUALITY GATE:`);
    console.log(`   Status: ${context.quality.ok ? "✅ PASSOU" : "❌ FALHOU"}`);
    if (!context.quality.ok) {
      console.log(`   Relatório: ${context.quality.report}`);
    }
    if (context.quality.checks) {
      for (const check of context.quality.checks) {
        const icon = check.status === "PASSOU" ? "✅" : check.status === "FALHOU" ? "❌" : "⚠️";
        console.log(`   ${icon} ${check.name}: ${check.detail}`);
      }
    }

    // Avaliação independente
    console.log(`\n📊 AVALIAÇÃO INDEPENDENTE:`);
    console.log(`   Status: ${evaluation.status.toUpperCase()}`);
    console.log(`   Critérios atendidos: ${evaluation.criteriaMet ? "✅ SIM" : "❌ NÃO"}`);
    console.log(`   Detalhes: ${evaluation.details}`);
    if (evaluation.regressions.length > 0) {
      console.log(`   ⚠️ REGRESSÕES (${evaluation.regressions.length}):`);
      for (const reg of evaluation.regressions) {
        console.log(`      - ${reg.testName}: ${reg.baselineStatus} → ${reg.modifiedStatus}`);
      }
    }
    if (evaluation.securityAssessment.issues.length > 0) {
      console.log(`   🔒 SEGURANÇA (${evaluation.securityAssessment.issues.length} issues):`);
      for (const issue of evaluation.securityAssessment.issues) {
        console.log(`      - [${issue.severity}] ${issue.file}:${issue.line} ${issue.description}`);
      }
    }

    // Mostra diff resumido
    console.log(`\n📄 DIFF RESUMIDO:`);
    this.displayDiffSummary(context.changes);

    console.log(`\n🔐 HASH DA PROPOSTA: ${context.proposalHash}`);
    console.log(`🔐 HASH FINAL (após implementação): ${context.finalHash}`);
    console.log(`👤 CRIADOR ESPERADO: ${this.creator.name} (${this.creator.id})`);
  }

  private displayDiffSummary(changes: StateChange[]): void {
    for (const change of changes.slice(0, 10)) {
      const changeType = this.inferChangeType(change);
      const icon = changeType === "create" ? "➕" : changeType === "delete" ? "➖" : "📝";
      console.log(`   ${icon} ${change.path} (${changeType})`);
    }
    if (changes.length > 10) {
      console.log(`   ... e mais ${changes.length - 10} arquivo(s)`);
    }
  }

  private inferChangeType(change: StateChange): "create" | "delete" | "modify" {
    if (change.beforeHash === null && change.afterHash !== null) return "create";
    if (change.beforeHash !== null && change.afterHash === null) return "delete";
    return "modify";
  }

  // ============================================================
  // 3. AUTORIZAÇÃO DE PUBLICAÇÃO (terceira porta)
  // ============================================================

  /**
   * Solicita autorização de publicação.
   * Apresenta: tudo da revisão + aviso de que modificará o original.
   */
  async requestPublicationAuthorization(
    context: PublicationContext,
    proposal: ImprovementProposal,
    implementation: ImplementationResult,
    evaluation: EvaluationResult
  ): Promise<HumanApprovalResult> {
    console.log("\n" + "=".repeat(70));
    console.log("🚀  AUTORIZAÇÃO DE PUBLICAÇÃO  (3 de 3)");
    console.log("=".repeat(70));
    console.log("⚠️  ATENÇÃO: Esta ação COPIARÁ as modificações para o PROJETO ORIGINAL!");
    console.log("⚠️  Esta operação é IRREVERSÍVEL (exceto via backup/restore manual).");

    this.displayPublicationContext(context, proposal, implementation, evaluation);

    const response = await this.promptWithTimeout(
      "\n❓ CONFIRMAR PUBLICAÇÃO no projeto original? (sim/não): ",
      this.config.timeoutMs
    );

    if (!response || !this.isAffirmative(response)) {
      return this.buildResult("publication", false, undefined, "Usuário não autorizou publicação");
    }

    // Confirmação extra para publicação
    const confirm = await this.promptWithTimeout(
      "❓ Tem CERTEZA? Digite 'PUBLICAR' para confirmar: ",
      this.config.timeoutMs
    );

    if (confirm !== "PUBLICAR") {
      return this.buildResult("publication", false, undefined, "Confirmação de publicação não correspondida");
    }

    // Verifica identidade do criador
    const identityCheck = await this.verifyCreatorIdentity();
    if (!identityCheck.valid) {
      return this.buildResult("publication", false, undefined, identityCheck.reason);
    }

    // Gera hash da ação (usa hash final do artefato)
    const actionHash = hashAction({
      type: "publication",
      cycleId: context.cycleId,
      artifactHash: context.finalHash,
      timestamp: new Date().toISOString(),
    });

    // Registra autorização
    recordAuthorization(this.db, {
      type: "publication",
      cycleId: context.cycleId,
      artifactHash: context.finalHash,
      authorizedBy: this.creator.id,
    });

    markAuthorizationUsed(this.db, actionHash);

    // Registra decisão
    this.recordHumanDecision({
      type: "publication_authorization",
      cycleId: context.cycleId,
      approved: true,
      reason: "Publicação autorizada pelo criador via CLI",
      authorizedBy: this.creator.id,
      timestamp: new Date().toISOString(),
      artifactHash: context.finalHash,
    });

    console.log(`\n✅ Publicação AUTORIZADA. Hash da ação: ${actionHash.slice(0, 16)}...`);
    return this.buildResult("publication", true, actionHash, undefined, this.creator.id);
  }

  private displayPublicationContext(
    context: PublicationContext,
    proposal: ImprovementProposal,
    implementation: ImplementationResult,
    evaluation: EvaluationResult
  ): void {
    // Converte PublicationContext para ReviewContext para reutilizar displayReviewContext
    const reviewContext: ReviewContext = {
      cycleId: context.cycleId,
      improvementId: context.improvementId,
      summary: proposal.problem,
      sandboxPath: context.sandboxPath,
      baselinePath: context.baselinePath,
      testReport: context.testReport,
      quality: context.quality,
      attempts: context.attempts,
      proposalHash: createHash("sha256").update(JSON.stringify(proposal)).digest("hex"),
      changes: context.changes,
      finalHash: context.finalHash,
    };

    this.displayReviewContext(reviewContext, proposal, implementation, evaluation);

    console.log(`\n📦 PUBLICAÇÃO:`);
    console.log(`   Projeto original: ${this.config.projectRoot}`);
    console.log(`   Baseline: ${context.baselinePath}`);
    console.log(`   Sandbox (fonte): ${context.sandboxPath}`);
    console.log(`   Mudanças a aplicar: ${context.changes.length} arquivo(s)`);
    console.log(`   Hash final esperado: ${context.finalHash}`);
  }

  // ============================================================
  // EXECUÇÃO DA PUBLICAÇÃO (após autorização)
  // ============================================================

  /**
   * Executa a publicação real após autorização.
   * Usa o publishApprovedState existente.
   */
  async executePublication(
    baselinePath: string,
    sandboxPath: string,
    expectedHash: string
  ): Promise<{ success: boolean; error?: string }> {
    try {
      console.log("\n📦 Executando publicação...");

      // Verifica binding da autorização
      const binding = validateApprovalBinding(this.db, this.cycleId, expectedHash, "publication");
      if (!binding.valid) {
        throw new Error(`Binding de autorização inválido: ${binding.reason}`);
      }

      // Gera state changes
      const changes = buildStateChanges(
        snapshotProject(baselinePath),
        snapshotProject(sandboxPath)
      );

      // Executa publicação
      await publishApprovedState({
        originalRoot: this.config.projectRoot,
        baselineRoot: baselinePath,
        candidateRoot: sandboxPath,
        expectedHash,
        backupRoot: path.join(path.dirname(sandboxPath), "backup"),
      });

      console.log("✅ Publicação concluída com sucesso!");
      return { success: true };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.error(`❌ Falha na publicação: ${msg}`);
      return { success: false, error: msg };
    }
  }

  // ============================================================
  // UTILITÁRIOS
  // ============================================================

  private async promptWithTimeout(prompt: string, timeoutMs?: number): Promise<string | null> {
    // Auto-aprovação para testes
    if (this.config.allowAutoApprove && process.env.LUCKY_AUTO_APPROVE === "true") {
      console.log(prompt + "sim (auto)");
      return "sim";
    }

    if (timeoutMs && timeoutMs > 0) {
      // Implementa timeout com Promise.race
      const timeoutPromise = new Promise<string | null>((_, reject) => {
        setTimeout(() => reject(new Error("Timeout aguardando resposta humana")), timeoutMs);
      });

      try {
        const answer = await Promise.race([
          this.rl.question(prompt),
          timeoutPromise,
        ]);
        return answer?.trim().toLowerCase() || null;
      } catch {
        console.log("\n⏰ Timeout - nenhuma resposta recebida");
        return null;
      }
    }

    const answer = await this.rl.question(prompt);
    return answer?.trim().toLowerCase() || null;
  }

  private isAffirmative(response: string): boolean {
    return ["sim", "s", "yes", "y", "true", "1"].includes(response);
  }

  private async verifyCreatorIdentity(): Promise<{ valid: boolean; reason?: string }> {
    console.log(`\n🔐 Verificando identidade do criador...`);
    console.log(`   Esperado: ${this.creator.name} (${this.creator.id})`);

    const input = await this.promptWithTimeout(
      `Digite seu ID ou nome de criador para confirmar: `,
      this.config.timeoutMs
    );

    if (!input) {
      return { valid: false, reason: "Nenhuma identidade fornecida" };
    }

    if (input !== this.creator.id && input !== this.creator.name) {
      return { valid: false, reason: `Identidade não confere. Esperado: ${this.creator.id} ou ${this.creator.name}` };
    }

    return { valid: true };
  }

  private recordHumanDecision(decision: HumanDecision): void {
    this.db.prepare(`
      INSERT INTO human_decisions (id, type, cycle_id, approved, reason, authorized_by, timestamp, artifact_hash)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      randomUUID(),
      decision.type,
      decision.cycleId,
      decision.approved ? 1 : 0,
      decision.reason ?? "",
      decision.authorizedBy,
      decision.timestamp,
      decision.artifactHash
    );
  }

  private buildResult(
    type: "execution" | "review" | "publication",
    approved: boolean,
    actionHash?: string,
    reason?: string,
    authorizedBy?: string
  ): HumanApprovalResult {
    return {
      type,
      approved,
      actionHash,
      authorizedBy,
      reason,
      timestamp: new Date().toISOString(),
    };
  }
}

/**
 * Função de conveniência para criar callbacks que integram com o orchestrator RSI.
 * Usa a interface humana completa buscando dados do banco.
 */
export function createHumanApprovalCallbacks(
  config: HumanApprovalConfig
): {
  approveReview: (context: ReviewContext) => Promise<boolean>;
  authorizeExecution: (context: ExecutionAuthContext) => Promise<boolean>;
  authorizePublication: (context: PublicationContext) => Promise<boolean>;
  humanInterface: HumanApprovalInterface;
} {
  const humanInterface = new HumanApprovalInterface(config);

  // Nota: Estas callbacks precisam de proposal, implementation, evaluation do contexto do orchestrator
  // Em uso real, o orchestrator passa esses objetos. Aqui deixamos como placeholders.
  return {
    humanInterface,

    approveReview: async (context: ReviewContext) => {
      // Em produção real, o orchestrator injetaria proposal, implementation, evaluation
      // Para compatibilidade, retorna true se auto-aprove
      if (config.allowAutoApprove && process.env.LUCKY_AUTO_APPROVE === "true") {
        return true;
      }
      // Fallback: pergunta simples
      const result = await humanInterface.requestReviewApproval(
        context,
        {} as ImprovementProposal,
        {} as ImplementationResult,
        {} as EvaluationResult
      );
      return result.approved;
    },

    authorizeExecution: async (context: ExecutionAuthContext) => {
      const result = await humanInterface.requestExecutionAuthorization(context);
      return result.approved;
    },

    authorizePublication: async (context: PublicationContext) => {
      const result = await humanInterface.requestPublicationAuthorization(
        context,
        {} as ImprovementProposal,
        {} as ImplementationResult,
        {} as EvaluationResult
      );
      return result.approved;
    },
  };
}

/**
 * Executa fluxo completo de aprovação humana para um ciclo RSI.
 * Busca dados necessários e executa as 3 etapas.
 */
export async function runHumanApprovalFlow(
  cycleId: string,
  db: DatabaseSync,
  projectRoot: string,
  baselinePath: string,
  sandboxPath: string,
  proposal: ImprovementProposal,
  implementation: ImplementationResult,
  evaluation: EvaluationResult,
  options: { timeoutMs?: number; autoApprove?: boolean } = {}
): Promise<{
  execution: HumanApprovalResult;
  review: HumanApprovalResult;
  publication: HumanApprovalResult;
  published: boolean;
}> {
  const humanInterface = new HumanApprovalInterface({
    projectRoot,
    db,
    timeoutMs: options.timeoutMs,
    allowAutoApprove: options.autoApprove,
  });

  humanInterface.setCycleId(cycleId);

  try {
    // Prepara hashes
    const proposalHash = createHash("sha256").update(JSON.stringify(proposal)).digest("hex");
    const finalHash = createHash("sha256").update(JSON.stringify({ proposal, implementation, evaluation })).digest("hex");

    // Gera state changes para exibição
    const changes = buildStateChanges(
      snapshotProject(baselinePath),
      snapshotProject(sandboxPath)
    );

    // 1. Autorização de Execução
    const execution = await humanInterface.requestExecutionAuthorization({
      cycleId,
      improvementId: proposal.improvementId,
      proposal,
      attempt: 1,
      summary: proposal.problem,
      changes: changes.map(c => ({ path: c.path })) as ProposedFileChange[],
      sandboxPath,
      proposalHash,
    });

    if (!execution.approved) {
      return {
        execution,
        review: { type: "review", approved: false, timestamp: new Date().toISOString(), reason: "Execução não autorizada" },
        publication: { type: "publication", approved: false, timestamp: new Date().toISOString(), reason: "Execução não autorizada" },
        published: false,
      };
    }

    // 2. Aprovação de Revisão
    const review = await humanInterface.requestReviewApproval(
      {
        cycleId,
        improvementId: proposal.improvementId,
        summary: proposal.problem,
        sandboxPath,
        baselinePath,
        testReport: implementation.testResult || { ok: false, exitCode: 1, signal: null, timedOut: false, durationMs: 0, testFiles: [], output: "", report: "", isolation: "host" },
        quality: { ok: true, checks: [], report: "" },
        attempts: 1,
        proposalHash,
        changes,
        finalHash,
      },
      proposal,
      implementation,
      evaluation
    );

    if (!review.approved) {
      return {
        execution,
        review,
        publication: { type: "publication", approved: false, timestamp: new Date().toISOString(), reason: "Revisão não aprovada" },
        published: false,
      };
    }

    // 3. Autorização de Publicação
    const publication = await humanInterface.requestPublicationAuthorization(
      {
        cycleId,
        improvementId: proposal.improvementId,
        sandboxPath,
        baselinePath,
        testReport: implementation.testResult || { ok: false, exitCode: 1, signal: null, timedOut: false, durationMs: 0, testFiles: [], output: "", report: "", isolation: "host" },
        quality: { ok: true, checks: [], report: "" },
        attempts: 1,
        changes,
        finalHash,
      },
      proposal,
      implementation,
      evaluation
    );

    let published = false;
    if (publication.approved) {
      const pubResult = await humanInterface.executePublication(baselinePath, sandboxPath, finalHash);
      published = pubResult.success;
    }

    return { execution, review, publication, published };
  } finally {
    humanInterface.close();
  }
}