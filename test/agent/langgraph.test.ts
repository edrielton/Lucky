import { describe, it } from "node:test";
import assert from "node:assert";
import {
  createLangGraphState,
  plannerNode,
  executorNode,
  reflectorNode,
  memoriaNode,
  createCycleMachineNode,
  runLangGraph,
} from "../../src/agent/langgraph.ts";
import { ApprovalGate } from "../../src/kernel/approval.ts";
import { Audit } from "../../src/kernel/audit.ts";
import { initToolExecutionService } from "../../src/kernel/tool-execution.ts";
import { openDb } from "../../src/db.ts";
import { Store } from "../../src/store.ts";
import { CycleManager } from "../../src/development/state-machine.ts";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

// Mock provider que responde com tool calls previsíveis
class MockProvider {
  name = "mock-provider";
  private callCount = 0;
  async chat(messages: any[], tools: any[]) {
    this.callCount++;
    const lastUser = messages[messages.length - 1];
    const content = lastUser?.content || "";

    if (content.includes("Decida qual ferramenta usar")) {
      return {
        content: "Vou ler o arquivo.",
        toolCalls: [{ id: "call-1", name: "read_file", args: { path: "README.md" } }],
      };
    }

    return { content: "Tarefa concluída.", toolCalls: [] };
  }
}

async function makeDeps(): Promise<any> {
  const home = path.join(os.tmpdir(), `lucky-lg-test-${Date.now()}`);
  const workspace = path.join(os.tmpdir(), `lucky-lg-ws-${Date.now()}`);
  fs.mkdirSync(workspace, { recursive: true });
  const db = openDb(home);
  const audit = new Audit(db);
  const store = new Store(db);
  const gate = new ApprovalGate(async () => true);
  const allTools = [
    {
      name: "read_file",
      description: "Lê um arquivo",
      parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
      risk: "read" as const,
      permissions: ["fs.read:workspace"],
      async run(args: any, ctx: any) {
        const p = path.resolve(ctx.workspace, String(args.path));
        return { ok: true, output: fs.readFileSync(p, "utf8").slice(0, 2000) };
      },
    },
  ];
  const toolExecutionService = initToolExecutionService({ gate, audit, store, workspace, home });
  for (const tool of allTools) {
    toolExecutionService.registerTool(tool, "lucky-core");
  }
  return {
    provider: new MockProvider(),
    tools: allTools,
    gate,
    audit,
    store,
    workspace,
    home,
    mode: "ask",
    toolExecutionService,
  };
}

describe("LangGraph", () => {
  it("createLangGraphState deve criar estado inicial correto", () => {
    const state = createLangGraphState("run-1", "testar", [], "/workspace", "/home", "ask");
    assert.strictEqual(state.runId, "run-1");
    assert.strictEqual(state.goal, "testar");
    assert.strictEqual(state.status, "idle");
    assert.strictEqual(state.nextNode, "planner");
    assert.strictEqual(state.metrics.steps, 0);
    assert.strictEqual(state.metrics.toolCalls, 0);
    assert.strictEqual(state.metrics.deniedCalls, 0);
    assert.ok(Array.isArray(state.reflections));
    assert.strictEqual(state.reflections?.length, 0);
  });

  it("plannerNode deve decompor objetivo em sub-tarefas", async () => {
    const d = await makeDeps();
    const state = createLangGraphState("run-1", "fazer uma coisa e depois fazer outra", d.tools, d.workspace, d.home);
    const result = await plannerNode(state, d);
    assert.strictEqual(result.nextNode, "executor");
    assert.ok(result.state.executedNodes.includes("planner"));
    const plannerResult = result.state.nodeResults["planner"] as any;
    assert.ok(plannerResult.steps.length >= 1);
    assert.strictEqual(result.state.metrics.steps, 1);
  });

  it("executorNode deve chamar modelo e executar ferramentas", async () => {
    const d = await makeDeps();
    fs.writeFileSync(path.join(d.workspace, "README.md"), "# Teste");

    const state = createLangGraphState("run-1", "ler arquivo", d.tools, d.workspace, d.home);
    state.nextNode = "executor";
    state.messages.push({ role: "user", content: "Decida qual ferramenta usar" });

    const result = await executorNode(state, d);
    assert.strictEqual(result.nextNode, "reflector");
    assert.ok(result.state.metrics.toolCalls >= 1);
    assert.ok(result.state.executedNodes.includes("executor"));
  });

  it("reflectorNode deve gerar reflexões", async () => {
    const d = await makeDeps();
    const state = createLangGraphState("run-1", "testar reflexão", d.tools, d.workspace, d.home);
    state.metrics.steps = 5;
    state.metrics.deniedCalls = 3;
    state.nextNode = "reflector";

    const result = await reflectorNode(state, d);
    assert.ok(Array.isArray(result.state.reflections));
    assert.ok(result.state.executedNodes.includes("reflector"));
  });

  it("memoriaNode deve salvar experiência no store", async () => {
    const d = await makeDeps();
    const state = createLangGraphState("run-1", "testar memória", d.tools, d.workspace, d.home);
    state.status = "completed";
    state.nextNode = null;

    const result = await memoriaNode(state, d);
    assert.strictEqual(result.nextNode, null);
    assert.strictEqual(result.state.status, "completed");

    const experiences = d.store.listExperiences(5);
    assert.ok(experiences.length > 0);
    const lgExp = experiences.find((e: any) => e.context === "langgraph_agent");
    assert.ok(lgExp);
  });

  it("cycle_machineNode deve criar um ciclo de evolução", async () => {
    const d = await makeDeps();
    const home = d.home;
    const workspace = d.workspace;
    const db = openDb(home);
    const audit = new Audit(db);
    const cycleManager = new CycleManager({ db, lockTimeoutMs: 5 * 60 * 1000 });

    const state = createLangGraphState("run-cycle-1", "testar ciclo de evolução", d.tools, workspace, home, "ask");
    state.nextNode = "cycle_machine";

    const node = createCycleMachineNode(cycleManager, "test-owner");
    const result = await node(state, d);

    assert.ok(result.nextNode === "executor" || result.nextNode === "reflector" || result.nextNode === "memoria");
    assert.ok(result.state.executedNodes.includes("cycle_machine"));
    assert.ok(result.state.nodeResults["cycle_machine"]);
    assert.ok((result.state.nodeResults["cycle_machine"] as any).cycleId);
    assert.ok(result.state.cycleSnapshot);
    assert.strictEqual(result.state.cycleState, result.state.cycleSnapshot?.state);
  });

  it("cycle_machineNode deve retomar ciclo existente", async () => {
    const d = await makeDeps();
    const home = d.home;
    const workspace = d.workspace;
    const db = openDb(home);
    const audit = new Audit(db);
    const cycleManager = new CycleManager({ db, lockTimeoutMs: 5 * 60 * 1000 });

    // Criar um ciclo primeiro
    const config = {
      type: "evolution" as const,
      projectRoot: workspace,
      objective: "ciclo existente",
      maxAttempts: 3,
      timeoutMs: 300_000,
      autoApproveExecutionAndReview: false,
      id: "cycle-existente-123",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    cycleManager.createCycle(config);

    const state = createLangGraphState("run-cycle-2", "testar retomada", d.tools, workspace, home, "ask");
    state.nextNode = "cycle_machine";
    state.nodeResults["cycleId"] = "cycle-existente-123";

    const node = createCycleMachineNode(cycleManager, "test-owner");
    const result = await node(state, d);

    assert.ok(result.state.nodeResults["cycle_machine"]);
    assert.strictEqual((result.state.nodeResults["cycle_machine"] as any).cycleId, "cycle-existente-123");
    assert.ok(result.state.executedNodes.includes("cycle_machine"));
  });

  it("runLangGraph deve executar fluxo completo", async () => {
    const d = await makeDeps();
    fs.writeFileSync(path.join(d.workspace, "README.md"), "# Teste");

    const state = createLangGraphState("run-1", "ler arquivo README.md", d.tools, d.workspace, d.home);

    const nodes = {
      planner: plannerNode,
      executor: executorNode,
      reflector: reflectorNode,
      memoria: memoriaNode,
    };

    const result = await runLangGraph(state, nodes, d, { maxSteps: 10 });
    assert.ok(result.finalState.status === "completed" || result.finalState.status === "failed");
    assert.ok(result.history.length > 0);
    assert.ok(result.history.some((h) => h.node === "planner"));
    assert.ok(result.history.some((h) => h.node === "executor"));
  });

  it("runLangGraph deve respeitar maxSteps", async () => {
    const d = await makeDeps();
    const state = createLangGraphState("run-1", "testar limite", d.tools, d.workspace, d.home);

    const nodes = {
      planner: plannerNode,
      executor: executorNode,
      reflector: reflectorNode,
      memoria: memoriaNode,
    };

    const result = await runLangGraph(state, nodes, d, { maxSteps: 2 });
    assert.ok(result.finalState.metrics.steps <= 2);
  });
});
