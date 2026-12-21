/**
 * Lucky Command Center — Aplicação Frontend
 *
 * Gerencia navegação entre views, renderização de dados da API,
 * eventos SSE em tempo real e interações do usuário.
 */

import { api, login, logout, getSessionToken, hasAccessToken, onSSE } from "./api.js";

// ------------------------------------------------------------------
// Estado
// ------------------------------------------------------------------
const state = {
  currentView: "dashboard",
  systemStatus: null,
  systemHealth: null,
  systemMetrics: null,
  missions: [],
  cycles: [],
  settings: null,
  refreshInterval: null,
  metricsTimer: null,
};

// ------------------------------------------------------------------
// Elementos DOM
// ------------------------------------------------------------------
const els = {
  app: document.getElementById("app"),
  authOverlay: document.getElementById("auth-overlay"),
  accessTokenInput: document.getElementById("access-token"),
  loginBtn: document.getElementById("login-btn"),
  authError: document.getElementById("auth-error"),
  logoutBtn: document.getElementById("logout-btn"),
  menuToggle: document.getElementById("menu-toggle"),
  sidebar: document.getElementById("sidebar"),
  navItems: document.querySelectorAll(".nav-item"),
  pageTitle: document.getElementById("page-title"),
  systemStatus: document.getElementById("system-status"),
  statusText: document.getElementById("status-text"),
  clock: document.getElementById("user-clock"),
};

// ------------------------------------------------------------------
// Utilitários de UI
// ------------------------------------------------------------------

function showAuthError(message) {
  if (els.authError) els.authError.textContent = message;
}

function clearAuthError() {
  if (els.authError) els.authError.textContent = "";
}

function showAuthDiagnostic(message, type = "info") {
  let diag = document.getElementById("auth-diagnostic");
  if (!diag) {
    diag = document.createElement("div");
    diag.id = "auth-diagnostic";
    diag.style.marginTop = "12px";
    diag.style.padding = "10px 14px";
    diag.style.borderRadius = "8px";
    diag.style.fontSize = "0.8rem";
    diag.style.fontFamily = "ui-monospace, monospace";
    diag.style.lineHeight = "1.4";
    diag.style.whiteSpace = "pre-wrap";
    const authForm = document.querySelector(".auth-form");
    if (authForm) authForm.after(diag);
  }
  const colorMap = {
    info: "var(--text-muted)",
    success: "var(--success)",
    error: "var(--danger)",
    warning: "var(--amber)",
  };
  diag.style.color = colorMap[type] ?? "var(--text-muted)";
  diag.style.background = type === "error" ? "rgba(255,59,92,0.1)" : type === "success" ? "rgba(34,211,126,0.1)" : "rgba(0,243,255,0.1)";
  diag.style.border = `1px solid ${type === "error" ? "var(--danger-glow)" : type === "success" ? "var(--success-glow)" : "var(--glass-border)"}`;
  diag.textContent = message;
  return diag;
}

function showAppError(message) {
  // Mostra erro visível se algo der errado durante a inicialização
  const app = els.app;
  if (!app) return;
  app.innerHTML = `
    <div style="padding:40px;text-align:center;color:var(--danger);">
      <div style="font-size:2rem;margin-bottom:16px;">⚠</div>
      <div style="font-weight:700;margin-bottom:8px;">Erro ao inicializar</div>
      <div style="color:var(--text-muted);font-size:0.9rem;max-width:400px;margin:0 auto;">${message}</div>
      <button onclick="location.reload()" class="btn-primary" style="margin-top:20px;">Tentar novamente</button>
    </div>
  `;
}

// ------------------------------------------------------------------
// Handler de erros globais (diagnóstico)
// ------------------------------------------------------------------

window.addEventListener("error", (event) => {
  console.error("Erro global:", event.error);
  const msg = event.error?.message || event.message || "Erro desconhecido";
  const existing = document.getElementById("global-error");
  if (!existing) {
    const div = document.createElement("div");
    div.id = "global-error";
    div.style.position = "fixed";
    div.style.top = "10px";
    div.style.left = "50%";
    div.style.transform = "translateX(-50%)";
    div.style.background = "var(--danger)";
    div.style.color = "#001a1f";
    div.style.padding = "12px 24px";
    div.style.borderRadius = "8px";
    div.style.fontWeight = "700";
    div.style.boxShadow = "0 4px 20px rgba(255, 59, 92, 0.5)";
    div.style.zIndex = "10000";
    div.style.maxWidth = "90vw";
    div.style.textAlign = "center";
    document.body.appendChild(div);
  }
  document.getElementById("global-error")!.textContent = `Erro: ${msg}`;
});

window.addEventListener("unhandledrejection", (event) => {
  console.error("Promise rejeitada:", event.reason);
  const msg = event.reason?.message || String(event.reason);
  const existing = document.getElementById("global-error");
  if (!existing) {
    const div = document.createElement("div");
    div.id = "global-error";
    div.style.position = "fixed";
    div.style.top = "10px";
    div.style.left = "50%";
    div.style.transform = "translateX(-50%)";
    div.style.background = "var(--danger)";
    div.style.color = "#001a1f";
    div.style.padding = "12px 24px";
    div.style.borderRadius = "8px";
    div.style.fontWeight = "700";
    div.style.boxShadow = "0 4px 20px rgba(255, 59, 92, 0.5)";
    div.style.zIndex = "10000";
    div.style.maxWidth = "90vw";
    div.style.textAlign = "center";
    document.body.appendChild(div);
  }
  document.getElementById("global-error")!.textContent = `Erro: ${msg}`;
});

// ------------------------------------------------------------------
// Inicialização
// ------------------------------------------------------------------

function init() {
  try {
    setupAuth();
    setupNavigation();
    setupClock();

    // Se já há sessão salva, entrar direto no app
    const existing = getSessionToken();
    if (existing) {
      hideAuth();
      showApp();
      loadInitialData();
      startRefresh();
    }

    // Expor globalmente para uso pelos módulos de API
    Object.defineProperty(window, "__luckyApp", { value: state, writable: true });
  } catch (error) {
    console.error("Erro na inicialização:", error);
    showAppError(error.message || "Erro desconhecido na inicialização");
  }
}

function setupAuth() {
  if (!els.loginBtn || !els.accessTokenInput) {
    console.error("Elementos de auth não encontrados no DOM");
    return;
  }

  // Diagnóstico de conexão ao iniciar
  async function checkConnection() {
    const diag = showAuthDiagnostic("Testando conexão com o servidor...", "info");
    try {
      const res = await fetch("/api/v1/system/status", {
        method: "GET",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        showAuthDiagnostic("✓ Servidor online e respondendo.", "success");
      } else {
        showAuthDiagnostic(`⚠ Servidor respondeu com status ${res.status}.`, "warning");
      }
    } catch (error) {
      showAuthDiagnostic(`✗ Não foi possível conectar ao servidor.\n${error.message}`, "error");
    }
  }
  checkConnection();

  els.loginBtn.addEventListener("click", async () => {
    const token = els.accessTokenInput.value.trim();
    if (!token) {
      showAuthError("Informe o token de acesso.");
      return;
    }
    clearAuthError();
    const originalText = els.loginBtn.textContent;
    els.loginBtn.textContent = "Entrando...";
    els.loginBtn.disabled = true;
    try {
      showAuthDiagnostic("Enviando token para o servidor...", "info");
      await login(token);
      showAuthDiagnostic("Login aprovado. Carregando aplicação...", "success");
      hideAuth();
      showApp();
      loadInitialData();
      startRefresh();
    } catch (error) {
      showAuthError(error.message || "Falha ao autenticar.");
      showAuthDiagnostic(`Erro no login: ${error.message}`, "error");
      console.error("Login falhou:", error);
    } finally {
      els.loginBtn.textContent = originalText;
      els.loginBtn.disabled = false;
    }
  });

  els.accessTokenInput.addEventListener("keypress", (e) => {
    if (e.key === "Enter") els.loginBtn.click();
  });

  // Toggle mostrar/ocultar token
  const toggleBtn = document.getElementById("toggle-token");
  if (toggleBtn) {
    toggleBtn.addEventListener("click", () => {
      const input = els.accessTokenInput;
      if (input.type === "password") {
        input.type = "text";
        toggleBtn.textContent = "🙈";
      } else {
        input.type = "password";
        toggleBtn.textContent = "👁";
      }
    });
  }

  if (els.logoutBtn) {
    els.logoutBtn.addEventListener("click", () => {
      logout();
      hideApp();
      showAuth();
      stopRefresh();
    });
  }

  if (els.menuToggle) {
    els.menuToggle.addEventListener("click", () => {
      els.sidebar.classList.toggle("open");
    });
  }

  // Fecha sidebar ao clicar em um item (mobile)
  els.navItems.forEach((item) => {
    item.addEventListener("click", () => {
      if (window.innerWidth <= 900) els.sidebar.classList.remove("open");
    });
  });
}

function setupNavigation() {
  els.navItems.forEach((item) => {
    item.addEventListener("click", (e) => {
      e.preventDefault();
      const view = item.dataset.view;
      if (view) switchView(view);
    });
  });
}

function setupClock() {
  setInterval(() => {
    const now = new Date();
    if (els.clock) els.clock.textContent = now.toLocaleTimeString("pt-BR", { hour12: false });
  }, 1000);
}

function showAuth() {
  if (els.authOverlay) els.authOverlay.classList.add("active");
  if (els.app) els.app.classList.add("hidden");
}

function hideAuth() {
  if (els.authOverlay) els.authOverlay.classList.remove("active");
}

function showApp() {
  if (els.app) els.app.classList.remove("hidden");
}

function hideApp() {
  if (els.app) els.app.classList.add("hidden");
}

// ------------------------------------------------------------------
// Navegação de views
// ------------------------------------------------------------------
async function switchView(view) {
  state.currentView = view;

  els.navItems.forEach((item) => {
    item.classList.toggle("active", item.dataset.view === view);
  });
  if (els.pageTitle) els.pageTitle.textContent = viewTitle(view);

  document.querySelectorAll(".view").forEach((v) => {
    v.classList.remove("active");
    v.classList.add("hidden");
  });
  const target = document.getElementById(`view-${view}`);
  if (target) {
    target.classList.remove("hidden");
    target.classList.add("active");
  }

  try {
    switch (view) {
      case "dashboard": await loadDashboard(); break;
      case "intelligence": await loadIntelligence(); break;
      case "evolution": await loadEvolution(); break;
      case "security": await loadSecurity(); break;
      case "tasks": await loadTasks(); break;
      case "monitoring": await loadMonitoring(); break;
      case "terminal": await loadTerminal(); break;
      case "settings": await loadSettings(); break;
    }
  } catch (error) {
    console.error(`Erro ao carregar view ${view}:`, error);
  }
}

function viewTitle(view) {
  const titles = {
    dashboard: "Dashboard",
    intelligence: "Intelligence Center",
    evolution: "Evolution Center",
    security: "Security Center",
    tasks: "Task Center",
    monitoring: "System Monitoring",
    terminal: "Terminal e Logs",
    settings: "Settings",
  };
  return titles[view] || "Dashboard";
}

// ------------------------------------------------------------------
// Carregamento inicial e refresh
// ------------------------------------------------------------------
async function loadInitialData() {
  try {
    const [status, health] = await Promise.all([
      api.getSystemStatus().catch(() => null),
      api.getSystemHealth().catch(() => null),
    ]);
    state.systemStatus = status;
    state.systemHealth = health;
    renderSystemStatusText(status);
    renderHealthCards(health);
  } catch (error) {
    console.error("Erro ao carregar dados iniciais:", error);
  }
}

function startRefresh() {
  if (state.refreshInterval) clearInterval(state.refreshInterval);
  state.refreshInterval = setInterval(async () => {
    if (document.visibilityState === "hidden") return;
    try {
      const [status, health] = await Promise.all([
        api.getSystemStatus().catch(() => null),
        api.getSystemHealth().catch(() => null),
      ]);
      state.systemStatus = status;
      state.systemHealth = health;
      renderSystemStatusText(status);
      renderHealthCards(health);
      if (state.currentView === "dashboard") await loadDashboard();
      if (state.currentView === "tasks") await loadTasks();
    } catch { /* ignore refresh errors */ }
  }, 5000);

  if (state.metricsTimer) clearInterval(state.metricsTimer);
  state.metricsTimer = setInterval(async () => {
    if (document.visibilityState === "hidden") return;
    if (state.currentView === "monitoring") await loadMonitoring();
  }, 3000);
}

function stopRefresh() {
  if (state.refreshInterval) { clearInterval(state.refreshInterval); state.refreshInterval = null; }
  if (state.metricsTimer) { clearInterval(state.metricsTimer); state.metricsTimer = null; }
}

// ------------------------------------------------------------------
// SSE listeners (tempo real)
// ------------------------------------------------------------------
function setupSSEListeners() {
  onSSE("mission:created", (payload) => {
    addToast(`Nova missão: ${payload.mission.goal}`);
    if (state.currentView === "tasks" || state.currentView === "dashboard") loadTasks();
  });
  onSSE("mission:status_changed", (payload) => {
    if (state.currentView === "tasks" || state.currentView === "dashboard") loadTasks();
  });
  onSSE("cycle:created", (payload) => {
    addToast(`Novo ciclo de evolução: ${payload.cycle.objective}`);
    if (state.currentView === "evolution") loadEvolution();
  });
  onSSE("cycle:transitioned", (payload) => {
    if (state.currentView === "evolution") loadEvolution();
  });
  onSSE("evolution:started", (payload) => {
    addToast(`Evolução iniciada: ${payload.objective}`);
    if (state.currentView === "evolution") loadEvolution();
  });
  onSSE("evolution:completed", (payload) => {
    addToast(`Evolução finalizada: ${payload.status}`);
    if (state.currentView === "evolution") loadEvolution();
  });
  onSSE("evolution:failed", (payload) => {
    addToast(`Evolução falhou: ${payload.error}`);
    if (state.currentView === "evolution") loadEvolution();
  });
  onSSE("evolution:stopped", () => {
    if (state.currentView === "evolution") loadEvolution();
  });
  onSSE("cycle:cancelled", () => {
    if (state.currentView === "evolution") loadEvolution();
  });
}

// ------------------------------------------------------------------
// View: Dashboard
// ------------------------------------------------------------------
async function loadDashboard() {
  try {
    const status = await api.getSystemStatus();
    state.systemStatus = status;
    renderDashboardSummary(status);
    renderIntelligenceCore(status);
  } catch (error) {
    console.error("Dashboard error:", error);
  }
  try {
    const missions = await api.listMissions();
    state.missions = missions;
    renderDashboardTasks(missions);
    renderDashboardApprovals(missions);
  } catch (error) {
    console.error("Dashboard missions error:", error);
  }
  try {
    const entries = await api.listAuditEntries(10, 0);
    renderDashboardActivity(entries.entries || []);
  } catch (error) {
    console.error("Dashboard activity error:", error);
  }
}

function renderDashboardSummary(status) {
  if (!status) return;
  const verEl = document.getElementById("ver-display");
  if (verEl) verEl.textContent = status.version || "0.0.0";
  const modeEl = document.getElementById("stat-mode");
  if (modeEl) modeEl.textContent = status.mode || "—";
  const provEl = document.getElementById("stat-provider");
  if (provEl) provEl.textContent = status.providerConfigured ? "Configurado" : "Não configurado";
  const auditEl = document.getElementById("stat-audit");
  if (auditEl) auditEl.textContent = status.audit?.count ?? "—";
  const missEl = document.getElementById("stat-missions");
  if (missEl) missEl.textContent = status.missions?.total ?? "—";
}

function renderIntelligenceCore(status) {
  const label = document.getElementById("core-label");
  const ring = document.getElementById("core-ring");
  const detailConn = document.getElementById("detail-connection");
  const detailLatency = document.getElementById("detail-latency");
  const detailModel = document.getElementById("detail-model");

  const configured = status?.providerConfigured;
  if (configured) {
    if (label) { label.textContent = "Núcleo ativo — modelo conectado"; label.style.color = "var(--success)"; }
    if (ring) ring.style.borderColor = "var(--success)";
    if (detailConn) { detailConn.textContent = "Conectado"; detailConn.style.color = "var(--success)"; }
    if (detailLatency) detailLatency.textContent = "— ms";
    if (detailModel) detailModel.textContent = status.provider || "—";
  } else {
    if (label) { label.textContent = "Nenhum modelo configurado"; label.style.color = "var(--text-muted)"; }
    if (ring) ring.style.borderColor = "var(--glass-border)";
    if (detailConn) { detailConn.textContent = "Desconectado"; detailConn.style.color = "var(--text-muted)"; }
    if (detailLatency) detailLatency.textContent = "—";
    if (detailModel) detailModel.textContent = "—";
  }
}

function renderHealthCards(health) {
  if (!health) return;
  const sandboxEl = document.getElementById("health-sandbox");
  const providerEl = document.getElementById("health-provider");
  if (sandboxEl && health.checks) {
    const check = health.checks.find((c) => c.name === "Sandbox (Docker)");
    sandboxEl.textContent = check?.ok ? "OK" : "Indisponível";
    sandboxEl.className = "health-status " + (check?.ok ? "ok" : "");
  }
  if (providerEl && health.checks) {
    const check = health.checks.find((c) => c.name === "Provedor de IA");
    providerEl.textContent = check?.ok ? "OK" : "Não configurado";
    providerEl.className = "health-status " + (check?.ok ? "ok" : "");
  }
}

function renderDashboardTasks(missions) {
  const list = document.getElementById("task-list");
  if (!list) return;
  const running = missions.filter((m) => m.status === "RUNNING");
  list.innerHTML = "";
  if (!running.length) {
    list.innerHTML = '<div class="task-empty">Nenhuma tarefa ativa.</div>';
    return;
  }
  running.forEach((m) => {
    const div = document.createElement("div");
    div.className = "terminal-line";
    div.innerHTML = `<span style="color:var(--accent)">●</span> <span style="color:var(--text-muted);font-size:0.8rem">${m.id}</span> <span style="color:var(--text)">${m.goal}</span>`;
    list.appendChild(div);
  });
}

function renderDashboardApprovals(missions) {
  const list = document.getElementById("approval-list");
  if (!list) return;
  const pending = missions.filter((m) => m.status === "AWAITING_APPROVAL");
  list.innerHTML = "";
  if (!pending.length) {
    list.innerHTML = '<div class="approval-empty">Nenhuma aprovação pendente.</div>';
    return;
  }
  pending.forEach((m) => {
    const div = document.createElement("div");
    div.className = "terminal-line";
    div.innerHTML = `<span style="color:var(--amber)">⚑</span> <span style="color:var(--text-muted);font-size:0.8rem">${m.id}</span> <span style="color:var(--text)">${m.goal}</span>`;
    list.appendChild(div);
  });
}

function renderDashboardActivity(entries) {
  const list = document.getElementById("activity-list");
  if (!list) return;
  list.innerHTML = "";
  if (!entries.length) {
    list.innerHTML = '<div class="activity-empty">Nenhuma atividade registrada.</div>';
    return;
  }
  entries.forEach((e) => {
    const div = document.createElement("div");
    div.className = "terminal-line";
    const time = new Date(e.ts).toLocaleTimeString("pt-BR", { hour12: false });
    div.innerHTML = `<span style="color:var(--text-muted);font-size:0.75rem">[${time}]</span> <span style="color:var(--text);font-size:0.8rem">${e.summary}</span>`;
    list.appendChild(div);
  });
}

// ------------------------------------------------------------------
// View: Intelligence
// ------------------------------------------------------------------
async function loadIntelligence() {
  try {
    const [provider, status] = await Promise.all([
      api.getModelProvider(),
      api.getModelStatus(),
    ]);
    renderIntelligenceProvider(provider, status);
  } catch (error) {
    console.error("Intelligence error:", error);
  }
  try {
    const interactions = await api.listModelInteractions(50);
    renderIntelligenceInteractions(interactions.interactions || []);
  } catch (error) {
    console.error("Intelligence interactions error:", error);
  }
  setupChat();
}

function renderIntelligenceProvider(provider, status) {
  const nameEl = document.getElementById("intel-provider-name");
  const typeEl = document.getElementById("intel-provider-type");
  const statusEl = document.getElementById("intel-provider-status");
  if (nameEl) nameEl.textContent = provider?.name || "—";
  if (typeEl) typeEl.textContent = provider?.type || "—";
  if (statusEl) {
    statusEl.textContent = status?.available ? "Disponível" : "Não disponível";
    statusEl.className = "provider-status " + (status?.available ? "ok" : "");
  }
  const latEl = document.getElementById("intel-latency");
  const intEl = document.getElementById("intel-interactions");
  const statEl = document.getElementById("intel-status");
  if (latEl) latEl.textContent = "— ms";
  if (intEl) intEl.textContent = "—";
  if (statEl) statEl.textContent = status?.provider || "—";

  const btnRefresh = document.getElementById("btn-refresh-provider");
  const btnTest = document.getElementById("btn-test-model");
  if (btnRefresh) btnRefresh.onclick = async () => { loadIntelligence(); };
  if (btnTest) btnTest.onclick = async () => {
    try {
      const res = await api.modelChat([{ role: "user", content: "Responda apenas: OK" }]);
      addToast(`Modelo respondeu: ${res.content}`);
    } catch (error) {
      addToast(`Erro no modelo: ${error.message}`, "error");
    }
  };
}

function renderIntelligenceInteractions(interactions) {
  const body = document.getElementById("intel-interactions-body");
  if (!body) return;
  body.innerHTML = "";
  interactions.forEach((e) => {
    const tr = document.createElement("tr");
    const time = new Date(e.ts).toLocaleString("pt-BR", { hour12: false });
    tr.innerHTML = `<td>${time}</td><td>${e.kind}</td><td>${e.tool}</td><td>${e.summary}</td>`;
    body.appendChild(tr);
  });
}

function setupChat() {
  const input = document.getElementById("chat-input");
  const send = document.getElementById("chat-send");
  const messages = document.getElementById("chat-messages");
  if (!input || !send || !messages) return;

  const addMessage = (text, role) => {
    const div = document.createElement("div");
    div.style.padding = "8px 12px";
    div.style.borderRadius = "8px";
    div.style.fontSize = "0.85rem";
    div.style.marginBottom = "6px";
    div.style.background = role === "user" ? "var(--accent-glow)" : "rgba(255,255,255,0.03)";
    div.style.border = `1px solid ${role === "user" ? "var(--accent)" : "var(--glass-border)"}`;
    div.style.color = role === "user" ? "#001a1f" : "var(--text)";
    div.textContent = text;
    messages.appendChild(div);
    messages.scrollTop = messages.scrollHeight;
  };

  const sendMessage = async () => {
    const text = input.value.trim();
    if (!text) return;
    addMessage(text, "user");
    input.value = "";
    try {
      const res = await api.modelChat([{ role: "user", content: text }]);
      addMessage(res.content || "(sem resposta)", "assistant");
    } catch (error) {
      addMessage(`Erro: ${error.message}`, "system");
    }
  };

  send.onclick = sendMessage;
  input.addEventListener("keypress", (e) => { if (e.key === "Enter") sendMessage(); });
}

// ------------------------------------------------------------------
// View: Evolution
// ------------------------------------------------------------------
async function loadEvolution() {
  try {
    const cycles = await api.listCycles();
    state.cycles = cycles;
    renderEvolutionCycles(cycles.cycles || []);
  } catch (error) {
    console.error("Evolution cycles error:", error);
  }
  try {
    const status = await api.getEvolutionStatus();
    renderEvolutionStatus(status);
  } catch (error) {
    console.error("Evolution status error:", error);
  }
  setupEvolutionControls();
}

function renderEvolutionCycles(cycles) {
  const body = document.getElementById("evolution-cycles-body");
  if (!body) return;
  body.innerHTML = "";
  if (!cycles.length) {
    body.innerHTML = `<tr><td colspan="5" style="text-align:center;color:var(--text-muted);font-size:0.8rem">Nenhum ciclo registrado.</td></tr>`;
    return;
  }
  cycles.forEach((c) => {
    const tr = document.createElement("tr");
    const stateColor = c.state.includes("AWAITING") ? "var(--amber)" : c.state === "COMPLETED" ? "var(--success)" : c.state === "FAILED" || c.state.includes("REPROVADA") || c.state.includes("REJEITADA") || c.state.includes("NAO_AUTORIZADA") ? "var(--danger)" : "var(--accent)";
    tr.innerHTML = `
      <td style="font-family:monospace;font-size:0.75rem">${c.id}</td>
      <td style="font-size:0.75rem">${c.type}</td>
      <td style="font-size:0.75rem;color:${stateColor};font-weight:700">${c.state}</td>
      <td style="font-size:0.75rem">${c.objective}</td>
      <td style="font-size:0.75rem;color:var(--text-muted)">${new Date(c.createdAt).toLocaleString("pt-BR",{hour12:false})}</td>
    `;
    body.appendChild(tr);
  });
}

function renderEvolutionStatus(status) {
  const container = document.getElementById("evolution-status");
  if (!container) return;
  container.innerHTML = "";
  if (!status || !status.active) {
    container.innerHTML = '<div class="status-empty">Nenhum ciclo em execução.</div>';
    return;
  }
  const a = status.active;
  const div = document.createElement("div");
  div.className = "terminal-line";
  div.innerHTML = `
    <span style="color:var(--accent)">●</span>
    <span style="color:var(--text-muted);font-size:0.8rem"> ${a.objective}</span><br>
    <span style="color:var(--text);font-size:0.75rem">Status: ${a.status} · Iniciado: ${new Date(a.startedAt).toLocaleString("pt-BR",{hour12:false})}</span>
  `;
  container.appendChild(div);
}

function setupEvolutionControls() {
  const btnNewEvo = document.getElementById("btn-new-evolution");
  const btnCorr = document.getElementById("btn-new-correction");
  const btnStop = document.getElementById("btn-stop-evolution");
  const btnApprove = document.getElementById("btn-approve-evolution");
  const btnReject = document.getElementById("btn-reject-evolution");

  if (btnNewEvo) btnNewEvo.onclick = async () => {
    const objective = prompt("Objetivo da evolução:");
    if (!objective) return;
    try {
      const res = await api.runEvolution(objective, 3);
      addToast(`Evolução iniciada: ${res.status}`);
      loadEvolution();
    } catch (error) {
      addToast(`Erro: ${error.message}`, "error");
    }
  };

  if (btnCorr) btnCorr.onclick = async () => {
    if (!confirm("Iniciar autocorreção supervisionada? Isso executará testes em sandbox Docker.")) return;
    try {
      const res = await api.runCorrection();
      addToast(`Correção: ${res.status}`);
      loadEvolution();
    } catch (error) {
      addToast(`Erro: ${error.message}`, "error");
    }
  };

  if (btnStop) btnStop.onclick = async () => {
    if (!confirm("Interromper operação de evolução em andamento?")) return;
    try {
      await api.stopEvolution();
      addToast("Operação interrompida.");
      loadEvolution();
    } catch (error) {
      addToast(`Erro: ${error.message}`, "error");
    }
  };

  if (btnApprove) btnApprove.onclick = async () => {
    const hash = prompt("Hash do estado para aprovação:");
    const type = prompt("Tipo (review ou publication):", "review");
    if (!hash) return;
    try {
      await api.approveEvolution(hash, type);
      addToast("Aprovação registrada.");
      loadEvolution();
    } catch (error) {
      addToast(`Erro: ${error.message}`, "error");
    }
  };

  if (btnReject) btnReject.onclick = async () => {
    const hash = prompt("Hash do estado para rejeição:");
    const reason = prompt("Motivo da rejeição:");
    if (!hash) return;
    try {
      await api.rejectEvolution(hash, "review", reason);
      addToast("Rejeição registrada.");
      loadEvolution();
    } catch (error) {
      addToast(`Erro: ${error.message}`, "error");
    }
  };
}

// ------------------------------------------------------------------
// View: Security
// ------------------------------------------------------------------
async function loadSecurity() {
  try {
    const [sandbox, policies, integrity] = await Promise.all([
      api.getSecuritySandbox(),
      api.getSecurityPolicies(),
      api.getSecurityIntegrity(),
    ]);
    renderSecuritySandbox(sandbox);
    renderSecurityPolicies(policies);
    renderSecurityIntegrity(integrity);
  } catch (error) {
    console.error("Security error:", error);
  }
  try {
    const access = await api.getSecurityAccessLog(50);
    renderSecurityAccess(access.entries || []);
  } catch (error) {
    console.error("Security access error:", error);
  }
  try {
    const critical = await api.getSecurityCriticalOps(50);
    renderSecurityCritical(critical.entries || []);
  } catch (error) {
    console.error("Security critical error:", error);
  }
}

function renderSecuritySandbox(sandbox) {
  const a = document.getElementById("sec-sandbox-available");
  const b = document.getElementById("sec-sandbox-backend");
  const c = document.getElementById("sec-sandbox-image");
  if (a) a.textContent = sandbox?.available ? "Sim" : "Não";
  if (b) b.textContent = sandbox?.backend || "—";
  if (c) c.textContent = sandbox?.image || "—";
}

function renderSecurityPolicies(policies) {
  const container = document.querySelector("#view-security .policy-list");
  if (!container) return;
  const items = [
    { name: "Allowlist de comandos", ok: policies?.allowlist ? true : false },
    { name: "Execução em shell", ok: policies?.shellDisabled === false ? false : true },
    { name: "Proteção contra path traversal", ok: policies?.pathTraversalProtection !== false },
    { name: "Bloqueio de symlinks", ok: policies?.symlinkBlocking !== false },
    { name: "Proteção de arquivos .env", ok: policies?.dotenvProtection !== false },
    { name: "Publicação requer aprovação", ok: policies?.publicationRequiresApproval !== false },
  ];
  container.innerHTML = items.map((it) => `
    <div class="policy-item"><span class="policy-name">${it.name}</span><span class="policy-ok">${it.ok ? "Ativa" : "Inativa"}</span></div>
  `).join("");
}

function renderSecurityIntegrity(integrity) {
  const s = document.getElementById("sec-integrity-status");
  const c = document.getElementById("sec-integrity-checked");
  const i = document.getElementById("sec-integrity-issues");
  if (s) s.textContent = integrity?.ok ? "OK" : "FALHA";
  if (c) c.textContent = integrity?.checked ?? "—";
  if (i) i.textContent = integrity?.issues?.length ?? "—";
}

function renderSecurityAccess(entries) {
  const body = document.getElementById("sec-access-body");
  if (!body) return;
  body.innerHTML = "";
  entries.forEach((e) => {
    const tr = document.createElement("tr");
    const time = new Date(e.ts).toLocaleString("pt-BR", { hour12: false });
    tr.innerHTML = `<td>${time}</td><td>${e.kind}</td><td>${e.tool}</td><td>${e.summary}</td>`;
    body.appendChild(tr);
  });
}

function renderSecurityCritical(entries) {
  const body = document.getElementById("sec-critical-body");
  if (!body) return;
  body.innerHTML = "";
  entries.forEach((e) => {
    const tr = document.createElement("tr");
    const time = new Date(e.ts).toLocaleString("pt-BR", { hour12: false });
    tr.innerHTML = `<td>${time}</td><td>${e.kind}</td><td>${e.tool}</td><td>${e.summary}</td>`;
    body.appendChild(tr);
  });
}

// ------------------------------------------------------------------
// View: Tasks
// ------------------------------------------------------------------
async function loadTasks() {
  try {
    const [stats, missions] = await Promise.all([
      api.getTaskStats(),
      api.listMissions(),
    ]);
    state.missions = missions;
    renderTaskStats(stats);
    renderTasksTable(missions);
  } catch (error) {
    console.error("Tasks error:", error);
  }
  setupTaskForm();
}

function renderTaskStats(stats) {
  const map = {
    "ts-total": stats?.total ?? 0,
    "ts-pending": stats?.pending ?? 0,
    "ts-running": stats?.running ?? 0,
    "ts-completed": stats?.completed ?? 0,
    "ts-failed": stats?.failed ?? 0,
  };
  Object.entries(map).forEach(([id, value]) => {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  });
}

function renderTasksTable(missions) {
  const body = document.getElementById("tasks-body");
  if (!body) return;
  body.innerHTML = "";
  if (!missions.length) {
    body.innerHTML = `<tr><td colspan="6" style="text-align:center;color:var(--text-muted);font-size:0.8rem">Nenhuma tarefa registrada.</td></tr>`;
    return;
  }
  missions.forEach((m) => {
    const tr = document.createElement("tr");
    const statusColor = m.status === "COMPLETED" ? "var(--success)" : m.status === "FAILED" ? "var(--danger)" : m.status === "RUNNING" ? "var(--accent)" : m.status === "AWAITING_APPROVAL" ? "var(--amber)" : "var(--text-muted)";
    tr.innerHTML = `
      <td style="font-family:monospace;font-size:0.75rem">${m.id}</td>
      <td style="font-size:0.8rem">${m.goal}</td>
      <td style="font-size:0.75rem;color:${statusColor};font-weight:700">${m.status}</td>
      <td style="font-size:0.75rem">${m.criteria.length}</td>
      <td style="font-size:0.75rem;color:var(--text-muted)">${new Date(m.created).toLocaleString("pt-BR",{hour12:false})}</td>
      <td style="font-size:0.75rem">
        ${m.status === "RUNNING" ? `<button class="btn-danger" style="padding:4px 8px;font-size:0.7rem" onclick="window.__luckyApp?.cancelTask('${m.id}')">Cancelar</button>` : ""}
        ${m.status === "PENDING" ? `<button class="btn-primary" style="padding:4px 8px;font-size:0.7rem" onclick="window.__luckyApp?.executeTask('${m.id}')">Executar</button>` : ""}
        ${m.status === "AWAITING_APPROVAL" ? `<button class="btn-success" style="padding:4px 8px;font-size:0.7rem" onclick="window.__luckyApp?.completeTask('${m.id}')">Concluir</button>` : ""}
      </td>
    `;
    body.appendChild(tr);
  });
}

function setupTaskForm() {
  const btn = document.getElementById("btn-create-task");
  const input = document.getElementById("new-task-goal");
  if (!btn || !input) return;
  btn.onclick = async () => {
    const goal = input.value.trim();
    if (!goal) return;
    try {
      await api.createMission(goal);
      input.value = "";
      addToast("Tarefa criada.");
      loadTasks();
    } catch (error) {
      addToast(`Erro: ${error.message}`, "error");
    }
  };
  input.addEventListener("keypress", (e) => { if (e.key === "Enter") btn.click(); });
}

window.__luckyApp = window.__luckyApp || {};
Object.assign(window.__luckyApp, {
  cancelTask: async (id) => {
    if (!confirm("Cancelar esta tarefa?")) return;
    try { await api.cancelMission(id); addToast("Tarefa cancelada."); loadTasks(); } catch (e) { addToast(`Erro: ${e.message}`, "error"); }
  },
  executeTask: async (id) => {
    if (!confirm("Executar esta tarefa? Isso pode acionar o agente autônomo.")) return;
    try { await api.executeMission(id); addToast("Tarefa em execução."); loadTasks(); } catch (e) { addToast(`Erro: ${e.message}`, "error"); }
  },
  completeTask: async (id) => {
    if (!confirm("Concluir esta tarefa manualmente?")) return;
    try { await api.completeMission(id); addToast("Tarefa concluída."); loadTasks(); } catch (e) { addToast(`Erro: ${e.message}`, "error"); }
  },
});

// ------------------------------------------------------------------
// View: Monitoring
// ------------------------------------------------------------------
async function loadMonitoring() {
  try {
    const metrics = await api.getSystemMetrics();
    state.systemMetrics = metrics;
    renderMonitoring(metrics);
  } catch (error) {
    console.error("Monitoring error:", error);
  }
}

function renderMonitoring(m) {
  if (!m) return;
  const cpu = m.cpu;
  const cpuEl = document.getElementById("mon-cpu");
  const cpuFill = document.getElementById("mon-cpu-fill");
  const cpuCores = document.getElementById("mon-cpu-cores");
  if (cpuEl) cpuEl.textContent = `${cpu.percent} %`;
  if (cpuFill) cpuFill.style.width = `${cpu.percent}%`;
  if (cpuCores) cpuCores.textContent = cpu.cores;

  const mem = m.memory;
  const ramEl = document.getElementById("mon-ram");
  const ramFill = document.getElementById("mon-ram-fill");
  const ramDetail = document.getElementById("mon-ram-detail");
  if (ramEl) ramEl.textContent = `${mem.percent} %`;
  if (ramFill) ramFill.style.width = `${mem.percent}%`;
  if (ramDetail) ramDetail.textContent = formatBytes(mem.used) + " / " + formatBytes(mem.total);

  const rssEl = document.getElementById("mon-rss");
  const heapUsedEl = document.getElementById("mon-heap-used");
  const heapTotalEl = document.getElementById("mon-heap-total");
  const pidEl = document.getElementById("mon-pid");
  const uptimeEl = document.getElementById("mon-uptime");
  const nodeEl = document.getElementById("mon-node");
  const platformEl = document.getElementById("mon-platform");
  if (rssEl) rssEl.textContent = formatBytes(mem.process.rss);
  if (heapUsedEl) heapUsedEl.textContent = formatBytes(mem.process.heapUsed);
  if (heapTotalEl) heapTotalEl.textContent = formatBytes(mem.process.heapTotal);
  if (pidEl) pidEl.textContent = m.platform.pid;
  if (uptimeEl) uptimeEl.textContent = formatUptime(m.platform.uptime);
  if (nodeEl) nodeEl.textContent = m.platform.nodeVersion;
  if (platformEl) platformEl.textContent = `${m.platform.platform} ${m.platform.arch}`;
}

function formatBytes(bytes) {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
}

function formatUptime(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  return `${h}h ${m}m ${s}s`;
}

// ------------------------------------------------------------------
// View: Terminal
// ------------------------------------------------------------------
async function loadTerminal() {
  try {
    const logs = await api.listTerminalLogs(100);
    renderTerminalLogs(logs.logs || []);
  } catch (error) {
    console.error("Terminal error:", error);
  }
  setupTerminalControls();
}

function renderTerminalLogs(logs) {
  const body = document.getElementById("terminal-body");
  if (!body) return;
  body.innerHTML = "";
  if (!logs.length) {
    body.innerHTML = '<div class="terminal-line" style="color:var(--text-muted)">Nenhum log disponível.</div>';
    return;
  }
  [...logs].reverse().forEach((e) => {
    const div = document.createElement("div");
    div.className = "terminal-line";
    const time = new Date(e.ts).toLocaleTimeString("pt-BR", { hour12: false });
    const isError = (e.kind || "").includes("error") || (e.kind || "").includes("exception");
    div.style.color = isError ? "var(--danger)" : "var(--text-muted)";
    div.textContent = `[${time}] [${e.kind}] ${e.summary}`;
    body.appendChild(div);
  });
  body.scrollTop = body.scrollHeight;
}

function setupTerminalControls() {
  const btnRefresh = document.getElementById("btn-refresh-logs");
  const btnVerify = document.getElementById("btn-verify-audit");
  if (btnRefresh) btnRefresh.onclick = async () => {
    try {
      const logs = await api.listTerminalLogs(100);
      renderTerminalLogs(logs.logs || []);
      addToast("Logs atualizados.");
    } catch (e) { addToast(`Erro: ${e.message}`, "error"); }
  };
  if (btnVerify) btnVerify.onclick = async () => {
    try {
      const res = await api.verifyAudit();
      addToast(res.ok ? "Auditoria íntegra." : "Auditoria COM PROBLEMAS!", res.ok ? "" : "error");
    } catch (e) { addToast(`Erro: ${e.message}`, "error"); }
  };
}

// ------------------------------------------------------------------
// View: Settings
// ------------------------------------------------------------------
async function loadSettings() {
  try {
    const settings = await api.getSettings();
    state.settings = settings;
    renderSettings(settings);
  } catch (error) {
    console.error("Settings error:", error);
  }
  setupSettingsForm();
}

function renderSettings(s) {
  const theme = document.getElementById("setting-theme");
  const accent = document.getElementById("setting-accent");
  const anim = document.getElementById("setting-animations");
  const prov = document.getElementById("setting-provider");
  const model = document.getElementById("setting-model");
  const baseurl = document.getElementById("setting-baseurl");
  const timeout = document.getElementById("setting-session-timeout");
  const approval = document.getElementById("setting-require-approval");
  const sandbox = document.getElementById("setting-sandbox");
  const version = document.getElementById("setting-version");
  const mode = document.getElementById("setting-mode");
  const node = document.getElementById("setting-node");

  if (theme) theme.value = s.appearance?.theme || "dark";
  if (accent) accent.value = s.appearance?.accentColor || "#00f3ff";
  if (anim) anim.value = s.appearance?.animations !== false ? "Ativadas" : "Desativadas";
  if (prov) prov.value = s.ai?.provider || "none";
  if (model) model.value = s.ai?.model || "qwen2.5:7b";
  if (baseurl) baseurl.value = s.ai?.baseUrl || "";
  if (timeout) timeout.value = s.security?.sessionTimeoutMinutes ?? 240;
  if (approval) approval.value = s.security?.requireApproval !== false ? "Sim" : "Não";
  if (sandbox) sandbox.value = s.security?.sandboxEnabled !== false ? "Habilitado" : "Desabilitado";
  if (version) version.textContent = s.system?.version || "0.4.0";
  if (mode) mode.textContent = s.system?.mode || "ask";
  if (node) node.textContent = s.system?.nodeVersion || "—";
}

function setupSettingsForm() {
  const btn = document.getElementById("btn-save-settings");
  if (!btn) return;
  btn.onclick = async () => {
    const updates = {
      appearance: {
        theme: document.getElementById("setting-theme").value,
        accentColor: document.getElementById("setting-accent").value,
        animations: document.getElementById("setting-animations").value === "Ativadas",
      },
      ai: {
        provider: document.getElementById("setting-provider").value,
        model: document.getElementById("setting-model").value,
        baseUrl: document.getElementById("setting-baseurl").value,
      },
      security: {
        sessionTimeoutMinutes: Number(document.getElementById("setting-session-timeout").value) || 240,
        requireApproval: document.getElementById("setting-require-approval").value === "Sim",
        sandboxEnabled: document.getElementById("setting-sandbox").value === "Habilitado",
      },
    };
    for (const [cat, value] of Object.entries(updates)) {
      try {
        await api.putSettingsCategory(cat, value);
      } catch (error) {
        addToast(`Erro ao salvar ${cat}: ${error.message}`, "error");
        return;
      }
    }
    addToast("Configurações salvas.");
    document.documentElement.style.setProperty("--accent", updates.appearance.accentColor);
  };
}

// ------------------------------------------------------------------
// System status rendering
// ------------------------------------------------------------------
function renderSystemStatusText(status) {
  if (!els.statusText) return;
  if (!status) {
    els.statusText.textContent = "Desconhecido";
    return;
  }
  const ok = status.audit?.ok !== false;
  els.statusText.textContent = ok ? "Sistema operacional" : "Problemas detectados";
  els.statusText.style.color = ok ? "var(--success)" : "var(--danger)";
}

function renderSystemStatus(label, connected) {
  // placeholder para atualizações futuras
}

// ------------------------------------------------------------------
// Toast notifications
// ------------------------------------------------------------------
let toastContainer = null;
function addToast(message, type = "info") {
  if (!toastContainer) {
    toastContainer = document.createElement("div");
    toastContainer.style.position = "fixed";
    toastContainer.style.bottom = "20px";
    toastContainer.style.right = "20px";
    toastContainer.style.zIndex = "1000";
    toastContainer.style.display = "flex";
    toastContainer.style.flexDirection = "column";
    toastContainer.style.gap = "8px";
    document.body.appendChild(toastContainer);
  }
  const div = document.createElement("div");
  div.style.padding = "10px 16px";
  div.style.borderRadius = "8px";
  div.style.color = "#001a1f";
  div.style.fontSize = "0.85rem";
  div.style.fontWeight = "600";
  div.style.boxShadow = "0 4px 16px rgba(0,0,0,0.5)";
  div.style.border = "1px solid var(--glass-border)";
  div.style.background = type === "error" ? "var(--danger-glow)" : type === "success" ? "var(--success-glow)" : "var(--accent-glow)";
  div.textContent = message;
  toastContainer.appendChild(div);
  setTimeout(() => { div.style.opacity = "0"; div.style.transition = "opacity 0.3s"; setTimeout(() => div.remove(), 300); }, 4000);
}

// ------------------------------------------------------------------
// PWA Installation
// ------------------------------------------------------------------
let deferredPrompt = null;

function initPWAInstall() {
  // Cria o elemento de prompt de instalação
  const installBar = document.createElement("div");
  installBar.id = "install-prompt";
  installBar.className = "install-prompt";
  installBar.innerHTML = `
    <span>📱 Instalar Lucky Command Center</span>
    <button id="install-pwa-btn">Instalar</button>
    <button id="install-pwa-dismiss">✕</button>
  `;
  document.body.appendChild(installBar);

  const btnInstall = document.getElementById("install-pwa-btn");
  const btnDismiss = document.getElementById("install-pwa-dismiss");

  btnDismiss.onclick = () => {
    installBar.style.display = "none";
  };

  btnInstall.onclick = async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === "accepted") {
      installBar.style.display = "none";
      addToast("Lucky Command Center instalado com sucesso!");
    }
    deferredPrompt = null;
  };

  // Escuta o evento beforeinstallprompt
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredPrompt = e;
    // Mostra o prompt após um pequeno atraso
    setTimeout(() => {
      if (deferredPrompt && !window.matchMedia('(display-mode: standalone)').matches) {
        installBar.style.display = "block";
      }
    }, 3000);
  });

  // Esconde o prompt se já estiver instalado em modo standalone
  if (window.matchMedia('(display-mode: standalone)').matches) {
    installBar.style.display = "none";
  }
}

// ------------------------------------------------------------------
// Iniciar
// ------------------------------------------------------------------
init();
initPWAInstall();
setupSSEListeners();
