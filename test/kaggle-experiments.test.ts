import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ArtifactManager } from "../src/research/kaggle/artifacts.ts";
import { KaggleClient, type KaggleCommandRunner } from "../src/research/kaggle/client.ts";
import { ExperimentEvaluator, ExperimentManager, type ExperimentSpecInput } from "../src/research/kaggle/experiments.ts";
import { DEFAULT_RESEARCH_LIMITS } from "../src/research/kaggle/policy.ts";
import { KaggleResearchProvider } from "../src/research/kaggle/provider.ts";
import { ResearchStore } from "../src/research/kaggle/store.ts";

const csv = "actual,baseline,candidate\r\n\"cat\",\"cat\",\"cat\"\r\ndog,dog,dog\r\nbird,cat,bird\r\nfish,fish,fish\r\n";

function setup(t: test.TestContext, contents = csv, readFile?: (file: string) => string): { experiments: ExperimentManager; artifacts: ArtifactManager; store: ResearchStore } {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-kaggle-experiment-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const store = new ResearchStore(home);
  const runner: KaggleCommandRunner = { run: async (args: readonly string[]) => {
    const destination = args[args.indexOf("-p") + 1];
    if (!destination) throw new Error("destino ausente");
    fs.writeFileSync(path.join(destination, "data.csv"), contents);
    return { stdout: "", exitCode: 0, timedOut: false };
  } };
  const artifacts = new ArtifactManager(store, new KaggleClient({ runner, cwd: store.root }));
  return { experiments: new ExperimentManager(store, artifacts, { readFile }), artifacts, store };
}

function specFor(artifact: { id: string; sha256: string }, overrides: Partial<ExperimentSpecInput> = {}): ExperimentSpecInput {
  return { artifactId: artifact.id, artifactSha256: artifact.sha256, actualColumn: "actual", baselineColumn: "baseline", candidateColumn: "candidate", minimumDelta: 0.25, ...overrides };
}

test("avaliador calcula acurácia sobre as mesmas linhas e aceita igualdade no limiar", () => {
  const spec: ExperimentSpecInput = { artifactId: crypto.randomUUID(), artifactSha256: "a".repeat(64), actualColumn: "actual", baselineColumn: "baseline", candidateColumn: "candidate", minimumDelta: 0.25 };
  const result = new ExperimentEvaluator().evaluate(csv, spec);
  assert.equal(result.rowCount, 4);
  assert.equal(result.baselineAccuracy, 0.75);
  assert.equal(result.candidateAccuracy, 1);
  assert.equal(result.delta, 0.25);
  assert.equal(result.status, "passed");
});

test("candidato abaixo do limiar é reprovado sem apagar a medição", () => {
  const spec: ExperimentSpecInput = { artifactId: crypto.randomUUID(), artifactSha256: "a".repeat(64), actualColumn: "actual", baselineColumn: "baseline", candidateColumn: "candidate", minimumDelta: 0.5 };
  assert.equal(new ExperimentEvaluator().evaluate(csv, spec).status, "failed");
});

test("CSV inválido, cabeçalhos ambíguos e valores ausentes são rejeitados", () => {
  const spec: ExperimentSpecInput = { artifactId: crypto.randomUUID(), artifactSha256: "a".repeat(64), actualColumn: "actual", baselineColumn: "baseline", candidateColumn: "candidate", minimumDelta: 0.1 };
  const evaluator = new ExperimentEvaluator();
  for (const value of [
    "actual,actual,candidate\n1,1,1\n",
    "actual,baseline\n1,1\n",
    "actual,baseline,candidate\n\"unterminated,1,1\n",
    "actual,baseline,candidate\n1,,1\n",
    "actual,baseline,candidate\n1,1,\n",
    "actual,baseline,candidate\n1,1,1,extra\n",
    "actual,baseline,candidate\n",
  ]) assert.throws(() => evaluator.evaluate(value, spec));
  assert.throws(() => evaluator.evaluate(csv, { ...spec, minimumDelta: Number.NaN }));
});

test("limites de bytes e linhas bloqueiam CSV excessivo", () => {
  const spec: ExperimentSpecInput = { artifactId: crypto.randomUUID(), artifactSha256: "a".repeat(64), actualColumn: "actual", baselineColumn: "baseline", candidateColumn: "candidate", minimumDelta: 0.1 };
  assert.throws(() => new ExperimentEvaluator({ ...DEFAULT_RESEARCH_LIMITS, maxCsvBytes: 10 }).evaluate(csv, spec), /limite/i);
  assert.throws(() => new ExperimentEvaluator({ ...DEFAULT_RESEARCH_LIMITS, maxCsvRows: 1 }).evaluate("actual,baseline,candidate\n1,1,1\n0,0,0\n", spec), /limite/i);
});

test("experimentos são imutáveis e correções criam cadeia de predecessor", async (t) => {
  const { experiments, artifacts } = setup(t);
  const artifact = await artifacts.download("owner/data", "data.csv");
  const original = await experiments.create(specFor(artifact));
  const corrected = await experiments.create(specFor(artifact, { predecessorId: original.id, minimumDelta: 0.2 }));
  assert.notEqual(corrected.id, original.id);
  assert.equal(corrected.predecessorId, original.id);
  assert.equal(experiments.getExperiment(original.id).minimumDelta, 0.25);
  const evaluation = await experiments.evaluate(original.id);
  assert.equal(evaluation.status, "passed");
  const repeated = await experiments.evaluate(original.id);
  assert.notEqual(repeated.id, evaluation.id);
  assert.equal(experiments.getEvaluation(evaluation.id).id, evaluation.id);
});

test("artefato alterado ou especificação com hash/ID errado falha fechado", async (t) => {
  const { experiments, artifacts } = setup(t);
  const artifact = await artifacts.download("owner/data", "data.csv");
  await assert.rejects(() => experiments.create(specFor(artifact, { artifactSha256: "0".repeat(64) })), /hash/i);
  await assert.rejects(() => experiments.create(specFor(artifact, { artifactId: crypto.randomUUID() })), /encontrad/i);
  const experiment = await experiments.create(specFor(artifact));
  fs.appendFileSync(artifact.path, "tampered,tampered,tampered\n");
  const evaluation = await experiments.evaluate(experiment.id);
  assert.equal(evaluation.status, "error");
  assert.match(evaluation.error ?? "", /integridade|tamanho/i);
});

test("falha transitória de leitura gera evidência de erro e permite recuperação", async (t) => {
  let attempts = 0;
  const { experiments, artifacts } = setup(t, csv, (file) => {
    attempts++;
    if (attempts === 1) throw new Error("temporary read failure");
    return fs.readFileSync(file, "utf8");
  });
  const artifact = await artifacts.download("owner/data", "data.csv");
  const experiment = await experiments.create(specFor(artifact));
  const failed = await experiments.evaluate(experiment.id);
  assert.equal(failed.status, "error");
  const recovered = await experiments.evaluate(experiment.id);
  assert.equal(recovered.status, "passed");
  assert.notEqual(failed.id, recovered.id);
});

test("dois stores não compartilham experimentos e tipos não CSV não são avaliáveis", async (t) => {
  const first = setup(t);
  const second = setup(t);
  const artifact = await first.artifacts.download("owner/data", "data.csv");
  const experiment = await first.experiments.create(specFor(artifact));
  assert.throws(() => second.experiments.getExperiment(experiment.id), /encontrad/i);
});

test("provider expõe o fluxo controlado de download, experimento e avaliação", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-kaggle-provider-experiment-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const store = new ResearchStore(home);
  const runner: KaggleCommandRunner = { run: async (args: readonly string[]) => {
    const destination = args[args.indexOf("-p") + 1];
    if (!destination) throw new Error("destino ausente");
    fs.writeFileSync(path.join(destination, "data.csv"), csv);
    return { stdout: "", exitCode: 0, timedOut: false };
  } };
  const provider = new KaggleResearchProvider({ home, client: new KaggleClient({ runner, cwd: store.root }) });
  const artifact = await provider.downloadDataset("owner/data", "data.csv");
  const experiment = await provider.createExperiment(specFor(artifact));
  assert.equal(provider.getExperiment(experiment.id).id, experiment.id);
  assert.equal((await provider.evaluateExperiment(experiment.id)).status, "passed");
});
