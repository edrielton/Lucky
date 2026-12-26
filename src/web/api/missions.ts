/**
 * Lucky Command Center — API de Missões / Task Center
 */

import { db, audit, store, broadcastEvent, provider, HOME, WORKSPACE } from "../server.ts";
import { runAgent } from "../../agent/loop.ts";
import { builtinTools } from "../../tools/builtin.ts";
import { ApprovalGate } from "../../kernel/approval.ts";
import { getToolExecutionService } from "../../kernel/tool-execution.ts";
import type { Criterion, Status } from "../../store.ts";
import http from "node:http";
import { parseJsonBody, sendJson, sendError } from "./_util.ts";
type ApiRequest = http.IncomingMessage & { session?: { token: string } };
type ApiResponse = http.ServerResponse;

function isCriterion(body: unknown): body is Criterion {
  const b = body as { type?: string; path?: string; text?: string; command?: string };
  if (b.type === "file_exists" && typeof b.path === "string") return true;
  if (b.type === "file_contains" && typeof b.path === "string" && typeof b.text === "string") return true;
  if (b.type === "command_ok" && typeof b.command === "string") return true;
  return false;
}

export async function handleMissions(
  req: ApiRequest,
  res: ApiResponse,
  method: string,
  id?: string
): Promise<void> {
  const url = new URL(req.url ?? "", "http://localhost");

  if (method === "GET" && url.pathname === "/api/v1/missions" && !id) {
    const missions = store.listMissions().map((m) => ({
      id: m.id, goal: m.goal, status: m.status, criteriaCount: m.criteria.length, result: m.result, created: m.created,
    }));
    sendJson(res, 200, { missions, total: missions.length });
    return;
  }

  if (method === "GET" && url.pathname === "/api/v1/missions" && id) {
    const m = store.getMission(id);
    if (!m) { sendError(res, 404, "not_found", "Missão não encontrada."); return; }
    sendJson(res, 200, m);
    return;
  }

  if (method === "POST" && url.pathname === "/api/v1/missions" && !id) {
    const body = await parseJsonBody(req) as { goal?: string };
    if (!body.goal || typeof body.goal !== "string") {
      sendError(res, 400, "invalid_body", "Campo 'goal' é obrigatório."); return;
    }
    const mission = store.createMission(body.goal);
    audit.log("mission_created", "core", `id=${mission.id} goal=${mission.goal}`);
    broadcastEvent("mission:created", { mission });
    sendJson(res, 201, mission);
    return;
  }

  if (method === "POST" && url.pathname === "/api/v1/missions" && id && url.pathname.endsWith("/criterion")) {
    const m = store.getMission(id);
    if (!m) { sendError(res, 404, "not_found", "Missão não encontrada."); return; }
    const body = await parseJsonBody(req);
    if (!isCriterion(body)) {
      sendError(res, 400, "invalid_body", "Critério inválido. Use type file_exists|file_contains|command_ok."); return;
    }
    store.addCriterion(id, body);
    audit.log("criterion_added", "core", `mission=${id} type=${body.type}`);
    broadcastEvent("mission:updated", { missionId: id });
    sendJson(res, 200, { ok: true, criteriaCount: m.criteria.length + 1 });
    return;
  }

  if (method === "POST" && url.pathname === "/api/v1/missions" && id && url.pathname.endsWith("/execute")) {
    const m = store.getMission(id);
    if (!m) { sendError(res, 404, "not_found", "Missão não encontrada."); return; }
    if (m.status !== "PENDING") {
      sendError(res, 409, "invalid_status", `Missão já está ${m.status}.`); return;
    }
    store.setStatus(id, "RUNNING");
    broadcastEvent("mission:status_changed", { missionId: id, status: "RUNNING" });
    audit.log("mission_executed", "core", `id=${id} goal=${m.goal}`);

    try {
      const deps = {
        provider: provider ?? null,
        tools: builtinTools,
        workspace: WORKSPACE,
        home: HOME,
        mode: "ask" as const,
        gate: new ApprovalGate(async () => false),
        audit,
        store,
        toolExecutionService: getToolExecutionService(),
      };
      const result = await runAgent(deps, m.goal, 12);
      const { verifyCriteria } = await import("../../verify.ts");
      const v = await verifyCriteria(m.criteria, (globalThis as any).__luckyWorkspace ?? ".");
      if (!m.criteria.length) store.setStatus(id, "AWAITING_APPROVAL", "sem critérios automáticos: revisão humana necessária");
      else store.setStatus(id, v.ok ? "COMPLETED" : "FAILED", v.ok ? "todos os critérios verificados" : "critérios falharam");
      broadcastEvent("mission:status_changed", { missionId: id, status: store.getMission(id)?.status });
      sendJson(res, 200, { ok: true, steps: result.steps, denied: result.denied, status: store.getMission(id)?.status });
    } catch (error) {
      store.setStatus(id, "BLOCKED", (error as Error).message);
      broadcastEvent("mission:status_changed", { missionId: id, status: "BLOCKED" });
      audit.log("mission_error", "core", `id=${id} error=${(error as Error).message}`);
      sendError(res, 500, "execution_error", (error as Error).message);
    }
    return;
  }

  if (method === "POST" && url.pathname === "/api/v1/missions" && id && url.pathname.endsWith("/cancel")) {
    const m = store.getMission(id);
    if (!m) { sendError(res, 404, "not_found", "Missão não encontrada."); return; }
    store.setStatus(id, "CANCELLED", "cancelada pelo usuário");
    broadcastEvent("mission:status_changed", { missionId: id, status: "CANCELLED" });
    audit.log("mission_cancelled", "core", `id=${id}`);
    sendJson(res, 200, { ok: true, status: "CANCELLED" });
    return;
  }

  if (method === "POST" && url.pathname === "/api/v1/missions" && id && url.pathname.endsWith("/complete")) {
    const m = store.getMission(id);
    if (!m) { sendError(res, 404, "not_found", "Missão não encontrada."); return; }
    store.setStatus(id, "COMPLETED", "concluída manualmente pelo usuário");
    broadcastEvent("mission:status_changed", { missionId: id, status: "COMPLETED" });
    audit.log("mission_completed_manual", "core", `id=${id}`);
    sendJson(res, 200, { ok: true, status: "COMPLETED" });
    return;
  }

  sendError(res, 404, "not_found", "Endpoint não encontrado.");
}
