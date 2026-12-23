/**
 * Lucky Command Center — Métricas Prometheus
 *
 * Expõe métricas do estado dos ciclos de desenvolvimento no formato Prometheus
 * para coleta por um servidor Prometheus ou scraper compatível.
 *
 * Endpoint: GET /api/v1/metrics
 */

import { db, audit } from "../server.ts";
import { CycleManager } from "../../development/state-machine.ts";
import type { CycleState } from "../../development/cycle-types.ts";
import http from "node:http";
import { sendJson, sendError } from "./_util.ts";

type ApiRequest = http.IncomingMessage & { session?: { token: string } };
type ApiResponse = http.ServerResponse;

export const manager = new CycleManager({ db, lockTimeoutMs: 5 * 60 * 1000 });

/** Todos os estados de ciclo possíveis. */
const ALL_STATES: CycleState[] = [
  "IDLE","ANALYZING","PROPOSING","SANDBOXING","IMPLEMENTING","TESTING","VERIFYING",
  "AWAITING_EXECUTION_APPROVAL","AWAITING_REVIEW_APPROVAL","AWAITING_PUBLICATION_APPROVAL",
  "PUBLICATING","COMPLETED","FAILED","CANCELLED","QUALIDADE_REPROVADA","REVISAO_NEGADA",
  "PUBLICACAO_NAO_AUTORIZADA","INTROSPECTION","DIAGNOSIS","HYPOTHESIS","PLANNING",
  "BASELINE_CAPTURE","SANDBOX_CREATION","IMPLEMENTATION","STATIC_ANALYSIS",
  "INDEPENDENT_EVALUATION","QUALITY_GATE","HUMAN_REVIEW","APPROVAL","STAGING",
  "HUMAN_PUBLICATION_AUTHORIZATION","POST_PUBLICATION_VALIDATION","MEMORY_UPDATE","ROLLED_BACK",
];

function escapeLabel(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, "\\\"").replace(/\n/g, "\\n");
}

/** Gera métricas no formato Prometheus (text/plain). */
function generateMetrics(): string {
  const lines: string[] = [];

  lines.push("# HELP lucky_cycles_total Número total de ciclos de desenvolvimento.");
  lines.push("# TYPE lucky_cycles_total counter");
  lines.push(`lucky_cycles_total ${manager.listCycles().length}`);

  lines.push("");
  lines.push("# HELP lucky_cycles_by_state Número de ciclos por estado.");
  lines.push("# TYPE lucky_cycles_by_state gauge");

  const byState: Record<string, number> = {};
  for (const state of ALL_STATES) {
    byState[state] = manager.listCycles(state).length;
  }

  for (const [state, count] of Object.entries(byState)) {
    lines.push(`lucky_cycles_by_state{state="${escapeLabel(state)}"} ${count}`);
  }

  lines.push("");
  lines.push("# HELP lucky_cycles_state_transitions_total Número total de transições de estado.");
  lines.push("# TYPE lucky_cycles_state_transitions_total counter");

  let totalTransitions = 0;
  for (const cycle of manager.listCycles()) {
    totalTransitions += manager.getTransitions(cycle.id).length;
  }
  lines.push(`lucky_cycles_state_transitions_total ${totalTransitions}`);

  lines.push("");
  lines.push("# HELP lucky_build_info Informação da build do Lucky.");
  lines.push("# TYPE lucky_build_info gauge");
  lines.push(`lucky_build_info{version="0.4.0"} 1`);

  return lines.join("\n") + "\n";
}

export async function handleMetrics(
  req: ApiRequest,
  res: ApiResponse,
  method: string
): Promise<void> {
  const url = new URL(req.url ?? "", "http://localhost");
  if (method === "GET" && url.pathname === "/api/v1/metrics") {
    try {
      const body = generateMetrics();
      audit.log("metrics_collected", "web", "métricas Prometheus coletadas");
      res.writeHead(200, {
        "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(body);
    } catch (error) {
      audit.log("metrics_error", "web", (error as Error).message);
      sendError(res, 500, "internal_error", (error as Error).message);
    }
    return;
  }

  sendError(res, 404, "not_found", "Endpoint de métricas não encontrado.");
}
