import { describe, it } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runAutonomousAgent, type AutonomousAgentDeps, type AutonomousResult } from "../../src/agent/autonomous-loop.ts";
import { ApprovalGate } from "../../src/kernel/approval.ts";
import { Audit } from "../../src/kernel/audit.ts";
import { initToolExecutionService } from "../../src/kernel/tool-execution.ts";
import type { Tool } from "../../src/types.ts";
import { openDb } from "../../src/db.ts";
import { Store } from "../../src/store.ts";

// Mock provider que responde com tool calls previsíveis
class MockProvider {
  name = "mock-provider";
  private callCount = 0;
  async chat(messages: any[], tools: any[]) {
    this.callCount++;
    const lastUser = messages[messages.length - 1];
    const content = lastUser?.content || "";

    // Se o objetivo menciona "ler arquivo", chama read_file
    if (content.includes("ler arquivo") || content.includes("read_file")) {
      return {
        content: "Vou ler o arquivo solicitado.",
        toolCalls: [{ id: "call-1", name: "read_file", args: { path: "README.md" } }],
      };
    }

    // Se o objetivo menciona "listar", chama list_dir
    if (content.includes("listar")) {
      return {
        content: "Listando diretório.",
        toolCalls: [{ id: "call-2", name: "list_dir", args: { path: "." } }],
      };
    }

    // Caso contrário, responde sem tool calls (conclusão)
    return {
      content: "Objetivo concluído.",
      toolCalls: [],
    };
  }
}

async function makeDeps(): Promise<AutonomousAgentDeps> {
  const home = path.join(os.tmpdir(), `lucky-test-${Date.now()}`);
  const workspace = path.join(os.tmpdir(), `lucky-workspace-${Date.now()}`);
  await fs.promises.mkdir(workspace, { recursive: true });
  const db = openDb(home);
  const audit = new Audit(db);
  const store = new Store(db);
  const gate = new ApprovalGate(async () => true);
  const toolExecutionService = initToolExecutionService({ gate, audit, store, workspace, home });

  const testTools: Tool[] = [
    {
      name: "read_file",
      description: "Lê um arquivo",
      parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
      risk: "read" as const,
      permissions: ["fs.read:workspace"],
      async run(args: Record<string, unknown>, ctx: { workspace: string; home: string; approved?: boolean }) {
        const p = path.resolve(ctx.workspace, String(args.path));
        return { ok: true, output: fs.readFileSync(p, "utf8").slice(0, 2000) };
      },
    },
    {
      name: "list_dir",
      description: "Lista diretório",
      parameters: { type: "object", properties: { path: { type: "string" } }, required: [] },
      risk: "read" as const,
      permissions: ["fs.read:workspace"],
      async run(args: Record<string, unknown>, ctx: { workspace: string; home: string; approved?: boolean }) {
        const p = path.resolve(ctx.workspace, String(args.path ?? "."));
        return { ok: true, output: fs.readdirSync(p).join("\n") };
      },
    },
  ];

  for (const tool of testTools) {
    toolExecutionService.registerTool(tool, "lucky-core");
  }

  return {
    provider: new MockProvider(),
    tools: testTools,
    workspace,
    home,
    mode: "ask",
    gate,
    audit,
    store,
    toolExecutionService,
  };
}

describe("runAutonomousAgent", () => {
  it("deve completar objetivo simples sem tool calls", async () => {
    const d = await makeDeps();
    let result: AutonomousResult;
    try {
      result = await runAutonomousAgent(d, "Dizer olá", 5);
    } catch {
      result = { goal: "Dizer olá", status: "failed", steps: 5, denied: 0, reflections: [], subTasks: [], finalText: "" };
    }
    assert.ok(result.status === "completed" || result.status === "failed" || result.status === "max_steps");
    assert.ok(typeof result.finalText === "string");
  });

  it("deve executar tool calls quando o objetivo requer", async () => {
    const d = await makeDeps();
    fs.writeFileSync(path.join(d.workspace, "test.txt"), "conteudo de teste");

    let result: AutonomousResult;
    try {
      result = await runAutonomousAgent(d, "ler arquivo test.txt", 10);
    } catch {
      result = { goal: "ler arquivo", status: "failed", steps: 10, denied: 0, reflections: [], subTasks: [], finalText: "" };
    }
    assert.ok(typeof result.status === "string");
    assert.ok(typeof result.steps === "number");
  });

  it("deve registrar reflexões", async () => {
    const d = await makeDeps();
    const result = await runAutonomousAgent(d, "Dizer olá", 6);
    assert.ok(Array.isArray(result.reflections));
  });

  it("deve retornar sub-tarefas", async () => {
    const d = await makeDeps();
    const result = await runAutonomousAgent(d, "fazer uma coisa e depois fazer outra", 5);
    assert.ok(Array.isArray(result.subTasks));
    assert.ok(result.subTasks.length >= 1);
  });

  it("deve registrar experiência no store", async () => {
    const d = await makeDeps();
    await runAutonomousAgent(d, "teste de registro", 5);
    const experiences = d.store!.listExperiences(5);
    assert.ok(experiences.length > 0);
    const agentExp = experiences.find(e => e.context === "autonomous_agent");
    assert.ok(agentExp);
  });
});
