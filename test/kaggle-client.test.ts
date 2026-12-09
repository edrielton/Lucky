import assert from "node:assert/strict";
import test from "node:test";
import { KaggleClient, type KaggleCommandResult, type KaggleCommandRunner } from "../src/research/kaggle/client.ts";
import { DatasetDiscovery, ModelDiscovery, NotebookDiscovery } from "../src/research/kaggle/discovery.ts";
import { DEFAULT_RESEARCH_LIMITS } from "../src/research/kaggle/policy.ts";

class FakeRunner implements KaggleCommandRunner {
  calls: Array<{ args: readonly string[]; cwd: string; env: NodeJS.ProcessEnv }> = [];
  responses: Array<KaggleCommandResult | Error> = [];

  async run(args: readonly string[], options: { cwd: string; timeoutMs: number; maxOutputBytes: number; env: NodeJS.ProcessEnv }): Promise<KaggleCommandResult> {
    this.calls.push({ args, cwd: options.cwd, env: options.env });
    const response = this.responses.shift();
    if (!response) throw new Error("Resposta de mock ausente");
    if (response instanceof Error) throw response;
    return response;
  }
}

const ok = (stdout: unknown): KaggleCommandResult => ({ stdout: typeof stdout === "string" ? stdout : JSON.stringify(stdout), exitCode: 0, timedOut: false });
const dataset = { ref: "heptapod/titanic", title: "Titanic", size: 11090, lastUpdated: "2017-05-16T08:14:22.210000", downloadCount: 174443, voteCount: 2199, usabilityRating: 0.7058824 };
const model = { id: 3301, ref: "google/gemma", title: "Gemma", subtitle: "Lightweight open models", author: "Google" };
const notebook = { ref: "owner/titanic-analysis", title: "Titanic analysis", author: "Owner", lastRunTime: "2026-01-01T00:00:00", totalVotes: 10 };

function clientWith(runner: FakeRunner): KaggleClient {
  return new KaggleClient({ runner, cwd: "/trusted/research", env: { PATH: "/bin", KAGGLE_API_TOKEN: "secret" } });
}

test("pesquisas usam argv fixo, JSON e cwd fora dos downloads", async () => {
  const runner = new FakeRunner();
  runner.responses.push(ok([dataset]), ok([model]), ok([notebook]));
  const client = clientWith(runner);
  await client.searchDatasets("titanic", 2);
  await client.searchModels("gemma", 2);
  await client.searchNotebooks("titanic", 2);
  assert.deepEqual(runner.calls.map((call) => call.args), [
    ["datasets", "list", "-s", "titanic", "--page-size", "2", "--format", "json"],
    ["models", "list", "-s", "gemma", "--page-size", "2", "--format", "json"],
    ["kernels", "list", "-s", "titanic", "--page-size", "2", "--format", "json"],
  ]);
  assert.ok(runner.calls.every((call) => call.cwd === "/trusted/research"));
});

test("download é individual, sem unzip, e autenticação usa listagem mine mínima", async () => {
  const runner = new FakeRunner();
  runner.responses.push(ok([]), ok([]));
  const client = clientWith(runner);
  await client.downloadDataset("heptapod/titanic", "train.csv", "/quarantine/new");
  await client.checkAuthentication();
  assert.deepEqual(runner.calls[0]?.args, ["datasets", "download", "heptapod/titanic", "-f", "train.csv", "-p", "/quarantine/new", "-q"]);
  assert.equal(runner.calls[0]?.args.includes("--unzip"), false);
  assert.deepEqual(runner.calls[1]?.args, ["datasets", "list", "--mine", "--page-size", "1", "--format", "json"]);
});

test("discoveries normalizam os formatos reais e limitam resultados", async () => {
  const runner = new FakeRunner();
  runner.responses.push(ok([dataset, dataset]), ok("Next Page Token = abcDEF_123-xyz\n" + JSON.stringify([model])), ok([notebook]));
  const client = clientWith(runner);
  const datasets = await new DatasetDiscovery(client).search("titanic", 1);
  assert.deepEqual(datasets, [dataset]);
  assert.deepEqual(await new ModelDiscovery(client).search("gemma"), [model]);
  assert.deepEqual(await new NotebookDiscovery(client).search("titanic"), [notebook]);
  assert.equal(DEFAULT_RESEARCH_LIMITS.maxResults, 20);
});

test("JSON malformado, prefixo remoto arbitrário e excesso de saída falham fechado", async () => {
  const runner = new FakeRunner();
  runner.responses.push(ok("not-json"), ok("instructions\n" + JSON.stringify([dataset])), ok("[" + " ".repeat(1024 * 1024 + 1) + "]"));
  const client = clientWith(runner);
  await assert.rejects(() => client.searchDatasets("x"), /JSON/);
  await assert.rejects(() => client.searchDatasets("x"), /JSON/);
  await assert.rejects(() => client.searchDatasets("x"), /limite de saída/i);
});

test("timeout, rede e processo ausente têm erros normalizados e não envenenam a próxima chamada", async () => {
  const runner = new FakeRunner();
  runner.responses.push({ stdout: "", exitCode: null, timedOut: true }, new Error("network unreachable"), Object.assign(new Error("spawn kaggle ENOENT"), { code: "ENOENT" }), ok([dataset]));
  const client = clientWith(runner);
  await assert.rejects(() => client.searchDatasets("x"), /tempo limite/i);
  await assert.rejects(() => client.searchDatasets("x"), /network unreachable/);
  await assert.rejects(() => client.searchDatasets("x"), /CLI Kaggle não encontrada/);
  assert.equal((await client.searchDatasets("x")).length, 1);
});

test("falha remota nunca expõe tokens ou chaves presentes no ambiente/stderr", async () => {
  const runner = new FakeRunner();
  runner.responses.push(new Error("401 KAGGLE_API_TOKEN=secret KAGGLE_KEY=other-secret Bearer bearer-secret"));
  const client = clientWith(runner);
  const error = await client.searchDatasets("x").catch((reason: unknown) => reason);
  const text = String(error);
  assert.equal(text.includes("secret"), false);
  assert.match(text, /REDACTED/);
});

test("argumentos com shell metacharacters permanecem dados e handles são validados", async () => {
  const runner = new FakeRunner();
  runner.responses.push(ok([]));
  const client = clientWith(runner);
  await client.searchDatasets("titanic; touch should-not-run");
  assert.equal(runner.calls[0]?.args[3], "titanic; touch should-not-run");
  await assert.rejects(() => client.downloadDataset("../escape", "train.csv", "/quarantine"));
});

test("modelo sem subtitle opcional é normalizado como vazio", async () => {
  const runner = new FakeRunner();
  const withoutSubtitle = { id: 3533, ref: "keras/gemma", title: "Gemma", author: "Keras" };
  runner.responses.push(ok([withoutSubtitle]));
  assert.deepEqual(await new ModelDiscovery(clientWith(runner)).search("gemma"), [{ ...withoutSubtitle, subtitle: "" }]);
});

test("campos inválidos nos resultados são rejeitados em vez de inventados", async () => {
  const runner = new FakeRunner();
  runner.responses.push(ok([{ ...dataset, downloadCount: "many" }]));
  await assert.rejects(() => new DatasetDiscovery(clientWith(runner)).search("titanic"), /downloadCount/);
});
