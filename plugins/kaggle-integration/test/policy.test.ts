import assert from "node:assert/strict";
import test from "node:test";
import { SecurityPolicy, DEFAULT_RESEARCH_LIMITS, sanitizeError } from "../policy.ts";

const policy = new SecurityPolicy();

test("policy: aceita consultas, handles, arquivos e IDs válidos", () => {
  assert.equal(policy.validateQuery("  titanic survival  "), "titanic survival");
  assert.equal(policy.validateDatasetHandle("heptapod/titanic"), "heptapod/titanic");
  assert.equal(policy.validateKernelSuffix("owner/titanic-analysis"), "owner/titanic-analysis");
  assert.equal(policy.validateKernelSuffix("owner/titanic-analysis/3"), "owner/titanic-analysis/3");
  assert.equal(policy.validateCompetitionSlug("titanic"), "titanic");
  assert.equal(policy.validateRelativeFile("train/data.csv"), "train/data.csv");

  const id = crypto.randomUUID();
  assert.equal(policy.validateId(id), id);

  assert.equal(policy.validateMessage("minha submissão"), "minha submissão");

  assert.equal(DEFAULT_RESEARCH_LIMITS.maxResults, 20);
  assert.equal(DEFAULT_RESEARCH_LIMITS.maxDownloadBytes, 25 * 1024 * 1024);
});

test("policy: rejeita consulta vazia, excessiva, com controle e com credenciais", () => {
  for (const query of ["", " ", "x".repeat(201), "bad\0query", "line\nbreak"]) {
    assert.throws(() => policy.validateQuery(query));
  }
  assert.throws(() => policy.validateQuery("KAGGLE_KEY=super-secret"));
  assert.throws(() => policy.validateQuery("Bearer abcdef123456"));
});

test("policy: rejeita handle de dataset inválido", () => {
  for (const handle of ["owner", "/owner/data", "owner/../data", "owner/data/extra", "owner/data;rm", "owner"]) {
    assert.throws(() => policy.validateDatasetHandle(handle));
  }
});

test("policy: rejeita sufixo de kernel inválido", () => {
  for (const suffix of ["owner", "/owner/kernel", "owner/../kernel", "owner/kernel/extra"]) {
    assert.throws(() => policy.validateKernelSuffix(suffix));
  }
});

test("policy: rejeita slug de competição inválido", () => {
  for (const slug of ["", "/titanic", "titanic/competition", "titanic;rm"]) {
    assert.throws(() => policy.validateCompetitionSlug(slug));
  }
});

test("policy: rejeita arquivo inválido (traversal, absoluto, backlink, nulo)", () => {
  for (const file of ["", "/tmp/data.csv", "../data.csv", "train/../data.csv", "train\\data.csv", "train//data.csv", "C:/data.csv", "data\0.csv", "..", "."]) {
    assert.throws(() => policy.validateRelativeFile(file));
  }
});

test("policy: rejeita ID inválido", () => {
  for (const id of ["../secret", "not-a-uuid", "00000000-0000-0000-0000000000000/extra", "not-uuid-format"]) {
    assert.throws(() => policy.validateId(id));
  }
});

test("policy: rejeita mensagem vazia ou com credenciais", () => {
  assert.throws(() => policy.validateMessage(""));
  assert.throws(() => policy.validateMessage("KAGGLE_KEY=secret"));
});

test("sanitizeError: remove segredos comuns e limita tamanho", () => {
  const result = sanitizeError(`KAGGLE_KEY=super-secret KAGGLE_API_TOKEN=token123 {"key":"json-secret"} Bearer bearer-secret KAGGLE_KEY: colon-secret ${"x".repeat(600)}`);
  assert.equal(result.includes("super-secret"), false);
  assert.equal(result.includes("token123"), false);
  assert.equal(result.includes("json-secret"), false);
  assert.equal(result.includes("bearer-secret"), false);
  assert.equal(result.includes("colon-secret"), false);
  assert.ok(result.length <= 300);
});
