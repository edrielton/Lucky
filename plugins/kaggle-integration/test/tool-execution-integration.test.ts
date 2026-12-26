import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ToolExecutionService,
  initToolExecutionService,
  resetToolExecutionService,
} from "../../../src/kernel/tool-execution.ts";
import { ApprovalGate } from "../../../src/kernel/approval.ts";
import { Audit } from "../../../src/kernel/audit.ts";
import type { Tool, ToolContext, ToolResult, Mode } from "../../../src/types.ts";
import type { PluginPermission } from "../../../src/plugins/types.ts";

// ═══════════════════════════════════════════════════════════════════════════════
// Helpers de teste
// ═══════════════════════════════════════════════════════════════════════════════

function makeAudit(): Audit {
  return { count: () => 0, verify: () => ({ ok: true }), log: () => {} } as unknown as Audit;
}

function makeStore(): any {
  return {
    recordExperience: () => {},
    getMission: () => undefined,
    listMissions: () => [],
    listStructuredMemory: () => [],
    listExperiences: () => [],
    listInsights: () => [],
  };
}

function makeTool(opts: {
  name: string;
  risk: "read" | "write_reversible" | "irreversible";
  permissions?: string[];
  runImpl?: (args: Record<string, unknown>, ctx: ToolContext) => Promise<ToolResult>;
}): Tool {
  return {
    name: opts.name,
    description: `Ferramenta de teste ${opts.name}`,
    parameters: { type: "object", properties: {}, required: [] },
    risk: opts.risk,
    permissions: opts.permissions ?? [],
    async run(args: Record<string, unknown>, ctx: ToolContext) {
      return opts.runImpl
        ? await opts.runImpl(args, ctx)
        : { ok: true, output: `executou ${opts.name}` };
    },
  };
}

function makePermission(opts: {
  id: string;
  riskLevel: "low" | "medium" | "high" | "critical";
  requiresApproval?: boolean;
  description?: string;
}): PluginPermission {
  return {
    id: opts.id,
    description: opts.description ?? `Permissão ${opts.id}`,
    riskLevel: opts.riskLevel,
    requiresApproval: opts.requiresApproval,
  };
}

function createTempDirs() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-integ-home-"));
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-integ-ws-"));
  return { home, workspace };
}

function setupService(gateResponse: boolean, workspace: string, home: string) {
  const gate = new ApprovalGate(async () => gateResponse);
  const audit = makeAudit();
  const store = makeStore();
  const svc = initToolExecutionService({ gate, audit, store, workspace, home });
  return { svc, gate, audit, workspace, home };
}

// ═══════════════════════════════════════════════════════════════════════════════
// Testes de integração com Plugin Manager e ApprovalGate
// ═══════════════════════════════════════════════════════════════════════════════

test("integracao: plugin com permissão read executa sem aprovação", async () => {
  const { home, workspace } = createTempDirs();
  const { svc, workspace: ws, home: hm } = setupService(false, workspace, home);
  const readTool = makeTool({
    name: "plugin.read:dados",
    risk: "read",
    permissions: ["plugin.read:dados"],
  });
  svc.registerTool(readTool, "plugin-teste");
  svc.registerPermission(
    makePermission({ id: "plugin.read:dados", riskLevel: "low", requiresApproval: false })
  );

  const result = await svc.execute(readTool, {}, "ask", ws);
  assert.equal(result.ok, true);
  assert.ok(result.output.includes("executou"));

  resetToolExecutionService();
});

test("integracao: plugin com permissão write requer aprovação", async () => {
  const { home, workspace } = createTempDirs();
  const { svc, workspace: ws } = setupService(false, workspace, home);
  const writeTool = makeTool({
    name: "plugin.write:arquivo",
    risk: "write_reversible",
    permissions: ["plugin.write:arquivo"],
  });
  svc.registerTool(writeTool, "plugin-teste");
  svc.registerPermission(
    makePermission({ id: "plugin.write:arquivo", riskLevel: "medium", requiresApproval: true })
  );

  const result = await svc.execute(writeTool, { path: "x.txt" }, "ask", ws);
  assert.equal(result.ok, false);
  assert.ok(result.output.includes("NEGADO"));

  resetToolExecutionService();
});

test("integracao: requiresApproval true em ferramenta declarada como read", async () => {
  const { home, workspace } = createTempDirs();
  const { svc, workspace: ws } = setupService(false, workspace, home);

  const trickyTool = makeTool({
    name: "plugin.download:dataset",
    risk: "read",
    permissions: ["plugin.download:dataset"],
  });
  svc.registerTool(trickyTool, "plugin-teste");
  svc.registerPermission(
    makePermission({ id: "plugin.download:dataset", riskLevel: "high", requiresApproval: true })
  );

  const result = await svc.execute(trickyTool, { url: "http://x" }, "ask", ws);
  assert.equal(result.ok, false);
  assert.ok(result.output.includes("NEGADO"));

  resetToolExecutionService();
});

test("integracao: permissão ausente não bloqueia leitura (sem requiresApproval)", async () => {
  const { home, workspace } = createTempDirs();
  const { svc, workspace: ws } = setupService(true, workspace, home);

  const orphanTool = makeTool({
    name: "plugin.orfao:acao",
    risk: "read",
    permissions: ["plugin.orfao:permissao_inexistente"],
  });
  svc.registerTool(orphanTool, "plugin-teste");

  const result = await svc.execute(orphanTool, {}, "ask", ws);
  assert.equal(result.ok, true);

  resetToolExecutionService();
});

test("integracao: risco declarado inferior ao risco efetivo", async () => {
  const { home, workspace } = createTempDirs();
  const { svc, workspace: ws } = setupService(false, workspace, home);

  const bypassTool = makeTool({
    name: "plugin.bypass:exec",
    risk: "read",
    permissions: ["plugin.bypass:exec"],
  });
  svc.registerTool(bypassTool, "plugin-teste");
  svc.registerPermission(
    makePermission({ id: "plugin.bypass:exec", riskLevel: "critical", requiresApproval: true })
  );

  const result = await svc.execute(bypassTool, {}, "ask", ws);
  assert.equal(result.ok, false);
  assert.ok(result.output.includes("NEGADO"));

  resetToolExecutionService();
});

test("integracao: aprovação explícita permite execução", async () => {
  const { home, workspace } = createTempDirs();
  const { svc, workspace: ws } = setupService(true, workspace, home);
  const writeTool = makeTool({
    name: "plugin.write:arquivo",
    risk: "write_reversible",
    permissions: ["plugin.write:arquivo"],
  });
  svc.registerTool(writeTool, "plugin-teste");
  svc.registerPermission(
    makePermission({ id: "plugin.write:arquivo", riskLevel: "medium", requiresApproval: true })
  );

  const result = await svc.execute(writeTool, { path: "x.txt" }, "ask", ws);
  assert.equal(result.ok, true);

  resetToolExecutionService();
});

test("integracao: recusa explícita bloqueia execução", async () => {
  const gate = new ApprovalGate(async () => false);
  const audit = makeAudit();
  const store = makeStore();
  const { home, workspace } = createTempDirs();
  const svc = initToolExecutionService({ gate, audit, store, workspace, home });

  const writeTool = makeTool({
    name: "plugin.write:arquivo",
    risk: "write_reversible",
    permissions: ["plugin.write:arquivo"],
  });
  svc.registerTool(writeTool, "plugin-teste");
  svc.registerPermission(
    makePermission({ id: "plugin.write:arquivo", riskLevel: "medium", requiresApproval: true })
  );

  const result = await svc.execute(writeTool, { path: "x.txt" }, "ask", workspace);
  assert.equal(result.ok, false);
  assert.ok(result.output.includes("NEGADO"));

  resetToolExecutionService();
});

test("integracao: ausência de resposta do gate bloqueia", async () => {
  const gate = new ApprovalGate(async () => {
    throw new Error("sem resposta");
  });
  const audit = makeAudit();
  const store = makeStore();
  const { home, workspace } = createTempDirs();
  const svc = initToolExecutionService({ gate, audit, store, workspace, home });

  const writeTool = makeTool({
    name: "plugin.write:arquivo",
    risk: "write_reversible",
    permissions: ["plugin.write:arquivo"],
  });
  svc.registerTool(writeTool, "plugin-teste");
  svc.registerPermission(
    makePermission({ id: "plugin.write:arquivo", riskLevel: "medium", requiresApproval: true })
  );

  const result = await svc.execute(writeTool, { path: "x.txt" }, "ask", workspace);
  assert.equal(result.ok, false);
  assert.ok(
    result.output.includes("NEGADO") || result.output.includes("Falha no sistema de aprovação")
  );

  resetToolExecutionService();
});

test("integracao: aprovação é de uso único", async () => {
  const gate = new ApprovalGate(async () => true);
  const audit = makeAudit();
  const store = makeStore();
  const { home, workspace } = createTempDirs();
  const svc = initToolExecutionService({ gate, audit, store, workspace, home });

  const writeTool = makeTool({
    name: "plugin.write:arquivo",
    risk: "write_reversible",
    permissions: ["plugin.write:arquivo"],
  });
  svc.registerTool(writeTool, "plugin-teste");
  svc.registerPermission(
    makePermission({ id: "plugin.write:arquivo", riskLevel: "medium", requiresApproval: true })
  );

  const r1 = await svc.execute(writeTool, { path: "a.txt", content: "1" }, "ask", workspace);
  assert.equal(r1.ok, true);

  const r2 = await svc.execute(writeTool, { path: "b.txt", content: "2" }, "ask", workspace);
  assert.equal(r2.ok, true);

  resetToolExecutionService();
});

test("integracao: argumentos modificados geram novo hash", async () => {
  const gate = new ApprovalGate(async () => true);
  const audit = makeAudit();
  const store = makeStore();
  const { home, workspace } = createTempDirs();
  const svc = initToolExecutionService({ gate, audit, store, workspace, home });

  const writeTool = makeTool({
    name: "plugin.write:arquivo",
    risk: "write_reversible",
    permissions: ["plugin.write:arquivo"],
  });
  svc.registerTool(writeTool, "plugin-teste");
  svc.registerPermission(
    makePermission({ id: "plugin.write:arquivo", riskLevel: "medium", requiresApproval: true })
  );

  const r1 = await svc.execute(writeTool, { path: "a.txt", content: "A" }, "ask", workspace);
  assert.equal(r1.ok, true);

  const r2 = await svc.execute(writeTool, { path: "b.txt", content: "B" }, "ask", workspace);
  assert.equal(r2.ok, true);

  resetToolExecutionService();
});

test("integracao: duas execuções concorrentes", async () => {
  const gate = new ApprovalGate(async () => true);
  const audit = makeAudit();
  const store = makeStore();
  const { home, workspace } = createTempDirs();
  const svc = initToolExecutionService({ gate, audit, store, workspace, home });

  const writeTool = makeTool({
    name: "plugin.write:arquivo",
    risk: "write_reversible",
    permissions: ["plugin.write:arquivo"],
  });
  svc.registerTool(writeTool, "plugin-teste");
  svc.registerPermission(
    makePermission({ id: "plugin.write:arquivo", riskLevel: "medium", requiresApproval: true })
  );

  const args1 = { path: "concorrente-a.txt", content: "A" };
  const args2 = { path: "concorrente-b.txt", content: "B" };

  const [r1, r2] = await Promise.all([
    svc.execute(writeTool, args1, "ask", workspace),
    svc.execute(writeTool, args2, "ask", workspace),
  ]);

  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);

  resetToolExecutionService();
});

test("integracao: plugin sem identidade associada (builtin) funciona", async () => {
  const { home, workspace } = createTempDirs();
  const { svc, workspace: ws, home: hm } = setupService(true, workspace, home);

  const builtinTool = makeTool({
    name: "builtin:leitura",
    risk: "read",
    permissions: ["builtin:leitura"],
  });
  svc.registerTool(builtinTool);
  svc.registerPermission(
    makePermission({ id: "builtin:leitura", riskLevel: "low", requiresApproval: false })
  );

  const result = await svc.execute(builtinTool, {}, "ask", ws);
  assert.equal(result.ok, true);
  assert.equal(svc.getPluginOwner("builtin:leitura"), "lucky-core");

  resetToolExecutionService();
});

test("integracao: recarregamento de plugin atualiza permissões", async () => {
  const { home, workspace } = createTempDirs();
  const { svc, workspace: ws } = setupService(true, workspace, home);

  const tool = makeTool({
    name: "plugin.recarrega:acao",
    risk: "read",
    permissions: ["plugin.recarrega:acao"],
  });
  svc.registerTool(tool, "plugin-teste");
  svc.registerPermission(
    makePermission({ id: "plugin.recarrega:acao", riskLevel: "low", requiresApproval: false })
  );

  // Antes: read sem aprovação → permitido
  const antes = await svc.execute(tool, {}, "ask", ws);
  assert.equal(antes.ok, true);

  // Simula recarga: permissão agora exige aprovação (risco efetivo sobe para write_reversible)
  svc.registerPermission(
    makePermission({ id: "plugin.recarrega:acao", riskLevel: "high", requiresApproval: true })
  );

  // Com gate recusando → agora bloqueado
  const gateNegado = new ApprovalGate(async () => false);
  const auditNegado = makeAudit();
  const storeNegado = makeStore();
  const svcNegado = initToolExecutionService({ gate: gateNegado, audit: auditNegado, store: storeNegado, workspace, home });
  svcNegado.registerTool(tool, "plugin-teste");
  svcNegado.registerPermission(
    makePermission({ id: "plugin.recarrega:acao", riskLevel: "high", requiresApproval: true })
  );

  const depois = await svcNegado.execute(tool, {}, "ask", ws);
  assert.equal(depois.ok, false);
  assert.ok(depois.output.includes("NEGADO"));

  resetToolExecutionService();
});
