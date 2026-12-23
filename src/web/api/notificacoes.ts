/**
 * Lucky Command Center — API de Notificações
 *
 * Endpoints (requerem sessão autenticada):
 * - GET  /api/v1/notificacoes?limite=50   lista notificações recentes
 * - POST /api/v1/notificacoes             envia uma notificação (canal local/email/webhook/telegram)
 *
 * Seguindo os padrões de segurança do Lucky: variáveis de ambiente para segredos
 * (LUCKY_EMAIL_API_KEY, LUCKY_TELEGRAM_BOT_TOKEN, etc.), nunca hardcoded.
 */

import { audit, broadcastEvent } from "../server.ts";
import http from "node:http";
import { NotificationManager } from "../../notifications/manager.ts";
import { configDoAmbiente } from "../../notifications/cli.ts";
import type { NotificationChannel, NotificationPriority } from "../../notifications/types.ts";
import { parseJsonBody, sendJson, sendError } from "./_util.ts";

type ApiRequest = http.IncomingMessage & { session?: { token: string } };

function canalValido(c: string): c is NotificationChannel {
  return c === "local" || c === "email" || c === "webhook" || c === "telegram";
}

function prioridadeValida(p: string): p is NotificationPriority {
  return p === "baixa" || p === "normal" || p === "alta" || p === "critica";
}

export async function handleNotificacoes(
  req: ApiRequest,
  res: http.ServerResponse,
  method: string
): Promise<void> {
  const url = new URL(req.url ?? "", "http://localhost");
  const pathname = url.pathname;

  // Criar o manager com a configuração do ambiente e auditoria do servidor
  const auditAdapter = {
    log: (kind: string, tool: string, summary: string) => audit.log(kind, tool, summary),
  };
  const mgr = new NotificationManager(auditAdapter, configDoAmbiente());

  // ------------------------------------------------------------------
  // GET  /api/v1/notificacoes?limite=50
  // ------------------------------------------------------------------
  if (method === "GET" && pathname === "/api/v1/notificacoes") {
    const limite = Math.min(Math.max(Number(url.searchParams.get("limite") ?? "50"), 1), 500);
    const recentes = mgr.listarRecentes(limite);
    sendJson(res, 200, {
      notificacoes: recentes.map((n) => ({
        id: n.id,
        canal: n.canal,
        prioridade: n.prioridade,
        titulo: n.titulo,
        mensagem: n.mensagem,
        destinatario: n.destinatario,
        status: n.status,
        criadoEm: n.criadoEm,
        enviadoEm: n.enviadoEm,
        erro: n.erro,
      })),
      total: recentes.length,
      limite,
    });
    return;
  }

  // ------------------------------------------------------------------
  // POST /api/v1/notificacoes
  // ------------------------------------------------------------------
  if (method === "POST" && pathname === "/api/v1/notificacoes") {
    let body: unknown;
    try {
      body = await parseJsonBody(req);
    } catch {
      sendError(res, 400, "invalid_body", "Corpo da requisição inválido.");
      return;
    }
    const { canal, prioridade, titulo, mensagem, destinatario, dados } = body as {
      canal?: string;
      prioridade?: string;
      titulo?: string;
      mensagem?: string;
      destinatario?: string;
      dados?: Record<string, unknown>;
    };

    const canalStr = typeof canal === "string" ? canal : "";
    if (!canalValido(canalStr)) {
      sendError(res, 400, "invalid_canal", `Canal inválido: ${canalStr || "(ausente)"}. Use: local, email, webhook ou telegram.`);
      return;
    }
    const tituloStr = (typeof titulo === "string" ? titulo : "").trim();
    if (!tituloStr) {
      sendError(res, 400, "invalid_titulo", "Título é obrigatório.");
      return;
    }
    const mensagemStr = (typeof mensagem === "string" ? mensagem : "").trim();
    if (!mensagemStr) {
      sendError(res, 400, "invalid_mensagem", "Mensagem é obrigatória.");
      return;
    }
    const prio: NotificationPriority = prioridadeValida(prioridade ?? "") ? (prioridade as NotificationPriority) : "normal";

    try {
      const resultados = await mgr.enviar({
        canal: canalStr,
        prioridade: prio,
        titulo: tituloStr,
        mensagem: mensagemStr,
        ...(destinatario ? { destinatario: String(destinatario) } : {}),
        ...(dados ? { dados } : {}),
      });

      // Disparar evento SSE para notificar clientes conectados em tempo real
      if (resultados.some((r) => r.ok)) {
        broadcastEvent("notificacao_enviada", {
          canal: canalStr,
          prioridade: prio,
          titulo: tituloStr,
          resultados,
          criadoEm: Date.now(),
        });
      }

      sendJson(res, 200, {
        ok: resultados.some((r) => r.ok),
        resultados,
        total: resultados.length,
      });
      return;
    } catch (error) {
      audit.log("notificacao_api_erro", "web", (error as Error).message);
      sendError(res, 500, "internal_error", (error as Error).message);
      return;
    }
  }

  sendError(res, 404, "not_found", "Endpoint de notificações não encontrado.");
}
