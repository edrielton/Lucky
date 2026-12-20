/**
 * Lucky Command Center — API de Tarefas (Task Center)
 */

import { db, audit, store } from "../server.ts";
import http from "node:http";
import { parseJsonBody, sendJson, sendError } from "./_util.ts";
type ApiRequest = http.IncomingMessage & { session?: { token: string } };
type ApiResponse = http.ServerResponse;

export async function handleTasks(
  req: ApiRequest,
  res: ApiResponse,
  method: string,
  id?: string
): Promise<void> {
  const url = new URL(req.url ?? "", "http://localhost");

  if (method === "GET" && url.pathname === "/api/v1/tasks/stats") {
    const missions = store.listMissions();
    sendJson(res, 200, {
      total: missions.length,
      pending: missions.filter((m) => m.status === "PENDING").length,
      running: missions.filter((m) => m.status === "RUNNING").length,
      completed: missions.filter((m) => m.status === "COMPLETED").length,
      failed: missions.filter((m) => m.status === "FAILED").length,
      blocked: missions.filter((m) => m.status === "BLOCKED").length,
      cancelled: missions.filter((m) => m.status === "CANCELLED").length,
      awaitingApproval: missions.filter((m) => m.status === "AWAITING_APPROVAL").length,
    });
    return;
  }

  if (method === "GET" && url.pathname === "/api/v1/tasks" && !id) {
    const statusFilter = url.searchParams.get("status");
    let missions = store.listMissions();
    if (statusFilter) missions = missions.filter((m) => m.status === statusFilter);
    sendJson(res, 200, {
      tasks: missions.map((m) => ({
        id: m.id, goal: m.goal, status: m.status, criteriaCount: m.criteria.length, result: m.result, created: m.created,
      })),
      total: missions.length,
    });
    return;
  }

  if (method === "GET" && url.pathname === "/api/v1/tasks" && id) {
    const m = store.getMission(id);
    if (!m) { sendError(res, 404, "not_found", "Tarefa não encontrada."); return; }
    sendJson(res, 200, m);
    return;
  }

  if (method === "POST" && url.pathname === "/api/v1/tasks" && !id) {
    const body = await parseJsonBody(req) as { goal?: string };
    if (!body.goal || typeof body.goal !== "string") {
      sendError(res, 400, "invalid_body", "Campo 'goal' é obrigatório."); return;
    }
    const task = store.createMission(body.goal);
    audit.log("task_created", "core", `id=${task.id} goal=${task.goal}`);
    sendJson(res, 201, task);
    return;
  }

  if (method === "POST" && url.pathname === "/api/v1/tasks" && id && url.pathname.endsWith("/cancel")) {
    const m = store.getMission(id);
    if (!m) { sendError(res, 404, "not_found", "Tarefa não encontrada."); return; }
    store.setStatus(id, "CANCELLED", "cancelada pelo usuário");
    audit.log("task_cancelled", "core", `id=${id}`);
    sendJson(res, 200, { ok: true, status: "CANCELLED" });
    return;
  }

  if (method === "GET" && url.pathname === "/api/v1/tasks" && id && url.pathname.endsWith("/logs")) {
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? "50"), 1), 500);
    const rows = db.prepare(
      "SELECT id, ts, kind, tool, summary FROM audit WHERE summary LIKE ? ORDER BY id DESC LIMIT ?"
    ).all(`%${id}%`, limit) as Array<Record<string, string | number>>;
    sendJson(res, 200, { taskId: id, logs: rows, total: rows.length });
    return;
  }

  sendError(res, 404, "not_found", "Endpoint não encontrado.");
}
