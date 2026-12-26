import { describe, it } from "node:test";
import assert from "node:assert";
import {
  system_info,
  agent_processes,
  start_process,
  stop_process,
  disk_usage,
  systemTools,
} from "../../src/tools/system.ts";

const CTX = { workspace: ".", home: ".", approved: false };

describe("system_info tool", () => {
  it("deve retornar informações do sistema", async () => {
    const result = await system_info.run({}, CTX);
    assert.strictEqual(result.ok, true);
    assert.ok(result.output.includes("Sistema:"));
    assert.ok(result.output.includes("Node:"));
    assert.ok(result.output.includes("PID:"));
    assert.ok(result.output.includes("Memória:"));
    assert.ok(result.output.includes("Hostname:"));
  });
});

describe("agent_processes tool", () => {
  it("deve retornar nenhum processo inicialmente", async () => {
    const result = await agent_processes.run({}, CTX);
    assert.strictEqual(result.ok, true);
    assert.ok(result.output.includes("Nenhum processo gerenciado"));
  });
});

describe("start_process tool", () => {
  it("deve rejeitar comando vazio", async () => {
    const result = await start_process.run({ command: "" }, CTX);
    assert.strictEqual(result.ok, false);
    assert.ok(result.output.includes("Comando vazio"));
  });

  it("deve rejeitar metacaracteres de shell", async () => {
    const result = await start_process.run({ command: "ls; rm -rf /" }, CTX);
    assert.strictEqual(result.ok, false);
    assert.ok(result.output.includes("Metacaracteres de shell"));
  });
});

describe("stop_process tool", () => {
  it("deve rejeitar processo inexistente", async () => {
    const result = await stop_process.run({ id: "proc-inexistente" }, CTX);
    assert.strictEqual(result.ok, false);
    assert.ok(result.output.includes("não encontrado"));
  });
});

describe("disk_usage tool", () => {
  it("deve retornar uso de disco", async () => {
    const result = await disk_usage.run({}, CTX);
    assert.ok(typeof result.ok === "boolean");
    assert.ok(typeof result.output === "string");
  });
});

describe("systemTools export", () => {
  it("deve exportar 5 ferramentas", () => {
    assert.strictEqual(systemTools.length, 5);
    const nomes = systemTools.map(t => t.name);
    assert.ok(nomes.includes("system_info"));
    assert.ok(nomes.includes("agent_processes"));
    assert.ok(nomes.includes("start_process"));
    assert.ok(nomes.includes("stop_process"));
    assert.ok(nomes.includes("disk_usage"));
  });
});
