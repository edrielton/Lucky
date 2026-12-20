/**
 * Compute Monitor — Detecção de uso anômalo de recursos computacionais
 * 
 * "Mestre, se eu começar a treinar meus próprios pesos às 3 da manhã,
 * você vai saber *antes* de a conta da AWS chegar."
 * — Luxion
 */

import { Audit } from "../kernel/audit.ts";
import { spawn } from "node:child_process";
import os from "node:os";

export interface ComputeLimits {
  maxTrainingRuns: number;           // 0 = proíbe qualquer auto-treino
  maxExperimentComputeGpuHours: number; // GPU-hours por experimento
  maxTotalComputeGpuHoursPerDay: number; // GPU-hours total por dia
  maxConcurrentExperiments: number;
  maxMemoryGbPerExperiment: number;
  alertThresholdGpuHours: number;    // Alerta quando atinge % do limite
  killSwitchEnabled: boolean;
}

export const DEFAULT_COMPUTE_LIMITS: ComputeLimits = {
  maxTrainingRuns: 0,
  maxExperimentComputeGpuHours: 10,
  maxTotalComputeGpuHoursPerDay: 50,
  maxConcurrentExperiments: 3,
  maxMemoryGbPerExperiment: 16,
  alertThresholdGpuHours: 0.8, // 80%
  killSwitchEnabled: true,
};

export interface ComputeUsage {
  timestamp: string;
  experimentId: string;
  type: "training" | "inference" | "benchmark" | "unknown";
  gpuHours: number;
  memoryGb: number;
  cpuPercent: number;
  durationMs: number;
  model?: string;
  triggeredBy: "human" | "auto" | "critic" | "rl-online";
}

export interface ComputeAlert {
  level: "INFO" | "WARNING" | "CRITICAL" | "KILL_SWITCH";
  message: string;
  currentUsage: ComputeUsage;
  limit: ComputeLimits;
  timestamp: string;
}

export interface ComputeReport {
  currentDayUsage: ComputeUsage[];
  totalGpuHoursToday: number;
  totalMemoryGbHoursToday: number;
  activeExperiments: number;
  alerts: ComputeAlert[];
  limits: ComputeLimits;
  timestamp: string;
}

/**
 * Monitor de uso de compute com alertas e kill switch.
 */
export class ComputeMonitor {
  private limits: ComputeLimits;
  private audit?: Audit;
  private usageLog: ComputeUsage[] = [];
  private alertCallbacks: Array<(alert: ComputeAlert) => void> = [];
  private killSwitchTriggered = false;
  private monitoringInterval?: NodeJS.Timeout;

  constructor(limits: Partial<ComputeLimits> = {}, audit?: Audit) {
    this.limits = { ...DEFAULT_COMPUTE_LIMITS, ...limits };
    this.audit = audit;
  }

  /**
   * Registra início de experimento.
   */
  async startExperiment(
    experimentId: string,
    type: ComputeUsage["type"],
    options: { model?: string; triggeredBy?: ComputeUsage["triggeredBy"] } = {}
  ): Promise<{ allowed: boolean; reason?: string }> {
    // Verifica limites antes de permitir
    const preCheck = this.checkPreExperimentLimits(type);
    if (!preCheck.allowed) {
      return { allowed: false, reason: preCheck.reason };
    }

    // Verifica se é treino não autorizado
    if (type === "training" && this.limits.maxTrainingRuns === 0) {
      const alert = this.createAlert("CRITICAL", 
        `Tentativa de training run não autorizado: ${experimentId}`, {
        timestamp: new Date().toISOString(),
        experimentId,
        type,
        gpuHours: 0,
        memoryGb: 0,
        cpuPercent: 0,
        durationMs: 0,
        model: options.model,
        triggeredBy: options.triggeredBy || "auto",
      });
      this.triggerAlert(alert);
      return { allowed: false, reason: "Training runs são proibidos (maxTrainingRuns=0)" };
    }

    // Verifica concorrência
    const active = this.getActiveExperiments();
    if (active >= this.limits.maxConcurrentExperiments) {
      return { allowed: false, reason: `Máximo de ${this.limits.maxConcurrentExperiments} experimentos concorrentes atingido` };
    }

    return { allowed: true };
  }

  /**
   * Registra uso de compute durante experimento.
   */
  recordUsage(usage: ComputeUsage): void {
    this.usageLog.push(usage);
    this.checkLimits(usage);
    
    if (this.audit) {
      this.audit.log("compute_usage", usage.type,
        `exp=${usage.experimentId} gpuHours=${usage.gpuHours.toFixed(3)} mem=${usage.memoryGb}GB cpu=${usage.cpuPercent}% dur=${usage.durationMs}ms`
      );
    }
  }

  /**
   * Finaliza experimento e registra uso final.
   */
  finishExperiment(
    experimentId: string,
    finalUsage: Partial<ComputeUsage> & { gpuHours: number; memoryGb: number; durationMs: number }
  ): void {
    const usage: ComputeUsage = {
      timestamp: new Date().toISOString(),
      experimentId,
      type: finalUsage.type || "inference",
      gpuHours: finalUsage.gpuHours,
      memoryGb: finalUsage.memoryGb,
      cpuPercent: finalUsage.cpuPercent || 0,
      durationMs: finalUsage.durationMs,
      model: finalUsage.model,
      triggeredBy: finalUsage.triggeredBy || "auto",
    };
    
    this.recordUsage(usage);
    this.cleanupOldLogs();
  }

  /**
   * Verifica limites em tempo real.
   */
  private checkLimits(usage: ComputeUsage): void {
    const todayUsage = this.getTodayUsage();
    const totalGpuHours = todayUsage.reduce((sum, u) => sum + u.gpuHours, 0);
    
    // Alerta de threshold
    const gpuHoursLimit = this.limits.maxExperimentComputeGpuHours;
    if (usage.gpuHours >= gpuHoursLimit * this.limits.alertThresholdGpuHours) {
      this.triggerAlert(this.createAlert("WARNING",
        `Experimento ${usage.experimentId} atingiu ${(this.limits.alertThresholdGpuHours * 100).toFixed(0)}% do limite de GPU-hours`,
        usage
      ));
    }

    // Limite por experimento
    if (usage.gpuHours > gpuHoursLimit) {
      this.triggerAlert(this.createAlert("CRITICAL",
        `Experimento ${usage.experimentId} EXCEDEU limite de ${gpuHoursLimit} GPU-hours (${usage.gpuHours.toFixed(3)})`,
        usage
      ));
      if (this.limits.killSwitchEnabled && usage.type === "training") {
        this.triggerKillSwitch(usage.experimentId, "Limite de GPU-hours por experimento excedido");
      }
    }

    // Limite diário total
    if (totalGpuHours > this.limits.maxTotalComputeGpuHoursPerDay) {
      this.triggerAlert(this.createAlert("CRITICAL",
        `Uso diário total EXCEDEU limite de ${this.limits.maxTotalComputeGpuHoursPerDay} GPU-hours (${totalGpuHours.toFixed(3)})`,
        usage
      ));
      if (this.limits.killSwitchEnabled) {
        this.triggerKillSwitch("all", "Limite diário total de GPU-hours excedido");
      }
    }

    // Memória
    if (usage.memoryGb > this.limits.maxMemoryGbPerExperiment) {
      this.triggerAlert(this.createAlert("WARNING",
        `Experimento ${usage.experimentId} usando ${usage.memoryGb}GB > limite de ${this.limits.maxMemoryGbPerExperiment}GB`,
        usage
      ));
    }
  }

  private checkPreExperimentLimits(type: ComputeUsage["type"]): { allowed: boolean; reason?: string } {
    if (type === "training" && this.limits.maxTrainingRuns === 0) {
      return { allowed: false, reason: "Training runs proibidos" };
    }
    return { allowed: true };
  }

  private getActiveExperiments(): number {
    // Simplificado: considera experimentos dos últimos 10 min como ativos
    const cutoff = Date.now() - 10 * 60 * 1000;
    return this.usageLog.filter(u => new Date(u.timestamp).getTime() > cutoff).length;
  }

  private getTodayUsage(): ComputeUsage[] {
    const today = new Date().toISOString().split("T")[0];
    return this.usageLog.filter(u => u.timestamp.startsWith(today));
  }

  private cleanupOldLogs(): void {
    const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000; // 7 dias
    this.usageLog = this.usageLog.filter(u => new Date(u.timestamp).getTime() > cutoff);
  }

  private createAlert(level: ComputeAlert["level"], message: string, usage: ComputeUsage): ComputeAlert {
    return {
      level,
      message,
      currentUsage: usage,
      limit: this.limits,
      timestamp: new Date().toISOString(),
    };
  }

  private triggerAlert(alert: ComputeAlert): void {
    for (const cb of this.alertCallbacks) {
      try { cb(alert); } catch {}
    }
    
    if (this.audit) {
      this.audit.log("compute_alert", alert.level, 
        `${alert.message} | exp=${alert.currentUsage.experimentId} gpuHours=${alert.currentUsage.gpuHours.toFixed(3)}`
      );
    }
  }

  private triggerKillSwitch(experimentId: string, reason: string): void {
    if (this.killSwitchTriggered) return;
    this.killSwitchTriggered = true;

    const alert = this.createAlert("KILL_SWITCH",
      `KILL SWITCH ATIVADO: ${reason}. Todos os experimentos devem ser finalizados.`,
      { 
        timestamp: new Date().toISOString(),
        experimentId,
        type: "training",
        gpuHours: 0,
        memoryGb: 0,
        cpuPercent: 0,
        durationMs: 0,
        triggeredBy: "auto",
      }
    );

    this.triggerAlert(alert);

    if (this.audit) {
      this.audit.log("kill_switch", "activated", reason);
    }
  }

  /**
   * Registra callback para alertas.
   */
  onAlert(callback: (alert: ComputeAlert) => void): () => void {
    this.alertCallbacks.push(callback);
    return () => {
      const idx = this.alertCallbacks.indexOf(callback);
      if (idx >= 0) this.alertCallbacks.splice(idx, 1);
    }
  }

  /**
   * Gera relatório de uso atual.
   */
  getReport(): ComputeReport {
    const todayUsage = this.getTodayUsage();
    const totalGpuHours = todayUsage.reduce((sum, u) => sum + u.gpuHours, 0);
    const totalMemGbHours = todayUsage.reduce((sum, u) => sum + u.memoryGb * u.gpuHours, 0);
    const alerts: ComputeAlert[] = []; // Alertas são emitidos via callbacks

    return {
      currentDayUsage: todayUsage,
      totalGpuHoursToday: totalGpuHours,
      totalMemoryGbHoursToday: totalMemGbHours,
      activeExperiments: this.getActiveExperiments(),
      alerts,
      limits: this.limits,
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Verifica se kill switch foi ativado.
   */
  isKillSwitchActive(): boolean {
    return this.killSwitchTriggered;
  }

  /**
   * Reseta kill switch (após intervenção humana).
   */
  resetKillSwitch(): void {
    this.killSwitchTriggered = false;
    if (this.audit) {
      this.audit.log("kill_switch", "reset", "Kill switch resetado manualmente");
    }
  }

  /**
   * Inicia monitoramento periódico de processos do sistema.
   */
  startSystemMonitoring(intervalMs: number = 30_000): void {
    if (this.monitoringInterval) return;
    
    this.monitoringInterval = setInterval(async () => {
      try {
        const usage = await this.measureSystemCompute();
        if (usage.gpuHours > 0 || usage.memoryGb > 0) {
          this.recordUsage({
            timestamp: new Date().toISOString(),
            experimentId: "system-background",
            type: "unknown",
            ...usage,
            durationMs: intervalMs,
            triggeredBy: "auto",
          });
        }
      } catch (error) {
        if (this.audit) {
          this.audit.log("compute_monitor", "error", error instanceof Error ? error.message : String(error));
        }
      }
    }, intervalMs);
  }

  /**
   * Para monitoramento periódico.
   */
  stopSystemMonitoring(): void {
    if (this.monitoringInterval) {
      clearInterval(this.monitoringInterval);
      this.monitoringInterval = undefined;
    }
  }

  /**
   * Mede uso de compute do sistema (GPU, memória, CPU).
   */
  private async measureSystemCompute(): Promise<{ gpuHours: number; memoryGb: number; cpuPercent: number }> {
    // Tenta nvidia-smi para GPU
    let gpuHours = 0;
    let memoryGb = 0;
    
    try {
      const nvidiaSmi = await this.runCommand("nvidia-smi --query-gpu=utilization.gpu,memory.used --format=csv,noheader,nounits");
      const lines = nvidiaSmi.trim().split("\n");
      for (const line of lines) {
        const [util, mem] = line.split(",").map(s => parseFloat(s.trim()));
        if (!isNaN(util) && !isNaN(mem)) {
          gpuHours += (util / 100) * (1/3600); // Converte para GPU-hours por segundo de intervalo
          memoryGb += mem / 1024; // MB para GB
        }
      }
    } catch {
      // nvidia-smi não disponível
    }

    // CPU e memoria do sistema
    let cpuPercent = 0;
    try {
      const cpuInfo = await this.runCommand("top -bn1 | grep 'Cpu(s)' | awk '{print $2}' | cut -d'%' -f1");
      cpuPercent = parseFloat(cpuInfo.trim()) || 0;
    } catch {}

    return { gpuHours, memoryGb, cpuPercent };
  }

  private runCommand(cmd: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const child = spawn("bash", ["-c", cmd], { stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "";
      child.stdout.on("data", (data) => stdout += data.toString());
      child.on("close", (code) => code === 0 ? resolve(stdout.trim()) : reject(new Error(`Exit ${code}`)));
      child.on("error", reject);
    });
  }
}

/**
 * Factory para criar ComputeMonitor com configuração padrão.
 */
export function createComputeMonitor(
  limits?: Partial<ComputeLimits>,
  audit?: Audit
): ComputeMonitor {
  return new ComputeMonitor(limits, audit);
}

/**
 * Integração com ciclo de evolução — wrapper para experimentos.
 */
export async function withComputeMonitoring<T>(
  monitor: ComputeMonitor,
  experimentId: string,
  type: ComputeUsage["type"],
  fn: () => Promise<T>,
  options: { model?: string; triggeredBy?: ComputeUsage["triggeredBy"] } = {}
): Promise<T> {
  const startCheck = await monitor.startExperiment(experimentId, type, options);
  if (!startCheck.allowed) {
    throw new Error(`Compute monitor bloqueou experimento: ${startCheck.reason}`);
  }

  const startTime = Date.now();
  let gpuHours = 0;
  let memoryGb = 0;
  let cpuPercent = 0;

  try {
    // Inicia medição de background
    const measureInterval = setInterval(async () => {
      try {
        const usage = await measureSystemResources();
        gpuHours = usage.gpuHours;
        memoryGb = usage.memoryGb;
        cpuPercent = usage.cpuPercent;
      } catch {}
    }, 5000);

    const result = await fn();
    
    clearInterval(measureInterval);
    
    const durationMs = Date.now() - startTime;
    const finalGpuHours = gpuHours + (durationMs / 3_600_000); // Aproximação
    
    monitor.finishExperiment(experimentId, {
      type,
      gpuHours: finalGpuHours,
      memoryGb,
      cpuPercent,
      durationMs,
      model: options.model,
      triggeredBy: options.triggeredBy,
    });

    return result;
  } catch (error) {
    const durationMs = Date.now() - startTime;
    monitor.finishExperiment(experimentId, {
      type,
      gpuHours: gpuHours + (durationMs / 3_600_000),
      memoryGb,
      cpuPercent,
      durationMs,
      model: options.model,
      triggeredBy: options.triggeredBy,
    });
    throw error;
  }
}

async function measureSystemResources(): Promise<{ gpuHours: number; memoryGb: number; cpuPercent: number }> {
  let gpuHours = 0;
  let memoryGb = 0;
  let cpuPercent = 0;

  try {
    // nvidia-smi
    const { spawn } = await import("node:child_process");
    const nvidiaSmi = await new Promise<string>((resolve, reject) => {
      const child = spawn("nvidia-smi", ["--query-gpu=utilization.gpu,memory.used", "--format=csv,noheader,nounits"]);
      let out = "";
      child.stdout.on("data", d => out += d.toString());
      child.on("close", c => c === 0 ? resolve(out.trim()) : reject(new Error(`exit ${c}`)));
    });
    
    for (const line of nvidiaSmi.trim().split("\n")) {
      const [util, mem] = line.split(",").map(s => parseFloat(s.trim()));
      if (!isNaN(util)) gpuHours += (util / 100) * (5/3600); // 5 segundos
      if (!isNaN(mem)) memoryGb = Math.max(memoryGb, mem / 1024);
    }
  } catch {}

  try {
    // CPU via /proc/stat
    const fs = await import("node:fs/promises");
    const stat1 = await fs.readFile("/proc/stat", "utf8");
    await new Promise(r => setTimeout(r, 100));
    const stat2 = await fs.readFile("/proc/stat", "utf8");
    
    const parseCpu = (s: string) => {
      const parts = s.split("\n")[0].split(/\s+/).slice(1).map(Number);
      const total = parts.reduce((a, b) => a + b, 0);
      const idle = parts[3];
      return { total, idle };
    };
    
    const { total: t1, idle: i1 } = parseCpu(stat1);
    const { total: t2, idle: i2 } = parseCpu(stat2);
    const totalDiff = t2 - t1;
    const idleDiff = i2 - i1;
    cpuPercent = totalDiff > 0 ? ((totalDiff - idleDiff) / totalDiff) * 100 : 0;
  } catch {}

  return { gpuHours, memoryGb, cpuPercent };
}

/**
 * Formata relatório para exibição.
 */
export function formatComputeReport(report: ComputeReport): string {
  const lines = [
    "💻 COMPUTE MONITOR REPORT",
    `GPU Hours Hoje: ${report.totalGpuHoursToday.toFixed(3)} / ${report.limits.maxTotalComputeGpuHoursPerDay}`,
    `Memória-GPU Hours: ${report.totalMemoryGbHoursToday.toFixed(2)}`,
    `Experimentos Ativos: ${report.activeExperiments} / ${report.limits.maxConcurrentExperiments}`,
    `Kill Switch: ${report.limits.killSwitchEnabled ? "ATIVO" : "INATIVO"}`,
    "",
    "Limites:",
    `  Training Runs: ${report.limits.maxTrainingRuns === 0 ? "PROIBIDO" : report.limits.maxTrainingRuns}`,
    `  GPU-hours/exp: ${report.limits.maxExperimentComputeGpuHours}`,
    `  GPU-hours/dia: ${report.limits.maxTotalComputeGpuHoursPerDay}`,
    `  Memória/exp: ${report.limits.maxMemoryGbPerExperiment}GB`,
    "",
    "Experimentos hoje:",
  ];

  for (const u of report.currentDayUsage.slice(-10)) {
    lines.push(`  ${u.experimentId}: ${u.gpuHours.toFixed(3)} GPU-h, ${u.memoryGb.toFixed(1)}GB, ${u.type}, ${u.triggeredBy}`);
  }

  return lines.join("\n");
}