import assert from "node:assert/strict";
import test from "node:test";
import { CredentialManager, type CredentialFileProbe, type AuthenticationStatus } from "../credentials.ts";

function fileProbeFactory(probes: Record<string, CredentialFileProbe>) {
  return (file: string): CredentialFileProbe => probes[file] ?? { exists: false, mode: null, symbolicLink: false };
}

test("credentials: sem credenciais configuradas retorna none", async () => {
  const authenticate = async () => {};
  const manager = new CredentialManager(authenticate, {
    env: {},
    fileProbe: () => ({ exists: false, mode: null, symbolicLink: false }),
  });
  const inspection = manager.inspect();
  assert.equal(inspection.configured, false);
  assert.equal(inspection.source, "none");
  assert.equal(inspection.secure, true);

  const status = await manager.checkAuthentication();
  assert.equal(status.configured, false);
  assert.equal(status.authenticated, false);
});

test("credentials: variável de ambiente KAGGLE_API_TOKEN é detectada sem expor valor", async () => {
  const secret = "do-not-expose";
  const authenticate = async () => {};
  const manager = new CredentialManager(authenticate, {
    env: { KAGGLE_API_TOKEN: secret },
    fileProbe: () => ({ exists: false, mode: null, symbolicLink: false }),
  });
  const inspection = manager.inspect();
  assert.equal(inspection.configured, true);
  assert.equal(inspection.source, "environment");
  assert.equal(inspection.secure, true);
  assert.equal(JSON.stringify(inspection).includes(secret), false);

  const status = await manager.checkAuthentication();
  assert.equal(status.authenticated, true);
  assert.equal(JSON.stringify(status).includes(secret), false);
});

test("credentials: KAGGLE_USERNAME + KAGGLE_KEY são detectados como environment", async () => {
  const authenticate = async () => {};
  const manager = new CredentialManager(authenticate, {
    env: { KAGGLE_USERNAME: "user", KAGGLE_KEY: "key" },
    fileProbe: () => ({ exists: false, mode: null, symbolicLink: false }),
  });
  const inspection = manager.inspect();
  assert.equal(inspection.configured, true);
  assert.equal(inspection.source, "environment");
});

test("credentials: arquivo legacy com permissão aberta (0o644) não é seguro", async () => {
  let called = false;
  const authenticate = async () => { called = true; };
  const manager = new CredentialManager(authenticate, {
    env: {},
    platform: "linux",
    fileProbe: (file) => file.endsWith("kaggle.json")
      ? { exists: true, mode: 0o644, symbolicLink: false }
      : { exists: false, mode: null, symbolicLink: false },
  });
  const inspection = manager.inspect();
  assert.equal(inspection.configured, true);
  assert.equal(inspection.source, "legacy-file");
  assert.equal(inspection.secure, false);

  const status = await manager.checkAuthentication();
  assert.equal(status.authenticated, false);
  assert.equal(called, false);
});

test("credentials: arquivo legacy com permissão restrita (0o600) é seguro", async () => {
  let called = false;
  const authenticate = async () => { called = true; };
  const manager = new CredentialManager(authenticate, {
    env: {},
    platform: "linux",
    fileProbe: (file) => file.endsWith("kaggle.json")
      ? { exists: true, mode: 0o600, symbolicLink: false }
      : { exists: false, mode: null, symbolicLink: false },
  });
  const inspection = manager.inspect();
  assert.equal(inspection.secure, true);

  const status = await manager.checkAuthentication();
  assert.equal(status.authenticated, true);
  assert.equal(called, true);
});

test("credentials: link simbólico não é considerado seguro", async () => {
  const authenticate = async () => {};
  const manager = new CredentialManager(authenticate, {
    env: {},
    platform: "linux",
    fileProbe: () => ({ exists: true, mode: 0o600, symbolicLink: true }),
  });
  const inspection = manager.inspect();
  assert.equal(inspection.secure, false);

  const status = await manager.checkAuthentication();
  assert.equal(status.authenticated, false);
});

test("credentials: falha de autenticação retorna erro sanitizado", async () => {
  const authenticate = async () => { throw new Error("401 KAGGLE_KEY=invalid-secret"); };
  const manager = new CredentialManager(authenticate, {
    env: { KAGGLE_USERNAME: "user", KAGGLE_KEY: "invalid-secret" },
    fileProbe: () => ({ exists: false, mode: null, symbolicLink: false }),
  });
  const failed = await manager.checkAuthentication();
  assert.equal(failed.authenticated, false);
  assert.equal(JSON.stringify(failed).includes("invalid-secret"), false);
});

test("credentials: nova tentativa após falha pode autenticar", async () => {
  let attempts = 0;
  const authenticate = async () => {
    attempts++;
    if (attempts === 1) throw new Error("401 KAGGLE_KEY=invalid-secret");
  };
  const manager = new CredentialManager(authenticate, {
    env: { KAGGLE_USERNAME: "user", KAGGLE_KEY: "invalid-secret" },
    fileProbe: () => ({ exists: false, mode: null, symbolicLink: false }),
  });
  const first = await manager.checkAuthentication();
  assert.equal(first.authenticated, false);
  const second = await manager.checkAuthentication();
  assert.equal(second.authenticated, true);
  assert.equal(attempts, 2);
});
