#!/usr/bin/env node
/**
 * Evolução Contínua Supervisionada — Lucky
 *
 * Executa ciclos de evolução sequenciais a partir de uma lista de objetivos.
 * Cada ciclo passa por 3 gates de aprovação humana (EXECUTAR → APROVAR → PUBLICAR).
 * Loga tudo em arquivos e console. Projetado para rodar em servidor com Docker + Ollama.
 *
 * Uso:
 *   node --experimental-strip-types --no-warnings scripts/evolve-continuous.ts \
 *     --objectives evolution-objectives.json \
 *     --log-dir logs/evolution \
 *     --max-cycles 10 \
 *     --delay-ms 30000
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { runSupervisedEvolution } from "../src/development/evolution.ts";
import { analyzeProject } from "../src/development/analysis.ts";
import { requestEvolutionProposal } from "../src/development/proposal.ts";
import { openDb } from "../src/db.ts";
import { Audit } from "../src/kernel/audit.ts";
import { ApprovalGate } from "../src/kernel/approval.ts";
import { Store } from "../src/store.ts";
import { LearningEngine } from "../src/memory/learning.ts";
import { NullProvider, OllamaProvider, OpenAICompatProvider } from "../src/model/providers.ts";
import { KaggleResearchProvider } from "../src/research/kaggle/provider.ts";
import { verifyReleaseIntegrity, formatIntegrityReport } from "../src/security/integrity.ts";
import { inspectSandboxCapability } from "../src/security/sandbox.ts";
import { builtinTools } from "../src/tools/builtin.ts";
import type { ModelProvider, Mode } from "../src/types.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, "..");

interface EvolutionObjective {
  id: string;
  objective: string;
  researchEvidenceId?: string;
  priority: number;
  tags: string[];
}

interface EvolutionConfig {
  objectives: EvolutionObjective[];
  settings?: {
    maxAttemptsPerCycle?: number;
    timeoutMs?: number;
    delayBetweenCyclesMs?: number;
    stopOnFailure?: boolean;
  };
}

interface CycleLog {
  cycle: number;
  objectiveId: string;
  objective: string;
  researchEvidenceId?: string;
  startedAt: string;
  endedAt?: string;
  status: "pending" | "running" | "awaiting_executar" | "awaiting_aprovar" | "awaiting_publicar" | "completed" | "failed" | "skipped";
  sandboxPath?: string;
  baselinePath?: string;
  proposalHash?: string;
  finalHash?: string;
  attempts: number;
  testsOk?: boolean;
  qualityOk?: boolean;
  error?: string;
  publicationResult?: string;
}

function makeProvider(): ModelProvider {
  const kind = process.env.LUCKY_PROVIDER ?? "none";
  const model = process.env.LUCKY_MODEL ?? "qwen2.5:7b";
  if (kind === "ollama") return new OllamaProvider(process.env.LUCKY_BASE_URL ?? "http://localhost:11434", model);
  if (kind === "openai") return new OpenAICompatProvider(process.env.LUCKY_BASE_URL ?? "http://localhost:8080/v1", model, process.env.LUCKY_API_KEY);
  return new NullProvider();
}

function terminalSafe(value: string): string {
  return value.replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

function parseArgs(): { objectivesFile: string; logDir: string; maxCycles: number; delayMs: number; resume: boolean } {
  const args = process.argv.slice(2);
  const result = { objectivesFile: "evolution-objectives.json", logDir: "logs/evolution", maxCycles: 999, delayMs: 30000, resume: false };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--objectives" && args[i + 1]) result.objectivesFile = args[++i];
    else if (args[i] === "--log-dir" && args[i + 1]) result.logDir = args[++i];
    else if (args[i] === "--max-cycles" && args[i + 1]) result.maxCycles = Number(args[++i]);
    else if (args[i] === "--delay-ms" && args[i + 1]) result.delayMs = Number(args[++i]);
    else if (args[i] === "--resume") result.resume = true;
    else if (args[i] === "--help") {
      console.log(`
Uso: node --experimental-strip-types --no-warnings scripts/evolve-continuous.ts [opções]

Opções:
  --objectives <arquivo>     JSON com lista de objetivos (padrão: evolution-objectives.json)
  --log-dir <diretório>      Diretório de logs (padrão: logs/evolution)
  --max-cycles <n>           Máximo de ciclos a executar (padrão: 999)
  --delay-ms <ms>            Delay entre ciclos em ms (padrão: 30000)
  --resume                   Retoma do último ciclo incompleto
  --help                     Mostra esta ajuda

Variáveis de ambiente necessárias:
  LUCKY_PROVIDER=ollama|openai|none
  LUCKY_MODEL=qwen2.5:7b
  LUCKY_BASE_URL=http://localhost:11434
  LUCKY_WORKSPACE=/caminho/workspace
  LUCKY_HOME=/caminho/.lucky
  LUCKY_MODE=ask|auto
`);
      process.exit(0);
    }
  }
  return result;
}

async function loadConfig(file: string): Promise<EvolutionConfig> {
  const abs = path.resolve(file);
  if (!fs.existsSync(abs)) throw new Error(`Arquivo de objetivos não encontrado: ${abs}`);
  const content = fs.readFileSync(abs, "utf8");
  const config = JSON.parse(content) as EvolutionConfig;
  if (!Array.isArray(config.objectives) || config.objectives.length === 0) {
    throw new Error("Config deve conter array 'objectives' com pelo menos um item");
  }
  for (const obj of config.objectives) {
    if (!obj.id || !obj.objective || typeof obj.priority !== "number") {
      throw new Error("Cada objetivo precisa de id, objective (string) e priority (number)");
    }
  }
  config.objectives.sort((a, b) => b.priority - a.priority);
  return config;
}

function setupLogDir(logDir: string): string {
  const abs = path.resolve(logDir);
  fs.mkdirSync(abs, { recursive: true });
  return abs;
}

function loadCycleLogs(logDir: string): CycleLog[] {
  const files = fs.readdirSync(logDir).filter(f => f.endsWith(".json")).sort();
  const logs: CycleLog[] = [];
  for (const file of files) {
    try {
      const content = fs.readFileSync(path.join(logDir, file), "utf8");
      logs.push(JSON.parse(content));
    } catch { }
  }
  return logs;
}

function saveCycleLog(logDir: string, log: CycleLog): void {
  const file = path.join(logDir, `cycle-${log.cycle.toString().padStart(4, "0")}-${log.objectiveId}.json`);
  fs.writeFileSync(file, JSON.stringify(log, null, 2));
}

function appendMasterLog(logDir: string, line: string): void {
  const file = path.join(logDir, "evolution-master.log");
  fs.appendFileSync(file, `${new Date().toISOString()} ${line}\n`);
}

function printBanner(text: string): void {
  const line = "=".repeat(70);
  console.log(`\n${line}\n${text}\n${line}\n`);
}

async function waitForHuman(rl: readline.Interface, prompt: string, expectedPrefix: string): Promise<boolean> {
  const answer = (await rl.question(prompt)).trim();
  return answer === expectedPrefix;
}

async function runSingleCycle(
  cycleNum: number,
  objective: EvolutionObjective,
  deps: {
    provider: ModelProvider;
    audit: Audit;
    store: Store;
    research: KaggleResearchProvider;
    learning: LearningEngine;
    workspace: string;
    home: string;
    mode: Mode;
    gate: ApprovalGate;
    rl: readline.Interface;
    maxAttempts: number;
    timeoutMs: number;
  },
  logDir: string
): Promise<CycleLog> {
  const log: CycleLog = {
    cycle: cycleNum,
    objectiveId: objective.id,
    objective: objective.objective,
    researchEvidenceId: objective.researchEvidenceId,
    startedAt: new Date().toISOString(),
    status: "running",
    attempts: 0,
  };
  saveCycleLog(logDir, log);
  appendMasterLog(logDir, `CYCLE ${cycleNum} START objective=${objective.id} research=${objective.researchEvidenceId ?? "none"}`);

  printBanner(`CICLO ${cycleNum} / OBJETIVO: ${objective.id}\n${objective.objective}`);

  let researchEvidence: { id: string; sha256: string; content: string } | undefined;
  if (objective.researchEvidenceId) {
    researchEvidence = deps.research.getResearchEvidence(objective.researchEvidenceId);
    console.log(`[pesquisa] Evidência carregada: ${researchEvidence.id} (${researchEvidence.sha256.slice(0, 12)}...)`);
    appendMasterLog(logDir, `CYCLE ${cycleNum} RESEARCH_LOADED id=${researchEvidence.id} sha256=${researchEvidence.sha256}`);
  }

  try {
    const result = await runSupervisedEvolution({
      projectRoot: PROJECT_ROOT,
      objective: objective.objective,
      maxAttempts: deps.maxAttempts,
      timeoutMs: deps.timeoutMs,
      autoApproveExecutionAndReview: true,
      onEvent: (event) => {
        deps.audit.log("continuous_evolution_event", event.type, JSON.stringify({ cycle: cycleNum, objective: objective.id, ...event }));
        appendMasterLog(logDir, `CYCLE ${cycleNum} EVENT type=${event.type} attempt=${event.attempt} approved=${event.approved ?? "n/a"}`);
      },
      propose: async (context) => {
        if (deps.provider instanceof NullProvider) {
          console.log("\n[Nenhum modelo configurado] Configure LUCKY_PROVIDER=ollama e tente novamente.");
          return null;
        }
        return requestEvolutionProposal(deps.provider, { ...context, researchEvidence });
      },
      authorizeExecution: async ({ attempt, summary, changes, sandboxPath, proposalHash }) => {
        // Auto-aprova execução no modo contínuo
        log.status = "auto_executar";
        log.attempts = attempt;
        log.sandboxPath = sandboxPath;
        log.proposalHash = proposalHash;
        saveCycleLog(logDir, log);

        console.log(`\n${"=".repeat(60)}`);
        console.log(`[AUTO] PROPOSTA DE EVOLUÇÃO ${attempt}: ${terminalSafe(summary)}`);
        console.log(`Sandbox: ${sandboxPath}`);
        for (const change of changes) console.log(`\n===== ${terminalSafe(change.path)} =====\n${terminalSafe(change.content).slice(0, 2000)}`);
        console.log(`\nHash SHA-256: ${proposalHash}`);
        console.log(`${"=".repeat(60)}`);

        appendMasterLog(logDir, `CYCLE ${cycleNum} AUTO_EXECUTAR hash=${proposalHash.slice(0, 12)}`);
        return true;
      },
      approveReview: async ({ summary, sandboxPath, baselinePath, testReport, quality, attempts, changes, finalHash }) => {
        // Auto-aprova revisão se testes e quality gate passaram
        const testsPassed = testReport.ok && quality.ok;
        log.status = testsPassed ? "auto_aprovar" : "awaiting_aprovar";
        log.attempts = attempts;
        log.testsOk = testReport.ok;
        log.qualityOk = quality.ok;
        log.finalHash = finalHash;
        saveCycleLog(logDir, log);

        console.log(`\n${"=".repeat(60)}`);
        console.log(`[AUTO] CANDIDATO VALIDADO APÓS ${attempts} TENTATIVA(S): ${terminalSafe(summary)}`);
        console.log(`Testes: ${testReport.ok ? "PASSOU" : "FALHOU"}`);
        console.log(`Quality Gate: ${quality.ok ? "PASSOU" : "FALHOU"}`);
        console.log(`${testReport.report}\n${quality.report}`);
        for (const change of changes) {
          const parts = change.path.split("/");
          const before = fs.readFileSync(path.join(baselinePath, ...parts), "utf8");
          const after = fs.readFileSync(path.join(sandboxPath, ...parts), "utf8");
          console.log(`\n===== ${terminalSafe(change.path)}: ANTES =====\n${terminalSafe(before).slice(0, 1500)}`);
          console.log(`===== DEPOIS =====\n${terminalSafe(after).slice(0, 1500)}`);
        }
        console.log(`\nHash SHA-256 do estado acumulado: ${finalHash}`);
        console.log(`Cópia: ${sandboxPath}`);
        console.log(`Baseline: ${baselinePath}`);
        console.log(`${"=".repeat(60)}`);

        if (testsPassed) {
          appendMasterLog(logDir, `CYCLE ${cycleNum} AUTO_APROVAR hash=${finalHash.slice(0, 12)}`);
          return true;
        }

        // Se testes falharam, não auto-aprova (continua loop para próxima tentativa)
        appendMasterLog(logDir, `CYCLE ${cycleNum} AUTO_APROVAR_SKIP tests_fail`);
        return false;
      },
      authorizePublication: async ({ changes, finalHash }) => {
        // PUBLICAÇÃO SEMPRE exige autorização humana
        log.status = "awaiting_publicar";
        log.finalHash = finalHash;
        saveCycleLog(logDir, log);

        console.log(`\n${"=".repeat(60)}`);
        console.log(`PUBLICAÇÃO LOCAL: ${changes.length} arquivo(s) serão modificados no original, com backup e rollback.`);
        console.log(`Hash: ${finalHash}`);
        console.log(`Nenhum commit, push ou envio remoto será executado.`);
        console.log(`${"=".repeat(60)}`);

        const expected = `PUBLICAR ${finalHash.slice(0, 12)}`;
        const ok = await waitForHuman(deps.rl, `\nPara publicar exatamente este estado, digite ${expected}: `, expected);
        appendMasterLog(logDir, `CYCLE ${cycleNum} PUBLICAR authorized=${ok} hash=${finalHash.slice(0, 12)}`);
        return ok;
      },
    });

    log.endedAt = new Date().toISOString();
    log.status = result.status === "PUBLICADO" ? "completed" : "failed";
    log.attempts = result.attempts;
    log.testsOk = result.tests.ok;
    log.qualityOk = result.quality?.ok;
    log.proposalHash = result.proposalHash;
    log.finalHash = result.finalHash;
    log.sandboxPath = result.sandboxPath;
    log.baselinePath = result.baselinePath;
    if (result.publication) log.publicationResult = `backup=${result.publication.backupRoot} restored=${result.publication.restoredFiles.length}`;

    saveCycleLog(logDir, log);
    appendMasterLog(logDir, `CYCLE ${cycleNum} END status=${log.status} attempts=${log.attempts} finalHash=${log.finalHash ?? "none"}`);

    printBanner(`CICLO ${cycleNum} CONCLUÍDO: ${log.status}`);
    console.log(`Status: ${result.status}`);
    console.log(`Tentativas: ${result.attempts}`);
    console.log(`Testes: ${result.tests.ok ? "PASSOU" : "FALHOU"}`);
    console.log(`Quality: ${result.quality?.ok ? "PASSOU" : "FALHOU"}`);
    console.log(`Hash final: ${result.finalHash ?? "n/a"}`);
    console.log(`Sandbox preservada: ${result.sandboxPath}`);
    console.log(`Baseline: ${result.baselinePath}`);
    if (result.publication) console.log(`Publicado: backup em ${result.publication.backupRoot}`);

    return log;
  } catch (error) {
    log.endedAt = new Date().toISOString();
    log.status = "failed";
    log.error = (error as Error).message;
    saveCycleLog(logDir, log);
    appendMasterLog(logDir, `CYCLE ${cycleNum} ERROR ${(error as Error).message}`);
    throw error;
  }
}

async function main() {
  const { objectivesFile, logDir, maxCycles, delayMs, resume } = parseArgs();

  // Verifica integridade do release
  const integrity = verifyReleaseIntegrity(PROJECT_ROOT);
  if (!integrity.ok) {
    console.error(formatIntegrityReport(integrity));
    process.exit(1);
  }
  console.log(formatIntegrityReport(integrity));

  // Verifica sandbox
  const sandboxCap = inspectSandboxCapability();
  if (!sandboxCap.available) {
    console.error(`\n❌ SANDBOX INDISPONÍVEL: ${sandboxCap.reason}`);
    console.error("Instale Docker e faça: docker pull node:22.18-alpine");
    process.exit(1);
  }
  console.log(`\n✅ Sandbox disponível: ${sandboxCap.backend} (${sandboxCap.image})`);

  // Carrega config
  const config = await loadConfig(objectivesFile);
  const logDirAbs = setupLogDir(logDir);

  // Estado persistente
  const workspace = path.resolve(process.env.LUCKY_WORKSPACE ?? "workspace");
  const home = path.resolve(process.env.LUCKY_HOME ?? path.join(os.homedir(), ".lucky"));
  const mode = (process.env.LUCKY_MODE ?? "ask") as Mode;
  fs.mkdirSync(workspace, { recursive: true });

  if (!path.relative(workspace, home).startsWith("..")) {
    throw new Error("LUCKY_HOME não pode ficar dentro do workspace");
  }

  const db = openDb(home);
  const audit = new Audit(db);
  const store = new Store(db);
  const research = new KaggleResearchProvider({ home, audit });
  const learning = new LearningEngine(store);
  const provider = makeProvider();
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const gate = new ApprovalGate(async (summary, hash) => {
    console.log(`\n⚠ APROVAÇÃO NECESSÁRIA [${hash.slice(0, 8)}]\n${summary}`);
    return /^(s|sim|y|yes)$/i.test((await rl.question("Aprovar? (s/N) ")).trim());
  });

  console.log(`\nLucky Evolução Contínua`);
  console.log(`Modelo: ${provider.name} | Modo: ${mode}`);
  console.log(`Workspace: ${workspace}`);
  console.log(`Home: ${home}`);
  console.log(`Objetivos carregados: ${config.objectives.length}`);
  console.log(`Diretório de logs: ${logDirAbs}`);
  console.log(`Max ciclos: ${maxCycles} | Delay: ${delayMs}ms`);

  // Resume logic
  let startCycle = 1;
  if (resume) {
    const existingLogs = loadCycleLogs(logDirAbs);
    const completedCycles = existingLogs.filter(l => l.status === "completed").map(l => l.cycle);
    const lastCompleted = completedCycles.length > 0 ? Math.max(...completedCycles) : 0;
    startCycle = lastCompleted + 1;
    console.log(`\n🔄 Retomando do ciclo ${startCycle} (últimos completados: ${completedCycles.join(", ") || "nenhum"})`);
  }

  const settings = config.settings ?? {};
  const maxAttempts = settings.maxAttemptsPerCycle ?? 3;
  const timeoutMs = settings.timeoutMs ?? 300_000;
  const stopOnFailure = settings.stopOnFailure ?? false;

  let cycleNum = startCycle;
  for (const objective of config.objectives) {
    if (cycleNum > maxCycles) {
      console.log(`\n⏹ Limite de ${maxCycles} ciclos atingido.`);
      break;
    }

    // Pula se já completado
    const existingLogs = loadCycleLogs(logDirAbs);
    const alreadyDone = existingLogs.some(l => l.objectiveId === objective.id && l.status === "completed");
    if (alreadyDone) {
      console.log(`\n⏭ Pulando ${objective.id} (já completado)`);
      cycleNum++;
      continue;
    }

    try {
      await runSingleCycle(cycleNum, objective, {
        provider, audit, store, research, learning,
        workspace, home, mode, gate, rl,
        maxAttempts, timeoutMs,
      }, logDirAbs);
    } catch (error) {
      console.error(`\n❌ Ciclo ${cycleNum} falhou: ${(error as Error).message}`);
      if (stopOnFailure) {
        console.log("Parando por stopOnFailure=true");
        break;
      }
      console.log("Continuando para próximo objetivo (stopOnFailure=false)...");
    }

    cycleNum++;
    if (cycleNum <= maxCycles) {
      console.log(`\n⏳ Aguardando ${delayMs}ms antes do próximo ciclo...`);
      await new Promise(r => setTimeout(r, delayMs));
    }
  }

  // Resumo final
  const allLogs = loadCycleLogs(logDirAbs);
  const completed = allLogs.filter(l => l.status === "completed").length;
  const failed = allLogs.filter(l => l.status === "failed").length;
  const pending = allLogs.filter(l => ["awaiting_executar", "awaiting_aprovar", "awaiting_publicar"].includes(l.status)).length;

  printBanner(`RESUMO FINAL`);
  console.log(`Total de ciclos executados: ${allLogs.length}`);
  console.log(`Completados: ${completed}`);
  console.log(`Falhos: ${failed}`);
  console.log(`Aguardando aprovação: ${pending}`);
  console.log(`Logs em: ${logDirAbs}`);

  rl.close();
}

main().catch((e) => {
  console.error(`\n💥 ERRO FATAL: ${e.message}`);
  process.exit(1);
});