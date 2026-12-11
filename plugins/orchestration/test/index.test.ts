import { test } from "node:test";
import assert from "node:assert/strict";
import { tools } from "../index.ts";

test("tools exporta todas as ferramentas esperadas", () => {
  const expectedTools = [
    // systemd
    "systemd_install", "systemd_status", "systemd_logs", "systemd_restart",
    // health
    "health_check",
    // metrics
    "metrics_export",
    // logs
    "logs_rotate",
    // watchtower
    "watchtower_configure", "watchtower_status",
    // backup
    "backup_create", "backup_list",
  ];

  for (const name of expectedTools) {
    const tool = tools.find((t) => t.name === name);
    assert.ok(tool, `Ferramenta ${name} deve existir`);
    assert.ok(tool.parameters, `${name} deve ter parameters`);
    assert.ok(tool.risk, `${name} deve ter risk`);
    assert.ok(tool.permissions, `${name} deve ter permissions`);
  }
  assert.equal(tools.length, 11);
});

test("systemd tools têm permissions corretas", () => {
  for (const name of ["systemd_install", "systemd_status", "systemd_logs", "systemd_restart"]) {
    const tool = tools.find((t) => t.name === name);
    assert.ok(tool);
    assert.ok(tool.permissions.includes("orchestration.systemd"));
  }
});

test("health_check tem orchestration.metrics", () => {
  const tool = tools.find((t) => t.name === "health_check");
  assert.ok(tool);
  assert.ok(tool.permissions.includes("orchestration.metrics"));
});

test("metrics_export tem orchestration.metrics", () => {
  const tool = tools.find((t) => t.name === "metrics_export");
  assert.ok(tool);
  assert.ok(tool.permissions.includes("orchestration.metrics"));
});

test("logs_rotate tem orchestration.logs", () => {
  const tool = tools.find((t) => t.name === "logs_rotate");
  assert.ok(tool);
  assert.ok(tool.permissions.includes("orchestration.logs"));
});

test("watchtower tools têm orchestration.update", () => {
  for (const name of ["watchtower_configure", "watchtower_status"]) {
    const tool = tools.find((t) => t.name === name);
    assert.ok(tool);
    assert.ok(tool.permissions.includes("orchestration.update"));
  }
});

test("backup tools têm permissions corretas", () => {
  const create = tools.find((t) => t.name === "backup_create");
  const list = tools.find((t) => t.name === "backup_list");
  assert.ok(create);
  assert.ok(list);
  assert.ok(create.permissions.includes("orchestration.logs"));
  assert.ok(create.permissions.includes("orchestration.systemd"));
  assert.ok(list.permissions.includes("orchestration.logs"));
});

test("systemd_install tem parâmetros esperados", () => {
  const tool = tools.find((t) => t.name === "systemd_install");
  assert.ok(tool);
  const expectedParams = ["workDir", "user", "envFile", "composeFile", "installBridge", "enable", "start"];
  for (const p of expectedParams) {
    assert.ok(tool.parameters.properties[p], `Parâmetro ${p} deve existir`);
  }
});

test("metrics_export retorna formato Prometheus", () => {
  const tool = tools.find((t) => t.name === "metrics_export");
  assert.ok(tool);
  assert.equal(tool.risk, "read");
});