/**
 * Lucky Command Center — API do Agente Autônomo
 *
 * Endpoints para controlar e monitorar o agente autônomo:
 * - POST /api/v1/agent/run — executa um objetivo de forma autônoma
 * - GET /api/v1/agent/status — status atual do agente
 * - GET /api/v1/agent/tools — lista ferramentas disponíveis
 * - GET /api/v1/agent/memories — lista memórias relevantes
 * - GET /api/v1/agent/experiences — lista experiências recentes
 * - GET /api/v1/agent/insights — lista insights de aprendizado
 */

import { db, audit, broadcastEvent } from "../server.ts";
import type { Tool } from "../../types.ts";
import type { Audit } from "../../kernel/audit.ts";
import { builtinTools } from "../../tools/builtin.ts";
import { webTools } from "../../tools/web.ts";
import { systemTools } from "../../tools/system.ts";
import { runAutonomousAgent, type AutonomousAgentDeps, type AutonomousResult } from "../../agent/autonomous-loop.ts";
import { ApprovalGate } from "../../kernel/approval.ts";
import { getToolExecutionService } from "../../kernel/tool-execution.ts";
import type { Store } from "../../store.ts";
import http from "node:http";
import { parseJsonBody, sendJson, sendError } from "./_util.ts";

type ApiRequest = http.IncomingMessage & { session?: { token: string } };
type ApiResponse = http.ServerResponse;

// Estado do agente em execução (memória)
let agentStatus: {
  running: boolean;
  currentGoal?: string;
  startedAt?: string;
  result?: AutonomousResult;
} = { running: false };

/**
 * Constrói as dependências do agente a partir dos recursos do servidor web.
 */
function buildAgentDeps(provider: any, store: Store, audit: Audit): AutonomousAgentDeps {
  // NÃO auto-aprovar operações que exigem consentimento humano.
  // O prompter retorna false por padrão; operações que exigem aprovação serão bloqueadas
  // na API web a menos que haja um mecanismo de aprovação prévia.
  const gate = new ApprovalGate(async () => false);
  return {
    provider,
    tools: [...builtinTools, ...webTools, ...systemTools],
    workspace: process.env.LUCKY_WORKSPACE ?? "workspace",
    home: process.env.LUCKY_HOME ?? "",
    mode: (process.env.LUCKY_MODE ?? "ask") as any,
    gate,
    audit,
    store,
    toolExecutionService: getToolExecutionService(),
  };
}

export async function handleAgent(
  req: ApiRequest,
  res: ApiResponse,
  method: string
): Promise<void> {
  const url = new URL(req.url ?? "", "http://localhost");
  const pathname = url.pathname;

  // ------------------------------------------------------------------
  // GET /api/v1/agent/status
  // ------------------------------------------------------------------
  if (method === "GET" && pathname === "/api/v1/agent/status") {
    sendJson(res, 200, {
      running: agentStatus.running,
      currentGoal: agentStatus.currentGoal,
      startedAt: agentStatus.startedAt,
      result: agentStatus.result,
      timestamp: new Date().toISOString(),
    });
    return;
  }

  // ------------------------------------------------------------------
  // GET /api/v1/agent/tools
  // ------------------------------------------------------------------
  if (method === "GET" && pathname === "/api/v1/agent/tools") {
    const allTools = [...builtinTools, ...webTools, ...systemTools];
    sendJson(res, 200, {
      tools: allTools.map((t) => ({
        name: t.name,
        description: t.description,
        risk: t.risk,
        permissions: t.permissions,
      })),
      total: allTools.length,
    });
    return;
  }

  // ------------------------------------------------------------------
  // GET /api/v1/agent/memories
  // ------------------------------------------------------------------
  if (method === "GET" && pathname === "/api/v1/agent/memories") {
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? "20"), 1), 200);
    const query = url.searchParams.get("q") ?? "";
    let memories: any[];
    if (query.trim()) {
      memories = (globalThis as any).__luckyStore?.searchMemory(query, limit) ?? [];
    } else {
      memories = (globalThis as any).__luckyStore?.listStructuredMemory(limit) ?? [];
    }
    sendJson(res, 200, { memories, total: memories.length });
    return;
  }

  // ------------------------------------------------------------------
  // GET /api/v1/agent/experiences
  // ------------------------------------------------------------------
  if (method === "GET" && pathname === "/api/v1/agent/experiences") {
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? "20"), 1), 200);
    const experiences = (globalThis as any).__luckyStore?.listExperiences(limit) ?? [];
    sendJson(res, 200, { experiences, total: experiences.length });
    return;
  }

  // ------------------------------------------------------------------
  // GET /api/v1/agent/insights
  // ------------------------------------------------------------------
  if (method === "GET" && pathname === "/api/v1/agent/insights") {
    const insights = (globalThis as any).__luckyStore?.listInsights() ?? [];
    sendJson(res, 200, { insights, total: insights.length });
    return;
  }

  // ------------------------------------------------------------------
  // POST /api/v1/agent/run — executa objetivo autônomo
  // ------------------------------------------------------------------
  if (method === "POST" && pathname === "/api/v1/agent/run") {
    if (agentStatus.running) {
      sendError(res, 409, "busy", "O agente já está executando um objetivo.");
      return;
    }

    let body: { goal?: string; maxSteps?: number };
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

    const store = (globalThis as any).__luckyStore as Store | undefined;
    const provider = (globalThis as any).__luckyProvider as any;
    if (!store || !provider) {
      sendError(res, 500, "internal_error", "Agente não inicializado (store ou provider ausente).");
      return;
    }

    agentStatus = { running: true, currentGoal: goal, startedAt: new Date().toISOString() };
    broadcastEvent("agent:started", { goal, startedAt: agentStatus.startedAt });
    audit.log("agent_started", "autonomous", `goal=${goal}`);

    try {
      const deps = buildAgentDeps(provider, store, audit);
      const result = await runAutonomousAgent(deps, goal, maxSteps);

      agentStatus = { running: false, currentGoal: goal, startedAt: agentStatus.startedAt, result };
      broadcastEvent("agent:completed", { goal, status: result.status, steps: result.steps, denied: result.denied });
      audit.log("agent_completed", "autonomous", `goal=${goal} status=${result.status} steps=${result.steps} denied=${result.denied}`);

      sendJson(res, 200, {
        ok: true,
        goal: result.goal,
        status: result.status,
        steps: result.steps,
        denied: result.denied,
        reflections: result.reflections,
        subTasks: result.subTasks,
        finalText: result.finalText,
      });
      return;
    } catch (error) {
      const msg = String(error);
      agentStatus = { running: false, currentGoal: goal };
      broadcastEvent("agent:failed", { goal, error: msg });
      audit.log("agent_error", "autonomous", `goal=${goal} error=${msg}`);
      sendError(res, 500, "agent_error", msg);
      return;
    }
  }

  sendError(res, 404, "not_found", "Endpoint do agente não encontrado.");
}

export { agentStatus };
