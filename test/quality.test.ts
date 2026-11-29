import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { isSupportedNodeVersion, runQualityGate } from "../src/testing/quality.ts";
import { inspectSandboxCapability } from "../src/security/sandbox.ts";

function qualityFixture(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-quality-integrity-"));
  fs.mkdirSync(path.join(root, "src"), { recursive: true });
  fs.mkdirSync(path.join(root, "test"), { recursive: true });
  fs.mkdirSync(path.join(root, "pc-extension"), { recursive: true });
  fs.symlinkSync(fileURLToPath(new URL("../node_modules", import.meta.url)), path.join(root, "node_modules"), process.platform === "win32" ? "junction" : "dir");
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "lucky", type: "module" }));
  fs.writeFileSync(path.join(root, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, noEmit: true }, include: ["src"] }));
  fs.writeFileSync(path.join(root, "src", "value.ts"), "export const value: number = 1;\n");
  fs.writeFileSync(path.join(root, "test", "pass.test.js"), "import { test } from 'node:test'; test('passa', () => {});\n");
  fs.writeFileSync(path.join(root, "pc-extension", "popup.js"), "void 0;\n");
  fs.writeFileSync(path.join(root, "pc-extension", "manifest.json"), JSON.stringify({ manifest_version: 3, name: "Lucky", version: "0.3.0" }));
  fs.writeFileSync(path.join(root, "critical.txt"), "conteúdo oficial\n");
  return root;
}

const officialHash = createHash("sha256").update("conteúdo oficial\n").digest("hex");

test("quality gate executa a integridade real e permite continuar quando ela é válida", async () => {
  const result = await runQualityGate(qualityFixture(), { releaseHashes: { "critical.txt": officialHash } });
  const integrity = result.checks.find((check) => check.name === "Integridade do release");
  assert.equal(integrity?.status, "PASSOU", result.report);
  assert.equal(result.ok, true, result.report);
});

test("quality gate reprova hash divergente sem ocultar a verificação de integridade", async () => {
  const result = await runQualityGate(qualityFixture(), { releaseHashes: { "critical.txt": "0".repeat(64) } });
  const integrity = result.checks.find((check) => check.name === "Integridade do release");
  assert.equal(integrity?.status, "FALHOU", result.report);
  assert.match(integrity?.detail ?? "", /critical\.txt: hash_mismatch/);
  assert.equal(result.ok, false, result.report);
});

test("quality gate reprova manifesto de integridade inválido", async () => {
  const result = await runQualityGate(qualityFixture(), { releaseHashes: { "critical.txt": "hash-inválido" } });
  const integrity = result.checks.find((check) => check.name === "Integridade do release");
  assert.equal(integrity?.status, "FALHOU", result.report);
  assert.match(integrity?.detail ?? "", /critical\.txt: invalid_manifest/);
  assert.equal(result.ok, false, result.report);
});

test("quality gate reprova erro na execução da verificação de integridade", async () => {
  const releaseHashes = Object.defineProperty({}, "critical.txt", {
    enumerable: true,
    get: () => { throw new Error("falha forçada do verificador"); },
  }) as Record<string, string>;
  const result = await runQualityGate(qualityFixture(), { releaseHashes });
  const integrity = result.checks.find((check) => check.name === "Integridade do release");
  assert.equal(integrity?.status, "FALHOU", result.report);
  assert.match(integrity?.detail ?? "", /falha forçada do verificador/);
  assert.equal(result.ok, false, result.report);
});

test("quality gate propaga isolamento Docker e falha fechado sem o backend", async () => {
  const capability = inspectSandboxCapability();
  const result = await runQualityGate(qualityFixture(), {
    releaseHashes: { "critical.txt": officialHash },
    isolation: "docker",
  });

  if (capability.available) {
    assert.equal(result.selfTests?.isolation, "docker", result.report);
    assert.equal(result.selfTests?.ok, true, result.report);
    assert.equal(result.checks.find((check) => check.name === "Suíte de regressão")?.status, "PASSOU", result.report);
  } else {
    assert.notEqual(result.selfTests?.isolation, "host", "a ausência do Docker não pode causar fallback para o host");
    assert.equal(result.ok, false, result.report);
    assert.equal(result.checks.find((check) => check.name === "Suíte de regressão")?.status, "FALHOU", result.report);
    assert.match(result.report, /Sandbox de sistema operacional indisponível/);
  }
});

test("quality gate usa TypeScript confiável quando a cópia não tem node_modules", async () => {
  const root = qualityFixture();
  fs.rmSync(path.join(root, "node_modules"), { force: true });
  const trustedDependenciesRoot = fileURLToPath(new URL("..", import.meta.url));
  const result = await runQualityGate(root, {
    releaseHashes: { "critical.txt": officialHash },
    trustedDependenciesRoot,
  });

  assert.equal(result.checks.find((check) => check.name === "TypeScript")?.status, "PASSOU", result.report);
  assert.equal(result.ok, true, result.report);
});

test("portão de qualidade aceita Node 22.18 ou superior", () => {
  assert.equal(isSupportedNodeVersion("v22.18.0"), true);
  assert.equal(isSupportedNodeVersion("v22.18.1"), true);
  assert.equal(isSupportedNodeVersion("v22.20.0"), true);
  assert.equal(isSupportedNodeVersion("v23.0.0"), true);
});

test("portão de qualidade rejeita Node abaixo do mínimo e versões inválidas", () => {
  assert.equal(isSupportedNodeVersion("v22.16.0"), false);
  assert.equal(isSupportedNodeVersion("v22.17.99"), false);
  assert.equal(isSupportedNodeVersion("v21.99.99"), false);
  assert.equal(isSupportedNodeVersion("não-é-versão"), false);
});
