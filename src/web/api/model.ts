/**
 * Lucky Command Center — API de Inteligência (Intelligence Center)
 */

import { db, audit, provider } from "../server.ts";
import { NullProvider } from "../../model/providers.ts";
import type { Tool } from "../../types.ts";
import http from "node:http";
import { parseJsonBody, sendJson, sendError } from "./_util.ts";
type ApiRequest = http.IncomingMessage & { session?: { token: string } };
type ApiResponse = http.ServerResponse;

export async function handleModel(
  req: ApiRequest,
  res: ApiResponse,
  method: string
): Promise<void> {
  const url = new URL(req.url ?? "", "http://localhost");
  const pathname = url.pathname;
  const isNull = provider?.constructor?.name === "NullProvider";

  if (method === "GET" && pathname === "/api/v1/model/provider") {
    sendJson(res, 200, {
      name: provider?.name ?? "desconhecido",
      type: isNull ? "none" : provider?.name?.startsWith("ollama") ? "ollama" : "openai-compat",
      configured: !isNull,
      model: process.env.LUCKY_MODEL,
      baseUrl: isNull ? undefined : process.env.LUCKY_BASE_URL,
      timestamp: new Date().toISOString(),
    });
    return;
  }

  if (method === "GET" && pathname === "/api/v1/model/status") {
    sendJson(res, 200, {
      configured: !isNull,
      provider: provider?.name ?? "nenhum",
      available: !isNull,
      message: isNull
        ? "Nenhum modelo configurado. Defina LUCKY_PROVIDER=ollama ou openai."
        : "Provedor configurado e disponível.",
      timestamp: new Date().toISOString(),
    });
    return;
  }

  if (method === "POST" && pathname === "/api/v1/model/chat") {
    if (isNull) {
      sendError(res, 400, "no_provider", "Nenhum modelo de IA configurado."); return;
    }
    const body = await parseJsonBody(req) as { messages?: Array<{ role: string; content: string }>; tools?: Array<unknown> };
    if (!body.messages || !Array.isArray(body.messages)) {
      sendError(res, 400, "invalid_body", "Campo 'messages' é obrigatório."); return;
    }
    const start = Date.now();
    try {
      const reply = await provider.chat(
        body.messages.map((m) => ({ role: m.role as any, content: m.content })),
        (body.tools ?? []) as Tool[]
      );
      const latency = Date.now() - start;
      audit.log("model_chat", "intelligence", `latency=${latency}ms toolCalls=${reply.toolCalls.length}`);
      sendJson(res, 200, { content: reply.content, toolCalls: reply.toolCalls, latencyMs: latency, timestamp: new Date().toISOString() });
    } catch (error) {
      const latency = Date.now() - start;
      audit.log("model_chat_error", "intelligence", `latency=${latency}ms error=${(error as Error).message}`);
      sendError(res, 502, "model_error", (error as Error).message);
    }
    return;
  }

  if (method === "GET" && pathname === "/api/v1/model/interactions") {
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? "50"), 1), 500);
    const rows = db.prepare(
      "SELECT id, ts, kind, tool, summary FROM audit WHERE kind LIKE '%model%' OR tool='intelligence' ORDER BY id DESC LIMIT ?"
    ).all(limit) as Array<Record<string, string | number>>;
    sendJson(res, 200, { interactions: rows, total: rows.length });
    return;
  }

  sendError(res, 404, "not_found", "Endpoint não encontrado.");
}
