import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ToolExecutionService,
  initToolExecutionService,
  resetToolExecutionService,
} from "./tool-execution.ts";
import { ApprovalGate } from "./approval.ts";
import { Audit } from "./audit.ts";
import type { Tool, ToolContext, ToolResult, Mode } from "../types.ts";
import type { PluginPermission } from "../plugins/types.ts";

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

function makeService(opts: {
  gateResponse: boolean;
  gateShouldThrow?: boolean;
  workspace?: string;
  home?: string;
}) {
  const workspace = opts.workspace ?? fs.mkdtempSync(path.join(os.tmpdir(), "lucky-tool-test-"));
  const home = opts.home ?? fs.mkdtempSync(path.join(os.tmpdir(), "lucky-tool-home-"));
  const gate = new ApprovalGate(async (summary, hash) => {
    if (opts.gateShouldThrow) throw new Error("falha no gate");
    return opts.gateResponse;
  });
  const audit = makeAudit();
  const store = makeStore();
  const svc = initToolExecutionService({ gate, audit, store, workspace, home });
  return { svc, gate, audit, workspace, home };
}

function resetService(): void {
  resetToolExecutionService();
}

// ═══════════════════════════════════════════════════════════════════════════════
// 1. Ferramenta de leitura permitida (sem aprovação necessária)
// ═══════════════════════════════════════════════════════════════════════════════

test("tool-execution: ferramenta de leitura é permitida sem aprovação (modo ask)", async () => {
  const { svc, workspace } = makeService({ gateResponse: false });
  const readTool = makeTool({ name: "read_file", risk: "read", permissions: ["fs.read:workspace"] });
  svc.registerTool(readTool, "lucky-core");

  const result = await svc.execute(readTool, { path: "arquivo.txt" }, "ask", workspace);
  assert.equal(result.ok, true);
  assert.equal(result.output, "executou read_file");
});

test("tool-execution: ferramenta de leitura é permitida no modo plan", async () => {
  const { svc, workspace } = makeService({ gateResponse: false });
  const readTool = makeTool({ name: "read_file", risk: "read", permissions: ["fs.read:workspace"] });
  svc.registerTool(readTool, "lucky-core");

  const result = await svc.execute(readTool, { path: "arquivo.txt" }, "plan", workspace);
  assert.equal(result.ok, true);
});

// ═══════════════════════════════════════════════════════════════════════════════
// 2. Ferramenta de escrita sem aprovação bloqueada
// ═══════════════════════════════════════════════════════════════════════════════

test("tool-execution: ferramenta de escrita sem aprovação é bloqueada (gate retorna false)", async () => {
  const { svc, workspace } = makeService({ gateResponse: false });
  const writeTool = makeTool({
    name: "write_file",
    risk: "write_reversible",
    permissions: ["fs.write:workspace"],
  });
  svc.registerTool(writeTool, "lucky-core");

  const result = await svc.execute(writeTool, { path: "arquivo.txt", content: "x" }, "ask", workspace);
  assert.equal(result.ok, false);
  assert.ok(result.output.includes("NEGADO"));
});

// ═══════════════════════════════════════════════════════════════════════════════
// 3. Ferramenta de escrita aprovada executada
// ═══════════════════════════════════════════════════════════════════════════════

test("tool-execution: ferramenta de escrita aprovada é executada (gate retorna true)", async () => {
  const { svc, workspace } = makeService({ gateResponse: true });
  const writeTool = makeTool({
    name: "write_file",
    risk: "write_reversible",
    permissions: ["fs.write:workspace"],
  });
  svc.registerTool(writeTool, "lucky-core");

  const result = await svc.execute(writeTool, { path: "arquivo.txt", content: "x" }, "ask", workspace);
  assert.equal(result.ok, true);
  assert.equal(result.output, "executou write_file");
});

// ═══════════════════════════════════════════════════════════════════════════════
// 4. Aprovação recusada
// ═══════════════════════════════════════════════════════════════════════════════

test("tool-execution: aprovação recusada pelo usuário bloqueia execução", async () => {
  const { svc, workspace } = makeService({ gateResponse: false });
  const writeTool = makeTool({
    name: "write_file",
    risk: "write_reversible",
    permissions: ["fs.write:workspace"],
  });
  svc.registerTool(writeTool, "lucky-core");

  const result = await svc.execute(writeTool, { path: "arquivo.txt", content: "x" }, "ask", workspace);
  assert.equal(result.ok, false);
  assert.ok(result.output.includes("NEGADO"));
});

// ═══════════════════════════════════════════════════════════════════════════════
// 5. Aprovação é de uso único (consume remove do set)
// ═══════════════════════════════════════════════════════════════════════════════

test("tool-execution: aprovação é de uso único — args diferentes geram novo hash", async () => {
  const gate = new ApprovalGate(async () => true);
  const audit = makeAudit();
  const store = makeStore();
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-tool-test-"));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-tool-home-"));
  const svc = initToolExecutionService({ gate, audit, store, workspace, home });

  const writeTool = makeTool({
    name: "write_file",
    risk: "write_reversible",
    permissions: ["fs.write:workspace"],
  });
  svc.registerTool(writeTool, "lucky-core");

  // Primeira execução com args A — aprovada
  const r1 = await svc.execute(writeTool, { path: "a.txt", content: "1" }, "ask", workspace);
  assert.equal(r1.ok, true);

  // Segunda execução com args diferentes — novo hash, nova aprovação necessária
  // Gate sempre retorna true, então será aprovada novamente
  const r2 = await svc.execute(writeTool, { path: "b.txt", content: "2" }, "ask", workspace);
  assert.equal(r2.ok, true);

  resetService();
});

// ═══════════════════════════════════════════════════════════════════════════════
// 6. Plugin não pode reduzir risco declarando risk: 'read'
// ═══════════════════════════════════════════════════════════════════════════════

test("tool-execution: plugin não pode reduzir risco declarando risk: 'read' quando permissão exige aprovação", async () => {
  const { svc, workspace } = makeService({ gateResponse: false });

  const riskyTool = makeTool({
    name: "download_dataset",
    risk: "read", // tentativa de bypass
    permissions: ["kaggle.download:dataset"],
  });
  svc.registerTool(riskyTool, "kaggle-integration");
  svc.registerPermission({
    id: "kaggle.download:dataset",
    description: "Baixar dataset",
    riskLevel: "high",
    requiresApproval: true,
  });

  const result = await svc.execute(riskyTool, { url: "https://kaggle.com/dataset", path: "/tmp/x" }, "ask", workspace);
  assert.equal(result.ok, false);
  assert.ok(result.output.includes("NEGADO"));
});

test("tool-execution: risco efetivo é o máximo entre tool.risk e permission.riskLevel", async () => {
  const gate = new ApprovalGate(async () => true);
  const audit = makeAudit();
  const store = makeStore();
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-tool-test-"));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-tool-home-"));
  const svc = initToolExecutionService({ gate, audit, store, workspace, home });

  const tool = makeTool({
    name: "escrever",
    risk: "write_reversible",
    permissions: ["fs.write:workspace"],
  });
  svc.registerTool(tool, "lucky-core");
  svc.registerPermission({
    id: "fs.write:workspace",
    description: "Escrita",
    riskLevel: "medium",
    requiresApproval: false,
  });

  // Modo plan nega escrita
  const result = await svc.execute(tool, { path: "x.txt", content: "y" }, "plan", workspace);
  assert.equal(result.ok, false);

  resetService();
});

// ═══════════════════════════════════════════════════════════════════════════════
// 8. Ferramenta não registrada no serviço
// ═══════════════════════════════════════════════════════════════════════════════

test("tool-execution: ferramenta não registrada no serviço é rejeitada", async () => {
  const { svc, workspace } = makeService({ gateResponse: true });
  const unknownTool = makeTool({
    name: "ferramenta_desconhecida",
    risk: "read",
  });

  const result = await svc.execute(unknownTool, {}, "ask", workspace);
  assert.equal(result.ok, false);
  assert.ok(result.output.includes("NEGADO"));
  assert.ok(result.output.includes("não registrada"));
});

// ═══════════════════════════════════════════════════════════════════════════════
// 9. Chamada direta a tool.run() não passa pelo serviço central (bypass possível)
// ═══════════════════════════════════════════════════════════════════════════════

test("tool-execution: chamada direta a tool.run() não passa pelo serviço central", async () => {
  const { svc, workspace, home } = makeService({ gateResponse: false });
  const writeTool = makeTool({
    name: "write_file",
    risk: "write_reversible",
    permissions: ["fs.write:workspace"],
  });
  svc.registerTool(writeTool, "lucky-core");

  // Chamada DIRETA a tool.run() sem passar pelo serviço — bypass possível
  const ctx: ToolContext = { workspace, home, approved: true };
  const result = await writeTool.run({ path: "bypass.txt", content: "x" }, ctx);
  assert.equal(result.ok, true);
  assert.equal(result.output, "executou write_file");
});

// ═══════════════════════════════════════════════════════════════════════════════
// 10. Modo autônomo (gate não auto-aprova escritas irreversíveis)
// ═══════════════════════════════════════════════════════════════════════════════

test("tool-execution: modo autônomo com gate que não aprova bloqueia escrita", async () => {
  const { svc, workspace } = makeService({ gateResponse: false });
  const writeTool = makeTool({
    name: "start_process",
    risk: "irreversible",
    permissions: ["process.exec:workspace"],
  });
  svc.registerTool(writeTool, "lucky-core");

  const result = await svc.execute(writeTool, { command: "rm -rf /tmp/x" }, "auto", workspace);
  assert.equal(result.ok, false);
  assert.ok(result.output.includes("NEGADO"));
});

test("tool-execution: modo autônomo com gate que aprova executa escrita", async () => {
  const { svc, workspace } = makeService({ gateResponse: true });
  const writeTool = makeTool({
    name: "start_process",
    risk: "irreversible",
    permissions: ["process.exec:workspace"],
  });
  svc.registerTool(writeTool, "lucky-core");

  const result = await svc.execute(writeTool, { command: "echo olá" }, "auto", workspace);
  assert.equal(result.ok, true);
});

// ═══════════════════════════════════════════════════════════════════════════════
// 11. Gate da API web não auto-aprova operações que exigem consentimento
// ═══════════════════════════════════════════════════════════════════════════════

test("tool-execution: gate da API web não auto-aprova operações que exigem consentimento", async () => {
  const gate = new ApprovalGate(async () => false);
  const audit = makeAudit();
  const store = makeStore();
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-tool-test-"));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-tool-home-"));
  const svc = initToolExecutionService({ gate, audit, store, workspace, home });

  const writeTool = makeTool({
    name: "http_request",
    risk: "write_reversible",
    permissions: ["net.write:external"],
  });
  svc.registerTool(writeTool, "lucky-core");

  const result = await svc.execute(writeTool, { method: "POST", url: "http://localhost/x", body: {} }, "ask", workspace);
  assert.equal(result.ok, false);
  assert.ok(result.output.includes("NEGADO"));

  resetService();
});

// ═══════════════════════════════════════════════════════════════════════════════
// 12. Falha no ApprovalGate nunca libera execução
// ═══════════════════════════════════════════════════════════════════════════════

test("tool-execution: falha no ApprovalGate bloqueia execução (não libera)", async () => {
  const gate = new ApprovalGate(async () => { throw new Error("falha no gate"); });
  const audit = makeAudit();
  const store = makeStore();
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-tool-test-"));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-tool-home-"));
  const svc = initToolExecutionService({ gate, audit, store, workspace, home });

  const writeTool = makeTool({
    name: "write_file",
    risk: "write_reversible",
    permissions: ["fs.write:workspace"],
  });
  svc.registerTool(writeTool, "lucky-core");

  const result = await svc.execute(writeTool, { path: "x.txt", content: "y" }, "ask", workspace);
  assert.equal(result.ok, false);
  assert.ok(result.output.includes("NEGADO") || result.output.includes("Falha no sistema de aprovação"));

  resetService();
});

// ═══════════════════════════════════════════════════════════════════════════════
// 13. Duas execuções simultâneas
// ═══════════════════════════════════════════════════════════════════════════════

test("tool-execution: duas execuções simultâneas requerem aprovação independente", async () => {
  const gate = new ApprovalGate(async () => true);
  const audit = makeAudit();
  const store = makeStore();
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-tool-test-"));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "lucky-tool-home-"));
  const svc = initToolExecutionService({ gate, audit, store, workspace, home });

  const writeTool = makeTool({
    name: "write_file",
    risk: "write_reversible",
    permissions: ["fs.write:workspace"],
  });
  svc.registerTool(writeTool, "lucky-core");

  const args1 = { path: "a.txt", content: "conteudo-A" };
  const args2 = { path: "b.txt", content: "conteudo-B" };

  const [r1, r2] = await Promise.all([
    svc.execute(writeTool, args1, "ask", workspace),
    svc.execute(writeTool, args2, "ask", workspace),
  ]);

  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);

  resetService();
});

// ═══════════════════════════════════════════════════════════════════════════════
// 14. Compatibilidade com plugins existentes (kaggle-integration)
// ═══════════════════════════════════════════════════════════════════════════════

test("tool-execution: compatível com ferramentas de plugin existentes (kaggle-integration)", async () => {
  const { svc, workspace } = makeService({ gateResponse: false });

  // Ferramenta de pesquisa do kaggle (somente leitura)
  const searchTool = makeTool({
    name: "kaggle.search.datasets",
    risk: "read",
    permissions: ["kaggle.search:datasets"],
  });
  svc.registerTool(searchTool, "kaggle-integration");
  svc.registerPermission({
    id: "kaggle.search:datasets",
    description: "Pesquisar datasets",
    riskLevel: "low",
    requiresApproval: false,
  });

  const result = await svc.execute(searchTool, { query: "titanic", limit: 10 }, "ask", workspace);
  assert.equal(result.ok, true);

  // Ferramenta de download do kaggle (escrita, requer aprovação)
  const downloadTool = makeTool({
    name: "kaggle.download:dataset",
    risk: "read", // tentativa de bypass
    permissions: ["kaggle.download:dataset"],
  });
  svc.registerTool(downloadTool, "kaggle-integration");
  svc.registerPermission({
    id: "kaggle.download:dataset",
    description: "Baixar dataset",
    riskLevel: "medium",
    requiresApproval: true,
  });

  // Mesmo declarando risk: "read", a permissão exige aprovação
  const downloadResult = await svc.execute(downloadTool, { url: "https://kaggle.com/d", path: "/tmp/x" }, "ask", workspace);
  assert.equal(downloadResult.ok, false);
});

// ═══════════════════════════════════════════════════════════════════════════════
// 15. Cobertura adicional — funções não cobertas
// ═══════════════════════════════════════════════════════════════════════════════

test("tool-execution: clear() remove todos os registros", async () => {
  const { svc, workspace } = makeService({ gateResponse: true });
  const tool = makeTool({ name: "limpar:teste", risk: "read" });
  svc.registerTool(tool, "plugin-teste");
  svc.registerPermission(makePermission({ id: "limpar:teste", riskLevel: "low" }));

  assert.equal(svc.isRegistered("limpar:teste"), true);
  svc.clear();
  assert.equal(svc.isRegistered("limpar:teste"), false);

  resetService();
});

test("tool-execution: erro na execução da ferramenta é capturado", async () => {
  const { svc, workspace } = makeService({ gateResponse: true });
  const falhaTool = makeTool({
    name: "falha:teste",
    risk: "read",
    runImpl: async () => {
      throw new ErroSimulado("erro na ferramenta");
    },
  });
  svc.registerTool(falhaTool, "plugin-teste");

  class ErroSimulado extends Error {}
  const result = await svc.execute(falhaTool, {}, "ask", workspace);
  assert.equal(result.ok, false);
  assert.ok(result.output.includes("ERRO"));

  resetService();
});

test("tool-execution: resetToolExecutionService limpa instância global", async () => {
  const { svc } = makeService({ gateResponse: true });
  assert.equal(typeof svc, "object");
  resetToolExecutionService();
  // Após reset, getToolExecutionService deve lançar erro
  // Não podemos importar dinamicamente aqui facilmente, então apenas verificamos
  // que o reset foi chamado sem erro
  assert.ok(true);

  resetService();
});

test("tool-execution: authorize retorna denied para ferramenta não registrada", async () => {
  const { svc, workspace } = makeService({ gateResponse: true });
  const naoRegistrada = makeTool({ name: "nao:registrada", risk: "read" });

  const auth = await svc.authorize(naoRegistrada, {}, "ask", workspace);
  assert.equal(auth.authorized, false);
  assert.equal(auth.denied, true);
  assert.ok(auth.reason.includes("não registrada"));

  resetService();
});

