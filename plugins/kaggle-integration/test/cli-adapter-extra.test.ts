import assert from "node:assert/strict";
import test from "node:test";
import {
  SpawnKaggleRunner,
  KaggleClient,
  type KaggleCommandResult,
  type KaggleCommandRunner,
  type KaggleCommandOptions,
} from "../cli-adapter.ts";

class FakeRunner implements KaggleCommandRunner {
  calls: Array<{ args: readonly string[]; options: KaggleCommandOptions }> = [];
  responses: Array<KaggleCommandResult | Error> = [];

  async run(args: readonly string[], options: KaggleCommandOptions): Promise<KaggleCommandResult> {
    this.calls.push({ args, options });
    const response = this.responses.shift();
    if (!response) throw new Error("Resposta de mock ausente");
    if (response instanceof Error) throw response;
    return response;
  }
}

const ok = (stdout: string): KaggleCommandResult => ({ stdout, exitCode: 0, timedOut: false });

test("cli-adapter: KaggleClient propaga erro de saída não-zero com sanitização", async () => {
  const runner = new FakeRunner();
  runner.responses.push(new Error("401 KAGGLE_KEY=secreto-invalido"));
  const client = new KaggleClient({ runner, cwd: "/tmp/trusted", env: { KAGGLE_KEY: "secreto-invalido" } });
  const error = await client.execute(["datasets", "list"]).catch((e) => e);
  const text = String(error);
  assert.equal(text.includes("secreto-invalido"), false);
  assert.ok(text.includes("[REDACTED]"));
});

test("cli-adapter: timedOut result lança erro", async () => {
  const runner = new FakeRunner();
  runner.responses.push({ stdout: "", exitCode: 0, timedOut: true });
  const client = new KaggleClient({ runner, cwd: "/tmp/trusted", env: {} });
  await assert.rejects(() => client.execute(["--version"]), /Tempo limite/);
});

test("cli-adapter: SpawnKaggleRunner executa comando real com sucesso", async () => {
  const runner = new SpawnKaggleRunner("true");
  const result = await runner.run([], { cwd: "/tmp", timeoutMs: 5000, maxOutputBytes: 1024, env: {} });
  assert.equal(result.exitCode, 0);
  assert.equal(result.timedOut, false);
});

test("cli-adapter: SpawnKaggleRunner executa comando com código de erro (lança)", async () => {
  const runner = new SpawnKaggleRunner("sh");
  await assert.rejects(() => runner.run(["-c", "exit 3"], { cwd: "/tmp", timeoutMs: 5000, maxOutputBytes: 1024, env: {} }), /código 3/);
});

test("cli-adapter: SpawnKaggleRunner com comando inexistente lança ENOENT", async () => {
  const runner = new SpawnKaggleRunner("/tmp/nao-existe-kaggle-xyz");
  await assert.rejects(() => runner.run([], { cwd: "/tmp", timeoutMs: 5000, maxOutputBytes: 1024, env: {} }), /CLI Kaggle não encontrada/);
});

test("cli-adapter: SpawnKaggleRunner respeita timeout e mata processo", async () => {
  const runner = new SpawnKaggleRunner("sleep");
  const result = await runner.run(["10"], { cwd: "/tmp", timeoutMs: 100, maxOutputBytes: 1024, env: {} });
  assert.equal(result.timedOut, true);
});

test("cli-adapter: KaggleClient com erro de spawn genérico não-ENOENT", async () => {
  const runner = new FakeRunner();
  runner.responses.push(Object.assign(new Error("algum erro de spawn"), { code: "EACCES" }));
  const client = new KaggleClient({ runner, cwd: "/tmp/trusted", env: {} });
  await assert.rejects(() => client.execute(["--version"]), /algum erro de spawn/);
});
