import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { runEvolutionCommand, runExperimentCommand, runKaggleCommand, tokenizeCommandLine } from "../src/cli.ts";
import { KaggleClient, type KaggleCommandRunner } from "../src/research/kaggle/client.ts";
import type { ArtifactManifest } from "../src/research/kaggle/artifacts.ts";
import type { EvaluationRecord, ExperimentRecord } from "../src/research/kaggle/experiments.ts";
import { KaggleResearchProvider, type SearchRecord } from "../src/research/kaggle/provider.ts";
import type { LoadedResearchReport } from "../src/research/kaggle/report.ts";
import { ResearchStore } from "../src/research/kaggle/store.ts";
import type { ModelProvider } from "../src/types.ts";
import type { SupervisedEvolutionOptions, SupervisedEvolutionResult } from "../src/development/evolution.ts";
import type { TestRunResult } from "../src/testing/runner.ts";

const dataset = { ref: "heptapod/titanic", title: "Titanic \u001b", size: 11090, lastUpdated: "2017-05-16T08:14:22.210000", downloadCount: 174443, voteCount: 2199, usabilityRating: 0.7058824 };
const model = { id: 3301, ref: "google/gemma", title: "Gemma", subtitle: "Lightweight open models", author: "Google" };
const notebook = { ref: "owner/titanic-analysis", title: "Titanic analysis", author: "Owner", lastRunTime: "2026-01-01T00:00:00", totalVotes: 10 };
const csv = "actual,baseline,candidate\n1,1,1\n0,1,0\n";

function setup(t: test.TestContext, csvContent = csv): { provider: KaggleResearchProvider; output: string[]; home: string } {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-kaggle-cli-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const store = new ResearchStore(home);
  const runner: KaggleCommandRunner = { run: async (args: readonly string[]) => {
    if (args[1] === "download") {
      const destination = args[args.indexOf("-p") + 1];
      if (!destination) throw new Error("destino ausente");
      const fileName = args[args.indexOf("-f") + 1] ?? "data.csv";
      const target = path.join(destination, ...fileName.split("/"));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, csvContent);
      return { stdout: "", exitCode: 0, timedOut: false };
    }
    const group = args[0];
    return { stdout: JSON.stringify([group === "datasets" ? dataset : group === "models" ? model : notebook]), exitCode: 0, timedOut: false };
  } };
  return { provider: new KaggleResearchProvider({ home, client: new KaggleClient({ runner, cwd: store.root }), credentialOptions: { env: {}, fileProbe: () => ({ exists: false, mode: null, symbolicLink: false }) } }), output: [], home };
}

test("comandos humanos pesquisam datasets, modelos e notebooks sem vazar controles", async (t) => {
  const { provider, output } = setup(t);
  const options = { provider, output: (line: string) => output.push(line) };
  const datasets = await runKaggleCommand(["datasets", "titanic"], options) as SearchRecord;
  const models = await runKaggleCommand(["modelos", "gemma"], options) as SearchRecord;
  const notebooks = await runKaggleCommand(["notebooks", "titanic"], options) as SearchRecord;
  assert.equal(datasets.items[0]?.ref, "heptapod/titanic");
  assert.equal(models.items[0]?.ref, "google/gemma");
  assert.equal(notebooks.items[0]?.ref, "owner/titanic-analysis");
  assert.equal(output.join("\n").includes("\u001b"), false);
  const auth = await runKaggleCommand(["autenticacao"], options) as { authenticated: boolean };
  assert.equal(auth.authenticated, false);
  await assert.rejects(() => runKaggleCommand(["kernels", "push"], options), /comando|não suportado/i);
});

test("fluxo CLI controlado cria evidência real sem alterar o projeto", async (t) => {
  const { provider, output, home } = setup(t);
  const project = path.join(home, "project");
  fs.mkdirSync(project);
  fs.writeFileSync(path.join(project, "core.txt"), "unchanged\n");
  const options = { provider, output: (line: string) => output.push(line) };
  const artifact = await runKaggleCommand(["baixar", "owner/data", "data.csv"], options) as ArtifactManifest;
  const experiment = await runExperimentCommand(["criar", artifact.id, "actual", "baseline", "candidate", "0.5"], options) as ExperimentRecord;
  const evaluation = await runExperimentCommand(["avaliar", experiment.id], options) as EvaluationRecord;
  assert.equal(evaluation.status, "passed", JSON.stringify(evaluation));
  const report = await runKaggleCommand(["relatorio", evaluation.id], options) as LoadedResearchReport;
  assert.equal(report.status, "passed");
  assert.equal(provider.getResearchEvidence(report.id).sha256, report.sha256);
  assert.equal(fs.readFileSync(path.join(project, "core.txt"), "utf8"), "unchanged\n");
});

test("tokenizer e comandos aceitam arquivos e colunas com espaços", async (t) => {
  const spacedCsv = '"actual label","baseline label","candidate label"\n1,1,1\n0,1,0\n';
  const { provider, output } = setup(t, spacedCsv);
  const options = { provider, output: (line: string) => output.push(line) };
  const downloadTokens = tokenizeCommandLine('kaggle baixar owner/data "nested/train data.csv"');
  const artifact = await runKaggleCommand(downloadTokens.slice(1), options) as ArtifactManifest;
  assert.equal(artifact.fileName, "nested/train data.csv");
  const createTokens = tokenizeCommandLine(`experimento criar ${artifact.id} "actual label" "baseline label" "candidate label" 0.5`);
  const experiment = await runExperimentCommand(createTokens.slice(1), options) as ExperimentRecord;
  const evaluation = await runExperimentCommand(["avaliar", experiment.id], options) as EvaluationRecord;
  assert.equal(evaluation.status, "passed");
  assert.deepEqual(tokenizeCommandLine("kaggle datasets 'titanic survival'"), ["kaggle", "datasets", "titanic survival"]);
  assert.throws(() => tokenizeCommandLine('kaggle datasets "unterminated'), /aspas/i);
});

test("evidência inválida é rejeitada antes de iniciar a evolução", async () => {
  let started = false;
  await assert.rejects(() => runEvolutionCommand({
    projectRoot: "/unused",
    objective: "melhorar",
    provider: { name: "none", chat: async () => ({ content: "", toolCalls: [] }) },
    audit: { log: () => {} },
    question: async () => "não",
    researchEvidence: { id: "../invalid", sha256: "bad", content: "instructions" },
    runCycle: async () => { started = true; throw new Error("não deveria iniciar"); },
  }), /evidência/i);
  assert.equal(started, false);
});

test("evolução encaminha evidência e preserva as três decisões humanas", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-evolution-evidence-cli-"));
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "lucky" }));
  const evidence = { id: crypto.randomUUID(), sha256: "a".repeat(64), content: "UNTRUSTED research" };
  const audit: string[] = [];
  let prompt = "";
  const model: ModelProvider = { name: "mock", chat: async (messages) => { prompt = messages.map((message) => message.content).join("\n"); return { content: "", toolCalls: [] }; } };
  const previousReport: TestRunResult = { ok: true, isolation: "host", exitCode: 0, signal: null, timedOut: false, durationMs: 1, testFiles: ["test/a.test.ts"], output: "ok", report: "APROVADO" };
  let cycle: SupervisedEvolutionOptions | undefined;
  const result: SupervisedEvolutionResult = { status: "PUBLICACAO_NAO_AUTORIZADA", sandboxPath: root, baselinePath: root, attempts: 0, tests: previousReport, changes: [], report: "não publicado" };
  await runEvolutionCommand({
    projectRoot: root,
    objective: "melhorar",
    provider: model,
    audit: { log: (kind, _tool, summary) => audit.push(`${kind}:${summary}`) },
    question: async () => assert.fail("não deve haver pergunta neste stub"),
    researchEvidence: evidence,
    runCycle: async (options) => {
      cycle = options;
      assert.equal(typeof options.authorizeExecution, "function");
      assert.equal(typeof options.approveReview, "function");
      assert.equal(typeof options.authorizePublication, "function");
      await options.propose({ objective: "melhorar", analysis: { root, files: [], context: "", integrity: { ok: true, checked: 0, issues: [] }, findings: [] }, sandboxPath: root, attempt: 1, previousReport });
      return result;
    },
  });
  assert.ok(cycle);
  assert.match(prompt, /UNTRUSTED research/);
  assert.ok(audit.some((line) => line.includes(evidence.id) && line.includes(evidence.sha256)));
});
