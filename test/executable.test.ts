import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const launcher = fileURLToPath(new URL("../bin/lucky", import.meta.url));

function launcherEnv(root: string): NodeJS.ProcessEnv {
  return {
    ...process.env,
    PATH: `${path.dirname(process.execPath)}${path.delimiter}/usr/bin${path.delimiter}/bin`,
    LUCKY_HOME: path.join(root, "home"),
    LUCKY_WORKSPACE: path.join(root, "workspace"),
    LUCKY_PROVIDER: "none",
  };
}

test("launcher inicia a CLI real a partir de outro diretório", () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-launcher-"));
  const result = spawnSync(launcher, [], {
    cwd: temporary,
    input: "sair\n",
    encoding: "utf8",
    env: launcherEnv(temporary),
    timeout: 20_000,
  });

  assert.equal(result.status, 0, result.stderr || result.stdout || result.error?.message);
  assert.match(result.stdout, /Lucky 0\.4\.0/);
  // Na primeira execução / clone do repositório, a integridade pode não estar
  // confirmada (não bloqueia mais). O importante é o Lucky iniciar.
  assert.match(
    result.stdout,
    /Integridade do release: OK|Integridade do release não confirmada/,
  );
});

test("launcher explica quando o Node configurado não existe", () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-launcher-"));
  const result = spawnSync(launcher, [], {
    cwd: temporary,
    encoding: "utf8",
    env: { ...launcherEnv(temporary), NODE_BIN: path.join(temporary, "node-inexistente") },
    timeout: 5_000,
  });

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Node\.js.*não encontrado/i);
});

test("launcher rejeita Node sem validar a versão mínima", () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-launcher-"));
  const result = spawnSync(launcher, [], {
    cwd: temporary,
    encoding: "utf8",
    env: { ...launcherEnv(temporary), NODE_BIN: "/bin/false" },
    timeout: 5_000,
  });

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Node\.js.*22\.18/i);
});

test("main exportada aceita o caminho do entrypoint usado pelo SEA", () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-entrypoint-"));
  const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
  const script = `const { main } = await import(${JSON.stringify(pathToFileURL(cli).href)}); await main(${JSON.stringify(cli)});`;
  const result = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", script], {
    cwd: temporary,
    input: "sair\n",
    encoding: "utf8",
    env: launcherEnv(temporary),
    timeout: 20_000,
  });

  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /Lucky 0\.4\.0/);
});
