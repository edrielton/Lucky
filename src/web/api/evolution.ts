/**
 * Lucky Command Center — API de Evolução (Evolution Center)
 *
 * Executa o fluxo completo de autodesenvolvimento supervisionado.
 * Nenhuma alteração é publicada sem autorização explícita.
 */

import { db, audit, provider, broadcastEvent, WORKSPACE } from "../server.ts";
import { NullProvider } from "../../model/providers.ts";
import { runSupervisedEvolution } from "../../development/evolution.ts";
import { runSupervisedCorrection } from "../../development/supervised.ts";
import path from "node:path";
import http from "node:http";
import { parseJsonBody, sendJson, sendError } from "./_util.ts";
type ApiRequest = http.IncomingMessage & { session?: { token: string } };
type ApiResponse = http.ServerResponse;

let activeEvolution: { status: string; startedAt: string; objective?: string; result?: unknown } | null = null;

export async function handleEvolution(
  req: ApiRequest,
  res: ApiResponse,
  method: string
): Promise<void> {
  const url = new URL(req.url ?? "", "http://localhost");
  const pathname = url.pathname;
  const isNull = provider?.constructor?.name === "NullProvider";

  if (method === "POST" && pathname === "/api/v1/evolution/run") {
    if (isNull) {
      sendError(res, 400, "no_provider", "Nenhum modelo de IA configurado para propor evoluções."); return;
    }
    if (activeEvolution && activeEvolution.status === "running") {
      sendError(res, 409, "busy", "Uma evolução já está em execução."); return;
    }
    const body = await parseJsonBody(req) as { objective?: string; maxAttempts?: number };
    if (!body.objective || typeof body.objective !== "string") {
      sendError(res, 400, "invalid_body", "Campo 'objective' é obrigatório."); return;
    }

    activeEvolution = { status: "running", startedAt: new Date().toISOString(), objective: body.objective };
    broadcastEvent("evolution:started", { objective: body.objective });
    audit.log("evolution_started", "development", `objective=${body.objective}`);

    try {
      const result = await runSupervisedEvolution({
        projectRoot: path.resolve(WORKSPACE),
        objective: body.objective,
        maxAttempts: body.maxAttempts ?? 3,
        autoApproveExecutionAndReview: false,
        propose: async () => null,
        authorizeExecution: async () => false,
        approveReview: async () => false,
        authorizePublication: async () => false,
        onEvent: (event) => {
          audit.log("evolution_event", "development", JSON.stringify(event));
          broadcastEvent("evolution:event", { event });
        },
      });
      activeEvolution = { status: result.status, startedAt: activeEvolution.startedAt, objective: body.objective, result };
      broadcastEvent("evolution:completed", { status: result.status, result });
      audit.log("evolution_completed", "development", `status=${result.status} objective=${body.objective}`);
      sendJson(res, 200, { ok: true, status: result.status, report: result.report, finalHash: result.finalHash, changes: result.changes });
    } catch (error) {
      activeEvolution = { status: "failed", startedAt: activeEvolution.startedAt, objective: body.objective };
      broadcastEvent("evolution:failed", { error: (error as Error).message });
      audit.log("evolution_error", "development", `error=${(error as Error).message}`);
      sendError(res, 500, "evolution_error", (error as Error).message);
    }
    return;
  }

  if (method === "POST" && pathname === "/api/v1/evolution/correction") {
    if (isNull) {
      sendError(res, 400, "no_provider", "Nenhum modelo de IA configurado para correção."); return;
    }
    try {
      const result = await runSupervisedCorrection({
        projectRoot: path.resolve(WORKSPACE),
        maxAttempts: 3,
        propose: async () => null,
        authorizeExecution: async () => false,
        approveReview: async () => false,
        onEvent: (event) => {
          audit.log("correction_event", "development", JSON.stringify(event));
          broadcastEvent("correction:event", { event });
        },
      });
      sendJson(res, 200, { ok: true, status: result.status, report: result.report, tests: result.tests });
    } catch (error) {
      sendError(res, 500, "correction_error", (error as Error).message);
    }
    return;
  }

  if (method === "GET" && pathname === "/api/v1/evolution/status") {
    sendJson(res, 200, { active: activeEvolution ?? null });
    return;
  }

  if (method === "POST" && pathname === "/api/v1/evolution/stop") {
    if (!activeEvolution || activeEvolution.status !== "running") {
      sendError(res, 400, "not_running", "Nenhuma evolução em execução."); return;
    }
    activeEvolution = { status: "stopped", startedAt: activeEvolution.startedAt, objective: activeEvolution.objective };
    broadcastEvent("evolution:stopped", { objective: activeEvolution.objective });
    audit.log("evolution_stopped", "development", `objective=${activeEvolution.objective}`);
    sendJson(res, 200, { ok: true, status: "stopped" });
    return;
  }

  if (method === "POST" && pathname === "/api/v1/evolution/approve") {
    const body = await parseJsonBody(req) as { hash?: string; type?: "review" | "publication" };
    audit.log("evolution_approve_requested", "development", `type=${body.type} hash=${body.hash}`);
    sendJson(res, 200, { ok: true, message: "Aprovação registrada. Use o CLI para confirmar PUBLICAR <hash>." });
    return;
  }

  if (method === "POST" && pathname === "/api/v1/evolution/reject") {
    const body = await parseJsonBody(req) as { hash?: string; type?: "review" | "publication"; reason?: string };
    audit.log("evolution_rejected", "development", `type=${body.type} hash=${body.hash} reason=${body.reason}`);
    sendJson(res, 200, { ok: true, message: "Evolução rejeitada." });
    return;
  }

  sendError(res, 404, "not_found", "Endpoint não encontrado.");
}
