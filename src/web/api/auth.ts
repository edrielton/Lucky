/**
 * Lucky Command Center — Autenticação
 *
 * Endpoints:
 *   POST /api/v1/auth/login    — cria uma sessão (valida token de acesso)
 *   POST /api/v1/auth/logout   — invalida a sessão atual
 *   GET  /api/v1/auth/session  — verifica se a sessão está válida
 */

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { db, audit, createSession, revokeSession, validateSession, sessions, checkLoginRateLimit, getClientIP } from "../server.ts";
import http from "node:http";
import { parseJsonBody, sendJson, sendError, SESSION_TTL_MS } from "./_util.ts";
type ApiRequest = http.IncomingMessage & { session?: { token: string } };
type ApiResponse = http.ServerResponse;

const ACCESS_TOKEN_PATH = path.join(os.homedir(), ".lucky", "web.access.token");
const SESSION_COOKIE_NAME = "lucky_session";

let _accessTokenCache: string | null = null;

function ensureAccessToken(): string {
  if (_accessTokenCache) return _accessTokenCache;
  const dir = path.dirname(ACCESS_TOKEN_PATH);
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(ACCESS_TOKEN_PATH)) {
    const token = randomBytes(32).toString("hex");
    fs.writeFileSync(ACCESS_TOKEN_PATH, token, { mode: 0o600 });
  }
  _accessTokenCache = fs.readFileSync(ACCESS_TOKEN_PATH, "utf8").trim();
  return _accessTokenCache;
}

export function getAccessToken(): string {
  return ensureAccessToken();
}

export function extractBearerToken(req: ApiRequest): string | undefined {
  const auth = req.headers.authorization ?? "";
  if (typeof auth === "string" && auth.startsWith("Bearer ")) return auth.slice(7);
  const cookie = req.headers.cookie;
  if (typeof cookie === "string") {
    const match = cookie.match(/(?:^|;\s*)lucky_session=([^;]+)/);
    if (match) return match[1];
  }
  return undefined;
}

export async function handleLogin(req: ApiRequest, res: ApiResponse): Promise<void> {
  // Rate limiting
  const ip = getClientIP(req);
  const rateLimit = checkLoginRateLimit(ip);
  if (!rateLimit.allowed) {
    res.writeHead(429, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
      "Retry-After": String(rateLimit.retryAfter ?? 60),
    });
    res.end(JSON.stringify({
      error: { code: "rate_limited", message: `Muitas tentativas. Tente novamente em ${rateLimit.retryAfter ?? 60} segundos.` }
    }));
    return;
  }

  try {
    const input = await parseJsonBody(req) as { access_token?: string };
    const supplied = input.access_token ?? "";
    const expected = Buffer.from(ensureAccessToken());
    const provided = Buffer.from(supplied);

    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      sendError(res, 401, "invalid_token", "Token de acesso inválido.");
      return;
    }

    const session = createSession();
    audit.log("web_login", "security", "sessão do Command Center criada");

    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Set-Cookie": `${SESSION_COOKIE_NAME}=${session.token}; HttpOnly; Path=/; Max-Age=${SESSION_TTL_MS / 1000}; SameSite=Lax`,
    });
    res.end(JSON.stringify({
      ok: true,
      token: session.token,
      expiresIn: SESSION_TTL_MS,
      message: "Autenticado com sucesso.",
    }));
  } catch (error) {
    sendError(res, 500, "internal_error", (error as Error).message);
  }
}

export async function handleLogout(req: ApiRequest, res: ApiResponse): Promise<void> {
  const token = extractBearerToken(req);
  revokeSession(token);
  res.writeHead(200, {
    "Content-Type": "application/json; charset=utf-8",
    "Set-Cookie": `${SESSION_COOKIE_NAME}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax`,
  });
  res.end(JSON.stringify({ ok: true, message: "Sessão encerrada." }));
}

export async function handleSession(req: ApiRequest, res: ApiResponse): Promise<void> {
  const token = extractBearerToken(req);
  const session = validateSession(token);
  if (!session) {
    sendError(res, 401, "unauthorized", "Sessão inválida ou expirada.");
    return;
  }
  sendJson(res, 200, { ok: true, authenticated: true, createdAt: session.createdAt, lastSeen: session.lastSeen });
}
