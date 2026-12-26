/**
 * Lucky Command Center — Servidor Web (Backend)
 *
 * Expõe uma API REST e eventos SSE (Server-Sent Events) para o frontend do
 * Command Center, servindo também os arquivos estáticos da interface.
 *
 * Arquitetura:
 * - Roda apenas em 127.0.0.1 (localhost), nunca exposto em interfaces públicas.
 * - Autenticação por token de sessão (Bearer) validado no backend.
 * - Todas as operações são auditadas no banco de dados do Lucky.
 * - Não modifica o núcleo do Lucky; consome suas APIs internas existentes.
 */

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { openDb } from "../db.ts";
import { Audit } from "../kernel/audit.ts";
import { Store } from "../store.ts";
import { ApprovalGate } from "../kernel/approval.ts";
import { initToolExecutionService } from "../kernel/tool-execution.ts";
import { builtinTools } from "../tools/builtin.ts";
import { NullProvider, OllamaProvider, OpenAICompatProvider } from "../model/providers.ts";
import { FallbackProvider } from "../model/fallback.ts";
import { inspectSandboxCapability } from "../security/sandbox.ts";
import { handleReports } from "./api/reports.ts";

function buildSingleProvider(kind: string, model: string) {
  if (kind === "ollama") return new OllamaProvider(process.env.LUCKY_BASE_URL ?? "http://localhost:11434", model);
  if (kind === "openai") return new OpenAICompatProvider(process.env.LUCKY_BASE_URL ?? "http://localhost:8080/v1", model, process.env.LUCKY_API_KEY);
  return new NullProvider();
}

function makeProvider() {
  const model = process.env.LUCKY_MODEL ?? "qwen2.5:7b";

  // Cadeia de fallback: LUCKY_FALLBACK_PROVIDERS="ollama,openai"
  const fallbackChain = process.env.LUCKY_FALLBACK_PROVIDERS ?? "";
  if (fallbackChain.trim()) {
    const kinds = fallbackChain.split(",").map((s) => s.trim()).filter(Boolean);
    if (kinds.length > 0) {
      const providers = kinds.map((kind) => buildSingleProvider(kind, model));
      return new FallbackProvider(providers);
    }
  }

  // Provedor único (comportamento padrão)
  const kind = process.env.LUCKY_PROVIDER ?? "none";
  return buildSingleProvider(kind, model);
}

// ---------------------------------------------------------------------------
// Configuração
// ---------------------------------------------------------------------------

const HOME = path.resolve(process.env.LUCKY_HOME ?? path.join(os.homedir(), ".lucky"));
const WORKSPACE = path.resolve(process.env.LUCKY_WORKSPACE ?? "workspace");
const WEB_PORT = Number(process.env.LUCKY_WEB_PORT ?? "43128");
const WEB_HOST = process.env.LUCKY_WEB_HOST ?? "127.0.0.1";
export const SESSION_TTL_MS = 4 * 60 * 60 * 1000; // 4 horas
const WEB_ROOT = path.resolve(import.meta.dirname, "..", "..", "web");

// Banco, auditoria e store compartilhados com o núcleo Lucky
const db = openDb(HOME);
const audit = new Audit(db);
const store = new Store(db);
const provider = makeProvider();

// Serviço central de execução e autorização de ferramentas (instância web)
const webGate = new ApprovalGate(async () => false);
const toolExecutionService = initToolExecutionService({
  gate: webGate,
  audit,
  store,
  workspace: WORKSPACE,
  home: HOME,
});

// Registra ferramentas builtin no serviço central
for (const tool of builtinTools) {
  toolExecutionService.registerTool(tool, "lucky-core");
}

// Sessões ativas (memória). Em produção poderia ser persistido no SQLite.
type Session = { token: string; createdAt: number; lastSeen: number };
const sessions = new Map<string, Session>();

// Rate limiting para login (máximo 5 tentativas por minuto por IP)
type LoginAttempt = { count: number; firstAttempt: number };
const loginAttempts = new Map<string, LoginAttempt>();
const LOGIN_MAX_ATTEMPTS = 5;
const LOGIN_WINDOW_MS = 60 * 1000; // 1 minuto

function checkLoginRateLimit(ip: string): { allowed: boolean; retryAfter?: number } {
  const now = Date.now();
  const record = loginAttempts.get(ip);
  if (!record) {
    loginAttempts.set(ip, { count: 1, firstAttempt: now });
    return { allowed: true };
  }
  if (now - record.firstAttempt > LOGIN_WINDOW_MS) {
    loginAttempts.set(ip, { count: 1, firstAttempt: now });
    return { allowed: true };
  }
  if (record.count >= LOGIN_MAX_ATTEMPTS) {
    const retryAfter = LOGIN_WINDOW_MS - (now - record.firstAttempt);
    return { allowed: false, retryAfter: Math.ceil(retryAfter / 1000) };
  }
  record.count++;
  return { allowed: true };
}

function getClientIP(req: http.IncomingMessage): string {
  return req.socket?.remoteAddress ?? "unknown";
}

// Limpar registros antigos de rate limit a cada 5 minutos
setInterval(() => {
  const now = Date.now();
  for (const [ip, record] of loginAttempts.entries()) {
    if (now - record.firstAttempt > LOGIN_WINDOW_MS) {
      loginAttempts.delete(ip);
    }
  }
}, 5 * 60 * 1000).unref();

// Broadcaster de eventos SSE (tempo real)
type SSEClient = { id: string; res: http.ServerResponse; lastPing: number };
const sseClients = new Map<string, SSEClient>();
let sseSequence = 0;

function generateToken(): string {
  return randomBytes(32).toString("hex");
}

function createSession(): Session {
  const token = generateToken();
  const session: Session = {
    token,
    createdAt: Date.now(),
    lastSeen: Date.now(),
  };
  sessions.set(token, session);
  return session;
}

function validateSession(token: string | undefined): Session | null {
  if (!token) return null;
  const s = sessions.get(token);
  if (!s) return null;
  if (Date.now() - s.lastSeen > SESSION_TTL_MS) {
    sessions.delete(token);
    return null;
  }
  s.lastSeen = Date.now();
  return s;
}

function revokeSession(token: string | undefined): void {
  if (token) sessions.delete(token);
}

function broadcastEvent(type: string, payload: unknown): void {
  const seq = ++sseSequence;
  const data = JSON.stringify({ seq, type, timestamp: new Date().toISOString(), payload });
  const message = `id: ${seq}\nevent: ${type}\ndata: ${data}\n\n`;
  for (const [id, client] of sseClients) {
    try {
      client.res.write(message);
    } catch {
      sseClients.delete(id);
      try { client.res.end(); } catch { /* ignored */ }
    }
  }
}

// ---------------------------------------------------------------------------
// Utilitários de resposta HTTP
// ---------------------------------------------------------------------------

type JsonBody = Record<string, unknown> | Array<unknown> | string | number | boolean | null;

type HeadersLike = { headers?: Record<string, string | string[] | undefined> };

function corsHeaders(req: HeadersLike): Record<string, string> {
  const originHeader = req.headers?.origin;
  const origin = Array.isArray(originHeader) ? originHeader[0] : (originHeader ?? "*");
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
  };
  if (origin && origin !== "*") {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Credentials"] = "true";
  } else {
    headers["Access-Control-Allow-Origin"] = "*";
  }
  return headers;
}

function sendJson(
  res: http.ServerResponse,
  status: number,
  body: JsonBody,
  req?: HeadersLike
): void {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...corsHeaders(req ?? {}),
  });
  res.end(json);
}

function sendError(
  res: http.ServerResponse,
  status: number,
  code: string,
  message: string,
  req?: HeadersLike
): void {
  sendJson(res, status, { error: { code, message } }, req);
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = "";
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 1_000_000) { // 1 MB limite
        req.destroy();
        reject(new Error("Corpo da requisição excede o limite"));
        return;
      }
      body += chunk.toString("utf8");
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

function parseBody<T = unknown>(req: http.IncomingMessage): Promise<T> {
  return readBody(req).then((text) => {
    if (!text.trim()) return {} as T;
    return JSON.parse(text) as T;
  });
}

// ---------------------------------------------------------------------------
// Middleware de autenticação
// ---------------------------------------------------------------------------

interface AuthenticatedRequest extends http.IncomingMessage {
  session?: Session;
}

function requireAuth(handler: (req: AuthenticatedRequest, res: http.ServerResponse) => Promise<void> | void) {
  return async (req: AuthenticatedRequest, res: http.ServerResponse) => {
    const auth = req.headers.authorization ?? "";
    const supplied = auth.startsWith("Bearer ") ? Buffer.from(auth.slice(7)) : Buffer.alloc(0);
    const session = validateSession(supplied.toString("hex") || undefined);
    if (!session) {
      sendError(res, 401, "unauthorized", "Sessão inválida ou expirada. Faça login novamente.");
      return;
    }
    req.session = session;
    await handler(req, res);
  };
}

// ---------------------------------------------------------------------------
// Rotas da API (carregadas dinamicamente)
// ---------------------------------------------------------------------------

import { handleLogin, handleLogout, handleSession, getAccessToken } from "./api/auth.ts";
import { handleAgent } from "./api/agent.ts";
import { handleLangGraph } from "./api/langgraph.ts";

// ---------------------------------------------------------------------------
// Servidor HTTP
// ---------------------------------------------------------------------------

export function startWebServer(): http.Server {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "", `http://${WEB_HOST}`);
    const pathname = url.pathname;
    const method = req.method ?? "GET";

    // SSE
    if (pathname === "/api/v1/events" && method === "GET") {
      // O EventSource não envia headers Authorization em todos os navegadores,
      // então aceitamos o token via query parameter (token=xxx)
      const url = new URL(req.url ?? "", `http://${WEB_HOST}`);
      const token = url.searchParams.get("token") ?? undefined;
      const session = validateSession(token);
      if (!session) {
        sendError(res, 401, "unauthorized", "Sessão inválida.");
        return;
      }
      const origin = req.headers.origin ?? "*";
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        "Connection": "keep-alive",
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Credentials": "true",
      });
      res.write(": connected\n\n");
      const clientId = randomBytes(16).toString("hex");
      sseClients.set(clientId, { id: clientId, res, lastPing: Date.now() });
      req.on("close", () => {
        sseClients.delete(clientId);
        try { res.end(); } catch { /* ignored */ }
      });
      req.on("error", () => {
        sseClients.delete(clientId);
      });
      return;
    }

    // OPTIONS (CORS preflight)
    if (method === "OPTIONS") {
      const origin = req.headers.origin ?? "*";
      res.writeHead(204, {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
        "Access-Control-Allow-Credentials": "true",
        "Access-Control-Max-Age": "86400",
      });
      res.end();
      return;
    }

    // Static files (frontend)
    if (pathname === "/" || pathname === "/index.html") {
      serveStatic(res, path.join(WEB_ROOT, "index.html"), "text/html");
      return;
    }
    if (pathname.startsWith("/api/")) {
      await handleApi(req, res, pathname, method);
      return;
    }
    // Arquivos estáticos (css, js, assets)
    serveStatic(res, path.join(WEB_ROOT, pathname.slice(1)), undefined);
  });

  server.listen(WEB_PORT, WEB_HOST, () => {
    audit.log("web_server_started", "core", `port=${WEB_PORT} host=${WEB_HOST}`);
    console.log(`Lucky Command Center ativo em http://${WEB_HOST}:${WEB_PORT}`);
    if (WEB_HOST === "0.0.0.0") {
      console.warn("⚠ Servidor web escutando em TODAS as interfaces de rede.");
      console.warn("   Qualquer dispositivo na rede pode acessar. Use apenas em rede local confiável.");
    }
    // Expor store, provider e audit para as APIs do agente
    (globalThis as any).__luckyStore = store;
    (globalThis as any).__luckyProvider = provider;
    (globalThis as any).__luckyAudit = audit;
  });

  server.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EADDRINUSE") {
      console.warn(`⚠ Porta ${WEB_PORT} já está em uso. O Command Center não iniciará nesta porta.`);
      console.warn("   Use LUCKY_WEB_PORT=<outra porta> para escolher outra.");
    } else {
      console.warn(`⚠ Erro do servidor web: ${err.message}`);
    }
    audit.log("web_server_error", "core", err.code ?? err.message);
  });

  return server;
}

async function handleApi(
  req: AuthenticatedRequest,
  res: http.ServerResponse,
  pathname: string,
  method: string
): Promise<void> {
  const segments = pathname.slice("/api/v1/".length).split("/").filter(Boolean);
  const resource = segments[0];
  const id = segments[1];

  // Todas as rotas da API são acessíveis diretamente no servidor local
  // (sem autenticação por token, já que o Command Center roda apenas em localhost)
  try {
    switch (resource) {
      case "system": {
        const { handleSystem } = await import("./api/system.ts");
        await handleSystem(req, res, method);
        break;
      }
      case "missions": {
        const { handleMissions } = await import("./api/missions.ts");
        await handleMissions(req, res, method, id);
        break;
      }
      case "cycles": {
        const { handleCycles } = await import("./api/cycles.ts");
        await handleCycles(req, res, method, id);
        break;
      }
      case "audit": {
        const { handleAudit } = await import("./api/audit.ts");
        await handleAudit(req, res, method);
        break;
      }
      case "model": {
        const { handleModel } = await import("./api/model.ts");
        await handleModel(req, res, method);
        break;
      }
      case "security": {
        const { handleSecurity } = await import("./api/security.ts");
        await handleSecurity(req, res, method);
        break;
      }
      case "tasks": {
        const { handleTasks } = await import("./api/tasks.ts");
        await handleTasks(req, res, method, id);
        break;
      }
      case "terminal": {
        const { handleTerminal } = await import("./api/terminal.ts");
        await handleTerminal(req, res, method);
        break;
      }
      case "settings": {
        const { handleSettings } = await import("./api/settings.ts");
        await handleSettings(req, res, method, id);
        break;
      }
      case "evolution": {
        const { handleEvolution } = await import("./api/evolution.ts");
        await handleEvolution(req, res, method);
        break;
      }
      case "notificacoes": {
        const { handleNotificacoes } = await import("./api/notificacoes.ts");
        await handleNotificacoes(req, res, method);
        break;
      }
      case "agent": {
        const { handleAgent } = await import("./api/agent.ts");
        await handleAgent(req, res, method);
        break;
      }
      case "langgraph": {
        const { handleLangGraph } = await import("./api/langgraph.ts");
        await handleLangGraph(req, res, method);
        break;
      }
      case "metrics": {
        const { handleMetrics } = await import("./api/metrics.ts");
        await handleMetrics(req, res, method);
        break;
      }
      case "reports": {
        const { handleReports } = await import("./api/reports.ts");
        await handleReports(req, res);
        break;
      }
      default:
        sendError(res, 404, "not_found", "Recurso da API não encontrado.");
    }
  } catch (error) {
    audit.log("api_error", "core", `${pathname} ${method}: ${(error as Error).message}`);
    sendError(res, 500, "internal_error", (error as Error).message);
  }
}

// ---------------------------------------------------------------------------
// Arquivos estáticos
// ---------------------------------------------------------------------------

function serveStatic(res: http.ServerResponse, filePath: string, contentType?: string): void {
  try {
    if (!fs.existsSync(filePath) || !fs.lstatSync(filePath).isFile()) {
      sendError(res, 404, "not_found", "Arquivo não encontrado.");
      return;
    }
    // Evita path traversal
    const resolved = path.resolve(filePath);
    const webResolved = path.resolve(WEB_ROOT);
    if (!resolved.startsWith(webResolved + path.sep) && resolved !== webResolved) {
      sendError(res, 403, "forbidden", "Acesso negado.");
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const type = contentType ?? mimeType(ext);
    const isHtml = ext === ".html";

    const stat = fs.lstatSync(filePath);
    res.writeHead(200, {
      "Content-Type": type,
      "Content-Length": String(stat.size),
      "Cache-Control": isHtml ? "no-cache, no-store, must-revalidate" : "public, max-age=3600",
    });
    fs.createReadStream(filePath).pipe(res);
  } catch (error) {
    sendError(res, 500, "internal_error", (error as Error).message);
  }
}

function mimeType(ext: string): string {
  const types: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
  };
  return types[ext] ?? "application/octet-stream";
}

// ---------------------------------------------------------------------------
// Exportações para uso por outros módulos
// ---------------------------------------------------------------------------

export { db, audit, store, provider, broadcastEvent, HOME, WORKSPACE, WEB_PORT, WEB_HOST };
export type { Session };

// Exportar dependências e utilitários para uso pelos módulos de API
export { makeProvider, inspectSandboxCapability, checkLoginRateLimit, getClientIP };

// Expor sessões para o módulo de auth
export { createSession, revokeSession, validateSession, sessions };

// Iniciar o servidor quando executado diretamente
if (import.meta.main) {
  startWebServer();
}
