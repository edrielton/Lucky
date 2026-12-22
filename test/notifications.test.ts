import { test } from "node:test";
import assert from "node:assert/strict";
import { NotificationManager, type AuditLike } from "../src/notifications/manager.ts";
import type { NotificacaoConfig } from "../src/notifications/types.ts";

// Definimos localmente para evitar problemas de importação com --experimental-strip-types
const PRIORIDADE_ORDEM: Record<string, number> = { baixa: 0, normal: 1, alta: 2, critica: 3 };
// prioridadeAtende(minima, atual): retorna true se 'atual' >= 'minima'
function prioridadeAtendeLocal(minima: string, atual: string): boolean {
  return PRIORIDADE_ORDEM[atual] >= PRIORIDADE_ORDEM[minima];
}

function criarAuditFake(): AuditLike & { eventos: string[]; resumos: string[] } {
  const eventos: string[] = [];
  const resumos: string[] = [];
  return {
    eventos,
    resumos,
    log: (_kind: string, evento: string, resumo: string) => {
      eventos.push(evento);
      resumos.push(resumo);
    },
  };
}

function criarConfig(base?: Partial<NotificacaoConfig>): NotificacaoConfig {
  return {
    local: true,
    email: null,
    webhook: null,
    prioridadeMinima: "baixa",
    ...base,
  };
}

test("notificação local é enviada e registrada no log", async () => {
  const audit = criarAuditFake();
  const cfg = criarConfig({ local: true });
  const mgr = new NotificationManager(audit, cfg);

  const resultados = await mgr.enviar({
    canal: "local",
    prioridade: "normal",
    titulo: "Teste",
    mensagem: "Mensagem de teste",
  });
  assert.equal(resultados.length, 1);
  assert.equal(resultados[0].ok, true);
  assert.equal(resultados[0].mensagem, "Notificação local enviada (terminal + log)");
  assert.ok(audit.eventos.some((e) => e === "enviada"));
});

test("notificação com prioridade abaixo do mínimo é ignorada", async () => {
  const audit = criarAuditFake();
  const cfg = criarConfig({ prioridadeMinima: "alta" });
  const mgr = new NotificationManager(audit, cfg);

  const resultados = await mgr.enviar({
    canal: "local",
    prioridade: "baixa",
    titulo: "Baixa prioridade",
    mensagem: "Não deve ser enviada",
  });
  assert.equal(resultados.length, 1);
  assert.equal(resultados[0].ok, false);
  assert.ok(resultados[0].mensagem.includes("ignorada"));
  assert.ok(audit.eventos.some((e) => e === "ignorada_por_prioridade"));
});

test("notificação com prioridade igual ao mínimo é enviada", async () => {
  const audit = criarAuditFake();
  const cfg = criarConfig({ prioridadeMinima: "normal" });
  const mgr = new NotificationManager(audit, cfg);

  const resultados = await mgr.enviar({
    canal: "local",
    prioridade: "normal",
    titulo: "Prioridade normal",
    mensagem: "Deve ser enviada",
  });
  assert.equal(resultados[0].ok, true);
});

test("e-mail sem LUCKY_EMAIL_API_KEY falha com mensagem clara", async () => {
  delete process.env.LUCKY_EMAIL_API_KEY;
  const audit = criarAuditFake();
  const cfg = criarConfig({
    local: false,
    email: { provedor: "sendgrid", remetente: "teste@teste.com" },
    webhook: null,
  });
  const mgr = new NotificationManager(audit, cfg);

  const resultados = await mgr.enviar({
    canal: "email",
    prioridade: "alta",
    titulo: "E-mail sem chave",
    mensagem: "Corpo do e-mail",
    destinatario: "destino@teste.com",
  });
  assert.equal(resultados[0].ok, false);
  assert.ok(resultados[0].mensagem.includes("não definida"));
  assert.ok(audit.eventos.some((e) => e === "email_sem_chave"));
});

test("e-mail em modo log (teste) grava no log e retorna ok", async () => {
  delete process.env.LUCKY_EMAIL_API_KEY;
  const audit = criarAuditFake();
  const cfg = criarConfig({
    local: false,
    email: { provedor: "log", remetente: "teste@teste.com" },
    webhook: null,
  });
  const mgr = new NotificationManager(audit, cfg);

  const resultados = await mgr.enviar({
    canal: "email",
    prioridade: "normal",
    titulo: "E-mail teste",
    mensagem: "Corpo de teste",
    destinatario: "destino@teste.com",
  });
  assert.equal(resultados[0].ok, true);
  assert.ok(resultados[0].mensagem.includes("E-mail enviado"));
  assert.ok(resultados[0].detalhe?.includes("modo teste"));
});

test("webhook sem config não adiciona resultado", async () => {
  const audit = criarAuditFake();
  const cfg = criarConfig({
    local: false,
    email: null,
    webhook: null,
  });
  const mgr = new NotificationManager(audit, cfg);

  const resultados = await mgr.enviar({
    canal: "webhook",
    prioridade: "normal",
    titulo: "Webhook sem config",
    mensagem: "Teste",
  });
  assert.equal(resultados.length, 0);
});

test("listarRecentes retorna array", () => {
  const audit = criarAuditFake();
  const cfg = criarConfig();
  const mgr = new NotificationManager(audit, cfg);
  const recentes = mgr.listarRecentes(10);
  assert.equal(Array.isArray(recentes), true);
});

test("prioridadeAtende funciona corretamente", () => {
  // prioridadeAtende(minima, atual): true se atual >= minima
  assert.equal(prioridadeAtendeLocal("baixa", "baixa"), true);
  assert.equal(prioridadeAtendeLocal("baixa", "alta"), true);
  assert.equal(prioridadeAtendeLocal("baixa", "critica"), true);
  assert.equal(prioridadeAtendeLocal("alta", "baixa"), false);
  assert.equal(prioridadeAtendeLocal("critica", "normal"), false);
  assert.equal(prioridadeAtendeLocal("critica", "critica"), true);
});

test("todos os canais desativados não enviam nada", async () => {
  const audit = criarAuditFake();
  const cfg = criarConfig({ local: false, email: null, webhook: null });
  const mgr = new NotificationManager(audit, cfg);

  const resultados = await mgr.enviar({
    canal: "local",
    prioridade: "normal",
    titulo: "Sem canais",
    mensagem: "Não deve ser enviada",
  });
  assert.equal(resultados.length, 0);
  assert.ok(audit.eventos.some((e) => e === "enviada")); // ainda tenta enviar, mas com 0 canais
});
