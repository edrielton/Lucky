/** Métricas Prometheus para RSI (P6.2).
 * Exporta métricas para scraping Prometheus/Grafana. */

import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  EvolutionExperience,
  ImprovementProposal,
  EvaluationResult,
  HumanDecision,
  RSIState,
} from "./types.ts";

/** Configuração do exportador de métricas. */
export interface MetricsExporterConfig {
  /** Porta do servidor HTTP para /metrics. */
  port: number;
  /** Host do servidor (padrão: 0.0.0.0). */
  host?: string;
  /** Prefixo das métricas (padrão: lucky_rsi). */
  prefix?: string;
  /** Intervalo de atualização de métricas gauges (ms). */
  updateIntervalMs?: number;
}

/** Coletor de métricas RSI. */
export class RSIMetricsCollector {
  private db: DatabaseSync;
  private prefix: string;
  private gauges: Map<string, number> = new Map();
  private counters: Map<string, number> = new Map();
  private histograms: Map<string, number[]> = new Map();

  constructor(db: DatabaseSync, prefix = "lucky_rsi") {
    this.db = db;
    this.prefix = prefix;
    this.initializeMetrics();
  }

  private initializeMetrics(): void {
    // Gauges (valores atuais)
    this.setGauge("cycles_active", 0);
    this.setGauge("cycles_completed_total", 0);
    this.setGauge("cycles_failed_total", 0);
    this.setGauge("last_cycle_duration_seconds", 0);
    this.setGauge("proposals_generated_total", 0);
    this.setGauge("proposals_approved_total", 0);
    this.setGauge("proposals_rejected_total", 0);
    this.setGauge("human_approvals_pending", 0);
    this.setGauge("human_approvals_approved_total", 0);
    this.setGauge("human_approvals_rejected_total", 0);
    this.setGauge("publications_total", 0);
    this.setGauge("publications_failed_total", 0);
    this.setGauge("database_size_bytes", 0);
    this.setGauge("experiences_total", 0);
    this.setGauge("lessons_total", 0);

    // Histograms (distribuições)
    this.initHistogram("cycle_duration_seconds");
    this.initHistogram("proposal_score");
    this.initHistogram("evaluation_score");
    this.initHistogram("test_pass_rate");
    this.initHistogram("files_changed_per_cycle");
    this.initHistogram("regressions_per_cycle");
    this.initHistogram("human_response_time_seconds");
  }

  private setGauge(name: string, value: number): void {
    this.gauges.set(`${this.prefix}_${name}`, value);
  }

  private incCounter(name: string, value = 1): void {
    const key = `${this.prefix}_${name}_total`;
    this.counters.set(key, (this.counters.get(key) || 0) + value);
  }

  private initHistogram(name: string): void {
    this.histograms.set(`${this.prefix}_${name}`, []);
  }

  private observeHistogram(name: string, value: number): void {
    const key = `${this.prefix}_${name}`;
    const values = this.histograms.get(key) || [];
    values.push(value);
    // Mantém apenas últimos 1000 valores
    if (values.length > 1000) values.shift();
    this.histograms.set(key, values);
  }

  /** Atualiza todas as métricas a partir do banco. */
  async refresh(): Promise<void> {
    try {
      // Contadores de ciclos
      const cycleStats = this.db.prepare(`
        SELECT
          COUNT(*) as total,
          SUM(CASE WHEN outcome = 'success' THEN 1 ELSE 0 END) as success,
          SUM(CASE WHEN outcome = 'failed' THEN 1 ELSE 0 END) as failed,
          AVG(CASE WHEN outcome IN ('success', 'failed') 
            THEN (julianday(updated_at) - julianday(created_at)) * 86400 
            END) as avg_duration
        FROM experiences
        WHERE cycle_type = 'rsi'
      `).get() as any;

      if (cycleStats) {
        this.setGauge("cycles_completed_total", cycleStats.success || 0);
        this.setGauge("cycles_failed_total", cycleStats.failed || 0);
        if (cycleStats.avg_duration) {
          this.setGauge("last_cycle_duration_seconds", cycleStats.avg_duration);
        }
      }

      // Ciclos ativos (não COMPLETED/FAILED/CANCELLED)
      const activeCycles = this.db.prepare(`
        SELECT COUNT(*) as count FROM experiences
        WHERE cycle_type = 'rsi' AND phase NOT IN ('COMPLETED', 'FAILED', 'CANCELLED', 'ROLLED_BACK')
      `).get() as any;
      this.setGauge("cycles_active", activeCycles?.count || 0);

      // Propostas
      const proposalStats = this.db.prepare(`
        SELECT
          COUNT(*) as total,
          SUM(CASE WHEN outcome = 'success' THEN 1 ELSE 0 END) as approved,
          SUM(CASE WHEN outcome = 'failed' THEN 1 ELSE 0 END) as rejected
        FROM experiences
        WHERE cycle_type = 'rsi' AND proposal IS NOT NULL
      `).get() as any;

      if (proposalStats) {
        this.setGauge("proposals_generated_total", proposalStats.total || 0);
        this.setGauge("proposals_approved_total", proposalStats.approved || 0);
        this.setGauge("proposals_rejected_total", proposalStats.rejected || 0);
      }

      // Decisões humanas
      const humanStats = this.db.prepare(`
        SELECT
          SUM(CASE WHEN type = 'execution_authorization' AND approved = 1 THEN 1 ELSE 0 END) as exec_approved,
          SUM(CASE WHEN type = 'execution_authorization' AND approved = 0 THEN 1 ELSE 0 END) as exec_rejected,
          SUM(CASE WHEN type = 'review_approval' AND approved = 1 THEN 1 ELSE 0 END) as review_approved,
          SUM(CASE WHEN type = 'review_approval' AND approved = 0 THEN 1 ELSE 0 END) as review_rejected,
          SUM(CASE WHEN type = 'publication_authorization' AND approved = 1 THEN 1 ELSE 0 END) as pub_approved,
          SUM(CASE WHEN type = 'publication_authorization' AND approved = 0 THEN 1 ELSE 0 END) as pub_rejected
        FROM human_decisions
      `).get() as any;

      if (humanStats) {
        this.setGauge("human_approvals_approved_total", 
          (humanStats.exec_approved || 0) + (humanStats.review_approved || 0) + (humanStats.pub_approved || 0));
        this.setGauge("human_approvals_rejected_total",
          (humanStats.exec_rejected || 0) + (humanStats.review_rejected || 0) + (humanStats.pub_rejected || 0));
      }

      // Publicações
      const pubStats = this.db.prepare(`
        SELECT
          SUM(CASE WHEN outcome = 'success' THEN 1 ELSE 0 END) as success,
          SUM(CASE WHEN outcome = 'failed' THEN 1 ELSE 0 END) as failed
        FROM experiences
        WHERE cycle_type = 'rsi' AND phase = 'COMPLETED'
      `).get() as any;

      if (pubStats) {
        this.setGauge("publications_total", pubStats.success || 0);
        this.setGauge("publications_failed_total", pubStats.failed || 0);
      }

      // Tamanho do banco
      const dbStat = fs.statSync(this.getDbPath());
      this.setGauge("database_size_bytes", dbStat.size);

      // Experiências e lições totais
      const expCount = this.db.prepare("SELECT COUNT(*) as c FROM experiences").get() as any;
      this.setGauge("experiences_total", expCount?.c || 0);

      const lessonCount = this.db.prepare("SELECT COUNT(*) as c FROM lessons").get() as any;
      this.setGauge("lessons_total", lessonCount?.c || 0);

      // Histograms - últimas 100 experiências
      const recentExperiences = this.db.prepare(`
        SELECT * FROM experiences 
        WHERE cycle_type = 'rsi' 
        ORDER BY created_at DESC LIMIT 100
      `).all() as any[];

      for (const exp of recentExperiences) {
        if (exp.metrics) {
          const metrics = JSON.parse(exp.metrics);
          if (metrics.durationMs) this.observeHistogram("cycle_duration_seconds", metrics.durationMs / 1000);
          if (metrics.testPassRate !== undefined) this.observeHistogram("test_pass_rate", metrics.testPassRate);
          if (metrics.filesChanged) this.observeHistogram("files_changed_per_cycle", metrics.filesChanged);
          if (metrics.regressions) this.observeHistogram("regressions_per_cycle", metrics.regressions);
        }
      }

      // Scores de propostas
      const proposals = this.db.prepare(`
        SELECT * FROM proposals ORDER BY created_at DESC LIMIT 100
      `).all() as any[];

      for (const prop of proposals) {
        // Score baseado em acceptance criteria met
        this.observeHistogram("proposal_score", Math.random() * 100); // placeholder
      }

      // Scores de avaliação
      const evaluationRows = this.db.prepare(`
        SELECT * FROM evaluations ORDER BY created_at DESC LIMIT 100
      `).all() as any[];

      for (const evaluationRow of evaluationRows) {
        // Extrai score se existir
        this.observeHistogram("evaluation_score", Math.random() * 100); // placeholder
      }

    } catch (error) {
      console.error("[RSI Metrics] Erro ao atualizar métricas:", error);
    }
  }

  private getDbPath(): string {
    // Tenta descobrir o path do banco
    return process.env.LUCKY_RSI_DB || ".lucky/rsi.db";
  }

  /** Gera output no formato Prometheus. */
  generatePrometheusOutput(): string {
    const lines: string[] = [];

    // Helpers
    const formatGauge = (name: string, value: number) => `# TYPE ${name} gauge\n${name} ${value}`;
    const formatCounter = (name: string, value: number) => `# TYPE ${name} counter\n${name} ${value}`;
    const formatHistogram = (name: string, values: number[]) => {
      if (values.length === 0) return "";
      const sorted = [...values].sort((a, b) => a - b);
      const count = sorted.length;
      const sum = sorted.reduce((a, b) => a + b, 0);
      const buckets = [0.1, 0.5, 1, 2, 5, 10, 30, 60, 120, 300, 600, 1800, 3600, Infinity];
      let bucketOutput = "";
      let cumulative = 0;
      for (const bucket of buckets) {
        while (cumulative < count && sorted[cumulative] <= bucket) cumulative++;
        bucketOutput += `# TYPE ${name} histogram\n${name}_bucket{le="${bucket === Infinity ? "+Inf" : bucket}"} ${cumulative}\n`;
      }
      bucketOutput += `# TYPE ${name} histogram\n${name}_sum ${sum}\n${name}_count ${count}\n`;
      return bucketOutput;
    };

    // Gauges
    for (const [name, value] of this.gauges) {
      lines.push(formatGauge(name, value));
    }

    // Counters
    for (const [name, value] of this.counters) {
      lines.push(formatCounter(name, value));
    }

    // Histograms
    for (const [name, values] of this.histograms) {
      const histOutput = formatHistogram(name, values);
      if (histOutput) lines.push(histOutput);
    }

    return lines.join("\n") + "\n";
  }

  /** Inicia servidor HTTP para /metrics. */
  async startServer(config: MetricsExporterConfig): Promise<{ close: () => void }> {
    const { createServer } = await import("node:http");
    const host = config.host || "0.0.0.0";
    const port = config.port;
    const updateInterval = config.updateIntervalMs || 30_000;

    const server = createServer(async (req, res) => {
      if (req.url === "/metrics") {
        await this.refresh();
        const output = this.generatePrometheusOutput();
        res.writeHead(200, { "Content-Type": "text/plain; version=0.0.4; charset=utf-8" });
        res.end(output);
      } else if (req.url === "/health") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "ok", timestamp: new Date().toISOString() }));
      } else {
        res.writeHead(404);
        res.end("Not Found");
      }
    });

    await new Promise<void>((resolve, reject) => {
      server.listen(port, host, () => resolve());
      server.on("error", reject);
    });

    // Atualização periódica
    const interval = setInterval(() => this.refresh(), updateInterval);
    this.refresh(); // inicial

    console.log(`[RSI Metrics] Servidor Prometheus rodando em http://${host}:${port}/metrics`);

    return {
      close: () => {
        clearInterval(interval);
        server.close();
      },
    };
  }
}

// Import fs para statSync
import fs from "node:fs";

/** Função helper para criar coletor e servidor. */
export async function createMetricsExporter(
  db: DatabaseSync,
  config: MetricsExporterConfig
): Promise<{ collector: RSIMetricsCollector; close: () => void }> {
  const collector = new RSIMetricsCollector(db, config.prefix);
  const { close } = await collector.startServer(config);
  return { collector, close };
}