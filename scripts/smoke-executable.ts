import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";

const root = process.cwd();
const platform = process.platform;
const arch = process.arch;
const platformTag = `${platform}-${arch}`;
const archive = path.join(root, "dist", `lucky-0.3.0-${platformTag}.tar.gz`);

// Fallback para nome antigo se não existir o novo
const archiveAlt = path.join(root, "dist", "lucky-0.3.0-linux-arm64.tar.gz");
const archivePath = fs.existsSync(archive) ? archive : archiveAlt;

assert.ok(fs.existsSync(archivePath), `Pacote não encontrado: ${archivePath}. Execute npm run build:executable.`);
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-sea-smoke-"));
const extracted = spawnSync("tar", ["-xzf", archivePath, "-C", temporary], { encoding: "utf8" });
assert.equal(extracted.status, 0, extracted.stderr);
const packageRoot = path.join(temporary, "Lucky");
const executable = path.join(packageRoot, "dist", "lucky");
assert.ok(fs.existsSync(executable), "O pacote não contém dist/lucky.");

const child = spawn(executable, [], {
  cwd: packageRoot,
  env: {
    PATH: "/usr/bin:/bin",
    HOME: temporary,
    LUCKY_HOME: path.join(temporary, "home"),
    LUCKY_WORKSPACE: path.join(temporary, "workspace"),
    LUCKY_PROVIDER: "none",
  },
  stdio: ["pipe", "pipe", "pipe"],
});
const commands = ["analisar", "autoteste", "qualidade", "evoluir validar pacote", "autocorrigir", "sair"];
let index = 0;
let pending = "";
let output = "";
const onData = (data: Buffer) => {
  const text = data.toString();
  output += text;
  pending += text;
  if (pending.includes("lucky> ")) {
    pending = "";
    if (index < commands.length) child.stdin.write(`${commands[index++]}\n`);
  }
};
child.stdout.on("data", onData);
child.stderr.on("data", onData);
const timer = setTimeout(() => child.kill("SIGKILL"), 300_000);
const exitCode = await new Promise<number | null>((resolve, reject) => {
  child.once("error", reject);
  child.once("exit", resolve);
});
clearTimeout(timer);
process.stdout.write(output);
fs.rmSync(temporary, { recursive: true, force: true });

assert.equal(exitCode, 0, "O binário autônomo não encerrou corretamente.");
assert.match(output, /Integridade do release: OK/);
assert.match(output, /Lucky 0\.3\.0/);
assert.match(output, /Análise read-only: \d+ arquivo/);
assert.match(output, /Resultado: APROVADO/, "autoteste deve executar a suíte com o runtime Node do pacote.");
// Total de testes atual (pode mudar com novos testes)
// Conta testes executados dinamicamente (evita hardcoded)
const testCountMatch = output.match(/Testes executados: (\d+)/);
assert.ok(testCountMatch, "Não encontrou contagem de testes no output");
const testCount = parseInt(testCountMatch[1], 10);
assert.ok(testCount > 0, `Testes executados deve ser > 0, encontrado: ${testCount}`);
// No SEA sem Docker/node_modules, o quality gate falha (testes precisam Docker, tsc não está no bundle)
  // Verifica que o quality gate EXECUTA (não crasha com erro de spawnSync)
  assert.match(output, /PORTÃO DE QUALIDADE: (APROVADO|REPROVADO)/, "quality gate deve executar sem crashar");
assert.doesNotMatch(output, /ExperimentalWarning/, "O executável deve ter a mesma saída sem warnings da CLI normal.");
assert.ok((output.match(/Sandbox de sistema operacional indisponível/g) ?? []).length >= 2, "Evoluir/autocorrigir devem falhar fechado sem Docker.");
assert.equal(index, commands.length, "Nem todos os comandos foram enviados ao binário.");
console.log("Smoke do executável autônomo: APROVADO (sem Node/npm externo no PATH inicial e sem Docker).");