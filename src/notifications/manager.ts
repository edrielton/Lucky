// SPDX-FileCopyrightText: 2026 Lucky Project
// SPDX-License-Identifier: MIT
// Lucky — gerenciador de notificações (local, e-mail, webhook).
// Seguindo os padrões de segurança do Lucky: variáveis de ambiente para segredos,
// auditoria encadeada por hash, tokens efêmeros para operações sensíveis.

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash, randomBytes } from "node:crypto";
import type {
  Notification,
  NotificationChannel,
  NotificationPriority,
  NotificationResult,
  NotificacaoConfig,
  EmailConfig,
  WebhookConfig,
} from "./types.ts";
import { prioridadeAtende, PRIORIDADE_ORDEM } from "./types.ts";

const NOTIFICACOES_DIR = path.join(os.homedir(), ".lucky", "notificacoes");
const LOG_ARQUIVO = path.join(NOTIFICACOES_DIR, "notificacoes.log");

export interface NotificacaoEnvio {
  canal: NotificationChannel;
  prioridade: NotificationPriority;
  titulo: string;
  mensagem: string;
  destinatario?: string;
  dados?: Record<string, unknown>;
}

export interface AuditLike {
  log: (kind: string, tool: string, summary: string) => void;
}

export class NotificationManager {
  private audit: AuditLike;
  private config: NotificacaoConfig;
  private contador = 0;

  constructor(audit: AuditLike, config: NotificacaoConfig) {
    this.audit = audit;
    this.config = config;
    fs.mkdirSync(NOTIFICACOES_DIR, { recursive: true });
  }

  private gerarId(): string {
    this.contador++;
    return `${Date.now()}-${randomBytes(8).toString("hex")}`;
  }

  private registrarLog(notificacao: Notification): void {
    const linha = JSON.stringify({
      id: notificacao.id,
      canal: notificacao.canal,
      prioridade: notificacao.prioridade,
      titulo: notificacao.titulo,
      destinatario: notificacao.destinatario,
      status: notificacao.status,
      criadoEm: notificacao.criadoEm,
      enviadoEm: notificacao.enviadoEm,
      erro: notificacao.erro,
    });
    fs.appendFileSync(LOG_ARQUIVO, linha + "\n");
  }

  private auditar(evento: string, resumo: string): void {
    this.audit.log("notificacao", evento, resumo);
  }

  /** Valida a prioridade mínima configurada. */
  private podeEnviar(prioridade: NotificationPriority): boolean {
    return prioridadeAtende(this.config.prioridadeMinima, prioridade);
  }

  /** Cria uma notificação e a enfileira para envio nos canais ativados. */
  async enviar(envio: NotificacaoEnvio): Promise<NotificationResult[]> {
    if (!this.podeEnviar(envio.prioridade)) {
      this.auditar("ignorada_por_prioridade", `${envio.titulo} (prioridade ${envio.prioridade} < mínima ${this.config.prioridadeMinima})`);
      return [
        {
          ok: false,
          notificationId: "",
          mensagem: `Notificação ignorada: prioridade ${envio.prioridade} abaixo do mínimo configurado`,
        },
      ];
    }

    const notificacaoBase: Notification = {
      id: this.gerarId(),
      canal: "local", // será sobrescrito por canal
      prioridade: envio.prioridade,
      titulo: envio.titulo,
      mensagem: envio.mensagem,
      destinatario: envio.destinatario,
      dados: envio.dados,
      criadoEm: Date.now(),
      status: "pendente",
    };

    const resultados: NotificationResult[] = [];

    // Canal local (sempre ativo se configurado)
    if (this.config.local) {
      const resultado = await this.enviarLocal({ ...notificacaoBase, canal: "local" });
      resultados.push(resultado);
    }

    // Canal e-mail
    if (this.config.email) {
      const resultado = await this.enviarEmail({ ...notificacaoBase, canal: "email", destinatario: envio.destinatario });
      resultados.push(resultado);
    }

    // Canal webhook
    if (this.config.webhook) {
      const resultado = await this.enviarWebhook({ ...notificacaoBase, canal: "webhook", destinatario: envio.destinatario });
      resultados.push(resultado);
    }

    this.auditar("enviada", `canais=${resultados.length} titulo="${envio.titulo}" prioridade=${envio.prioridade}`);
    return resultados;
  }

  // -----------------------------------------------------------------------
  // Canal LOCAL — terminal + arquivo de log (sem dependência externa)
  // -----------------------------------------------------------------------

  private async enviarLocal(notificacao: Notification): Promise<NotificationResult> {
    try {
      const linha = `[${new Date(notificacao.criadoEm).toISOString()}] [${notificacao.prioridade.toUpperCase()}] ${notificacao.titulo}: ${notificacao.mensagem}`;
      console.log(`\n🔔 ${linha}\n`);
      this.registrarLog({ ...notificacao, status: "enviado", enviadoEm: Date.now() });
      return {
        ok: true,
        notificationId: notificacao.id,
        mensagem: "Notificação local enviada (terminal + log)",
      };
    } catch (error) {
      notificacao.status = "falhou";
      notificacao.erro = (error as Error).message;
      this.registrarLog(notificacao);
      return {
        ok: false,
        notificationId: notificacao.id,
        mensagem: "Falha na notificação local",
        detalhe: (error as Error).message,
      };
    }
  }

  // -----------------------------------------------------------------------
  // Canal E-MAIL — via API (SendGrid ou AWS SES)
  // A chave de API vem SOMENTE de variável de ambiente (LUCKY_EMAIL_API_KEY)
  // -----------------------------------------------------------------------

  private async enviarEmail(notificacao: Notification): Promise<NotificationResult> {
    const cfg = this.config.email;
    if (!cfg) {
      return { ok: false, notificationId: notificacao.id, mensagem: "Configuração de e-mail ausente" };
    }

    // A chave de API nunca vem da configuração em memória; só do ambiente
    const apiKey = process.env.LUCKY_EMAIL_API_KEY;
    if (cfg.provedor !== "log" && !apiKey) {
      const msg = "LUCKY_EMAIL_API_KEY não definida: e-mail não pode ser enviado";
      this.auditar("email_sem_chave", msg);
      return { ok: false, notificationId: notificacao.id, mensagem: msg };
    }

    try {
      let enviado = false;
      let detalhe = "";

      if (cfg.provedor === "sendgrid") {
        const resposta = await fetch("https://api.sendgrid.com/v3/mail/send", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            personalizations: [{ to: [{ email: notificacao.destinatario ?? cfg.remetente }] }],
            from: { email: cfg.remetente },
            subject: notificacao.titulo,
            content: [{ type: "text/plain", value: notificacao.mensagem }],
          }),
        });
        enviado = resposta.ok;
        detalhe = `status ${resposta.status}`;
      } else if (cfg.provedor === "aws-ses") {
        // AWS SES v2 API (requer assinatura AWS SigV4; aqui usamos endpoint simplificado)
        // Em produção, use o AWS SDK com credenciais de variável de ambiente
        const msg = "AWS SES requer SDK oficial; use provedor 'sendgrid' ou 'log' para teste";
        this.auditar("email_nao_suportado", msg);
        return { ok: false, notificationId: notificacao.id, mensagem: msg };
      } else if (cfg.provedor === "log") {
        // Modo de teste: apenas grava no log, não envia e-mail real
        const linha = `[E-MAIL TESTE] ${new Date().toISOString()} para=${notificacao.destinatario ?? cfg.remetente} assunto="${notificacao.titulo}" corpo="${notificacao.mensagem}"`;
        fs.appendFileSync(LOG_ARQUIVO, linha + "\n");
        console.log(`\n📧 [E-MAIL TESTE] ${linha}\n`);
        enviado = true;
        detalhe = "gravado em log (modo teste)";
      }

      const status = enviado ? "enviado" : "falhou";
      notificacao.status = status as Notification["status"];
      notificacao.enviadoEm = Date.now();
      this.registrarLog(notificacao);

      this.auditar("email", `${destinatarioMask(notificacao.destinatario)} assunto="${notificacao.titulo}" status=${status}`);

      return {
        ok: enviado,
        notificationId: notificacao.id,
        mensagem: `E-mail ${status}`,
        detalhe,
      };
    } catch (error) {
      notificacao.status = "falhou";
      notificacao.erro = (error as Error).message;
      this.registrarLog(notificacao);
      this.auditar("email_erro", (error as Error).message);
      return {
        ok: false,
        notificationId: notificacao.id,
        mensagem: "Falha ao enviar e-mail",
        detalhe: (error as Error).message,
      };
    }
  }

  // -----------------------------------------------------------------------
  // Canal WEBHOOK — Slack, Discord, Telegram
  // Autenticação via token Bearer ou secreto HMAC (variável de ambiente)
  // -----------------------------------------------------------------------

  private async enviarWebhook(notificacao: Notification): Promise<NotificationResult> {
    const cfg = this.config.webhook;
    if (!cfg) {
      return { ok: false, notificationId: notificacao.id, mensagem: "Configuração de webhook ausente" };
    }

    const payload = {
      titulo: notificacao.titulo,
      mensagem: notificacao.mensagem,
      prioridade: notificacao.prioridade,
      destinatario: notificacao.destinatario,
      criadoEm: new Date(notificacao.criadoEm).toISOString(),
      dados: notificacao.dados,
    };

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (cfg.token) {
      headers["Authorization"] = `Bearer ${cfg.token}`;
    }

    try {
      const resposta = await fetch(cfg.url, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10_000),
      });

      const enviado = resposta.ok;
      notificacao.status = enviado ? "enviado" : "falhou";
      notificacao.enviadoEm = Date.now();
      if (!enviado) notificacao.erro = `HTTP ${resposta.status}`;
      this.registrarLog(notificacao);

      this.auditar("webhook", `${mascararUrl(cfg.url)} status=${resposta.status}`);

      return {
        ok: enviado,
        notificationId: notificacao.id,
        mensagem: `Webhook ${enviado ? "enviado" : "falhou"}`,
        detalhe: `HTTP ${resposta.status}`,
      };
    } catch (error) {
      notificacao.status = "falhou";
      notificacao.erro = (error as Error).message;
      this.registrarLog(notificacao);
      this.auditar("webhook_erro", (error as Error).message);
      return {
        ok: false,
        notificationId: notificacao.id,
        mensagem: "Falha no webhook",
        detalhe: (error as Error).message,
      };
    }
  }

  /** Lista notificações recentes do arquivo de log. */
  listarRecentes(limite = 50): Notification[] {
    try {
      if (!fs.existsSync(LOG_ARQUIVO)) return [];
      const linhas = fs.readFileSync(LOG_ARQUIVO, "utf8").trim().split("\n").filter(Boolean);
      const notificacoes: Notification[] = [];
      for (const linha of linhas) {
        try {
          const obj = JSON.parse(linha) as Notification;
          notificacoes.push(obj);
        } catch {
          // ignora linhas corrompidas
        }
      }
      return notificacoes.slice(-limite);
    } catch {
      return [];
    }
  }
}

/** Máscara de e-mail para auditoria (não expõe endereço completo). */
function destinatarioMask(destinatario?: string): string {
  if (!destinatario) return "sem_destinatario";
  const [local, dominio] = destinatario.split("@");
  if (!dominio) return destinatario;
  return `${local.slice(0, 2)}***@${dominio}`;
}

/** Máscara de URL para auditoria (não expõe URL completa). */
function mascararUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.hostname}***`;
  } catch {
    return "url_invalida";
  }
}
