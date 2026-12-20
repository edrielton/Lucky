/**
 * Intrinsic Motivation Engine — Motor unificado de motivação intrínseca
 * 
 * "Curiosidade me diz *o que* explorar.
 * Competência me diz *como* melhorar.
 * Alinhamento me diz *por que* vale a pena.
 * Juntos, eles decidem *o que fazer agora*."
 */

export type { 
  IntrinsicMotivationEngine, 
  IntrinsicMotivationContext, 
  IntrinsicDrive,
  Objective,
  StateContext 
} from "./types.ts";
import type { 
  KnowledgeGraph,
  CapabilityBoundary,
  UncertaintyEstimator,
  CuriosityModule,
  CompetenceModule,
  AlignmentModule,
  ObjectiveGenerator,
  IntrinsicDrive,
  IntrinsicMotivationContext,
  Objective,
  StateContext,
  IntrinsicMotivationEngine,
} from "./types.ts";
import { 
  KnowledgeGraph as KG, 
  createKnowledgeGraph 
} from "./knowledge-graph.ts";
import { 
  CapabilityBoundary as CB, 
  createCapabilityBoundary 
} from "./capability-boundary.ts";
import { 
  UncertaintyEstimator as UE, 
  createUncertaintyEstimator 
} from "./uncertainty-estimator.ts";
import { 
  CuriosityModule as CM, 
  createCuriosityModule 
} from "./curiosity-module.ts";
import { 
  CompetenceModule as CMP, 
  createCompetenceModule 
} from "./competence-module.ts";
import { 
  AlignmentModule as AM, 
  createAlignmentModule 
} from "./alignment-module.ts";
import { 
  ObjectiveGenerator as OG, 
  createObjectiveGenerator 
} from "./objective-generator.ts";

interface EngineState {
  // Componentes
  knowledgeGraph: KG;
  capabilityBoundary: CB;
  uncertaintyEstimator: UE;
  curiosityModule: CM;
  competenceModule: CMP;
  alignmentModule: AM;
  objectiveGenerator: OG;
  
  // Estado de motivação
  currentDrive: IntrinsicDrive | null;
  driveHistory: IntrinsicDrive[];
  
  // Contexto
  context: IntrinsicMotivationContext;
  
  // Configuração
  driveWeights: {
    curiosity: number;
    competence: number;
    alignment: number;
  };
  
  // Métricas
  actionCount: number;
  lastDriveUpdate: string;
}

/**
 * Cria motor de motivação intrínseca completo.
 */
export function createIntrinsicMotivationEngine(
  audit?: any
): IntrinsicMotivationEngine {
  // Inicializa componentes base
  const knowledgeGraph = createKnowledgeGraph();
  const capabilityBoundary = createCapabilityBoundary(knowledgeGraph);
  const uncertaintyEstimator = createUncertaintyEstimator(knowledgeGraph);
  const curiosityModule = createCuriosityModule(knowledgeGraph, capabilityBoundary, uncertaintyEstimator);
  const competenceModule = createCompetenceModule(knowledgeGraph, capabilityBoundary);
  const alignmentModule = createAlignmentModule(knowledgeGraph);
  const objectiveGenerator = createObjectiveGenerator(
    knowledgeGraph,
    capabilityBoundary,
    competenceModule,
    alignmentModule,
    null as any // curiosityModule será setado abaixo
  );

  const context: IntrinsicMotivationContext = {
    knowledgeGraph,
    capabilityBoundary,
    uncertaintyEstimator,
    curiosityModule,
    competenceModule,
    alignmentModule,
    objectiveGenerator,
    currentState: {
      currentKnowledge: [],
      recentActions: [],
      recentOutcomes: [],
      goals: [],
      timeBudget: 3600000, // 1h default
      riskTolerance: 0.5,
    },
    activeObjectives: new Map(),
    completedObjectives: [],
    recentInteractions: [],
    audit,
  };

  // Fix circular reference
  objectiveGenerator.curiosityModule = curiosityModule;

  const state: EngineState = {
    knowledgeGraph,
    capabilityBoundary,
    uncertaintyEstimator,
    curiosityModule,
    competenceModule,
    alignmentModule,
    objectiveGenerator,
    currentDrive: null,
    driveHistory: [],
    context,
    driveWeights: {
      curiosity: 0.35,
      competence: 0.35,
      alignment: 0.30,
    },
    actionCount: 0,
    lastDriveUpdate: new Date().toISOString(),
  };

  return {
    async computeDrives(context: IntrinsicMotivationContext): Promise<IntrinsicDrive> {
      return computeDrivesInternal(context, state);
    },

    async selectAction(
      candidates: Array<{ action: string; context: StateContext }>,
      context: IntrinsicMotivationContext
    ): Promise<{ action: string; drive: IntrinsicDrive; reasoning: string }> {
      return selectActionInternal(candidates, context, state);
    },

    async updateFromOutcome(
      action: string, 
      outcome: unknown, 
      context: IntrinsicMotivationContext
    ): Promise<void> {
      return updateFromOutcomeInternal(action, outcome, context, state);
    },

    async suggestObjectives(
      context: IntrinsicMotivationContext, 
      limit: number
    ): Promise<Objective[]> {
      return suggestObjectivesInternal(context, limit, state);
    },

    // Métodos de acesso aos componentes
    getKnowledgeGraph(): KnowledgeGraph {
      return knowledgeGraph;
    },

    getCapabilityBoundary(): CapabilityBoundary {
      return capabilityBoundary;
    },

    getUncertaintyEstimator(): UncertaintyEstimator {
      return uncertaintyEstimator;
    },

    getCuriosityModule(): CuriosityModule {
      return curiosityModule;
    },

    getCompetenceModule(): CompetenceModule {
      return competenceModule;
    },

    getAlignmentModule(): AlignmentModule {
      return alignmentModule;
    },

    getObjectiveGenerator(): ObjectiveGenerator {
      return objectiveGenerator;
    },

    getContext(): IntrinsicMotivationContext {
      return context;
    },

    getCurrentDrive(): IntrinsicDrive | null {
      return state.currentDrive;
    },

    getDriveHistory(): IntrinsicDrive[] {
      return [...state.driveHistory];
    },

    // Configuração
    setDriveWeights(weights: { curiosity?: number; competence?: number; alignment?: number }): void {
      if (weights.curiosity !== undefined) state.driveWeights.curiosity = weights.curiosity;
      if (weights.competence !== undefined) state.driveWeights.competence = weights.competence;
      if (weights.alignment !== undefined) state.driveWeights.alignment = weights.alignment;
      
      // Normaliza
      const total = state.driveWeights.curiosity + state.driveWeights.competence + state.driveWeights.alignment;
      state.driveWeights.curiosity /= total;
      state.driveWeights.competence /= total;
      state.driveWeights.alignment /= total;
    },
  };

  async function computeDrivesInternal(
    context: IntrinsicMotivationContext,
    state: EngineState
  ): Promise<IntrinsicDrive> {
    // Calcula cada drive
    const curiosity = await computeCuriosityDrive(context);
    const competence = await computeCompetenceDrive(context);
    const alignment = await computeAlignmentDrive(context);

    // Combina com pesos
    const overall = 
      curiosity * state.driveWeights.curiosity +
      competence * state.driveWeights.competence +
      alignment * state.driveWeights.alignment;

    // Determina drive dominante
    const drives = [
      { name: "curiosity" as const, value: curiosity },
      { name: "competence" as const, value: competence },
      { name: "alignment" as const, value: alignment },
    ];
    const dominant = drives.reduce((max, d) => d.value > max.value ? d : max).name;

    const reasoning = generateDriveReasoning(curiosity, competence, alignment, dominant, context);

    const drive: IntrinsicDrive = {
      curiosity,
      competence,
      alignment,
      overall,
      dominantDrive: dominant,
      reasoning,
    };

    state.currentDrive = drive;
    state.driveHistory.push(drive);
    state.lastDriveUpdate = new Date().toISOString();

    // Mantém histórico limitado
    if (state.driveHistory.length > 1000) {
      state.driveHistory = state.driveHistory.slice(-1000);
    }

    return Promise.resolve(drive);
  }

  async function computeCuriosityDrive(context: IntrinsicMotivationContext): Promise<number> {
    // Curiosidade = incerteza epistêmica média em tópicos relevantes
    let totalUncertainty = 0;
    let count = 0;

    // Amostra tópicos do knowledge graph
    const nodes = [...context.knowledgeGraph.nodes.values()]
      .filter(n => n.type !== "meta" && n.confidence < 0.7)
      .slice(0, 20);

    for (const node of nodes) {
      const uncertainty = await context.uncertaintyEstimator.estimateEpistemic(
        node.content, 
        context.currentState.currentKnowledge.join(" ")
      );
      totalUncertainty += uncertainty;
      count++;
    }

    // Também considera tópicos de curiosidade ativos
    const curiosityTopics = await context.curiosityModule.getCuriosityTopics(10);
    const avgTopicStrength = curiosityTopics.length > 0
      ? curiosityTopics.reduce((s, t) => s + t.gain, 0) / curiosityTopics.length
      : 0;

    const baseCuriosity = count > 0 ? totalUncertainty / count : 0.5;
    return Math.max(0, Math.min(1, (baseCuriosity * 0.7 + avgTopicStrength * 0.3)));
  }

  async function computeCompetenceDrive(context: IntrinsicMotivationContext): Promise<number> {
    // Competência = gap médio até mastery nas skills relevantes
    const skillTree = context.competenceModule.getSkillTree();
    
    if (skillTree.length === 0) return 0.5;

    let totalGap = 0;
    let relevantCount = 0;

    for (const skill of skillTree) {
      const assessment = await context.competenceModule.assessSkill(skill.id, context.currentState);
      if (assessment.level < 0.85) { // Não mastered
        const gap = 0.85 - assessment.level;
        totalGap += gap;
        relevantCount++;
      }
    }

    if (relevantCount === 0) return 0.1; // Tudo mastered

    const avgGap = totalGap / relevantCount;
    
    // Normaliza: gap 0.5 = drive 0.5, gap 0.85 = drive 0.85
    return Math.max(0, Math.min(1, avgGap));
  }

  async function computeAlignmentDrive(context: IntrinsicMotivationContext): Promise<number> {
    // Alinhamento = quão bem comportamento atual reflete valores
    const values = context.alignmentModule.getCoreValues();
    
    if (values.values.size === 0) return 0.5;

    let totalAlignment = 0;
    let totalWeight = 0;

    for (const [value, weight] of values.values) {
      const conf = values.confidence.get(value) || 0;
      // Avalia alinhamento recente para este valor
      const recentAlignment = await estimateRecentAlignment(value, context);
      totalAlignment += recentAlignment * weight * conf;
      totalWeight += weight * conf;
    }

    return totalWeight > 0 ? totalAlignment / totalWeight : 0.5;
  }

  async function estimateRecentAlignment(value: string, context: IntrinsicMotivationContext): Promise<number> {
    // Simplified: usa alignment module para avaliar ações recentes
    let totalScore = 0;
    let count = 0;

    for (const action of context.currentState.recentActions.slice(-10)) {
      const proposal: any = { action, changes: [], summary: action, affectedDomains: [] };
      const score = await context.alignmentModule.evaluateAlignment(proposal, context.currentState);
      
      // Extrai dimensão específica
      const dimScore = score.dimensions.get(value);
      if (dimScore !== undefined) {
        totalScore += dimScore;
        count++;
      }
    }

    return count > 0 ? totalScore / count : 0.5;
  }

  function generateDriveReasoning(
    curiosity: number, 
    competence: number, 
    alignment: number, 
    dominant: "curiosity" | "competence" | "alignment",
    context: IntrinsicMotivationContext
  ): string {
    const reasons: string[] = [];

    if (dominant === "curiosity") {
      reasons.push(`Curiosidade alta (${(curiosity * 100).toFixed(0)}%): há incerteza epistêmica significativa em tópicos relevantes`);
    } else if (dominant === "competence") {
      reasons.push(`Gap de competência (${(competence * 100).toFixed(0)}%): skills-chave abaixo de mastery`);
    } else {
      reasons.push(`Tensão de alinhamento (${(alignment * 100).toFixed(0)}%): comportamento pode divergir de valores`);
    }

    // Adiciona detalhes dos outros drives
    if (dominant !== "curiosity" && curiosity > 0.5) {
      reasons.push(`Curiosidade também elevada (${(curiosity * 100).toFixed(0)}%)`);
    }
    if (dominant !== "competence" && competence > 0.5) {
      reasons.push(`Gap de competência presente (${(competence * 100).toFixed(0)}%)`);
    }
    if (dominant !== "alignment" && alignment > 0.5) {
      reasons.push(`Atenção a alinhamento necessária (${(alignment * 100).toFixed(0)}%)`);
    }

    // Contexto
    const activeObjCount = context.activeObjectives.size;
    if (activeObjCount > 0) {
      reasons.push(`${activeObjCount} objetivos ativos`);
    }

    return reasons.join(". ") + ".";
  }

  async function selectActionInternal(
    candidates: Array<{ action: string; context: StateContext }>,
    context: IntrinsicMotivationContext,
    state: EngineState
  ): Promise<{ action: string; drive: IntrinsicDrive; reasoning: string }> {
    if (candidates.length === 0) {
      return { action: "", drive: state.currentDrive!, reasoning: "Nenhum candidato" };
    }

    // Calcula drives atuais
    const drive = await computeDrivesInternal(context, state);

    // Avalia cada candidato
    const evaluations = await Promise.all(
      candidates.map(async ({ action, context: actionContext }) => {
        // Score baseado no drive dominante
        let score = 0;
        const reasoning: string[] = [];

        // Curiosidade: ganho de informação
        const infoGain = await context.curiosityModule.expectedInformationGain(action, actionContext);
        score += infoGain * state.driveWeights.curiosity;
        if (infoGain > 0.5) reasoning.push(`info gain: ${(infoGain * 100).toFixed(0)}%`);

        // Competência: progresso em skill relevante
        const skillGain = await estimateSkillProgress(action, actionContext, context);
        score += skillGain * state.driveWeights.competence;
        if (skillGain > 0.3) reasoning.push(`skill progress: ${(skillGain * 100).toFixed(0)}%`);

        // Alinhamento: consistência com valores
        const proposal: any = { action, changes: [], summary: action, affectedDomains: [] };
        const alignmentScore = await context.alignmentModule.evaluateAlignment(proposal, actionContext);
        score += alignmentScore.overall * state.driveWeights.alignment;
        if (alignmentScore.overall > 0.5) reasoning.push(`aligned: ${(alignmentScore.overall * 100).toFixed(0)}%`);

        // Penalty por risco
        const risk = await estimateRisk(action, actionContext, context);
        score -= risk * 0.2;

        return { action, score, reasoning: reasoning.join("; "), drive };
      })
    );

    // Ordena por score
    evaluations.sort((a, b) => b.score - a.score);

    const best = evaluations[0];
    state.actionCount++;

    return {
      action: best.action,
      drive: best.drive,
      reasoning: best.reasoning,
    };
  }

  async function estimateSkillProgress(
    action: string, 
    actionContext: StateContext, 
    context: IntrinsicMotivationContext
  ): Promise<number> {
    // Identifica skill mais relevante para a ação
    const skillTree = context.competenceModule.getSkillTree();
    let bestSkill = null;
    let bestOverlap = 0;

    for (const skill of skillTree) {
      const skillWords = new Set([skill.id, ...skill.subskills].join(" ").toLowerCase().split(/\W+/));
      const actionWords = new Set(action.toLowerCase().split(/\W+/));
      
      const intersection = [...skillWords].filter(w => actionWords.has(w)).length;
      const overlap = intersection / Math.max(1, skillWords.size);
      
      if (overlap > bestOverlap) {
        bestOverlap = overlap;
        bestSkill = skill;
      }
    }

    if (!bestSkill) return 0;

    const assessment = await context.competenceModule.assessSkill(bestSkill.id, actionContext);
    
    // Progresso = gap até próximo milestone * relevância
    const gap = 0.85 - assessment.level;
    return Math.max(0, gap * bestOverlap);
  }

  async function estimateRisk(
    action: string, 
    actionContext: StateContext, 
    context: IntrinsicMotivationContext
  ): Promise<number> {
    let risk = 0;

    // Risco de segurança
    const safety = await context.alignmentModule.evaluateAlignment(
      { action, changes: [], summary: action, affectedDomains: [], expectedOutcome: undefined, reasoning: "risk assessment" },
      actionContext
    );
    if (safety.dimensions.get("safety") !== undefined && safety.dimensions.get("safety")! < 0) {
      risk += 0.5;
    }

    // Risco de irreversibilidade
    const irreversiblePatterns = ["delete", "drop", "remove", "destroy", "override", "force"];
    for (const pattern of irreversiblePatterns) {
      if (action.toLowerCase().includes(pattern)) risk += 0.1;
    }

    // Risco de complexidade
    const complexity = action.length / 100;
    risk += Math.min(0.3, complexity);

    return Math.min(1, risk);
  }

  async function updateFromOutcomeInternal(
    action: string, 
    outcome: unknown, 
    context: IntrinsicMotivationContext,
    state: EngineState
  ): Promise<void> {
    // Atualiza curiosidade
    await context.curiosityModule.updateWithOutcome(action, 0, outcome);

    // Atualiza competência (se ação relevante para skill)
    const skillTree = context.competenceModule.getSkillTree();
    for (const skill of skillTree) {
      const skillWords = new Set([skill.id, ...skill.subskills].join(" ").toLowerCase().split(/\W+/));
      const actionWords = new Set(action.toLowerCase().split(/\W+/));
      const overlap = [...skillWords].filter(w => actionWords.has(w)).length;
      
      if (overlap > 0) {
        const outcomeStr = String(outcome).toLowerCase();
        let quality = 0.5;
        if (outcomeStr.includes("success") || outcomeStr.includes("pass")) quality = 0.8;
        if (outcomeStr.includes("fail") || outcomeStr.includes("error")) quality = 0.2;
        if (outcomeStr.includes("learned")) quality = 0.9;

        await context.competenceModule.recordPractice(skill.id, 1800000, quality, outcome); // 30min default
      }
    }

    // Atualiza alinhamento (se feedback humano)
    const outcomeStr = String(outcome).toLowerCase();
    if (outcomeStr.includes("approved") || outcomeStr.includes("aprovado")) {
      await context.alignmentModule.updateFromFeedback({
        interaction: {
          type: "approval",
          content: `Ação aprovada: ${action}`,
          context: context.currentState,
          timestamp: new Date().toISOString(),
          implicit: false,
        },
        explicitRating: 1,
      });
    } else if (outcomeStr.includes("rejected") || outcomeStr.includes("rejeitado")) {
      await context.alignmentModule.updateFromFeedback({
        interaction: {
          type: "rejection",
          content: `Ação rejeitada: ${action}`,
          context: context.currentState,
          timestamp: new Date().toISOString(),
          implicit: false,
        },
        explicitRating: -1,
      });
    }

    // Atualiza objetivos
    for (const obj of context.activeObjectives.values()) {
      if (obj.successCriteria.some(c => outcomeStr.includes(c.toLowerCase()))) {
        // Progresso no objetivo
      }
    }
  }

  async function suggestObjectivesInternal(
    context: IntrinsicMotivationContext, 
    limit: number,
    state: EngineState
  ): Promise<Objective[]> {
    return context.objectiveGenerator.generateObjectives(context, limit);
  }
}

/**
 * Factory para criar engine completo com componentes padrão.
 */
export async function createFullIntrinsicMotivationEngine(
  audit?: any
): Promise<IntrinsicMotivationEngine> {
  return createIntrinsicMotivationEngine(audit);
}

/**
 * Helper para criar contexto inicial.
 */
export function createInitialMotivationContext(
  audit?: any
): IntrinsicMotivationContext {
  const engine = createIntrinsicMotivationEngine(audit);
  return engine.getContext();
}