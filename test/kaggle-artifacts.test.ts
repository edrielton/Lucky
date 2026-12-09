import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ArtifactManager } from "../src/research/kaggle/artifacts.ts";
import { KaggleClient, type KaggleCommandOptions, type KaggleCommandRunner } from "../src/research/kaggle/client.ts";
import { ResearchStore } from "../src/research/kaggle/store.ts";

function home(t: test.TestContext): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-kaggle-artifact-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function managerFor(t: test.TestContext, effect: (destination: string) => void, options: { id?: string } = {}): { manager: ArtifactManager; calls: string[][]; store: ResearchStore } {
  const store = new ResearchStore(home(t));
  const calls: string[][] = [];
  const runner: KaggleCommandRunner = { run: async (args: readonly string[], command: KaggleCommandOptions) => {
    calls.push([...args]);
    const destinationIndex = args.indexOf("-p");
    effect(args[destinationIndex + 1] ?? command.cwd);
    return { stdout: "", exitCode: 0, timedOut: false };
  } };
  const client = new KaggleClient({ runner, cwd: store.root });
  return { manager: new ArtifactManager(store, client, () => options.id ?? crypto.randomUUID()), calls, store };
}

test("CSV único é hasheado e liberado somente dentro da quarentena", async (t) => {
  const { manager, calls, store } = managerFor(t, (destination) => {
    fs.mkdirSync(path.join(destination, "train"), { recursive: true });
    fs.writeFileSync(path.join(destination, "train", "data.csv"), "actual,baseline,candidate\n1,1,1\n0,0,1\n");
  });
  const manifest = await manager.download("owner/data", "train/data.csv");
  assert.equal(manifest.mediaKind, "csv");
  assert.equal(manifest.state, "ready");
  assert.equal(manifest.bytes, 38);
  assert.equal(manifest.sha256, createHash("sha256").update("actual,baseline,candidate\n1,1,1\n0,0,1\n").digest("hex"));
  assert.ok(manifest.path.startsWith(store.root + path.sep));
  assert.deepEqual(calls[0]?.slice(0, 3), ["datasets", "download", "owner/data"]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.includes("--unzip"), false);
  assert.deepEqual(manager.get(manifest.id), manifest);
});

test("arquivo acima da cota é recusado antes de liberar manifesto", async (t) => {
  const { manager } = managerFor(t, (destination) => fs.writeFileSync(path.join(destination, "large.csv"), Buffer.alloc(25 * 1024 * 1024 + 1)));
  await assert.rejects(() => manager.download("owner/data", "large.csv"), /limite/i);
});

test("paths maliciosos não chegam ao executor", async (t) => {
  const { manager, calls } = managerFor(t, () => assert.fail("não deveria executar"));
  for (const name of ["../escape.csv", "/tmp/escape.csv", "train\\escape.csv", "train/../escape.csv"]) {
    await assert.rejects(() => manager.download("owner/data", name));
  }
  assert.equal(calls.length, 0);
});

test("destino preexistente não é sobrescrito", async (t) => {
  const id = crypto.randomUUID();
  const storeRoot = home(t);
  const store = new ResearchStore(storeRoot);
  store.createRecord("artifacts", id);
  const client = new KaggleClient({ runner: { run: async () => assert.fail("não deveria executar") }, cwd: store.root });
  const manager = new ArtifactManager(store, client, () => id);
  await assert.rejects(() => manager.download("owner/data", "data.csv"));
});

test("symlink e arquivos inesperados são rejeitados sem leitura do alvo", async (t) => {
  const linked = managerFor(t, (destination) => {
    const secret = path.join(path.dirname(destination), "outside.csv");
    fs.writeFileSync(secret, "not dataset");
    fs.symlinkSync(secret, path.join(destination, "data.csv"));
  });
  await assert.rejects(() => linked.manager.download("owner/data", "data.csv"), /simb/i);

  const multiple = managerFor(t, (destination) => {
    fs.writeFileSync(path.join(destination, "data.csv"), "a,b,c\n1,1,1\n");
    fs.writeFileSync(path.join(destination, "unexpected.py"), "raise SystemExit(99)\n");
  });
  await assert.rejects(() => multiple.manager.download("owner/data", "data.csv"), /inesperad|múltiplos/i);
  assert.equal(multiple.calls.length, 1);
});

test("notebook, ZIP e executável permanecem opacos e inelegíveis", async (t) => {
  for (const name of ["notebook.ipynb", "data.zip", "program.exe"]) {
    const { manager } = managerFor(t, (destination) => fs.writeFileSync(path.join(destination, name), "external content"));
    const artifact = await manager.download("owner/data", name);
    assert.equal(artifact.mediaKind, "quarantined");
    assert.equal(artifact.state, "quarantined");
  }
});

test("falha de rede pode ser seguida por um download válido em novo diretório", async (t) => {
  const store = new ResearchStore(home(t));
  let attempts = 0;
  const runner: KaggleCommandRunner = { run: async (args: readonly string[]) => {
    attempts++;
    if (attempts === 1) throw new Error("network down");
    const destination = args[args.indexOf("-p") + 1];
    if (!destination) throw new Error("destino ausente no mock");
    fs.writeFileSync(path.join(destination, "data.csv"), "actual,baseline,candidate\n1,1,1\n");
    return { stdout: "", exitCode: 0, timedOut: false };
  } };
  const client = new KaggleClient({ runner, cwd: store.root });
  const manager = new ArtifactManager(store, client);
  await assert.rejects(() => manager.download("owner/data", "data.csv"));
  await assert.doesNotReject(() => manager.download("owner/data", "data.csv"));
  assert.equal(attempts, 2);
});
