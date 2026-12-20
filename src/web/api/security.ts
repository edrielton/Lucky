/**
 * Lucky Command Center — API de Segurança (Security Center)
 */

import { db, audit } from "../server.ts";
import { inspectSandboxCapability } from "../../security/sandbox.ts";
import { verifyReleaseIntegrity, formatIntegrityReport } from "../../security/integrity.ts";
import path from "node:path";
import http from "node:http";
import { parseJsonBody, sendJson, sendError } from "./_util.ts";
type ApiRequest = http.IncomingMessage & { session?: { token: string } };
type ApiResponse = http.ServerResponse;

const RELEASE_ROOT = path.resolve(process.cwd());

export async function handleSecurity(
  req: ApiRequest,
  res: ApiResponse,
  method: string
): Promise<void> {
  const url = new URL(req.url ?? "", "http://localhost");
  const pathname = url.pathname;

  if (method === "GET" && pathname === "/api/v1/security/sandbox") {
    const cap = inspectSandboxCapability();
    sendJson(res, 200, {
      available: cap.available, backend: cap.backend, image: cap.image, reason: cap.reason,
      timestamp: new Date().toISOString(),
    });
    return;
  }

  if (method === "GET" && pathname === "/api/v1/security/policies") {
    sendJson(res, 200, {
      allowlist: ["git status", "git diff", "git log", "node --version"],
      shellDisabled: true, pathTraversalProtection: true, symlinkBlocking: true,
      dotenvProtection: true, concurrentModificationBlocking: true,
      publicationRequiresApproval: true, timestamp: new Date().toISOString(),
    });
    return;
  }

  if (method === "GET" && pathname === "/api/v1/security/access-log") {
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? "50"), 1), 500);
    const rows = db.prepare(
      "SELECT id, ts, kind, tool, summary FROM audit WHERE kind IN ('web_login','web_logout','unauthorized','api_error') ORDER BY id DESC LIMIT ?"
    ).all(limit) as Array<Record<string, string | number>>;
    sendJson(res, 200, { entries: rows, total: rows.length });
    return;
  }

  if (method === "GET" && pathname === "/api/v1/security/critical-ops") {
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? "50"), 1), 500);
    const rows = db.prepare(
      "SELECT id, ts, kind, tool, summary FROM audit WHERE kind IN ('supervised_evolution','supervised_correction','mission_executed','publication','cycle_transitioned','model_chat') ORDER BY id DESC LIMIT ?"
    ).all(limit) as Array<Record<string, string | number>>;
    sendJson(res, 200, { entries: rows, total: rows.length });
    return;
  }

  if (method === "GET" && pathname === "/api/v1/security/integrity") {
    const report = verifyReleaseIntegrity(RELEASE_ROOT);
    sendJson(res, 200, {
      ok: report.ok, checked: report.checked, issues: report.issues,
      report: formatIntegrityReport(report), timestamp: new Date().toISOString(),
    });
    return;
  }

  sendError(res, 404, "not_found", "Endpoint não encontrado.");
}
