import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { TestRunResult } from "../testing/runner.ts";
import type { QualityGateResult } from "../testing/quality.ts";
import type { StateChange } from "./state.ts";
import type {
  ProposedFileChange,
  CorrectionProposal,
  DevelopmentAuditEvent,
  CycleState,
  CycleType,
  CycleConfig,
  CycleSnapshot,
  StateTransitionEvent,
  CycleExecutionContext,
  CycleManager as CycleManagerType,
  CycleManagerOptions,
  StepResult,
  ExecuteCycleStepFullResult,
} from "./cycle-types.ts";

/** Transições válidas entre estados. */
const VALID_TRANSITIONS: Readonly<Record<CycleState, CycleState[]>> = Object.freeze({
  IDLE: ["ANALYZING", "CANCELLED", "INTROSPECTION"],
  ANALYZING: ["PROPOSING", "FAILED", "CANCELLED", "DIAGNOSIS"],
  PROPOSING: ["SANDBOXING", "FAILED", "CANCELLED"],
  SANDBOXING: ["IMPLEMENTING", "FAILED", "CANCELLED"],
  IMPLEMENTING: ["TESTING", "FAILED", "CANCELLED"],
  TESTING: ["VERIFYING", "PROPOSING", "FAILED", "CANCELLED", "STATIC_ANALYSIS"],
  VERIFYING: [
    "AWAITING_EXECUTION_APPROVAL",
    "AWAITING_REVIEW_APPROVAL",
    "AWAITING_PUBLICATION_APPROVAL",
    "QUALIDADE_REPROVADA",
    "FAILED",
    "CANCELLED",
    "INDEPENDENT_EVALUATION",
  ],
  AWAITING_EXECUTION_APPROVAL: ["IMPLEMENTING", "FAILED", "CANCELLED"],
  AWAITING_REVIEW_APPROVAL: ["AWAITING_PUBLICATION_APPROVAL", "REVISAO_NEGADA", "FAILED", "CANCELLED"],
  AWAITING_PUBLICATION_APPROVAL: ["PUBLICATING", "PUBLICACAO_NAO_AUTORIZADA", "FAILED", "CANCELLED"],
  PUBLICATING: ["COMPLETED", "FAILED", "CANCELLED"],
  COMPLETED: [],
  FAILED: ["ANALYZING", "CANCELLED", "INTROSPECTION"],
  CANCELLED: [],
  QUALIDADE_REPROVADA: ["ANALYZING", "CANCELLED"],
  REVISAO_NEGADA: ["ANALYZING", "CANCELLED"],
  PUBLICACAO_NAO_AUTORIZADA: ["ANALYZING", "CANCELLED"],
  // RSI-specific transitions
  INTROSPECTION: ["DIAGNOSIS", "FAILED", "CANCELLED"],
  DIAGNOSIS: ["HYPOTHESIS", "FAILED", "CANCELLED"],
  HYPOTHESIS: ["PLANNING", "FAILED", "CANCELLED"],
  PLANNING: ["BASELINE_CAPTURE", "FAILED", "CANCELLED"],
  BASELINE_CAPTURE: ["SANDBOX_CREATION", "FAILED", "CANCELLED"],
  SANDBOX_CREATION: ["IMPLEMENTATION", "FAILED", "CANCELLED"],
  IMPLEMENTATION: ["STATIC_ANALYSIS", "FAILED", "CANCELLED"],
  STATIC_ANALYSIS: ["TESTING", "FAILED", "CANCELLED"],
  INDEPENDENT_EVALUATION: ["QUALITY_GATE", "FAILED", "CANCELLED"],
  QUALITY_GATE: ["HUMAN_REVIEW", "FAILED", "CANCELLED"],
  HUMAN_REVIEW: ["APPROVAL", "FAILED", "CANCELLED"],
  APPROVAL: ["STAGING", "FAILED", "CANCELLED"],
  STAGING: ["HUMAN_PUBLICATION_AUTHORIZATION", "FAILED", "CANCELLED"],
  HUMAN_PUBLICATION_AUTHORIZATION: ["PUBLICATING", "FAILED", "CANCELLED"],
  PUBLICATION: ["POST_PUBLICATION_VALIDATION", "FAILED", "CANCELLED"],
  POST_PUBLICATION_VALIDATION: ["MEMORY_UPDATE", "FAILED", "CANCELLED"],
  MEMORY_UPDATE: ["COMPLETED", "FAILED", "CANCELLED"],
  ROLLED_BACK: ["INTROSPECTION", "CANCELLED"],
});

/** Gerenciador de máquina de estados para ciclos de desenvolvimento. */
export class CycleManager implements CycleManagerType {
  private readonly db: DatabaseSync;
  private readonly onTransition?: (event: StateTransitionEvent) => void;
  private readonly lockTimeoutMs: number;

  constructor(options: CycleManagerOptions) {
    this.db = options.db;
    this.onTransition = options.onTransition;
    this.lockTimeoutMs = options.lockTimeoutMs ?? 5 * 60 * 1000; // 5 min default
    this.initializeSchema();
  }

  /** Inicializa tabelas do banco. */
  private initializeSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS development_cycles (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        state TEXT NOT NULL,
        project_root TEXT NOT NULL,
        objective TEXT NOT NULL,
        max_attempts INTEGER NOT NULL,
        timeout_ms INTEGER NOT NULL,
        auto_approve_execution_and_review INTEGER NOT NULL,
        attempt INTEGER NOT NULL DEFAULT 0,
        sandbox_path TEXT,
        baseline_path TEXT,
        proposal_hash TEXT,
        final_hash TEXT,
        last_proposal TEXT,
        last_test_report TEXT,
        last_quality_report TEXT,
        changes TEXT,
        error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        lock_owner TEXT,
        lock_expires_at TEXT,
        baseline TEXT,
        analysis TEXT,
        last_summary TEXT,
        last_publication TEXT,
        source_root TEXT
      );

      CREATE TABLE IF NOT EXISTS development_cycle_transitions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        cycle_id TEXT NOT NULL,
        from_state TEXT NOT NULL,
        to_state TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        metadata TEXT,
        FOREIGN KEY (cycle_id) REFERENCES development_cycles(id) ON DELETE CASCADE
      );
    `);
  }

  /** Cria um novo ciclo. */
  createCycle(config: CycleConfig): CycleSnapshot {
    const now = new Date().toISOString();
    const snapshot: CycleSnapshot = {
      ...config,
      state: "IDLE",
      attempt: 0,
      createdAt: now,
      updatedAt: now,
    };
    this.db.prepare(`
      INSERT INTO development_cycles (
        id, type, state, project_root, objective, max_attempts, timeout_ms,
        auto_approve_execution_and_review, attempt, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      snapshot.id,
      snapshot.type,
      snapshot.state,
      snapshot.projectRoot,
      snapshot.objective,
      snapshot.maxAttempts,
      snapshot.timeoutMs,
      snapshot.autoApproveExecutionAndReview ? 1 : 0,
      snapshot.attempt,
      snapshot.createdAt,
      snapshot.updatedAt,
    );
    return snapshot;
  }

  /** Obtém um ciclo por ID. */
  getCycle(id: string): CycleSnapshot | null {
    const row = this.db.prepare("SELECT * FROM development_cycles WHERE id = ?").get(id) as any;
    if (!row) return null;
    return this.rowToSnapshot(row);
  }

  /** Atualiza campos do ciclo sem mudar estado. */
  updateCycle(id: string, owner: string, updates: Partial<CycleSnapshot>): CycleSnapshot {
    if (!this.validateLock(id, owner)) {
      throw new Error(`Lock inválido ou expirado para ciclo ${id}`);
    }
    const current = this.getCycle(id);
    if (!current) throw new Error(`Ciclo ${id} não encontrado`);

    const merged = { ...current, ...updates, updatedAt: new Date().toISOString() };
    const fields = Object.keys(updates).filter((k) => k !== "id" && k !== "createdAt");
    if (fields.length === 0) return merged;

    const setClause = fields.map((f) => `${this.camelToSnake(f)} = ?`).join(", ");
    const values = fields.map((f) => this.serializeValue(merged[f as keyof CycleSnapshot]));
    values.push(merged.updatedAt, id);

    this.db.prepare(`UPDATE development_cycles SET ${setClause}, updated_at = ? WHERE id = ?`).run(...values);
    return this.getCycle(id)!;
  }

  /** Transiciona para novo estado. */
  transition(id: string, newState: CycleState, owner: string, metadata?: Record<string, unknown>): CycleSnapshot {
    if (!this.validateLock(id, owner)) {
      throw new Error(`Lock inválido ou expirado para ciclo ${id}`);
    }
    const current = this.getCycle(id);
    if (!current) throw new Error(`Ciclo ${id} não encontrado`);

    const validNext = VALID_TRANSITIONS[current.state];
    if (!validNext.includes(newState)) {
      throw new Error(`Transição inválida: ${current.state} -> ${newState}`);
    }

    const now = new Date().toISOString();
    const updated = { ...current, state: newState, updatedAt: now };

    this.db.prepare("UPDATE development_cycles SET state = ?, updated_at = ? WHERE id = ?").run(newState, now, id);
    this.recordTransition(id, current.state, newState, metadata);
    return updated;
  }

  /** Adquire lock exclusivo. */
  acquireLock(id: string, owner: string): boolean {
    const now = new Date().toISOString();
    const expires = new Date(Date.now() + this.lockTimeoutMs).toISOString();
    const result = this.db.prepare(`
      UPDATE development_cycles
      SET lock_owner = ?, lock_expires_at = ?
      WHERE id = ? AND (lock_owner IS NULL OR lock_owner = ? OR lock_expires_at < ?)
    `).run(owner, expires, id, owner, now);
    return result.changes > 0;
  }

  /** Libera lock. */
  releaseLock(id: string, owner: string): void {
    this.db.prepare("UPDATE development_cycles SET lock_owner = NULL, lock_expires_at = NULL WHERE id = ? AND lock_owner = ?").run(id, owner);
  }

  /** Valida se o lock é do owner e não expirou. */
  validateLock(id: string, owner: string): boolean {
    const row = this.db.prepare("SELECT lock_owner, lock_expires_at FROM development_cycles WHERE id = ?").get(id) as any;
    if (!row) return false;
    if (row.lock_owner !== owner) return false;
    if (row.lock_expires_at && new Date(row.lock_expires_at) < new Date()) return false;
    return true;
  }

  /** Registra transição no histórico. */
  private recordTransition(cycleId: string, fromState: CycleState, toState: CycleState, metadata?: Record<string, unknown>): void {
    const event: StateTransitionEvent = {
      cycleId,
      fromState,
      toState,
      timestamp: new Date().toISOString(),
      metadata,
    };
    this.db.prepare(`
      INSERT INTO development_cycle_transitions (cycle_id, from_state, to_state, timestamp, metadata)
      VALUES (?, ?, ?, ?, ?)
    `).run(cycleId, fromState, toState, event.timestamp, metadata ? JSON.stringify(metadata) : null);
    this.onTransition?.(event);
  }

  /** Obtém histórico de transições. */
  getTransitions(cycleId: string): StateTransitionEvent[] {
    const rows = this.db.prepare("SELECT * FROM development_cycle_transitions WHERE cycle_id = ? ORDER BY timestamp").all(cycleId) as any[];
    return rows.map((r) => ({
      cycleId: r.cycle_id,
      fromState: r.from_state,
      toState: r.to_state,
      timestamp: r.timestamp,
      metadata: r.metadata ? JSON.parse(r.metadata) : undefined,
    }));
  }

  /** Lista ciclos por estado. */
  listCycles(state?: CycleState): CycleSnapshot[] {
    if (state) {
      const rows = this.db.prepare("SELECT * FROM development_cycles WHERE state = ? ORDER BY created_at DESC").all(state) as any[];
      return rows.map((r) => this.rowToSnapshot(r));
    }
    const rows = this.db.prepare("SELECT * FROM development_cycles ORDER BY created_at DESC").all() as any[];
    return rows.map((r) => this.rowToSnapshot(r));
  }

  /** Tenta retomar um ciclo interrompido. */
  resumeCycle(id: string, owner: string): CycleSnapshot | null {
    const cycle = this.getCycle(id);
    if (!cycle) return null;

    const resumableStates: CycleState[] = [
      "IDLE",
      "ANALYZING",
      "PROPOSING",
      "SANDBOXING",
      "IMPLEMENTING",
      "TESTING",
      "VERIFYING",
      "AWAITING_EXECUTION_APPROVAL",
      "AWAITING_REVIEW_APPROVAL",
      "AWAITING_PUBLICATION_APPROVAL",
    ];
    if (!resumableStates.includes(cycle.state)) return null;

    if (!this.acquireLock(id, owner)) return null;
    return cycle;
  }

  /** Marca ciclo como falhado. */
  failCycle(id: string, owner: string, error: string): void {
    this.transition(id, "FAILED", owner, { error });
    // Atualiza o campo error no banco
    this.db.prepare("UPDATE development_cycles SET error = ?, updated_at = ? WHERE id = ?").run(error, new Date().toISOString(), id);
    this.releaseLock(id, owner);
  }

  /** Cancela ciclo. */
  cancelCycle(id: string, owner: string): void {
    this.transition(id, "CANCELLED", owner);
    this.releaseLock(id, owner);
  }

  /** Limpa locks expirados. */
  cleanupExpiredLocks(): number {
    const now = new Date().toISOString();
    const result = this.db.prepare("UPDATE development_cycles SET lock_owner = NULL, lock_expires_at = NULL WHERE lock_expires_at IS NOT NULL AND lock_expires_at < ?").run(now);
    return Number(result.changes);
  }

  /** Limpa ciclos antigos. */
  cleanupOldCycles(maxAgeMs: number, batchSize = 100): number {
    const cutoff = new Date(Date.now() - maxAgeMs).toISOString();
    const rows = this.db.prepare(`
      SELECT id FROM development_cycles
      WHERE state IN ('COMPLETED', 'FAILED', 'CANCELLED')
      AND updated_at < ?
      LIMIT ?
    `).all(cutoff, batchSize) as { id: string }[];
    let deleted = 0;
    for (const row of rows) {
      this.db.prepare("DELETE FROM development_cycles WHERE id = ?").run(row.id);
      deleted++;
    }
    return deleted;
  }

  private rowToSnapshot(row: any): CycleSnapshot {
    return {
      id: row.id,
      type: row.type,
      state: row.state,
      projectRoot: row.project_root,
      objective: row.objective,
      maxAttempts: row.max_attempts,
      timeoutMs: row.timeout_ms,
      autoApproveExecutionAndReview: Boolean(row.auto_approve_execution_and_review),
      attempt: row.attempt,
      sandboxPath: row.sandbox_path,
      baselinePath: row.baseline_path,
      proposalHash: row.proposal_hash,
      finalHash: row.final_hash,
      lastProposal: row.last_proposal ? JSON.parse(row.last_proposal) : undefined,
      lastTestReport: row.last_test_report ? JSON.parse(row.last_test_report) : undefined,
      lastQualityReport: row.last_quality_report ? JSON.parse(row.last_quality_report) : undefined,
      changes: row.changes ? JSON.parse(row.changes) : undefined,
      error: row.error,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      lockOwner: row.lock_owner,
      lockExpiresAt: row.lock_expires_at,
      baseline: row.baseline ? JSON.parse(row.baseline) : undefined,
      analysis: row.analysis ? JSON.parse(row.analysis) : undefined,
      lastSummary: row.last_summary,
      lastPublication: row.last_publication ? JSON.parse(row.last_publication) : undefined,
      sourceRoot: row.source_root,
    };
  }

  private camelToSnake(str: string): string {
    return str.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
  }

  private serializeValue(value: any): string | number | null {
    if (value === undefined || value === null) return null;
    if (typeof value === "object") return JSON.stringify(value);
    return value;
  }
}

/** Executa uma etapa do ciclo com lock e transição automática. */
export async function executeCycleStep(
  context: CycleExecutionContext,
  targetState: CycleState,
  step: (state: CycleSnapshot) => Promise<{ nextState: CycleState; updates?: Partial<CycleSnapshot>; result: any }>
): Promise<{ nextState: CycleState; updates?: Partial<CycleSnapshot>; result: any }> {
  const { manager, cycleId, owner } = context;

  const hasLock = manager.validateLock(cycleId, owner);
  if (!hasLock && !manager.acquireLock(cycleId, owner)) {
    throw new Error(`Não foi possível adquirir lock para ciclo ${cycleId}`);
  }

  try {
    let current = manager.transition(cycleId, targetState, owner);
    const stepResult = await step(current);

    if (stepResult.updates) {
      current = manager.updateCycle(cycleId, owner, stepResult.updates);
    }

    if (stepResult.nextState && stepResult.nextState !== current.state) {
      current = manager.transition(cycleId, stepResult.nextState, owner);
    }

    manager.releaseLock(cycleId, owner);
    return stepResult;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    try {
      manager.failCycle(cycleId, owner, message);
    } catch {
      // Ignora erro ao falhar
    }
    manager.releaseLock(cycleId, owner);
    throw error;
  }
}

/** Executa uma etapa com tipo de retorno inferido do result. */
export async function executeCycleStepTyped<T>(
  context: CycleExecutionContext,
  targetState: CycleState,
  step: (state: CycleSnapshot) => Promise<{ nextState: CycleState; updates?: Partial<CycleSnapshot>; result: T }>
): Promise<T> {
  const result = await executeCycleStep(context, targetState, step);
  return result.result as T;
}

export async function executeCycleStepFull<T>(
  context: CycleExecutionContext,
  targetState: CycleState,
  step: (state: CycleSnapshot) => Promise<StepResult<T>>
): Promise<StepResult<T>> {
  const { manager, cycleId, owner } = context;

  const hasLock = manager.validateLock(cycleId, owner);
  if (!hasLock && !manager.acquireLock(cycleId, owner)) {
    throw new Error(`Não foi possível adquirir lock para ciclo ${cycleId}`);
  }

  try {
    let current = manager.transition(cycleId, targetState, owner);
    const stepResult = await step(current);

    if (stepResult.updates) {
      current = manager.updateCycle(cycleId, owner, stepResult.updates);
    }

    if (stepResult.nextState && stepResult.nextState !== current.state) {
      current = manager.transition(cycleId, stepResult.nextState, owner);
    }

    manager.releaseLock(cycleId, owner);
    return stepResult;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    try {
      manager.failCycle(cycleId, owner, message);
    } catch {
      // Ignora erro ao falhar
    }
    manager.releaseLock(cycleId, owner);
    throw error;
  }
}