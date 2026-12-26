/**
 * Lucky Agent — Ferramentas de Web e Comunicação
 *
 * Ferramentas que permitem ao agente interagir com o mundo externo:
 * - Busca na web (via provedor configurado)
 * - Requisições HTTP (GET/POST)
 * - Envio de notificações (canais locais, webhook, email, telegram)
 */

import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import type { Tool, ToolResult, ToolContext } from "../types.ts";
import { NotificationManager } from "../notifications/manager.ts";
import { configDoAmbiente } from "../notifications/cli.ts";
import { resolveInside } from "../kernel/policy.ts";

const obj = (properties: Record<string, unknown>, required: string[]) => ({ type: "object", properties, required });

/** URL permitida para requisições HTTP (whitelist configurável via env). */
function loadAllowedHosts(): Set<string> {
  const env = process.env.LUCKY_ALLOWED_HOSTS;
  if (env && env.trim()) {
    return new Set(env.split(",").map(h => h.trim()).filter(Boolean));
  }
  return new Set(["localhost", "127.0.0.1"]);
}

const ALLOWED_HOSTS = loadAllowedHosts();

function isAllowedHost(urlString: string): boolean {
  try {
    const url = new URL(urlString);
    return ALLOWED_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

function httpRequest(method: string, url: string, body?: unknown, timeoutMs = 30_000): Promise<{ status: number; body: string; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(url);
    const opts: http.RequestOptions = {
      method,
      hostname: urlObj.hostname,
      port: urlObj.port || (urlObj.protocol === "https:" ? 443 : 80),
      path: urlObj.pathname + urlObj.search,
      headers: { "User-Agent": "Lucky-Agent/1.0", "Accept": "application/json, text/plain, */*" },
      timeout: timeoutMs,
    };
    if (body) {
      const b = JSON.stringify(body);
      opts.headers = { ...opts.headers, "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(b)) };
    }
    const req = http.request(opts, (res) => {
      let data = "";
      res.on("data", (chunk) => { data += chunk; });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: data, headers: res.headers }));
    });
    req.on("error", reject);
    req.on("timeout", () => { req.destroy(new Error("Timeout na requisição HTTP")); });
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

/** Envolve uma execução assíncrona capturando erros sem try/catch inline. */
async function safeRun(fn: () => Promise<ToolResult>): Promise<ToolResult> {
  return fn().catch((e: unknown) => ({ ok: false, output: String(e) }));
}

/**
 * Busca na web — faz uma requisição GET para uma URL permitida e retorna o conteúdo.
 */
export const web_search: Tool = {
  name: "web_search",
  description: "Busca conteúdo na web acessando uma URL permitida. Retorna o texto da página.",
  parameters: obj(
    { url: { type: "string", description: "URL para buscar (deve estar na lista de hosts permitidos)" } },
    ["url"]
  ),
  risk: "read",
  permissions: ["net.read:external"],
  async run(args) {
    return safeRun(async () => {
      const url = String(args.url ?? "");
      if (!isAllowedHost(url)) {
        return { ok: false, output: `Host não permitido: ${new URL(url).hostname}. Hosts permitidos: ${[...ALLOWED_HOSTS].join(", ")}` };
      }
      const res = await httpRequest("GET", url, undefined, 30_000);
      const text = res.body.slice(0, 50_000);
      return { ok: true, output: `HTTP ${res.status} de ${url}\n\n${text}` };
    });
  },
};

/**
 * Requisição HTTP genérica — GET ou POST para URL permitida.
 */
export const http_request: Tool = {
  name: "http_request",
  description: "Faz uma requisição HTTP (GET ou POST) para uma URL na lista de permissões.",
  parameters: obj(
    {
      method: { type: "string", description: "GET ou POST" },
      url: { type: "string", description: "URL de destino" },
      body: { type: "object", description: "Corpo JSON para POST (opcional)" },
    },
    ["method", "url"]
  ),
  risk: "write_reversible",
  permissions: ["net.write:external"],
  async run(args) {
    return safeRun(async () => {
      const method = String(args.method ?? "GET").toUpperCase();
      if (method !== "GET" && method !== "POST") {
        return { ok: false, output: "Método deve ser GET ou POST." };
      }
      const url = String(args.url ?? "");
      if (!isAllowedHost(url)) {
        return { ok: false, output: "Host não permitido." };
      }
      const res = await httpRequest(method, url, args.body ?? undefined, 30_000);
      return { ok: true, output: `HTTP ${res.status}\n${res.body.slice(0, 50_000)}` };
    });
  },
};

/**
 * Envia notificação via um dos canais configurados do Lucky.
 */
export const send_notification: Tool = {
  name: "send_notification",
  description: "Envia uma notificação por um canal do Lucky (local, email, webhook, telegram).",
  parameters: obj(
    {
      canal: { type: "string", description: "Canal: local, email, webhook ou telegram" },
      titulo: { type: "string", description: "Título da notificação" },
      mensagem: { type: "string", description: "Mensagem da notificação" },
      prioridade: { type: "string", description: "baixa, normal, alta ou crítica (padrão: normal)" },
      destinatario: { type: "string", description: "Destinatário (opcional, depende do canal)" },
    },
    ["canal", "titulo", "mensagem"]
  ),
  risk: "write_reversible",
  permissions: ["notify:send"],
  async run(args) {
    return safeRun(async () => {
      const canal = String(args.canal ?? "").trim();
      const titulo = String(args.titulo ?? "").trim();
      const mensagem = String(args.mensagem ?? "").trim();
      const prioridade = String(args.prioridade ?? "normal").trim();
      const destinatario = String(args.destinatario ?? "");

      if (!canal || !titulo || !mensagem) {
        return { ok: false, output: "canal, titulo e mensagem são obrigatórios." };
      }

      const auditAdapter = { log: (kind: string, tool: string, summary: string) => { } };
      const mgr = new NotificationManager(auditAdapter, configDoAmbiente());
      const resultados = await mgr.enviar({
        canal: canal as any,
        prioridade: prioridade as any,
        titulo,
        mensagem,
        ...(destinatario ? { destinatario } : {}),
      });
      const ok = resultados.some(r => r.ok);
      return {
        ok,
        output: ok ? `Notificação enviada via ${canal}.` : `Falha ao enviar notificação via ${canal}.`,
      };
    });
  },
};

/**
 * Lê variáveis de ambiente do Lucky (somente leitura, não expõe segredos completos).
 */
export const env_info: Tool = {
  name: "env_info",
  description: "Lê informações de configuração do ambiente Lucky (não expõe valores de segredos).",
  parameters: obj({ chave: { type: "string", description: "Nome da variável de ambiente (opcional)" } }, []),
  risk: "read",
  permissions: ["env.read"],
  async run(args) {
    const chave = String(args.chave ?? "").trim();
    if (chave) {
      const valor = process.env[chave];
      if (!valor) return { ok: true, output: `Variável ${chave} não definida.` };
      const segredos = ["API_KEY", "SECRET", "TOKEN", "PASSWORD", "PASSWD"];
      const ehSegredo = segredos.some(s => chave.toUpperCase().includes(s));
      return { ok: true, output: `${chave}=${ehSegredo ? "[redactado]" : valor}` };
    }
    const uteis = ["LUCKY_PROVIDER", "LUCKY_MODEL", "LUCKY_MODE", "LUCKY_WEB_PORT", "LUCKY_HOME", "LUCKY_WORKSPACE", "LUCKY_FALLBACK_PROVIDERS"];
    const linhas = uteis.map(c => `${c}=${process.env[c] ?? "(não definida)"}`);
    return { ok: true, output: `Configuração do Lucky:\n${linhas.join("\n")}` };
  },
};

export const webTools: Tool[] = [web_search, http_request, send_notification, env_info];
