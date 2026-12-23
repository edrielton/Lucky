// SPDX-FileCopyrightText: 2026 Lucky Project
// SPDX-License-Identifier: MIT
// Lucky — tipos compartilhados do sistema de notificações.

export type NotificationChannel = "local" | "email" | "webhook" | "telegram";
export type NotificationPriority = "baixa" | "normal" | "alta" | "critica";

export interface Notification {
  id: string;
  canal: NotificationChannel;
  prioridade: NotificationPriority;
  titulo: string;
  mensagem: string;
  destinatario?: string;
  dados?: Record<string, unknown>;
  criadoEm: number;
  enviadoEm?: number;
  status: "pendente" | "enviado" | "falhou" | "cancelado";
  erro?: string;
}

export interface NotificationResult {
  ok: boolean;
  notificationId: string;
  mensagem: string;
  detalhe?: string;
}

export interface EmailConfig {
  provedor: "sendgrid" | "aws-ses" | "log";
  apiKey?: string;        // vem de variável de ambiente, nunca hardcode
  remetente: string;      // e-mail do remetente
  region?: string;        // para AWS SES
}

export interface WebhookConfig {
  url: string;            // URL do webhook (Slack, Discord, Telegram)
  token?: string;         // token de autenticação (Bearer)
  secreto?: string;       // secreto para assinatura HMAC (opcional)
}

export interface NotificacaoConfig {
  local: boolean;
  email: EmailConfig | null;
  webhook: WebhookConfig | null;
  telegram: TelegramConfig | null;
  prioridadeMinima: NotificationPriority;
  rateLimit?: {
    maxPorMinuto: number;
    janelaMs: number;
  };
}

export interface TelegramConfig {
  botToken: string;        // vem de variável de ambiente LUCKY_TELEGRAM_BOT_TOKEN, nunca hardcode
  chatId: string;          // ID do chat/grupo de destino
}

export const PRIORIDADE_ORDEM: Record<NotificationPriority, number> = {
  baixa: 0,
  normal: 1,
  alta: 2,
  critica: 3,
};

export function prioridadeAtende(minima: NotificationPriority, atual: NotificationPriority): boolean {
  return PRIORIDADE_ORDEM[atual] >= PRIORIDADE_ORDEM[minima];
}

export interface NotificacaoEnvio {
  canal: NotificationChannel;
  prioridade: NotificationPriority;
  titulo: string;
  mensagem: string;
  destinatario?: string;
  dados?: Record<string, unknown>;
}
