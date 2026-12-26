/**
 * Lucky Command Center — Aplicação Principal (Frontend)
 *
 * Responsabilidades:
 * - Autenticação (login com token de acesso, sessão httpOnly via cookie)
 * - Navegação entre views (sidebar)
 * - Carregamento de dados do sistema (status, health, versão)
 * - Relógio e status de conexão no topbar
 * - SSE unificado (tempo real) para todo o aplicativo
 * - Inicialização de cada view quando ativada
 * - Toast notifications
 * - Gráficos com Canvas (zero dependências)
 */

import { api } from "./api.js";

// ============================================================================
// Elementos DOM
// ============================================================================

const appEl = document.getElementById("app");
const sidebarEl = document.getElementById("sidebar");
const btnMenu = document.getElementById("btn-menu");
const navItems = document.querySelectorAll(".nav-item");
const views = document.querySelectorAll(".view");
const pageTitleEl = document.getElementById("page-title");
const clockEl = document.getElementById("clock");
const statusDotEl = document.querySelector(".pill-dot");
const statusTextEl = document.getElementById("system-text");

// Estado local
let isAuthenticated = true;
let currentView = "dashboard";
let monitoringInterval = null;
let terminalInterval = null;
let agentPollingInterval = null;
let langgraphPollingInterval = null;


function showApp() {
  renderView(currentView);
}

// ============================================================================
// Navegação entre views
// ============================================================================

function renderView(viewId) {
  currentView = viewId;

  // Atualizar nav items
  for (const item of navItems) {
    const isActive = item.dataset.view === viewId;
    item.classList.toggle("active", isActive);
    item.setAttribute("aria-current", isActive ? "page" : "false");
  }

  // Atualizar views
  for (const view of views) {
    const isActive = view.id === `view-${viewId}`;
    view.classList.toggle("active", isActive);
    view.classList.toggle("hidden", !isActive);
  }

  // Atualizar título da página
  const labels = {
    dashboard: "Centro de Comando",
    agent: "Agente Autônomo",
    langgraph: "LangGraph Fluxos",
    evolution: "Evolution Center",
    security: "Security Center",
    tasks: "Task Center",
    monitoring: "System Monitoring",
    terminal: "Terminal e Logs",
    settings: "Settings",
  };
  if (pageTitleEl) pageTitleEl.textContent = labels[viewId] ?? viewId;

  // Fechar sidebar em mobile
  if (sidebarEl) sidebarEl.classList.remove("open");
  if (btnMenu) btnMenu.setAttribute("aria-expanded", "false");

  // Inicializar view específica
  initView(viewId);
}

function initView(viewId) {
  switch (viewId) {
    case "dashboard": initDashboardView(); break;
    case "intelligence": initIntelligenceView(); break;
    case "agent": initAgentView(); break;
    case "langgraph": initLangGraphView(); break;
    case "evolution": initEvolutionView(); break;
    case "security": initSecurityView(); break;
    case "tasks": initTasksView(); break;
    case "monitoring": initMonitoringView(); break;
    case "terminal": initTerminalView(); break;
    case "settings": initSettingsView(); break;
    default: break;
  }
}

function setupNavigation() {
  for (const item of navItems) {
    item.addEventListener("click", () => {
      const viewId = item.dataset.view;
      if (viewId) renderView(viewId);
    });
  }

  if (btnMenu && sidebarEl) {
    btnMenu.addEventListener("click", () => {
      const isOpen = sidebarEl.classList.toggle("open");
      btnMenu.setAttribute("aria-expanded", String(isOpen));
    });
  }

  // Fechar sidebar ao clicar em uma view (mobile)
  document.addEventListener("click", (e) => {
    if (window.innerWidth <= 900 && sidebarEl && sidebarEl.classList.contains("open")) {
      if (!sidebarEl.contains(e.target) && !btnMenu.contains(e.target)) {
        sidebarEl.classList.remove("open");
        btnMenu.setAttribute("aria-expanded", "false");
      }
    }
  });
}

// ============================================================================
// Relógio e status do sistema
// ============================================================================

function startClock() {
  function tick() {
    const now = new Date();
    if (clockEl) clockEl.textContent = now.toLocaleTimeString("pt-BR", {
      hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
  }
  tick();
  setInterval(tick, 1000);
}

async function refreshSystemStatus() {
  try {
    const [status, health, version] = await Promise.all([
      api.getSystemStatus().catch(() => null),
      api.getSystemHealth().catch(() => null),
      api.getSystemVersion().catch(() => null),
    ]);

    if (status) {
      const verEl = document.getElementById("stat-version");
      if (verEl && status.version) verEl.textContent = status.version;

      const modeEl = document.getElementById("stat-mode");
      if (modeEl) modeEl.textContent = status.mode ?? "—";

      const modeBadge = document.getElementById("stat-mode-badge");
      if (modeBadge) {
        modeBadge.textContent = status.mode ?? "—";
        modeBadge.className = `stat-badge ${status.mode === "auto" ? "stat-ok" : ""}`;
      }

      const provEl = document.getElementById("stat-provider");
      if (provEl) provEl.textContent = status.provider ?? "—";

      const provBadge = document.getElementById("stat-provider-badge");
      if (provBadge) {
        provBadge.textContent = status.providerConfigured ? "Configurado" : "Não configurado";
        provBadge.className = `stat-badge ${status.providerConfigured ? "stat-ok" : ""}`;
      }

      const auditEl = document.getElementById("stat-audit");
      if (auditEl) auditEl.textContent = status.audit?.count ?? "—";

      // Conexão / inteligência
      const coreLabel = document.getElementById("detail-connection");
      if (coreLabel) coreLabel.textContent = status.providerConfigured ? "Conectado" : "Não configurado";
    }

    if (health) {
      const sandboxEl = document.getElementById("health-sandbox");
      if (sandboxEl) {
        const sandboxOk = health.checks?.find((c) => c.name === "Sandbox (Docker)")?.ok;
        sandboxEl.textContent = sandboxOk ? "OK" : "Indisponível";
        sandboxEl.className = `health-pill ${sandboxOk ? "health-ok" : "health-warn"}`;
      }
      const providerEl = document.getElementById("health-provider");
      if (providerEl) {
        const providerOk = health.checks?.find((c) => c.name === "Provedor de IA")?.ok;
        providerEl.textContent = providerOk ? "OK" : "Não configurado";
        providerEl.className = `health-pill ${providerOk ? "health-ok" : "health-warn"}`;
      }
    }

    if (statusDotEl && statusTextEl) {
      statusDotEl.className = "pill-dot";
      statusDotEl.style.background = "var(--success)";
      statusDotEl.style.boxShadow = "0 0 8px var(--success)";
      statusTextEl.textContent = "Sistema online";
    }
  } catch {
    if (statusDotEl && statusTextEl) {
      statusDotEl.style.background = "var(--warn)";
      statusDotEl.style.boxShadow = "0 0 8px var(--warn)";
      statusTextEl.textContent = "Desconectado";
    }
  }
}

// ============================================================================
// Toast
// ============================================================================

function showToast(message, type = "info") {
  const container = document.getElementById("toast-container");
  if (!container) return;
  const toast = document.createElement("div");
  toast.className = `toast toast-${type}`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 4000);
}

// ============================================================================
// View: Dashboard
// ============================================================================

let activityChart = null;

async function initDashboardView() {
  // Carregar atividades recentes da auditoria
  try {
    const data = await api.listAuditEntries(10, 0);
    const activityList = document.getElementById("activity-list");
    if (activityList) {
      const empty = activityList.querySelector(".list-empty");
      if (empty) empty.remove();
      activityList.replaceChildren();
      for (const entry of (data.entries ?? []).reverse()) {
        const item = document.createElement("div");
        item.className = "activity-item";
        const time = new Date(entry.ts).toLocaleTimeString("pt-BR", {
          hour: "2-digit", minute: "2-digit",
        });
        item.innerHTML = `<span class="activity-time">${time}</span> <span class="activity-text">${escapeHtml(entry.summary)}</span>`;
        activityList.appendChild(item);
      }
    }
  } catch {
    // ignore
  }

  // Inicializar gráfico de atividade
  initActivityChart();

  const btnRefresh = document.getElementById("btn-refresh-activity");
  if (btnRefresh) {
    btnRefresh.addEventListener("click", async () => {
      btnRefresh.classList.add("rotating");
      await initDashboardView();
      btnRefresh.classList.remove("rotating");
    });
  }
}

function initActivityChart() {
  const canvas = document.getElementById("activity-chart");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");

  // Ajustar tamanho para DPR
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  canvas.width = rect.width * dpr;
  canvas.height = rect.height * dpr;
  ctx.scale(dpr, dpr);

  // Gerar dados simulados baseados em atividades reais se disponíveis
  const labels = [];
  const values = [];
  const now = Date.now();
  for (let i = 23; i >= 0; i--) {
    const h = new Date(now - i * 3600 * 1000);
    labels.push(h.getHours().toString().padStart(2, "0") + "h");
    // Valor simulado baseado na hora (mais ativo durante o dia)
    const hour = h.getHours();
    const base = hour >= 8 && hour <= 22 ? 20 + Math.sin(hour / 4) * 15 : 5 + Math.random() * 5;
    values.push(Math.round(base));
  }

  const width = rect.width;
  const height = rect.height;
  const padding = 20;
  const chartWidth = width - padding * 2;
  const chartHeight = height - padding * 2 - 24; // espaço para labels
  const maxValue = Math.max(...values, 10);

  ctx.clearRect(0, 0, width, height);

  // Gradiente para área
  const gradient = ctx.createLinearGradient(0, 0, 0, height);
  gradient.addColorStop(0, "rgba(245, 158, 11, 0.3)");
  gradient.addColorStop(1, "rgba(6, 182, 212, 0.1)");

  // Desenhar área
  ctx.beginPath();
  ctx.moveTo(padding, height - padding);
  for (let i = 0; i < values.length; i++) {
    const x = padding + (i / (values.length - 1)) * chartWidth;
    const y = height - padding - (values[i] / maxValue) * chartHeight;
    ctx.lineTo(x, y);
  }
  ctx.lineTo(width - padding, height - padding);
  ctx.closePath();
  ctx.fillStyle = gradient;
  ctx.fill();

  // Desenhar linha
  ctx.beginPath();
  ctx.moveTo(padding, height - padding);
  for (let i = 0; i < values.length; i++) {
    const x = padding + (i / (values.length - 1)) * chartWidth;
    const y = height - padding - (values[i] / maxValue) * chartHeight;
    ctx.lineTo(x, y);
  }
  ctx.strokeStyle = "var(--accent-amber)";
  ctx.lineWidth = 2;
  ctx.stroke();

  // Pontos
  for (let i = 0; i < values.length; i++) {
    const x = padding + (i / (values.length - 1)) * chartWidth;
    const y = height - padding - (values[i] / maxValue) * chartHeight;
    ctx.beginPath();
    ctx.arc(x, y, 3, 0, Math.PI * 2);
    ctx.fillStyle = "#050508";
    ctx.fill();
    ctx.strokeStyle = "var(--accent-amber)";
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // Labels do eixo X
  ctx.fillStyle = "#9CA3AF";
  ctx.font = "10px 'Space Grotesk', sans-serif";
  ctx.textAlign = "center";
  for (let i = 0; i < labels.length; i += 3) {
    const x = padding + (i / (values.length - 1)) * chartWidth;
    ctx.fillText(labels[i], x, height - padding + 16);
  }

  // Label do valor máximo
  ctx.fillStyle = "#6B7280";
  ctx.textAlign = "right";
  ctx.fillText(Math.round(maxValue), padding - 5, height - padding - chartHeight + 10);
}

function formatDate(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit", month: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  });
}

// ============================================================================
// View: Intelligence
// ============================================================================

async function initIntelligenceView() {
  try {
    const [providerInfo, status, interactions] = await Promise.all([
      api.getModelProvider().catch(() => null),
      api.getModelStatus().catch(() => null),
      api.listModelInteractions(10).catch(() => null),
    ]);

    if (providerInfo) {
      const nameEl = document.getElementById("intel-provider-name");
      if (nameEl) nameEl.textContent = providerInfo.name ?? "—";
      const typeEl = document.getElementById("intel-provider-type");
      if (typeEl) typeEl.textContent = providerInfo.type ?? "—";
      const statEl = document.getElementById("intel-provider-status");
      if (statEl) {
        statEl.textContent = providerInfo.configured ? "Configurado" : "Não configurado";
        statEl.className = `provider-status ${providerInfo.configured ? "ok" : "warn"}`;
      }
    }

    if (status) {
      const latEl = document.getElementById("intel-latency");
      if (latEl) latEl.textContent = "— ms";
      const interEl = document.getElementById("intel-interactions");
      if (interEl) interEl.textContent = status.configured ? "Disponível" : "Indisponível";
      const stEl = document.getElementById("intel-status");
      if (stEl) stEl.textContent = status.message ?? "—";
    }

    if (interactions) {
      const body = document.getElementById("intel-interactions-body");
      if (body) {
        body.replaceChildren();
        for (const it of (interactions.interactions ?? []).slice(0, 10)) {
          const tr = document.createElement("tr");
          tr.innerHTML = `
            <td>${new Date(it.ts).toLocaleString("pt-BR")}</td>
            <td>${escapeHtml(it.kind)}</td>
            <td>${escapeHtml(it.tool)}</td>
            <td>${escapeHtml(it.summary)}</td>
          `;
          body.appendChild(tr);
        }
      }
    }
  } catch {
    // ignore
  }

  const btnRefresh = document.getElementById("btn-refresh-provider");
  const btnTest = document.getElementById("btn-test-model");
  if (btnRefresh) btnRefresh.addEventListener("click", initIntelligenceView);
  if (btnTest) {
    btnTest.addEventListener("click", async () => {
      showToast("Teste de conexão requer provedor configurado.", "info");
    });
  }

  const chatInput = document.getElementById("chat-input");
  const chatSend = document.getElementById("chat-send");
  const chatMessages = document.getElementById("chat-messages");
  if (chatSend && chatInput && chatMessages) {
    async function sendChat() {
      const content = chatInput.value.trim();
      if (!content) return;
      chatInput.value = "";
      appendChatMessage("Você", content, "user");
      try {
        const res = await api.modelChat([{ role: "user", content }]);
        appendChatMessage("Lucky", res.content ?? "Sem resposta", "lucky");
      } catch (error) {
        appendChatMessage("Lucky", `Erro: ${error.message}`, "lucky error");
      }
    }
    chatSend.addEventListener("click", sendChat);
    chatInput.addEventListener("keypress", (e) => { if (e.key === "Enter") sendChat(); });
  }
}

function appendChatMessage(author, text, role) {
  const chatMessages = document.getElementById("chat-messages");
  if (!chatMessages) return;
  const div = document.createElement("div");
  div.className = `message ${role}`;
  div.textContent = `${author}: ${text}`;
  chatMessages.appendChild(div);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

// ============================================================================
// View: Agente Autônomo
// ============================================================================

async function initAgentView() {
  if (agentPollingInterval) clearInterval(agentPollingInterval);

  try {
    const status = await api.getAgentStatus?.().catch(() => null);
    renderAgentStatus(status);
  } catch {
    // ignore
  }

  const btnRun = document.getElementById("btn-agent-run");
  const btnStatus = document.getElementById("btn-agent-status");
  if (btnRun) {
    btnRun.addEventListener("click", async () => {
      const goalInput = document.getElementById("agent-goal");
      const maxStepsInput = document.getElementById("agent-max-steps");
      const goal = goalInput?.value.trim() || "";
      if (!goal) {
        showToast("Informe um objetivo para o agente.", "error");
        return;
      }
      const maxSteps = Number(maxStepsInput?.value ?? 20);
      btnRun.disabled = true;
      btnRun.textContent = "Executando…";
      try {
        const result = await api.runAgent?.({ goal, maxSteps });
        renderAgentResult(result);
        showToast(`Agente finalizado: ${result.status}`, result.status === "completed" ? "success" : "info");
        const st = await api.getAgentStatus?.().catch(() => null);
        renderAgentStatus(st);
      } catch (error) {
        showToast(`Erro ao executar agente: ${error.message}`, "error");
      } finally {
        btnRun.disabled = false;
        btnRun.textContent = "Iniciar Agente Autônomo";
      }
    });
  }
  if (btnStatus) {
    btnStatus.addEventListener("click", async () => {
      try {
        const st = await api.getAgentStatus?.().catch(() => null);
        renderAgentStatus(st);
        showToast("Status atualizado.", "info");
      } catch (error) {
        showToast(`Erro ao obter status: ${error.message}`, "error");
      }
    });
  }

  agentPollingInterval = setInterval(async () => {
    try {
      const st = await api.getAgentStatus?.().catch(() => null);
      if (st?.running) {
        renderAgentStatus(st);
      } else if (agentPollingInterval) {
        clearInterval(agentPollingInterval);
        agentPollingInterval = null;
      }
    } catch {
      // ignore
    }
  }, 5000);
}

function renderAgentStatus(status) {
  const stateEl = document.getElementById("agent-state");
  const goalEl = document.getElementById("agent-goal-display");
  const stepsEl = document.getElementById("agent-steps");
  const deniedEl = document.getElementById("agent-denied");

  if (!status) {
    if (stateEl) stateEl.textContent = "Desconhecido";
    if (goalEl) goalEl.textContent = "—";
    if (stepsEl) stepsEl.textContent = "—";
    if (deniedEl) deniedEl.textContent = "—";
    return;
  }

  if (stateEl) {
    stateEl.textContent = status.running ? "Executando" : status.result?.status ?? "Parado";
    stateEl.className = `mini-value ${status.running ? "text-success" : "text-idle"}`;
  }
  if (goalEl) goalEl.textContent = status.currentGoal ?? "—";
  if (stepsEl) stepsEl.textContent = status.result?.steps ?? "—";
  if (deniedEl) deniedEl.textContent = status.result?.denied ?? "—";
}

function renderAgentResult(result) {
  if (!result) return;

  const subtasksBody = document.getElementById("agent-subtasks");
  if (subtasksBody) {
    subtasksBody.replaceChildren();
    for (const [i, st] of (result.subTasks ?? []).entries()) {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>${i + 1}</td>
        <td>${escapeHtml(st.description)}</td>
        <td>${st.dependsOn ? st.dependsOn.join(", ") : "—"}</td>
        <td><span class="badge state-completed">Concluída</span></td>
      `;
      subtasksBody.appendChild(tr);
    }
  }

  const reflectionsEl = document.getElementById("agent-reflections");
  if (reflectionsEl) {
    const empty = reflectionsEl.querySelector(".list-empty");
    if (empty) empty.remove();
    reflectionsEl.replaceChildren();
    for (const ref of (result.reflections ?? [])) {
      const div = document.createElement("div");
      div.className = "reflection-item";
      div.textContent = ref;
      reflectionsEl.appendChild(div);
    }
    if ((result.reflections ?? []).length === 0) {
      const div = document.createElement("div");
      div.className = "list-empty";
      div.textContent = "Nenhuma reflexão registrada.";
      reflectionsEl.appendChild(div);
    }
  }

  const resultEl = document.getElementById("agent-result-final");
  if (resultEl) {
    const empty = resultEl.querySelector(".result-empty");
    if (empty) empty.remove();
    resultEl.replaceChildren();
    const div = document.createElement("div");
    div.className = `result-item result-${result.status}`;
    div.textContent = result.finalText ?? "Sem resultado.";
    resultEl.appendChild(div);
  }
}

// ============================================================================
// View: LangGraph
// ============================================================================

async function initLangGraphView() {
  if (langgraphPollingInterval) clearInterval(langgraphPollingInterval);

  // Carregar execuções ativas
  await loadLangGraphRuns();

  const btnRun = document.getElementById("btn-langgraph-run");
  const cycleIdInput = document.getElementById("langgraph-cycle-id");
  if (btnRun) {
    btnRun.addEventListener("click", async () => {
      const goalInput = document.getElementById("langgraph-goal");
      const maxStepsInput = document.getElementById("langgraph-steps");
      const goal = goalInput?.value.trim() || "";
      if (!goal) {
        showToast("Informe um objetivo para o fluxo LangGraph.", "error");
        return;
      }
      const maxSteps = Number(maxStepsInput?.value ?? 20);
      const cycleId = cycleIdInput?.value.trim() || undefined;
      btnRun.disabled = true;
      btnRun.textContent = "Executando…";
      try {
        const result = await api.runLangGraph?.({ goal, maxSteps, cycleId });
        renderLangGraphResult(result);
        showToast(`LangGraph finalizado: ${result.status}`, result.status === "completed" ? "success" : "info");
        await loadLangGraphRuns();
      } catch (error) {
        showToast(`Erro ao executar LangGraph: ${error.message}`, "error");
      } finally {
        btnRun.disabled = false;
        btnRun.textContent = "Executar Fluxo LangGraph";
      }
    });
  }

  // Polling para atualizar execuções ativas
  langgraphPollingInterval = setInterval(loadLangGraphRuns, 5000);
}

async function loadLangGraphRuns() {
  try {
    const data = await api.getLangGraphRuns?.();
    const body = document.getElementById("langgraph-runs-body");
    if (!body || !data) return;
    body.replaceChildren();
    for (const [i, run] of (data.runs ?? []).entries()) {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>${i + 1}</td>
        <td><code>${run.runId}</code></td>
        <td>${escapeHtml(run.goal)}</td>
        <td><span class="badge state-${run.status?.toLowerCase()}">${run.status}</span></td>
        <td>${new Date(run.startedAt).toLocaleString("pt-BR")}</td>
      `;
      body.appendChild(tr);
    }
  } catch {
    // ignore
  }
}

function renderLangGraphResult(result) {
  if (!result) return;

  const historyBody = document.getElementById("langgraph-history-body");
  if (historyBody) {
    historyBody.replaceChildren();
    for (const [i, h] of (result.history ?? []).entries()) {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>${i + 1}</td>
        <td>${escapeHtml(h.node)}</td>
        <td>${new Date(h.timestamp).toLocaleString("pt-BR")}</td>
      `;
      historyBody.appendChild(tr);
    }
  }

  const stateEl = document.getElementById("langgraph-state");
  const stepsEl = document.getElementById("langgraph-steps");
  const toolCallsEl = document.getElementById("langgraph-tool-calls");
  const deniedEl = document.getElementById("langgraph-denied");

  if (stateEl) {
    stateEl.textContent = result.status;
    stateEl.className = `mini-value ${result.status === "completed" ? "text-success" : result.status === "failed" ? "text-danger" : "text-idle"}`;
  }
  if (stepsEl) stepsEl.textContent = result.steps ?? "—";
  if (toolCallsEl) toolCallsEl.textContent = result.toolCalls ?? "—";
  if (deniedEl) deniedEl.textContent = result.deniedCalls ?? "—";

  const resultEl = document.getElementById("langgraph-result-box");
  if (resultEl) {
    const empty = resultEl.querySelector(".result-empty");
    if (empty) empty.remove();
    resultEl.replaceChildren();
    const div = document.createElement("div");
    div.className = `result-item result-${result.status}`;
    div.textContent = `Status: ${result.status}\nPassos: ${result.steps}\nFerramentas: ${result.toolCalls}\nNegadas: ${result.deniedCalls}\nReflexões: ${(result.reflections ?? []).join("; ") || "nenhuma"}`;
    resultEl.appendChild(div);
  }
}

// ============================================================================
// View: Evolution
// ============================================================================

async function initEvolutionView() {
  try {
    const data = await api.listCycles();
    const cycles = data.cycles ?? [];
    const body = document.getElementById("evolution-cycles-body");
    if (body) {
      body.replaceChildren();
      if (cycles.length === 0) {
        const row = document.createElement("tr");
        row.innerHTML = `<td colspan="5" class="list-empty">Nenhum ciclo encontrado.</td>`;
        body.appendChild(row);
        return;
      }
      for (const cycle of cycles) {
        const row = document.createElement("tr");
        row.className = "cycle-row";
        const stateClass = `state-${cycle.state?.toLowerCase()}`;
        row.innerHTML = `
          <td><code>${cycle.id}</code></td>
          <td>${escapeHtml(cycle.type)}</td>
          <td><span class="badge state-badge ${stateClass}">${escapeHtml(cycle.state)}</span></td>
          <td title="${escapeHtml(cycle.objective)}">${truncate(cycle.objective, 60)}</td>
          <td>${formatDate(cycle.createdAt)}</td>
        `;
        body.appendChild(row);
      }
    }
  } catch {
    // ignore
  }
}

// ============================================================================
// View: Security
// ============================================================================

async function initSecurityView() {
  try {
    const [sandbox, policies, integrity] = await Promise.all([
      api.getSecuritySandbox().catch(() => null),
      api.getSecurityPolicies().catch(() => null),
      api.getSecurityIntegrity().catch(() => null),
    ]);

    if (sandbox) {
      const el = document.getElementById("sec-sandbox-available");
      if (el) el.textContent = sandbox.available ? "Sim" : "Não";
      const el2 = document.getElementById("sec-sandbox-backend");
      if (el2) el2.textContent = sandbox.backend ?? "—";
      const el3 = document.getElementById("sec-sandbox-image");
      if (el3) el3.textContent = sandbox.image ?? "—";
    }

    if (integrity) {
      const el = document.getElementById("sec-integrity-status");
      if (el) {
        el.textContent = integrity.ok ? "OK" : "Problemas detectados";
        el.className = `sec-value ${integrity.ok ? "text-success" : "text-danger"}`;
      }
      const el2 = document.getElementById("sec-integrity-checked");
      if (el2) el2.textContent = integrity.checked ?? "—";
      const el3 = document.getElementById("sec-integrity-issues");
      if (el3) el3.textContent = integrity.issues ?? "—";
    }

    const [accessLog, criticalOps] = await Promise.all([
      api.getSecurityAccessLog(20).catch(() => null),
      api.getSecurityCriticalOps(20).catch(() => null),
    ]);

    if (accessLog) renderTable("sec-access-body", accessLog.entries, [
      (e) => new Date(e.ts).toLocaleString("pt-BR"),
      (e) => escapeHtml(e.kind),
      (e) => escapeHtml(e.tool),
      (e) => escapeHtml(e.summary),
    ]);
    if (criticalOps) renderTable("sec-critical-body", criticalOps.entries, [
      (e) => new Date(e.ts).toLocaleString("pt-BR"),
      (e) => escapeHtml(e.kind),
      (e) => escapeHtml(e.tool),
      (e) => escapeHtml(e.summary),
    ]);
  } catch {
    // ignore
  }
}

// ============================================================================
// View: Tasks
// ============================================================================

async function initTasksView() {
  try {
    const [stats, tasks] = await Promise.all([
      api.getTaskStats().catch(() => null),
      api.listMissions().catch(() => null),
    ]);

    if (stats) {
      setStat("ts-total", stats.total);
      setStat("ts-pending", stats.pending);
      setStat("ts-running", stats.running);
      setStat("ts-completed", stats.completed);
      setStat("ts-failed", stats.failed);
    }

    if (tasks) renderTasksTable(tasks.tasks);
  } catch {
    // ignore
  }

  const btnCreate = document.getElementById("btn-create-task");
  const inputGoal = document.getElementById("new-task-goal");
  if (btnCreate && inputGoal) {
    btnCreate.addEventListener("click", async () => {
      const goal = inputGoal.value.trim();
      if (!goal) return;
      try {
        await api.createMission(goal);
        inputGoal.value = "";
        initTasksView();
        showToast("Tarefa criada com sucesso.", "success");
      } catch (error) {
        showToast(`Erro ao criar tarefa: ${error.message}`, "error");
      }
    });
  }
}

function setStat(id, value) {
  const el = document.getElementById(id);
  if (el) el.textContent = value;
}

function renderTasksTable(tasks) {
  const body = document.getElementById("tasks-body");
  if (!body) return;
  body.replaceChildren();
  for (const t of tasks ?? []) {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td><code>${t.id}</code></td>
      <td>${escapeHtml(t.goal)}</td>
      <td><span class="badge state-${(t.status ?? "").toLowerCase()}">${t.status}</span></td>
      <td>${t.criteriaCount ?? 0}</td>
      <td>${t.created ? new Date(t.created).toLocaleString("pt-BR") : "—"}</td>
      <td>
        <button class="btn-outline btn-sm" onclick="window.luckyMain?.completeTask('${t.id}')">Concluir</button>
        <button class="btn-danger btn-sm" onclick="window.luckyMain?.cancelTask('${t.id}')">Cancelar</button>
      </td>
    `;
    body.appendChild(tr);
  }
}

async function completeTask(id) {
  try {
    await api.completeMission(id);
    initTasksView();
    showToast("Tarefa concluída.", "success");
  } catch (error) {
    showToast(`Erro: ${error.message}`, "error");
  }
}

async function cancelTask(id) {
  if (!confirm("Cancelar esta tarefa?")) return;
  try {
    await api.cancelMission(id);
    initTasksView();
    showToast("Tarefa cancelada.", "info");
  } catch (error) {
    showToast(`Erro: ${error.message}`, "error");
  }
}

// ============================================================================
// View: Monitoring
// ============================================================================

function initMonitoringView() {
  if (monitoringInterval) clearInterval(monitoringInterval);
  updateMonitoring();
  monitoringInterval = setInterval(updateMonitoring, 5000);
}

window.addEventListener("beforeunload", () => {
  if (monitoringInterval) clearInterval(monitoringInterval);
  if (terminalInterval) clearInterval(terminalInterval);
  if (agentPollingInterval) clearInterval(agentPollingInterval);
  if (langgraphPollingInterval) clearInterval(langgraphPollingInterval);
});

async function updateMonitoring() {
  try {
    const metrics = await api.getSystemMetrics().catch(() => null);
    if (!metrics) return;

    const cpuEl = document.getElementById("mon-cpu");
    if (cpuEl) cpuEl.textContent = `${metrics.cpu?.percent ?? 0} %`;
    const cpuFill = document.getElementById("mon-cpu-fill");
    if (cpuFill) cpuFill.style.width = `${metrics.cpu?.percent ?? 0}%`;
    const coresEl = document.getElementById("mon-cpu-cores");
    if (coresEl) coresEl.textContent = metrics.cpu?.cores ?? "—";

    const ramEl = document.getElementById("mon-ram");
    if (ramEl) ramEl.textContent = `${metrics.memory?.percent ?? 0} %`;
    const ramFill = document.getElementById("mon-ram-fill");
    if (ramFill) ramFill.style.width = `${metrics.memory?.percent ?? 0}%`;
    const ramDetail = document.getElementById("mon-ram-detail");
    if (ramDetail) {
      const usedGB = (metrics.memory?.used ?? 0) / (1024 ** 3);
      const totalGB = (metrics.memory?.total ?? 0) / (1024 ** 3);
      ramDetail.textContent = `${usedGB.toFixed(1)} GB / ${totalGB.toFixed(1)} GB`;
    }

    const rssEl = document.getElementById("mon-rss");
    if (rssEl) rssEl.textContent = formatBytes(metrics.memory?.process?.rss);
    const heapUsed = document.getElementById("mon-heap-used");
    if (heapUsed) heapUsed.textContent = formatBytes(metrics.memory?.process?.heapUsed);
    const heapTotal = document.getElementById("mon-heap-total");
    if (heapTotal) heapTotal.textContent = formatBytes(metrics.memory?.process?.heapTotal);
    const pidEl = document.getElementById("mon-pid");
    if (pidEl) pidEl.textContent = metrics.platform?.pid ?? process.pid ?? "—";

    const uptimeEl = document.getElementById("mon-uptime");
    if (uptimeEl) uptimeEl.textContent = formatUptime(Math.floor(metrics.platform?.uptime ?? 0));
    const nodeEl = document.getElementById("mon-node");
    if (nodeEl) nodeEl.textContent = metrics.platform?.nodeVersion ?? "—";
    const platEl = document.getElementById("mon-platform");
    if (platEl) platEl.textContent = `${metrics.platform?.platform ?? "—"} ${metrics.platform?.arch ?? "—"}`;
  } catch {
    // ignore
  }
}

function formatBytes(bytes) {
  if (!bytes) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let size = bytes;
  let i = 0;
  while (size >= 1024 && i < units.length - 1) { size /= 1024; i++; }
  return `${size.toFixed(2)} ${units[i]}`;
}

function formatUptime(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return `${h}h ${m}m ${s}s`;
}

// ============================================================================
// View: Terminal
// ============================================================================

function initTerminalView() {
  if (terminalInterval) clearInterval(terminalInterval);
  loadTerminalLogs();
  terminalInterval = setInterval(loadTerminalLogs, 10000);
}

async function loadTerminalLogs() {
  try {
    const data = await api.listTerminalLogs(50).catch(() => null);
    const body = document.getElementById("terminal-body");
    if (!body || !data) return;
    body.replaceChildren();
    for (const log of (data.logs ?? []).reverse()) {
      const div = document.createElement("div");
      div.className = "terminal-line";
      const time = new Date(log.ts).toLocaleTimeString("pt-BR", {
        hour: "2-digit", minute: "2-digit", second: "2-digit",
      });
      div.textContent = `[${time}] [${log.kind}] ${log.tool}: ${log.summary}`;
      body.appendChild(div);
    }
    body.scrollTop = body.scrollHeight;
  } catch {
    // ignore
  }
}

const btnRefreshLogs = document.getElementById("btn-refresh-logs");
const btnVerifyAudit = document.getElementById("btn-verify-audit");
if (btnRefreshLogs) btnRefreshLogs.addEventListener("click", loadTerminalLogs);
if (btnVerifyAudit) {
  btnVerifyAudit.addEventListener("click", async () => {
    try {
      const result = await api.verifyAudit();
      showToast(result.ok ? "Auditoria verificada com sucesso." : "Auditoria com problemas.", result.ok ? "success" : "error");
    } catch (error) {
      showToast(`Erro ao verificar auditoria: ${error.message}`, "error");
    }
  });
}

// ============================================================================
// View: Settings
// ============================================================================

async function initSettingsView() {
  try {
    const settings = await api.getSettings().catch(() => null);
    if (!settings) return;

    const themeSelect = document.getElementById("setting-theme");
    if (themeSelect) themeSelect.value = settings.appearance?.theme ?? "dark";

    const accentInput = document.getElementById("setting-accent");
    if (accentInput) accentInput.value = settings.appearance?.accentColor ?? "#F59E0B";

    const animSelect = document.getElementById("setting-animations");
    if (animSelect) animSelect.value = settings.appearance?.animations ? "enabled" : "disabled";

    const providerSelect = document.getElementById("setting-provider");
    if (providerSelect) providerSelect.value = settings.ai?.provider ?? "none";

    const modelInput = document.getElementById("setting-model");
    if (modelInput) modelInput.value = settings.ai?.model ?? "";

    const baseUrlInput = document.getElementById("setting-baseurl");
    if (baseUrlInput) baseUrlInput.value = settings.ai?.baseUrl ?? "";

    const timeoutInput = document.getElementById("setting-session-timeout");
    if (timeoutInput) timeoutInput.value = settings.security?.sessionTimeoutMinutes ?? 240;

    const approvalSelect = document.getElementById("setting-require-approval");
    if (approvalSelect) approvalSelect.value = settings.security?.requireApproval ? "true" : "false";

    const sandboxSelect = document.getElementById("setting-sandbox");
    if (sandboxSelect) sandboxSelect.value = settings.security?.sandboxEnabled ? "true" : "false";

    const versionEl = document.getElementById("setting-version");
    if (versionEl) versionEl.textContent = settings.system?.version ?? "0.4.0";

    const modeEl = document.getElementById("setting-mode");
    if (modeEl) modeEl.textContent = settings.system?.mode ?? "ask";

    const nodeEl = document.getElementById("setting-node");
    if (nodeEl) nodeEl.textContent = settings.system?.nodeVersion ?? "—";
  } catch {
    // ignore
  }

  const btnSave = document.getElementById("btn-save-settings");
  if (btnSave) {
    btnSave.addEventListener("click", async () => {
      try {
        await api.putSettingsCategory("appearance", {
          theme: document.getElementById("setting-theme")?.value,
          accentColor: document.getElementById("setting-accent")?.value,
          animations: document.getElementById("setting-animations")?.value === "enabled",
        });
        await api.putSettingsCategory("ai", {
          provider: document.getElementById("setting-provider")?.value,
          model: document.getElementById("setting-model")?.value,
          baseUrl: document.getElementById("setting-baseurl")?.value,
        });
        await api.putSettingsCategory("security", {
          sessionTimeoutMinutes: Number(document.getElementById("setting-session-timeout")?.value),
          requireApproval: document.getElementById("setting-require-approval")?.value === "true",
          sandboxEnabled: document.getElementById("setting-sandbox")?.value === "true",
        });
        showToast("Configurações salvas.", "success");
      } catch (error) {
        showToast(`Erro ao salvar: ${error.message}`, "error");
      }
    });
  }
}

// ============================================================================
// Utilitários
// ============================================================================

function renderTable(tableId, rows, renderers) {
  const body = document.getElementById(tableId);
  if (!body) return;
  body.replaceChildren();
  for (const row of rows ?? []) {
    const tr = document.createElement("tr");
    const cells = renderers.map((r) => r(row));
    tr.innerHTML = cells.map((c) => `<td>${escapeHtml(String(c))}</td>`).join("");
    body.appendChild(tr);
  }
}

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}

function truncate(text, max) {
  if (!text) return "";
  return text.length > max ? text.slice(0, max) + "…" : text;
}

// ============================================================================
// SSE unificado
// ============================================================================

let sseSource = null;
let sseReconnectTimer = null;

function connectSSE() {
  disconnectSSE();
  try {
    sseSource = new EventSource("/api/v1/events");
    sseSource.onopen = () => {
      if (statusDotEl && statusTextEl) {
        statusDotEl.style.background = "var(--success)";
        statusDotEl.style.boxShadow = "0 0 8px var(--success)";
        statusTextEl.textContent = "Conectado (tempo real)";
      }
    };
    sseSource.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        handleSSEEvent(msg.type, msg.payload);
      } catch {
        // ignorar mensagens malformadas
      }
    };
    sseSource.onerror = () => {
      if (sseSource) { sseSource.close(); sseSource = null; }
      if (statusDotEl && statusTextEl) {
        statusDotEl.style.background = "var(--warn)";
        statusDotEl.style.boxShadow = "0 0 8px var(--warn)";
        statusTextEl.textContent = "Desconectado (reconectando…)";
      }
      sseReconnectTimer = setTimeout(connectSSE, 5000);
    };
  } catch {
    sseReconnectTimer = setTimeout(connectSSE, 5000);
  }
}

function disconnectSSE() {
  if (sseReconnectTimer) { clearTimeout(sseReconnectTimer); sseReconnectTimer = null; }
  if (sseSource) { sseSource.close(); sseSource = null; }
}

function handleSSEEvent(type, payload) {
  if (
    type === "cycle:created" ||
    type === "cycle:transitioned" ||
    type === "cycle:cancelled" ||
    type === "cycle:approve_publication" ||
    type === "evolution:started" ||
    type === "evolution:completed" ||
    type === "evolution:failed" ||
    type === "notificacao_enviada" ||
    type === "agent:started" ||
    type === "agent:completed" ||
    type === "agent:failed"
  ) {
    // Delegar para módulos específicos se necessário
  }

  switch (type) {
    case "mission:created":
    case "mission:updated":
    case "mission:status_changed":
      if (currentView === "tasks") initTasksView();
      break;
    case "agent:started":
    case "agent:completed":
    case "agent:failed":
      if (currentView === "agent") initAgentView();
      break;
    default:
      // ignorar
  }
}

// ============================================================================
// Inicialização
// ============================================================================

export async function initMain() {
  setupNavigation();
  startClock();

  showApp();

  connectSSE();
  refreshSystemStatus();
  setInterval(refreshSystemStatus, 30000);

  // Expor funções globais para uso em onclick inline
  window.luckyMain = {
    completeTask,
    cancelTask,
  };
}

// Iniciar quando o DOM estiver pronto
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", async () => {
    await initMain();
  });
} else {
  await initMain();
}

// Exportar para uso global
window.disconnectSSE = disconnectSSE;
window.connectSSE = connectSSE;
