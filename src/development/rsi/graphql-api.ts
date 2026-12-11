/** API GraphQL para RSI (P7.3).
 * Schema e resolvers para consulta de ciclos, métricas, lições, aprovações. */

import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { parse, validate, execute, subscribe, GraphQLError } from "graphql";
import {
  buildSchema,
  GraphQLSchema,
  GraphQLObjectType,
  GraphQLString,
  GraphQLInt,
  GraphQLFloat,
  GraphQLBoolean,
  GraphQLList,
  GraphQLNonNull,
  GraphQLEnumType,
  GraphQLInputObjectType,
  GraphQLScalarType,
  Kind,
} from "graphql";
import type { DatabaseSync } from "node:sqlite";
import type { TenantContext } from "./multi-tenancy.ts";

/** Configuração da API GraphQL. */
export interface GraphQLAPIConfig {
  /** Porta do servidor. */
  port: number;
  /** Host. */
  host?: string;
  /** Path do endpoint. */
  path?: string;
  /** Contexto do tenant (para multi-tenancy). */
  tenantContext: TenantContext;
  /** Habilita GraphiQL. */
  graphiql?: boolean;
  /** Autenticação customizada. */
  authenticate?: (req: IncomingMessage) => Promise<TenantContext | null>;
}

/** Context passado para resolvers. */
export interface GraphQLContext {
  tenantContext: TenantContext;
  db: DatabaseSync;
  req: IncomingMessage;
}

/** Constrói schema GraphQL. */
function buildRSISchema(): GraphQLSchema {
  // Scalar customizado para DateTime
  const DateTime = new GraphQLScalarType({
    name: "DateTime",
    description: "ISO 8601 date-time string",
    serialize: (value) => value instanceof Date ? value.toISOString() : String(value),
    parseValue: (value) => new Date(String(value)),
    parseLiteral: (ast) => ast.kind === Kind.STRING ? new Date(ast.value) : null,
  });

  // Scalar para JSON
  const JSONObject = new GraphQLScalarType({
    name: "JSONObject",
    description: "Arbitrary JSON object",
    serialize: (value) => value,
    parseValue: (value) => value,
    parseLiteral: (ast) => {
      if (ast.kind === Kind.OBJECT) {
        return Object.fromEntries(ast.fields.map(f => [f.name.value, parseLiteralValue(f.value)]));
      }
      if (ast.kind === Kind.STRING) return JSON.parse(ast.value);
      return null;
    },
  });

  function parseLiteralValue(node: any): any {
    switch (node.kind) {
      case Kind.STRING: return node.value;
      case Kind.INT: return parseInt(node.value, 10);
      case Kind.FLOAT: return parseFloat(node.value);
      case Kind.BOOLEAN: return node.value;
      case Kind.NULL: return null;
      case Kind.LIST: return node.values.map(parseLiteralValue);
      case Kind.OBJECT: return Object.fromEntries(node.fields.map((f: any) => [f.name.value, parseLiteralValue(f.value)]));
      default: return null;
    }
  }

  return buildSchema(`
    scalar DateTime
    scalar JSONObject

    enum CyclePhase {
      IDLE
      INTROSPECTION
      DIAGNOSIS
      HYPOTHESIS
      PLANNING
      BASELINE_CAPTURE
      SANDBOX_CREATION
      IMPLEMENTATION
      STATIC_ANALYSIS
      TESTING
      INDEPENDENT_EVALUATION
      QUALITY_GATE
      HUMAN_REVIEW
      APPROVAL
      STAGING
      HUMAN_PUBLICATION_AUTHORIZATION
      PUBLICATION
      PUBLICATING
      POST_PUBLICATION_VALIDATION
      MEMORY_UPDATE
      COMPLETED
      FAILED
      CANCELLED
      ROLLED_BACK
    }

    enum CycleOutcome {
      SUCCESS
      PARTIAL
      FAILED
      ROLLED_BACK
      INCONCLUSIVE
    }

    enum LessonType {
      SUCCESS_PATTERN
      FAILURE_PATTERN
      RISK_IDENTIFIED
      STRATEGY_EFFECTIVE
      STRATEGY_INEFFECTIVE
    }

    enum LessonConfidence {
      OBSERVED
      INFERRED
      CONFIRMED
    }

    enum HumanDecisionType {
      EXECUTION_AUTHORIZATION
      REVIEW_APPROVAL
      PUBLICATION_AUTHORIZATION
    }

    type Diagnostic {
      id: String!
      component: String!
      type: String!
      problem: String!
      severity: String!
      confidence: Float!
      impact: String!
      probableCause: String!
      suggestion: String!
      timestamp: DateTime!
    }

    type AcceptanceCriterion {
      id: String!
      description: String!
      metric: String!
      currentValue: Float!
      targetValue: Float!
      operator: String!
      weight: Float!
    }

    type RiskAssessment {
      type: String!
      description: String!
      likelihood: String!
      impact: String!
      mitigation: String!
    }

    type ImprovementProposal {
      improvementId: String!
      problem: String!
      hypothesis: String!
      objective: String!
      strategy: String!
      affectedFiles: [String!]!
      risks: [RiskAssessment!]!
      acceptanceCriteria: [AcceptanceCriterion!]!
      currentMetrics: JSONObject
      expectedMetrics: JSONObject
      rollbackPlan: String!
      dependencies: [String!]!
      priority: String!
      estimatedEffort: String!
      createdAt: DateTime!
      status: String!
    }

    type StaticAnalysisError {
      file: String!
      line: Int!
      column: Int!
      message: String!
      code: String!
    }

    type StaticAnalysisResult {
      ok: Boolean!
      errors: [StaticAnalysisError!]!
      warnings: [StaticAnalysisError!]!
    }

    type TestRunResult {
      ok: Boolean!
      isolation: String!
      exitCode: Int
      signal: String
      timedOut: Boolean!
      durationMs: Float!
      testFiles: [String!]!
      output: String!
      report: String!
    }

    type ImplementationResult {
      improvementId: String!
      success: Boolean!
      appliedFiles: [String!]!
      createdFiles: [String!]!
      removedFiles: [String!]!
      diff: String!
      staticAnalysis: StaticAnalysisResult!
      testResult: TestRunResult
      error: String
      timestamp: DateTime!
    }

    type Regression {
      testFile: String!
      testName: String!
      baselineStatus: String!
      modifiedStatus: String!
      errorMessage: String
    }

    type SecurityIssue {
      type: String!
      file: String!
      line: Int!
      description: String!
      severity: String!
    }

    type SecurityAssessment {
      ok: Boolean!
      issues: [SecurityIssue!]!
    }

    type MetricsComparison {
      metric: String!
      baseline: Float!
      modified: Float!
      delta: Float!
      deltaPercent: Float!
      improved: Boolean!
    }

    type EvaluationResult {
      evaluationId: String!
      improvementId: String!
      status: String!
      baselineResult: TestRunResult!
      modifiedResult: TestRunResult!
      metricsComparison: [MetricsComparison!]!
      regressions: [Regression!]!
      securityAssessment: SecurityAssessment!
      criteriaMet: Boolean!
      details: String!
      timestamp: DateTime!
    }

    type ExperienceMetrics {
      testPassRate: Float
      qualityGatePass: Float
      durationMs: Float
      filesChanged: Float
      regressions: Float
      securityIssues: Float
    }

    type EvolutionExperience {
      id: String!
      cycleId: String!
      cycleType: String!
      phase: CyclePhase!
      outcome: CycleOutcome
      introspection: JSONObject
      diagnostics: [Diagnostic!]!
      proposal: ImprovementProposal
      implementation: ImplementationResult
      evaluation: EvaluationResult
      humanDecisions: [HumanDecision!]!
      metrics: ExperienceMetrics
      lessons: [Lesson!]!
      createdAt: DateTime!
      updatedAt: DateTime!
    }

    type Lesson {
      id: String!
      type: LessonType!
      description: String!
      context: String!
      confidence: LessonConfidence!
      applicableComponents: [String!]!
      createdAt: DateTime!
    }

    type HumanDecision {
      id: String!
      type: HumanDecisionType!
      cycleId: String!
      approved: Boolean!
      reason: String
      authorizedBy: String!
      timestamp: DateTime!
      artifactHash: String!
    }

    type CycleSummary {
      id: String!
      cycleId: String!
      phase: CyclePhase!
      outcome: CycleOutcome
      createdAt: DateTime!
      updatedAt: DateTime!
      metrics: ExperienceMetrics
    }

    type MetricsSummary {
      totalCycles: Int!
      successful: Int!
      failed: Int!
      rolledBack: Int!
      avgDurationMs: Float
      avgTestPassRate: Float
      avgFilesChanged: Float
      totalRegressions: Float
      successRate: Float!
      phaseDistribution: [PhaseCount!]!
      humanDecisions: [DecisionCount!]!
    }

    type PhaseCount {
      phase: String!
      count: Int!
    }

    type DecisionCount {
      type: String!
      approved: Boolean!
      count: Int!
    }

    type PendingApproval {
      cycleId: String!
      phase: CyclePhase!
      createdAt: DateTime!
      proposal: ImprovementProposal
    }

    type DashboardState {
      cycles: [CycleSummary!]!
      metrics: MetricsSummary!
      pendingApprovals: [PendingApproval!]!
      recentEvents: [EventLog!]!
    }

    type EventLog {
      type: String!
      cycleId: String!
      phase: String!
      timestamp: DateTime!
      outcome: String
    }

    input CycleFilter {
      phase: CyclePhase
      outcome: CycleOutcome
      limit: Int
      offset: Int
    }

    input LessonFilter {
      type: LessonType
      confidence: LessonConfidence
      component: String
      limit: Int
    }

    type Query {
      # Experiências/Ciclos
      experience(id: String!): EvolutionExperience
      experiences(filter: CycleFilter): [EvolutionExperience!]!
      cycleSummary(filter: CycleFilter): [CycleSummary!]!

      # Métricas
      metrics: MetricsSummary!

      # Lições
      lessons(filter: LessonFilter): [Lesson!]!

      # Aprovações pendentes
      pendingApprovals: [PendingApproval!]!

      # Dashboard completo
      dashboard: DashboardState!

      # Health check
      health: String!
    }

    type Mutation {
      # Dispara ciclo RSI (requer aprovação humana via callbacks)
      triggerRSICycle(objective: String!): CycleSummary!

      # Aprovações humanas (integração com human-approval)
      approveExecution(cycleId: String!, approved: Boolean!, reason: String): Boolean!
      approveReview(cycleId: String!, approved: Boolean!, reason: String): Boolean!
      approvePublication(cycleId: String!, approved: Boolean!, reason: String): Boolean!
    }

    type Subscription {
      # Eventos em tempo real
      cycleEvents: EventLog!
      cycleUpdates(cycleId: String): EventLog!
    }
  `);
}

/** Cria resolvers. */
function createResolvers(tenantContext: TenantContext) {
  const { db } = tenantContext;

  return {
    Query: {
      experience: async (_: any, { id }: { id: string }) => {
        const row = db.prepare("SELECT * FROM experiences WHERE id = ? AND tenant_id = ?").get(id, tenantContext.tenantId) as any;
        if (!row) return null;
        return formatExperience(row, db, tenantContext.tenantId);
      },

      experiences: async (_: any, { filter }: { filter?: any }) => {
        let sql = "SELECT * FROM experiences WHERE tenant_id = ? AND cycle_type = 'rsi'";
        const params: any[] = [tenantContext.tenantId];

        if (filter?.phase) {
          sql += " AND phase = ?";
          params.push(filter.phase);
        }
        if (filter?.outcome) {
          sql += " AND outcome = ?";
          params.push(filter.outcome);
        }
        sql += " ORDER BY created_at DESC";
        if (filter?.limit) {
          sql += " LIMIT ?";
          params.push(filter.limit);
        }
        if (filter?.offset) {
          sql += " OFFSET ?";
          params.push(filter.offset);
        }

        const rows = db.prepare(sql).all(...params) as any[];
        return rows.map(r => formatExperience(r, db, tenantContext.tenantId));
      },

      cycleSummary: async (_: any, { filter }: { filter?: any }) => {
        let sql = "SELECT id, cycle_id, phase, outcome, created_at, updated_at, metrics FROM experiences WHERE tenant_id = ? AND cycle_type = 'rsi'";
        const params: any[] = [tenantContext.tenantId];

        if (filter?.phase) {
          sql += " AND phase = ?";
          params.push(filter.phase);
        }
        if (filter?.outcome) {
          sql += " AND outcome = ?";
          params.push(filter.outcome);
        }
        sql += " ORDER BY created_at DESC";
        if (filter?.limit) {
          sql += " LIMIT ?";
          params.push(filter.limit);
        }
        if (filter?.offset) {
          sql += " OFFSET ?";
          params.push(filter.offset);
        }

        const rows = db.prepare(sql).all(...params) as any[];
        return rows.map(r => ({
          id: r.id,
          cycleId: r.cycle_id,
          phase: r.phase,
          outcome: r.outcome,
          createdAt: r.created_at,
          updatedAt: r.updated_at,
          metrics: r.metrics ? JSON.parse(r.metrics) : null,
        }));
      },

      metrics: async () => {
        const stats = db.prepare(`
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
          FROM experiences WHERE tenant_id = ? AND cycle_type = 'rsi'
        `).get(tenantContext.tenantId) as any;

        const phaseDist = db.prepare(`
          SELECT phase, COUNT(*) as count FROM experiences WHERE tenant_id = ? AND cycle_type = 'rsi' GROUP BY phase
        `).all(tenantContext.tenantId) as any[];

        const humanStats = db.prepare(`
          SELECT type, approved, COUNT(*) as count FROM human_decisions WHERE tenant_id = ? GROUP BY type, approved
        `).all(tenantContext.tenantId) as any[];

        return {
          totalCycles: stats.total_cycles || 0,
          successful: stats.successful || 0,
          failed: stats.failed || 0,
          rolledBack: stats.rolled_back || 0,
          avgDurationMs: stats.avg_duration_ms,
          avgTestPassRate: stats.avg_test_pass_rate,
          avgFilesChanged: stats.avg_files_changed,
          totalRegressions: stats.total_regressions || 0,
          successRate: stats.total_cycles > 0 ? (stats.successful / stats.total_cycles) * 100 : 0,
          phaseDistribution: phaseDist.map(p => ({ phase: p.phase, count: p.count })),
          humanDecisions: humanStats.map(h => ({ type: h.type, approved: h.approved === 1, count: h.count })),
        };
      },

      lessons: async (_: any, { filter }: { filter?: any }) => {
        let sql = "SELECT * FROM lessons WHERE tenant_id = ?";
        const params: any[] = [tenantContext.tenantId];

        if (filter?.type) {
          sql += " AND type = ?";
          params.push(filter.type);
        }
        if (filter?.confidence) {
          sql += " AND confidence = ?";
          params.push(filter.confidence);
        }
        if (filter?.component) {
          sql += " AND EXISTS (SELECT 1 FROM json_each(applicable_components) WHERE value = ?)";
          params.push(filter.component);
        }
        sql += " ORDER BY created_at DESC";
        if (filter?.limit) {
          sql += " LIMIT ?";
          params.push(filter.limit);
        }

        const rows = db.prepare(sql).all(...params) as any[];
        return rows.map(r => ({
          id: r.id,
          type: r.type,
          description: r.description,
          context: r.context,
          confidence: r.confidence,
          applicableComponents: JSON.parse(r.applicable_components),
          createdAt: r.created_at,
        }));
      },

      pendingApprovals: async () => {
        const states = ["HUMAN_REVIEW", "APPROVAL", "HUMAN_PUBLICATION_AUTHORIZATION"];
        const placeholders = states.map(() => "?").join(",");
        
        const rows = db.prepare(`
          SELECT * FROM experiences 
          WHERE tenant_id = ? AND cycle_type = 'rsi' AND phase IN (${placeholders})
          ORDER BY created_at DESC
        `).all(tenantContext.tenantId, ...states) as any[];

        return rows.map(r => ({
          cycleId: r.cycle_id,
          phase: r.phase,
          createdAt: r.created_at,
          proposal: r.proposal ? JSON.parse(r.proposal) : null,
        }));
      },

      dashboard: async () => {
        const [cycles, metrics, pendingApprovals, recentEvents] = await Promise.all([
          (async () => {
            const rows = db.prepare(`
              SELECT id, cycle_id, phase, outcome, created_at, updated_at, metrics 
              FROM experiences WHERE tenant_id = ? AND cycle_type = 'rsi' 
              ORDER BY created_at DESC LIMIT 10
            `).all(tenantContext.tenantId) as any[];
            return rows.map(r => ({
              id: r.id,
              cycleId: r.cycle_id,
              phase: r.phase,
              outcome: r.outcome,
              createdAt: r.created_at,
              updatedAt: r.updated_at,
              metrics: r.metrics ? JSON.parse(r.metrics) : null,
            }));
          })(),
          (async () => {
            const stats = db.prepare(`
              SELECT
                COUNT(*) as total_cycles,
                SUM(CASE WHEN outcome = 'success' THEN 1 ELSE 0 END) as successful,
                SUM(CASE WHEN outcome = 'failed' THEN 1 ELSE 0 END) as failed,
                SUM(CASE WHEN outcome = 'rolled_back' THEN 1 ELSE 0 END) as rolled_back
              FROM experiences WHERE tenant_id = ? AND cycle_type = 'rsi'
            `).get(tenantContext.tenantId) as any;
            return {
              totalCycles: stats.total_cycles || 0,
              successful: stats.successful || 0,
              failed: stats.failed || 0,
              rolledBack: stats.rolled_back || 0,
              avgDurationMs: 0,
              avgTestPassRate: 0,
              avgFilesChanged: 0,
              totalRegressions: 0,
              successRate: stats.total_cycles > 0 ? (stats.successful / stats.total_cycles) * 100 : 0,
              phaseDistribution: [],
              humanDecisions: [],
            };
          })(),
          (async () => {
            const states = ["HUMAN_REVIEW", "APPROVAL", "HUMAN_PUBLICATION_AUTHORIZATION"];
            const placeholders = states.map(() => "?").join(",");
            const rows = db.prepare(`
              SELECT * FROM experiences 
              WHERE tenant_id = ? AND cycle_type = 'rsi' AND phase IN (${placeholders})
              ORDER BY created_at DESC
            `).all(tenantContext.tenantId, ...states) as any[];
            return rows.map(r => ({
              cycleId: r.cycle_id,
              phase: r.phase,
              createdAt: r.created_at,
              proposal: r.proposal ? JSON.parse(r.proposal) : null,
            }));
          })(),
          (async () => {
            const rows = db.prepare(`
              SELECT cycle_id, phase, updated_at as timestamp, outcome
              FROM experiences WHERE tenant_id = ? AND cycle_type = 'rsi'
              ORDER BY updated_at DESC LIMIT 20
            `).all(tenantContext.tenantId) as any[];
            return rows.map(r => ({
              type: `phase_${r.phase.toLowerCase()}`,
              cycleId: r.cycle_id,
              phase: r.phase,
              timestamp: r.timestamp,
              outcome: r.outcome,
            }));
          })(),
        ]);

        return { cycles, metrics, pendingApprovals, recentEvents };
      },

      health: () => "ok",
    },

    Mutation: {
      triggerRSICycle: async (_: any, { objective }: { objective: string }) => {
        // Em produção, dispararia runRSI assincronamente
        // Por ora, retorna erro indicando que precisa de integração
        throw new GraphQLError("triggerRSICycle requer integração com orchestrator assíncrono");
      },

      approveExecution: async (_: any, { cycleId, approved, reason }: { cycleId: string; approved: boolean; reason: string }) => {
        // Registra decisão humana
        db.prepare(`
          INSERT INTO human_decisions (id, type, cycle_id, approved, reason, authorized_by, timestamp, artifact_hash, tenant_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          `dec-${Date.now()}`,
          "execution_authorization",
          cycleId,
          approved ? 1 : 0,
          reason,
          "graphql-api",
          new Date().toISOString(),
          "",
          tenantContext.tenantId
        );
        return approved;
      },

      approveReview: async (_: any, { cycleId, approved, reason }: { cycleId: string; approved: boolean; reason: string }) => {
        db.prepare(`
          INSERT INTO human_decisions (id, type, cycle_id, approved, reason, authorized_by, timestamp, artifact_hash, tenant_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          `dec-${Date.now()}`,
          "review_approval",
          cycleId,
          approved ? 1 : 0,
          reason,
          "graphql-api",
          new Date().toISOString(),
          "",
          tenantContext.tenantId
        );
        return approved;
      },

      approvePublication: async (_: any, { cycleId, approved, reason }: { cycleId: string; approved: boolean; reason: string }) => {
        db.prepare(`
          INSERT INTO human_decisions (id, type, cycle_id, approved, reason, authorized_by, timestamp, artifact_hash, tenant_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          `dec-${Date.now()}`,
          "publication_authorization",
          cycleId,
          approved ? 1 : 0,
          reason,
          "graphql-api",
          new Date().toISOString(),
          "",
          tenantContext.tenantId
        );
        return approved;
      },
    },

    Subscription: {
      cycleEvents: {
        subscribe: async function* () {
          // Em produção, conectaria a event emitter
          // Placeholder para demonstração
          yield { cycleEvents: { type: "health_check", cycleId: "", phase: "IDLE", timestamp: new Date().toISOString() } };
        },
      },
    },
  };
}

/** Formata experiência completa. */
function formatExperience(row: any, db: DatabaseSync, tenantId: string): any {
  const [diagnostics, proposal, implementation, evaluation, humanDecisions, lessons] = [
    db.prepare("SELECT * FROM diagnostics WHERE experience_id = ? AND tenant_id = ?").all(row.id, tenantId),
    db.prepare("SELECT * FROM proposals WHERE experience_id = ? AND tenant_id = ?").get(row.id, tenantId),
    db.prepare("SELECT * FROM implementations WHERE experience_id = ? AND tenant_id = ?").get(row.id, tenantId),
    db.prepare("SELECT * FROM evaluations WHERE experience_id = ? AND tenant_id = ?").get(row.id, tenantId),
    db.prepare("SELECT * FROM human_decisions WHERE cycle_id = ? AND tenant_id = ?").all(row.cycle_id, tenantId),
    db.prepare("SELECT * FROM lessons WHERE experience_id = ? AND tenant_id = ?").all(row.id, tenantId),
  ];

  return {
    id: row.id,
    cycleId: String(row.cycle_id),
    cycleType: String(row.cycle_type),
    phase: String(row.phase),
    outcome: String(row.outcome),
    introspection: row.introspection ? JSON.parse(String(row.introspection)) : null,
    diagnostics: diagnostics.map((d: any) => ({ ...d, evidence: JSON.parse(String(d.evidence)) })),
    proposal: proposal ? { 
      ...proposal, 
      risks: JSON.parse(String(proposal.risks)), 
      acceptanceCriteria: JSON.parse(String(proposal.acceptance_criteria)), 
      affectedFiles: JSON.parse(String(proposal.affected_files)) 
    } : null,
    implementation: implementation ? { 
      ...implementation, 
      appliedFiles: JSON.parse(String(implementation.applied_files)), 
      staticAnalysis: JSON.parse(String(implementation.static_analysis)), 
      testResult: implementation.test_result ? JSON.parse(String(implementation.test_result)) : null 
    } : null,
    evaluation: evaluation ? { 
      ...evaluation, 
      metricsComparison: JSON.parse(String(evaluation.metrics_comparison)), 
      regressions: JSON.parse(String(evaluation.regressions)), 
      securityAssessment: JSON.parse(String(evaluation.security_assessment)) 
    } : null,
    humanDecisions,
    metrics: row.metrics ? JSON.parse(String(row.metrics)) : null,
    lessons: lessons.map((l: any) => ({ 
      ...l, 
      applicableComponents: JSON.parse(String(l.applicable_components)) 
    })),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

/** Servidor GraphQL HTTP. */
export class RSIGraphQLServer {
  private config: GraphQLAPIConfig;
  private schema: GraphQLSchema;
  private server: ReturnType<typeof createServer>;

  constructor(config: GraphQLAPIConfig) {
    this.config = {
      path: "/graphql",
      graphiql: true,
      ...config,
    };
    this.schema = buildRSISchema();
    this.server = createServer(this.handleRequest.bind(this));
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = req.url || "";
    const path = this.config.path || "/graphql";

    // GraphiQL
    if (this.config.graphiql && url === path && req.method === "GET") {
      const accept = req.headers.accept || "";
      if (accept.includes("text/html")) {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(this.getGraphiQLHTML());
        return;
      }
    }

    // GraphQL endpoint
    if (url.startsWith(path) && (req.method === "POST" || req.method === "GET")) {
      await this.handleGraphQL(req, res);
      return;
    }

    res.writeHead(404);
    res.end("Not Found");
  }

  private async handleGraphQL(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let query: string;
    let variables: Record<string, any> = {};
    let operationName: string | undefined;

    if (req.method === "GET") {
      const urlObj = new URL(req.url || "", `http://${req.headers.host}`);
      query = urlObj.searchParams.get("query") || "";
      const vars = urlObj.searchParams.get("variables");
      if (vars) variables = JSON.parse(vars);
      operationName = urlObj.searchParams.get("operationName") || undefined;
    } else {
      const body = await this.readBody(req);
      const parsed = JSON.parse(body);
      query = parsed.query;
      variables = parsed.variables || {};
      operationName = parsed.operationName;
    }

    if (!query) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ errors: [{ message: "Query obrigatória" }] }));
      return;
    }

    // Autenticação
    let tenantContext = this.config.tenantContext;
    if (this.config.authenticate) {
      const authContext = await this.config.authenticate(req);
      if (!authContext) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ errors: [{ message: "Não autorizado" }] }));
        return;
      }
      tenantContext = authContext;
    }

    const context: GraphQLContext = {
      tenantContext,
      db: tenantContext.db,
      req,
    };

    try {
      const document = parse(query);
      const validationErrors = validate(this.schema, document);
      if (validationErrors.length > 0) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ errors: validationErrors.map(e => ({ message: e.message })) }));
        return;
      }

      const result = await execute({
        schema: this.schema,
        document,
        rootValue: null,
        contextValue: context,
        variableValues: variables,
        operationName,
      });

      res.writeHead(result.errors ? 400 : 200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(result));
    } catch (error) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ errors: [{ message: error instanceof Error ? error.message : String(error) }] }));
    }
  }

  private readBody(req: IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
      let data = "";
      req.on("data", chunk => data += chunk);
      req.on("end", () => resolve(data));
      req.on("error", reject);
    });
  }

  private getGraphiQLHTML(): string {
    const endpoint = this.config.path || "/graphql";
    return `<!DOCTYPE html>
<html>
<head>
  <title>Lucky RSI GraphiQL</title>
  <link rel="stylesheet" href="https://unpkg.com/graphiql@2/graphiql.min.css" />
  <style>body { margin: 0; height: 100vh; }</style>
</head>
<body>
  <div id="graphiql">Carregando...</div>
  <script src="https://unpkg.com/react@18/umd/react.production.min.js" crossorigin></script>
  <script src="https://unpkg.com/react-dom@18/umd/react-dom.production.min.js" crossorigin></script>
  <script src="https://unpkg.com/graphiql@2/graphiql.min.js" crossorigin></script>
  <script>
    const fetcher = (graphqlParams) => fetch('${endpoint}', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(graphqlParams),
      credentials: 'include',
    }).then(res => res.json());

    ReactDOM.createRoot(document.getElementById('graphiql')).render(
      React.createElement(GraphiQL, { fetcher })
    );
  </script>
</body>
</html>`;
  }

  /** Inicia servidor. */
  async start(): Promise<void> {
    const host = this.config.host || "0.0.0.0";
    const port = this.config.port;

    await new Promise<void>((resolve, reject) => {
      this.server.listen(port, host, () => resolve());
      this.server.on("error", reject);
    });

    console.log(`[GraphQL] Servidor rodando em http://${host}:${port}${this.config.path}`);
    if (this.config.graphiql) {
      console.log(`[GraphQL] GraphiQL disponível em http://${host}:${port}${this.config.path}`);
    }
  }

  /** Para servidor. */
  async stop(): Promise<void> {
    await new Promise<void>((resolve) => {
      this.server.close(() => resolve());
    });
    console.log("[GraphQL] Servidor parado");
  }
}

/** Cria servidor GraphQL. */
export function createGraphQLServer(config: GraphQLAPIConfig): RSIGraphQLServer {
  return new RSIGraphQLServer(config);
}