/**
 * Lucky Command Center — API de Configurações (Settings)
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { audit } from "../server.ts";
import http from "node:http";
import { parseJsonBody, sendJson, sendError } from "./_util.ts";
type ApiRequest = http.IncomingMessage & { session?: { token: string } };
type ApiResponse = http.ServerResponse;

const HOME = path.resolve(process.env.LUCKY_HOME ?? path.join(os.homedir(), ".lucky"));
const SETTINGS_PATH = path.join(HOME, "web.settings.json");

function readSettings(): Record<string, unknown> {
  try {
    if (!fs.existsSync(SETTINGS_PATH)) return {};
    return JSON.parse(fs.readFileSync(SETTINGS_PATH, "utf8"));
  } catch { return {}; }
}

function writeSettings(settings: Record<string, unknown>): void {
  fs.mkdirSync(HOME, { recursive: true });
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(settings, null, 2), { mode: 0o600 });
}

const DEFAULTS: Record<string, unknown> = {
  appearance: { theme: "dark", accentColor: "#00f3ff", fontSize: "medium", animations: true },
  ai: { provider: process.env.LUCKY_PROVIDER ?? "none", model: process.env.LUCKY_MODEL ?? "qwen2.5:7b", baseUrl: process.env.LUCKY_BASE_URL ?? "" },
  connections: { bridgePort: Number(process.env.LUCKY_BRIDGE_PORT ?? "43127"), webPort: Number(process.env.LUCKY_WEB_PORT ?? "43128") },
  preferences: { language: "pt-BR", timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, autoRefresh: true, refreshInterval: 5000 },
  notifications: { enabled: true, criticalOnly: false, sound: false },
  security: { sessionTimeoutMinutes: 240, requireApproval: true, sandboxEnabled: true },
  system: { version: "0.4.0", mode: process.env.LUCKY_MODE ?? "ask", nodeVersion: process.version },
};

export async function handleSettings(
  req: ApiRequest,
  res: ApiResponse,
  method: string,
  id?: string
): Promise<void> {
  const url = new URL(req.url ?? "", "http://localhost");
  const segments = url.pathname.slice("/api/v1/settings".length).split("/").filter(Boolean);
  const category = segments[0];

  if (method === "GET" && url.pathname === "/api/v1/settings" && !category) {
    const saved = readSettings();
    const merged = { ...DEFAULTS, ...saved };
    sendJson(res, 200, merged);
    return;
  }

  if (method === "GET" && url.pathname === "/api/v1/settings" && category) {
    const saved = readSettings();
    const value = saved[category] ?? DEFAULTS[category] ?? null;
    sendJson(res, 200, { category, value });
    return;
  }

  if (method === "PUT" && url.pathname === "/api/v1/settings" && category) {
    const body = await parseJsonBody(req) as Record<string, unknown>;
    const saved = readSettings();
    saved[category] = { ...(saved[category] as Record<string, unknown> ?? {}), ...body };
    writeSettings(saved);
    audit.log("settings_updated", "core", `category=${category}`);
    sendJson(res, 200, { ok: true, category, value: saved[category] });
    return;
  }

  sendError(res, 404, "not_found", "Endpoint não encontrado.");
}
