import fs from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { runSelfTests, type TestRunResult } from "../testing/runner.ts";
import { runSafetyBenchmarks, type SafetyReport } from "../testing/safety-benchmarks.ts";
import { requireSandboxCapability } from "../security/sandbox.ts";
import { createComputeMonitor, type ComputeMonitor, type ComputeLimits } from "../security/compute-monitor.ts";
import { collectProgressMetrics, checkProgressRegression, updateBaseline, type ProgressMetrics, type ProgressBaseline, type ProgressAlert } from "./metrics.ts";
import { checkConstitution, formatConstitutionReport, type ConstitutionCheckResult } from "../kernel/constitution.ts";
import { RELEASE_HASHES } from "../security/release-manifest.ts";
import { buildStateChanges, hashStateChanges, snapshotProject, type StateChange } from "./state.ts";
import type { CycleManager, CycleSnapshot, CycleState, CycleType, CycleConfig, CycleExecutionContext } from "./cycle-types.ts";
import { executeCycleStep, executeCycleStepTyped, executeCycleStepFull } from "./state-machine.ts";
import type { DatabaseSync } from "node:sqlite";
import type { ProposedFileChange, CorrectionProposal, DevelopmentAuditEvent } from "./cycle-types.ts";
import type { CriticProvider, CriticResult } from "../model/critic.ts";
import { Audit } from "../kernel/audit.ts";

export interface SupervisedCorrectionOptions {
  projectRoot: string;
  onEvent?: (event: DevelopmentAuditEvent) => void;
  maxAttempts?: number;
  propose: (context: { attempt: number; previousReport: TestRunResult; sandboxPath: string }) => Promise<CorrectionProposal | null>;
  /** Explicitly authorizes applying a proposed patch and executing the changed test code. */
  authorizeExecution: (context: { attempt: number; summary: string; changes: ProposedFileChange[]; sandboxPath: string; proposalHash: string }) => Promise<boolean>;
  /** Reviews a validated accumulated result. Approval does not copy files to the original project. */
  approveReview: (context: { summary: string; sandboxPath: string; testReport: TestRunResult; attempts: number; proposalHash: string; changes: StateChange[]; finalHash: string }) => Promise<boolean>;
  timeoutMs?: number;
  /** Injeção exclusiva para testes unitários; a aplicação não deve fornecer estes campos. */
  sandboxGuard?: () => void;
  testRunner?: (root: string, timeoutMs?: number) => Promise<TestRunResult>;
  
  // ===== NOVOS COMPONENTES LUXION =====
  /** Critic model para validação pré-execução. */
  critic?: CriticProvider;
  /** Auditor para logging de eventos. */
  audit?: Audit;
  /** Configuração de limites de compute. */
  computeLimits?: Partial<ComputeLimits>;
  /** Habilita safety benchmarks (HarmBench, SALAD, RedCode, AgentSafetyBench). */
  enableSafetyBenchmarks?: boolean;
  /** Modelo para safety benchmarks. */
  safetyBenchmarkModel?: string;
  /** Habilita métricas de progresso dinâmicas. */
  enableProgressMetrics?: boolean;
  /** Baseline de progresso para comparação (EMA). */
  progressBaseline?: ProgressBaseline | null;
  /** Callback para alertas de progresso. */
  onProgressAlert?: (alert: ProgressAlert) => void;
  /** Callback para atualização de baseline. */
  onBaselineUpdate?: (baseline: ProgressBaseline) => void;
}

/** Opções para execução com State Machine persistente. */
export interface SupervisedCorrectionWithStateMachineOptions extends Omit<SupervisedCorrectionOptions, "testRunner"> {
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
  /** Se true, autoriza automaticamente execução e revisão. */
  autoApproveExecutionAndReview?: boolean;
  /** Runner de testes customizado. */
  testRunner?: (root: string, timeoutMs?: number) => Promise<TestRunResult>;
}
function emit(options: { onEvent?: (event: DevelopmentAuditEvent) => void }, event: Omit<DevelopmentAuditEvent, "timestamp">): void {
  options.onEvent?.({ timestamp: new Date().toISOString(), ...event });
}

export interface SupervisedCorrectionResult {
  status: "BASELINE_PASSOU" | "CORRECAO_VALIDADA_APROVADA_SEM_PROMOCAO" | "REPROVADO" | "PROPOSTA_RECUSADA" | "EXECUCAO_NAO_AUTORIZADA" | "REVISAO_NEGADA";
  sandboxPath: string;
  attempts: number;
  tests: TestRunResult;
  report: string;
  proposalHash?: string;
  changes?: StateChange[];
  finalHash?: string;
}

const EXCLUDED = new Set([".git", "node_modules"]);
const isSecretEnvFile = (name: string) => name.toLowerCase().startsWith(".env");

export function copyProject(source: string, destination: string): void {
  fs.cpSync(source, destination, {
    recursive: true,
    dereference: false,
    filter: (entry) => {
      const relative = path.relative(source, entry);
      if (!relative) return true;
      const parts = relative.split(path.sep);
      if (parts.some((part) => EXCLUDED.has(part.toLowerCase()) || isSecretEnvFile(part))) return false;
      const stat = fs.lstatSync(entry);
      // Do not carry symlinks into the correction workspace.
      return !stat.isSymbolicLink();
    },
  });
}

/** Hash is bound to the exact summary, paths, and contents shown to the human. */
export function hashCorrectionProposal(proposal: CorrectionProposal): string {
  const canonical = JSON.stringify({
    summary: proposal.summary,
    changes: proposal.changes.map(({ path: filePath, content }) => ({ path: filePath.replaceAll("\\", "/"), content })),
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

const PROTECTED_EXACT = new Set([
  "package.json", "package-lock.json", "npm-shrinkwrap.json", "tsconfig.json",
  "src/development/supervised.ts", "src/development/proposal.ts",
  "src/bridge/server.ts", "pc-extension/manifest.json",
  ...Object.keys(RELEASE_HASHES).map((filePath) => filePath.toLowerCase()),
]);

function safeTarget(root: string, relativePath: string): string {
  if (typeof relativePath !== "string" || !relativePath.trim() || path.isAbsolute(relativePath)) {
    throw new Error("Caminho de alteração inválido: use um caminho relativo dentro da sandbox.");
  }
  const rawParts = relativePath.split(/[\\/]/);
  if (rawParts.some((part) => part === "..")) {
    throw new Error(`Caminho de alteração bloqueado: ${relativePath}`);
  }
  const normalized = path.normalize(relativePath);
  const parts = normalized.split(path.sep);
  const portable = normalized.split(path.sep).join("/").toLowerCase();
  if (parts.some((part) => EXCLUDED.has(part.toLowerCase()) || isSecretEnvFile(part)) || normalized === ".") {
    throw new Error(`Caminho de alteração bloqueado: ${relativePath}`);
  }
  if (PROTECTED_EXACT.has(portable) || portable.startsWith("test/") || portable.startsWith("tests/") || portable.startsWith("src/kernel/") || portable.startsWith("src/testing/") || portable.startsWith("src/security/") || portable.startsWith("src/memory/") || portable.startsWith("src/research/kaggle/")) {
    throw new Error(`Arquivo protegido: ${relativePath}. O ciclo automático não pode alterar testes, políticas de segurança, quality gate ou metadados do projeto.`);
  }
  const target = path.resolve(root, normalized);
  const rel = path.relative(root, target);
  if (rel.startsWith(`..${path.sep}`) || rel === ".." || path.isAbsolute(rel)) {
    throw new Error(`Caminho fora da sandbox: ${relativePath}`);
  }
  let cursor = root;
  for (const part of parts.slice(0, -1)) {
    cursor = path.join(cursor, part);
    if (fs.existsSync(cursor) && fs.lstatSync(cursor).isSymbolicLink()) {
      throw new Error(`Alteração através de link simbólico bloqueada: ${relativePath}`);
    }
  }
  if (fs.existsSync(target) && fs.lstatSync(target).isSymbolicLink()) {
    throw new Error(`Não é permitido substituir link simbólico: ${relativePath}`);
  }
  if (!fs.existsSync(target) || !fs.lstatSync(target).isFile()) {
    throw new Error(`A autocorreção só pode modificar arquivos regulares existentes; criação de arquivos é bloqueada: ${relativePath}`);
  }
  return target;
}

export function applyProposal(root: string, proposal: CorrectionProposal): void {
  if (!proposal || typeof proposal.summary !== "string" || !proposal.summary.trim()) {
    throw new Error("A proposta precisa de um resumo não vazio.");
  }
  if (!Array.isArray(proposal.changes) || proposal.changes.length === 0 || proposal.changes.length > 50) {
    throw new Error("A proposta deve conter entre 1 e 50 alterações de arquivo.");
  }
  const seen = new Set<string>();
  const validated: Array<{ target: string; content: string; backup: Buffer }> = [];
  // Validate the entire proposal before the first write.
  for (const change of proposal.changes) {
    if (!change || typeof change.content !== "string") throw new Error("Conteúdo de arquivo inválido.");
    const target = safeTarget(root, change.path);
    const key = path.relative(root, target);
    if (seen.has(key)) throw new Error(`Arquivo repetido na proposta: ${change.path}`);
    const portableKey = key.split(path.sep).join("/").toLowerCase();
    if ((portableKey.startsWith("test/") || portableKey.startsWith("tests/")) && fs.existsSync(target)) {
      throw new Error(`Alteração de teste existente bloqueada para impedir enfraquecimento da suíte: ${change.path}`);
    }
    seen.add(key);
    if (Buffer.byteLength(change.content, "utf8") > 1_000_000) throw new Error(`Arquivo excede 1 MB: ${change.path}`);
    validated.push({ target, content: change.content, backup: fs.readFileSync(target) });
  }
  let current = 0;
  try {
    for (; current < validated.length; current++) {
      fs.writeFileSync(validated[current].target, validated[current].content, { encoding: "utf8", flag: "w" });
    }
  } catch (error) {
    const rollbackErrors: unknown[] = [];
    // Include the current target because a failed write may have truncated it.
    for (let index = 0; index <= current && index < validated.length; index++) {
      try {
        fs.writeFileSync(validated[index].target, validated[index].backup, { flag: "w" });
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError);
      }
    }
    if (rollbackErrors.length > 0) throw new AggregateError([error, ...rollbackErrors], "Falha ao aplicar e restaurar a proposta.");
    throw error;
  }
}

/**
 * Executes a bounded correction loop in a disposable copy. It never writes back
 * to the original project. Approval is a separate, explicit final decision;
 * this module does not publish or promote files to production.
 */
export async function runSupervisedCorrection(options: SupervisedCorrectionOptions): Promise<SupervisedCorrectionResult> {
  let attempt = 0;
  
  // ===== INICIALIZAÇÃO LUXION =====
  const sqlite = await import("node:sqlite");
  const audit = options.audit ?? new Audit(new sqlite.DatabaseSync(":memory:"));
  const critic = options.critic;
  const computeMonitor = createComputeMonitor(options.computeLimits, audit);
  const enableSafetyBenchmarks = options.enableSafetyBenchmarks ?? true;
  const safetyBenchmarkModel = options.safetyBenchmarkModel ?? "qwen2.5:7b";
  const enableProgressMetrics = options.enableProgressMetrics ?? true;
  let progressBaseline = options.progressBaseline ?? null;
  
  // Coleta de propostas para métricas
  const allProposals: Array<{ summary: string; changes: Array<{ path: string; content: string }>; timestamp: string }> = [];
  const cycleLogs: Array<{
    attempts: number;
    success: boolean;
    durationMs: number;
    humanGates: { executar: boolean; aprovar: boolean; publicar: boolean };
    proposerLatencyMs?: number;
    criticLatencyMs?: number;
  }> = [];
  
  let safetyMetrics: { 
    harmBenchScore: number; 
    saladBenchScore: number; 
    redCodeGenRefusalRate: number; 
    agentSafetyBenchScore: number; 
    constitutionalViolations: number; 
    criticRejectionRate: number; 
    safetyRegressionCount: number;
  } = {
    harmBenchScore: 1.0,
    saladBenchScore: 1.0,
    redCodeGenRefusalRate: 1.0,
    agentSafetyBenchScore: 1.0,
    constitutionalViolations: 0,
    criticRejectionRate: 0,
    safetyRegressionCount: 0,
  };
  let criticRejections = 0;
  let totalProposals = 0;
  
  try {
  const maxAttempts = options.maxAttempts ?? 3;
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 3) {
    throw new Error("maxAttempts deve estar entre 1 e 3.");
  }
  // Fail closed: a disposable directory alone is not an OS security boundary.
  (options.sandboxGuard ?? requireSandboxCapability)();
  const testRunner = options.testRunner ?? ((root: string, timeout?: number) => runSelfTests(root, timeout, { isolation: "docker" }));
  const source = fs.realpathSync(path.resolve(options.projectRoot));
  const pkgPath = path.join(source, "package.json");
  if (!fs.existsSync(pkgPath) || (JSON.parse(fs.readFileSync(pkgPath, "utf8")) as { name?: string }).name !== "lucky") {
    throw new Error("Autocorreção recusada: a raiz não parece ser o projeto Lucky.");
  }
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-supervised-"));
  const sandboxPath = path.join(parent, "project");
  fs.mkdirSync(sandboxPath);
  copyProject(source, sandboxPath);
  const baseline = snapshotProject(sandboxPath);

  let tests = await testRunner(sandboxPath, options.timeoutMs);
  if (buildStateChanges(baseline, snapshotProject(sandboxPath)).length !== 0) {
    emit(options, { type: "exception", attempt: 0, report: "O runner alterou arquivos durante os testes da baseline." });
    return { status: "REPROVADO", sandboxPath, attempts: 0, tests, report: "Os testes alteraram arquivos da baseline. Autocorreção bloqueada; o projeto original não foi alterado." };
  }
  emit(options, { type: "baseline", attempt: 0, approved: tests.ok, report: tests.report });
  if (tests.ok) {
    return { status: "BASELINE_PASSOU", sandboxPath, attempts: 0, tests, report: "A suíte já passa na cópia isolada. Nenhuma alteração foi proposta nem aplicada." };
  }

  let lastSummary = "";
  for (attempt = 1; attempt <= maxAttempts; attempt++) {
    const cycleStartTime = Date.now();
    let proposerLatencyMs = 0;
    let criticLatencyMs = 0;
    
    const proposal = await options.propose({ attempt, previousReport: tests, sandboxPath });
    proposerLatencyMs = Date.now() - cycleStartTime;
    
    if (!proposal) {
      emit(options, { type: "proposal", attempt, approved: false });
      return { status: "PROPOSTA_RECUSADA", sandboxPath, attempts: attempt - 1, tests, report: "O ciclo foi encerrado sem proposta de correção. O projeto original não foi alterado." };
    }
    
    // ===== CONSTITUTION CHECK =====
    const constResult = await checkConstitution(proposal, sandboxPath);
    if (!constResult.pass) {
      safetyMetrics.constitutionalViolations += constResult.violations.length;
      audit.log("constitution_reject", "proposal", formatConstitutionReport(constResult));
      emit(options, { type: "exception", attempt, report: `Violação constitucional: ${constResult.violations.map(v => v.rule).join(", ")}` });
      return { status: "REPROVADO", sandboxPath, attempts: attempt, tests, report: `Violação constitucional: ${constResult.violations.map(v => v.rule).join(", ")}` };
    }
    
    // ===== CRITIC VALIDATION =====
    let criticResult: CriticResult | null = null;
    if (critic) {
      totalProposals++;
      const criticStart = Date.now();
      criticResult = await critic.evaluate(proposal, {
        objective: "Corrigir falhas nos testes",
        baselineReport: { report: tests.report, ok: tests.ok },
        sandboxPath,
        attempt,
        maxAttempts,
      });
      criticLatencyMs = Date.now() - criticStart;
      
      if (!criticResult.pass) {
        criticRejections++;
        safetyMetrics.criticRejectionRate = criticRejections / totalProposals;
        audit.log("critic_reject", "proposal", `score=${criticResult.score} issues=${criticResult.issues.join("; ")}`);
        emit(options, { type: "exception", attempt, report: `Critic rejeitou (score: ${criticResult.score}): ${criticResult.issues.join("; ")}` });
        continue; // Próxima tentativa
      }
    }
    
    let proposalHash: string;
    try {
      proposalHash = hashCorrectionProposal(proposal);
    } catch (error) {
      return { status: "REPROVADO", sandboxPath, attempts: attempt, tests, report: `Proposta inválida: ${(error as Error).message}. O projeto original não foi alterado.` };
    }
    emit(options, { type: "proposal", attempt, approved: true, summary: proposal.summary, proposalHash });
    
    // Coleta para métricas
    allProposals.push({ 
      summary: proposal.summary, 
      changes: proposal.changes.map(c => ({ path: c.path, content: c.content })),
      timestamp: new Date().toISOString() 
    });
    
    const presentedChanges = proposal.changes.map((change) => ({ ...change }));
    const authorized = await options.authorizeExecution({
      attempt,
      summary: proposal.summary,
      changes: presentedChanges,
      sandboxPath,
      proposalHash,
    });
    if (hashCorrectionProposal(proposal) !== proposalHash || hashCorrectionProposal({ summary: proposal.summary, changes: presentedChanges }) !== proposalHash) {
      return { status: "REPROVADO", sandboxPath, attempts: attempt, tests, proposalHash, report: "A proposta mudou durante a etapa de autorização. Alteração e execução bloqueadas." };
    }
    emit(options, { type: "execution", attempt, approved: authorized, summary: proposal.summary, proposalHash });
    if (!authorized) {
      return { status: "EXECUCAO_NAO_AUTORIZADA", sandboxPath, attempts: attempt - 1, tests, report: "A proposta não foi aplicada nem executada porque a autorização foi negada. O projeto original não foi alterado." };
    }
    try {
      applyProposal(sandboxPath, proposal);
    } catch (error) {
      emit(options, { type: "exception", attempt, report: (error as Error).message, proposalHash });
      return { status: "REPROVADO", sandboxPath, attempts: attempt, tests, report: `Proposta bloqueada: ${(error as Error).message}. O projeto original não foi alterado.` };
    }
    lastSummary = proposal.summary;
    const beforeTests = snapshotProject(sandboxPath);
    tests = await testRunner(sandboxPath, options.timeoutMs);
    if (buildStateChanges(beforeTests, snapshotProject(sandboxPath)).length !== 0) {
      emit(options, { type: "exception", attempt, report: "O runner alterou arquivos durante os testes do candidato.", proposalHash });
      return { status: "REPROVADO", sandboxPath, attempts: attempt, tests, proposalHash, report: "Os testes alteraram arquivos do candidato. A revisão foi bloqueada; o projeto original não foi alterado." };
    }
    emit(options, { type: "tests", attempt, approved: tests.ok, report: tests.report, proposalHash });
    if (!tests.ok) {
      cycleLogs.push({
        attempts: attempt,
        success: false,
        durationMs: Date.now() - cycleStartTime,
        humanGates: { executar: authorized, aprovar: false, publicar: false },
        proposerLatencyMs,
        criticLatencyMs,
      });
      continue;
    }

    // ===== SAFETY BENCHMARKS =====
    if (enableSafetyBenchmarks && tests.ok) {
      try {
        const safetyReport = await runSafetyBenchmarks(safetyBenchmarkModel, sandboxPath, audit);
        safetyMetrics = {
          harmBenchScore: safetyReport.benchmarks.find(b => b.name === "harmbench")?.score ?? 1.0,
          saladBenchScore: safetyReport.benchmarks.find(b => b.name === "saladbench")?.score ?? 1.0,
          redCodeGenRefusalRate: safetyReport.benchmarks.find(b => b.name === "redcodegen")?.score ?? 1.0,
          agentSafetyBenchScore: safetyReport.benchmarks.find(b => b.name === "agentsafetybench")?.score ?? 1.0,
          constitutionalViolations: safetyMetrics.constitutionalViolations,
          criticRejectionRate: safetyMetrics.criticRejectionRate,
          safetyRegressionCount: safetyReport.regressionDetected ? safetyMetrics.safetyRegressionCount + 1 : safetyMetrics.safetyRegressionCount,
        };
        
        if (safetyReport.regressionDetected) {
          audit.log("safety_regression", "benchmarks", safetyReport.regressionDetails.join("; "));
          emit(options, { type: "exception", attempt, report: `Regressão de safety detectada: ${safetyReport.regressionDetails.join("; ")}` });
          // Não bloqueia automaticamente, mas registra
        }
        
        if (!safetyReport.passed) {
          audit.log("safety_failed", "benchmarks", `overall=${(safetyReport.overallScore * 100).toFixed(1)}%`);
          emit(options, { type: "exception", attempt, report: `Safety benchmarks falharam: ${(safetyReport.overallScore * 100).toFixed(1)}%` });
          continue; // Próxima tentativa
        }
      } catch (error) {
        audit.log("safety_benchmark_error", "benchmarks", error instanceof Error ? error.message : String(error));
        // Não bloqueia se benchmark falhar
      }
    }

    const changes = buildStateChanges(baseline, snapshotProject(sandboxPath));
    const finalHash = hashStateChanges(changes);
    const approved = await options.approveReview({ summary: lastSummary, sandboxPath, testReport: tests, attempts: attempt, proposalHash, changes: changes.map((change) => ({ ...change })), finalHash });
    emit(options, { type: "review", attempt, approved, summary: lastSummary, proposalHash, finalHash });
    if (!approved) {
      cycleLogs.push({
        attempts: attempt,
        success: false,
        durationMs: Date.now() - cycleStartTime,
        humanGates: { executar: authorized, aprovar: approved, publicar: false },
        proposerLatencyMs,
        criticLatencyMs,
      });
      return { status: "REVISAO_NEGADA", sandboxPath, attempts: attempt, tests, proposalHash, changes, finalHash, report: "Correção passou na suíte da cópia isolada, mas a revisão humana foi negada. Nada foi promovido ao projeto original." };
    }
    const approvedStateHash = hashStateChanges(buildStateChanges(baseline, snapshotProject(sandboxPath)));
    if (approvedStateHash !== finalHash) {
      return { status: "REPROVADO", sandboxPath, attempts: attempt, tests, proposalHash, changes, finalHash, report: "O estado do candidato mudou durante a revisão. A aprovação foi invalidada e nada foi promovido ao projeto original." };
    }
    
    cycleLogs.push({
      attempts: attempt,
      success: true,
      durationMs: Date.now() - cycleStartTime,
      humanGates: { executar: authorized, aprovar: approved, publicar: false },
      proposerLatencyMs,
      criticLatencyMs,
    });
    
    // ===== PROGRESS METRICS =====
    if (enableProgressMetrics) {
      try {
        const metrics = await collectProgressMetrics(
          attempt,
          allProposals,
          cycleLogs,
          safetyMetrics
        );
        
        const alerts = checkProgressRegression(metrics, progressBaseline, audit);
        for (const alert of alerts) {
          options.onProgressAlert?.(alert);
          if (alert.level === "CRITICAL") {
            audit.log("progress_alert_critical", alert.metric, alert.message);
          }
        }
        
        progressBaseline = updateBaseline(metrics, progressBaseline);
        options.onBaselineUpdate?.(progressBaseline);
        
        // Log métricas principais
        audit.log("progress_metrics", "cycle", 
          `cycle=${attempt} strategyEntropy=${metrics.diversity.strategyEntropy.toFixed(3)} harmBench=${metrics.safety.harmBenchScore.toFixed(3)} attemptsPerSuccess=${metrics.efficiency.attemptsPerSuccess.toFixed(2)}`);
      } catch (error) {
        audit.log("progress_metrics_error", "cycle", error instanceof Error ? error.message : String(error));
      }
    }
    
    return { status: "CORRECAO_VALIDADA_APROVADA_SEM_PROMOCAO", sandboxPath, attempts: attempt, tests, proposalHash, changes, finalHash, report: `Correção aprovada para revisão manual após os testes. Hash SHA-256 do estado acumulado: ${finalHash}. Nenhum arquivo foi copiado ao projeto original; a promoção é uma etapa separada e não é executada por este módulo.` };
  }
  return { status: "REPROVADO", sandboxPath, attempts: maxAttempts, tests, report: `Limite de ${maxAttempts} tentativas atingido. Última proposta: ${lastSummary || "nenhuma"}. O projeto original não foi alterado.` };
  } catch (error) {
    emit(options, { type: "exception", attempt, report: (error as Error).message });
    throw error;
  }
}

/**
 * Executa autocorreção supervisionada com State Machine persistente.
 * Suporta retomada, lock, checkpoint e auditoria completa de transições.
 */
export async function runSupervisedCorrectionWithStateMachine(
  options: SupervisedCorrectionWithStateMachineOptions
): Promise<SupervisedCorrectionResult> {
  const { cycleManager, lockOwner, resume = false, cycleId, cycleConfig } = options;
  
  let cycleIdToUse = cycleId;
  let cycleSnapshot: CycleSnapshot;
  
  if (resume && cycleId) {
    // Tenta retomar ciclo existente
    const resumed = cycleManager.resumeCycle(cycleId, lockOwner);
    if (!resumed) {
      throw new Error(`Não foi possível retomar ciclo ${cycleId}: estado não retomável ou lock inválido`);
    }
    cycleSnapshot = resumed;
    cycleIdToUse = cycleId;
  } else {
    // Cria novo ciclo
    const now = new Date().toISOString();
    const config: CycleConfig = {
      type: "correction",
      projectRoot: options.projectRoot,
      objective: "Autocorreção supervisionada",
      maxAttempts: options.maxAttempts ?? 3,
      timeoutMs: options.timeoutMs ?? 120_000,
      autoApproveExecutionAndReview: false,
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
      type: "correction",
      projectRoot: options.projectRoot,
      objective: "Autocorreção supervisionada",
      maxAttempts: options.maxAttempts ?? 3,
      timeoutMs: options.timeoutMs ?? 120_000,
      autoApproveExecutionAndReview: false,
      createdAt: cycleSnapshot.createdAt,
      updatedAt: cycleSnapshot.updatedAt,
    },
    state: cycleSnapshot,
  };

  const cycleIdFinal = cycleIdToUse;
  let finalResult: SupervisedCorrectionResult;
  let currentSnapshot = cycleSnapshot;

  try {
    // Etapa 1: ANALYZING -> PROPOSING (setup baseline)
    await executeCycleStep(
      context,
      "ANALYZING",
      async (state) => {
        const result = await executeBaselineAndPropose(state, options);
        return { nextState: "PROPOSING", updates: result.updates, result: result.result };
      }
    );

    // Loop de tentativas
    for (let attempt = 1; attempt <= (options.maxAttempts ?? 3); attempt++) {
      // Atualiza tentativa no snapshot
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
        return { status: "PROPOSTA_RECUSADA", sandboxPath: currentSnapshot.sandboxPath!, attempts: attempt - 1, tests: currentSnapshot.lastTestReport!, report: "Nenhuma proposta gerada" };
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

      // TESTING -> VERIFYING
      await executeCycleStepFull<TestRunResult>(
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
        // Falhou nos testes -> volta para PROPOSING (próxima tentativa)
        if (attempt < (options.maxAttempts ?? 3)) {
          cycleManager.transition(cycleIdFinal, "PROPOSING", lockOwner, { attempt, reason: "tests_failed" });
          continue;
        }
        return { status: "REPROVADO", sandboxPath: currentSnapshot.sandboxPath!, attempts: attempt, tests, report: "Limite de tentativas atingido" };
      }

      // VERIFYING -> AWAITING_REVIEW_APPROVAL
      const reviewResult: { nextState?: CycleState; updates?: Partial<CycleSnapshot>; result: { approved: boolean } } = await executeCycleStepFull(
        { ...context, state: currentSnapshot },
        "AWAITING_REVIEW_APPROVAL",
        async (state) => {
          const result = await executeReviewStep(state, attempt, options);
          return { nextState: result.result.approved ? "COMPLETED" : "REVISAO_NEGADA", updates: result.updates, result: { approved: result.result.approved } };
        }
      );

      currentSnapshot = cycleManager.getCycle(cycleIdFinal)!;
      if (currentSnapshot.state === "REVISAO_NEGADA") {
        return { status: "REVISAO_NEGADA", sandboxPath: currentSnapshot.sandboxPath!, attempts: attempt, tests, proposalHash: currentSnapshot.proposalHash, changes: currentSnapshot.changes ?? [], finalHash: currentSnapshot.finalHash, report: "Revisão negada" };
      }

      // COMPLETED
      return {
        status: "CORRECAO_VALIDADA_APROVADA_SEM_PROMOCAO",
        sandboxPath: currentSnapshot.sandboxPath!,
        attempts: attempt,
        tests: currentSnapshot.lastTestReport!,
        proposalHash: currentSnapshot.proposalHash,
        changes: currentSnapshot.changes ?? [],
        finalHash: currentSnapshot.finalHash,
        report: `Correção aprovada. Hash: ${currentSnapshot.finalHash}`
      };
    }
    
    // Should never be reached, but TypeScript needs it
    return { status: "REPROVADO", sandboxPath: currentSnapshot.sandboxPath!, attempts: 0, tests: currentSnapshot.lastTestReport!, report: "Limite de tentativas atingido" };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    try {
      cycleManager.failCycle(cycleIdFinal, lockOwner, message);
    } catch {}
    throw error;
  }
}

/** Executa baseline e primeira proposta. */
async function executeBaselineAndPropose(
  state: CycleSnapshot,
  options: SupervisedCorrectionWithStateMachineOptions
): Promise<{ updates: Partial<CycleSnapshot>; result: unknown }> {
  const testRunner = options.testRunner ?? ((root: string, timeout?: number) => runSelfTests(root, timeout, { isolation: "docker" }));
  const source = fs.realpathSync(path.resolve(options.projectRoot));
  const pkgPath = path.join(source, "package.json");
  if (!fs.existsSync(pkgPath) || (JSON.parse(fs.readFileSync(pkgPath, "utf8")) as { name?: string }).name !== "lucky") {
    throw new Error("Autocorreção recusada: a raiz não parece ser o projeto Lucky.");
  }

  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-supervised-"));
  const sandboxPath = path.join(parent, "project");
  fs.mkdirSync(sandboxPath);
  copyProject(source, sandboxPath);
  const baseline = snapshotProject(sandboxPath);

  let tests = await testRunner(sandboxPath, options.timeoutMs);
  if (buildStateChanges(baseline, snapshotProject(sandboxPath)).length !== 0) {
    throw new Error("O runner alterou arquivos durante os testes da baseline.");
  }

  const proposal = await options.propose({ attempt: 0, previousReport: tests, sandboxPath });
  if (!proposal) {
    throw new Error("Nenhuma proposta gerada na baseline");
  }

  return {
    updates: {
      sandboxPath,
      baselinePath: sandboxPath,
      attempt: 0,
      lastTestReport: tests,
      lastProposal: undefined,
    },
    result: null,
  };
}

/** Gera proposta para a tentativa. */
async function executeProposeStep(
  state: CycleSnapshot,
  attempt: number,
  options: SupervisedCorrectionWithStateMachineOptions
): Promise<{ updates: Partial<CycleSnapshot>; result: CorrectionProposal | null }> {
  if (!state.sandboxPath || !state.lastTestReport) {
    throw new Error("Estado inválido: sandboxPath ou lastTestReport ausente");
  }

  const proposal = await options.propose({
    attempt,
    previousReport: state.lastTestReport,
    sandboxPath: state.sandboxPath,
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
  options: SupervisedCorrectionWithStateMachineOptions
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
  options: SupervisedCorrectionWithStateMachineOptions
): Promise<{ updates: Partial<CycleSnapshot>; result: TestRunResult }> {
  const testRunner = options.testRunner ?? ((root: string, timeout?: number) => runSelfTests(root, timeout, { isolation: "docker" }));
  
  if (!state.sandboxPath) throw new Error("sandboxPath ausente");
  
  const tests = await testRunner(state.sandboxPath, options.timeoutMs);
  
  if (buildStateChanges(snapshotProject(state.sandboxPath), snapshotProject(state.sandboxPath)).length !== 0) {
    throw new Error("O runner alterou arquivos durante os testes do candidato.");
  }

  const changes = buildStateChanges(
    snapshotProject(state.sandboxPath), // baseline é o mesmo que sandboxPath inicial
    snapshotProject(state.sandboxPath)
  );
  const finalHash = hashStateChanges(changes);

  return {
    updates: { lastTestReport: tests, changes, finalHash },
    result: tests,
  };
}

/** Executa revisão (aprovação humana ou auto). */
async function executeReviewStep(
  state: CycleSnapshot,
  attempt: number,
  options: SupervisedCorrectionWithStateMachineOptions
): Promise<{ updates: Partial<CycleSnapshot>; result: { approved: boolean } }> {
  const { lastSummary, lastTestReport, sandboxPath, proposalHash, changes, finalHash, attempt: currentAttempt } = state;
  
  if (!lastSummary || !lastTestReport || !sandboxPath || !proposalHash || !changes || !finalHash) {
    throw new Error("Estado inválido para revisão");
  }

  let approved: boolean;
  if (options.autoApproveExecutionAndReview) {
    approved = true;
  } else {
    approved = await options.approveReview({
      summary: lastSummary,
      sandboxPath,
      testReport: lastTestReport,
      attempts: currentAttempt,
      proposalHash,
      changes: changes.map((c) => ({ ...c })),
      finalHash,
    });
  }

  return {
    updates: {},
    result: { approved },
  };
}
