// SPDX-FileCopyrightText: 2026 Lucky Project
// SPDX-License-Identifier: MIT
// Lucky — módulo de notificações (local, e-mail, webhook).

export { NotificationManager } from "./manager.ts";
export { runNotificacaoCommand, type NotificacaoComandoContext } from "./cli.ts";
export type {
  Notification,
  NotificationChannel,
  NotificationPriority,
  NotificationResult,
  NotificacaoConfig,
  EmailConfig,
  WebhookConfig,
  TelegramConfig,
  NotificacaoEnvio,
} from "./types.ts";
