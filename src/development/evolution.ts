import fs from "node:fs";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { analyzeProject, type ProjectAnalysis } from "./analysis.ts";
import {
  applyProposal,
  copyProject,
  hashCorrectionProposal,
} from "./supervised.ts";
import type { CorrectionProposal, DevelopmentAuditEvent, ProposedFileChange } from "./cycle-types.ts";
import { buildStateChanges, hashStateChanges, snapshotProject, type StateChange } from "./state.ts";
import { runSelfTests, type TestRunResult } from "../testing/runner.ts";
import { runQualityGate, type QualityGateResult } from "../testing/quality.ts";
import { requireSandboxCapability } from "../security/sandbox.ts";
import { publishApprovedState, type PublicationResult } from "./publication.ts";
import type { CycleManager, CycleSnapshot, CycleState, CycleType, CycleConfig, CycleExecutionContext } from "./cycle-types.ts";
import { executeCycleStep, executeCycleStepTyped, executeCycleStepFull } from "./state-machine.ts";
import type { DatabaseSync } from "node:sqlite";

export interface SupervisedEvolutionOptions {
  projectRoot: string;
  objective: string;
  maxAttempts?: number;
  timeoutMs?: number;
  onEvent?: (event: DevelopmentAuditEvent) => void;
  propose: (context: { objective: string; analysis: ProjectAnalysis; sandboxPath: string; attempt: number; previousReport: TestRunResult }) => Promise<CorrectionProposal | null>;
  authorizeExecution: (context: { attempt: number; summary: string; changes: ProposedFileChange[]; sandboxPath: string; proposalHash: string }) => Promise<boolean>;
  approveReview: (context: { summary: string; sandboxPath: string; baselinePath: string; testReport: TestRunResult; quality: QualityGateResult; attempts: number; proposalHash: string; changes: StateChange[]; finalHash: string }) => Promise<boolean>;
  authorizePublication: (context: { sandboxPath: string; baselinePath: string; testReport: TestRunResult; quality: QualityGateResult; attempts: number; changes: StateChange[]; finalHash: string }) => Promise<boolean>;
  /** Se true, autoriza automaticamente execução e revisão quando testes e quality gate passarem.
   *  A publicação SEMPRE exige autorização explícita (authorizePublication). */
  autoApproveExecutionAndReview?: boolean;
  /** Injeções exclusivas para testes unitários; produção sempre usa Docker. */
  sandboxGuard?: () => void;
  testRunner?: (root: string, timeoutMs?: number) => Promise<TestRunResult>;
  qualityRunner?: (root: string) => Promise<QualityGateResult>;
  /** Quando true, gera propostas mas não aplica no sandbox, não executa testes,
   *  quality gate nem publicação. Útil para --dry-run. */
  dryRun?: boolean;
}

/** Opções para execução com State Machine persistente. */
export interface SupervisedEvolutionWithStateMachineOptions extends Omit<SupervisedEvolutionOptions, "testRunner" | "qualityRunner"> {
  /** Gerenciador de ciclos persistente. */
  cycleManager: CycleManager;
  /** ID do ciclo (se omitido, cria novo). */
  cycleId?: string;
  /** Owner do lock (ex: "user", "auto-evolution"). */
  lockOwner: string;
  /** Se true, retoma ciclo existente em vez de criar novo. */
  resume?: boolean;
  /** Configuração do ciclo (necessário se criar novo). */
  cycleConfig?: Omit<CycleConfig, "id" | "createdAt" | "updatedAt" | "type">;
  /** Runner de testes customizado. */
  testRunner?: (root: string, timeoutMs?: number) => Promise<TestRunResult>;
  /** Runner de quality gate customizado. */
  qualityRunner?: (root: string) => Promise<QualityGateResult>;
}

export interface SupervisedEvolutionResult {
  status: "BASELINE_REPROVADA" | "PROPOSTA_RECUSADA" | "EXECUCAO_NAO_AUTORIZADA" | "QUALIDADE_REPROVADA" | "REVISAO_NEGADA" | "PUBLICACAO_NAO_AUTORIZADA" | "PUBLICADO" | "REPROVADO" | "DRY_RUN";
  sandboxPath: string;
  baselinePath: string;
  attempts: number;
  tests: TestRunResult;
  quality?: QualityGateResult;
  proposalHash?: string;
  changes: StateChange[];
  finalHash?: string;
  publication?: PublicationResult;
  report: string;
}

function emit(options: SupervisedEvolutionOptions, event: Omit<DevelopmentAuditEvent, "timestamp">): void {
  options.onEvent?.({ timestamp: new Date().toISOString(), ...event });
}

/** Runs an improvement experiment without writing to the original project. */
export async function runSupervisedEvolution(options: SupervisedEvolutionOptions): Promise<SupervisedEvolutionResult> {
  const maxAttempts = options.maxAttempts ?? 3;
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 3) throw new Error("maxAttempts deve estar entre 1 e 3.");
  if (!options.objective.trim() || options.objective.length > 5_000) throw new Error("O objetivo da evolução deve ter entre 1 e 5.000 caracteres.");

  // --- Modo dry-run: gera propostas sem aplicar, testar ou publicar ---
  // Não requer sandbox nem Docker.
  if (options.dryRun) {
    const source = fs.realpathSync(path.resolve(options.projectRoot));
    const analysis = await analyzeProject(source);
    const proposals: Array<{ attempt: number; summary: string; changes: ProposedFileChange[]; proposalHash: string }> = [];
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const proposal = await options.propose({
        objective: options.objective,
        analysis,
        sandboxPath: source,
        attempt,
        previousReport: { ok: true, report: "dry-run: sem execução de testes", testFiles: [], output: "", exitCode: 0, signal: null, timedOut: false, durationMs: 0, isolation: "host" },
      });
      if (!proposal) break;
      const proposalHash = hashCorrectionProposal(proposal);
      proposals.push({ attempt, summary: proposal.summary, changes: proposal.changes.map((c) => ({ ...c })), proposalHash });
      emit(options, { type: "proposal", attempt, approved: false, summary: proposal.summary, proposalHash });
    }
    return {
      status: "DRY_RUN",
      sandboxPath: "",
      baselinePath: "",
      attempts: proposals.length,
      tests: { ok: true, report: "dry-run: não executado", testFiles: [], output: "", exitCode: 0, signal: null, timedOut: false, durationMs: 0, isolation: "host" },
      changes: [],
      report: `Modo dry-run: ${proposals.length} proposta(s) gerada(s) sem aplicação no sandbox, testes, quality gate ou publicação.`,
    };
  }

  (options.sandboxGuard ?? requireSandboxCapability)();
  const source = fs.realpathSync(path.resolve(options.projectRoot));
  const testRunner = options.testRunner ?? ((root: string, timeout?: number) => runSelfTests(root, timeout, { isolation: "docker" }));
  const qualityRunner = options.qualityRunner ?? ((root: string) => runQualityGate(root, { isolation: "docker", trustedDependenciesRoot: source }));
  const pkgPath = path.join(source, "package.json");
  if (!fs.existsSync(pkgPath) || (JSON.parse(fs.readFileSync(pkgPath, "utf8")) as { name?: string }).name !== "lucky") {
    throw new Error("Evolução recusada: a raiz não parece ser o projeto Lucky.");
  }

  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-evolution-"));
  const baselinePath = path.join(parent, "baseline");
  const sandboxPath = path.join(parent, "project");
  fs.mkdirSync(baselinePath);
  fs.mkdirSync(sandboxPath);
  copyProject(source, baselinePath);
  copyProject(baselinePath, sandboxPath);
  const baseline = snapshotProject(baselinePath);

  let tests = await testRunner(sandboxPath, options.timeoutMs);
  if (buildStateChanges(baseline, snapshotProject(sandboxPath)).length !== 0) {
    emit(options, { type: "exception", attempt: 0, report: "O runner alterou arquivos durante os testes da baseline." });
    return { status: "REPROVADO", sandboxPath, baselinePath, attempts: 0, tests, changes: [], report: "Os testes alteraram arquivos da baseline. Evolução bloqueada; o projeto original não foi alterado." };
  }
  emit(options, { type: "baseline", attempt: 0, approved: tests.ok, report: tests.report });
  if (!tests.ok) {
    return { status: "BASELINE_REPROVADA", sandboxPath, baselinePath, attempts: 0, tests, changes: [], report: "A baseline foi reprovada. Repare as falhas antes de iniciar uma evolução; o projeto original não foi alterado." };
  }
  const analysis = await analyzeProject(sandboxPath);
  let lastSummary = "";
  let proposalHash: string | undefined;
  let quality: QualityGateResult | undefined;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const proposal = await options.propose({ objective: options.objective, analysis, sandboxPath, attempt, previousReport: tests });
    if (!proposal) {
      emit(options, { type: "proposal", attempt, approved: false });
      return { status: "PROPOSTA_RECUSADA", sandboxPath, baselinePath, attempts: attempt - 1, tests, quality, changes: [], report: "Nenhuma proposta de evolução foi produzida. O projeto original não foi alterado." };
    }
    try {
      proposalHash = hashCorrectionProposal(proposal);
    } catch (error) {
      emit(options, { type: "exception", attempt, report: (error as Error).message });
      return { status: "REPROVADO", sandboxPath, baselinePath, attempts: attempt, tests, quality, changes: [], report: `Proposta inválida: ${(error as Error).message}. O projeto original não foi alterado.` };
    }
    emit(options, { type: "proposal", attempt, approved: true, summary: proposal.summary, proposalHash });
    const presentedChanges = proposal.changes.map((change) => ({ ...change }));

    // Auto-aprova execução se modo automático ativado
    let authorized: boolean;
    if (options.autoApproveExecutionAndReview) {
      authorized = true;
      emit(options, { type: "execution", attempt, approved: true, summary: proposal.summary, proposalHash });
    } else {
      authorized = await options.authorizeExecution({ attempt, summary: proposal.summary, changes: presentedChanges, sandboxPath, proposalHash });
      emit(options, { type: "execution", attempt, approved: authorized, summary: proposal.summary, proposalHash });
    }
    if (hashCorrectionProposal(proposal) !== proposalHash || hashCorrectionProposal({ summary: proposal.summary, changes: presentedChanges }) !== proposalHash) {
      emit(options, { type: "exception", attempt, report: "A proposta mudou durante a autorização.", proposalHash });
      return { status: "REPROVADO", sandboxPath, baselinePath, attempts: attempt, tests, quality, proposalHash, changes: [], report: "A proposta mudou durante a autorização. Alteração e execução bloqueadas." };
    }
    if (!authorized) {
      return { status: "EXECUCAO_NAO_AUTORIZADA", sandboxPath, baselinePath, attempts: attempt - 1, tests, quality, proposalHash, changes: [], report: "A proposta não foi aplicada nem executada porque a autorização foi negada." };
    }
    try {
      applyProposal(sandboxPath, proposal);
    } catch (error) {
      emit(options, { type: "exception", attempt, report: (error as Error).message, proposalHash });
      return { status: "REPROVADO", sandboxPath, baselinePath, attempts: attempt, tests, quality, proposalHash, changes: [], report: `Proposta bloqueada: ${(error as Error).message}. O projeto original não foi alterado.` };
    }
    lastSummary = proposal.summary;
    const beforeTests = snapshotProject(sandboxPath);
    tests = await testRunner(sandboxPath, options.timeoutMs);
    if (buildStateChanges(beforeTests, snapshotProject(sandboxPath)).length !== 0) {
      emit(options, { type: "exception", attempt, report: "O runner alterou arquivos durante os testes do candidato.", proposalHash });
      return { status: "REPROVADO", sandboxPath, baselinePath, attempts: attempt, tests, quality, proposalHash, changes: [], report: "Os testes alteraram arquivos do candidato. Quality gate, revisão e publicação foram bloqueados." };
    }
    emit(options, { type: "tests", attempt, approved: tests.ok, report: tests.report, proposalHash });
    if (!tests.ok) continue;

    const beforeQuality = snapshotProject(sandboxPath);
    quality = await qualityRunner(sandboxPath);
    if (buildStateChanges(beforeQuality, snapshotProject(sandboxPath)).length !== 0) {
      emit(options, { type: "exception", attempt, report: "O quality gate alterou arquivos do candidato.", proposalHash });
      return { status: "REPROVADO", sandboxPath, baselinePath, attempts: attempt, tests, quality, proposalHash, changes: [], report: "O quality gate alterou arquivos do candidato. Revisão e publicação foram bloqueadas." };
    }
    emit(options, { type: "quality", attempt, approved: quality.ok, report: quality.report, proposalHash });
    const changes = buildStateChanges(baseline, snapshotProject(sandboxPath));
    const finalHash = hashStateChanges(changes);
    if (!quality.ok) {
      return { status: "QUALIDADE_REPROVADA", sandboxPath, baselinePath, attempts: attempt, tests, quality, proposalHash, changes, finalHash, report: "O quality gate reprovou o candidato. Revisão e publicação foram bloqueadas; o projeto original não foi alterado." };
    }

    // Auto-aprova revisão se modo automático ativado E testes+quality passaram
    let approved: boolean;
    if (options.autoApproveExecutionAndReview) {
      approved = true;
      emit(options, { type: "review", attempt, approved: true, summary: lastSummary, proposalHash, finalHash });
    } else {
      approved = await options.approveReview({ summary: lastSummary, sandboxPath, baselinePath, testReport: tests, quality, attempts: attempt, proposalHash, changes: changes.map((change) => ({ ...change })), finalHash });
      emit(options, { type: "review", attempt, approved, summary: lastSummary, proposalHash, finalHash });
    }
    if (!approved) {
      return { status: "REVISAO_NEGADA", sandboxPath, baselinePath, attempts: attempt, tests, quality, proposalHash, changes, finalHash, report: "A revisão humana foi negada. Nenhum arquivo foi promovido ao projeto original." };
    }
    if (hashStateChanges(buildStateChanges(baseline, snapshotProject(sandboxPath))) !== finalHash) {
      emit(options, { type: "exception", attempt, report: "O candidato mudou durante a revisão.", proposalHash, finalHash });
      return { status: "REPROVADO", sandboxPath, baselinePath, attempts: attempt, tests, quality, proposalHash, changes, finalHash, report: "O estado do candidato mudou durante a revisão. A aprovação foi invalidada." };
    }

    // PUBLICAÇÃO SEMPRE exige autorização explícita (nunca automática)
    const publish = await options.authorizePublication({ sandboxPath, baselinePath, testReport: tests, quality, attempts: attempt, changes: changes.map((change) => ({ ...change })), finalHash });
    emit(options, { type: "publication", attempt, approved: publish, finalHash });
    if (!publish) {
      return { status: "PUBLICACAO_NAO_AUTORIZADA", sandboxPath, baselinePath, attempts: attempt, tests, quality, proposalHash, changes, finalHash, report: "A publicação não foi autorizada. O projeto original permanece inalterado." };
    }
    if (hashStateChanges(buildStateChanges(baseline, snapshotProject(sandboxPath))) !== finalHash) {
      emit(options, { type: "exception", attempt, report: "O candidato mudou durante a autorização de publicação.", proposalHash, finalHash });
      return { status: "REPROVADO", sandboxPath, baselinePath, attempts: attempt, tests, quality, proposalHash, changes, finalHash, report: "O estado do candidato mudou durante a autorização de publicação. Nada foi promovido." };
    }
    let publication: PublicationResult;
    try {
      publication = await publishApprovedState({ originalRoot: source, baselineRoot: baselinePath, candidateRoot: sandboxPath, expectedHash: finalHash, backupRoot: path.join(parent, "backup") });
    } catch (error) {
      emit(options, { type: "exception", attempt, report: (error as Error).message, proposalHash, finalHash });
      return { status: "REPROVADO", sandboxPath, baselinePath, attempts: attempt, tests, quality, proposalHash, changes, finalHash, report: `Publicação bloqueada: ${(error as Error).message}` };
    }
    const publishedResult: SupervisedEvolutionResult = { status: "PUBLICADO", sandboxPath, baselinePath, attempts: attempt, tests, quality, proposalHash, changes, finalHash, publication, report: `Estado publicado localmente com backup. Hash SHA-256: ${finalHash}. Nenhum commit, push ou publicação remota foi executado.` };
    try {
      emit(options, { type: "publication", attempt, approved: true, finalHash, report: "PUBLICADO" });
    } catch (error) {
      return { ...publishedResult, report: `${publishedResult.report} Publicação concluída, mas a auditoria do evento falhou: ${(error as Error).message}` };
    }
    return publishedResult;
  }
  return { status: "REPROVADO", sandboxPath, baselinePath, attempts: maxAttempts, tests, quality, proposalHash, changes: [], report: `Limite de ${maxAttempts} tentativas atingido. Última proposta: ${lastSummary || "nenhuma"}. O projeto original não foi alterado.` };
}

/**
 * Executa evolução supervisionada com State Machine persistente.
 * Suporta retomada, lock, checkpoint, quality gate e publicação.
 */
export async function runSupervisedEvolutionWithStateMachine(
  options: SupervisedEvolutionWithStateMachineOptions
): Promise<SupervisedEvolutionResult> {
  const { cycleManager, lockOwner, resume = false, cycleId, cycleConfig } = options;
  
  let cycleIdToUse = cycleId;
  let cycleSnapshot: CycleSnapshot;
  
  if (resume && cycleId) {
    const resumed = cycleManager.resumeCycle(cycleId, lockOwner);
    if (!resumed) {
      throw new Error(`Não foi possível retomar ciclo ${cycleId}: estado não retomável ou lock inválido`);
    }
    cycleSnapshot = resumed;
    cycleIdToUse = cycleId;
  } else {
    const now = new Date().toISOString();
    const config: CycleConfig = {
      type: "evolution",
      projectRoot: options.projectRoot,
      objective: options.objective,
      maxAttempts: options.maxAttempts ?? 3,
      timeoutMs: options.timeoutMs ?? 300_000,
      autoApproveExecutionAndReview: options.autoApproveExecutionAndReview ?? false,
      id: randomUUID(),
      createdAt: now,
      updatedAt: now,
    };
    const snapshot = cycleManager.createCycle(config);
    cycleSnapshot = snapshot;
    cycleIdToUse = snapshot.id;
  }

  const context: CycleExecutionContext = {
    manager: options.cycleManager,
    cycleId: cycleIdToUse,
    owner: lockOwner,
    config: {
      id: cycleSnapshot.id,
      type: "evolution",
      projectRoot: options.projectRoot,
      objective: options.objective,
      maxAttempts: options.maxAttempts ?? 3,
      timeoutMs: options.timeoutMs ?? 300_000,
      autoApproveExecutionAndReview: options.autoApproveExecutionAndReview ?? false,
      createdAt: cycleSnapshot.createdAt,
      updatedAt: cycleSnapshot.updatedAt,
    },
    state: cycleSnapshot,
  };

  const cycleIdFinal = cycleIdToUse;
  let finalResult: SupervisedEvolutionResult = { 
    status: "REPROVADO", 
    sandboxPath: "", 
    baselinePath: "", 
    attempts: 0, 
    tests: { ok: false, isolation: "host", exitCode: null, signal: null, timedOut: false, durationMs: 0, testFiles: [], output: "", report: "" }, 
    quality: { ok: false, checks: [], report: "" }, 
    changes: [], 
    report: "Limite de tentativas atingido" 
  };
  let currentSnapshot = cycleSnapshot;
  const source = fs.realpathSync(path.resolve(options.projectRoot));

  try {
    // Etapa 1: ANALYZING -> PROPOSING (setup baseline + quality gate)
    await executeCycleStep(
      context,
      "ANALYZING",
      async (state) => {
        const result = await executeBaselineAndAnalysis(state, options, source);
        return { nextState: "PROPOSING", updates: result.updates, result: result.result };
      }
    );

    // Loop de tentativas
    for (let attempt = 1; attempt <= (options.maxAttempts ?? 3); attempt++) {
      currentSnapshot = cycleManager.updateCycle(cycleIdFinal, lockOwner, { attempt });
      
      // PROPOSING -> SANDBOXING (propose)
      const proposeResult = await executeCycleStep(
        { ...context, state: currentSnapshot },
        "PROPOSING",
        async (state) => {
          const result = await executeProposeStep(state, attempt, options);
          return { nextState: "SANDBOXING", updates: result.updates, result: result.result };
        }
      );
      
      currentSnapshot = cycleManager.getCycle(cycleIdFinal)!;
      const proposal = currentSnapshot.lastProposal;
      if (!proposal) {
        return { status: "PROPOSTA_RECUSADA", sandboxPath: currentSnapshot.sandboxPath!, baselinePath: currentSnapshot.baselinePath!, attempts: attempt - 1, tests: currentSnapshot.lastTestReport!, quality: currentSnapshot.lastQualityReport, changes: [], report: "Nenhuma proposta gerada" };
      }

      const proposalHash = hashCorrectionProposal(proposal);
      currentSnapshot = cycleManager.updateCycle(cycleIdFinal, lockOwner, { proposalHash });

      // SANDBOXING -> IMPLEMENTING (apply proposal)
      await executeCycleStep(
        { ...context, state: currentSnapshot },
        "IMPLEMENTING",
        async (state) => {
          const result = await executeImplementStep(state, proposal, options);
          return { nextState: "TESTING", updates: result.updates, result: result.result };
        }
      );

      currentSnapshot = cycleManager.getCycle(cycleIdFinal)!;

      // TESTING -> VERIFYING (run tests)
      const testResult = await executeCycleStep(
        { ...context, state: currentSnapshot },
        "TESTING",
        async (state) => {
          const result = await executeTestStep(state, attempt, options);
          return { nextState: "VERIFYING", updates: result.updates, result: result.result };
        }
      );

      currentSnapshot = cycleManager.getCycle(cycleIdFinal)!;
      const tests = currentSnapshot.lastTestReport!;
      
      if (!tests.ok) {
        if (attempt < (options.maxAttempts ?? 3)) {
          cycleManager.transition(cycleIdFinal, "PROPOSING", lockOwner, { attempt, reason: "tests_failed" });
          continue;
        }
        return { status: "REPROVADO", sandboxPath: currentSnapshot.sandboxPath!, baselinePath: currentSnapshot.baselinePath!, attempts: attempt, tests, quality: currentSnapshot.lastQualityReport, changes: [], report: "Limite de tentativas atingido" };
      }

      // VERIFYING -> AWAITING_REVIEW_APPROVAL (quality gate)
      const qualityFull: { nextState?: CycleState; updates?: Partial<CycleSnapshot>; result: { qualityOk: boolean } } = await executeCycleStepFull(
        { ...context, state: currentSnapshot },
        "AWAITING_REVIEW_APPROVAL",
        async (state) => {
          const result = await executeQualityStep(state, attempt, options);
          const nextState = result.result.qualityOk ? "AWAITING_REVIEW_APPROVAL" : "QUALIDADE_REPROVADA";
          return { nextState, updates: result.updates, result: { qualityOk: result.result.qualityOk } };
        }
      );
      const qualityResult = qualityFull.result;

      currentSnapshot = cycleManager.getCycle(cycleIdFinal)!;
      if (currentSnapshot.state === "QUALIDADE_REPROVADA") {
        return { status: "QUALIDADE_REPROVADA", sandboxPath: currentSnapshot.sandboxPath!, baselinePath: currentSnapshot.baselinePath!, attempts: attempt, tests: currentSnapshot.lastTestReport!, quality: currentSnapshot.lastQualityReport, proposalHash: currentSnapshot.proposalHash, changes: currentSnapshot.changes ?? [], finalHash: currentSnapshot.finalHash, report: "Quality gate reprovado" };
      }

      // AWAITING_REVIEW_APPROVAL (human review or auto)
      const reviewFull: { nextState?: CycleState; updates?: Partial<CycleSnapshot>; result: { approved: boolean } } = await executeCycleStepFull(
        { ...context, state: currentSnapshot },
        "AWAITING_REVIEW_APPROVAL",
        async (state) => {
          const result = await executeReviewStep(state, attempt, options);
          const nextState = result.result.approved ? "AWAITING_PUBLICATION_APPROVAL" : "REVISAO_NEGADA";
          return { nextState, updates: result.updates, result: { approved: result.result.approved } };
        }
      );
      const reviewResult = reviewFull.result;

      currentSnapshot = cycleManager.getCycle(cycleIdFinal)!;
      if (currentSnapshot.state === "REVISAO_NEGADA") {
        return { status: "REVISAO_NEGADA", sandboxPath: currentSnapshot.sandboxPath!, baselinePath: currentSnapshot.baselinePath!, attempts: attempt, tests: currentSnapshot.lastTestReport!, quality: currentSnapshot.lastQualityReport, proposalHash: currentSnapshot.proposalHash, changes: currentSnapshot.changes ?? [], finalHash: currentSnapshot.finalHash, report: "Revisão negada" };
      }

      // AWAITING_PUBLICATION_APPROVAL (human publication approval)
      const pubFull: { nextState?: CycleState; updates?: Partial<CycleSnapshot>; result: { approved: boolean } } = await executeCycleStepFull(
        { ...context, state: currentSnapshot },
        "AWAITING_PUBLICATION_APPROVAL",
        async (state) => {
          const result = await executePublicationStep(state, attempt, options);
          const nextState = result.result.approved ? "PUBLICATING" : "PUBLICACAO_NAO_AUTORIZADA";
          return { nextState, updates: result.updates, result: { approved: result.result.approved } };
        }
      );
      const pubResult = pubFull.result;

      currentSnapshot = cycleManager.getCycle(cycleIdFinal)!;
      if (currentSnapshot.state === "REVISAO_NEGADA") {
        return { status: "REVISAO_NEGADA", sandboxPath: currentSnapshot.sandboxPath!, baselinePath: currentSnapshot.baselinePath!, attempts: attempt, tests: currentSnapshot.lastTestReport!, quality: currentSnapshot.lastQualityReport, proposalHash: currentSnapshot.proposalHash, changes: currentSnapshot.changes ?? [], finalHash: currentSnapshot.finalHash, report: "Revisão negada" };
      }

      currentSnapshot = cycleManager.getCycle(cycleIdFinal)!;
      if (currentSnapshot.state === "PUBLICACAO_NAO_AUTORIZADA") {
        return { status: "PUBLICACAO_NAO_AUTORIZADA", sandboxPath: currentSnapshot.sandboxPath!, baselinePath: currentSnapshot.baselinePath!, attempts: attempt, tests: currentSnapshot.lastTestReport!, quality: currentSnapshot.lastQualityReport, proposalHash: currentSnapshot.proposalHash, changes: currentSnapshot.changes ?? [], finalHash: currentSnapshot.finalHash, report: "Publicação não autorizada" };
      }

      // PUBLICATING
      const pubExecResult: { nextState?: CycleState; updates?: Partial<CycleSnapshot>; result: unknown } = await executeCycleStepFull(
        { ...context, state: currentSnapshot },
        "PUBLICATING",
        async (state) => {
          const result = await executePublicationExecuteStep(state, options);
          return { nextState: "COMPLETED", updates: result.updates, result: result.result };
        }
      );

      currentSnapshot = cycleManager.getCycle(cycleIdFinal)!;
      finalResult = {
        status: "PUBLICADO",
        sandboxPath: currentSnapshot.sandboxPath!,
        baselinePath: currentSnapshot.baselinePath!,
        attempts: attempt,
        tests: currentSnapshot.lastTestReport!,
        quality: currentSnapshot.lastQualityReport!,
        proposalHash: currentSnapshot.proposalHash,
        changes: currentSnapshot.changes!,
        finalHash: currentSnapshot.finalHash,
        publication: currentSnapshot.lastPublication,
        report: `Estado publicado. Hash: ${currentSnapshot.finalHash}`
      };
      cycleManager.transition(cycleIdFinal, "COMPLETED", lockOwner);
      break;
    }

    if (!finalResult) {
      finalResult = { status: "REPROVADO", sandboxPath: currentSnapshot.sandboxPath!, baselinePath: currentSnapshot.baselinePath!, attempts: options.maxAttempts ?? 3, tests: currentSnapshot.lastTestReport!, quality: currentSnapshot.lastQualityReport, changes: [], report: "Limite de tentativas atingido" };
    }

    return finalResult;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    try {
      cycleManager.failCycle(cycleIdFinal, lockOwner, message);
    } catch {}
    throw error;
  }
}

/** Executa baseline, analysis e quality gate inicial. */
async function executeBaselineAndAnalysis(
  state: CycleSnapshot,
  options: SupervisedEvolutionWithStateMachineOptions,
  source: string
): Promise<{ updates: Partial<CycleSnapshot>; result: unknown }> {
  const testRunner = options.testRunner ?? ((root: string, timeout?: number) => runSelfTests(root, timeout, { isolation: "docker" }));
  const qualityRunner = options.qualityRunner ?? ((root: string) => runQualityGate(root, { isolation: "docker", trustedDependenciesRoot: source }));
  
  const pkgPath = path.join(source, "package.json");
  if (!fs.existsSync(pkgPath) || (JSON.parse(fs.readFileSync(pkgPath, "utf8")) as { name?: string }).name !== "lucky") {
    throw new Error("Evolução recusada: a raiz não parece ser o projeto Lucky.");
  }

  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-evolution-"));
  const baselinePath = path.join(parent, "baseline");
  const sandboxPath = path.join(parent, "project");
  fs.mkdirSync(baselinePath);
  fs.mkdirSync(sandboxPath);
  copyProject(source, baselinePath);
  copyProject(baselinePath, sandboxPath);
  const baseline = snapshotProject(baselinePath);

  let tests = await testRunner(sandboxPath, options.timeoutMs);
  if (buildStateChanges(baseline, snapshotProject(sandboxPath)).length !== 0) {
    throw new Error("O runner alterou arquivos durante os testes da baseline.");
  }
  if (!tests.ok) {
    throw new Error("Baseline reprovada. Repare as falhas antes de iniciar evolução.");
  }

  const analysis = await analyzeProject(sandboxPath);
  
  const quality = await qualityRunner(sandboxPath);
  if (buildStateChanges(baseline, snapshotProject(sandboxPath)).length !== 0) {
    throw new Error("O quality gate alterou arquivos durante a baseline.");
  }
  if (!quality.ok) {
    throw new Error("Quality gate da baseline reprovado.");
  }

  const proposal = await options.propose({ objective: options.objective, analysis, sandboxPath, attempt: 0, previousReport: tests });
  if (!proposal) {
    throw new Error("Nenhuma proposta gerada na baseline");
  }

  return {
    updates: { sandboxPath, baselinePath, baseline, attempt: 0, lastTestReport: tests, lastQualityReport: quality, analysis: undefined },
    result: null,
  };
}

/** Gera proposta para a tentativa. */
async function executeProposeStep(
  state: CycleSnapshot,
  attempt: number,
  options: SupervisedEvolutionWithStateMachineOptions
): Promise<{ updates: Partial<CycleSnapshot>; result: CorrectionProposal | null }> {
  if (!state.sandboxPath || !state.analysis || !state.lastTestReport) {
    throw new Error("Estado inválido: sandboxPath, analysis ou lastTestReport ausente");
  }

  const proposal = await options.propose({
    objective: options.objective,
    analysis: state.analysis,
    sandboxPath: state.sandboxPath,
    attempt,
    previousReport: state.lastTestReport,
  });

  if (!proposal) {
    return { updates: { lastProposal: undefined }, result: null };
  }

  const proposalHash = hashCorrectionProposal(proposal);

  return {
    updates: { lastProposal: proposal, proposalHash, attempt },
    result: proposal,
  };
}

/** Aplica proposta no sandbox. */
async function executeImplementStep(
  state: CycleSnapshot,
  proposal: CorrectionProposal,
  options: SupervisedEvolutionWithStateMachineOptions
): Promise<{ updates: Partial<CycleSnapshot>; result: unknown }> {
  if (!state.sandboxPath) throw new Error("sandboxPath ausente");
  
  try {
    applyProposal(state.sandboxPath, proposal);
  } catch (error) {
    throw new Error(`Falha ao aplicar proposta: ${(error as Error).message}`);
  }

  return { updates: {}, result: null };
}

/** Executa testes no sandbox. */
async function executeTestStep(
  state: CycleSnapshot,
  attempt: number,
  options: SupervisedEvolutionWithStateMachineOptions
): Promise<{ updates: Partial<CycleSnapshot>; result: TestRunResult }> {
  const testRunner = options.testRunner ?? ((root: string, timeout?: number) => runSelfTests(root, timeout, { isolation: "docker" }));
  
  if (!state.sandboxPath || !state.baselinePath) throw new Error("sandboxPath ou baselinePath ausente");
  
  const tests = await testRunner(state.sandboxPath, options.timeoutMs);
  
  if (buildStateChanges(snapshotProject(state.sandboxPath), snapshotProject(state.sandboxPath)).length !== 0) {
    throw new Error("O runner alterou arquivos durante os testes do candidato.");
  }

  const changes = buildStateChanges(
    snapshotProject(state.baselinePath),
    snapshotProject(state.sandboxPath)
  );
  const finalHash = hashStateChanges(changes);

  return {
    updates: { lastTestReport: tests, changes, finalHash },
    result: tests,
  };
}

/** Executa quality gate. */
async function executeQualityStep(
  state: CycleSnapshot,
  attempt: number,
  options: SupervisedEvolutionWithStateMachineOptions
): Promise<{ updates: Partial<CycleSnapshot>; result: { qualityOk: boolean } }> {
  const qualityRunner = options.qualityRunner ?? ((root: string) => runQualityGate(root, { isolation: "docker", trustedDependenciesRoot: state.baselinePath }));
  
  if (!state.sandboxPath) throw new Error("sandboxPath ausente");
  
  const quality = await qualityRunner(state.sandboxPath);
  
  if (buildStateChanges(snapshotProject(state.sandboxPath), snapshotProject(state.sandboxPath)).length !== 0) {
    throw new Error("O quality gate alterou arquivos do candidato.");
  }
  if (!quality.ok) {
    return { updates: { lastQualityReport: quality }, result: { qualityOk: false } };
  }

  return { updates: { lastQualityReport: quality }, result: { qualityOk: true } };
}

/** Executa revisão (aprovação humana ou auto). */
async function executeReviewStep(
  state: CycleSnapshot,
  attempt: number,
  options: SupervisedEvolutionWithStateMachineOptions
): Promise<{ updates: Partial<CycleSnapshot>; result: { approved: boolean } }> {
  const { lastSummary, lastTestReport, sandboxPath, baselinePath, proposalHash, changes, finalHash, lastQualityReport, attempt: currentAttempt } = state;
  
  if (!lastSummary || !lastTestReport || !sandboxPath || !baselinePath || !proposalHash || !changes || !finalHash || !lastQualityReport) {
    throw new Error("Estado inválido para revisão");
  }

  let approved: boolean;
  if (options.autoApproveExecutionAndReview) {
    approved = true;
  } else {
    approved = await options.approveReview({
      summary: lastSummary,
      sandboxPath,
      baselinePath,
      testReport: lastTestReport,
      quality: lastQualityReport,
      attempts: currentAttempt,
      proposalHash,
      changes: changes.map((c) => ({ ...c })),
      finalHash,
    });
  }

  return { updates: {}, result: { approved } };
}

/** Executa autorização de publicação (humana). */
async function executePublicationStep(
  state: CycleSnapshot,
  attempt: number,
  options: SupervisedEvolutionWithStateMachineOptions
): Promise<{ updates: Partial<CycleSnapshot>; result: { approved: boolean } }> {
  const { sandboxPath, baselinePath, lastTestReport, lastQualityReport, attempt: currentAttempt, changes, finalHash } = state;
  
  if (!sandboxPath || !baselinePath || !lastTestReport || !lastQualityReport || !changes || !finalHash) {
    throw new Error("Estado inválido para publicação");
  }

  let approved: boolean;
  if (options.autoApproveExecutionAndReview) {
    // Publicação NUNCA é automática
    approved = false;
  } else {
    approved = await options.authorizePublication({
      sandboxPath,
      baselinePath,
      testReport: lastTestReport,
      quality: lastQualityReport,
      attempts: currentAttempt,
      changes: changes.map((c) => ({ ...c })),
      finalHash,
    });
  }

  return { updates: {}, result: { approved } };
}

/** Executa publicação efetiva. */
async function executePublicationExecuteStep(
  state: CycleSnapshot,
  options: SupervisedEvolutionWithStateMachineOptions
): Promise<{ updates: Partial<CycleSnapshot>; result: PublicationResult }> {
  const { sandboxPath, baselinePath, sourceRoot, lastTestReport, lastQualityReport, attempt, changes, finalHash } = state;
  
  if (!sandboxPath || !baselinePath || !lastTestReport || !lastQualityReport || !changes || !finalHash) {
    throw new Error("Estado inválido para publicação efetiva");
  }

  const publication = await publishApprovedState({
    originalRoot: state.projectRoot,
    baselineRoot: baselinePath,
    candidateRoot: sandboxPath,
    expectedHash: finalHash,
    backupRoot: path.join(path.dirname(sandboxPath), "backup"),
  });

  return {
    updates: { lastPublication: publication, state: "COMPLETED" as CycleState },
    result: publication,
  };
}
