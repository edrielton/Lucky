/**
 * Lucky Command Center — Camada de API (Frontend)
 *
 * Comunica com o backend via REST (fetch) e eventos SSE (tempo real).
 * Gerencia autenticação por token de sessão armazenado em memória (e cookie).
 */

const API_BASE = "";
const TOKEN_KEY = "lucky_web_token";

let accessToken = null; // Token de acesso (login)
let sessionToken = null; // Token de sessão (Bearer)
let sseSource = null;
let sseListeners = new Map(); // type -> Set<cb>
let reconnectTimer = null;

/**
 * Armazena o token de acesso e tenta abrir uma sessão.
 */
export async function login(accessTokenValue) {
  accessToken = accessTokenValue;
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 20000);
    const res = await fetch(`${API_BASE}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ access_token: accessTokenValue }),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error?.message || `Falha no login (HTTP ${res.status})`);
    }
    const data = await res.json();
    sessionToken = data.token;
    localStorage.setItem(TOKEN_KEY, sessionToken);
    return { ok: true };
  } catch (error) {
    accessToken = null;
    if (error.name === "AbortError") {
      throw new Error("Tempo de conexão excedido. Verifique se o servidor está rodando.");
    }
    if (error.type === "failed-to-fetch" || error.message.includes("fetch")) {
      throw new Error("Não foi possível conectar ao servidor. Verifique se o servidor está rodando em http://127.0.0.1:43128");
    }
    throw error;
  }
}

export async function checkConnection() {
  try {
    const res = await fetch(`${API_BASE}/api/v1/system/status`, {
      method: "GET",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      signal: AbortSignal.timeout(5000),
    });
    return { ok: res.ok, status: res.status };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

export function logout() {
  disconnectSSE();
  sessionToken = null;
  accessToken = null;
  localStorage.removeItem(TOKEN_KEY);
}

export function getSessionToken() {
  return sessionToken || localStorage.getItem(TOKEN_KEY) || null;
}

export function hasAccessToken() {
  return !!accessToken;
}

/* ------------------------------------------------------------------ */
/* SSE (tempo real)                                                   */
/* ------------------------------------------------------------------ */

function connectSSE() {
  disconnectSSE();
  const token = getSessionToken();
  if (!token) return;
  try {
    // Passa o token via query string (EventSource não suporta headers
    // customizados em todos os navegadores, especialmente mobile)
    sseSource = new EventSource(`${API_BASE}/api/v1/events?token=${encodeURIComponent(token)}`);
    sseSource.onopen = () => { /* conectado */ };
    sseSource.onmessage = (ev) => {
      try { const msg = JSON.parse(ev.data); dispatchSSE(msg.type, msg.payload); } catch { /* ignore */ }
    };
    sseSource.onerror = () => {
      sseSource.close();
      sseSource = null;
      reconnectTimer = setTimeout(connectSSE, 5000);
    };
  } catch {
    reconnectTimer = setTimeout(connectSSE, 5000);
  }
}

function disconnectSSE() {
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  if (sseSource) { sseSource.close(); sseSource = null; }
}

export function onSSE(type, cb) {
  if (!sseListeners.has(type)) sseListeners.set(type, new Set());
  sseListeners.get(type).add(cb);
  return () => { const s = sseListeners.get(type); if (s) s.delete(cb); };
}

function dispatchSSE(type, payload) {
  const s = sseListeners.get(type);
  if (s) for (const cb of s) cb(payload);
}

/* ------------------------------------------------------------------ */
/* Requisições autenticadas                                           */
/* ------------------------------------------------------------------ */

async function request(path, options = {}) {
  const token = getSessionToken();
  const headers = { ...options.headers };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.body && typeof options.body === "object" && !(options.body instanceof FormData)) {
    headers["Content-Type"] = "application/json; charset=utf-8";
    options.body = JSON.stringify(options.body);
  }
  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  if (res.status === 401) {
    // Sessão expirada
    logout();
    throw new Error("Sessão expirada");
  }
  if (!res.ok) {
    let msg = `Erro ${res.status}`;
    try { const b = await res.json(); msg = b.error?.message || msg; } catch { /* ignore */ }
    throw new Error(msg);
  }
  if (res.status === 204) return null;
  return res.json();
}

/* ------------------------------------------------------------------ */
/* Endpoints                                                          */
/* ------------------------------------------------------------------ */

export const api = {
  // Sistema
  getSystemStatus: () => request("/api/v1/system/status"),
  getSystemHealth: () => request("/api/v1/system/health"),
  getSystemMetrics: () => request("/api/v1/system/metrics"),
  getSystemIntegrity: () => request("/api/v1/system/integrity"),
  getSystemVersion: () => request("/api/v1/system/version"),

  // Auth
  getAuthSession: () => request("/api/v1/auth/session"),

  // Missões / Tasks
  listMissions: () => request("/api/v1/missions"),
  getMission: (id) => request(`/api/v1/missions/${id}`),
  createMission: (goal) => request("/api/v1/missions", { method: "POST", body: { goal } }),
  addCriterion: (id, criterion) => request(`/api/v1/missions/${id}/criterion`, { method: "POST", body: criterion }),
  executeMission: (id) => request(`/api/v1/missions/${id}/execute`, { method: "POST" }),
  cancelMission: (id) => request(`/api/v1/missions/${id}/cancel`, { method: "POST" }),
  completeMission: (id) => request(`/api/v1/missions/${id}/complete`, { method: "POST" }),

  // Ciclos / Evolution
  listCycles: (state) => request(`/api/v1/cycles${state ? `?state=${encodeURIComponent(state)}` : ""}`),
  getCycle: (id) => request(`/api/v1/cycles/${id}`),
  createCycle: (config) => request("/api/v1/cycles", { method: "POST", body: config }),
  transitionCycle: (id, newState, metadata) => request(`/api/v1/cycles/${id}/transition`, { method: "POST", body: { newState, metadata } }),
  approvePublication: (id) => request(`/api/v1/cycles/${id}/approve-publication`, { method: "POST" }),
  cancelCycle: (id) => request(`/api/v1/cycles/${id}/cancel`, { method: "POST" }),
  getCycleTransitions: (id) => request(`/api/v1/cycles/${id}/transitions`),

  // Auditoria
  listAuditEntries: (limit, offset) => request(`/api/v1/audit/entries?limit=${limit ?? 50}&offset=${offset ?? 0}`),
  verifyAudit: () => request("/api/v1/audit/verify"),
  getAuditCount: () => request("/api/v1/audit/count"),
  searchAudit: (kind, tool) => request(`/api/v1/audit/search?kind=${encodeURIComponent(kind ?? "")}&tool=${encodeURIComponent(tool ?? "")}`),

  // Modelo / IA
  getModelProvider: () => request("/api/v1/model/provider"),
  getModelStatus: () => request("/api/v1/model/status"),
  modelChat: (messages, tools) => request("/api/v1/model/chat", { method: "POST", body: { messages, tools } }),
  listModelInteractions: (limit) => request(`/api/v1/model/interactions?limit=${limit ?? 50}`),

  // Security
  getSecuritySandbox: () => request("/api/v1/security/sandbox"),
  getSecurityPolicies: () => request("/api/v1/security/policies"),
  getSecurityAccessLog: (limit) => request(`/api/v1/security/access-log?limit=${limit ?? 50}`),
  getSecurityCriticalOps: (limit) => request(`/api/v1/security/critical-ops?limit=${limit ?? 50}`),
  getSecurityIntegrity: () => request("/api/v1/security/integrity"),

  // Tasks stats
  getTaskStats: () => request("/api/v1/tasks/stats"),

  // Terminal
  listTerminalLogs: (limit) => request(`/api/v1/terminal/logs?limit=${limit ?? 100}`),
  listTerminalEvents: (limit) => request(`/api/v1/terminal/events?limit=${limit ?? 100}`),
  listTerminalErrors: (limit) => request(`/api/v1/terminal/errors?limit=${limit ?? 100}`),
  listTerminalHistory: (limit) => request(`/api/v1/terminal/history?limit=${limit ?? 50}`),

  // Settings
  getSettings: () => request("/api/v1/settings"),
  getSettingsCategory: (cat) => request(`/api/v1/settings/${cat}`),
  putSettingsCategory: (cat, value) => request(`/api/v1/settings/${cat}`, { method: "PUT", body: value }),

  // Evolution
  runEvolution: (objective, maxAttempts) => request("/api/v1/evolution/run", { method: "POST", body: { objective, maxAttempts } }),
  runCorrection: () => request("/api/v1/evolution/correction", { method: "POST" }),
  getEvolutionStatus: () => request("/api/v1/evolution/status"),
  stopEvolution: () => request("/api/v1/evolution/stop", { method: "POST" }),
  approveEvolution: (hash, type) => request("/api/v1/evolution/approve", { method: "POST", body: { hash, type } }),
  rejectEvolution: (hash, type, reason) => request("/api/v1/evolution/reject", { method: "POST", body: { hash, type, reason } }),
};
