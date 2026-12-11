/** Dashboard Web RSI (P6.4).
 * Interface visual para monitorar ciclos, métricas e aprovações.
 * Usa Server-Sent Events (SSE) para atualizações em tempo real. */

import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { join, extname } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { RSIEvent } from "./types.ts";

/** Cliente SSE conectado. */
interface SSEClient {
  res: ServerResponse;
  lastEventId: number;
}

/** Configuração do dashboard. */
export interface DashboardConfig {
  /** Porta do servidor HTTP. */
  port: number;
  /** Host (padrão: 0.0.0.0). */
  host?: string;
  /** Caminho para arquivos estáticos (opcional). */
  staticPath?: string;
  /** Banco de dados SQLite. */
  db: DatabaseSync;
  /** Path base do projeto. */
  projectRoot: string;
}

/** Servidor do dashboard. */
export class RSIDashboard {
  private config: DashboardConfig;
  private db: DatabaseSync;
  private server: ReturnType<typeof createServer>;
  private clients: Map<number, SSEClient> = new Map();
  private eventCounter = 0;

  constructor(config: DashboardConfig) {
    this.config = config;
    this.db = config.db;
    this.server = createServer(this.handleRequest.bind(this));
  }

  /** Notifica evento RSI para clientes conectados via SSE. */
  notifyEvent(event: RSIEvent): void {
    this.eventCounter++;
    const data = `id: ${this.eventCounter}\nevent: rsi_event\ndata: ${JSON.stringify(event)}\n\n`;
    
    for (const client of this.clients.values()) {
      try {
        client.res.write(data);
      } catch {
        // Cliente desconectado, será limpo na próxima iteração
      }
    }
  }

  /** Notifica mudança de estado do ciclo. */
  notifyCycleUpdate(cycleId: string): void {
    this.eventCounter++;
    const data = `id: ${this.eventCounter}\nevent: cycle_update\ndata: ${JSON.stringify({ cycleId, timestamp: new Date().toISOString() })}\n\n`;
    
    for (const client of this.clients.values()) {
      try {
        client.res.write(data);
      } catch {}
    }
  }

  private handleRequest(req: IncomingMessage, res: ServerResponse): void {
    const url = req.url || "/";
    
    // SSE endpoint
    if (url === "/events") {
      this.handleSSE(req, res);
      return;
    }

    // API endpoints
    if (url.startsWith("/api/")) {
      this.handleApiRequest(url, req, res);
      return;
    }

    // Static files ou SPA
    this.serveStatic(url, res);
  }

  private handleSSE(req: IncomingMessage, res: ServerResponse): void {
    // Configura headers SSE
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      "Connection": "keep-alive",
      "Access-Control-Allow-Origin": "*",
    });

    // Envia comentário inicial para manter conexão
    res.write(": connected\n\n");

    const clientId = Date.now() + Math.random();
    const client: SSEClient = { res, lastEventId: this.eventCounter };
    this.clients.set(clientId, client);

    console.log(`[Dashboard] Cliente SSE conectado. Total: ${this.clients.size}`);

    // Heartbeat a cada 30s
    const heartbeat = setInterval(() => {
      try {
        res.write(`: heartbeat\n\n`);
      } catch {
        clearInterval(heartbeat);
      }
    }, 30_000);

    req.on("close", () => {
      clearInterval(heartbeat);
      this.clients.delete(clientId);
      console.log(`[Dashboard] Cliente SSE desconectado. Total: ${this.clients.size}`);
    });
  }

  private async handleApiRequest(url: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Access-Control-Allow-Origin", "*");

    try {
      let data: any;

      if (url === "/api/status") {
        data = await this.getDashboardState();
      } else if (url === "/api/cycles") {
        data = await this.getCycles();
      } else if (url.startsWith("/api/cycles/")) {
        const cycleId = url.split("/api/cycles/")[1];
        data = await this.getCycleDetail(cycleId);
      } else if (url === "/api/metrics") {
        data = await this.getMetrics();
      } else if (url === "/api/lessons") {
        data = await this.getLessons();
      } else if (url === "/api/pending-approvals") {
        data = await this.getPendingApprovals();
      } else {
        res.writeHead(404);
        res.end(JSON.stringify({ error: "Not found" }));
        return;
      }

      res.writeHead(200);
      res.end(JSON.stringify(data));
    } catch (error) {
      res.writeHead(500);
      res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
    }
  }

  private async serveStatic(url: string, res: ServerResponse): Promise<void> {
    let filePath = url === "/" ? "/index.html" : url;
    
    if (this.config.staticPath && existsSync(join(this.config.staticPath, filePath))) {
      filePath = join(this.config.staticPath, filePath);
    } else {
      // Serve HTML embutido para SPA
      if (!url.includes(".") || url.endsWith(".html")) {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(this.getEmbeddedHTML());
        return;
      }
      res.writeHead(404);
      res.end("Not found");
      return;
    }

    const ext = extname(filePath);
    const mimeTypes: Record<string, string> = {
      ".html": "text/html",
      ".css": "text/css",
      ".js": "application/javascript",
      ".json": "application/json",
      ".png": "image/png",
      ".svg": "image/svg+xml",
      ".ico": "image/x-icon",
    };

    try {
      const content = readFileSync(filePath);
      res.writeHead(200, { "Content-Type": mimeTypes[ext] || "application/octet-stream" });
      res.end(content);
    } catch {
      res.writeHead(404);
      res.end("Not found");
    }
  }

  // ============================================================
  // API Data Methods
  // ============================================================

  private async getDashboardState(): Promise<any> {
    const [cycles, metrics, pendingApprovals, recentEvents] = await Promise.all([
      this.getCycles({ limit: 10 }),
      this.getMetrics(),
      this.getPendingApprovals(),
      this.getRecentEvents(20),
    ]);

    return {
      cycles,
      metrics,
      pendingApprovals,
      recentEvents,
      timestamp: new Date().toISOString(),
    };
  }

  private async getCycles(options: { limit?: number; offset?: number; state?: string } = {}): Promise<any[]> {
    const { limit = 50, offset = 0, state } = options;
    
    let query = "SELECT * FROM experiences WHERE cycle_type = 'rsi'";
    const params: any[] = [];
    
    if (state) {
      query += " AND phase = ?";
      params.push(state);
    }
    
    query += " ORDER BY created_at DESC LIMIT ? OFFSET ?";
    params.push(limit, offset);

    const rows = this.db.prepare(query).all(...params) as any[];
    
    return rows.map(row => ({
      id: row.id,
      cycleId: row.cycle_id,
      phase: row.phase,
      outcome: row.outcome,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      metrics: row.metrics ? JSON.parse(row.metrics) : null,
    }));
  }

  private async getCycleDetail(cycleId: string): Promise<any | null> {
    const exp = this.db.prepare("SELECT * FROM experiences WHERE cycle_id = ? AND cycle_type = 'rsi'")
      .get(cycleId) as any;
    
    if (!exp) return null;

    const [diagnostics, proposal, implementation, evaluation, humanDecisions, lessons] = await Promise.all([
      this.db.prepare("SELECT * FROM diagnostics WHERE experience_id = ?").all(exp.id),
      this.db.prepare("SELECT * FROM proposals WHERE experience_id = ?").get(exp.id),
      this.db.prepare("SELECT * FROM implementations WHERE experience_id = ?").get(exp.id),
      this.db.prepare("SELECT * FROM evaluations WHERE experience_id = ?").get(exp.id),
      this.db.prepare("SELECT * FROM human_decisions WHERE cycle_id = ?").all(cycleId),
      this.db.prepare("SELECT * FROM lessons WHERE experience_id = ?").all(exp.id),
    ]);

    return {
      experience: {
        id: String(exp.id),
        cycleId: String(exp.cycle_id),
        phase: String(exp.phase),
        outcome: String(exp.outcome),
        createdAt: String(exp.created_at),
        updatedAt: String(exp.updated_at),
        metrics: exp.metrics ? JSON.parse(String(exp.metrics)) : null,
      },
      diagnostics: diagnostics.map((d: any) => ({ ...d, evidence: JSON.parse(String(d.evidence)) })),
      proposal: proposal ? { ...proposal, risks: JSON.parse(String(proposal.risks)), acceptanceCriteria: JSON.parse(String(proposal.acceptance_criteria)), affectedFiles: JSON.parse(String(proposal.affected_files)) } : null,
      implementation: implementation ? { ...implementation, appliedFiles: JSON.parse(String(implementation.applied_files)), staticAnalysis: JSON.parse(String(implementation.static_analysis)), testResult: implementation.test_result ? JSON.parse(String(implementation.test_result)) : null } : null,
      evaluation: evaluation ? { ...evaluation, metricsComparison: JSON.parse(String(evaluation.metrics_comparison)), regressions: JSON.parse(String(evaluation.regressions)), securityAssessment: JSON.parse(String(evaluation.security_assessment)) } : null,
      humanDecisions,
      lessons,
    };
  }

  private async getMetrics(): Promise<any> {
    const stats = this.db.prepare(`
      SELECT
        COUNT(*) as total_cycles,
        SUM(CASE WHEN outcome = 'success' THEN 1 ELSE 0 END) as successful,
        SUM(CASE WHEN outcome = 'failed' THEN 1 ELSE 0 END) as failed,
        SUM(CASE WHEN outcome = 'rolled_back' THEN 1 ELSE 0 END) as rolled_back,
        AVG(CASE WHEN outcome IN ('success', 'failed') AND metrics IS NOT NULL 
          THEN JSON_EXTRACT(metrics, '$.durationMs') END) as avg_duration_ms,
        AVG(CASE WHEN metrics IS NOT NULL THEN JSON_EXTRACT(metrics, '$.testPassRate') END) as avg_test_pass_rate,
        AVG(CASE WHEN metrics IS NOT NULL THEN JSON_EXTRACT(metrics, '$.filesChanged') END) as avg_files_changed,
        SUM(CASE WHEN metrics IS NOT NULL THEN JSON_EXTRACT(metrics, '$.regressions') END) as total_regressions
      FROM experiences WHERE cycle_type = 'rsi'
    `).get() as any;

    const phaseDist = this.db.prepare(`
      SELECT phase, COUNT(*) as count FROM experiences WHERE cycle_type = 'rsi' GROUP BY phase
    `).all() as any[];

    const humanStats = this.db.prepare(`
      SELECT type, approved, COUNT(*) as count FROM human_decisions GROUP BY type, approved
    `).all() as any[];

    return {
      summary: stats,
      phaseDistribution: phaseDist,
      humanDecisions: humanStats,
      successRate: stats.total_cycles > 0 ? (stats.successful / stats.total_cycles) * 100 : 0,
    };
  }

  private async getLessons(): Promise<any[]> {
    const rows = this.db.prepare(`
      SELECT * FROM lessons ORDER BY created_at DESC LIMIT 100
    `).all() as any[];

    return rows.map(row => ({
      ...row,
      applicableComponents: JSON.parse(row.applicable_components),
    }));
  }

  private async getPendingApprovals(): Promise<any[]> {
    const states = ["HUMAN_REVIEW", "APPROVAL", "HUMAN_PUBLICATION_AUTHORIZATION"];
    const placeholders = states.map(() => "?").join(",");
    
    const rows = this.db.prepare(`
      SELECT * FROM experiences 
      WHERE cycle_type = 'rsi' AND phase IN (${placeholders})
      ORDER BY created_at DESC
    `).all(...states) as any[];

    return rows.map(row => ({
      cycleId: row.cycle_id,
      phase: row.phase,
      createdAt: row.created_at,
      proposal: row.proposal ? JSON.parse(row.proposal) : null,
    }));
  }

  private async getRecentEvents(limit: number): Promise<any[]> {
    const rows = this.db.prepare(`
      SELECT cycle_id, phase, updated_at as timestamp, outcome
      FROM experiences 
      WHERE cycle_type = 'rsi'
      ORDER BY updated_at DESC LIMIT ?
    `).all(limit) as any[];

    return rows.map(row => ({
      type: `phase_${row.phase.toLowerCase()}`,
      cycleId: row.cycle_id,
      phase: row.phase,
      timestamp: row.timestamp,
      outcome: row.outcome,
    }));
  }

  // ============================================================
  // Server Control
  // ============================================================

  /** Inicia o servidor. */
  async start(): Promise<void> {
    const host = this.config.host || "0.0.0.0";
    const port = this.config.port;

    await new Promise<void>((resolve, reject) => {
      this.server.listen(port, host, () => resolve());
      this.server.on("error", reject);
    });

    console.log(`[Dashboard] Servidor rodando em http://${host}:${port}`);
    console.log(`[Dashboard] SSE disponível em http://${host}:${port}/events`);
  }

  /** Para o servidor. */
  async stop(): Promise<void> {
    for (const client of this.clients.values()) {
      try { client.res.end(); } catch {}
    }
    this.clients.clear();

    await new Promise<void>((resolve) => {
      this.server.close(() => resolve());
    });

    console.log("[Dashboard] Servidor parado");
  }

  // ============================================================
  // HTML Embutido (SPA com SSE)
  // ============================================================

  private getEmbeddedHTML(): string {
    return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Lucky RSI Dashboard</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f5f5f5; color: #333; }
    header { background: #1a1a2e; color: white; padding: 1rem 2rem; display: flex; justify-content: space-between; align-items: center; }
    header h1 { font-size: 1.5rem; }
    .status { display: flex; gap: 1rem; align-items: center; }
    .status-indicator { width: 10px; height: 10px; border-radius: 50%; background: #4caf50; }
    .status-indicator.disconnected { background: #f44336; }
    main { padding: 2rem; max-width: 1400px; margin: 0 auto; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 1.5rem; }
    .card { background: white; border-radius: 8px; padding: 1.5rem; box-shadow: 0 2px 4px rgba(0,0,0,0.1); }
    .card h2 { font-size: 1.1rem; margin-bottom: 1rem; color: #1a1a2e; border-bottom: 1px solid #eee; padding-bottom: 0.5rem; }
    .metric { display: flex; justify-content: space-between; padding: 0.5rem 0; border-bottom: 1px solid #f0f0f0; }
    .metric:last-child { border-bottom: none; }
    .metric-label { color: #666; }
    .metric-value { font-weight: 600; }
    .metric-value.success { color: #4caf50; }
    .metric-value.warning { color: #ff9800; }
    .metric-value.error { color: #f44336; }
    .cycle-list { max-height: 400px; overflow-y: auto; }
    .cycle-item { padding: 1rem; border-bottom: 1px solid #eee; display: flex; justify-content: space-between; align-items: center; }
    .cycle-item:last-child { border-bottom: none; }
    .cycle-info { display: flex; flex-direction: column; gap: 0.25rem; }
    .cycle-id { font-family: monospace; font-size: 0.85rem; color: #666; }
    .cycle-phase { text-transform: capitalize; font-weight: 500; }
    .badge { padding: 0.25rem 0.5rem; border-radius: 4px; font-size: 0.75rem; font-weight: 600; }
    .badge-success { background: #e8f5e9; color: #2e7d32; }
    .badge-failed { background: #ffebee; color: #c62828; }
    .badge-pending { background: #fff3e0; color: #ef6c00; }
    .badge-running { background: #e3f2fd; color: #1565c0; }
    .approval-item { background: #fff8e1; border: 1px solid #ffecb3; border-radius: 4px; padding: 1rem; margin-bottom: 0.5rem; }
    .approval-phase { font-weight: 600; color: #f57f17; }
    .event-log { max-height: 300px; overflow-y: auto; font-family: monospace; font-size: 0.8rem; }
    .event-item { padding: 0.5rem; border-bottom: 1px solid #eee; display: flex; gap: 1rem; }
    .event-time { color: #999; white-space: nowrap; }
    .event-type { color: #1a1a2e; }
    .event-cycle { color: #666; }
    .lesson-item { padding: 0.75rem; border-bottom: 1px solid #eee; }
    .lesson-type { display: inline-block; padding: 0.15rem 0.4rem; border-radius: 3px; font-size: 0.7rem; font-weight: 600; margin-right: 0.5rem; }
    .lesson-success { background: #e8f5e9; color: #2e7d32; }
    .lesson-failure { background: #ffebee; color: #c62828; }
    .lesson-risk { background: #fff3e0; color: #ef6c00; }
    .loading { text-align: center; padding: 2rem; color: #999; }
    .empty { text-align: center; padding: 2rem; color: #999; }
    @media (max-width: 768px) { main { padding: 1rem; } header { padding: 1rem; } }
  </style>
</head>
<body>
  <header>
    <h1>🧠 Lucky RSI Dashboard</h1>
    <div class="status">
      <span id="connectionStatus">Conectando...</span>
      <div id="statusIndicator" class="status-indicator disconnected"></div>
    </div>
  </header>
  <main>
    <div class="grid">
      <div class="card">
        <h2>📊 Resumo</h2>
        <div id="metrics">
          <div class="metric"><span class="metric-label">Total de Ciclos</span><span id="m-total" class="metric-value">-</span></div>
          <div class="metric"><span class="metric-label">Sucessos</span><span id="m-success" class="metric-value success">-</span></div>
          <div class="metric"><span class="metric-label">Falhas</span><span id="m-failed" class="metric-value error">-</span></div>
          <div class="metric"><span class="metric-label">Rollbacks</span><span id="m-rollback" class="metric-value warning">-</span></div>
          <div class="metric"><span class="metric-label">Taxa de Sucesso</span><span id="m-rate" class="metric-value">-</span></div>
          <div class="metric"><span class="metric-label">Duração Média</span><span id="m-duration" class="metric-value">-</span></div>
          <div class="metric"><span class="metric-label">Test Pass Rate</span><span id="m-testrate" class="metric-value">-</span></div>
          <div class="metric"><span class="metric-label">Arquivos/Ciclo</span><span id="m-files" class="metric-value">-</span></div>
          <div class="metric"><span class="metric-label">Regressões Totais</span><span id="m-regressions" class="metric-value">-</span></div>
        </div>
      </div>

      <div class="card">
        <h2>⏳ Aprovações Pendentes</h2>
        <div id="pendingApprovals">
          <div class="loading">Carregando...</div>
        </div>
      </div>
    </div>

    <div class="grid" style="margin-top: 1.5rem;">
      <div class="card" style="grid-column: 1 / -1;">
        <h2>🔄 Ciclos Recentes</h2>
        <div class="cycle-list" id="cycleList">
          <div class="loading">Carregando...</div>
        </div>
      </div>
    </div>

    <div class="grid" style="margin-top: 1.5rem;">
      <div class="card">
        <h2>📝 Log de Eventos (Tempo Real)</h2>
        <div class="event-log" id="eventLog">
          <div class="loading">Aguardando eventos SSE...</div>
        </div>
      </div>

      <div class="card">
        <h2>💡 Lições Aprendidas</h2>
        <div id="lessonsList">
          <div class="loading">Carregando...</div>
        </div>
      </div>
    </div>
  </main>

  <script>
    const eventLog = document.getElementById('eventLog');
    const statusEl = document.getElementById('connectionStatus');
    const indicatorEl = document.getElementById('statusIndicator');
    let eventCount = 0;
    let evtSource = null;

    function connectSSE() {
      evtSource = new EventSource('/events');
      
      evtSource.onopen = () => {
        statusEl.textContent = 'Conectado (SSE)';
        indicatorEl.classList.remove('disconnected');
      };
      
      evtSource.onerror = () => {
        statusEl.textContent = 'Desconectado - Reconectando...';
        indicatorEl.classList.add('disconnected');
        evtSource.close();
        setTimeout(connectSSE, 3000);
      };
      
      evtSource.addEventListener('rsi_event', (e) => {
        const event = JSON.parse(e.data);
        addEvent(event);
        if (event.type === 'cycle_complete' || event.type === 'cycle_failed') {
          loadInitial();
        }
      });
      
      evtSource.addEventListener('cycle_update', (e) => {
        const data = JSON.parse(e.data);
        console.log('Cycle update:', data);
      });
    }

    async function loadInitial() {
      try {
        const res = await fetch('/api/status');
        const data = await res.json();
        renderDashboard(data);
      } catch (e) {
        console.error('Erro ao carregar dados:', e);
      }
      
      // Carrega lições
      try {
        const res = await fetch('/api/lessons');
        const lessons = await res.json();
        renderLessons(lessons);
      } catch (e) {
        console.error('Erro ao carregar lições:', e);
      }
    }

    function renderDashboard(data) {
      const m = data.metrics?.summary || {};
      setText('m-total', m.total_cycles || 0);
      setText('m-success', m.successful || 0);
      setText('m-failed', m.failed || 0);
      setText('m-rollback', m.rolled_back || 0);
      setText('m-rate', data.metrics?.successRate ? data.metrics.successRate.toFixed(1) + '%' : '0%');
      setText('m-duration', m.avg_duration_ms ? (m.avg_duration_ms / 1000).toFixed(1) + 's' : '-');
      setText('m-testrate', m.avg_test_pass_rate ? m.avg_test_pass_rate.toFixed(1) + '%' : '-');
      setText('m-files', m.avg_files_changed ? m.avg_files_changed.toFixed(1) : '-');
      setText('m-regressions', m.total_regressions || 0);

      renderApprovals(data.pendingApprovals || []);
      renderCycles(data.cycles || []);
      
      if (data.recentEvents?.length) {
        eventLog.innerHTML = '';
        eventCount = 0;
        for (const ev of data.recentEvents.slice().reverse()) {
          addEvent(ev, false);
        }
      }
    }

    function renderApprovals(approvals) {
      const container = document.getElementById('pendingApprovals');
      if (!approvals.length) {
        container.innerHTML = '<div class="empty">Nenhuma aprovação pendente</div>';
        return;
      }
      container.innerHTML = approvals.map(a => \`
        <div class="approval-item">
          <div class="approval-phase">\${a.phase.replace(/_/g, ' ')}</div>
          <div class="cycle-id">Ciclo: \${a.cycleId}</div>
          <div style="margin-top: 0.5rem; font-size: 0.85rem; color: #666;">
            \${a.proposal?.problem || 'Aguardando decisão humana...'}
          </div>
        </div>
      \`).join('');
    }

    function renderCycles(cycles) {
      const container = document.getElementById('cycleList');
      if (!cycles.length) {
        container.innerHTML = '<div class="empty">Nenhum ciclo encontrado</div>';
        return;
      }
      container.innerHTML = cycles.map(c => \`
        <div class="cycle-item">
          <div class="cycle-info">
            <span class="cycle-id">\${c.cycleId}</span>
            <span class="cycle-phase badge \${getBadgeClass(c.phase, c.outcome)}">\${c.phase} \${c.outcome ? '· ' + c.outcome : ''}</span>
          </div>
          <div style="font-size: 0.8rem; color: #999;">\${new Date(c.createdAt).toLocaleString()}</div>
        </div>
      \`).join('');
    }

    function renderLessons(lessons) {
      const container = document.getElementById('lessonsList');
      if (!lessons.length) {
        container.innerHTML = '<div class="empty">Nenhuma lição registrada</div>';
        return;
      }
      container.innerHTML = lessons.slice(0, 20).map(l => \`
        <div class="lesson-item">
          <span class="lesson-type \${getLessonTypeClass(l.type)}">\${l.type}</span>
          <span>\${l.description}</span>
          <div style="margin-top: 0.25rem; font-size: 0.75rem; color: #999;">
            \${l.applicableComponents?.join(', ') || 'N/A'} · \${new Date(l.createdAt).toLocaleDateString()}
          </div>
        </div>
      \`).join('');
    }

    function getBadgeClass(phase, outcome) {
      if (outcome === 'success') return 'badge-success';
      if (outcome === 'failed' || outcome === 'rolled_back') return 'badge-failed';
      if (phase === 'HUMAN_REVIEW' || phase === 'APPROVAL' || phase === 'HUMAN_PUBLICATION_AUTHORIZATION') return 'badge-pending';
      return 'badge-running';
    }

    function getLessonTypeClass(type) {
      if (type === 'success_pattern' || type === 'strategy_effective') return 'lesson-success';
      if (type === 'failure_pattern' || type === 'strategy_ineffective') return 'lesson-failure';
      return 'lesson-risk';
    }

    function addEvent(event, prepend = true) {
      const item = document.createElement('div');
      item.className = 'event-item';
      item.innerHTML = \`
        <span class="event-time">\${new Date(event.timestamp).toLocaleTimeString()}</span>
        <span class="event-type">\${event.type}</span>
        <span class="event-cycle">\${event.cycleId?.slice(0, 12)}</span>
      \`;
      if (prepend) {
        eventLog.insertBefore(item, eventLog.firstChild);
      } else {
        eventLog.appendChild(item);
      }
      eventCount++;
      while (eventLog.children.length > 100) {
        eventLog.removeChild(eventLog.lastChild);
      }
    }

    function setText(id, value) {
      const el = document.getElementById(id);
      if (el) el.textContent = value;
    }

    connectSSE();
    loadInitial();
  </script>
</body>
</html>`;
  }
}

/** Cria e inicia dashboard. */
export async function createDashboard(config: DashboardConfig): Promise<RSIDashboard> {
  const dashboard = new RSIDashboard(config);
  await dashboard.start();
  return dashboard;
}