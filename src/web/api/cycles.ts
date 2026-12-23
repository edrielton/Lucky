/**
 * Lucky Command Center — API de Ciclos de Desenvolvimento (Evolution Center)
 */

import { db, audit, broadcastEvent } from "../server.ts";
import { CycleManager } from "../../development/state-machine.ts";
import type { CycleType, CycleState } from "../../development/cycle-types.ts";
import http from "node:http";
import { parseJsonBody, sendJson, sendError } from "./_util.ts";
type ApiRequest = http.IncomingMessage & { session?: { token: string } };
type ApiResponse = http.ServerResponse;

const manager = new CycleManager({ db, lockTimeoutMs: 5 * 60 * 1000 });

function isCycleType(v: unknown): v is CycleType {
  return v === "correction" || v === "evolution" || v === "rsi";
}

function isCycleState(v: unknown): v is CycleState {
  const valid: CycleState[] = [
    "IDLE","ANALYZING","PROPOSING","SANDBOXING","IMPLEMENTING","TESTING","VERIFYING",
    "AWAITING_EXECUTION_APPROVAL","AWAITING_REVIEW_APPROVAL","AWAITING_PUBLICATION_APPROVAL",
    "PUBLICATING","COMPLETED","FAILED","CANCELLED","QUALIDADE_REPROVADA","REVISAO_NEGADA",
    "PUBLICACAO_NAO_AUTORIZADA","INTROSPECTION","DIAGNOSIS","HYPOTHESIS","PLANNING",
    "BASELINE_CAPTURE","SANDBOX_CREATION","IMPLEMENTATION","STATIC_ANALYSIS",
    "INDEPENDENT_EVALUATION","QUALITY_GATE","HUMAN_REVIEW","APPROVAL","STAGING",
    "HUMAN_PUBLICATION_AUTHORIZATION","POST_PUBLICATION_VALIDATION","MEMORY_UPDATE","ROLLED_BACK",
  ];
  return valid.includes(v as CycleState);
}

export async function handleCycles(
  req: ApiRequest,
  res: ApiResponse,
  method: string,
  id?: string
): Promise<void> {
  const url = new URL(req.url ?? "", "http://localhost");

  if (method === "GET" && url.pathname === "/api/v1/cycles" && !id) {
    const stateFilter = url.searchParams.get("state");
    const cycles = stateFilter ? manager.listCycles(stateFilter as CycleState) : manager.listCycles();
    sendJson(res, 200, { cycles, total: cycles.length });
    return;
  }

  if (method === "GET" && url.pathname === "/api/v1/cycles" && id) {
    const cycle = manager.getCycle(id);
    if (!cycle) { sendError(res, 404, "not_found", "Ciclo não encontrado."); return; }
    sendJson(res, 200, cycle);
    return;
  }

  if (method === "POST" && url.pathname === "/api/v1/cycles" && !id) {
    const body = await parseJsonBody(req) as { type?: string; objective?: string; projectRoot?: string; maxAttempts?: number; timeoutMs?: number };
    if (!body.objective || typeof body.objective !== "string") {
      sendError(res, 400, "invalid_body", "Campo 'objective' é obrigatório."); return;
    }
    const config = {
      id: `cycle-${Date.now().toString(36)}`,
      type: isCycleType(body.type) ? body.type : "evolution",
      projectRoot: typeof body.projectRoot === "string" ? body.projectRoot : process.cwd(),
      objective: body.objective,
      maxAttempts: typeof body.maxAttempts === "number" ? body.maxAttempts : 3,
      timeoutMs: typeof body.timeoutMs === "number" ? body.timeoutMs : 300_000,
      autoApproveExecutionAndReview: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const snapshot = manager.createCycle(config);
    audit.log("cycle_created", "development", `id=${snapshot.id} type=${snapshot.type} objective=${snapshot.objective}`);
    broadcastEvent("cycle:created", { cycle: snapshot });
    sendJson(res, 201, snapshot);
    return;
  }

  if (method === "POST" && url.pathname === "/api/v1/cycles" && id && url.pathname.endsWith("/transition")) {
    const cycle = manager.getCycle(id);
    if (!cycle) { sendError(res, 404, "not_found", "Ciclo não encontrado."); return; }
    const body = await parseJsonBody(req) as { newState?: string; metadata?: Record<string, unknown> };
    if (!body.newState || !isCycleState(body.newState)) {
      sendError(res, 400, "invalid_body", "Campo 'newState' é obrigatório e deve ser um estado válido."); return;
    }
    try {
      const updated = manager.transition(id, body.newState, "web-user", body.metadata);
      audit.log("cycle_transitioned", "development", `id=${id} from=${cycle.state} to=${body.newState}`);
      broadcastEvent("cycle:transitioned", { cycleId: id, fromState: cycle.state, toState: body.newState });
      sendJson(res, 200, updated);
    } catch (error) {
      sendError(res, 400, "transition_error", (error as Error).message);
    }
    return;
  }

  if (method === "POST" && url.pathname === "/api/v1/cycles" && id && url.pathname.endsWith("/cancel")) {
    const cycle = manager.getCycle(id);
    if (!cycle) { sendError(res, 404, "not_found", "Ciclo não encontrado."); return; }
    manager.cancelCycle(id, "web-user");
    audit.log("cycle_cancelled", "development", `id=${id}`);
    broadcastEvent("cycle:cancelled", { cycleId: id });
    sendJson(res, 200, { ok: true, status: "CANCELLED" });
    return;
  }

  if (method === "GET" && url.pathname === "/api/v1/cycles" && id && url.pathname.endsWith("/transitions")) {
    const transitions = manager.getTransitions(id);
    sendJson(res, 200, { cycleId: id, transitions, total: transitions.length });
    return;
  }

  // ------------------------------------------------------------------
  // POST /api/v1/cycles/:id/approve-publication
  // Aprova a publicação de um ciclo em AWAITING_PUBLICATION_APPROVAL,
  // transicionando para PUBLICATING. Dispara evento SSE e auditoria.
  // ------------------------------------------------------------------
  if (method === "POST" && url.pathname === `/api/v1/cycles/${id}/approve-publication`) {
    if (!id) { sendError(res, 400, "invalid_id", "ID do ciclo é obrigatório."); return; }
    const cycle = manager.getCycle(id);
    if (!cycle) { sendError(res, 404, "not_found", "Ciclo não encontrado."); return; }
    if (cycle.state !== "AWAITING_PUBLICATION_APPROVAL") {
      sendError(res, 400, "invalid_state", `Ciclo está em ${cycle.state}; somente AWAITING_PUBLICATION_APPROVAL pode ser aprovado para publicação.`);
      return;
    }
    try {
      const updated = manager.transition(id, "PUBLICATING", "web-user");
      audit.log("cycle_approve_publication", "development", `id=${id} from=${cycle.state} to=PUBLICATING`);
      broadcastEvent("cycle:approve_publication", { cycleId: id, fromState: cycle.state, toState: "PUBLICATING" });
      sendJson(res, 200, { ok: true, cycle: updated });
    } catch (error) {
      sendError(res, 400, "transition_error", (error as Error).message);
    }
    return;
  }

  sendError(res, 404, "not_found", "Endpoint não encontrado.");
}
