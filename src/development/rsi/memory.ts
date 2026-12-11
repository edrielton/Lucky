/** Memória de Experimentos de Evolução (P5.5).
 * Persiste diagnósticos, propostas, implementações, avaliações e lições. */

import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  EvolutionExperience,
  Diagnostic,
  ImprovementProposal,
  ImplementationResult,
  EvaluationResult,
  HumanDecision,
  Lesson,
  RSIState,
} from "./types.ts";

/** Inicializa tabelas de memória RSI. */
export function initializeRSIMemory(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS rsi_experiences (
      id TEXT PRIMARY KEY,
      cycle_id TEXT NOT NULL,
      cycle_type TEXT NOT NULL,
      phase TEXT NOT NULL,
      introspection TEXT,
      diagnosis TEXT,
      proposal TEXT,
      implementation TEXT,
      evaluation TEXT,
      human_decisions TEXT,
      outcome TEXT NOT NULL,
      metrics TEXT,
      lessons TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS rsi_diagnostics (
      id TEXT PRIMARY KEY,
      experience_id TEXT NOT NULL,
      component TEXT NOT NULL,
      type TEXT NOT NULL,
      problem TEXT NOT NULL,
      evidence TEXT NOT NULL,
      severity TEXT NOT NULL,
      impact TEXT NOT NULL,
      probable_cause TEXT NOT NULL,
      confidence REAL NOT NULL,
      suggestion TEXT NOT NULL,
      validation_criteria TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      FOREIGN KEY (experience_id) REFERENCES rsi_experiences(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS rsi_proposals (
      id TEXT PRIMARY KEY,
      experience_id TEXT NOT NULL,
      improvement_id TEXT NOT NULL UNIQUE,
      problem TEXT NOT NULL,
      hypothesis TEXT NOT NULL,
      objective TEXT NOT NULL,
      strategy TEXT NOT NULL,
      affected_files TEXT NOT NULL,
      risks TEXT NOT NULL,
      acceptance_criteria TEXT NOT NULL,
      current_metrics TEXT NOT NULL,
      expected_metrics TEXT NOT NULL,
      rollback_plan TEXT NOT NULL,
      dependencies TEXT NOT NULL,
      priority TEXT NOT NULL,
      estimated_effort TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (experience_id) REFERENCES rsi_experiences(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS rsi_implementations (
      id TEXT PRIMARY KEY,
      experience_id TEXT NOT NULL,
      improvement_id TEXT NOT NULL,
      success INTEGER NOT NULL,
      applied_files TEXT NOT NULL,
      created_files TEXT NOT NULL,
      removed_files TEXT NOT NULL,
      diff TEXT NOT NULL,
      static_analysis TEXT NOT NULL,
      test_result TEXT,
      error TEXT,
      timestamp TEXT NOT NULL,
      FOREIGN KEY (experience_id) REFERENCES rsi_experiences(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS rsi_evaluations (
      id TEXT PRIMARY KEY,
      experience_id TEXT NOT NULL,
      evaluation_id TEXT NOT NULL UNIQUE,
      improvement_id TEXT NOT NULL,
      status TEXT NOT NULL,
      baseline_result TEXT NOT NULL,
      modified_result TEXT NOT NULL,
      metrics_comparison TEXT NOT NULL,
      regressions TEXT NOT NULL,
      security_assessment TEXT NOT NULL,
      criteria_met INTEGER NOT NULL,
      details TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      FOREIGN KEY (experience_id) REFERENCES rsi_experiences(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS rsi_human_decisions (
      id TEXT PRIMARY KEY,
      experience_id TEXT NOT NULL,
      type TEXT NOT NULL,
      cycle_id TEXT NOT NULL,
      approved INTEGER NOT NULL,
      reason TEXT,
      authorized_by TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      artifact_hash TEXT NOT NULL,
      FOREIGN KEY (experience_id) REFERENCES rsi_experiences(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS rsi_lessons (
      id TEXT PRIMARY KEY,
      experience_id TEXT NOT NULL,
      type TEXT NOT NULL,
      description TEXT NOT NULL,
      context TEXT NOT NULL,
      confidence TEXT NOT NULL,
      applicable_components TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (experience_id) REFERENCES rsi_experiences(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_rsi_experiences_cycle ON rsi_experiences(cycle_id);
    CREATE INDEX IF NOT EXISTS idx_rsi_experiences_type ON rsi_experiences(cycle_type);
    CREATE INDEX IF NOT EXISTS idx_rsi_experiences_outcome ON rsi_experiences(outcome);
    CREATE INDEX IF NOT EXISTS idx_rsi_diagnostics_component ON rsi_diagnostics(component);
    CREATE INDEX IF NOT EXISTS idx_rsi_proposals_improvement ON rsi_proposals(improvement_id);
  `);
}

/** Cria nova experiência RSI. */
export function createRSIExperience(
  db: DatabaseSync,
  cycleId: string,
  cycleType: "rsi" | "correction" | "evolution"
): EvolutionExperience {
  const now = new Date().toISOString();
  const experience: EvolutionExperience = {
    id: randomUUID(),
    cycleId,
    cycleType,
    phase: "INTROSPECTION",
    introspection: null,
    diagnosis: [],
    proposal: null,
    implementation: null,
    evaluation: null,
    humanDecisions: [],
    outcome: "inconclusive",
    metrics: {},
    lessons: [],
    createdAt: now,
    updatedAt: now,
  };

  db.prepare(`
    INSERT INTO rsi_experiences (
      id, cycle_id, cycle_type, phase, introspection, diagnosis, proposal,
      implementation, evaluation, human_decisions, outcome, metrics, lessons,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    experience.id,
    experience.cycleId,
    experience.cycleType,
    experience.phase,
    null,
    "[]",
    null,
    null,
    null,
    "[]",
    experience.outcome,
    "{}",
    "[]",
    experience.createdAt,
    experience.updatedAt,
  );

  return experience;
}

/** Atualiza fase da experiência. */
export function updateExperiencePhase(
  db: DatabaseSync,
  experienceId: string,
  phase: string
): void {
  db.prepare("UPDATE rsi_experiences SET phase = ?, updated_at = ? WHERE id = ?")
    .run(phase, new Date().toISOString(), experienceId);
}

/** Salva introspecção. */
export function saveIntrospection(
  db: DatabaseSync,
  experienceId: string,
  introspection: any
): void {
  db.prepare("UPDATE rsi_experiences SET introspection = ?, updated_at = ? WHERE id = ?")
    .run(JSON.stringify(introspection), new Date().toISOString(), experienceId);
}

/** Salva diagnósticos. */
export function saveDiagnostics(
  db: DatabaseSync,
  experienceId: string,
  diagnostics: any[]
): void {
  // Remove diagnósticos antigos
  db.prepare("DELETE FROM rsi_diagnostics WHERE experience_id = ?").run(experienceId);

  for (const diag of diagnostics) {
    db.prepare(`
      INSERT INTO rsi_diagnostics (
        id, experience_id, component, type, problem, evidence, severity,
        impact, probable_cause, confidence, suggestion, validation_criteria, timestamp
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      diag.id,
      experienceId,
      diag.component,
      diag.type,
      diag.problem,
      JSON.stringify(diag.evidence),
      diag.severity,
      diag.impact,
      diag.probableCause,
      diag.confidence,
      diag.suggestion,
      JSON.stringify(diag.validationCriteria),
      diag.timestamp,
    );
  }

  // Atualiza experiência
  db.prepare("UPDATE rsi_experiences SET diagnosis = ?, updated_at = ? WHERE id = ?")
    .run(JSON.stringify(diagnostics), new Date().toISOString(), experienceId);
}

/** Salva proposta. */
export function saveProposal(
  db: DatabaseSync,
  experienceId: string,
  proposal: any
): void {
  db.prepare("UPDATE rsi_experiences SET proposal = ?, updated_at = ? WHERE id = ?")
    .run(JSON.stringify(proposal), new Date().toISOString(), experienceId);

  db.prepare(`
    INSERT INTO rsi_proposals (
      id, experience_id, improvement_id, problem, hypothesis, objective,
      strategy, affected_files, risks, acceptance_criteria, current_metrics,
      expected_metrics, rollback_plan, dependencies, priority, estimated_effort,
      status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    randomUUID(),
    experienceId,
    proposal.improvementId,
    proposal.problem,
    proposal.hypothesis,
    proposal.objective,
    proposal.strategy,
    JSON.stringify(proposal.affectedFiles),
    JSON.stringify(proposal.risks),
    JSON.stringify(proposal.acceptanceCriteria),
    JSON.stringify(proposal.currentMetrics),
    JSON.stringify(proposal.expectedMetrics),
    proposal.rollbackPlan,
    JSON.stringify(proposal.dependencies),
    proposal.priority,
    proposal.estimatedEffort,
    proposal.status,
    proposal.createdAt,
  );
}

/** Salva implementação. */
export function saveImplementation(
  db: DatabaseSync,
  experienceId: string,
  implementation: any
): void {
  db.prepare("UPDATE rsi_experiences SET implementation = ?, updated_at = ? WHERE id = ?")
    .run(JSON.stringify(implementation), new Date().toISOString(), experienceId);

  db.prepare(`
    INSERT INTO rsi_implementations (
      id, experience_id, improvement_id, success, applied_files,
      created_files, removed_files, diff, static_analysis, test_result,
      error, timestamp
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    randomUUID(),
    experienceId,
    implementation.improvementId,
    implementation.success ? 1 : 0,
    JSON.stringify(implementation.appliedFiles),
    JSON.stringify(implementation.createdFiles),
    JSON.stringify(implementation.removedFiles),
    implementation.diff,
    JSON.stringify(implementation.staticAnalysis),
    implementation.testResult ? JSON.stringify(implementation.testResult) : null,
    implementation.error || null,
    implementation.timestamp,
  );
}

/** Salva avaliação. */
export function saveEvaluation(
  db: DatabaseSync,
  experienceId: string,
  evaluation: any
): void {
  db.prepare("UPDATE rsi_experiences SET evaluation = ?, updated_at = ? WHERE id = ?")
    .run(JSON.stringify(evaluation), new Date().toISOString(), experienceId);

  db.prepare(`
    INSERT INTO rsi_evaluations (
      id, experience_id, evaluation_id, improvement_id, status,
      baseline_result, modified_result, metrics_comparison,
      regressions, security_assessment, criteria_met, details, timestamp
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    randomUUID(),
    experienceId,
    evaluation.evaluationId,
    evaluation.improvementId,
    evaluation.status,
    JSON.stringify(evaluation.baselineResult),
    JSON.stringify(evaluation.modifiedResult),
    JSON.stringify(evaluation.metricsComparison),
    JSON.stringify(evaluation.regressions),
    JSON.stringify(evaluation.securityAssessment),
    evaluation.criteriaMet ? 1 : 0,
    evaluation.details,
    evaluation.timestamp,
  );
}

/** Salva decisão humana. */
export function saveHumanDecision(
  db: DatabaseSync,
  experienceId: string,
  decision: any
): void {
  db.prepare("UPDATE rsi_experiences SET human_decisions = ?, updated_at = ? WHERE id = ?")
    .run(JSON.stringify(decision), new Date().toISOString(), experienceId);

  db.prepare(`
    INSERT INTO rsi_human_decisions (
      id, experience_id, type, cycle_id, approved, reason,
      authorized_by, timestamp, artifact_hash
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    randomUUID(),
    experienceId,
    decision.type,
    decision.cycleId,
    decision.approved ? 1 : 0,
    decision.reason || null,
    decision.authorizedBy,
    decision.timestamp,
    decision.artifactHash,
  );
}

/** Salva lição aprendida. */
export function saveLesson(
  db: DatabaseSync,
  experienceId: string,
  lesson: any
): void {
  db.prepare("UPDATE rsi_experiences SET lessons = ?, updated_at = ? WHERE id = ?")
    .run(JSON.stringify(lesson), new Date().toISOString(), experienceId);

  db.prepare(`
    INSERT INTO rsi_lessons (
      id, experience_id, type, description, context, confidence,
      applicable_components, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    randomUUID(),
    experienceId,
    lesson.type,
    lesson.description,
    lesson.context,
    lesson.confidence,
    JSON.stringify(lesson.applicableComponents),
    lesson.createdAt,
  );
}

/** Finaliza experiência com resultado. */
export function finalizeExperience(
  db: DatabaseSync,
  experienceId: string,
  outcome: "success" | "partial" | "failed" | "rolled_back" | "inconclusive",
  metrics: Record<string, number>
): void {
  db.prepare("UPDATE rsi_experiences SET outcome = ?, metrics = ?, updated_at = ? WHERE id = ?")
    .run(outcome, JSON.stringify(metrics), new Date().toISOString(), experienceId);
}

/** Recupera experiência por ID. */
export function getExperience(db: DatabaseSync, experienceId: string): EvolutionExperience | null {
  const row = db.prepare("SELECT * FROM rsi_experiences WHERE id = ?").get(experienceId) as any;
  if (!row) return null;

  return {
    id: row.id,
    cycleId: row.cycle_id,
    cycleType: row.cycle_type,
    phase: row.phase,
    introspection: row.introspection ? JSON.parse(row.introspection) : null,
    diagnosis: row.diagnosis ? JSON.parse(row.diagnosis) : [],
    proposal: row.proposal ? JSON.parse(row.proposal) : null,
    implementation: row.implementation ? JSON.parse(row.implementation) : null,
    evaluation: row.evaluation ? JSON.parse(row.evaluation) : null,
    humanDecisions: row.human_decisions ? JSON.parse(row.human_decisions) : [],
    outcome: row.outcome,
    metrics: row.metrics ? JSON.parse(row.metrics) : {},
    lessons: row.lessons ? JSON.parse(row.lessons) : [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Recupera experiências por ciclo. */
export function getExperiencesByCycle(db: DatabaseSync, cycleId: string): EvolutionExperience[] {
  const rows = db.prepare("SELECT * FROM rsi_experiences WHERE cycle_id = ? ORDER BY created_at").all(cycleId) as any[];
  return rows.map((row) => ({
    id: row.id,
    cycleId: row.cycle_id,
    cycleType: row.cycle_type,
    phase: row.phase,
    introspection: row.introspection ? JSON.parse(row.introspection) : null,
    diagnosis: row.diagnosis ? JSON.parse(row.diagnosis) : [],
    proposal: row.proposal ? JSON.parse(row.proposal) : null,
    implementation: row.implementation ? JSON.parse(row.implementation) : null,
    evaluation: row.evaluation ? JSON.parse(row.evaluation) : null,
    humanDecisions: row.human_decisions ? JSON.parse(row.human_decisions) : [],
    outcome: row.outcome,
    metrics: row.metrics ? JSON.parse(row.metrics) : {},
    lessons: row.lessons ? JSON.parse(row.lessons) : [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

/** Consulta experiências por componente. */
export function getExperiencesByComponent(db: DatabaseSync, component: string): EvolutionExperience[] {
  const rows = db.prepare(`
    SELECT DISTINCT e.* FROM rsi_experiences e
    JOIN rsi_diagnostics d ON e.id = d.experience_id
    WHERE d.component LIKE ?
    ORDER BY e.created_at DESC
  `).all(`%${component}%`) as any[];
  return rows.map((row) => ({
    id: row.id,
    cycleId: row.cycle_id,
    cycleType: row.cycle_type,
    phase: row.phase,
    introspection: row.introspection ? JSON.parse(row.introspection) : null,
    diagnosis: row.diagnosis ? JSON.parse(row.diagnosis) : [],
    proposal: row.proposal ? JSON.parse(row.proposal) : null,
    implementation: row.implementation ? JSON.parse(row.implementation) : null,
    evaluation: row.evaluation ? JSON.parse(row.evaluation) : null,
    humanDecisions: row.human_decisions ? JSON.parse(row.human_decisions) : [],
    outcome: row.outcome,
    metrics: row.metrics ? JSON.parse(row.metrics) : {},
    lessons: row.lessons ? JSON.parse(row.lessons) : [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

/** Consulta experiências por tipo de problema. */
export function getExperiencesByProblemType(db: DatabaseSync, type: string): EvolutionExperience[] {
  const rows = db.prepare(`
    SELECT DISTINCT e.* FROM rsi_experiences e
    JOIN rsi_diagnostics d ON e.id = d.experience_id
    WHERE d.type = ?
    ORDER BY e.created_at DESC
  `).all(type) as any[];
  return rows.map((row) => ({
    id: row.id,
    cycleId: row.cycle_id,
    cycleType: row.cycle_type,
    phase: row.phase,
    introspection: row.introspection ? JSON.parse(row.introspection) : null,
    diagnosis: row.diagnosis ? JSON.parse(row.diagnosis) : [],
    proposal: row.proposal ? JSON.parse(row.proposal) : null,
    implementation: row.implementation ? JSON.parse(row.implementation) : null,
    evaluation: row.evaluation ? JSON.parse(row.evaluation) : null,
    humanDecisions: row.human_decisions ? JSON.parse(row.human_decisions) : [],
    outcome: row.outcome,
    metrics: row.metrics ? JSON.parse(row.metrics) : {},
    lessons: row.lessons ? JSON.parse(row.lessons) : [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

/** Consulta experiências por resultado. */
export function getExperiencesByOutcome(db: DatabaseSync, outcome: string): EvolutionExperience[] {
  const rows = db.prepare("SELECT * FROM rsi_experiences WHERE outcome = ? ORDER BY created_at DESC").all(outcome) as any[];
  return rows.map((row) => ({
    id: row.id,
    cycleId: row.cycle_id,
    cycleType: row.cycle_type,
    phase: row.phase,
    introspection: row.introspection ? JSON.parse(row.introspection) : null,
    diagnosis: row.diagnosis ? JSON.parse(row.diagnosis) : [],
    proposal: row.proposal ? JSON.parse(row.proposal) : null,
    implementation: row.implementation ? JSON.parse(row.implementation) : null,
    evaluation: row.evaluation ? JSON.parse(row.evaluation) : null,
    humanDecisions: row.human_decisions ? JSON.parse(row.human_decisions) : [],
    outcome: row.outcome,
    metrics: row.metrics ? JSON.parse(row.metrics) : {},
    lessons: row.lessons ? JSON.parse(row.lessons) : [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

/** Consulta lições aprendidas. */
export function getLessons(db: DatabaseSync, limit = 50): any[] {
  const rows = db.prepare("SELECT * FROM rsi_lessons ORDER BY created_at DESC LIMIT ?").all(limit) as any[];
  return rows.map((row) => ({
    id: row.id,
    experienceId: row.experience_id,
    type: row.type,
    description: row.description,
    context: row.context,
    confidence: row.confidence,
    applicableComponents: JSON.parse(row.applicable_components),
    createdAt: row.created_at,
  }));
}

/** Busca lições aplicáveis a um componente. */
export function getApplicableLessons(db: DatabaseSync, component: string): any[] {
  const rows = db.prepare(`
    SELECT * FROM rsi_lessons
    WHERE applicable_components LIKE ?
    ORDER BY created_at DESC
  `).all(`%${component}%`) as any[];
  return rows.map((row) => ({
    id: row.id,
    experienceId: row.experience_id,
    type: row.type,
    description: row.description,
    context: row.context,
    confidence: row.confidence,
    applicableComponents: JSON.parse(row.applicable_components),
    createdAt: row.created_at,
  }));
}

/** Obtém estatísticas de experiências. */
export function getExperienceStats(db: DatabaseSync): {
  total: number;
  byOutcome: Record<string, number>;
  byType: Record<string, number>;
  avgMetrics: Record<string, number>;
} {
  const total = (db.prepare("SELECT COUNT(*) as c FROM rsi_experiences").get() as any).c;

  const byOutcomeRows = db.prepare("SELECT outcome, COUNT(*) as c FROM rsi_experiences GROUP BY outcome").all() as any[];
  const byOutcome: Record<string, number> = {};
  for (const row of byOutcomeRows) byOutcome[row.outcome] = row.c;

  const byTypeRows = db.prepare("SELECT cycle_type, COUNT(*) as c FROM rsi_experiences GROUP BY cycle_type").all() as any[];
  const byType: Record<string, number> = {};
  for (const row of byTypeRows) byType[row.cycle_type] = row.c;

  // Métricas médias
  const metricsRows = db.prepare("SELECT metrics FROM rsi_experiences WHERE metrics != '{}'").all() as any[];
  const avgMetrics: Record<string, number> = {};
  const metricSums: Record<string, { sum: number; count: number }> = {};

  for (const row of metricsRows) {
    const metrics = JSON.parse(row.metrics);
    for (const [key, value] of Object.entries(metrics)) {
      if (typeof value === "number") {
        if (!metricSums[key]) metricSums[key] = { sum: 0, count: 0 };
        metricSums[key].sum += value;
        metricSums[key].count++;
      }
    }
  }

  for (const [key, { sum, count }] of Object.entries(metricSums)) {
    avgMetrics[key] = sum / count;
  }

  return { total, byOutcome, byType, avgMetrics };
}

/** Limpa experiências antigas. */
export function cleanupOldExperiences(db: DatabaseSync, maxAgeMs: number, batchSize = 100): number {
  const cutoff = new Date(Date.now() - maxAgeMs).toISOString();
  const rows = db.prepare(`
    SELECT id FROM rsi_experiences
    WHERE outcome IN ('success', 'failed', 'rolled_back', 'inconclusive')
    AND updated_at < ?
    LIMIT ?
  `).all(cutoff, batchSize) as { id: string }[];

  let deleted = 0;
  for (const row of rows) {
    db.prepare("DELETE FROM rsi_experiences WHERE id = ?").run(row.id);
    deleted++;
  }
  return deleted;
}