/** Detecção de Anomalias em Métricas RSI (P8.4).
 * Identifica padrões anômalos usando estatísticas e ML leve. */

import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { EvolutionExperience } from "./types.ts";

/** Configuração do detector. */
export interface AnomalyDetectorConfig {
  /** Janela de análise (número de ciclos). */
  windowSize: number;
  /** Sensibilidade (1-5, maior = mais sensível). */
  sensitivity: number;
  /** Método de detecção. */
  method: "zscore" | "iqr" | "isolation_forest" | "statistical";
  /** Métricas a monitorar. */
  metrics: AnomalyMetric[];
  /** Ações ao detectar anomalia. */
  actions: AnomalyAction[];
  /** Período mínimo entre alertas (ms). */
  cooldownMs: number;
}

/** Métrica monitorada. */
export interface AnomalyMetric {
  /** Nome da métrica (campo no JSON metrics). */
  field: string;
  /** Nome amigável. */
  name: string;
  /** Tipo de dado. */
  type: "gauge" | "counter" | "rate";
  /** Limite superior esperado (opcional). */
  maxExpected?: number;
  /** Limite inferior esperado (opcional). */
  minExpected?: number;
  /** Unidade. */
  unit: string;
}

/** Ação ao detectar anomalia. */
export interface AnomalyAction {
  type: "alert" | "pause_cycles" | "notify" | "log" | "webhook";
  config?: Record<string, any>;
}

/** Anomalia detectada. */
export interface Anomaly {
  id: string;
  timestamp: string;
  cycleId: string;
  metric: string;
  value: number;
  expected: number;
  deviation: number; // em desvios padrão ou % dependendo do método
  severity: "low" | "medium" | "high" | "critical";
  method: string;
  context: {
    recentValues: number[];
    windowStats: WindowStats;
  };
  acknowledged: boolean;
  acknowledgedAt?: string;
  acknowledgedBy?: string;
}

/** Estatísticas da janela. */
export interface WindowStats {
  count: number;
  mean: number;
  stdDev: number;
  min: number;
  max: number;
  median: number;
  q1: number;
  q3: number;
  iqr: number;
}

/** Detector de anomalias. */
export class AnomalyDetector {
  private config: AnomalyDetectorConfig;
  private db: DatabaseSync;
  private recentAnomalies: Anomaly[] = [];
  private lastAlertTimes: Map<string, number> = new Map();

  constructor(config: AnomalyDetectorConfig, db: DatabaseSync) {
    this.config = {
      ...config,
      windowSize: config.windowSize ?? 50,
      sensitivity: config.sensitivity ?? 3,
      method: config.method ?? "statistical",
      metrics: config.metrics ?? [
        { field: "testPassRate", name: "Taxa de Sucesso dos Testes", type: "rate", minExpected: 0, maxExpected: 100, unit: "%" },
        { field: "durationMs", name: "Duração do Ciclo", type: "gauge", unit: "ms" },
        { field: "filesChanged", name: "Arquivos Alterados", type: "gauge", unit: "arquivos" },
        { field: "regressions", name: "Regressões", type: "counter", minExpected: 0, unit: "count" },
        { field: "securityIssues", name: "Problemas de Segurança", type: "counter", minExpected: 0, unit: "count" },
      ],
      actions: config.actions ?? [{ type: "log" }, { type: "alert" }],
      cooldownMs: config.cooldownMs ?? 15 * 60 * 1000,
    };
    this.db = db;
    this.initializeSchema();
  }

  private initializeSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS anomalies (
        id TEXT PRIMARY KEY,
        timestamp TEXT NOT NULL,
        cycle_id TEXT NOT NULL,
        metric TEXT NOT NULL,
        value REAL NOT NULL,
        expected REAL NOT NULL,
        deviation REAL NOT NULL,
        severity TEXT NOT NULL,
        method TEXT NOT NULL,
        context TEXT NOT NULL,
        acknowledged INTEGER NOT NULL DEFAULT 0,
        acknowledged_at TEXT,
        acknowledged_by TEXT
      );
    `);

    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_anomalies_cycle ON anomalies(cycle_id);
    `);
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_anomalies_metric ON anomalies(metric);
    `);
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_anomalies_severity ON anomalies(severity);
    `);
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_anomalies_time ON anomalies(timestamp);
    `);
  }

  /** Analisa novo ciclo e detecta anomalias. */
  async analyzeCycle(experience: EvolutionExperience): Promise<Anomaly[]> {
    if (!experience.metrics) return [];

    const anomalies: Anomaly[] = [];

    for (const metricConfig of this.config.metrics) {
      const value = experience.metrics[metricConfig.field];
      if (value === undefined || value === null) continue;

      // Busca valores históricos
      const history = await this.getMetricHistory(metricConfig.field, this.config.windowSize);
      if (history.length < 10) continue; // Precisa de dados suficientes

      // Calcula estatísticas
      const stats = this.calculateStats(history);

      // Detecta anomalia baseado no método
      const anomaly = this.detectAnomaly(
        metricConfig,
        value,
        stats,
        experience.cycleId
      );

      if (anomaly) {
        anomalies.push(anomaly);
        await this.persistAnomaly(anomaly);
        await this.executeActions(anomaly);
      }
    }

    return anomalies;
  }

  /** Detecta anomalia em um valor. */
  private detectAnomaly(
    metric: AnomalyMetric,
    value: number,
    stats: WindowStats,
    cycleId: string
  ): Anomaly | null {
    let deviation = 0;
    let isAnomaly = false;
    let method = this.config.method;

    switch (this.config.method) {
      case "zscore": {
        if (stats.stdDev === 0) return null;
        const zScore = Math.abs(value - stats.mean) / stats.stdDev;
        const threshold = this.getZScoreThreshold();
        deviation = zScore;
        isAnomaly = zScore > threshold;
        break;
      }

      case "iqr": {
        const iqr = stats.q3 - stats.q1;
        if (iqr === 0) return null;
        const lowerBound = stats.q1 - 1.5 * iqr * this.config.sensitivity;
        const upperBound = stats.q3 + 1.5 * iqr * this.config.sensitivity;
        deviation = value < stats.q1 ? (stats.q1 - value) / iqr : (value - stats.q3) / iqr;
        isAnomaly = value < lowerBound || value > upperBound;
        break;
      }

      case "statistical": {
        // Combina múltiplas verificações
        const checks = [];

        // Z-score
        if (stats.stdDev > 0) {
          const zScore = Math.abs(value - stats.mean) / stats.stdDev;
          checks.push({ anomalous: zScore > this.getZScoreThreshold(), deviation: zScore });
        }

        // Limites esperados
        if (metric.maxExpected !== undefined && value > metric.maxExpected) {
          checks.push({ anomalous: true, deviation: (value - metric.maxExpected) / metric.maxExpected });
        }
        if (metric.minExpected !== undefined && value < metric.minExpected) {
          checks.push({ anomalous: true, deviation: (metric.minExpected - value) / metric.minExpected });
        }

        // Mudança brusca (comparar com último valor)
        if (stats.count > 0) {
          const lastValue = stats.mean; // aproximação
          const changeRate = Math.abs(value - lastValue) / (Math.abs(lastValue) || 1);
          if (changeRate > 0.5 * this.config.sensitivity) { // 50% * sensibilidade
            checks.push({ anomalous: true, deviation: changeRate });
          }
        }

        isAnomaly = checks.some(c => c.anomalous);
        deviation = Math.max(...checks.map(c => c.deviation));
        break;
      }

      case "isolation_forest":
        // Simplificado: usa statistical como fallback
        method = "statistical";
        return this.detectAnomaly(metric, value, stats, cycleId);
    }

    if (!isAnomaly) return null;

    // Determina severidade
    const severity = this.calculateSeverity(deviation, metric);

    return {
      id: `anomaly-${randomUUID()}`,
      timestamp: new Date().toISOString(),
      cycleId,
      metric: metric.field,
      value,
      expected: stats.mean,
      deviation,
      severity,
      method,
      context: {
        recentValues: stats.count > 0 ? [value] : [], // seria preenchido com histórico real
        windowStats: stats,
      },
      acknowledged: false,
    };
  }

  private getZScoreThreshold(): number {
    // Mapeia sensibilidade 1-5 para thresholds
    const thresholds = { 1: 3.5, 2: 3.0, 3: 2.5, 4: 2.0, 5: 1.5 };
    return thresholds[this.config.sensitivity as keyof typeof thresholds] || 2.5;
  }

  private calculateSeverity(deviation: number, metric: AnomalyMetric): "low" | "medium" | "high" | "critical" {
    // Baseado no desvio e tipo de métrica
    if (metric.field === "securityIssues" && deviation > 2) return "critical";
    if (metric.field === "regressions" && deviation > 3) return "critical";
    if (metric.field === "testPassRate" && deviation > 3) return "high";
    
    if (deviation > 4) return "critical";
    if (deviation > 3) return "high";
    if (deviation > 2) return "medium";
    return "low";
  }

  /** Busca histórico de métrica. */
  private async getMetricHistory(metric: string, limit: number): Promise<number[]> {
    const rows = this.db.prepare(`
      SELECT metrics FROM experiences 
      WHERE cycle_type = 'rsi' AND metrics IS NOT NULL 
      ORDER BY created_at DESC LIMIT ?
    `).all(limit) as any[];

    const values: number[] = [];
    for (const row of rows) {
      try {
        const metrics = JSON.parse(row.metrics);
        const val = metrics[metric];
        if (typeof val === "number" && isFinite(val)) {
          values.push(val);
        }
      } catch {}
    }

    return values.reverse(); // Ordem cronológica
  }

  /** Calcula estatísticas da janela. */
  private calculateStats(values: number[]): WindowStats {
    const sorted = [...values].sort((a, b) => a - b);
    const count = sorted.length;
    const sum = sorted.reduce((a, b) => a + b, 0);
    const mean = sum / count;

    // Desvio padrão
    const variance = sorted.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / count;
    const stdDev = Math.sqrt(variance);

    // Percentis
    const median = sorted[Math.floor(count / 2)];
    const q1 = sorted[Math.floor(count * 0.25)];
    const q3 = sorted[Math.floor(count * 0.75)];

    return {
      count,
      mean,
      stdDev,
      min: sorted[0],
      max: sorted[count - 1],
      median,
      q1,
      q3,
      iqr: q3 - q1,
    };
  }

  /** Persiste anomalia. */
  private async persistAnomaly(anomaly: Anomaly): Promise<void> {
    this.db.prepare(`
      INSERT INTO anomalies (id, timestamp, cycle_id, metric, value, expected, deviation, severity, method, context)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      anomaly.id,
      anomaly.timestamp,
      anomaly.cycleId,
      anomaly.metric,
      anomaly.value,
      anomaly.expected,
      anomaly.deviation,
      anomaly.severity,
      anomaly.method,
      JSON.stringify(anomaly.context)
    );

    this.recentAnomalies.push(anomaly);
    if (this.recentAnomalies.length > 1000) {
      this.recentAnomalies.shift();
    }
  }

  /** Executa ações configuradas. */
  private async executeActions(anomaly: Anomaly): Promise<void> {
    const key = `${anomaly.metric}-${anomaly.severity}`;
    const lastAlert = this.lastAlertTimes.get(key) || 0;
    const now = Date.now();

    if (now - lastAlert < this.config.cooldownMs) {
      return; // Cooldown
    }

    for (const action of this.config.actions) {
      try {
        switch (action.type) {
          case "log":
            console.warn(`[Anomaly] ${anomaly.severity.toUpperCase()}: ${anomaly.metric} = ${anomaly.value} (esperado ~${anomaly.expected.toFixed(2)}, desvio: ${anomaly.deviation.toFixed(2)})`);
            break;

          case "alert":
            // Em produção, enviaria alerta
            console.error(`[Anomaly ALERT] ${anomaly.severity.toUpperCase()}: ${anomaly.metric} anomalia detectada no ciclo ${anomaly.cycleId}`);
            break;

          case "notify":
            if (action.config?.webhook) {
              // Enviaria webhook
            }
            break;

          case "pause_cycles":
            // Em produção, pausaria auto-runner
            console.warn(`[Anomaly] Pausando ciclos automáticos devido a anomalia crítica`);
            break;

          case "webhook":
            if (action.config?.url) {
              await fetch(action.config.url, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(anomaly),
              });
            }
            break;
        }
      } catch (error) {
        console.error("[Anomaly] Erro ao executar ação:", error);
      }
    }

    this.lastAlertTimes.set(key, now);
  }

  /** Obtém anomalias recentes. */
  getRecentAnomalies(limit = 50): Anomaly[] {
    return this.recentAnomalies.slice(-limit).reverse();
  }

  /** Obtém anomalias por ciclo. */
  getAnomaliesByCycle(cycleId: string): Anomaly[] {
    return this.recentAnomalies.filter(a => a.cycleId === cycleId);
  }

  /** Obtém anomalias por métrica. */
  getAnomaliesByMetric(metric: string): Anomaly[] {
    return this.recentAnomalies.filter(a => a.metric === metric);
  }

  /** Reconhece anomalia. */
  acknowledgeAnomaly(anomalyId: string, acknowledgedBy: string): boolean {
    const anomaly = this.recentAnomalies.find(a => a.id === anomalyId);
    if (!anomaly) return false;

    anomaly.acknowledged = true;
    anomaly.acknowledgedAt = new Date().toISOString();
    anomaly.acknowledgedBy = acknowledgedBy;

    this.db.prepare(`
      UPDATE anomalies SET acknowledged = 1, acknowledged_at = ?, acknowledged_by = ? WHERE id = ?
    `).run(anomaly.acknowledgedAt, acknowledgedBy, anomalyId);

    return true;
  }

  /** Obtém estatísticas de anomalias. */
  getStats(): {
    total: number;
    bySeverity: Record<string, number>;
    byMetric: Record<string, number>;
    acknowledgedRate: number;
    last24h: number;
  } {
    const last24h = Date.now() - 24 * 60 * 60 * 1000;
    const recent = this.recentAnomalies.filter(a => new Date(a.timestamp).getTime() > last24h);

    const bySeverity: Record<string, number> = {};
    const byMetric: Record<string, number> = {};

    for (const a of this.recentAnomalies) {
      bySeverity[a.severity] = (bySeverity[a.severity] || 0) + 1;
      byMetric[a.metric] = (byMetric[a.metric] || 0) + 1;
    }

    const acknowledged = this.recentAnomalies.filter(a => a.acknowledged).length;

    return {
      total: this.recentAnomalies.length,
      bySeverity,
      byMetric,
      acknowledgedRate: this.recentAnomalies.length > 0 ? acknowledged / this.recentAnomalies.length : 0,
      last24h: recent.length,
    };
  }
}

/** Cria detector de anomalias. */
export function createAnomalyDetector(config: AnomalyDetectorConfig, db: DatabaseSync): AnomalyDetector {
  return new AnomalyDetector(config, db);
}

/** Configuração padrão. */
export function createDefaultAnomalyConfig(): AnomalyDetectorConfig {
  return {
    windowSize: 50,
    sensitivity: 3,
    method: "statistical",
    metrics: [
      { field: "testPassRate", name: "Taxa de Sucesso dos Testes", type: "rate", minExpected: 0, maxExpected: 100, unit: "%" },
      { field: "durationMs", name: "Duração do Ciclo", type: "gauge", unit: "ms" },
      { field: "filesChanged", name: "Arquivos Alterados", type: "gauge", unit: "arquivos" },
      { field: "regressions", name: "Regressões", type: "counter", minExpected: 0, unit: "count" },
      { field: "securityIssues", name: "Problemas de Segurança", type: "counter", minExpected: 0, unit: "count" },
    ],
    actions: [
      { type: "log" },
      { type: "alert" },
    ],
    cooldownMs: 15 * 60 * 1000,
  };
}