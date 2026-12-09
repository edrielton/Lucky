import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { KaggleClient, type KaggleCommandRunner } from "../src/research/kaggle/client.ts";
import { KaggleResearchProvider } from "../src/research/kaggle/provider.ts";
import { ResearchStore } from "../src/research/kaggle/store.ts";

const dataset = { ref: "heptapod/titanic", title: "Titanic", size: 11090, lastUpdated: "2017-05-16T08:14:22.210000", downloadCount: 174443, voteCount: 2199, usabilityRating: 0.7058824 };
const model = { id: 3301, ref: "google/gemma", title: "Gemma", subtitle: "Lightweight open models", author: "Google" };
const notebook = { ref: "owner/titanic-analysis", title: "Titanic analysis", author: "Owner", lastRunTime: "2026-01-01T00:00:00", totalVotes: 10 };

function temporaryHome(t: test.TestContext): string {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-kaggle-store-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  return home;
}

function fakeClient(home: string, responses: unknown[]): KaggleClient {
  const runner: KaggleCommandRunner = { run: async () => ({ stdout: JSON.stringify([responses.shift()]), exitCode: 0, timedOut: false }) };
  return new KaggleClient({ runner, cwd: new ResearchStore(home).root });
}

test("store cria raiz restrita, IDs exclusivos e JSON canônico", (t) => {
  const store = new ResearchStore(temporaryHome(t));
  const first = store.createRecord("searches");
  const second = store.createRecord("searches");
  assert.notEqual(first.id, second.id);
  store.writeJson("searches", first.id, "record.json", { z: 1, a: "é" });
  assert.deepEqual(store.readJson("searches", first.id, "record.json"), { a: "é", z: 1 });
  assert.equal(fs.readFileSync(path.join(first.path, "record.json"), "utf8"), '{"a":"é","z":1}\n');
  if (process.platform !== "win32") assert.equal(fs.statSync(store.root).mode & 0o077, 0);
});

test("store rejeita ID traversal, JSON corrompido e raiz symlink", (t) => {
  const home = temporaryHome(t);
  const store = new ResearchStore(home);
  const record = store.createRecord("searches");
  fs.writeFileSync(path.join(record.path, "record.json"), "not-json");
  assert.throws(() => store.readJson("searches", record.id, "record.json"), /JSON/);
  assert.throws(() => store.readJson("searches", "../secret", "record.json"));
  assert.throws(() => store.readJson("searches", record.id, "../secret"));

  const other = temporaryHome(t);
  const linkedHome = path.join(other, "linked");
  fs.symlinkSync(home, linkedHome, "dir");
  assert.throws(() => new ResearchStore(linkedHome), /simb/i);
});

test("provider persiste descobertas e impede leitura cruzada entre homes", async (t) => {
  const homeA = temporaryHome(t);
  const homeB = temporaryHome(t);
  const audit: string[] = [];
  const providerA = new KaggleResearchProvider({ home: homeA, client: fakeClient(homeA, [dataset]), audit: { log: (kind, tool, summary) => audit.push(`${kind}|${tool}|${summary}`) } });
  const providerB = new KaggleResearchProvider({ home: homeB, client: fakeClient(homeB, [dataset]) });
  const result = await providerA.searchDatasets("titanic");
  assert.equal(result.items[0]?.ref, "heptapod/titanic");
  assert.deepEqual(providerA.getSearch(result.id), result);
  assert.throws(() => providerB.getSearch(result.id), /encontrad|inexistente/i);
  assert.ok(audit.some((line) => line.includes("count=1")));
  assert.equal(audit.join("\n").includes("Titanic"), false);
});

test("provider registra falha sanitizada sem resposta remota nem segredos", async (t) => {
  const home = temporaryHome(t);
  const runner: KaggleCommandRunner = { run: async () => { throw new Error("401 KAGGLE_API_TOKEN=very-secret"); } };
  const client = new KaggleClient({ runner, cwd: new ResearchStore(home).root, env: { KAGGLE_API_TOKEN: "very-secret" } });
  const audit: string[] = [];
  const provider = new KaggleResearchProvider({ home, client, audit: { log: (_kind, _tool, summary) => audit.push(summary) } });
  await assert.rejects(() => provider.searchDatasets("titanic"));
  assert.ok(audit.some((line) => line.includes("status=error")));
  assert.equal(audit.join("\n").includes("very-secret"), false);
});

test("provider cobre modelos, notebooks e diagnóstico de autenticação ausente", async (t) => {
  const home = temporaryHome(t);
  const client = fakeClient(home, [model, notebook]);
  const provider = new KaggleResearchProvider({ home, client, credentialOptions: { env: {}, fileProbe: () => ({ exists: false, mode: null, symbolicLink: false }) } });
  assert.equal((await provider.searchModels("gemma")).items[0]?.ref, "google/gemma");
  assert.equal((await provider.searchNotebooks("titanic")).items[0]?.ref, "owner/titanic-analysis");
  assert.deepEqual(await provider.checkAuthentication(), { configured: false, authenticated: false, source: "none" });
});
