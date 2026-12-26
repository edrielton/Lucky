/**
 * Lucky Command Center — API de Relatórios (Somente Leitura)
 *
 * Expõe relatórios gerados pelo agente Lucky (que roda no terminal/CLI).
 * Este módulo NÃO executa ações no agente — apenas consulta o banco de dados
 * e retorna relatórios para visualização no painel web.
 *
 * Endpoints (todos GET):
 *   GET /api/v1/reports/evolution   — ciclos de evolução
 *   GET /api/v1/reports/audit       — entradas de auditoria
 *   GET /api/v1/reports/missions    — missões
 *   GET /api/v1/reports/learning    — insights de aprendizado
 *   GET /api/v1/reports/system      — status do sistema
 *   GET /api/v1/reports/security    — integridade e sandbox
 *
 * Qualquer método diferente de GET retorna 405 Method Not Allowed.
 */

import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { Audit } from "../../kernel/audit.ts";
import { db as serverDb, audit as serverAudit } from "../server.ts";
import { verifyReleaseIntegrity } from "../../security/integrity.ts";
import { inspectSandboxCapability } from "../../security/sandbox.ts";
import http from "node:http";
import { sendJson, sendError } from "./reports/_util.ts";

export type ApiRequest = http.IncomingMessage;
export type ApiResponse = {
  writeHead: (status: number, headers?: Record<string, string>) => void;
  end: (body: string) => void;
};

/**
 * Cria um handler de relatórios com dependências injetáveis.
 * Se db/audit não forem fornecidos, usa os do servidor (fallback para produção).
 */
export function createReportsHandler(
  dbParam?: DatabaseSync,
  auditParam?: Audit
) {
  const db = dbParam ?? serverDb;
  const audit = auditParam ?? serverAudit;

  async function handleReports(
    req: ApiRequest,
    res: ApiResponse
  ): Promise<void> {
    const url = new URL(req.url ?? "", "http://localhost");
    const pathname = url.pathname;
    const method = req.method ?? "GET";

    // Somente GET é permitido
    if (method !== "GET") {
      sendError(res, 405, "method_not_allowed", "Somente GET é permitido em relatórios.");
      return;
    }

    // ------------------------------------------------------------------
    // GET /api/v1/reports/evolution
    // ------------------------------------------------------------------
    if (pathname === "/api/v1/reports/evolution") {
      try {
        const cycles = db.prepare(
          "SELECT id, type, state, objective, attempt, proposal_hash, final_hash, created_at, updated_at FROM cycles ORDER BY created_at DESC LIMIT 100"
        ).all() as Array<Record<string, string>>;

        sendJson(res, 200, {
          data: cycles.map((c) => ({
            id: c.id,
            type: c.type,
            state: c.state,
            objective: c.objective,
            attempt: Number(c.attempt),
            proposal_hash: c.proposal_hash,
            final_hash: c.final_hash,
            created_at: c.created_at,
            updated_at: c.updated_at,
          })),
          meta: { total: cycles.length },
        });
      } catch {
        sendJson(res, 200, { data: [], meta: { total: 0 } });
      }
      return;
    }

    // ------------------------------------------------------------------
    // GET /api/v1/reports/audit
    // ------------------------------------------------------------------
    if (pathname === "/api/v1/reports/audit") {
      const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? "50"), 1), 500);
      const offset = Math.max(Number(url.searchParams.get("offset") ?? "0"), 0);
      try {
        const rows = db.prepare(
          "SELECT id, ts, kind, tool, summary FROM audit ORDER BY id DESC LIMIT ? OFFSET ?"
        ).all(limit, offset) as Array<Record<string, string | number>>;
        const count = db.prepare("SELECT COUNT(*) AS cnt FROM audit").get() as { cnt: number };

        sendJson(res, 200, {
          data: rows.map((r) => ({
            id: r.id,
            ts: r.ts,
            kind: r.kind,
            tool: r.tool,
            summary: r.summary,
          })),
          meta: { total: Number(count.cnt), limit, offset },
        });
      } catch {
        sendJson(res, 200, { data: [], meta: { total: 0, limit, offset } });
      }
      return;
    }

    // ------------------------------------------------------------------
    // GET /api/v1/reports/missions
    // ------------------------------------------------------------------
    if (pathname === "/api/v1/reports/missions") {
      try {
        const missions = db.prepare(
          "SELECT id, goal, status, criteria, result, created FROM missions ORDER BY created DESC LIMIT 100"
        ).all() as Array<Record<string, string>>;

        sendJson(res, 200, {
          data: missions.map((m) => ({
            id: m.id,
            goal: m.goal,
            status: m.status,
            criteria: JSON.parse(m.criteria),
            result: m.result,
            created: m.created,
          })),
          meta: { total: missions.length },
        });
      } catch {
        sendJson(res, 200, { data: [], meta: { total: 0 } });
      }
      return;
    }

    // ------------------------------------------------------------------
    // GET /api/v1/reports/learning
    // ------------------------------------------------------------------
    if (pathname === "/api/v1/reports/learning") {
      try {
        const insights = db.prepare(
          "SELECT fingerprint, category, summary, occurrences, confidence, updated FROM learning_insights ORDER BY occurrences DESC, updated DESC LIMIT 100"
        ).all() as Array<Record<string, string | number>>;

        sendJson(res, 200, {
          data: insights.map((i) => ({
            fingerprint: i.fingerprint,
            category: i.category,
            summary: i.summary,
            occurrences: Number(i.occurrences),
            confidence: i.confidence,
            updated: i.updated,
          })),
          meta: { total: insights.length },
        });
      } catch {
        sendJson(res, 200, { data: [], meta: { total: 0 } });
      }
      return;
    }

    // ------------------------------------------------------------------
    // GET /api/v1/reports/system
    // ------------------------------------------------------------------
    if (pathname === "/api/v1/reports/system") {
      const v = audit.verify();
      const packageInfo = JSON.parse(
        fs.readFileSync(path.resolve(process.cwd(), "package.json"), "utf8")
      ) as { version?: string; name?: string };

      sendJson(res, 200, {
        data: {
          version: packageInfo.version ?? "0.0.0",
          name: packageInfo.name ?? "lucky",
          mode: process.env.LUCKY_MODE ?? "ask",
          provider: process.env.LUCKY_PROVIDER ?? "none",
          providerConfigured: process.env.LUCKY_PROVIDER !== undefined && process.env.LUCKY_PROVIDER !== "none",
          home: process.env.LUCKY_HOME ?? "",
          workspace: process.env.LUCKY_WORKSPACE ?? "",
          audit: { ok: v.ok, count: audit.count(), broken_at: v.brokenAt },
          uptime: process.uptime(),
          node_version: process.version,
          platform: process.platform,
          arch: process.arch,
          pid: process.pid,
          timestamp: new Date().toISOString(),
        },
        meta: { total: 1 },
      });
      return;
    }

    // ------------------------------------------------------------------
    // GET /api/v1/reports/security
    // ------------------------------------------------------------------
    if (pathname === "/api/v1/reports/security") {
      const report = verifyReleaseIntegrity(process.cwd());
      const sandbox = inspectSandboxCapability();

      sendJson(res, 200, {
        data: {
          integrity: {
            ok: report.ok,
            checked: report.checked,
            issues: report.issues,
          },
          sandbox: {
            available: sandbox.available,
            backend: sandbox.backend,
            image: sandbox.image,
            reason: sandbox.reason,
          },
        },
        meta: { total: 1 },
      });
      return;
    }

    sendError(res, 404, "not_found", "Relatório não encontrado.");
  }

  return { handleReports };
}

// Handler padrão para uso no server.ts (usa db/audit do servidor)
export const handleReports = createReportsHandler().handleReports;
