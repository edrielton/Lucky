/**
 * Lucky Command Center — API LangGraph
 *
 * Endpoints para executar fluxos de agente autônomo baseados em LangGraph:
 * - POST /api/v1/langgraph/run — executa um fluxo autônomo
 * - GET /api/v1/langgraph/status/:runId — status de uma execução
 * - GET /api/v1/langgraph/history/:runId — histórico de execução
 * - GET /api/v1/langgraph/nodes — lista nós disponíveis
 */

import type { Audit } from "../../kernel/audit.ts";
import type { Store } from "../../store.ts";
import type { Tool } from "../../types.ts";
import { builtinTools } from "../../tools/builtin.ts";
import { db as webDb } from "../server.ts";
import { CycleManager } from "../../development/state-machine.ts";
import {
  createLangGraphState,
  plannerNode,
  executorNode,
  reflectorNode,
  memoriaNode,
  createCycleMachineNode,
  runLangGraph,
  buildLangGraphDeps,
} from "../../agent/langgraph.ts";
import { ApprovalGate } from "../../kernel/approval.ts";
import { getToolExecutionService } from "../../kernel/tool-execution.ts";
import http from "node:http";
import { parseJsonBody, sendJson, sendError } from "./langgraph/_util.ts";

type ApiRequest = http.IncomingMessage & { session?: { token: string } };
type ApiResponse = http.ServerResponse;

// Execuções ativas em memória
const activeRuns = new Map<string, {
  status: string;
  goal: string;
  startedAt: string;
  result?: any;
  history: Array<{ node: string; timestamp: string }>;
}>;

/**
 * Constrói as dependências do LangGraph.
 */
function buildDeps(
  provider: any,
  store: Store,
  audit: Audit
): any {
  // NÃO auto-aprovar operações que exigem consentimento humano.
  const gate = new ApprovalGate(async () => false);
  const allTools = [...builtinTools];
  const cycleManager = new CycleManager({ db: webDb, lockTimeoutMs: 5 * 60 * 1000 });
  return {
    ...buildLangGraphDeps(provider, store, audit, gate, process.env.LUCKY_WORKSPACE ?? "workspace", process.env.LUCKY_HOME ?? "", (process.env.LUCKY_MODE ?? "ask") as any, getToolExecutionService()),
    cycleManager,
    toolExecutionService: getToolExecutionService(),
  };
}

export async function handleLangGraph(
  req: ApiRequest,
  res: ApiResponse,
  method: string
): Promise<void> {
  const url = new URL(req.url ?? "", "http://localhost");
  const pathname = url.pathname;
  const segments = pathname.slice("/api/v1/langgraph/".length).split("/").filter(Boolean);
  const resource = segments[0];
  const id = segments[1];

  // ------------------------------------------------------------------
  // POST /api/v1/langgraph/run
  // ------------------------------------------------------------------
  if (method === "POST" && pathname === "/api/v1/langgraph/run") {
    let body: { goal?: string; maxSteps?: number; cycleId?: string };
    try {
      body = (await parseJsonBody(req)) as { goal?: string; maxSteps?: number };
    } catch {
      sendError(res, 400, "invalid_body", "Corpo da requisição inválido.");
      return;
    }

    const goal = String(body.goal ?? "").trim();
    if (!goal) {
      sendError(res, 400, "invalid_body", "Campo 'goal' é obrigatório.");
      return;
    }
    const maxSteps = typeof body.maxSteps === "number" ? body.maxSteps : 20;
    const cycleId = typeof body.cycleId === "string" && body.cycleId.trim() ? body.cycleId.trim() : undefined;

    const runId = `run-${Date.now().toString(36)}`;

    const store = (globalThis as any).__luckyStore as Store | undefined;
    const provider = (globalThis as any).__luckyProvider as any;
    const audit = (globalThis as any).__luckyAudit as Audit | undefined;

    if (!store || !provider || !audit) {
      sendError(res, 500, "internal_error", "LangGraph não inicializado.");
      return;
    }

    const deps = buildDeps(provider, store, audit);
    deps.tools = [...builtinTools];

    const state = createLangGraphState(runId, goal, deps.tools, deps.workspace, deps.home, deps.mode);

    const nodes = {
      planner: plannerNode,
      executor: executorNode,
      reflector: reflectorNode,
      memoria: memoriaNode,
      cycle_machine: createCycleMachineNode(deps.cycleManager, "langgraph-agent"),
    };

    // Se houver cycleId, definir como próximo nó inicial
    if (cycleId) {
      state.nodeResults["cycleId"] = cycleId;
    }

    activeRuns.set(runId, {
      status: "running",
      goal,
      startedAt: new Date().toISOString(),
      history: [],
    });

    try {
      const { finalState, history } = await runLangGraph(state, nodes, deps, {
        maxSteps,
        onEvent: (event) => {
          const run = activeRuns.get(runId);
          if (run) {
            run.history.push({ node: event.node, timestamp: new Date().toISOString() });
            run.status = event.state.status;
          }
          audit.log("langgraph_event", "autonomous", `run=${runId} node=${event.node}`);
        },
      });

      activeRuns.set(runId, {
        status: finalState.status,
        goal,
        startedAt: activeRuns.get(runId)!.startedAt,
        result: {
          status: finalState.status,
          steps: finalState.metrics.steps,
          toolCalls: finalState.metrics.toolCalls,
          deniedCalls: finalState.metrics.deniedCalls,
          reflections: finalState.reflections,
          nodeResults: finalState.nodeResults,
          errors: finalState.errors,
        },
        history,
      });

      sendJson(res, 200, {
        ok: true,
        runId,
        status: finalState.status,
        steps: finalState.metrics.steps,
        toolCalls: finalState.metrics.toolCalls,
        deniedCalls: finalState.metrics.deniedCalls,
        reflections: finalState.reflections,
        history,
      });
      return;
    } catch (error) {
      activeRuns.set(runId, {
        status: "failed",
        goal,
        startedAt: activeRuns.get(runId)!.startedAt,
        result: { error: String(error) },
        history: [],
      });
      audit.log("langgraph_error", "autonomous", `run=${runId} error=${String(error)}`);
      sendError(res, 500, "langgraph_error", String(error));
      return;
    }
  }

  // ------------------------------------------------------------------
  // GET /api/v1/langgraph/runs — listar execuções ativas
  // ------------------------------------------------------------------
  if (method === "GET" && resource === "runs") {
    const runs = Array.from(activeRuns.entries()).map(([runId, run]) => ({
      runId,
      status: run.status,
      goal: run.goal,
      startedAt: run.startedAt,
    }));
    sendJson(res, 200, { runs, total: runs.length });
    return;
  }

  // ------------------------------------------------------------------
  // GET /api/v1/langgraph/status/:runId
  // ------------------------------------------------------------------
  if (method === "GET" && resource === "status" && id) {
    const run = activeRuns.get(id);
    if (!run) {
      sendError(res, 404, "not_found", "Execução não encontrada.");
      return;
    }
    sendJson(res, 200, {
      runId: id,
      status: run.status,
      goal: run.goal,
      startedAt: run.startedAt,
      result: run.result,
    });
    return;
  }

  // ------------------------------------------------------------------
  // GET /api/v1/langgraph/history/:runId
  // ------------------------------------------------------------------
  if (method === "GET" && resource === "history" && id) {
    const run = activeRuns.get(id);
    if (!run) {
      sendError(res, 404, "not_found", "Execução não encontrada.");
      return;
    }
    sendJson(res, 200, {
      runId: id,
      history: run.history,
    });
    return;
  }

  // ------------------------------------------------------------------
  // GET /api/v1/langgraph/nodes
  // ------------------------------------------------------------------
  if (method === "GET" && resource === "nodes") {
    sendJson(res, 200, {
      nodes: [
        { id: "planner", description: "Decompõe objetivo em sub-tarefas" },
        { id: "executor", description: "Chama modelo e executa ferramentas" },
        { id: "reflector", description: "Auto-avalia com raciocínio simbólico" },
        { id: "memoria", description: "Salva experiências no store" },
        { id: "cycle_machine", description: "Ciclo de evolução supervisionada (State Machine nativa)" },
      ],
      tools: builtinTools.map((t) => ({ name: t.name, description: t.description, risk: t.risk })),
    });
    return;
  }

  sendError(res, 404, "not_found", "Endpoint LangGraph não encontrado.");
}

export { activeRuns };
