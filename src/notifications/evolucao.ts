// SPDX-FileCopyrightText: 2026 Lucky Project
// SPDX-License-Identifier: MIT
// Lucky — notificações disparadas pelo ciclo de evolução supervisionada.
// Falhas de notificação NUNCA bloqueiam a evolução (disparo assíncrono e best-effort).

import { NotificationManager } from "./manager.ts";
import type { NotificacaoEnvio, NotificationPriority } from "./types.ts";

export interface NotificacaoEvolucaoDados {
  objetivo: string;
  summary: string;
  attempts: number;
  finalHash: string;
  changesCount: number;
  prioridade?: NotificationPriority;
}

/**
 * Dispara notificação quando uma evolução supervisionada é aprovada na revisão humana.
 * Prioridade alta: o candidato passou nos testes e no quality gate e aguarda publicação.
 */
export async function notificarRevisaoAprovada(
  manager: NotificationManager,
  dados: { objetivo: string; summary: string; attempts: number; proposalHash: string; finalHash: string }
): Promise<void> {
  const envio: NotificacaoEnvio = {
    canal: "local",
    prioridade: "alta",
    titulo: "Evolução aprovada na revisão",
    mensagem: [
      `Objetivo: ${dados.objetivo}`,
      `Resumo: ${dados.summary}`,
      `Tentativas: ${dados.attempts}`,
      `Hash final: ${dados.finalHash.slice(0, 12)}`,
      `Proposta: ${dados.proposalHash.slice(0, 12)}`,
    ].join("\n"),
    dados: {
      tipo: "revisao_aprovada",
      objetivo: dados.objetivo,
      proposalHash: dados.proposalHash,
      finalHash: dados.finalHash,
      attempts: dados.attempts,
    },
  };
  try {
    await manager.enviar(envio);
  } catch {
    // best-effort: não deixa a notificação bloquear a evolução
  }
}

/**
 * Dispara notificação quando uma evolução supervisionada é publicada no projeto original.
 * Prioridade critica: o projeto original foi alterado com backup e rollback.
 */
export async function notificarPublicacao(
  manager: NotificationManager,
  dados: { objetivo: string; attempts: number; finalHash: string; changesCount: number; summary?: string }
): Promise<void> {
  const envio: NotificacaoEnvio = {
    canal: "local",
    prioridade: "critica",
    titulo: "Evolução publicada no projeto original",
    mensagem: [
      `Objetivo: ${dados.objetivo}`,
      dados.summary ? `Resumo: ${dados.summary}` : null,
      `Tentativas: ${dados.attempts}`,
      `Arquivos alterados: ${dados.changesCount}`,
      `Hash SHA-256: ${dados.finalHash}`,
      "Backup e rollback disponíveis em ~/.lucky.",
    ].filter(Boolean).join("\n"),
    dados: {
      tipo: "evolucao_publicada",
      objetivo: dados.objetivo,
      summary: dados.summary ?? null,
      attempts: dados.attempts,
      changesCount: dados.changesCount,
      finalHash: dados.finalHash,
    },
  };
  try {
    await manager.enviar(envio);
  } catch {
    // best-effort: não deixa a notificação bloquear a evolução
  }
}

/** Constrói o payload de envio de notificação de evolução (útil para testes e CLI). */
export function montarNotificacaoEvolucao(
  tipo: "revisao_aprovada" | "evolucao_publicada",
  dados: NotificacaoEvolucaoDados & { proposalHash?: string }
): NotificacaoEnvio {
  const base: NotificacaoEnvio = {
    canal: "local",
    prioridade: tipo === "evolucao_publicada" ? "critica" : "alta",
    titulo: tipo === "evolucao_publicada" ? "Evolução publicada no projeto original" : "Evolução aprovada na revisão",
    mensagem: [
      `Objetivo: ${dados.objetivo}`,
      `Resumo: ${dados.summary}`,
      `Tentativas: ${dados.attempts}`,
      `Hash final: ${dados.finalHash.slice(0, 12)}`,
    ].join("\n"),
    dados: { tipo, ...dados },
  };
  return base;
}
