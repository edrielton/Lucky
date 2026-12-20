/**
 * Lucky Command Center — API de Auditoria (Security Center)
 */

import { db, audit } from "../server.ts";
import http from "node:http";
import { parseJsonBody, sendJson, sendError } from "./_util.ts";
type ApiRequest = http.IncomingMessage & { session?: { token: string } };
type ApiResponse = http.ServerResponse;

export async function handleAudit(
  req: ApiRequest,
  res: ApiResponse,
  method: string
): Promise<void> {
  const url = new URL(req.url ?? "", "http://localhost");
  const pathname = url.pathname;

  if (method === "GET" && pathname === "/api/v1/audit/entries") {
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? "50"), 1), 500);
    const offset = Math.max(Number(url.searchParams.get("offset") ?? "0"), 0);
    const rows = db.prepare("SELECT * FROM audit ORDER BY id DESC LIMIT ? OFFSET ?").all(limit, offset) as Array<Record<string, string | number>>;
    sendJson(res, 200, { entries: rows, limit, offset });
    return;
  }

  if (method === "GET" && pathname === "/api/v1/audit/verify") {
    const v = audit.verify();
    sendJson(res, 200, { ok: v.ok, brokenAt: v.brokenAt, count: audit.count() });
    return;
  }

  if (method === "GET" && pathname === "/api/v1/audit/count") {
    sendJson(res, 200, { count: audit.count() });
    return;
  }

  if (method === "GET" && pathname === "/api/v1/audit/search") {
    const kind = url.searchParams.get("kind") ?? "";
    const tool = url.searchParams.get("tool") ?? "";
    let query = "SELECT * FROM audit WHERE 1=1";
    const params: (string | number)[] = [];
    if (kind) { query += " AND kind = ?"; params.push(kind); }
    if (tool) { query += " AND tool = ?"; params.push(tool); }
    query += " ORDER BY id DESC LIMIT 100";
    const rows = db.prepare(query).all(...params) as Array<Record<string, string | number>>;
    sendJson(res, 200, { entries: rows, total: rows.length, filters: { kind, tool } });
    return;
  }

  sendError(res, 404, "not_found", "Endpoint não encontrado.");
}
