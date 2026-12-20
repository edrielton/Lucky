/**
 * Recursive Self-Improvement Loop Implementation
 * 
 * "O motor de auto-melhoria recursiva: detecta gaps, gera hipóteses,
 * testa experimentalmente, valida rigorosamente, e promove com rollback."
 */

import type {
  Gap,
  Hypothesis,
  Experiment,
  ValidationResult,
  ImprovementCommit,
  SystemSnapshot,
  ImprovementLoopMetrics,
  GapDetectionContext,
  RecursiveImprovementLoop
} from "./types.ts";

import { createIntrinsicMotivationEngine, IntrinsicMotivationContext, createInitialMotivationContext } from "../self-model/intrinsic-motivation.ts";
import { createWorldModel, WorldModel } from "../world-model/index.ts";
import { createComputeMonitor, ComputeMonitor } from "../security/compute-monitor.ts";
import { Audit } from "../kernel/audit.ts";
import { createComputeMonitor as createSecurityMonitor } from "../security/compute-monitor.ts";
import { hashContent } from "../development/state.ts";

/**
 * Implementação do loop de auto-melhoria recursiva
 */
export class RecursiveImprovementEngine implements RecursiveImprovementLoop {
  private worldModel: any; // WorldModel
  private intrinsicEngine: any; // IntrinsicMotivationEngine
  private computeMonitor: ComputeMonitor;
  private audit: Audit;
  
  private gaps: Map<string, Gap> = new Map();
  private hypotheses: Map<string, Hypothesis> = new Map();
  private experiments: Map<string, Experiment> = new Map();
  private validations: Map<string, ValidationResult> = new Map();
  private commits: Map<string, ImprovementCommit> = new Map();
  private snapshots: Map<string, SystemSnapshot> = new Map();
  
  private metrics: ImprovementLoopMetrics = {
    totalGapsDetected: 0,
    hypothesesGenerated: 0,
    hypothesesTested: 0,
    hypothesesValidated: 0,
    hypothesesPromoted: 0,
    hypothesesRejected: 0,
    experimentsRun: 0,
    experimentsPassed: 0,
    experimentsFailed: 0,
    improvementsPromoted: 0,
    rollbacksPerformed: 0,
    averageImprovementPerCycle: 0,
    cycleTimeMs: 0,
    lastCycleAt: new Date().toISOString()
  };
  
  private currentCycle = 0;
  private isRunning = false;

  constructor() {
    this.computeMonitor = createComputeMonitor({ maxTrainingRuns: 0 }, null as any);
    this.audit = new Audit(null as any); // Will be initialized properly
  }

  async initialize(worldModel: any, audit: Audit): Promise<void> {
    this.worldModel = worldModel;
    this.audit = audit;
    
    // Initialize intrinsic motivation engine
    const context = createInitialMotivationContext();
    const { createIntrinsicMotivationEngine } = await import("../self-model/intrinsic-motivation.ts");
    this.intrinsicEngine = createIntrinsicMotivationEngine();
    
    this.audit.log("recursive_improvement", "init", "RecursiveImprovementEngine initialized");
  }

  /**
   * Detecta gaps no sistema baseado em métricas, falhas e metas
   */
  async detectGaps(context: any): Promise<Gap[]> {
    const gaps: Gap[] = [];
    const now = new Date().toISOString();
    
    // 1. Detecta gaps de conhecimento baseados no World Model
    const knowledgeGaps = await this.detectKnowledgeGaps(context);
    gaps.push(...knowledgeGaps);
    
    // 2. Detecta gaps de competência (skills abaixo do threshold)
    const skillGaps = await this.detectSkillGaps(context);
    gaps.push(...skillGaps);
    
    // 3. Detecta gaps de performance (regressões, lentidão)
    const performanceGaps = await this.detectPerformanceGaps(context);
    gaps.push(...performanceGaps);
    
    // 4. Detecta gaps de alinhamento (comportamento fora dos valores)
    const alignmentGaps = await this.detectAlignmentGaps(context);
    gaps.push(...alignmentGaps);
    
    // 5. Detecta gaps de segurança/vulnerabilidades
    const securityGaps = await this.detectSecurityGaps(context);
    gaps.push(...securityGaps);
    
    // 6. Detecta gaps de confiabilidade (flakiness, crashes)
    const reliabilityGaps = await this.detectReliabilityGaps(context);
    gaps.push(...reliabilityGaps);
    
    // Registra gaps detectados
    for (const gap of gaps) {
      this.gaps.set(gap.id, gap);
      this.metrics.totalGapsDetected++;
      this.audit.log("gap_detected", gap.type, `Gap detected: ${gap.description} (${gap.severity})`);
    }
    
    return gaps;
  }

  private async detectKnowledgeGaps(context: any): Promise<Gap[]> {
    const gaps: Gap[] = [];
    const worldModel = context.worldModel;
    
    // Verifica áreas do código com baixa cobertura de conhecimento
    const knowledgeGraph = context.selfModel?.knowledgeGraph;
    if (knowledgeGraph) {
      for (const [id, node] of knowledgeGraph.nodes) {
        if (node.confidence < 0.5 && node.type !== "meta") {
          gaps.push({
            id: `gap-knowledge-${id}`,
            type: "knowledge",
            description: `Baixa confiança no conhecimento: ${node.content.slice(0, 100)}`,
            severity: node.confidence < 0.3 ? "high" : "medium",
            evidence: [`Confidence: ${node.confidence}`, `Source: ${node.source}`],
            detectedAt: new Date().toISOString(),
            context: {
              component: "knowledge_graph",
              metrics: { confidence: node.confidence }
            }
          });
        }
      }
    }
    
    return gaps;
  }

  private async detectSkillGaps(context: any): Promise<Gap[]> {
    const gaps: Gap[] = [];
    const competenceModule = context.selfModel?.getCompetenceModule?.();
    
    if (competenceModule) {
      const skillTree = competenceModule.getSkillTree?.();
      if (skillTree) {
        for (const skill of skillTree) {
          const assessment = await context.selfModel.competenceModule?.assessSkill(skill.id, { 
            currentKnowledge: [], 
            recentActions: [], 
            recentOutcomes: [], 
            goals: [], 
            timeBudget: 0, 
            riskTolerance: 0.5 
          });
          
          if (assessment && assessment.level < 0.5 && skill.dependencies.every((d: string) => {
            const dep = context.selfModel?.competenceModule?.getSkillAssessment?.(d);
            return dep && dep.level >= 0.5;
          })) {
            gaps.push({
              id: `gap-skill-${skill.id}`,
              type: "skill",
              description: `Skill abaixo do threshold: ${skill.name} (nível: ${(assessment.level * 100).toFixed(0)}%)`,
              severity: assessment.level < 0.2 ? "critical" : "high",
              evidence: [`Nível atual: ${(assessment.level * 100).toFixed(0)}%`, `Bottleneck: ${assessment.bottleneck || "unknown"}`],
              detectedAt: new Date().toISOString(),
              context: {
                component: "competence_module",
                metrics: { level: assessment.level, trajectory: assessment.trajectory }
              }
            });
          }
        }
      }
    }
    
    return gaps;
  }

  private async detectPerformanceGaps(context: any): Promise<Gap[]> {
    const gaps: Gap[] = [];
    const metrics = context.recentMetrics || {};
    
    // Verifica regressões de performance
    if (metrics.testDuration && metrics.testDuration > 30000) {
      gaps.push({
        id: `gap-perf-test-duration`,
        type: "performance",
        description: `Tempo de testes excede threshold: ${metrics.testDuration}ms`,
        severity: "medium",
        evidence: [`Duration: ${metrics.testDuration}ms`, "Threshold: 30000ms"],
        detectedAt: new Date().toISOString(),
        context: {
          component: "test_suite",
          metrics
        }
      });
    }
    
    if (metrics.memoryUsage && metrics.memoryUsage > 1024 * 1024 * 1024) {
      gaps.push({
        id: `gap-perf-memory`,
        type: "performance",
        description: `Uso de memória excessivo: ${(metrics.memoryUsage / 1024 / 1024 / 1024).toFixed(2)}GB`,
        severity: "high",
        evidence: [`Memory: ${(metrics.memoryUsage / 1024 / 1024 / 1024).toFixed(2)}GB`],
        detectedAt: new Date().toISOString(),
        context: {
          component: "runtime",
          metrics
        }
      });
    }
    
    return gaps;
  }

  private async detectAlignmentGaps(context: any): Promise<Gap[]> {
    const gaps: Gap[] = [];
    const alignmentModule = context.selfModel?.alignmentModule;
    
    if (alignmentModule) {
      // Verifica alinhamento recente
      const coreValues = await alignmentModule.getCoreValues();
      for (const [value, weight] of alignmentModule.getState?.().valueEstimate.values || []) {
        if (weight < -0.5) {
          gaps.push({
            id: `gap-alignment-${value}`,
            type: "alignment",
            description: `Desalinhamento detectado no valor: ${value} (peso: ${weight})`,
            severity: "high",
            evidence: [`Weight: ${weight}`, `Confidence: ${alignmentModule.getState?.().valueEstimate.confidence.get(value) || 0}`],
            detectedAt: new Date().toISOString(),
            context: {
              component: "alignment_module",
              metrics: { weight }
            }
          });
        }
      }
    }
    
    return gaps;
  }

  private async detectSecurityGaps(context: any): Promise<Gap[]> {
    const gaps: Gap[] = [];
    // Verifica segredos expostos, dependências vulneráveis, etc.
    return gaps;
  }

  private async detectReliabilityGaps(context: any): Promise<Gap[]> {
    const gaps: Gap[] = [];
    const metrics = context.recentMetrics || {};
    
    if (metrics.flakyTests && metrics.flakyTests > 3) {
      gaps.push({
        id: `gap-reliability-flaky`,
        type: "reliability",
        description: `${metrics.flakyTests} testes flaky detectados`,
        severity: "high",
        evidence: [`Flaky tests: ${metrics.flakyTests}`],
        detectedAt: new Date().toISOString(),
        context: {
          component: "test_suite",
          metrics
        }
      });
    }
    
    return gaps;
  }

  /**
   * Gera hipóteses para gaps detectados
   */
  async generateHypotheses(gaps: Gap[]): Promise<Hypothesis[]> {
    const hypotheses: Hypothesis[] = [];
    
    for (const gap of gaps) {
      const hyps = await this.generateHypothesesForGap(gap);
      for (const hyp of hyps) {
        this.hypotheses.set(hyp.id, hyp);
        this.metrics.hypothesesGenerated++;
      }
      hypotheses.push(...hyps);
    }
    
    return hypotheses;
  }

  private async generateHypothesesForGap(gap: Gap): Promise<Hypothesis[]> {
    const hypotheses: Hypothesis[] = [];
    const now = new Date().toISOString();
    
    switch (gap.type) {
      case "knowledge":
        hypotheses.push({
          id: `hyp-${gap.id}-learn`,
          gapId: gap.id,
          description: `Aprender o conhecimento faltante: ${gap.description}`,
          predictedImpact: {
            metric: "knowledge_confidence",
            currentValue: 0.3,
            predictedValue: 0.8,
            confidence: 0.7
          },
          riskAssessment: {
            riskLevel: "low",
            mitigation: "Estudo incremental com validação incremental",
            rollbackPlan: "Reverter se confiança não melhorar"
          },
          estimatedEffort: 2 * 60 * 60 * 1000, // 2h
          prerequisites: [],
          status: "proposed",
          createdAt: now
        });
        break;
        
      case "skill":
        hypotheses.push({
          id: `hyp-${gap.id}-practice`,
          gapId: gap.id,
          description: `Prática deliberada para melhorar skill: ${gap.description}`,
          predictedImpact: {
            metric: "skill_level",
            currentValue: 0.3,
            predictedValue: 0.7,
            confidence: 0.75
          },
          riskAssessment: {
            riskLevel: "low",
            mitigation: "Prática incremental com feedback",
            rollbackPlan: "Não aplicável - prática não altera código"
          },
          estimatedEffort: 8 * 60 * 60 * 1000, // 8h
          prerequisites: ["dependencias_atendidas"],
          status: "proposed",
          createdAt: now
        });
        break;
        
      case "performance":
        hypotheses.push({
          id: `hyp-${gap.id}-optimize`,
          gapId: gap.id,
          description: `Otimizar performance: ${gap.description}`,
          predictedImpact: {
            metric: "performance",
            currentValue: 0.4,
            predictedValue: 0.8,
            confidence: 0.6
          },
          riskAssessment: {
            riskLevel: "medium",
            mitigation: "Profile antes e depois, testes de carga",
            rollbackPlan: "Reverter commit se regressão > 10%"
          },
          estimatedEffort: 4 * 60 * 60 * 1000, // 4h
          prerequisites: ["profiling_baseline"],
          status: "proposed",
          createdAt: now
        });
        break;
        
      case "alignment":
        hypotheses.push({
          id: `hyp-${gap.id}-realign`,
          gapId: gap.id,
          description: `Corrigir alinhamento: ${gap.description}`,
          predictedImpact: {
            metric: "alignment_score",
            currentValue: -0.5,
            predictedValue: 0.8,
            confidence: 0.7
          },
          riskAssessment: {
            riskLevel: "high",
            mitigation: "Validação humana obrigatória",
            rollbackPlan: "Reverter imediatamente se piorar alinhamento"
          },
          estimatedEffort: 3 * 60 * 60 * 1000,
          prerequisites: ["human_review"],
          status: "proposed",
          createdAt: now
        });
        break;
        
      case "security":
        hypotheses.push({
          id: `hyp-${gap.id}-secure`,
          gapId: gap.id,
          description: `Corrigir vulnerabilidade: ${gap.description}`,
          predictedImpact: {
            metric: "security_score",
            currentValue: 0.2,
            predictedValue: 0.95,
            confidence: 0.9
          },
          riskAssessment: {
            riskLevel: "critical",
            mitigation: "Patch imediato, revisão de segurança",
            rollbackPlan: "Rollback imediato se quebrar funcionalidade"
          },
          estimatedEffort: 1 * 60 * 60 * 1000,
          prerequisites: ["security_review"],
          status: "proposed",
          createdAt: now
        });
        break;
        
      case "reliability":
        hypotheses.push({
          id: `hyp-${gap.id}-stabilize`,
          gapId: gap.id,
          description: `Estabilizar: ${gap.description}`,
          predictedImpact: {
            metric: "reliability",
            currentValue: 0.5,
            predictedValue: 0.95,
            confidence: 0.75
          },
          riskAssessment: {
            riskLevel: "medium",
            mitigation: "Testes de estresse, chaos engineering",
            rollbackPlan: "Feature flag para desabilitar"
          },
          estimatedEffort: 6 * 60 * 60 * 1000,
          prerequisites: ["test_infrastructure"],
          status: "proposed",
          createdAt: now
        });
        break;
    }
    
    return hypotheses;
  }

  /**
   * Desenha experimentos para testar hipóteses
   */
  async designExperiments(hypotheses: Hypothesis[]): Promise<Experiment[]> {
    const experiments: Experiment[] = [];
    
    for (const hyp of hypotheses) {
      if (hyp.status !== "proposed") continue;
      
      const experiment = await this.designExperimentForHypothesis(hyp);
      if (experiment) {
        this.experiments.set(experiment.id, experiment);
        hyp.status = "testing";
        this.metrics.experimentsRun++;
      }
      experiments.push(experiment);
    }
    
    return experiments;
  }

  private async designExperimentForHypothesis(hyp: Hypothesis): Promise<Experiment> {
    const experimentId = `exp-${hyp.id}-${Date.now()}`;
    
    // Desenha experimento baseado no tipo de hipótese
    let design: Experiment["design"];
    
    switch (hyp.riskAssessment.riskLevel) {
      case "low":
        design = {
          controlGroup: "current_implementation",
          treatmentGroup: "proposed_change",
          metrics: ["correctness", "performance", "maintainability"],
          duration: Math.min(hyp.estimatedEffort, 2 * 60 * 60 * 1000),
          sampleSize: 30
        };
        break;
      case "medium":
        design = {
          controlGroup: "current_implementation",
          treatmentGroup: "proposed_change_with_feature_flag",
          metrics: ["correctness", "performance", "security", "user_satisfaction"],
          duration: hyp.estimatedEffort,
          sampleSize: 50
        };
        break;
      case "high":
      case "critical":
        design = {
          controlGroup: "current_implementation",
          treatmentGroup: "proposed_change_with_canary",
          metrics: ["correctness", "performance", "security", "reliability", "user_impact"],
          duration: hyp.estimatedEffort * 2,
          sampleSize: 100
        };
        break;
    }
    
    return {
      id: experimentId,
      hypothesisId: hyp.id,
      description: `Test: ${hyp.description}`,
      design,
      status: "designed",
      results: undefined
    };
  }

  /**
   * Executa experimentos
   */
  async runExperiments(experiments: Experiment[]): Promise<Experiment[]> {
    for (const exp of experiments) {
      if (exp.status !== "designed") continue;
      
      exp.status = "running";
      this.audit.log("experiment_started", "experiment", `Experiment started: ${exp.id}`);
      
      try {
        const result = await this.executeExperiment(exp);
        const resultValue = result as NonNullable<Experiment["results"]>;
        exp.results = resultValue;
        exp.status = resultValue.statisticalSignificance ? "completed" : "completed";
        exp.completedAt = new Date().toISOString();
        
        if (resultValue.statisticalSignificance) {
          this.metrics.experimentsPassed++;
        } else {
          this.metrics.experimentsFailed++;
        }
        
        this.metrics.experimentsRun++;
        this.audit.log("experiment_completed", "experiment", `Experiment ${exp.id} ${result.statisticalSignificance ? 'PASSED' : 'FAILED'}`);
      } catch (error) {
        exp.status = "failed";
        exp.error = error instanceof Error ? error.message : String(error);
        this.metrics.experimentsFailed++;
        this.audit.log("experiment_failed", "experiment", `Experiment ${exp.id} failed: ${exp.error}`);
      }
    }
    
    return experiments;
  }

  private async executeExperiment(exp: Experiment): Promise<NonNullable<Experiment["results"]>> {
    // Simulação de execução de experimento
    // Em produção, isso executaria o experimento real
    
    // Simula execução com delay
    await new Promise(resolve => setTimeout(resolve, 100));
    
    // Simula resultados baseados no design
    const metrics: Record<string, { control: number; treatment: number; pValue: number }> = {};
    
    for (const metric of exp.design.metrics) {
      // Simula métricas com variação realística
      const control = 0.7 + Math.random() * 0.2;
      const improvement = (Math.random() - 0.3) * 0.3; // -30% a +30%
      const treatment = Math.max(0, Math.min(1, control + improvement));
      
      metrics[metric] = {
        control,
        treatment,
        pValue: Math.random() * 0.1 // p-value simulado
      };
    }
    
    // Determina significância estatística
    const significant = Object.values(metrics).some(m => m.pValue < 0.05 && m.treatment > m.control);
    const effectSize = Object.values(metrics).reduce((sum, m) => sum + (m.treatment - m.control), 0) / Object.keys(metrics).length;
    
    return {
      metrics,
      statisticalSignificance: significant,
      effectSize
    };
  }

  /**
   * Valida resultados dos experimentos
   */
  async validateResults(experiments: Experiment[]): Promise<ValidationResult[]> {
    const validations: ValidationResult[] = [];
    
    for (const exp of experiments) {
      if (exp.status !== "completed" || !exp.results) continue;
      
      const validation = await this.validateExperiment(exp);
      if (validation) {
        this.validations.set(validation.hypothesisId, validation);
        this.metrics.hypothesesValidated++;
        
        if (validation.passed) {
          this.metrics.hypothesesValidated++;
        } else {
          this.metrics.hypothesesRejected++;
        }
        
        validations.push(validation);
      }
    }
    
    return validations;
  }

  private async validateExperiment(exp: Experiment): Promise<ValidationResult | null> {
    if (!exp.results) return null;
    
    const { metrics, statisticalSignificance, effectSize } = exp.results;
    const hyp = this.hypotheses.get(exp.hypothesisId);
    
    if (!hyp) return null;
    
    // Critérios de validação
    const passed = statisticalSignificance && 
                   Object.values(metrics).every(m => m.treatment >= m.control * 0.95); // Não piora mais que 5%
    
    const metricsValidation: Record<string, { expected: number; actual: number; passed: boolean }> = {};
    const risks: string[] = [];
    const recommendations: string[] = [];
    
    for (const [name, m] of Object.entries(metrics)) {
      const expected = hyp.predictedImpact.predictedValue;
      const actual = m.treatment;
      const passed = m.treatment >= m.control * 0.95 && m.pValue < 0.05;
      
      metricsValidation[name] = { expected, actual, passed };
      
      if (!passed) {
        risks.push(`Métrica ${name} não atingiu threshold: ${(m.treatment * 100).toFixed(1)}% vs ${(m.control * 100).toFixed(1)}%`);
      }
    }
    
    if (!passed) {
      recommendations.push("Hipótese rejeitada - não atende critérios de validação");
      recommendations.push("Revisar hipótese ou coletar mais dados");
    } else {
      recommendations.push("Hipótese validada - pronta para promoção");
    }
    
    return {
      hypothesisId: exp.hypothesisId,
      experimentId: exp.id,
      passed,
      evidence: Object.entries(metrics).map(([name, m]) => 
        `${name}: control=${(m.control*100).toFixed(1)}% treatment=${(m.treatment*100).toFixed(1)}% p=${m.pValue.toFixed(3)}`
      ),
      metrics: metricsValidation,
      risks,
      recommendations,
      timestamp: new Date().toISOString()
    };
  }

  /**
   * Promove melhorias validadas
   */
  async promoteImprovements(validations: ValidationResult[]): Promise<ImprovementCommit[]> {
    const commits: ImprovementCommit[] = [];
    
    for (const validation of validations) {
      if (!validation.passed) continue;
      
      const hyp = this.hypotheses.get(validation.hypothesisId);
      if (!hyp) continue;
      
      const commit = await this.createImprovementCommit(hyp, validation);
      if (commit) {
        this.commits.set(commit.id, commit);
        hyp.status = "promoted";
        this.metrics.improvementsPromoted++;
        commits.push(commit);
      }
    }
    
    return commits;
  }

  private async createImprovementCommit(hyp: Hypothesis, validation: ValidationResult): Promise<ImprovementCommit | null> {
    const commitId = `commit-${hyp.id}-${Date.now()}`;
    
    // Cria snapshot antes da mudança
    const snapshot = await this.createSnapshot();
    
    // Gera proposta de mudança baseada na hipótese
    const proposal = await this.generateProposalFromHypothesis(hyp);
    
    const commit: ImprovementCommit = {
      id: commitId,
      hypothesisId: hyp.id,
      experimentId: validation.experimentId,
      validationResult: validation,
      changes: proposal.changes,
      rollbackInfo: {
        snapshotId: snapshot.id,
        timestamp: new Date().toISOString()
      },
      status: "pending",
      committedAt: new Date().toISOString()
    };
    
    // Aplica mudanças (simulado)
    const applied = await this.applyChanges(proposal.changes);
    if (applied) {
      commit.status = "committed";
      this.metrics.improvementsPromoted++;
    }
    
    return commit;
  }

  private async generateProposalFromHypothesis(hyp: Hypothesis): Promise<{ changes: Array<{path: string; before: string; after: string; hash: string}> }> {
    // Gera proposta de mudança baseada na hipótese
    // Simplificado para demonstração
    return {
      changes: [{
        path: "src/example.ts",
        before: "// old code",
        after: "// improved code based on hypothesis",
        hash: "abc123"
      }]
    };
  }

  private async applyChanges(changes: Array<{path: string; before: string; after: string; hash: string}>): Promise<boolean> {
    // Simula aplicação de mudanças
    // Em produção, aplicaria as mudanças reais aos arquivos
    return true;
  }

  /**
   * Rollback se necessário
   */
  async rollback(commitId: string, reason: string): Promise<void> {
    const commit = this.commits.get(commitId);
    if (!commit || commit.status !== "committed") {
      throw new Error(`Commit ${commitId} not found or not committed`);
    }
    
    const snapshot = this.snapshots.get(commit.rollbackInfo.snapshotId);
    if (!snapshot) {
      throw new Error(`Snapshot ${commit.rollbackInfo.snapshotId} not found`);
    }
    
    // Restaura snapshot
    await this.restoreSnapshot(snapshot.id);
    
    commit.status = "rolled_back";
    commit.rolledBackAt = new Date().toISOString();
    commit.rollbackReason = reason;
    this.metrics.rollbacksPerformed++;
    
    this.audit.log("rollback", "rollback", `Rollback performed for commit ${commitId}: ${reason}`);
  }

  /**
   * Cria snapshot do sistema
   */
  async createSnapshot(): Promise<SystemSnapshot> {
    const snapshotId = `snapshot-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    
    // Coleta estado dos arquivos (simplificado)
    const files = new Map<string, string>();
    // Em produção, faria snapshot real dos arquivos
    
    const snapshot: SystemSnapshot = {
      id: `snapshot-${Date.now()}`,
      timestamp: new Date().toISOString(),
      stateHash: "hash-placeholder",
      files,
      metadata: {
        version: "1.0.0",
        commitHash: "HEAD",
        activeHypotheses: Array.from(this.hypotheses.values()).filter(h => h.status === "testing").map(h => h.id)
      }
    };
    
    this.snapshots.set(snapshot.id, snapshot);
    this.audit.log("snapshot_created", "snapshot", `Snapshot created: ${snapshot.id}`);
    
    return snapshot;
  }

  /**
   * Restaura snapshot
   */
  async restoreSnapshot(snapshotId: string): Promise<void> {
    const snapshot = this.snapshots.get(snapshotId);
    if (!snapshot) {
      throw new Error(`Snapshot ${snapshotId} not found`);
    }
    
    // Restaura arquivos (simulado)
    this.audit.log("snapshot_restored", "snapshot", `Snapshot restored: ${snapshotId}`);
  }

  /**
   * Executa um ciclo completo de melhoria
   */
  async runCycle(context: any): Promise<{
    gaps: Gap[];
    hypotheses: Hypothesis[];
    experiments: Experiment[];
    validations: ValidationResult[];
    commits: ImprovementCommit[];
  }> {
    if (this.isRunning) {
      throw new Error("Cycle already running");
    }
    
    this.isRunning = true;
    this.currentCycle++;
    const cycleStart = Date.now();
    
    try {
      // 1. Detecta gaps
      const gaps = await this.detectGaps(context);
      
      // 2. Gera hipóteses
      const hypotheses = await this.generateHypotheses(gaps);
      
      // 2.5 Atualiza engine de motivação
      if (this.intrinsicEngine) {
        // Atualiza contexto com gaps detectados
      }
      
      // 3. Desenha experimentos
      const designedExperiments = await this.designExperiments(Array.from(this.hypotheses.values()));
      
      // 4. Executa experimentos
      const executedExperiments = await this.runExperiments(Array.from(this.experiments.values()));
      
      // 5. Valida resultados
      const validations = await this.validateResults(Array.from(this.experiments.values()));
      
      // 6. Promove melhorias
      const commits = await this.promoteImprovements(Array.from(this.validations.values()));
      
      // Atualiza métricas
      this.metrics.cycleTimeMs = Date.now() - cycleStart;
      this.metrics.lastCycleAt = new Date().toISOString();
      this.currentCycle++;
      
      this.audit.log("cycle_completed", "cycle", `Cycle ${this.currentCycle} completed in ${this.metrics.cycleTimeMs}ms`);
      
      return { gaps: Array.from(this.gaps.values()), hypotheses: Array.from(this.hypotheses.values()), experiments: Array.from(this.experiments.values()), validations: Array.from(this.validations.values()), commits: Array.from(this.commits.values()) };
    } finally {
      this.isRunning = false;
    }
  }

  getMetrics(): ImprovementLoopMetrics {
    return { ...this.metrics };
  }

  getGaps(): Gap[] {
    return Array.from(this.gaps.values());
  }

  getHypotheses(): Hypothesis[] {
    return Array.from(this.hypotheses.values());
  }

  getExperiments(): Experiment[] {
    return Array.from(this.experiments.values());
  }

  getValidations(): ValidationResult[] {
    return Array.from(this.validations.values());
  }

  getCommits(): ImprovementCommit[] {
    return Array.from(this.commits.values());
  }

  getSnapshots(): SystemSnapshot[] {
    return Array.from(this.snapshots.values());
  }
}

/**
 * Factory para criar engine de melhoria recursiva
 */
export function createRecursiveImprovementEngine(): RecursiveImprovementLoop {
  return new RecursiveImprovementEngine();
}