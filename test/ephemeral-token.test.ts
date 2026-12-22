import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { EphemeralTokenStore, ephemeralTokens } from "../src/security/ephemeral-token.ts";

function novoStore(): EphemeralTokenStore {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-tokens-test-"));
  return new EphemeralTokenStore(tmpDir);
}

test("gera um token efêmero válido", () => {
  const store = novoStore();
  const resultado = store.gerar("publicacao");
  assert.ok(resultado.token);
  assert.ok(resultado.hash);
  assert.equal(resultado.hash.length, 64); // SHA-256 hex
  assert.ok(resultado.expiresAt > Date.now());
  assert.ok(resultado.expiresAt - Date.now() <= 10 * 60 * 1000 + 1000);
});

test("token gerado é válido para validação (sem consumir)", () => {
  const store = novoStore();
  const resultado = store.gerar("teste_validacao");
  const validacao = store.validar(resultado.token);
  assert.equal(validacao.ok, true);
  assert.equal(validacao.operation, "teste_validacao");
});

test("consumir token invalido retorna falso", () => {
  const store = novoStore();
  const resultado = store.consumir("token_inexistente_abc123");
  assert.equal(resultado.ok, false);
  assert.equal(resultado.reason, "token_invalido");
});

test("consumir token valido marca como usado", () => {
  const store = novoStore();
  const resultado = store.gerar("teste_consumo");
  const primeira = store.consumir(resultado.token);
  assert.equal(primeira.ok, true);
  // Mesmo token não pode ser consumido de novo
  const segunda = store.consumir(resultado.token);
  assert.equal(segunda.ok, false);
  assert.equal(segunda.reason, "token_ja_usado");
});

test("token expiracao customizada", () => {
  const store = novoStore();
  const curto = 1000; // 1 segundo
  const resultado = store.gerar("expira_rapido", curto);
  const antes = store.validar(resultado.token);
  assert.equal(antes.ok, true);
  assert.ok(resultado.expiresAt - Date.now() <= curto + 100);
});

test("listar pendentes retorna tokens ativos", () => {
  const store = novoStore();
  store.gerar("op1");
  store.gerar("op2");
  const pendentes = store.listarPendentes();
  const ops = pendentes.map((p) => p.operation);
  assert.ok(ops.includes("op1"));
  assert.ok(ops.includes("op2"));
  for (const p of pendentes) {
    assert.ok(p.expiresAt > Date.now());
    assert.equal(p.uses, 0);
    assert.equal(p.maxUses, 1);
  }
});

test("revogar token invalida antes do uso", () => {
  const store = novoStore();
  const resultado = store.gerar("teste_revogar");
  const revogado = store.revogar(resultado.token);
  assert.equal(revogado, true);
  const apos = store.validar(resultado.token);
  assert.equal(apos.ok, false);
  assert.equal(apos.reason, "token_invalido");
});

test("hash do token e diferente do token em texto puro", () => {
  const store = novoStore();
  const resultado = store.gerar("hash_teste");
  assert.notEqual(resultado.token, resultado.hash);
  const esperado = createHash("sha256").update(resultado.token).digest("hex");
  assert.equal(resultado.hash, esperado);
});

test("singleton ephemeralTokens está disponível", () => {
  assert.ok(ephemeralTokens);
  assert.equal(typeof ephemeralTokens.gerar, "function");
  assert.equal(typeof ephemeralTokens.consumir, "function");
  assert.equal(typeof ephemeralTokens.validar, "function");
  assert.equal(typeof ephemeralTokens.listarPendentes, "function");
  assert.equal(typeof ephemeralTokens.revogar, "function");
  assert.equal(typeof ephemeralTokens.contarAtivos, "function");
});
