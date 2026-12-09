import assert from "node:assert/strict";
import test from "node:test";
import { CredentialManager } from "../src/research/kaggle/credentials.ts";
import { DEFAULT_RESEARCH_LIMITS, SecurityPolicy, sanitizeResearchError } from "../src/research/kaggle/policy.ts";

const policy = new SecurityPolicy();

test("policy aceita consultas, handles, arquivos e IDs estritos", () => {
  assert.equal(policy.validateQuery("  titanic survival  "), "titanic survival");
  assert.equal(policy.validateDatasetHandle("heptapod/titanic"), "heptapod/titanic");
  assert.equal(policy.validateRelativeFile("train/data.csv"), "train/data.csv");
  const id = crypto.randomUUID();
  assert.equal(policy.validateId(id), id);
  assert.equal(DEFAULT_RESEARCH_LIMITS.maxResults, 20);
  assert.equal(DEFAULT_RESEARCH_LIMITS.maxDownloadBytes, 25 * 1024 * 1024);
});

test("policy rejeita entrada vazia, excessiva, traversal e ambiguidade de path", () => {
  for (const query of ["", " ", "x".repeat(201), "bad\0query", "line\nbreak"]) {
    assert.throws(() => policy.validateQuery(query));
  }
  for (const handle of ["owner", "/owner/data", "owner/../data", "owner/data/extra", "owner/data;rm"]) {
    assert.throws(() => policy.validateDatasetHandle(handle));
  }
  for (const file of ["", "/tmp/data.csv", "../data.csv", "train/../data.csv", "train\\data.csv", "train//data.csv", "C:/data.csv", "data\0.csv"]) {
    assert.throws(() => policy.validateRelativeFile(file), file);
  }
  for (const id of ["../secret", "not-a-uuid", "00000000-0000-0000-0000-000000000000/extra"]) {
    assert.throws(() => policy.validateId(id), id);
  }
});

test("policy não aceita credenciais transportadas em argumentos de pesquisa", () => {
  assert.throws(() => policy.validateQuery("KAGGLE_KEY=super-secret"));
  assert.throws(() => policy.validateQuery("Bearer abcdef123456"));
});

test("sanitização limita erros e remove formatos comuns de segredos", () => {
  const result = sanitizeResearchError(`KAGGLE_KEY=super-secret KAGGLE_API_TOKEN=token123 {"key":"json-secret"} Bearer bearer-secret KAGGLE_KEY: colon-secret {"api_key":"file-secret"} ApI_KeY: mixed-secret ${"x".repeat(600)}`);
  assert.equal(result.includes("super-secret"), false);
  assert.equal(result.includes("token123"), false);
  assert.equal(result.includes("json-secret"), false);
  assert.equal(result.includes("bearer-secret"), false);
  assert.equal(result.includes("colon-secret"), false);
  assert.equal(result.includes("file-secret"), false);
  assert.equal(result.includes("mixed-secret"), false);
  assert.ok(result.length <= 300);
});

test("credenciais ausentes permitem diagnóstico sem fingir autenticação", async () => {
  let called = false;
  const manager = new CredentialManager(async () => { called = true; }, { env: {}, fileProbe: () => ({ exists: false, mode: null, symbolicLink: false }) });
  assert.deepEqual(manager.inspect(), { configured: false, source: "none", secure: true });
  const status = await manager.checkAuthentication();
  assert.equal(status.configured, false);
  assert.equal(status.authenticated, false);
  assert.equal(called, false);
});

test("token de ambiente é detectado sem revelar seu valor", async () => {
  const secret = "do-not-expose";
  const manager = new CredentialManager(async () => {}, { env: { KAGGLE_API_TOKEN: secret }, fileProbe: () => ({ exists: false, mode: null, symbolicLink: false }) });
  const inspection = manager.inspect();
  assert.equal(inspection.configured, true);
  assert.equal(inspection.source, "environment");
  assert.equal(JSON.stringify(inspection).includes(secret), false);
  assert.deepEqual(await manager.checkAuthentication(), { configured: true, authenticated: true, source: "environment" });
});

test("falha de autenticação retorna erro sanitizado e permite nova tentativa", async () => {
  let attempts = 0;
  const manager = new CredentialManager(async () => {
    attempts++;
    if (attempts === 1) throw new Error("401 KAGGLE_KEY=invalid-secret");
  }, { env: { KAGGLE_USERNAME: "user", KAGGLE_KEY: "invalid-secret" }, fileProbe: () => ({ exists: false, mode: null, symbolicLink: false }) });
  const failed = await manager.checkAuthentication();
  assert.equal(failed.authenticated, false);
  assert.equal(JSON.stringify(failed).includes("invalid-secret"), false);
  assert.equal((await manager.checkAuthentication()).authenticated, true);
});

test("arquivo POSIX com permissão aberta ou symlink não é considerado seguro", async () => {
  let authenticated = false;
  const manager = new CredentialManager(async () => { authenticated = true; }, {
    env: {},
    platform: "linux",
    fileProbe: (file) => file.endsWith("kaggle.json")
      ? { exists: true, mode: 0o644, symbolicLink: false }
      : { exists: false, mode: null, symbolicLink: false },
  });
  assert.deepEqual(manager.inspect(), { configured: true, source: "legacy-file", secure: false });
  assert.equal((await manager.checkAuthentication()).authenticated, false);
  assert.equal(authenticated, false);

  const linked = new CredentialManager(async () => { authenticated = true; }, {
    env: {},
    platform: "linux",
    fileProbe: () => ({ exists: true, mode: 0o600, symbolicLink: true }),
  });
  assert.equal(linked.inspect().secure, false);
  assert.equal((await linked.checkAuthentication()).authenticated, false);
});
