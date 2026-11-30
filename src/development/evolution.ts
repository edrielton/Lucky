import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { analyzeProject, type ProjectAnalysis } from "./analysis.ts";
import {
  applyProposal,
  copyProject,
  hashCorrectionProposal,
  type CorrectionProposal,
  type DevelopmentAuditEvent,
  type ProposedFileChange,
} from "./supervised.ts";
import { buildStateChanges, hashStateChanges, snapshotProject, type StateChange } from "./state.ts";
import { runSelfTests, type TestRunResult } from "../testing/runner.ts";
import { runQualityGate, type QualityGateResult } from "../testing/quality.ts";
import { requireSandboxCapability } from "../security/sandbox.ts";
import { publishApprovedState, type PublicationResult } from "./publication.ts";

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
  /** Injeções exclusivas para testes unitários; produção sempre usa Docker. */
  sandboxGuard?: () => void;
  testRunner?: (root: string, timeoutMs?: number) => Promise<TestRunResult>;
  qualityRunner?: (root: string) => Promise<QualityGateResult>;
}

export interface SupervisedEvolutionResult {
  status: "BASELINE_REPROVADA" | "PROPOSTA_RECUSADA" | "EXECUCAO_NAO_AUTORIZADA" | "QUALIDADE_REPROVADA" | "REVISAO_NEGADA" | "PUBLICACAO_NAO_AUTORIZADA" | "PUBLICADO" | "REPROVADO";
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
  (options.sandboxGuard ?? requireSandboxCapability)();
  const testRunner = options.testRunner ?? ((root: string, timeout?: number) => runSelfTests(root, timeout, { isolation: "docker" }));
  const qualityRunner = options.qualityRunner ?? ((root: string) => runQualityGate(root, { isolation: "docker", trustedDependenciesRoot: source }));
  const source = fs.realpathSync(path.resolve(options.projectRoot));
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
    const authorized = await options.authorizeExecution({ attempt, summary: proposal.summary, changes: presentedChanges, sandboxPath, proposalHash });
    if (hashCorrectionProposal(proposal) !== proposalHash || hashCorrectionProposal({ summary: proposal.summary, changes: presentedChanges }) !== proposalHash) {
      emit(options, { type: "exception", attempt, report: "A proposta mudou durante a autorização.", proposalHash });
      return { status: "REPROVADO", sandboxPath, baselinePath, attempts: attempt, tests, quality, proposalHash, changes: [], report: "A proposta mudou durante a autorização. Alteração e execução bloqueadas." };
    }
    emit(options, { type: "execution", attempt, approved: authorized, summary: proposal.summary, proposalHash });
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

    const approved = await options.approveReview({ summary: lastSummary, sandboxPath, baselinePath, testReport: tests, quality, attempts: attempt, proposalHash, changes: changes.map((change) => ({ ...change })), finalHash });
    emit(options, { type: "review", attempt, approved, summary: lastSummary, proposalHash, finalHash });
    if (!approved) {
      return { status: "REVISAO_NEGADA", sandboxPath, baselinePath, attempts: attempt, tests, quality, proposalHash, changes, finalHash, report: "A revisão humana foi negada. Nenhum arquivo foi promovido ao projeto original." };
    }
    if (hashStateChanges(buildStateChanges(baseline, snapshotProject(sandboxPath))) !== finalHash) {
      emit(options, { type: "exception", attempt, report: "O candidato mudou durante a revisão.", proposalHash, finalHash });
      return { status: "REPROVADO", sandboxPath, baselinePath, attempts: attempt, tests, quality, proposalHash, changes, finalHash, report: "O estado do candidato mudou durante a revisão. A aprovação foi invalidada." };
    }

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
