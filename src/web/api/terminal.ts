/**
 * Lucky Command Center — API de Terminal e Logs
 */

import { db, audit } from "../server.ts";
import http from "node:http";
import { parseJsonBody, sendJson, sendError } from "./_util.ts";
type ApiRequest = http.IncomingMessage & { session?: { token: string } };
type ApiResponse = http.ServerResponse;

export async function handleTerminal(
  req: ApiRequest,
  res: ApiResponse,
  method: string
): Promise<void> {
  const url = new URL(req.url ?? "", "http://localhost");
  const pathname = url.pathname;

  if (method === "GET" && pathname === "/api/v1/terminal/logs") {
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? "100"), 1), 1000);
    const rows = db.prepare("SELECT id, ts, kind, tool, summary FROM audit ORDER BY id DESC LIMIT ?").all(limit) as Array<Record<string, string | number>>;
    sendJson(res, 200, { logs: rows, total: rows.length });
    return;
  }

  if (method === "GET" && pathname === "/api/v1/terminal/events") {
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? "100"), 1), 1000);
    const rows = db.prepare("SELECT id, ts, kind, tool, summary FROM audit WHERE kind IN ('supervised_evolution_event','supervised_correction_event','cycle_transitioned','mission_executed','web_login','web_logout') ORDER BY id DESC LIMIT ?").all(limit) as Array<Record<string, string | number>>;
    sendJson(res, 200, { events: rows, total: rows.length });
    return;
  }

  if (method === "GET" && pathname === "/api/v1/terminal/errors") {
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? "100"), 1), 1000);
    const rows = db.prepare("SELECT id, ts, kind, tool, summary FROM audit WHERE kind LIKE '%error%' OR kind LIKE '%exception%' OR summary LIKE '%erro%' OR summary LIKE '%Error%' ORDER BY id DESC LIMIT ?").all(limit) as Array<Record<string, string | number>>;
    sendJson(res, 200, { errors: rows, total: rows.length });
    return;
  }

  if (method === "GET" && pathname === "/api/v1/terminal/history") {
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? "50"), 1), 500);
    const rows = db.prepare("SELECT id, ts, kind, tool, summary FROM audit WHERE kind IN ('mission','criterion','cycle_created','cycle_transitioned','task_created') ORDER BY id DESC LIMIT ?").all(limit) as Array<Record<string, string | number>>;
    sendJson(res, 200, { history: rows, total: rows.length });
    return;
  }

  sendError(res, 404, "not_found", "Endpoint não encontrado.");
}
