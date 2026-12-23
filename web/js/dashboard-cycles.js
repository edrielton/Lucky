/**
 * Lucky Command Center — Dashboard de Ciclos (frontend)
 *
 * Conecta a view Evolution Center com as APIs REST de ciclos e eventos SSE.
 * Funcionalidades:
 * - Listar ciclos (filtrável por estado)
 * - Ver detalhes de um ciclo
 * - Aprovar publicação (ciclos em AWAITING_PUBLICATION_APPROVAL)
 * - Atualizações em tempo real via SSE
 * - Métricas resumidas no dashboard
 */

import { api } from "./api.js";

// ---------------------------------------------------------------------------
// Elementos DOM
// ---------------------------------------------------------------------------

const cyclesTableBody = document.querySelector("#evolution-cycles-body");
const evolutionStatus = document.querySelector("#evolution-status");
const approvalList = document.querySelector("#approval-list");
const approvalEmpty = document.querySelector(".approval-empty");
const activityList = document.querySelector("#activity-list");
const statAudit = document.querySelector("#stat-audit");
const btnApproveEvolution = document.querySelector("#btn-approve-evolution");
const btnRejectEvolution = document.querySelector("#btn-reject-evolution");
const btnStopEvolution = document.querySelector("#btn-stop-evolution");
const btnRefreshCycles = document.querySelector("#btn-refresh-cycles");

// Estado local
let cycles = [];
let selectedCycleId = null;
let refreshInterval = null;

// ---------------------------------------------------------------------------
// Contador animado para métricas
// ---------------------------------------------------------------------------

function animateValue(element, start, end, duration = 700) {
  if (!element) return;
  const startTime = performance.now();
  const diff = end - start;

  function step(now) {
    const progress = Math.min((now - startTime) / duration, 1);
    const value = Math.floor(start + diff * progress);
    element.textContent = value;
    if (progress < 1) {
      requestAnimationFrame(step);
    } else {
      element.classList.add("metric-pulse");
      setTimeout(() => element.classList.remove("metric-pulse"), 400);
    }
  }
  requestAnimationFrame(step);
}

// ---------------------------------------------------------------------------
// Inicialização
// ---------------------------------------------------------------------------

export async function initDashboardCycles() {
  // Carregar ciclos iniciais
  await loadCycles();

  // Configurar listeners de botões
  if (btnApproveEvolution) {
    btnApproveEvolution.addEventListener("click", () => approveSelectedPublication());
  }
  if (btnRejectEvolution) {
    btnRejectEvolution.addEventListener("click", () => rejectSelectedCycle());
  }
  if (btnStopEvolution) {
    btnStopEvolution.addEventListener("click", () => stopActiveCycle());
  }
  if (btnRefreshCycles) {
    btnRefreshCycles.addEventListener("click", () => loadCycles());
  }

  // Conectar SSE para atualizações em tempo real
  connectSSE();

  // Recarregar ciclos periodicamente (fallback se SSE falhar)
  refreshInterval = setInterval(loadCycles, 30_000);
}

// Limpar intervalo ao sair da página
window.addEventListener("beforeunload", () => {
  if (refreshInterval) clearInterval(refreshInterval);
  disconnectSSE();
});

// ---------------------------------------------------------------------------
// Carregamento de ciclos
// ---------------------------------------------------------------------------

async function loadCycles() {
  try {
    const data = await api.listCycles();
    cycles = data.cycles ?? [];
    renderCyclesTable(cycles);
    updateDashboardMetrics(cycles);
    updateApprovalList(cycles);
  } catch (error) {
    console.error("Falha ao carregar ciclos:", error);
  }
}

function renderCyclesTable(list) {
  if (!cyclesTableBody) return;
  cyclesTableBody.replaceChildren();

  if (list.length === 0) {
    const row = document.createElement("tr");
    row.innerHTML = `<td colspan="5" class="empty">Nenhum ciclo encontrado.</td>`;
    cyclesTableBody.appendChild(row);
    return;
  }

  for (const cycle of list) {
    const row = document.createElement("tr");
    row.className = "cycle-row";
    row.style.animationDelay = `${list.indexOf(cycle) * 0.06}s`;
    const stateClass = `state-${cycle.state.toLowerCase()}`;
    row.innerHTML = `
      <td><code>${cycle.id}</code></td>
      <td>${cycle.type}</td>
      <td><span class="badge state-badge ${stateClass}">${cycle.state}</span></td>
      <td title="${cycle.objective}">${truncate(cycle.objective, 60)}</td>
      <td>${formatDate(cycle.createdAt)}</td>
    `;
    row.addEventListener("click", () => selectCycle(cycle.id));
    cyclesTableBody.appendChild(row);
    // Dispara reflow para a animação funcionar
    row.offsetHeight;
    row.classList.add("row-enter");
  }
}

function selectCycle(id) {
  selectedCycleId = id;
  // Destacar linha selecionada
  const rows = cyclesTableBody.querySelectorAll("tr");
  for (const row of rows) {
    row.classList.toggle("selected", row.querySelector("code")?.textContent === id);
  }

  // Atualizar painel de status do ciclo ativo
  const cycle = cycles.find((c) => c.id === id);
  if (!cycle) return;

  if (evolutionStatus) {
    evolutionStatus.innerHTML = `
      <div class="cycle-detail"><span class="detail-key">ID</span><span class="detail-value">${cycle.id}</span></div>
      <div class="cycle-detail"><span class="detail-key">Tipo</span><span class="detail-value">${cycle.type}</span></div>
      <div class="cycle-detail"><span class="detail-key">Estado</span><span class="detail-value state-badge state-${cycle.state.toLowerCase()}">${cycle.state}</span></div>
      <div class="cycle-detail"><span class="detail-key">Objetivo</span><span class="detail-value">${cycle.objective}</span></div>
      <div class="cycle-detail"><span class="detail-key">Tentativa</span><span class="detail-value">${cycle.attempt ?? 0}</span></div>
      ${cycle.proposalHash ? `<div class="cycle-detail"><span class="detail-key">Proposta</span><span class="detail-value">${cycle.proposalHash.slice(0, 12)}</span></div>` : ""}
      ${cycle.finalHash ? `<div class="cycle-detail"><span class="detail-key">Hash Final</span><span class="detail-value">${cycle.finalHash.slice(0, 12)}</span></div>` : ""}
    `;
  }

  // Habilitar/desabilitar botões de ação com base no estado
  const canApprovePublication = cycle.state === "AWAITING_PUBLICATION_APPROVAL";
  if (btnApproveEvolution) {
    btnApproveEvolution.disabled = !canApprovePublication;
    btnApproveEvolution.textContent = canApprovePublication
      ? "✅ Aprovar Publicação"
      : "Aguardando estado de publicação";
  }
}

// ---------------------------------------------------------------------------
// Ações de ciclo
// ---------------------------------------------------------------------------

async function approveSelectedPublication() {
  if (!selectedCycleId) return;

  // Estado de loading no botão
  if (btnApproveEvolution) {
    btnApproveEvolution.disabled = true;
    btnApproveEvolution.innerHTML = `
      <span style="display:flex;align-items:center;gap:6px;">
        <span style="display:inline-block;width:14px;height:14px;border:2px solid rgba(255,255,255,0.3);border-top-color:var(--accent);border-radius:50%;animation:spin-slow 0.8s linear infinite;"></span>
        Aprovando…
      </span>
    `;
  }

  try {
    const result = await api.approvePublication(selectedCycleId);
    if (result.ok) {
      const cycle = cycles.find((c) => c.id === selectedCycleId);
      if (cycle) cycle.state = "PUBLICATING";
      renderCyclesTable(cycles);
      updateApprovalList(cycles);
      selectCycle(selectedCycleId);
      showToast("Publicação aprovada — ciclo transicionou para PUBLICATING", "success");
    }
  } catch (error) {
    showToast(`Erro ao aprovar publicação: ${error.message}`, "error");
  } finally {
    // Restaura o botão
    if (btnApproveEvolution) {
      btnApproveEvolution.disabled = false;
      const cycle = cycles.find((c) => c.id === selectedCycleId);
      const canApprove = cycle?.state === "AWAITING_PUBLICATION_APPROVAL";
      btnApproveEvolution.textContent = canApprove ? "✅ Aprovar Publicação" : "Aguardando estado de publicação";
    }
  }
}

async function rejectSelectedCycle() {
  if (!selectedCycleId) return;
  if (!confirm("Deseja cancelar este ciclo?")) return;
  try {
    await api.cancelCycle(selectedCycleId);
    await loadCycles();
    showToast("Ciclo cancelado.");
  } catch (error) {
    showToast(`Erro ao cancelar ciclo: ${error.message}`, "error");
  }
}

async function stopActiveCycle() {
  try {
    await api.stopEvolution();
    await loadCycles();
    showToast("Evolução interrompida.");
  } catch (error) {
    showToast(`Erro ao interromper: ${error.message}`, "error");
  }
}

// ---------------------------------------------------------------------------
// SSE — atualizações em tempo real
// ---------------------------------------------------------------------------

function connectSSE() {
  const token = getSessionTokenFromStorage();
  if (!token) return;

  const sse = new EventSource(`/api/v1/events?token=${encodeURIComponent(token)}`);

  sse.onopen = () => {
    updateSystemStatus("conectado");
  };

  sse.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      handleSSEEvent(msg.type, msg.payload);
    } catch {
      // Ignorar mensagens malformadas
    }
  };

  sse.onerror = () => {
    sse.close();
    updateSystemStatus("desconectado");
    setTimeout(connectSSE, 5000);
  };

  window.__luckySSE = sse;
}

function disconnectSSE() {
  const sse = window.__luckySSE;
  if (sse) { sse.close(); window.__luckySSE = null; }
}

function handleSSEEvent(type, payload) {
  switch (type) {
    case "cycle:created":
    case "cycle:transitioned":
    case "cycle:cancelled":
    case "cycle:approve_publication":
      loadCycles(); // Recarregar lista
      addActivity(payload);
      break;
    case "evolution:started":
    case "evolution:completed":
    case "evolution:failed":
      loadCycles();
      break;
    case "notificacao_enviada":
      addActivity({ tipo: "notificacao", ...payload });
      break;
    default:
      // Outros eventos são ignorados silenciosamente
  }
}

function addActivity(event) {
  if (!activityList) return;
  const empty = activityList.querySelector(".activity-empty");
  if (empty) empty.remove();

  const item = document.createElement("div");
  item.className = "activity-item";
  const time = new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  item.innerHTML = `<span class="activity-time">${time}</span> <span class="activity-text">${formatActivityText(event)}</span>`;
  activityList.insertBefore(item, activityList.firstChild);

  // Manter no máximo 10 itens
  const items = activityList.querySelectorAll(".activity-item");
  if (items.length > 10) items[items.length - 1].remove();
}

function formatActivityText(event) {
  if (event.cycleId) {
    return `Ciclo ${event.cycleId.slice(0, 8)}: ${event.fromState ?? "—"} → ${event.toState ?? "—"}`;
  }
  if (event.titulo) return `Notificação: ${event.titulo}`;
  return JSON.stringify(event);
}

// ---------------------------------------------------------------------------
// Métricas e listas
// ---------------------------------------------------------------------------

function updateDashboardMetrics(list) {
  if (statAudit) {
    const current = Number(statAudit.textContent || 0);
    animateValue(statAudit, current, list.length, 600);
  }
}

function updateApprovalList(list) {
  if (!approvalList || !approvalEmpty) return;

  const pending = list.filter((c) => c.state === "AWAITING_PUBLICATION_APPROVAL");
  approvalList.replaceChildren();

  if (pending.length === 0) {
    approvalEmpty.style.display = "block";
    return;
  }
  approvalEmpty.style.display = "none";

  for (const cycle of pending) {
    const item = document.createElement("div");
    item.className = "approval-item";
    item.innerHTML = `
      <div class="approval-info">
        <div class="approval-id">${cycle.id.slice(0, 8)}</div>
        <div class="approval-objective" title="${cycle.objective}">${truncate(cycle.objective, 40)}</div>
      </div>
      <button class="btn-success approve-btn" data-id="${cycle.id}">Aprovar</button>
    `;
    item.querySelector(".approve-btn").addEventListener("click", () => {
      selectedCycleId = cycle.id;
      approveSelectedPublication();
    });
    approvalList.appendChild(item);
  }
}

// ---------------------------------------------------------------------------
// Utilitários
// ---------------------------------------------------------------------------

function getSessionTokenFromStorage() {
  return localStorage.getItem("lucky_web_token") || null;
}

function updateSystemStatus(status) {
  const dot = document.querySelector("#system-status .status-dot");
  const text = document.querySelector("#status-text");
  if (!dot || !text) return;
  const ok = status === "conectado";
  dot.className = `status-dot ${ok ? "ok" : "warn"}`;
  text.textContent = ok ? "Conectado" : "Desconectado (reconectando...)";
}

function truncate(text, max) {
  if (!text) return "";
  return text.length > max ? text.slice(0, max) + "…" : text;
}

function formatDate(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit", month: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  });
}

function showToast(message, type = "info") {
  const toast = document.createElement("div");
  toast.className = `toast toast-${type}`;
  toast.textContent = message;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 4000);
}

// ---------------------------------------------------------------------------
// Configuração rápida de provedor NVIDIA (compatível com OpenAI)
// Quando o usuário seleciona "nvidia", preenche automaticamente provedor
// como 'openai' e baseUrl da NVIDIA.
function setupNvidiaShortcut() {
  const providerSelect = document.querySelector("#setting-provider");
  const modelInput = document.querySelector("#setting-model");
  const baseUrlInput = document.querySelector("#setting-baseurl");
  if (!providerSelect || !modelInput || !baseUrlInput) return;

  providerSelect.addEventListener("change", async () => {
    if (providerSelect.value !== "nvidia") return;

    // A API da NVIDIA é compatível com OpenAI
    providerSelect.value = "openai";
    modelInput.value = modelInput.value || "nvidia/llama-3.1-nemotron-70b-instruct";
    baseUrlInput.value = baseUrlInput.value || "https://integrate.api.nvidia.com/v1";

    try {
      await api.putSettingsCategory("ai", {
        provider: "openai",
        model: modelInput.value,
        baseUrl: baseUrlInput.value,
      });
      showToast("Provedor NVIDIA configurado (compatível OpenAI). Defina LUCKY_API_KEY com sua chave da NVIDIA.");
    } catch (error) {
      showToast(`Erro ao salvar configuração NVIDIA: ${error.message}`, "error");
    }
  });
}

// Inicializar atalho NVIDIA quando o DOM estiver pronto
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", setupNvidiaShortcut);
} else {
  setupNvidiaShortcut();
}

// Exportar para uso global (window) caso necessário
window.initDashboardCycles = initDashboardCycles;
window.disconnectSSE = disconnectSSE;
