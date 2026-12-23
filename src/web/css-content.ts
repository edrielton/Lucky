/**
 * Lucky Command Center — CSS embutido
 * Conteúdo do style.css injetado diretamente para evitar problemas de cache
 */

export const CSS_CONTENT = `
/* ==========================================================================
   Lucky Command Center — Estilo Profissional e Animado
   Tema escuro, glassmorphism, gradientes ciano/roxo, animações suaves
   ========================================================================== */

:root {
  color-scheme: dark;
  font: 16px/1.5 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  background: #050a0e;
  color: #e5e7eb;

  --accent: #00f3ff;
  --accent-glow: rgba(0, 243, 255, 0.35);
  --accent-soft: rgba(0, 243, 255, 0.12);
  --secondary: #a78bfa;
  --secondary-glow: rgba(167, 139, 250, 0.3);
  --success: #34d399;
  --warn: #fbbf24;
  --danger: #f87171;

  --panel: rgba(17, 24, 39, 0.7);
  --panel-border: rgba(255, 255, 255, 0.06);
  --panel-hover: rgba(255, 255, 255, 0.04);
  --glass: rgba(255, 255, 255, 0.03);
  --glass-border: rgba(255, 255, 255, 0.08);

  --shadow-sm: 0 1px 3px rgba(0, 0, 0, 0.3);
  --shadow: 0 8px 32px rgba(0, 0, 0, 0.4);
  --shadow-glow: 0 0 40px var(--accent-glow);

  --radius: 14px;
  --radius-sm: 8px;
  --transition: 0.35s cubic-bezier(0.4, 0, 0.2, 1);
  --transition-fast: 0.18s cubic-bezier(0.4, 0, 0.2, 1);
}

* { box-sizing: border-box; }

html { scroll-behavior: smooth; }

body {
  margin: 0;
  min-width: 320px;
  min-height: 100vh;
  background:
    radial-gradient(circle at 15% 20%, rgba(0, 243, 255, 0.08) 0%, transparent 45%),
    radial-gradient(circle at 85% 80%, rgba(167, 139, 250, 0.06) 0%, transparent 45%),
    linear-gradient(180deg, #050a0e 0%, #081018 100%);
  color: #e5e7eb;
  overflow-x: hidden;
}

body::before {
  content: "";
  position: fixed;
  inset: 0;
  background-image:
    radial-gradient(2px 2px at 20px 30px, rgba(0, 243, 255, 0.4), transparent),
    radial-gradient(2px 2px at 40px 70px, rgba(167, 139, 250, 0.3), transparent),
    radial-gradient(1px 1px at 90px 40px, rgba(255, 255, 255, 0.3), transparent),
    radial-gradient(2px 2px at 160px 120px, rgba(0, 243, 255, 0.2), transparent);
  background-repeat: repeat;
  background-size: 200px 200px, 250px 250px, 180px 180px, 300px 300px;
  z-index: -1;
  animation: float-bg 60s linear infinite;
}

@keyframes float-bg {
  from { transform: translate(0, 0); }
  to { transform: translate(200px, 200px); }
}

::-webkit-scrollbar { width: 8px; height: 8px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.08); border-radius: 4px; }
::-webkit-scrollbar-thumb:hover { background: rgba(255,255,255,0.15); }

.hidden { display: none !important; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; }

@keyframes fadeInUp {
  from { opacity: 0; transform: translateY(20px); }
  to { opacity: 1; transform: translateY(0); }
}

@keyframes fadeIn {
  from { opacity: 0; }
  to { opacity: 1; }
}

@keyframes pulse-glow {
  0%, 100% { box-shadow: 0 0 0 rgba(0, 243, 255, 0); }
  50% { box-shadow: 0 0 20px var(--accent-glow); }
}

@keyframes spin-slow {
  to { transform: rotate(360deg); }
}

@keyframes slideInLeft {
  from { opacity: 0; transform: translateX(-15px); }
  to { opacity: 1; transform: translateX(0); }
}

@keyframes shimmer {
  0% { background-position: -200% 0; }
  100% { background-position: 200% 0; }
}

.view, .card, .page-header, .stat-item {
  animation-fill-mode: both;
}

.view { animation: fadeInUp 0.5s var(--transition) both; }
.card { animation: fadeInUp 0.45s var(--transition) both; }

.app {
  display: flex;
  height: 100vh;
  overflow: hidden;
}

.sidebar {
  width: 260px;
  flex-shrink: 0;
  background: var(--panel);
  backdrop-filter: blur(20px);
  border-right: 1px solid var(--panel-border);
  display: flex;
  flex-direction: column;
  z-index: 50;
  animation: slideInLeft 0.5s var(--transition) both;
}

.sidebar-brand {
  height: 56px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 0 16px;
  border-bottom: 1px solid var(--panel-border);
  background: linear-gradient(135deg, var(--accent-soft), var(--secondary-glow));
}

.lucky-logo {
  font-size: 1.5rem;
  font-weight: 800;
  letter-spacing: -0.5px;
  background: linear-gradient(to right, #fff, var(--accent), var(--secondary));
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  filter: drop-shadow(0 0 8px var(--accent-glow));
}

.brand-text {
  font-size: 0.85rem;
  font-weight: 600;
  color: #9ca3af;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}

.sidebar-divider {
  height: 1px;
  background: var(--panel-border);
  margin: 8px 0;
  opacity: 0.6;
}

.sidebar-nav {
  list-style: none;
  padding: 0;
  margin: 0;
  overflow-y: auto;
  flex: 1;
}

.nav-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 16px;
  color: #9ca3af;
  text-decoration: none;
  font-size: 0.9rem;
  font-weight: 500;
  border-left: 3px solid transparent;
  transition: all var(--transition-fast);
  cursor: pointer;
}

.nav-item:hover, .nav-item.active {
  background: var(--glass);
  color: #fff;
  border-left-color: var(--accent);
  transform: translateX(4px);
}

.nav-item.active {
  background: var(--accent-soft);
  color: var(--accent);
}

.nav-icon {
  font-size: 1.1rem;
  width: 20px;
  text-align: center;
}

.sidebar-user {
  padding: 16px;
  border-top: 1px solid var(--panel-border);
  background: rgba(0, 0, 0, 0.2);
  display: flex;
  align-items: center;
  gap: 12px;
}

.user-avatar {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: linear-gradient(135deg, var(--accent), var(--secondary));
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 700;
  font-size: 0.85rem;
  box-shadow: var(--shadow-glow);
}

.user-info { flex: 1; min-width: 0; }

.user-name {
  font-size: 0.85rem;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.user-status {
  font-size: 0.72rem;
  color: #9ca3af;
  display: flex;
  align-items: center;
  gap: 6px;
}

.status-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--success);
  box-shadow: 0 0 8px var(--success);
  animation: pulse-glow 2.5s infinite;
}

.main-content {
  flex: 1;
  overflow-y: auto;
  padding: 24px;
  position: relative;
}

.main-content::before {
  content: "";
  position: absolute;
  top: 0; left: 0; right: 0; bottom: 0;
  background:
    linear-gradient(135deg, rgba(0, 243, 255, 0.03) 0%, transparent 30%),
    linear-gradient(-135deg, rgba(167, 139, 250, 0.02) 0%, transparent 30%);
  pointer-events: none;
}

.skip-link {
  position: absolute;
  top: -9999px;
  left: -9999px;
}

.topbar {
  height: 56px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 8px;
  background: var(--panel);
  backdrop-filter: blur(20px);
  border-bottom: 1px solid var(--panel-border);
  position: sticky;
  top: 0;
  z-index: 40;
  animation: fadeInDown 0.4s var(--transition) both;
}

@keyframes fadeInDown {
  from { opacity: 0; transform: translateY(-10px); }
  to { opacity: 1; transform: translateY(0); }
}

.topbar-left { display: flex; align-items: center; gap: 12px; }

.btn-icon {
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background: var(--glass);
  border: 1px solid var(--glass-border);
  color: #e5e7eb;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 1.1rem;
  transition: all var(--transition-fast);
}

.btn-icon:hover {
  background: var(--panel-hover);
  border-color: var(--accent);
  color: var(--accent);
}

.topbar h1 {
  font-size: 1.15rem;
  font-weight: 700;
  letter-spacing: -0.5px;
  margin: 0;
  background: linear-gradient(to right, #fff, var(--accent));
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
}

.topbar-right { display: flex; align-items: center; gap: 16px; }

.grid { display: grid; gap: 16px; margin-top: 20px; }
.grid-dashboard { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.grid-2 { grid-template-columns: 1fr 1fr; }
.grid-3 { grid-template-columns: 1fr 1fr 1fr; }

.card {
  background: var(--panel);
  backdrop-filter: blur(16px);
  border: 1px solid var(--panel-border);
  border-radius: var(--radius);
  overflow: hidden;
  transition: all var(--transition);
  position: relative;
}

.card::before {
  content: "";
  position: absolute;
  top: 0; left: 0; right: 0; height: 1px;
  background: linear-gradient(90deg, transparent, var(--accent), transparent);
  opacity: 0;
  transition: opacity var(--transition);
}

.card:hover {
  border-color: rgba(255, 255, 255, 0.12);
  transform: translateY(-4px);
  box-shadow: var(--shadow);
}

.card:hover::before { opacity: 1; }

.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 18px;
  border-bottom: 1px solid var(--panel-border);
  background: rgba(0, 0, 0, 0.2);
}

.card-header .badge { font-size: 0.72rem; padding: 4px 10px; }

.card-subtitle {
  font-size: 0.78rem;
  color: #9ca3af;
  margin-left: 10px;
}

.card > div:not(.card-header) { padding: 16px 18px; }

.col-span-1 { grid-column: span 1; }
.col-span-2 { grid-column: span 2; }
.full-width { width: 100%; }

.summary-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 12px;
  margin-top: 12px;
}

.stat-item {
  background: var(--glass);
  border: 1px solid var(--glass-border);
  border-radius: 10px;
  padding: 14px;
  transition: all var(--transition-fast);
  position: relative;
  overflow: hidden;
}

.stat-item:hover {
  background: var(--panel-hover);
  border-color: var(--accent);
  transform: translateY(-2px);
}

.stat-value {
  font-size: 1.75rem;
  font-weight: 800;
  letter-spacing: -1px;
  background: linear-gradient(to right, #fff, var(--accent));
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  line-height: 1;
}

.stat-label {
  font-size: 0.72rem;
  color: #9ca3af;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  margin-top: 6px;
}

.stat-item::after {
  content: "";
  position: absolute;
  top: 0; left: 0; right: 0; bottom: 0;
  background: linear-gradient(135deg, var(--accent-soft), transparent);
  opacity: 0;
  transition: opacity var(--transition);
}

.stat-item:hover::after { opacity: 1; }

.intelligence-core {
  position: relative;
  width: 140px;
  height: 140px;
  margin: 16px auto;
}

.core-ring {
  position: absolute;
  inset: 0;
  border: 3px solid rgba(0, 243, 255, 0.15);
  border-radius: 50%;
  border-top-color: var(--accent);
  animation: spin-slow 1.4s linear infinite;
}

.core-pulse {
  position: absolute;
  inset: -8px;
  border: 2px solid rgba(167, 139, 250, 0.25);
  border-radius: 50%;
  animation: pulse-glow 3s infinite;
}

.core-label {
  text-align: center;
  font-size: 0.82rem;
  color: var(--accent);
  font-weight: 600;
  margin-top: 12px;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.intelligence-details {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 8px;
}

.detail-row {
  display: flex;
  justify-content: space-between;
  font-size: 0.82rem;
}

.detail-key { color: #9ca3af; }
.detail-value { color: #e5e7eb; font-weight: 600; }

.activity-list, .approval-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 8px 0;
}

.activity-item {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  font-size: 0.85rem;
  padding: 10px 14px;
  border-radius: 10px;
  background: var(--glass);
  border: 1px solid var(--glass-border);
  animation: slideInLeft 0.35s var(--transition) both;
  transition: all var(--transition-fast);
}

.activity-item:hover {
  background: var(--panel-hover);
  border-color: var(--accent);
  transform: translateX(4px);
}

.activity-time {
  color: #6b7280;
  font-size: 0.75rem;
  min-width: 52px;
  font-variant-numeric: tabular-nums;
}

.activity-text { color: #e5e7eb; }

.activity-empty, .approval-empty, .status-empty, .task-empty {
  color: #6b7280;
  font-style: italic;
  padding: 24px;
  text-align: center;
  font-size: 0.85rem;
}

.approval-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 8px 0;
}

.approval-header {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 8px;
  padding: 0 16px;
}

.approval-header .badge {
  font-size: 0.72rem;
  padding: 4px 10px;
}

.approval-header .count {
  color: var(--warn);
  font-weight: 700;
  font-size: 0.8rem;
  background: rgba(245, 158, 11, 0.15);
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid rgba(245, 158, 11, 0.25);
}

.approval-item {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 14px 18px;
  border-radius: 14px;
  background: rgba(245, 158, 11, 0.05);
  border: 1px solid rgba(245, 158, 11, 0.15);
  animation: fadeInUp 0.4s var(--transition) both;
  transition: all var(--transition-fast);
  position: relative;
  overflow: hidden;
  backdrop-filter: blur(10px);
}

.approval-item::before {
  content: "";
  position: absolute;
  top: 0; left: 0; bottom: 0; width: 3px;
  background: linear-gradient(180deg, var(--warn), #fbbf24);
  box-shadow: 0 0 20px rgba(245, 158, 11, 0.5);
}

.approval-item::after {
  content: "";
  position: absolute;
  top: 50%; left: 50%;
  width: 100%;
  height: 100%;
  background: radial-gradient(circle, rgba(245, 158, 11, 0.1) 0%, transparent 70%);
  transform: translate(-50%, -50%) scale(0);
  transition: transform var(--transition);
  pointer-events: none;
}

.approval-item:hover::after {
  transform: translate(-50%, -50%) scale(1);
}

.approval-item:hover {
  background: rgba(245, 158, 11, 0.12);
  border-color: rgba(245, 158, 11, 0.35);
  transform: translateY(-2px) scale(1.02);
  box-shadow: 0 8px 24px rgba(245, 158, 11, 0.15);
}

.approval-item.approve-clicked {
  opacity: 0.6;
  pointer-events: none;
}

.approval-badge {
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background: rgba(245, 158, 11, 0.15);
  border: 1px solid rgba(245, 158, 11, 0.25);
  color: var(--warn);
  font-size: 1.1rem;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  animation: pulse-glow 2.5s infinite;
}

.approval-content {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.approval-id {
  font-family: ui-monospace, SFMono-Regular, monospace;
  font-size: 0.75rem;
  color: var(--warn);
  font-weight: 800;
  letter-spacing: 0.02em;
}

.approval-objective {
  font-size: 0.85rem;
  color: #e5e7eb;
  overflow: hidden;
  text-overflow: ellipsis;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  max-width: none;
}

.approval-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.btn-approve-cycle {
  background: linear-gradient(135deg, var(--warn), #f59e0b);
  color: #001a0a;
  border: none;
  border-radius: 10px;
  padding: 10px 20px;
  font-weight: 800;
  font-size: 0.85rem;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  transition: all var(--transition-fast);
  position: relative;
  overflow: hidden;
  white-space: nowrap;
}

.btn-approve-cycle:hover {
  transform: translateY(-2px);
  box-shadow: 0 0 25px rgba(245, 158, 11, 0.5);
}

.btn-approve-cycle:active { transform: translateY(0); }

.btn-approve-cycle.loading {
  pointer-events: none;
  opacity: 0.8;
}

.btn-approve-cycle .btn-spinner {
  display: inline-block;
  width: 14px;
  height: 14px;
  border: 2px solid rgba(0, 26, 10, 0.3);
  border-top-color: #001a0a;
  border-radius: 50%;
  animation: spin-slow 0.8s linear infinite;
}

.data-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.85rem;
  background: var(--glass);
  border-radius: 10px;
  overflow: hidden;
  border: 1px solid var(--glass-border);
}

.data-table th {
  text-align: left;
  padding: 10px 12px;
  border-bottom: 1px solid var(--panel-border);
  color: #9ca3af;
  font-size: 0.72rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  font-weight: 600;
  background: rgba(0, 0, 0, 0.2);
}

.data-table td {
  padding: 10px 12px;
  border-bottom: 1px solid rgba(255,255,255,0.03);
}

.data-table tr {
  cursor: pointer;
  transition: all var(--transition-fast);
  opacity: 0;
  transform: translateY(10px);
}

.data-table tr.row-enter {
  animation: fadeInUp 0.4s var(--transition) forwards;
}

.data-table tr:hover { background: rgba(255, 255, 255, 0.02); }
.data-table tr.selected { background: var(--accent-soft); border-left: 3px solid var(--accent); }
.data-table tr.empty td { color: #6b7280; font-style: italic; text-align: center; padding: 24px; }

.metric-pulse {
  animation: metricPulse 0.4s ease;
}

@keyframes metricPulse {
  0% { transform: scale(1); color: #fff; }
  50% { transform: scale(1.15); color: var(--accent); }
  100% { transform: scale(1); color: #fff; }
}

.badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 0.72rem;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  border: 1px solid transparent;
}

.badge-cyan { background: rgba(0, 243, 255, 0.15); color: var(--accent); border-color: rgba(0, 243, 255, 0.35); }
.badge-amber { background: rgba(251, 191, 36, 0.15); color: var(--warn); border-color: rgba(251, 191, 36, 0.35); }

.state-badge { font-size: 0.7rem; padding: 4px 10px; }

.state-idle { background: rgba(156,163,175,0.15); color: #9ca3af; border-color: rgba(156,163,175,0.3); }
.state-analyzing { background: rgba(59,130,246,0.15); color: #60a5fa; border-color: rgba(59,130,246,0.35); }
.state-proposing { background: rgba(168,85,247,0.15); color: #c084fc; border-color: rgba(168,85,247,0.35); }
.state-sandboxing { background: rgba(249,115,22,0.15); color: #fb923c; border-color: rgba(249,115,22,0.35); }
.state-implementing { background: rgba(244,63,94,0.15); color: #f87171; border-color: rgba(244,63,94,0.35); }
.state-testing { background: rgba(139,92,246,0.15); color: #a78bfa; border-color: rgba(139,92,246,0.35); }
.state-verifying { background: rgba(6,182,212,0.15); color: #22d3ee; border-color: rgba(6,182,212,0.35); }
.state-awaiting_execution_approval,
.state-awaiting-review-approval,
.state-awaiting-publication-approval { background: rgba(245,158,11,0.15); color: var(--warn); border-color: rgba(245,158,11,0.35); }
.state-publishing {
  background: rgba(52,211,153,0.15);
  color: var(--success);
  border-color: rgba(52,211,153,0.35);
  animation: pulse-glow 2.5s infinite;
}
.state-completed { background: rgba(34,197,94,0.2); color: #4ade80; border-color: rgba(34,197,94,0.4); }
.state-failed { background: rgba(239,68,68,0.15); color: var(--danger); border-color: rgba(239,68,68,0.35); }
.state-cancelled { background: rgba(156,163,175,0.15); color: #9ca3af; border-color: rgba(156,163,175,0.3); }
.state-qualidade_reprovada,
.state-revisao_negada,
.state-publicacao_nao_autorizada { background: rgba(239,68,68,0.15); color: var(--danger); border-color: rgba(239,68,68,0.35); }

.terminal-header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--panel-border);
  background: rgba(0,0,0,0.3);
}

.terminal-controls { display: flex; gap: 6px; }

.dot { width: 10px; height: 10px; border-radius: 50%; }

.dot.red { background: #ef4444; box-shadow: 0 0 8px #ef4444; }
.dot.yellow { background: #fbbf24; box-shadow: 0 0 8px #fbbf24; }
.dot.green { background: var(--success); box-shadow: 0 0 8px var(--success); }

.terminal-title {
  flex: 1;
  font-size: 0.8rem;
  color: #9ca3af;
  font-weight: 600;
}

.terminal-body {
  height: 300px;
  overflow-y: auto;
  padding: 12px;
  font-family: ui-monospace, SFMono-Regular, monospace;
  font-size: 0.8rem;
  background: #020406;
  border-radius: 0 0 var(--radius) var(--radius);
}

.terminal-line {
  padding: 2px 0;
  color: #e5e7eb;
  border-bottom: 1px solid rgba(255,255,255,0.03);
}

.quick-actions { display: flex; flex-direction: column; gap: 8px; }

.btn-toggle {
  width: 28px;
  height: 28px;
  border-radius: 6px;
  border: 1px solid var(--glass-border);
  background: var(--glass);
  color: #e5e7eb;
  cursor: pointer;
  font-size: 1rem;
}

.btn-toggle:hover { background: var(--panel-hover); }

.setting-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 0;
  border-bottom: 1px solid rgba(255,255,255,0.03);
}

.setting-label {
  color: #9ca3af;
  font-size: 0.82rem;
  font-weight: 500;
  min-width: 130px;
}

input, select, button {
  font: inherit;
  border-radius: 8px;
  border: 1px solid #475569;
  padding: 0.65rem 0.75rem;
  background: #0b1120;
  color: inherit;
  min-width: 0;
}

input:focus, select:focus {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
  border-color: var(--accent);
}

.toast {
  position: fixed;
  top: 20px;
  right: 20px;
  padding: 12px 20px;
  border-radius: 12px;
  color: #fff;
  font-size: 0.9rem;
  font-weight: 600;
  box-shadow: var(--shadow);
  z-index: 1000;
  animation: slideIn 0.35s var(--transition) both;
  border: 1px solid rgba(255,255,255,0.1);
  backdrop-filter: blur(12px);
}

.toast-info { background: rgba(59, 130, 246, 0.9); }
.toast-error { background: rgba(248, 113, 113, 0.9); }
.toast-success { background: rgba(52, 211, 153, 0.9); }

@keyframes slideIn {
  from { transform: translateX(120%); opacity: 0; }
  to { transform: translateX(0); opacity: 1; }
}

@media (max-width: 900px) {
  .app { flex-direction: column; }
  .sidebar {
    position: fixed;
    top: 0;
    left: 0;
    height: 100vh;
    width: 260px;
    flex-direction: column;
    overflow-x: hidden;
    overflow-y: auto;
    z-index: 60;
    transform: translateX(-100%);
    transition: transform 0.3s var(--transition);
  }
  .sidebar.open { transform: translateX(0); }
  .sidebar-brand { height: 56px; padding: 0 16px; border-bottom: 1px solid var(--panel-border); border-right: none; }
  .sidebar-nav {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 0;
    padding: 0;
    overflow-y: auto;
  }
  .nav-item {
    padding: 12px 16px;
    font-size: 0.9rem;
    white-space: nowrap;
    border-left: none;
    border-bottom: 1px solid var(--panel-border);
    border-radius: 0;
  }
  .nav-item.active { border-left-color: var(--accent); border-bottom: none; transform: none; }
  .main-content { padding: 16px; margin-top: 56px; }
  .grid-dashboard, .grid-2, .grid-3 { grid-template-columns: 1fr; }
  .summary-grid { grid-template-columns: repeat(2, 1fr); }
  .topbar { flex-wrap: wrap; gap: 10px; padding: 8px; position: sticky; top: 0; z-index: 55; }
  .topbar-right { order: 3; width: 100%; justify-content: space-between; margin-top: 8px; }
  .clock { font-size: 0.75rem; }
}

@media (min-width: 901px) {
  #menu-toggle { display: none !important; }
  .sidebar { transform: none !important; position: relative !important; }
}

@media (max-width: 600px) {
  .summary-grid { grid-template-columns: 1fr; }
  .stat-value { font-size: 1.4rem; }
  .intelligence-core { width: 110px; height: 110px; margin: 12px auto; }
  .flow-step { min-width: 90px; }
  .flow-step span { font-size: 0.65rem; }
}

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
  }
  body::before { display: none; }
}
`;
