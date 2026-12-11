/** Webhooks para notificações RSI (P6.3).
 * Suporta Slack, Discord, Email, Generic HTTP. */

import { createHash } from "node:crypto";
import type {
  EvolutionExperience,
  ImprovementProposal,
  EvaluationResult,
  HumanDecision,
  RSIState,
  RSIEvent,
} from "./types.ts";

/** Tipos de webhook suportados. */
export type WebhookType = "slack" | "discord" | "email" | "generic";

/** Configuração de um webhook. */
export interface WebhookConfig {
  /** ID único do webhook. */
  id: string;
  /** Tipo de webhook. */
  type: WebhookType;
  /** URL do endpoint. */
  url: string;
  /** Segredo para assinatura HMAC (opcional). */
  secret?: string;
  /** Eventos que disparam este webhook. */
  events: WebhookEvent[];
  /** Headers customizados. */
  headers?: Record<string, string>;
  /** Timeout da requisição (ms). */
  timeoutMs?: number;
  /** Tentativas de retry. */
  maxRetries?: number;
  /** Ativo/inativo. */
  enabled?: boolean;
}

/** Eventos que podem disparar webhooks. */
export type WebhookEvent =
  | "cycle_started"
  | "cycle_completed"
  | "cycle_failed"
  | "introspection_complete"
  | "diagnosis_complete"
  | "proposal_created"
  | "implementation_complete"
  | "evaluation_complete"
  | "quality_gate_passed"
  | "quality_gate_failed"
  | "human_review_requested"
  | "human_review_approved"
  | "human_review_rejected"
  | "execution_authorized"
  | "execution_rejected"
  | "publication_authorized"
  | "publication_rejected"
  | "publication_complete"
  | "rollback_initiated"
  | "rollback_complete";

/** Payload padrão do webhook. */
export interface WebhookPayload {
  /** Tipo do evento. */
  event: WebhookEvent;
  /** Timestamp ISO. */
  timestamp: string;
  /** ID do ciclo. */
  cycleId: string;
  /** Fase atual. */
  phase: string;
  /** Dados específicos do evento. */
  data: Record<string, unknown>;
  /** Metadados. */
  meta: {
    version: string;
    source: "lucky-rsi";
    signature?: string;
  };
}

/** Gerenciador de webhooks. */
export class WebhookManager {
  private webhooks: Map<string, WebhookConfig> = new Map();
  private pendingDeliveries: Map<string, WebhookDelivery> = new Map();
  private defaultTimeout = 10_000;
  private defaultMaxRetries = 3;

  /** Registra um webhook. */
  register(config: WebhookConfig): void {
    const webhook: WebhookConfig = {
      ...config,
      enabled: config.enabled ?? true,
      timeoutMs: config.timeoutMs ?? this.defaultTimeout,
      maxRetries: config.maxRetries ?? this.defaultMaxRetries,
      headers: config.headers || {},
    };
    this.webhooks.set(config.id, webhook);
    console.log(`[Webhooks] Registrado: ${config.id} (${config.type}) -> ${config.url}`);
  }

  /** Remove um webhook. */
  unregister(id: string): boolean {
    return this.webhooks.delete(id);
  }

  /** Lista webhooks registrados. */
  list(): WebhookConfig[] {
    return [...this.webhooks.values()];
  }

  /** Dispara webhooks para um evento. */
  async trigger(event: WebhookEvent, payload: Omit<WebhookPayload, "event" | "timestamp" | "meta">): Promise<void> {
    const timestamp = new Date().toISOString();
    const fullPayload: WebhookPayload = {
      event,
      timestamp,
      cycleId: payload.cycleId,
      phase: payload.phase,
      data: payload.data,
      meta: {
        version: "1.0.0",
        source: "lucky-rsi",
      },
    };

    // Assina payload se houver secret
    for (const webhook of this.webhooks.values()) {
      if (!webhook.enabled) continue;
      if (!webhook.events.includes(event)) continue;

      const signedPayload = { ...fullPayload };
      if (webhook.secret) {
        signedPayload.meta.signature = this.signPayload(fullPayload, webhook.secret);
      }

      this.queueDelivery(webhook, signedPayload);
    }

    // Processa fila assincronamente
    this.processQueue();
  }

  private queueDelivery(webhook: WebhookConfig, payload: WebhookPayload): void {
    const deliveryId = `${webhook.id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const delivery: WebhookDelivery = {
      id: deliveryId,
      webhookId: webhook.id,
      payload,
      attempts: 0,
      maxRetries: webhook.maxRetries || this.defaultMaxRetries,
      createdAt: new Date().toISOString(),
      status: "pending",
    };
    this.pendingDeliveries.set(deliveryId, delivery);
  }

  private async processQueue(): Promise<void> {
    const pending = [...this.pendingDeliveries.values()].filter(d => d.status === "pending");
    
    for (const delivery of pending) {
      const webhook = this.webhooks.get(delivery.webhookId);
      if (!webhook) {
        delivery.status = "failed";
        delivery.error = "Webhook não encontrado";
        continue;
      }

      await this.deliver(webhook, delivery);
    }
  }

  private async deliver(webhook: WebhookConfig, delivery: WebhookDelivery): Promise<void> {
    delivery.attempts++;
    delivery.lastAttempt = new Date().toISOString();
    delivery.status = "delivering";

    try {
      const formattedPayload = this.formatPayload(webhook.type, delivery.payload);
      
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), webhook.timeoutMs || this.defaultTimeout);

      const response = await fetch(webhook.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "Lucky-RSI-Webhooks/1.0",
          ...webhook.headers,
        },
        body: JSON.stringify(formattedPayload),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (response.ok) {
        delivery.status = "delivered";
        delivery.responseStatus = response.status;
        console.log(`[Webhooks] Entregue: ${delivery.id} -> ${webhook.url} (${response.status})`);
      } else {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }
    } catch (error) {
      delivery.error = error instanceof Error ? error.message : String(error);
      console.error(`[Webhooks] Falha na entrega ${delivery.id}: ${delivery.error}`);

      if (delivery.attempts >= delivery.maxRetries) {
        delivery.status = "failed";
        console.error(`[Webhooks] Entrega falhou definitivamente após ${delivery.attempts} tentativas: ${delivery.id}`);
      } else {
        delivery.status = "pending";
        // Retry com backoff exponencial
        const delay = Math.min(1000 * Math.pow(2, delivery.attempts - 1), 30_000);
        setTimeout(() => this.processQueue(), delay);
      }
    }
  }

  private formatPayload(type: WebhookType, payload: WebhookPayload): any {
    switch (type) {
      case "slack":
        return this.formatSlack(payload);
      case "discord":
        return this.formatDiscord(payload);
      case "email":
        return this.formatEmail(payload);
      default:
        return payload; // generic
    }
  }

  private formatSlack(payload: WebhookPayload): any {
    const eventIcons: Record<string, string> = {
      cycle_started: "🚀",
      cycle_completed: "✅",
      cycle_failed: "❌",
      human_review_requested: "👀",
      human_review_approved: "✅",
      human_review_rejected: "❌",
      execution_authorized: "🔐",
      execution_rejected: "🚫",
      publication_authorized: "🚀",
      publication_rejected: "🚫",
      publication_complete: "📦",
      rollback_initiated: "↩️",
      rollback_complete: "✅",
    };

    const icon = eventIcons[payload.event] || "📋";
    const color = payload.event.includes("failed") || payload.event.includes("rejected") 
      ? "danger" 
      : payload.event.includes("completed") || payload.event.includes("approved") || payload.event.includes("authorized")
        ? "good"
        : "warning";

    return {
      attachments: [{
        color,
        title: `${icon} RSI: ${payload.event.replace(/_/g, " ").toUpperCase()}`,
        fields: [
          { title: "Ciclo", value: payload.cycleId, short: true },
          { title: "Fase", value: payload.phase, short: true },
          { title: "Timestamp", value: payload.timestamp, short: true },
        ],
        footer: "Lucky RSI",
        ts: Math.floor(Date.now() / 1000),
      }],
    };
  }

  private formatDiscord(payload: WebhookPayload): any {
    const colors: Record<string, number> = {
      cycle_completed: 0x00ff00,
      cycle_failed: 0xff0000,
      human_review_approved: 0x00ff00,
      human_review_rejected: 0xff0000,
      execution_authorized: 0x0099ff,
      execution_rejected: 0xff0000,
      publication_authorized: 0x9900ff,
      publication_rejected: 0xff0000,
      publication_complete: 0x00ffff,
    };

    return {
      embeds: [{
        title: `RSI: ${payload.event.replace(/_/g, " ").toUpperCase()}`,
        color: colors[payload.event] || 0xffff00,
        fields: [
          { name: "Ciclo", value: payload.cycleId, inline: true },
          { name: "Fase", value: payload.phase, inline: true },
          { name: "Timestamp", value: payload.timestamp, inline: true },
        ],
        footer: { text: "Lucky RSI" },
        timestamp: payload.timestamp,
      }],
    };
  }

  private formatEmail(payload: WebhookPayload): any {
    return {
      subject: `[Lucky RSI] ${payload.event.replace(/_/g, " ").toUpperCase()} - Ciclo ${payload.cycleId.slice(0, 8)}`,
      html: `
        <h2>RSI Event: ${payload.event}</h2>
        <p><strong>Ciclo:</strong> ${payload.cycleId}</p>
        <p><strong>Fase:</strong> ${payload.phase}</p>
        <p><strong>Timestamp:</strong> ${payload.timestamp}</p>
        <pre>${JSON.stringify(payload.data, null, 2)}</pre>
      `,
      text: `RSI Event: ${payload.event}\nCiclo: ${payload.cycleId}\nFase: ${payload.phase}\nTimestamp: ${payload.timestamp}\n\n${JSON.stringify(payload.data, null, 2)}`,
    };
  }

  private signPayload(payload: WebhookPayload, secret: string): string {
    const canonical = JSON.stringify(payload);
    return createHash("sha256").update(secret + canonical).digest("hex");
  }

  /** Verifica assinatura de payload recebido. */
  static verifySignature(payload: WebhookPayload, secret: string, signature: string): boolean {
    const expected = createHash("sha256").update(secret + JSON.stringify(payload)).digest("hex");
    return expected === signature;
  }

  /** Obtém status das entregas. */
  getDeliveryStatus(deliveryId?: string): WebhookDelivery[] {
    if (deliveryId) {
      const d = this.pendingDeliveries.get(deliveryId);
      return d ? [d] : [];
    }
    return [...this.pendingDeliveries.values()];
  }

  /** Limpa entregas antigas. */
  cleanup(maxAgeMs = 24 * 60 * 60 * 1000): number {
    const cutoff = Date.now() - maxAgeMs;
    let cleaned = 0;
    for (const [id, delivery] of this.pendingDeliveries) {
      const created = new Date(delivery.createdAt).getTime();
      if (created < cutoff && delivery.status !== "pending") {
        this.pendingDeliveries.delete(id);
        cleaned++;
      }
    }
    return cleaned;
  }
}

/** Entrega de webhook. */
export interface WebhookDelivery {
  id: string;
  webhookId: string;
  payload: WebhookPayload;
  attempts: number;
  maxRetries: number;
  createdAt: string;
  lastAttempt?: string;
  status: "pending" | "delivering" | "delivered" | "failed";
  error?: string;
  responseStatus?: number;
}

/** Configurações padrão para ambientes comuns. */
export const WEBHOOK_PRESETS = {
  slack: (webhookUrl: string, secret?: string): WebhookConfig => ({
    id: `slack-${createHash("sha256").update(webhookUrl).digest("hex").slice(0, 8)}`,
    type: "slack",
    url: webhookUrl,
    secret,
    events: [
      "cycle_completed",
      "cycle_failed",
      "human_review_requested",
      "human_review_approved",
      "human_review_rejected",
      "execution_authorized",
      "execution_rejected",
      "publication_authorized",
      "publication_rejected",
      "publication_complete",
    ],
  }),

  discord: (webhookUrl: string, secret?: string): WebhookConfig => ({
    id: `discord-${createHash("sha256").update(webhookUrl).digest("hex").slice(0, 8)}`,
    type: "discord",
    url: webhookUrl,
    secret,
    events: [
      "cycle_completed",
      "cycle_failed",
      "human_review_requested",
      "publication_complete",
    ],
  }),

  generic: (url: string, events: WebhookEvent[], secret?: string): WebhookConfig => ({
    id: `generic-${createHash("sha256").update(url).digest("hex").slice(0, 8)}`,
    type: "generic",
    url,
    secret,
    events,
  }),
};

/** Instância singleton global. */
let globalWebhookManager: WebhookManager | null = null;

export function getWebhookManager(): WebhookManager {
  if (!globalWebhookManager) {
    globalWebhookManager = new WebhookManager();
  }
  return globalWebhookManager;
}

export function setWebhookManager(manager: WebhookManager): void {
  globalWebhookManager = manager;
}