// SPDX-FileCopyrightText: 2026 Lucky Project
// SPDX-License-Identifier: MIT
// Lucky — comandos de notificação para o CLI.
// Comandos: notificar <canal> <titulo> <mensagem> · notificacoes [limite] · notificar-config

import { NotificationManager } from "./manager.ts";
import type { NotificacaoConfig, NotificationChannel, NotificationPriority, EmailConfig, WebhookConfig } from "./types.ts";

export interface NotificacaoComandoContext {
  audit: { log: (kind: string, tool: string, summary: string) => void };
  output: (line: string) => void;
  config?: NotificacaoConfig;
}

function canalValido(c: string): c is NotificationChannel {
  return c === "local" || c === "email" || c === "webhook";
}

function prioridadeValida(p: string): p is NotificationPriority {
  return p === "baixa" || p === "normal" || p === "alta" || p === "critica";
}

function configDoAmbiente(): NotificacaoConfig {
  const local = (process.env.LUCKY_NOTIFICACAO_LOCAL ?? "true") === "true";
  const prioridadeMinima = (process.env.LUCKY_NOTIFICACAO_PRIORIDADE ?? "baixa") as NotificationPriority;

  let email: EmailConfig | null = null;
  if ((process.env.LUCKY_EMAIL_PROVEDOR ?? "") !== "") {
    email = {
      provedor: (process.env.LUCKY_EMAIL_PROVEDOR as "sendgrid" | "aws-ses" | "log"),
      remetente: process.env.LUCKY_EMAIL_REMETENTE ?? "noreply@localhost",
      region: process.env.LUCKY_EMAIL_REGIAO ?? undefined,
      // apiKey NÃO vem daqui: vem de LUCKY_EMAIL_API_KEY no ambiente (gerenciador lê diretamente)
    };
  }

  let webhook: WebhookConfig | null = null;
  if (process.env.LUCKY_WEBHOOK_URL) {
    webhook = {
      url: process.env.LUCKY_WEBHOOK_URL,
      token: process.env.LUCKY_WEBHOOK_TOKEN ?? undefined,
      secreto: process.env.LUCKY_WEBHOOK_SECRETO ?? undefined,
    };
  }

  return { local, email, webhook, prioridadeMinima };
}

export async function runNotificacaoCommand(
  args: string[],
  ctx: NotificacaoComandoContext,
): Promise<void> {
  const { output, audit } = ctx;
  const [subcmd, ...rest] = args;

  if (!subcmd) {
    output("Uso: notificar <local|email|webhook> <titulo> <mensagem> [destinatario]");
    output("     notificacoes [limite]");
    output("     notificar-config");
    return;
  }

  if (subcmd === "notificar-config") {
    const cfg = configDoAmbiente();
    output("Configuração de notificações (variáveis de ambiente):");
    output(`  local: ${cfg.local}`);
    output(`  prioridade mínima: ${cfg.prioridadeMinima}`);
    output(`  e-mail: ${cfg.email ? cfg.email.provedor + " (remetente: " + cfg.email.remetente + ")" : "desativado"}`);
    output(`  webhook: ${cfg.webhook ? mascararUrl(cfg.webhook.url) : "desativado"}`);
    output(`  LUCKY_EMAIL_API_KEY: ${process.env.LUCKY_EMAIL_API_KEY ? "definida (oculta)" : "não definida"}`);
    output(`  LUCKY_WEBHOOK_TOKEN: ${process.env.LUCKY_WEBHOOK_TOKEN ? "definido (oculto)" : "não definido"}`);
    return;
  }

  if (subcmd === "notificacoes") {
    const limite = Number(rest[0]) ?? 50;
    // Recria o manager para listar (usa o mesmo diretório de log)
    const { NotificationManager } = await import("./manager.ts");
    const auditAdapter = { log: (kind: string, tool: string, summary: string) => audit.log(kind, tool, summary) };
    const mgr = new NotificationManager(auditAdapter, configDoAmbiente());
    const recentes = mgr.listarRecentes(limite);
    if (!recentes.length) {
      output("Nenhuma notificação registrada.");
      return;
    }
    for (const n of recentes) {
      const statusIcon = n.status === "enviado" ? "✅" : n.status === "falhou" ? "❌" : "⏳";
      output(`${statusIcon} [${n.canal}] [${n.prioridade}] ${n.titulo} — ${n.mensagem.slice(0, 80)}${n.mensagem.length > 80 ? "…" : ""}`);
    }
    return;
  }

  if (subcmd === "notificar") {
    const [canal, ...msgParts] = rest;
    if (!canalValido(canal)) {
      output(`Canal inválido: ${canal}. Use: local, email ou webhook.`);
      return;
    }

    // Formato: notificar <canal> <titulo> <mensagem> [destinatario]
    // O título é a próxima palavra, a mensagem é o restante
    const tituloIndex = 1;
    if (msgParts.length < 2) {
      output("Uso: notificar <local|email|webhook> <titulo> <mensagem> [destinatario]");
      return;
    }

    const titulo = msgParts[0];
    // A mensagem é tudo depois do título, exceto o último argumento se parecer com e-mail/destinatário
    let mensagem = msgParts.slice(1).join(" ");
    let destinatario: string | undefined;

    // Se o último argumento contém @ ou é um ID de chat conhecido, trata como destinatário
    const ultimo = msgParts[msgParts.length - 1];
    if (canal === "email" && ultimo.includes("@")) {
      destinatario = ultimo;
      mensagem = msgParts.slice(1, -1).join(" ");
    }

    const prioridade: NotificationPriority = "normal";

    const auditAdapter = { log: (kind: string, tool: string, summary: string) => audit.log(kind, tool, summary) };
    const mgr = new NotificationManager(auditAdapter, configDoAmbiente());

    const resultados = await mgr.enviar({
      canal,
      prioridade,
      titulo,
      mensagem,
      destinatario,
    });

    for (const r of resultados) {
      const icon = r.ok ? "✅" : "❌";
      output(`${icon} ${r.mensagem}${r.detalhe ? ` (${r.detalhe})` : ""} [id=${r.notificationId}]`);
    }
    return;
  }

  output(`Comando desconhecido: ${subcmd}`);
}

function mascararUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.hostname}***`;
  } catch {
    return url;
  }
}
