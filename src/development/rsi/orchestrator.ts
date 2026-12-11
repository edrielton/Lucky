/** Orquestrador de Evolução Contínua (P5.7).
 * Integra todos os componentes RSI na State Machine existente. */

import { randomUUID } from "node:crypto";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type {
  RSIOrchestratorConfig,
  RSIState,
  RSIEvent,
  EvolutionExperience,
  ImprovementProposal,
  ImplementationResult,
  EvaluationResult,
  IntrospectionResult,
  Diagnostic,
  TestRunResult,
  QualityGateResult,
  StateChange,
  CycleState,
  CycleConfig,
  CycleSnapshot,
  CycleExecutionContext,
  StepResult,
  CycleManager,
} from "./types.ts";

import { analyzeArchitecture } from "./introspection.ts";
import { generateImprovementProposals } from "./planner.ts";
import { captureBaseline, createSandbox, applyImprovement, rollbackToBaseline, hashProposal } from "./modification.ts";
import { evaluateImprovement } from "./evaluation.ts";
import {
  createRSIExperience,
  updateExperiencePhase,
  saveIntrospection,
  saveDiagnostics,
  saveProposal,
  saveImplementation,
  saveEvaluation,
  saveHumanDecision,
  saveLesson,
  finalizeExperience,
  initializeRSIMemory,
} from "./memory.ts";
import { checkProtectedComponents, isRecursiveProposal, validateRecursiveProposal, analyzeRecursiveDepth } from "./recursive.ts";
import { executeCycleStepFull as executeCycleStepFullFn } from "../state-machine.ts";
import { buildStateChanges, snapshotProject } from "../state.ts";
import { randomUUID as cryptoRandomUUID } from "node:crypto";

const RSI_CYCLE_TYPE = "rsi" as any;
const RSI_TRANSITIONS: Record<RSIState, RSIState[]> = {
  IDLE: ["INTROSPECTION", "CANCELLED"],
  INTROSPECTION: ["DIAGNOSIS", "FAILED", "CANCELLED"],
  DIAGNOSIS: ["HYPOTHESIS", "FAILED", "CANCELLED"],
  HYPOTHESIS: ["PLANNING", "FAILED", "CANCELLED"],
  PLANNING: ["BASELINE_CAPTURE", "FAILED", "CANCELLED"],
  BASELINE_CAPTURE: ["SANDBOX_CREATION", "FAILED", "CANCELLED"],
  SANDBOX_CREATION: ["IMPLEMENTATION", "FAILED", "CANCELLED"],
  IMPLEMENTATION: ["STATIC_ANALYSIS", "FAILED", "CANCELLED"],
  STATIC_ANALYSIS: ["TESTING", "FAILED", "CANCELLED"],
  TESTING: ["INDEPENDENT_EVALUATION", "FAILED", "CANCELLED"],
  INDEPENDENT_EVALUATION: ["QUALITY_GATE", "FAILED", "CANCELLED"],
  QUALITY_GATE: ["HUMAN_REVIEW", "FAILED", "CANCELLED"],
  HUMAN_REVIEW: ["APPROVAL", "FAILED", "CANCELLED"],
  APPROVAL: ["STAGING", "FAILED", "CANCELLED"],
  STAGING: ["HUMAN_PUBLICATION_AUTHORIZATION", "FAILED", "CANCELLED"],
  HUMAN_PUBLICATION_AUTHORIZATION: ["PUBLICATION", "FAILED", "CANCELLED"],
  PUBLICATION: ["PUBLICATING", "FAILED", "CANCELLED"],
  PUBLICATING: ["POST_PUBLICATION_VALIDATION", "FAILED", "CANCELLED"],
  POST_PUBLICATION_VALIDATION: ["MEMORY_UPDATE", "FAILED", "CANCELLED"],
  MEMORY_UPDATE: ["COMPLETED", "FAILED", "CANCELLED"],
  COMPLETED: [],
  FAILED: ["INTROSPECTION", "CANCELLED"],
  CANCELLED: [],
  ROLLED_BACK: ["INTROSPECTION", "CANCELLED"],
};

export class RSIOrchestrator {
  private config: RSIOrchestratorConfig;
  private cycleManager: CycleManager;
  private db: DatabaseSync;
  private cycleId: string = "";
  private lockOwner: string;
  private experience: EvolutionExperience | null = null;
  private currentCycle: CycleSnapshot | null = null;
  private baselinePath: string = "";
  private sandboxPath: string = "";
  private proposal: ImprovementProposal | null = null;
  private implementation: ImplementationResult | null = null;
  private evaluation: EvaluationResult | null = null;

  constructor(config: RSIOrchestratorConfig, db: DatabaseSync, cycleManager: CycleManager) {
    this.config = config;
    this.cycleManager = cycleManager;
    this.db = db;
    this.lockOwner = `rsi-orchestrator-${cryptoRandomUUID().slice(0, 8)}`;

    initializeRSIMemory(db);
  }

  async runCycle(): Promise<{
    success: boolean;
    experience: EvolutionExperience | null;
    report: string;
  }> {
    try {
      await this.initializeCycle();

      await this.emitEvent("introspection_start");
      await this.transitionCycle("INTROSPECTION");
      const introspection = await this.runIntrospection();
      await this.emitEvent("introspection_complete", { introspection });

      await this.transitionCycle("DIAGNOSIS");
      const diagnosis = introspection.diagnostics;
      await this.emitEvent("diagnosis_complete", { diagnosis });

      await this.transitionCycle("HYPOTHESIS");
      await this.emitEvent("hypothesis_formulated", { hypothesisCount: diagnosis.length });

      await this.transitionCycle("PLANNING");
      const proposals = await this.runPlanning(introspection, diagnosis);
      if (!proposals || proposals.length === 0) {
        throw new Error("Nenhuma proposta viável gerada");
      }
      this.proposal = proposals[0];
      this.experience!.proposal = this.proposal;
      await saveProposal(this.db, this.experience!.id, this.proposal);
      await this.emitEvent("planning_complete", { proposal: this.proposal });

      await this.transitionCycle("BASELINE_CAPTURE");
      await this.runBaselineCapture();
      await this.emitEvent("baseline_captured", { baselinePath: this.baselinePath });

      await this.transitionCycle("SANDBOX_CREATION");
      await this.runSandboxCreation();
      await this.emitEvent("sandbox_created", { sandboxPath: this.sandboxPath });

      await this.transitionCycle("IMPLEMENTATION");
      await this.emitEvent("implementation_start", { proposal: this.proposal!.improvementId });
      this.implementation = await this.runImplementation();
      this.experience!.implementation = this.implementation;
      await saveImplementation(this.db, this.experience!.id, this.implementation);
      await this.emitEvent("implementation_complete", { implementation: this.implementation });

      await this.transitionCycle("STATIC_ANALYSIS");
      await this.emitEvent("static_analysis_complete", { staticAnalysis: this.implementation!.staticAnalysis });

      await this.transitionCycle("TESTING");
      await this.emitEvent("testing_complete", { testResult: this.implementation!.testResult });

      await this.transitionCycle("INDEPENDENT_EVALUATION");
      await this.emitEvent("evaluation_start", { evaluationId: `eval-${Date.now()}` });
      this.evaluation = await this.runEvaluation();
      this.experience!.evaluation = this.evaluation;
      await saveEvaluation(this.db, this.experience!.id, this.evaluation);
      await this.emitEvent("evaluation_complete", { evaluation: this.evaluation });

      await this.transitionCycle("QUALITY_GATE");
      await this.emitEvent("quality_gate_start");
      const qualityResult = await this.config.qualityRunner(this.sandboxPath);
      await this.emitEvent("quality_gate_complete", { qualityResult });

      if (!qualityResult.ok) {
        throw new Error(`Quality gate falhou: ${qualityResult.report}`);
      }

      await this.transitionCycle("HUMAN_REVIEW");
      await this.emitEvent("human_review_requested", { proposal: this.proposal!.improvementId });
      const reviewApproved = await this.requestHumanReview();
      await this.emitEvent("human_review_complete", { approved: reviewApproved });

      if (!reviewApproved) {
        await this.rollback("Revisão humana rejeitada");
        return { success: false, experience: this.experience, report: "Revisão humana rejeitou a melhoria" };
      }

      await this.transitionCycle("APPROVAL");
      await this.emitEvent("approval_requested", { proposal: this.proposal!.improvementId });
      const executionApproved = await this.requestExecutionApproval();
      await this.emitEvent("approval_complete", { approved: executionApproved });

      if (!executionApproved) {
        await this.rollback("Autorização de execução negada");
        return { success: false, experience: this.experience, report: "Autorização de execução negada" };
      }

      await this.transitionCycle("STAGING");
      await this.emitEvent("staging_complete", { staged: true });

      await this.transitionCycle("HUMAN_PUBLICATION_AUTHORIZATION");
      await this.emitEvent("publication_authorization_requested", { proposal: this.proposal!.improvementId });
      const publicationAuthorized = await this.requestPublicationAuthorization();
      await this.emitEvent("publication_authorized", { authorized: publicationAuthorized });

      if (!publicationAuthorized) {
        await this.rollback("Autorização de publicação negada");
        return { success: false, experience: this.experience, report: "Autorização de publicação negada" };
      }

      await this.transitionCycle("PUBLICATION");
      await this.transitionCycle("PUBLICATING");
      await this.publishImprovement();
      await this.emitEvent("publication_complete", { published: true });

      await this.transitionCycle("POST_PUBLICATION_VALIDATION");
      await this.validatePostPublication();
      await this.emitEvent("post_validation_complete", { validated: true });

      await this.transitionCycle("MEMORY_UPDATE");
      await this.updateMemory();
      await this.emitEvent("memory_updated", { experienceId: this.experience!.id });

      await this.transitionCycle("COMPLETED");
      await finalizeExperience(this.db, this.experience!.id, "success", this.collectFinalMetrics());
      await this.emitEvent("cycle_complete", { outcome: "success" });

      const report = await this.generateFinalReport();
      return { success: true, experience: this.experience, report };

    } catch (error) {
      await this.transitionCycle("FAILED");
      const errorMsg = error instanceof Error ? error.message : String(error);
      await this.emitEvent("cycle_failed", { error: errorMsg });

      if (this.experience) {
        await finalizeExperience(this.db, this.experience.id, "failed", {});
      }

      return { success: false, experience: this.experience, report: `Ciclo falhou: ${errorMsg}` };
    }
  }

  private async initializeCycle(): Promise<void> {
    const cycleConfig = {
      projectRoot: this.config.projectRoot,
      objective: this.config.objective,
      maxAttempts: this.config.maxAttemptsPerCycle,
      timeoutMs: this.config.timeoutMs,
      autoApproveExecutionAndReview: this.config.autoApproveExecutionAndReview,
    };

    const now = new Date().toISOString();
    const fullConfig: any = {
      ...cycleConfig,
      id: cryptoRandomUUID(),
      type: "rsi",
      createdAt: now,
      updatedAt: now,
    };

    this.currentCycle = this.cycleManager.createCycle(fullConfig);
    this.cycleId = this.currentCycle.id;

    this.experience = createRSIExperience(this.db, this.cycleId, "rsi");
  }

  private async runIntrospection(): Promise<any> {
    updateExperiencePhase(this.db, this.experience!.id, "INTROSPECTION");
    this.experience!.phase = "INTROSPECTION";

    const introspection = await analyzeArchitecture(this.config.projectRoot);
    this.experience!.introspection = introspection;
    await saveIntrospection(this.db, this.experience!.id, introspection);

    return introspection;
  }

  private async runPlanning(introspection: any, diagnosis: any[]): Promise<any[]> {
    updateExperiencePhase(this.db, this.experience!.id, "PLANNING");
    this.experience!.phase = "PLANNING";

    const context = {
      objective: this.config.objective,
      introspection,
      diagnosis,
      previousExperiences: [],
      attempt: 1,
      sandboxPath: this.sandboxPath,
    };

    const proposal = await this.config.propose(context);

    const validProposals: any[] = [];
    if (proposal) {
      const proposals = Array.isArray(proposal) ? proposal : [proposal];

      for (const proposal of proposals) {
        const protectedCheck = checkProtectedComponents(proposal);
        if (protectedCheck.blocked) continue;

        if (isRecursiveProposal(proposal)) {
          const validation = validateRecursiveProposal(proposal);
          if (!validation.valid) continue;
        }

        const depth = analyzeRecursiveDepth([]);
        if (!depth.isSafe) continue;

        validProposals.push(proposal);
      }
    }

    return validProposals;
  }

  private async runBaselineCapture(): Promise<void> {
    updateExperiencePhase(this.db, this.experience!.id, "BASELINE_CAPTURE");
    this.experience!.phase = "BASELINE_CAPTURE";

    const result = await captureBaseline(this.config.projectRoot);
    this.baselinePath = result.baselinePath;

    await this.updateCycle({ baselinePath: this.baselinePath });
  }

  private async runSandboxCreation(): Promise<void> {
    updateExperiencePhase(this.db, this.experience!.id, "SANDBOX_CREATION");
    this.experience!.phase = "SANDBOX_CREATION";

    const result = await createSandbox(this.baselinePath);
    this.sandboxPath = result.sandboxPath;

    await this.updateCycle({ sandboxPath: this.sandboxPath });
  }

  private async runImplementation(): Promise<any> {
    updateExperiencePhase(this.db, this.experience!.id, "IMPLEMENTATION");
    this.experience!.phase = "IMPLEMENTATION";

    return await applyImprovement(this.sandboxPath, this.proposal!, this.config.projectRoot);
  }

  private async runEvaluation(): Promise<any> {
    updateExperiencePhase(this.db, this.experience!.id, "INDEPENDENT_EVALUATION");
    this.experience!.phase = "INDEPENDENT_EVALUATION";

    return await evaluateImprovement(
      this.proposal!,
      this.implementation!,
      this.baselinePath,
      this.sandboxPath,
      this.config.projectRoot
    );
  }

  private async requestHumanReview(): Promise<boolean> {
    const context = {
      improvementId: this.proposal!.improvementId,
      summary: this.proposal!.problem,
      sandboxPath: this.sandboxPath,
      baselinePath: this.baselinePath,
      testReport: this.implementation!.testResult!,
      quality: await this.config.qualityRunner(this.sandboxPath),
      attempts: this.currentCycle!.attempt,
      proposalHash: hashProposal(this.proposal!),
      changes: [],
      finalHash: "",
      cycleId: this.cycleId,
    };

    return await this.config.approveReview(context);
  }

  private async requestExecutionApproval(): Promise<boolean> {
    const context = {
      improvementId: this.proposal!.improvementId,
      proposal: this.proposal!,
      attempt: this.currentCycle!.attempt,
      summary: this.proposal!.problem,
      changes: [],
      sandboxPath: this.sandboxPath,
      proposalHash: hashProposal(this.proposal!),
      cycleId: this.cycleId,
    };

    return await this.config.authorizeExecution(context);
  }

  private async requestPublicationAuthorization(): Promise<boolean> {
    const context = {
      improvementId: this.proposal!.improvementId,
      sandboxPath: this.sandboxPath,
      baselinePath: this.baselinePath,
      testReport: this.implementation!.testResult!,
      quality: await this.config.qualityRunner(this.sandboxPath),
      attempts: this.currentCycle!.attempt,
      changes: [],
      finalHash: "",
      cycleId: this.cycleId,
    };

    return await this.config.authorizePublication(context);
  }

  private async publishImprovement(): Promise<void> {
    const { publishApprovedState } = await import("../publication.ts");
    const changes = buildStateChanges(
      snapshotProject(this.baselinePath),
      snapshotProject(this.sandboxPath)
    );

    await publishApprovedState({
      originalRoot: this.config.projectRoot,
      baselineRoot: this.baselinePath,
      candidateRoot: this.sandboxPath,
      expectedHash: "",
      backupRoot: path.join(path.dirname(this.sandboxPath), "backup"),
    });
  }

  private async validatePostPublication(): Promise<void> {
    const result = await this.config.testRunner(this.config.projectRoot, this.config.timeoutMs);
    if (!result.ok) {
      throw new Error("Validação pós-publicação falhou: testes quebrados no original");
    }
  }

  private async updateMemory(): Promise<void> {
    updateExperiencePhase(this.db, this.experience!.id, "MEMORY_UPDATE");
    this.experience!.phase = "MEMORY_UPDATE";

    const lessons = this.extractLessons();
    for (const lesson of lessons) {
      await saveLesson(this.db, this.experience!.id, lesson);
    }
  }

  private extractLessons(): any[] {
    const lessons: any[] = [];

    if (this.evaluation?.status === "approved") {
      lessons.push({
        type: "success_pattern",
        description: `Estratégia "${this.proposal!.strategy}" funcionou para ${this.proposal!.problem}`,
        context: `Componente: ${this.proposal!.affectedFiles.join(", ")}`,
        confidence: "confirmed",
        applicableComponents: this.proposal!.affectedFiles,
        createdAt: new Date().toISOString(),
      });
    } else if (this.evaluation?.status === "rejected") {
      lessons.push({
        type: "failure_pattern",
        description: `Estratégia "${this.proposal!.strategy}" falhou para ${this.proposal!.problem}`,
        context: `Motivo: ${this.evaluation!.details}`,
        confidence: "observed",
        applicableComponents: this.proposal!.affectedFiles,
        createdAt: new Date().toISOString(),
      });
    }

    if (this.evaluation && this.evaluation.regressions.length > 0) {
      lessons.push({
        type: "risk_identified",
        description: `Regressões detectadas em ${this.evaluation.regressions.length} teste(s)`,
        context: `Arquivos modificados: ${this.implementation!.appliedFiles.join(", ")}`,
        confidence: "confirmed",
        applicableComponents: this.implementation!.appliedFiles,
        createdAt: new Date().toISOString(),
      });
    }

    return lessons;
  }

  private collectFinalMetrics(): Record<string, number> {
    return {
      testPassRate: this.implementation?.testResult?.ok ? 100 : 0,
      qualityGatePass: 1,
      durationMs: Date.now() - new Date(this.experience!.createdAt).getTime(),
      filesChanged: this.implementation?.appliedFiles.length || 0,
      regressions: this.evaluation?.regressions.length || 0,
      securityIssues: this.evaluation?.securityAssessment.issues.length || 0,
    };
  }

  private async rollback(reason: string): Promise<void> {
    await this.emitEvent("rollback_initiated", { reason });
    await rollbackToBaseline(this.sandboxPath, this.baselinePath);
    await this.transitionCycle("ROLLED_BACK");
    await this.emitEvent("rollback_complete", { reason });
  }

  private async transitionCycle(newState: any): Promise<void> {
    const context: CycleExecutionContext = {
      manager: this.cycleManager,
      cycleId: this.cycleId,
      owner: this.lockOwner,
    };

    await executeCycleStepFullFn(context, newState as any, async (state) => {
      return { nextState: newState, result: {} };
    });

    this.experience!.phase = newState;
    updateExperiencePhase(this.db, this.experience!.id, newState);
  }

  private async updateCycle(updates: Partial<any>): Promise<void> {
    this.currentCycle = this.cycleManager.updateCycle(this.cycleId, this.lockOwner, updates);
  }

  private async emitEvent(type: RSIEvent["type"], data?: Record<string, unknown>): Promise<void> {
    const event = {
      type,
      timestamp: new Date().toISOString(),
      cycleId: this.cycleId,
      phase: this.experience?.phase || "UNKNOWN",
      data,
    };
    this.config.onEvent?.(event);
  }

  private async generateFinalReport(): Promise<string> {
    const lines: string[] = [];
    lines.push("=== RELATÓRIO FINAL DE EVOLUÇÃO RSI ===");
    lines.push(`Ciclo: ${this.cycleId}`);
    lines.push(`Objetivo: ${this.config.objective}`);
    lines.push(`Proposta: ${this.proposal?.improvementId}`);
    lines.push(`Status: ${this.evaluation?.status || "unknown"}`);
    return lines.join("\n");
  }
}

export async function runRSI(config: RSIOrchestratorConfig): Promise<{
  success: boolean;
  experience: EvolutionExperience | null;
  report: string;
}> {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(config.projectRoot + "/.lucky/rsi.db");
  const { CycleManager } = await import("../state-machine.ts");
  const cycleManager = new CycleManager({ db });

  const orchestrator = new RSIOrchestrator(config, db, cycleManager);
  return await orchestrator.runCycle();
}