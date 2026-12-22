import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { scanSecrets, SECRET_PATTERNS } from "../scripts/scan-secrets.ts";

test("escâner de segredos não encontra nada em diretório limpo", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-scan-clean-"));
  fs.writeFileSync(path.join(root, "seguro.ts"), 'const x = 1;\n');
  const findings = scanSecrets(root);
  assert.equal(findings.length, 0);
});

test("escâner detecta Google/Gemini API key", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-scan-gemini-"));
  fs.writeFileSync(path.join(root, "config.ts"), 'const GEMINI_KEY = "AIzaSyABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890";\n');
  const findings = scanSecrets(root);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].pattern, "Google/Gemini API key");
});

test("escâner detecta GitHub token", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-scan-github-"));
  fs.writeFileSync(path.join(root, "env.ts"), 'const TOKEN = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";\n');
  const findings = scanSecrets(root);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].pattern, "GitHub token");
});

test("escâner detecta AWS access key", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-scan-aws-"));
  fs.writeFileSync(path.join(root, "creds.ts"), 'const KEY = "AKIAIOSFODNN7EXAMPLE";\n');
  const findings = scanSecrets(root);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].pattern, "AWS access key");
});

test("escâner detecta chave privada PEM", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-scan-pem-"));
  fs.writeFileSync(path.join(root, "key.pem"), "-----BEGIN PRIVATE KEY-----\nMIIE...\n-----END PRIVATE KEY-----\n");
  const findings = scanSecrets(root);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].pattern, "Chave privada (PEM)");
});

test("escâner detecta senha com valor atribuído", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-scan-pwd-"));
  fs.writeFileSync(path.join(root, "db.ts"), 'const senha = "minhasenha123";\n');
  const findings = scanSecrets(root);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].pattern, "Senha com valor atribuído");
});

test("escâner ignora diretório .claude", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-scan-claude-"));
  fs.mkdirSync(path.join(root, ".claude"), { recursive: true });
  fs.writeFileSync(path.join(root, ".claude", "segredo.ts"), 'const KEY = "AIzaSyABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890";\n');
  const findings = scanSecrets(root);
  assert.equal(findings.length, 0);
});

test("escâner ignora arquivos de teste (.test.ts) para padrão de senha", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-scan-test-"));
  fs.writeFileSync(path.join(root, "meu.test.ts"), 'const senha = "senha-de-teste-123";\n');
  const findings = scanSecrets(root);
  assert.equal(findings.length, 0);
});

test("denylist detecta palavras específicas", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-scan-deny-"));
  fs.writeFileSync(path.join(root, "config.ts"), 'const NUMERO = "+5511999999999";\n');
  const denylistFile = path.join(root, "denylist.txt");
  fs.writeFileSync(denylistFile, "+5511999999999\n");
  const findings = scanSecrets(root, denylistFile);
  // Conta apenas hits de denylist que NÃO estão no próprio arquivo denylist
  const denylistHits = findings.filter((f) => f.pattern === "denylist" && f.file !== path.basename(denylistFile));
  assert.equal(denylistHits.length, 1);
  assert.equal(denylistHits[0].match, "+5511999999999");
});

test("os padrões de segredo estão definidos e não vazios", () => {
  assert.ok(SECRET_PATTERNS.length > 0);
  for (const pat of SECRET_PATTERNS) {
    assert.ok(pat.name);
    assert.ok(pat.re);
  }
});
