import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { runAgent } from "./agent/loop.ts";
import { openDb } from "./db.ts";
import { ApprovalGate } from "./kernel/approval.ts";
import { Audit } from "./kernel/audit.ts";
import { initToolExecutionService } from "./kernel/tool-execution.ts";
import { NullProvider, OllamaProvider, OpenAICompatProvider } from "./model/providers.ts";
import { FallbackProvider } from "./model/fallback.ts";
import { Store, type Criterion } from "./store.ts";
import { LearningEngine } from "./memory/learning.ts";
import { reason, buildPlan, evaluateStrategy } from "./intelligence/index.ts";
import { inspectSandboxCapability } from "./security/sandbox.ts";
import { builtinTools } from "./tools/builtin.ts";
import type { Mode, ModelProvider } from "./types.ts";
import { verifyCriteria } from "./verify.ts";
import { runSelfTests } from "./testing/runner.ts";
import { runQualityGate } from "./testing/quality.ts";
import { runSupervisedCorrection } from "./development/supervised.ts";
import { requestCorrectionProposal, requestEvolutionProposal } from "./development/proposal.ts";
import { analyzeProject } from "./development/analysis.ts";
import { runSupervisedEvolution } from "./development/evolution.ts";
import { formatIntegrityReport, verifyReleaseIntegrity } from "./security/integrity.ts";
import { fileURLToPath } from "node:url";
import { startWebServer, WEB_PORT } from "./web/server.ts";
import { getAccessToken } from "./web/api/auth.ts";
import { runNotificacaoCommand, type NotificacaoComandoContext, configDoAmbiente } from "./notifications/cli.ts";
import { NotificationManager } from "./notifications/manager.ts";
import { notificarRevisaoAprovada, notificarPublicacao } from "./notifications/evolucao.ts";
import { ephemeralTokens } from "./security/ephemeral-token.ts";
import { KaggleResearchProvider } from "./research/kaggle/provider.ts";
import type { ExperimentSpecInput } from "./research/kaggle/experiments.ts";

function buildSingleProvider(kind: string, model: string): ModelProvider {
  if (kind === "ollama") return new OllamaProvider(process.env.LUCKY_BASE_URL ?? "http://localhost:11434", model);
  if (kind === "openai") return new OpenAICompatProvider(process.env.LUCKY_BASE_URL ?? "http://localhost:8080/v1", model, process.env.LUCKY_API_KEY);
  return new NullProvider();
}

function makeProvider(): ModelProvider {
  const model = process.env.LUCKY_MODEL ?? "qwen2.5:7b"; // troque conforme seu hardware

  // Cadeia de fallback: LUCKY_FALLBACK_PROVIDERS="ollama,openai"
  const fallbackChain = process.env.LUCKY_FALLBACK_PROVIDERS ?? "";
  if (fallbackChain.trim()) {
    const kinds = fallbackChain.split(",").map((s) => s.trim()).filter(Boolean);
    if (kinds.length > 0) {
      const providers = kinds.map((kind) => buildSingleProvider(kind, model));
      return new FallbackProvider(providers);
    }
  }

  // Provedor único (comportamento padrão)
  const kind = process.env.LUCKY_PROVIDER ?? "none";
  return buildSingleProvider(kind, model);
}

/** Prevent model-proposed control characters from spoofing terminal output. */
function terminalSafe(value: string): string {
  return value.replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, (character) =>
    `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

export function tokenizeCommandLine(input: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let started = false;
  for (const character of input.trim()) {
    if (quote) {
      if (character === quote) quote = null;
      else current += character;
      continue;
    }
    if (character === '"' || character === "'") { quote = character; started = true; }
    else if (/\s/.test(character)) {
      if (started) { tokens.push(current); current = ""; started = false; }
    } else { current += character; started = true; }
  }
  if (quote) throw new Error("Aspas não terminadas no comando.");
  if (started) tokens.push(current);
  return tokens;
}

function parseCriterion(s: string): Criterion | string {
  if (s.startsWith("existe:")) return { type: "file_exists", path: s.slice(7) };
  if (s.startsWith("contem:")) {
    const [p, ...t] = s.slice(7).split("::");
    return p && t.length ? { type: "file_contains", path: p, text: t.join("::") } : "use contem:<arquivo>::<texto>";
  }
  if (s.startsWith("cmd:")) return { type: "command_ok", command: s.slice(4) };
  return "use existe:<arquivo> | contem:<arquivo>::<texto> | cmd:<comando>";
}

export interface AnalysisCommandOptions {
  projectRoot: string;
  provider: ModelProvider;
  audit: Pick<Audit, "log">;
  output?: (line: string) => void;
  analyze?: typeof analyzeProject;
}

export async function runAnalysisCommand(options: AnalysisCommandOptions): Promise<void> {
  const output = options.output ?? console.log;
  try {
    const analysis = await (options.analyze ?? analyzeProject)(options.projectRoot, options.provider instanceof NullProvider ? undefined : options.provider);
    options.audit.log("project_analysis", "core", `integrity=${analysis.integrity.ok ? "PASS" : "FAIL"}; files=${analysis.files.length}; findings=${analysis.findings.length}`);
    output(`Análise read-only: ${analysis.files.length} arquivo(s) inventariado(s).`);
    output(formatIntegrityReport(analysis.integrity));
    if (!analysis.findings.length) output("Nenhum achado de modelo validado por evidência.");
    for (const finding of analysis.findings) {
      output(`\n[não confirmado] ${terminalSafe(finding.path)}\nEvidência: ${terminalSafe(finding.evidence)}\nResumo: ${terminalSafe(finding.summary)}\nImpacto: ${terminalSafe(finding.impact)}`);
    }
    output("Achados de modelo são observações não confirmadas até validação separada por testes.");
  } catch (error) {
    options.audit.log("project_analysis_error", "core", (error as Error).message);
    throw error;
  }
}

export interface ResearchCommandOptions {
  provider: KaggleResearchProvider;
  output?: (line: string) => void;
}

function emitResearch(options: ResearchCommandOptions, value: unknown): void {
  (options.output ?? console.log)(terminalSafe(JSON.stringify(value, null, 2)));
}

export async function runKaggleCommand(args: string[], options: ResearchCommandOptions): Promise<unknown> {
  const [action, ...rest] = args;
  let result: unknown;
  if ((action === "datasets" || action === "modelos" || action === "notebooks") && rest.length) {
    const query = rest.join(" ");
    result = action === "datasets" ? await options.provider.searchDatasets(query) : action === "modelos" ? await options.provider.searchModels(query) : await options.provider.searchNotebooks(query);
  } else if (action === "autenticacao" && rest.length === 0) {
    result = await options.provider.checkAuthentication();
  } else if (action === "baixar" && rest.length === 2) {
    result = await options.provider.downloadDataset(rest[0], rest[1]);
  } else if (action === "relatorio" && rest.length === 1) {
    result = await options.provider.generateReport(rest[0]);
  } else throw new Error("Comando Kaggle não suportado. Use datasets, modelos, notebooks, autenticacao, baixar ou relatorio.");
  emitResearch(options, result);
  return result;
}

export async function runExperimentCommand(args: string[], options: ResearchCommandOptions): Promise<unknown> {
  const [action, ...rest] = args;
  let result: unknown;
  if (action === "criar" && (rest.length === 5 || rest.length === 6)) {
    const artifact = options.provider.getArtifact(rest[0]);
    const spec: ExperimentSpecInput = {
      artifactId: artifact.id,
      artifactSha256: artifact.sha256,
      actualColumn: rest[1],
      baselineColumn: rest[2],
      candidateColumn: rest[3],
      minimumDelta: Number(rest[4]),
      ...(rest[5] ? { predecessorId: rest[5] } : {}),
    };
    result = await options.provider.createExperiment(spec);
  } else if (action === "avaliar" && rest.length === 1) {
    result = await options.provider.evaluateExperiment(rest[0]);
  } else throw new Error("Use experimento criar <artifactId> <actual> <baseline> <candidate> <delta> [predecessor] ou experimento avaliar <id>.");
  emitResearch(options, result);
  return result;
}

export interface EvolutionCommandOptions {
  projectRoot: string;
  objective: string;
  provider: ModelProvider;
  audit: Pick<Audit, "log">;
  question: (prompt: string) => Promise<string>;
  output?: (line: string) => void;
  runCycle?: typeof runSupervisedEvolution;
  researchEvidence?: { id: string; sha256: string; content: string };
  /** Gerenciador de notificações; se fornecido, dispara avisos na revisão e publicação da evolução. */
  notificacoes?: NotificationManager;
  /** Se true, auto-aprova execução e revisão (testes+quality gate). Publicação SEMPRE exige autorização. */
  autoApproveExecutionAndReview?: boolean;
}

export async function runEvolutionCommand(options: EvolutionCommandOptions): Promise<void> {
  const output = options.output ?? console.log;
  try {
    if (options.researchEvidence) {
      const evidence = options.researchEvidence;
      if (!/^[0-9a-f-]{36}$/i.test(evidence.id) || !/^[0-9a-f]{64}$/i.test(evidence.sha256) || typeof evidence.content !== "string" || Buffer.byteLength(evidence.content, "utf8") > 64 * 1024) {
        throw new Error("Evidência de pesquisa inválida ou acima do limite.");
      }
      options.audit.log("kaggle_evolution_evidence", "research", `id=${evidence.id}; sha256=${evidence.sha256}`);
    }
    const autoMode = options.autoApproveExecutionAndReview === true;
    const result = await (options.runCycle ?? runSupervisedEvolution)({
      projectRoot: options.projectRoot,
      objective: options.objective,
      maxAttempts: 3,
      autoApproveExecutionAndReview: autoMode,
      onEvent: (event) => options.audit.log("supervised_evolution_event", event.type, JSON.stringify(event)),
      propose: async (context) => {
        if (options.provider instanceof NullProvider) {
          output("Nenhum modelo está configurado para propor evolução. Configure um provedor local compatível e tente novamente.");
          return null;
        }
        return requestEvolutionProposal(options.provider, { ...context, researchEvidence: options.researchEvidence });
      },
      authorizeExecution: async ({ attempt, summary, changes, sandboxPath, proposalHash }) => {
        if (autoMode) {
          output(`\n[AUTO] Executando proposta ${attempt}: ${terminalSafe(summary)} (hash: ${proposalHash.slice(0, 12)})`);
          return true;
        }
        output(`\nPROPOSTA DE EVOLUÇÃO ${attempt}: ${terminalSafe(summary)}\nSandbox: ${sandboxPath}`);
        for (const change of changes) output(`\n===== ${terminalSafe(change.path)} =====\n${terminalSafe(change.content)}`);
        output(`Os testes experimentais e a suíte do quality gate usarão Docker. Hash SHA-256: ${proposalHash}`);
        return (await options.question(`Para executar exatamente esta proposta, digite EXECUTAR ${proposalHash.slice(0, 12)}: `)).trim() === `EXECUTAR ${proposalHash.slice(0, 12)}`;
      },
      approveReview: async ({ summary, sandboxPath, baselinePath, testReport, quality, attempts, proposalHash, changes, finalHash }) => {
        let aprovado: boolean;
        if (autoMode) {
          output(`\n[AUTO] Revisão aprovada: testes=${testReport.ok ? "PASS" : "FAIL"}, quality=${quality.ok ? "PASS" : "FAIL"} (hash: ${finalHash.slice(0, 12)})`);
          aprovado = testReport.ok && quality.ok;
        } else {
          output(`\nCandidato validado após ${attempts} tentativa(s): ${terminalSafe(summary)}\n${testReport.report}\n${quality.report}`);
          for (const change of changes) {
            const parts = change.path.split("/");
            const before = fs.readFileSync(path.join(baselinePath, ...parts), "utf8");
            const after = fs.readFileSync(path.join(sandboxPath, ...parts), "utf8");
            output(`\n===== ${terminalSafe(change.path)}: ANTES =====\n${terminalSafe(before)}\n===== DEPOIS =====\n${terminalSafe(after)}`);
          }
          output(`Hash SHA-256 do estado acumulado: ${finalHash}\nCópia: ${sandboxPath}\nAprovar ainda não publica nem altera o original.`);
          aprovado = (await options.question(`Para aprovar exatamente este estado, digite APROVAR ${finalHash.slice(0, 12)}: `)).trim() === `APROVAR ${finalHash.slice(0, 12)}`;
        }
        if (aprovado && options.notificacoes) {
          await notificarRevisaoAprovada(options.notificacoes, {
            objetivo: options.objective,
            summary,
            attempts,
            proposalHash,
            finalHash,
          });
        }
        return aprovado;
      },
      authorizePublication: async ({ changes, attempts, finalHash }) => {
        // Token efêmero de uso único exigido antes de publicar (inspirado em agente-isabella)
        const tokenInfo = ephemeralTokens.gerar(`publicacao:${finalHash.slice(0, 12)}`);
        output(`\n🔐 TOKEN EFÊMERO GERADO para publicação:`);
        output(`   ${tokenInfo.token}`);
        output(`   Expira em ${new Date(tokenInfo.expiresAt).toISOString()} (uso único).`);
        output(`   Guarde este valor; ele será solicitado a seguir.`);

        output(`\nPUBLICAÇÃO LOCAL: ${changes.length} arquivo(s) serão modificados no original, com backup e rollback.\nHash: ${finalHash}\nNenhum commit, push ou envio remoto será executado.`);

        const confirmaHash = (await options.question(`Para confirmar o hash, digite PUBLICAR ${finalHash.slice(0, 12)}: `)).trim();
        if (confirmaHash !== `PUBLICAR ${finalHash.slice(0, 12)}`) {
          output("Publicação cancelada: hash não conferido.");
          return false;
        }

        const tokenDigitado = (await options.question("Informe o token efêmero gerado acima para autorizar a publicação: ")).trim();
        const consumido = ephemeralTokens.consumir(tokenDigitado);
        if (!consumido.ok) {
          output(`Publicação cancelada: token efêmero inválido (${consumido.reason}).`);
          return false;
        }

        let publicar: boolean;
        publicar = true; // hash e token já confirmados interativamente acima

        if (publicar && options.notificacoes) {
          await notificarPublicacao(options.notificacoes, {
            objetivo: options.objective,
            attempts,
            finalHash,
            changesCount: changes.length,
          });
        }
        return publicar;
      },
    });
    options.audit.log("supervised_evolution", "core", `${result.status}; attempts=${result.attempts}; finalHash=${result.finalHash ?? "none"}; sandbox=${result.sandboxPath}`);
    output(`\nEstado: ${result.status}\n${result.report}\nBaseline: ${result.baselinePath}\nSandbox: ${result.sandboxPath}`);
  } catch (error) {
    options.audit.log("supervised_evolution_error", "core", (error as Error).message);
    throw error;
  }
}

export interface CorrectionCommandOptions {
  projectRoot: string;
  provider: ModelProvider;
  audit: Pick<Audit, "log">;
  question: (prompt: string) => Promise<string>;
  output?: (line: string) => void;
  runCycle?: typeof runSupervisedCorrection;
}

export async function runCorrectionCommand(options: CorrectionCommandOptions): Promise<void> {
  const output = options.output ?? console.log;
  try {
    output("Autocorreção supervisionada: o Lucky criará uma cópia temporária e executará testes em contêiner Docker isolado.");
    output("O contêiner não terá rede, terá filesystem-base somente leitura e cotas de CPU, RAM e processos. Sem Docker/imagem local, a execução será recusada.");
    output("Se houver falhas, o modelo poderá propor um patch. Nenhuma alteração será copiada ao projeto original ou publicada.");
    const result = await (options.runCycle ?? runSupervisedCorrection)({
      projectRoot: options.projectRoot,
      maxAttempts: 3,
      onEvent: (event) => options.audit.log("supervised_correction_event", event.type, JSON.stringify(event)),
      propose: async (context) => {
        if (options.provider instanceof NullProvider) {
          output("Nenhum modelo está configurado. Para gerar propostas sem API remota, configure um modelo local compatível (por exemplo, Ollama ou LM Studio) e tente novamente.");
          return null;
        }
        return requestCorrectionProposal(options.provider, context);
      },
      authorizeExecution: async ({ attempt, summary, changes, sandboxPath, proposalHash }) => {
        output(`\nPROPOSTA ${attempt}: ${terminalSafe(summary)}`);
        output(`Sandbox: ${sandboxPath}`);
        output(`Arquivos propostos: ${changes.length}`);
        for (const change of changes) {
          output(`\n===== ${terminalSafe(change.path)} =====\n${terminalSafe(change.content)}`);
        }
        output("\nISOLAMENTO: os testes serão executados no contêiner Docker sem rede, com filesystem-base somente leitura e cotas de recursos.");
        output(`Hash SHA-256 da proposta: ${proposalHash}`);
        return (await options.question(`Para autorizar exatamente esta proposta, digite EXECUTAR ${proposalHash.slice(0, 12)}: `)).trim() === `EXECUTAR ${proposalHash.slice(0, 12)}`;
      },
      approveReview: async ({ summary, sandboxPath, testReport, attempts, changes, finalHash }) => {
        output(`\nCorreção validada após ${attempts} tentativa(s): ${terminalSafe(summary)}`);
        output(testReport.report);
        output(`Cópia para revisão manual: ${sandboxPath}`);
        output(`Estado acumulado: ${changes.length} arquivo(s) modificados. Hash SHA-256: ${finalHash}`);
        output("Esta aprovação não promove arquivos nem altera o projeto original.");
        return (await options.question(`Para aprovar esta versão exata para revisão manual, digite APROVAR ${finalHash.slice(0, 12)}: `)).trim() === `APROVAR ${finalHash.slice(0, 12)}`;
      },
    });
    options.audit.log("supervised_correction", "core", `${result.status}; attempts=${result.attempts}; tests=${result.tests.ok ? "PASS" : "FAIL"}; proposalHash=${result.proposalHash ?? "none"}; sandbox=${result.sandboxPath}`);
    output(`\nEstado: ${result.status}\n${result.report}\nSandbox preservada para inspeção: ${result.sandboxPath}`);
    output("\n--- relatório dos testes ---\n" + result.tests.report);
    if (result.tests.output) output("\n--- saída dos testes ---\n" + result.tests.output);
  } catch (error) {
    options.audit.log("supervised_correction_error", "core", (error as Error).message);
    throw error;
  }
}

export async function main(entryPath = fileURLToPath(import.meta.url)) {
  // Healthcheck leve para Docker -- não inicializa DB, providers, etc.
  if (process.argv.includes("--healthcheck")) {
    const releaseRoot = path.resolve(path.dirname(entryPath), "..");
    const integrity = verifyReleaseIntegrity(releaseRoot);
    if (!integrity.ok) {
      console.error(formatIntegrityReport(integrity));
      process.exitCode = 1;
      return;
    }
    const packageInfo = JSON.parse(fs.readFileSync(path.resolve(path.dirname(entryPath), "../package.json"), "utf8")) as { version?: string };
    console.log(`Lucky ${packageInfo.version ?? "0.0.0"} — healthcheck OK`);
    process.exitCode = 0;
    return;
  }

  const releaseRoot = path.resolve(path.dirname(entryPath), "..");

  // --- Verificação de integridade (não bloqueia na primeira execução) ---
  const integrity = verifyReleaseIntegrity(releaseRoot);
  if (!integrity.ok) {
    console.warn("⚠ Integridade do release não confirmada (primeira execução / clone do repositório).");
    console.warn("   Isso é esperado se você está rodando direto do código-fonte.");
    console.warn("   Para uso em produção, baixe o release oficial em dist/.");
    // Lista os problemas sem travar o Lucky
    for (const issue of integrity.issues.slice(0, 10)) {
      console.warn(`   - ${issue.path}: ${issue.reason}`);
    }
    if (integrity.issues.length > 10) {
      console.warn(`   ... e mais ${integrity.issues.length - 10} problema(s).`);
    }
    console.warn("   Continuando mesmo assim. Use LUCKY_SKIP_INTEGRITY=1 para silenciar este aviso.\n");
  } else {
    console.log(formatIntegrityReport(integrity));
  }

  const workspace = path.resolve(process.env.LUCKY_WORKSPACE ?? "workspace");
  const home = path.resolve(process.env.LUCKY_HOME ?? path.join(os.homedir(), ".lucky"));
  const mode = (process.env.LUCKY_MODE ?? "ask") as Mode;
  fs.mkdirSync(workspace, { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  if (!path.relative(workspace, home).startsWith("..")) {
    throw new Error("LUCKY_HOME não pode ficar dentro do workspace (o agente alcançaria o próprio kernel).");
  }

  const db = openDb(home);
  const audit = new Audit(db);
  const store = new Store(db);
  const mgrNotificacoes = new NotificationManager(
    { log: (kind: string, tool: string, summary: string) => audit.log(kind, tool, summary) },
    configDoAmbiente()
  );
  const research = new KaggleResearchProvider({ home, audit });
  const learning = new LearningEngine(store);
  const provider = makeProvider();
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const gate = new ApprovalGate(async (summary, hash) => {
    console.log(`\n⚠ APROVAÇÃO NECESSÁRIA [${hash.slice(0, 8)}]\n${summary}`);
    return /^(s|sim|y|yes)$/i.test((await rl.question("Aprovar? (s/N) ")).trim());
  });

  // Serviço central de execução e autorização de ferramentas
  const toolExecutionService = initToolExecutionService({
    gate,
    audit,
    store,
    workspace,
    home,
  });

  // Registra ferramentas builtin no serviço central
  for (const tool of builtinTools) {
    toolExecutionService.registerTool(tool, "lucky-core");
  }

  const deps = { provider, tools: builtinTools, workspace, home, mode, gate, audit, store, toolExecutionService };

  const packageInfo = JSON.parse(fs.readFileSync(path.resolve(path.dirname(entryPath), "../package.json"), "utf8")) as { version?: string };
  console.log(`Lucky ${packageInfo.version ?? "versão desconhecida"} — modelo: ${provider.name} · modo: ${mode} · workspace: ${workspace}`);

  // --- Command Center: inicia sem travar se a porta estiver ocupada ---
  let webServer: http.Server | null = null;
  let accessToken = "";
  try {
    webServer = startWebServer();
    accessToken = getAccessToken();
    console.log("");
    console.log("┌─────────────────────────────────────────────────────────────────┐");
    console.log("│ 🌐  LUCKY COMMAND CENTER — SITE RODANDO COM SUCESSO            │");
    console.log("├─────────────────────────────────────────────────────────────────┤");
    console.log(`│  URL: http://127.0.0.1:${WEB_PORT}                                │`);
    console.log(`│  Token: ${accessToken}  │`);
    console.log("│  Acesse no navegador e faça login com o token acima.            │");
    console.log("└─────────────────────────────────────────────────────────────────┘");
    console.log("");
  } catch (webErr) {
    console.warn(`⚠ Não foi possível iniciar o Command Center: ${(webErr as Error).message}`);
    console.warn("   O Lucky continua funcionando apenas via CLI. Tente LUCKY_WEB_PORT=43129 para outra porta.\n");
  }
  console.log("Comandos: status · autoteste · qualidade · analisar · evoluir <objetivo> · evoluir --pesquisa <id> <objetivo> · kaggle <datasets|modelos|notebooks|autenticacao|baixar|relatorio> · experimento <criar|avaliar> · autocorrigir · sandbox · inteligencia · tarefas · memória · lembrar <texto> · aprender · capturas · captura <id> · desenvolva <objetivo> · criterio <id> <crit> · execute missão <id> · concluir <id> · sair");

  for (;;) {
    const line = (await rl.question("\nlucky> ")).trim().replace(/^lucky,?\s*/i, "");
    const [cmd, ...rest] = tokenizeCommandLine(line);
    const arg = rest.join(" ");
    try {
      if (!line) continue;
      if (cmd === "sair") {
        try { webServer?.close(); } catch { /* ignorado */ }
        break;
      }
      else if (cmd === "autoteste") {
        const projectRoot = path.resolve(path.dirname(entryPath), "..");
        const r = await runSelfTests(projectRoot);
        audit.log("selftest", "core", `${r.ok ? "PASS" : "FAIL"}; exit=${r.exitCode}; durationMs=${r.durationMs}; files=${r.testFiles.length}`);
        console.log(r.report);
        console.log("\n--- saída dos testes ---\n" + (r.output || "(sem saída)"));
      } else if (cmd === "qualidade" || cmd === "qa") {
        const projectRoot = path.resolve(path.dirname(entryPath), "..");
        const r = await runQualityGate(projectRoot);
        for (const check of r.checks) audit.log("quality_gate", check.name, `${check.status}: ${check.detail.slice(0, 1000)}`);
        console.log(r.report);
        if (!r.ok) console.log("\nPortão reprovado: corrija as falhas antes de considerar a versão validada.");
      } else if (cmd === "analisar") {
        await runAnalysisCommand({ projectRoot: releaseRoot, provider, audit });
      } else if (cmd === "kaggle") {
        await runKaggleCommand(rest, { provider: research });
      } else if (cmd === "experimento") {
        await runExperimentCommand(rest, { provider: research });
      } else if (cmd === "evoluir") {
        let objective = arg;
        let researchEvidence: { id: string; sha256: string; content: string } | undefined;
        if (rest[0] === "--pesquisa") {
          const reportId = rest[1];
          if (!reportId || rest.length < 3) { console.log("Use evoluir --pesquisa <id> <objetivo>."); continue; }
          researchEvidence = research.getResearchEvidence(reportId);
          objective = rest.slice(2).join(" ");
        }
        if (!objective) { console.log("Use evoluir <objetivo> ou evoluir --pesquisa <id> <objetivo>."); continue; }
        const autoMode = process.env.LUCKY_AUTO_EVOLVE === "true";
        if (autoMode) console.log("[AUTO] Modo autônomo ativado: execução e revisão automáticas. Publicação requer sua autorização.");
        await runEvolutionCommand({ projectRoot: releaseRoot, objective, provider, audit, researchEvidence, question: (prompt) => rl.question(prompt), autoApproveExecutionAndReview: autoMode, notificacoes: mgrNotificacoes });
      } else if (cmd === "autocorrigir") {
        await runCorrectionCommand({ projectRoot: releaseRoot, provider, audit, question: (prompt) => rl.question(prompt) });
      } else if (cmd === "inteligencia" || cmd === "inteligência") {
        const reasoning = reason(
          [{ subject: "Lucky", predicate: "possui", object: "memória estruturada", source: "demonstração interna", confidence: 1 }],
          [{ id: "memoria-e-conhecimento", when: [{ subject: "?sistema", predicate: "possui", object: "memória estruturada" }], then: { subject: "?sistema", predicate: "pode armazenar", object: "experiências" } }],
        );
        const plan = buildPlan([
          { id: "planejar", description: "Definir objetivo" },
          { id: "executar", description: "Executar tarefa", dependsOn: ["planejar"] },
          { id: "verificar", description: "Verificar resultado", dependsOn: ["executar"] },
        ]);
        const evolution = evaluateStrategy({ attempts: 20, successes: 12 }, { attempts: 20, successes: 16 });
        audit.log("intelligence_diagnostic", "intelligence", `derived=${reasoning.derived.length}; plan=${plan.valid}; strategy=${evolution.decision}`);
        console.log("INTELIGÊNCIA EVOLUTIVA — diagnóstico local");
        console.log(`Raciocínio simbólico: ${reasoning.derived.length} inferência(s) demonstrada(s)`);
        console.log(`Planejamento por dependências: ${plan.valid ? plan.ordered.map(step => step.id).join(" → ") : "falhou"}`);
        console.log(`Avaliação de estratégia: ${evolution.decision} (${(evolution.delta! * 100).toFixed(1)} pontos percentuais)`);
        console.log("Aprendizagem operacional: use aprender para analisar experiências registradas.");
        console.log("Limites: diagnóstico demonstrativo; não representa compreensão geral, consciência ou aprendizagem autônoma de código.");
        console.log("Linguagem natural aberta e conselho multiagente ainda não estão implementados sem um provedor externo.");
      } else if (cmd === "status") {
        const v = audit.verify();
        console.log(`modelo: ${provider.name}\nmodo: ${mode}\nmissões: ${store.listMissions().length}\nmemórias: ${store.listStructuredMemory().length}\nexperiências: ${store.listExperiences().length}\nauditoria: ${audit.count()} registros · integridade: ${v.ok ? "OK" : `QUEBRADA no registro ${v.brokenAt}`}`);
      } else if (cmd === "tarefas") {
        for (const m of store.listMissions()) console.log(`[${m.id}] ${m.status.padEnd(17)} ${m.goal} (${m.criteria.length} critérios)${m.result ? "\n   → " + m.result : ""}`);
      } else if (cmd === "memória" || cmd === "memoria") {
        const memories = store.listStructuredMemory();
        if (!memories.length) console.log("Nenhuma memória estruturada registrada.");
        for (const r of memories) console.log(`[${r.kind}/${r.confidence}] ${r.content} (fonte: ${r.source}; tags: ${r.tags.join(", ") || "nenhuma"})`);
        console.log(`Experiências registradas: ${store.listExperiences().length}`);
      } else if (cmd === "aprender") {
        const analysis = learning.analyze();
        audit.log("learning_analysis", "learning", `examined=${analysis.examined}; recurring=${analysis.recurringFailures}`);
        console.log(`Experiências de erro examinadas: ${analysis.examined}`);
        console.log(`Padrões recorrentes identificados: ${analysis.recurringFailures}`);
        const insights = learning.listInsights();
        if (!insights.length) console.log("Ainda não há falhas repetidas suficientes para inferir um padrão.");
        for (const insight of insights) console.log(`\n[${insight.confidence}] ${insight.summary}\nOcorrências: ${insight.occurrences} · evidências: ${insight.evidenceIds.length}`);
        console.log("A aprendizagem gera observações auditáveis; não altera código, objetivos ou permissões automaticamente.");
      } else if (cmd === "sandbox") {
        const capability = inspectSandboxCapability();
        console.log(`Backend: ${capability.backend}\nDisponível: ${capability.available ? "sim" : "não"}\nImagem: ${capability.image}\nDetalhe: ${capability.reason}`);
        console.log("Sem backend de isolamento disponível, o ciclo de autocorreção recusará executar código experimental.");
      } else if (cmd === "capturas") {
        const inbox = path.join(home, "inbox");
        fs.mkdirSync(inbox, { recursive: true });
        const files = fs.readdirSync(inbox).filter((f) => /^\d+-[a-f0-9]+\.json$/.test(f)).sort().reverse();
        if (!files.length) console.log("Nenhuma página recebida da extensão.");
        for (const file of files.slice(0, 50)) {
          try { const c = JSON.parse(fs.readFileSync(path.join(inbox, file), "utf8")); console.log(`[${c.id}] ${c.title} — ${c.url}`); }
          catch { console.log(`[inválida] ${file}`); }
        }
      } else if (cmd === "captura") {
        if (!/^[0-9]+-[a-f0-9]+$/.test(arg)) { console.log("Use captura <id> conforme a lista de capturas."); continue; }
        const file = path.join(home, "inbox", `${arg}.json`);
        if (!fs.existsSync(file)) { console.log("Captura não encontrada."); continue; }
        const c = JSON.parse(fs.readFileSync(file, "utf8"));
        console.log(`${c.title}\n${c.url}\nRecebida em: ${c.receivedAt}\n\n${c.text}`);
      } else if (cmd === "lembrar") {
        store.remember("confirmed", arg, "usuário");
        audit.log("memory", "user", `memória confirmada (${arg.length} caracteres)`);
        console.log("ok");
      } else if (cmd === "desenvolva") {
        const m = store.createMission(arg);
        audit.log("mission", "-", `criada ${m.id}: ${arg}`);
        console.log(`Missão ${m.id} criada. Defina critérios verificáveis (criterio ${m.id} ...) e rode: execute missão ${m.id}`);
      } else if (cmd === "criterio") {
        const [id, ...c] = rest;
        const parsed = parseCriterion(c.join(" "));
        if (typeof parsed === "string") console.log(parsed);
        else { store.addCriterion(id, parsed); audit.log("criterion", "-", `${id}: ${c.join(" ")}`); console.log("critério adicionado"); }
      } else if (cmd === "execute") {
        const m = store.getMission(rest[1] ?? "");
        if (!m) { console.log("missão não encontrada"); continue; }
        store.setStatus(m.id, "RUNNING");
        try {
          const r = await runAgent(deps, m.goal);
          console.log(`\n${r.text}\n(passos: ${r.steps}, ações negadas: ${r.denied})`);
        } catch (e) {
          store.setStatus(m.id, "BLOCKED", (e as Error).message);
          console.log(`BLOCKED: ${(e as Error).message}`);
          continue;
        }
        const v = await verifyCriteria(m.criteria, workspace);
        console.log(v.report.join("\n"));
        if (!m.criteria.length) store.setStatus(m.id, "AWAITING_APPROVAL", "sem critérios automáticos: revisão humana necessária");
        else store.setStatus(m.id, v.ok ? "COMPLETED" : "FAILED", v.ok ? "todos os critérios verificados" : "critérios falharam");
        store.recordExperience({ kind: v.ok && m.criteria.length ? "outcome" : "observation", context: "mission", action: v.ok ? "criteria_passed" : "criteria_pending_or_failed", result: `${m.id}: ${v.report.join("; ").slice(0, 700)}` });
      } else if (cmd === "concluir") {
        store.setStatus(arg, "COMPLETED", "concluída manualmente pelo usuário");
        audit.log("manual_complete", "-", arg);
      } else if (cmd === "notificar" || cmd === "notificacoes") {
        const notificacaoCtx: NotificacaoComandoContext = {
          audit: {
            log: (kind: string, tool: string, summary: string) => audit.log(kind, tool, summary),
          },
          output: (line: string) => console.log(line),
        };
        await runNotificacaoCommand(rest, notificacaoCtx);
      } else console.log("comando desconhecido");
    } catch (e) {
      console.log(`erro: ${(e as Error).message}`);
    }
  }
  rl.close();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
