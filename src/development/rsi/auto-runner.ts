/** Auto-Runner Contínuo RSI (P6.5).
 * Agenda e executa ciclos RSI periodicamente com políticas configuráveis. */

import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  RSIOrchestratorConfig,
  EvolutionExperience,
  ImprovementProposal,
  RSIState,
} from "./types.ts";
import { runRSI } from "./orchestrator.ts";
import { getWebhookManager, WebhookEvent } from "./webhooks.ts";

/** Configuração do auto-runner. */
export interface AutoRunnerConfig {
  /** Intervalo entre ciclos (ms). */
  intervalMs: number;
  /** Horário de início (cron-like: "HH:MM" ou "HH:MM:SS"). */
  startTime?: string;
  /** Horário de fim (opcional). */
  endTime?: string;
  /** Dias da semana permitidos (0=domingo, 1=segunda, ...). */
  allowedDays?: number[];
  /** Máximo de ciclos simultâneos. */
  maxConcurrentCycles?: number;
  /** Pausa entre ciclos se houver falha (ms). */
  backoffMs?: number;
  /** Máximo de tentativas de backoff. */
  maxBackoffAttempts?: number;
  /** Callback para criar config do ciclo. */
  createCycleConfig: () => RSIOrchestratorConfig;
  /** Callback para notificar eventos. */
  onEvent?: (event: RunnerEvent) => void;
  /** Persiste estado do runner. */
  db?: DatabaseSync;
}

/** Eventos do runner. */
export interface RunnerEvent {
  type: "cycle_started" | "cycle_completed" | "cycle_failed" | "runner_started" | "runner_stopped" | "runner_paused" | "runner_resumed" | "backoff_started" | "backoff_ended" | "schedule_skipped";
  timestamp: string;
  cycleId?: string;
  data?: Record<string, unknown>;
}

/** Estado do runner. */
export interface RunnerState {
  running: boolean;
  paused: boolean;
  currentCycleId?: string;
  cyclesRun: number;
  cyclesSuccess: number;
  cyclesFailed: number;
  lastRun?: string;
  nextRun?: string;
  backoffAttempt: number;
  inBackoff: boolean;
  startedAt?: string;
}

/** Auto-runner para ciclos RSI contínuos. */
export class RSIAutoRunner {
  private config: AutoRunnerConfig;
  private state: RunnerState = {
    running: false,
    paused: false,
    cyclesRun: 0,
    cyclesSuccess: 0,
    cyclesFailed: 0,
    backoffAttempt: 0,
    inBackoff: false,
  };
  private intervalId: ReturnType<typeof setInterval> | null = null;
  private timeoutId: ReturnType<typeof setTimeout> | null = null;
  private webhookManager = getWebhookManager();

  constructor(config: AutoRunnerConfig) {
    this.config = {
      maxConcurrentCycles: 1,
      backoffMs: 60_000,
      maxBackoffAttempts: 5,
      ...config,
    };
  }

  /** Inicia o runner. */
  async start(): Promise<void> {
    if (this.state.running) {
      console.log("[AutoRunner] Já está rodando");
      return;
    }

    this.state.running = true;
    this.state.paused = false;
    this.state.startedAt = new Date().toISOString();
    this.state.backoffAttempt = 0;
    this.state.inBackoff = false;

    this.emitEvent({ type: "runner_started", timestamp: this.state.startedAt });

    // Agenda primeira execução
    await this.scheduleNext();

    console.log("[AutoRunner] Iniciado", this.getScheduleInfo());
  }

  /** Para o runner. */
  async stop(): Promise<void> {
    if (!this.state.running) return;

    this.state.running = false;
    this.clearTimers();

    this.emitEvent({ 
      type: "runner_stopped", 
      timestamp: new Date().toISOString(),
      data: { 
        cyclesRun: this.state.cyclesRun,
        cyclesSuccess: this.state.cyclesSuccess,
        cyclesFailed: this.state.cyclesFailed,
      },
    });

    console.log("[AutoRunner] Parado");
  }

  /** Pausa o runner (não agenda próximos). */
  pause(): void {
    if (!this.state.running || this.state.paused) return;
    this.state.paused = true;
    this.clearTimers();
    this.emitEvent({ type: "runner_paused", timestamp: new Date().toISOString() });
    console.log("[AutoRunner] Pausado");
  }

  /** Retoma o runner. */
  resume(): void {
    if (!this.state.running || !this.state.paused) return;
    this.state.paused = false;
    this.scheduleNext();
    this.emitEvent({ type: "runner_resumed", timestamp: new Date().toISOString() });
    console.log("[AutoRunner] Retomado");
  }

  /** Obtém estado atual. */
  getState(): RunnerState {
    return { ...this.state };
  }

  /** Força execução imediata de um ciclo. */
  async triggerCycle(): Promise<void> {
    if (this.state.currentCycleId) {
      console.log("[AutoRunner] Ciclo já em andamento, ignorando trigger");
      return;
    }
    await this.runCycle();
  }

  private clearTimers(): void {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    if (this.timeoutId) {
      clearTimeout(this.timeoutId);
      this.timeoutId = null;
    }
  }

  private async scheduleNext(): Promise<void> {
    if (!this.state.running || this.state.paused) return;

    const now = new Date();
    const nextRun = this.calculateNextRun(now);

    if (!nextRun) {
      // Fora de horário/dia permitido - tenta novamente em 1 hora
      this.state.nextRun = new Date(now.getTime() + 3_600_000).toISOString();
      this.timeoutId = setTimeout(() => this.scheduleNext(), 3_600_000);
      this.emitEvent({ 
        type: "schedule_skipped", 
        timestamp: new Date().toISOString(),
        data: { reason: "outside_allowed_window", nextCheck: this.state.nextRun },
      });
      return;
    }

    const delay = nextRun.getTime() - now.getTime();
    this.state.nextRun = nextRun.toISOString();

    console.log(`[AutoRunner] Próximo ciclo agendado para: ${nextRun.toLocaleString()} (em ${Math.round(delay / 60000)} min)`);

    this.timeoutId = setTimeout(() => this.runCycle(), delay);
  }

  private calculateNextRun(from: Date): Date | null {
    // Verifica dia da semana
    if (this.config.allowedDays && this.config.allowedDays.length > 0) {
      if (!this.config.allowedDays.includes(from.getDay())) {
        // Próximo dia permitido
        for (let i = 1; i <= 7; i++) {
          const nextDay = (from.getDay() + i) % 7;
          if (this.config.allowedDays.includes(nextDay)) {
            const result = new Date(from);
            result.setDate(from.getDate() + i);
            result.setHours(0, 0, 0, 0);
            return this.applyStartTime(result);
          }
        }
        return null;
      }
    }

    // Verifica horário de início
    const withStartTime = this.applyStartTime(new Date(from));
    if (withStartTime > from) return withStartTime;

    // Verifica horário de fim
    if (this.config.endTime) {
      const endTime = this.parseTime(this.config.endTime);
      const endToday = new Date(from);
      endToday.setHours(endTime.hours, endTime.minutes, endTime.seconds, 0);
      if (from >= endToday) {
        // Próximo dia
        const tomorrow = new Date(from);
        tomorrow.setDate(from.getDate() + 1);
        tomorrow.setHours(0, 0, 0, 0);
        return this.applyStartTime(tomorrow);
      }
    }

    // Intervalo regular a partir de agora
    return new Date(from.getTime() + this.config.intervalMs);
  }

  private applyStartTime(date: Date): Date {
    if (!this.config.startTime) return date;
    const time = this.parseTime(this.config.startTime);
    const result = new Date(date);
    result.setHours(time.hours, time.minutes, time.seconds, 0);
    return result;
  }

  private parseTime(timeStr: string): { hours: number; minutes: number; seconds: number } {
    const parts = timeStr.split(":").map(Number);
    return {
      hours: parts[0] || 0,
      minutes: parts[1] || 0,
      seconds: parts[2] || 0,
    };
  }

  private getScheduleInfo(): string {
    const parts = [];
    if (this.config.startTime) parts.push(`início: ${this.config.startTime}`);
    if (this.config.endTime) parts.push(`fim: ${this.config.endTime}`);
    if (this.config.allowedDays) parts.push(`dias: ${this.config.allowedDays.map(d => ["Dom","Seg","Ter","Qua","Qui","Sex","Sáb"][d]).join(",")}`);
    parts.push(`intervalo: ${Math.round(this.config.intervalMs / 60000)}min`);
    return parts.join(", ");
  }

  private async runCycle(): Promise<void> {
    if (this.state.currentCycleId) {
      console.log("[AutoRunner] Ciclo já em execução");
      return;
    }

    const cycleConfig = this.config.createCycleConfig();
    const cycleId = `auto-${randomUUID().slice(0, 8)}-${Date.now()}`;
    
    this.state.currentCycleId = cycleId;
    this.state.cyclesRun++;

    this.emitEvent({ 
      type: "cycle_started", 
      timestamp: new Date().toISOString(),
      cycleId,
      data: { cycleNumber: this.state.cyclesRun },
    });

    this.webhookManager.trigger("cycle_started", {
      cycleId,
      phase: "STARTED",
      data: { cycleNumber: this.state.cyclesRun, auto: true },
    });

    try {
      const result = await runRSI(cycleConfig);

      this.state.cyclesSuccess++;
      this.state.lastRun = new Date().toISOString();
      this.state.backoffAttempt = 0;
      this.state.inBackoff = false;

      this.emitEvent({ 
        type: "cycle_completed", 
        timestamp: this.state.lastRun,
        cycleId,
        data: { success: result.success, report: result.report },
      });

      this.webhookManager.trigger(result.success ? "cycle_completed" : "cycle_failed", {
        cycleId,
        phase: result.success ? "COMPLETED" : "FAILED",
        data: { success: result.success, report: result.report, auto: true },
      });

      console.log(`[AutoRunner] Ciclo ${cycleId} ${result.success ? "concluído com sucesso" : "falhou"}`);

    } catch (error) {
      this.state.cyclesFailed++;
      this.state.lastRun = new Date().toISOString();

      const errorMsg = error instanceof Error ? error.message : String(error);

      this.emitEvent({ 
        type: "cycle_failed", 
        timestamp: this.state.lastRun,
        cycleId,
        data: { error: errorMsg },
      });

      this.webhookManager.trigger("cycle_failed", {
        cycleId,
        phase: "FAILED",
        data: { error: errorMsg, auto: true },
      });

      console.error(`[AutoRunner] Ciclo ${cycleId} falhou:`, errorMsg);

      // Backoff
      await this.handleBackoff();
    } finally {
      this.state.currentCycleId = undefined;
      
      // Agenda próximo se não em backoff
      if (!this.state.inBackoff && this.state.running && !this.state.paused) {
        await this.scheduleNext();
      }
    }
  }

  private async handleBackoff(): Promise<void> {
    if (this.state.backoffAttempt >= (this.config.maxBackoffAttempts || 5)) {
      console.log("[AutoRunner] Máximo de tentativas de backoff atingido, parando runner");
      await this.stop();
      return;
    }

    this.state.backoffAttempt++;
    this.state.inBackoff = true;
    const backoffMs = (this.config.backoffMs || 60_000) * this.state.backoffAttempt;

    this.emitEvent({ 
      type: "backoff_started", 
      timestamp: new Date().toISOString(),
      data: { attempt: this.state.backoffAttempt, delayMs: backoffMs },
    });

    console.log(`[AutoRunner] Backoff ${this.state.backoffAttempt}/${this.config.maxBackoffAttempts} - aguardando ${Math.round(backoffMs / 60000)} min`);

    await new Promise(resolve => {
      this.timeoutId = setTimeout(resolve, backoffMs);
    });

    this.state.inBackoff = false;
    this.emitEvent({ type: "backoff_ended", timestamp: new Date().toISOString() });

    if (this.state.running && !this.state.paused) {
      await this.scheduleNext();
    }
  }

  private emitEvent(event: RunnerEvent): void {
    this.config.onEvent?.(event);
  }
}

/** Configuração padrão para produção. */
export function createProductionAutoRunnerConfig(
  projectRoot: string,
  objective: string,
  db: DatabaseSync,
  humanCallbacks: {
    authorizeExecution: (ctx: any) => Promise<boolean>;
    approveReview: (ctx: any) => Promise<boolean>;
    authorizePublication: (ctx: any) => Promise<boolean>;
    testRunner: (root: string, timeoutMs?: number) => Promise<any>;
    qualityRunner: (root: string) => Promise<any>;
  }
): AutoRunnerConfig {
  return {
    intervalMs: 6 * 60 * 60 * 1000, // 6 horas
    startTime: "02:00", // 2h da manhã
    endTime: "06:00", // até 6h
    allowedDays: [1, 2, 3, 4, 5], // Segunda a sexta
    maxConcurrentCycles: 1,
    backoffMs: 30 * 60 * 1000, // 30 min
    maxBackoffAttempts: 3,
    createCycleConfig: () => ({
      projectRoot,
      objective,
      maxCycles: 10,
      maxDepth: 5,
      timeoutMs: 30 * 60 * 1000,
      tokenBudget: 100_000,
      cpuBudgetMs: 5 * 60 * 1000,
      memoryBudgetMb: 512,
      maxFilesChanged: 20,
      maxAttemptsPerCycle: 3,
      recursiveDepth: 3,
      protectedComponents: [],
      autoApproveExecutionAndReview: false,
      propose: async (ctx) => null, // Seria implementado com LLM
      ...humanCallbacks,
    }),
    onEvent: (event) => {
      console.log(`[AutoRunner Event] ${event.type}`, event.cycleId || "", event.data || "");
      // Poderia persistir no banco
    },
    db,
  };
}

/** Cria e inicia auto-runner. */
export async function createAutoRunner(config: AutoRunnerConfig): Promise<RSIAutoRunner> {
  const runner = new RSIAutoRunner(config);
  await runner.start();
  return runner;
}