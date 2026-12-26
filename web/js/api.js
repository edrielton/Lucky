/**
 * Lucky Command Center — Camada de API (Frontend)
 * Comunica com o backend via REST (fetch) e eventos SSE (tempo real).
 */

const API_BASE = "";

let sseSource = null;
let reconnectTimer = null;

async function request(path, options = {}) {
  const headers = { ...options.headers };
  if (options.body && typeof options.body === "object" && !(options.body instanceof FormData)) {
    headers["Content-Type"] = "application/json; charset=utf-8";
    options.body = JSON.stringify(options.body);
  }
  const res = await fetch(`${API_BASE}${path}`, { ...options, headers, credentials: "same-origin" });
  if (!res.ok) {
    let msg = `Erro ${res.status}`;
    try { const b = await res.json(); msg = b.error?.message || msg; } catch { /* ignore */ }
    throw new Error(msg);
  }
  if (res.status === 204) return null;
  return res.json();
}

/* ------------------------------------------------------------------ */
/* SSE (tempo real)                                                   */
/* ------------------------------------------------------------------ */

function connectSSE() {
  disconnectSSE();
  try {
    sseSource = new EventSource(`${API_BASE}/api/v1/events`);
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
  // Compatibilidade com código legado
  return () => {};
}

function dispatchSSE(type, payload) {
  const s = window.__luckySSEListeners;
  if (s) {
    const cbs = s.get(type);
    if (cbs) for (const cb of cbs) cb(payload);
  }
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

  // Notificações
  listNotificacoes: (limite) => request(`/api/v1/notificacoes?limite=${limite ?? 50}`),
  sendNotificacao: (payload) => request("/api/v1/notificacoes", { method: "POST", body: payload }),

  // Agente Autônomo
  getAgentStatus: () => request("/api/v1/agent/status"),
  getAgentTools: () => request("/api/v1/agent/tools"),
  getAgentMemories: (limite, q) => request(`/api/v1/agent/memories?limite=${limite ?? 20}${q ? `&q=${encodeURIComponent(q)}` : ""}`),
  getAgentExperiences: (limite) => request(`/api/v1/agent/experiences?limite=${limite ?? 20}`),
  getAgentInsights: () => request("/api/v1/agent/insights"),
  runAgent: (payload) => request("/api/v1/agent/run", { method: "POST", body: payload }),

  // LangGraph
  runLangGraph: (payload) => request("/api/v1/langgraph/run", { method: "POST", body: payload }),
  getLangGraphStatus: (runId) => request(`/api/v1/langgraph/status/${runId}`),
  getLangGraphHistory: (runId) => request(`/api/v1/langgraph/history/${runId}`),
  getLangGraphRuns: () => request("/api/v1/langgraph/runs"),
  getLangGraphNodes: () => request("/api/v1/langgraph/nodes"),
};

/* ------------------------------------------------------------------ */
/* SSE listeners                                                      */
/* ------------------------------------------------------------------ */

window.__luckySSEListeners = window.__luckySSEListeners || new Map();

// Conectar SSE automaticamente ao carregar o módulo
connectSSE();

// Exportar para uso global (window) caso necessário
window.disconnectSSE = disconnectSSE;
window.connectSSE = connectSSE;
