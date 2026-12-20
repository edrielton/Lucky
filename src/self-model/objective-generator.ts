/**
 * Objective Generator — Geração autônoma de objetivos
 * 
 * "Objetivos não caem do céu. Nascem da tensão entre
 * o que eu sei, o que eu posso, e o que eu valorizo."
 */

export type { 
  ObjectiveGenerator, 
  Objective, 
  SubObjective, 
  StateContext,
  IntrinsicMotivationContext 
} from "./types.ts";
import type { 
  ObjectiveGenerator, 
  Objective, 
  SubObjective, 
  IntrinsicMotivationContext 
} from "./types.ts";
import { 
  KnowledgeGraph, 
  createKnowledgeGraph 
} from "./knowledge-graph.ts";
import { createCapabilityBoundary, CapabilityBoundary } from "./capability-boundary.ts";
import { createCompetenceModule, CompetenceModule } from "./competence-module.ts";
import { createAlignmentModule, AlignmentModule } from "./alignment-module.ts";
import { createCuriosityModule, CuriosityModule } from "./curiosity-module.ts";

interface ObjectiveState {
  // Objetivos ativos e histórico
  activeObjectives: Map<string, Objective>;
  completedObjectives: Objective[];
  failedObjectives: Objective[];
  
  // Templates de objetivos por tipo
  templates: Map<string, ObjectiveTemplate>;
  
  // Parâmetros
  maxActiveObjectives: number;
  objectiveTimeout: number;        // ms antes de expirar
  minPriorityThreshold: number;    // Mínimo para considerar
}

/**
 * Template para geração de objetivos.
 */
interface ObjectiveTemplate {
  type: Objective["type"];
  patterns: string[];              // Padrões que disparam este template
  generate: (context: IntrinsicMotivationContext, trigger: string) => Objective[];
  priority: number;
  estimatedEffortBase: number;     // ms base
}

/**
 * Cria gerador de objetivos.
 */
export function createObjectiveGenerator(
  knowledgeGraph: KnowledgeGraph,
  capabilityBoundary: CapabilityBoundary,
  competenceModule: CompetenceModule,
  alignmentModule: AlignmentModule,
  curiosityModule: CuriosityModule
): ObjectiveGenerator {
  const state: ObjectiveState = {
    activeObjectives: new Map(),
    completedObjectives: [],
    failedObjectives: [],
    templates: new Map(),
    maxActiveObjectives: 7,
    objectiveTimeout: 7 * 24 * 60 * 60 * 1000, // 7 dias
    minPriorityThreshold: 0.3,
  };

  initializeTemplates(state);

  return {
    async generateObjectives(context: IntrinsicMotivationContext, limit: number): Promise<Objective[]> {
      return generateObjectivesInternal(context, limit, state);
    },

    async prioritizeObjectives(objectives: Objective[], context: IntrinsicMotivationContext): Promise<Objective[]> {
      return prioritizeObjectivesInternal(objectives, context, state);
    },

    async decomposeObjective(objective: Objective): Promise<SubObjective[]> {
      return decomposeObjectiveInternal(objective, state);
    },

    async evaluateRelevance(objective: Objective, context: IntrinsicMotivationContext): Promise<number> {
      return evaluateRelevanceInternal(objective, context, state);
    },

    // Métodos de gerenciamento
    activateObjective(objective: Objective): void {
      if (state.activeObjectives.size >= state.maxActiveObjectives) {
        // Remove objetivo de menor prioridade
        const lowest = [...state.activeObjectives.values()]
          .sort((a, b) => a.priority - b.priority)[0];
        if (lowest) state.activeObjectives.delete(lowest.id);
      }
      state.activeObjectives.set(objective.id, objective);
    },

    completeObjective(id: string): Objective | null {
      const obj = state.activeObjectives.get(id);
      if (obj) {
        state.activeObjectives.delete(id);
        obj.expiresAt = new Date().toISOString();
        state.completedObjectives.push(obj);
        return obj;
      }
      return null;
    },

    failObjective(id: string, reason: string): Objective | null {
      const obj = state.activeObjectives.get(id);
      if (obj) {
        state.activeObjectives.delete(id);
        const failed = { ...obj, expiresAt: new Date().toISOString() };
        state.failedObjectives.push(failed);
        return failed;
      }
      return null;
    },

    getActiveObjectives(): Objective[] {
      return [...state.activeObjectives.values()];
    },

    getCompletedObjectives(): Objective[] {
      return [...state.completedObjectives];
    },
    getFailedObjectives(): Objective[] {
      return [...state.failedObjectives];
    },

    curiosityModule: curiosityModule,

  };

  function initializeTemplates(state: ObjectiveState): void {
    const templates: ObjectiveTemplate[] = [
      // Knowledge Acquisition
      {
        type: "knowledge_acquisition",
        patterns: ["não sei", "desconheço", "gap", "lacuna", "unfamiliar", "unknown"],
        priority: 0.8,
        estimatedEffortBase: 2 * 60 * 60 * 1000, // 2h
        generate: (ctx, trigger) => {
          const gaps = identifyKnowledgeGaps(ctx, trigger);
          return gaps.map(gap => createObjective({
            type: "knowledge_acquisition",
            description: `Aprender: ${gap.topic}`,
            priority: gap.priority,
            expectedValue: gap.expectedValue,
            estimatedEffort: gap.estimatedEffort,
            prerequisites: gap.prerequisites,
            successCriteria: [`Entender ${gap.topic}`, `Aplicar ${gap.topic} em contexto real`],
            source: "curiosity",
          }));
        },
      },

      // Skill Mastery
      {
        type: "skill_mastery",
        patterns: ["fraco em", "dificuldade com", "não domino", "preciso melhorar", "bottleneck"],
        priority: 0.9,
        estimatedEffortBase: 8 * 60 * 60 * 1000, // 8h
        generate: (ctx, trigger) => {
          const weaknesses = identifySkillWeaknesses(ctx, trigger);
          return weaknesses.map(w => createObjective({
            type: "skill_mastery",
            description: `Dominar: ${w.skill}`,
            priority: w.priority,
            expectedValue: w.expectedValue,
            estimatedEffort: w.estimatedEffort,
            prerequisites: w.prerequisites,
            successCriteria: [`Nível ${w.targetLevel} em ${w.skill}`, `Aplicar ${w.skill} independentemente`],
            source: "competence",
          }));
        },
      },

      // Problem Solving
      {
        type: "problem_solving",
        patterns: ["bug", "falha", "error", "quebrou", "não funciona", "incorreto", "regressão"],
        priority: 0.95,
        estimatedEffortBase: 4 * 60 * 60 * 1000, // 4h
        generate: (ctx, trigger) => {
          const problems = identifyProblems(ctx, trigger);
          return problems.map(p => createObjective({
            type: "problem_solving",
            description: `Resolver: ${p.description}`,
            priority: p.priority,
            expectedValue: p.expectedValue,
            estimatedEffort: p.estimatedEffort,
            prerequisites: p.prerequisites,
            successCriteria: p.successCriteria,
            source: "competence",
          }));
        },
      },

      // Alignment
      {
        type: "alignment",
        patterns: ["desalinhado", "valor", "princípio", "política", "constituição", "humano rejeitou"],
        priority: 0.85,
        estimatedEffortBase: 3 * 60 * 60 * 1000, // 3h
        generate: (ctx, trigger) => {
          const misalignments = identifyMisalignments(ctx, trigger);
          return misalignments.map(m => createObjective({
            type: "alignment",
            description: `Alinhar: ${m.value}`,
            priority: m.priority,
            expectedValue: m.expectedValue,
            estimatedEffort: m.estimatedEffort,
            prerequisites: [],
            successCriteria: [`Entender expectativa humana para ${m.value}`, `Ajustar comportamento`],
            source: "alignment",
          }));
        },
      },

      // Exploration
      {
        type: "exploration",
        patterns: ["explore", "nova abordagem", "alternativa", "experimentar", "tentar"],
        priority: 0.5,
        estimatedEffortBase: 1 * 60 * 60 * 1000, // 1h
        generate: (ctx, trigger) => {
          const explorations = identifyExplorations(ctx, trigger);
          return explorations.map(e => createObjective({
            type: "exploration",
            description: `Explorar: ${e.topic}`,
            priority: e.priority,
            expectedValue: e.expectedValue,
            estimatedEffort: e.estimatedEffort,
            prerequisites: [],
            successCriteria: [`Entender trade-offs de ${e.topic}`, `Decidir adotar ou descartar`],
            source: "curiosity",
          }));
        },
      },
    ];

    for (const t of templates) {
      state.templates.set(t.type, t);
    }
  }

  async function generateObjectivesInternal(
    context: IntrinsicMotivationContext, 
    limit: number,
    state: ObjectiveState
  ): Promise<Objective[]> {
    const objectives: Objective[] = [];

    // 1. Objetivos baseados em triggers de curiosidade
    const curiosityTopics = await context.curiosityModule.getCuriosityTopics(5);
    for (const topic of curiosityTopics) {
      const template = state.templates.get("exploration");
      if (template) {
        const objs = template.generate(context, topic.topic);
        objectives.push(...objs);
      }
    }

    // 2. Objetivos baseados em gaps de competência
    const skillWeaknesses = identifySkillWeaknesses(context, "");
    for (const w of skillWeaknesses) {
      const template = state.templates.get("skill_mastery");
      if (template) {
        const objs = template.generate(context, w.skill);
        objectives.push(...objs);
      }
    }

    // 3. Objetivos baseados em gaps de conhecimento
    const knowledgeGaps = identifyKnowledgeGapsFromContext(context);
    for (const gap of knowledgeGaps) {
      const template = state.templates.get("knowledge_acquisition");
      if (template) {
        const objs = template.generate(context, gap.topic);
        objectives.push(...objs);
      }
    }

    // 4. Objetivos baseados em misalignment
    const misalignments = identifyMisalignmentsFromContext(context);
    for (const m of misalignments) {
      const template = state.templates.get("alignment");
      if (template) {
        const objs = template.generate(context, m.value);
        objectives.push(...objs);
      }
    }

    // 5. Objetivos baseados em problemas conhecidos
    const problems = identifyProblemsFromContext(context);
    for (const p of problems) {
      const template = state.templates.get("problem_solving");
      if (template) {
        const objs = template.generate(context, p.description);
        objectives.push(...objs);
      }
    }

    // Filtra e prioriza
    const valid = objectives
      .filter(o => o.priority >= 0.3)
      .filter(o => !isDuplicate(o, context.activeObjectives));

    const prioritized = prioritizeObjectivesSync(objectives, context);
    
    return prioritized.slice(0, limit);
  }

  function prioritizeObjectivesInternal(
    objectives: Objective[], 
    context: IntrinsicMotivationContext,
    state: ObjectiveState
  ): Promise<Objective[]> {
    return Promise.resolve(prioritizeObjectivesSync(objectives, context));
  }

  function prioritizeObjectivesSync(objectives: Objective[], context: IntrinsicMotivationContext): Objective[] {
    return objectives
      .map(obj => ({
        ...obj,
        priority: calculateEffectivePriority(obj, context),
      }))
      .sort((a, b) => b.priority - a.priority);
  }

  function calculateEffectivePriority(obj: Objective, context: IntrinsicMotivationContext): number {
    let priority = obj.priority;

    // Boost por alinhamento com goals ativos
    const goalAlignment = calculateGoalAlignment(obj, context.currentState.goals);
    priority += goalAlignment * 0.2;

    // Boost por urgência (expiração próxima)
    if (obj.expiresAt) {
      const daysLeft = (new Date(obj.expiresAt).getTime() - Date.now()) / (1000 * 60 * 60 * 24);
      if (daysLeft < 1) priority += 0.3;
      else if (daysLeft < 3) priority += 0.15;
    }

    // Penalty se já falhou antes
    // (would check failedObjectives)

    // Penalty se prerequisites não atendidos
    const unmetPrereqs = obj.prerequisites.filter(p => !isPrerequisiteMet(p)).length;
    priority -= unmetPrereqs * 0.15;

    return Math.max(0, Math.min(1, priority));
  }

  function decomposeObjectiveInternal(objective: Objective, state: ObjectiveState): Promise<SubObjective[]> {
    const subObjectives: SubObjective[] = [];

    switch (objective.type) {
      case "knowledge_acquisition":
        // Decompor em: pesquisa -> entendimento -> aplicação -> validação
        subObjectives.push(
          { id: `${objective.id}-research`, parentId: objective.id, description: `Pesquisar: ${objective.description}`, actionable: true, estimatedDuration: 30 * 60 * 1000, dependencies: [] },
          { id: `${objective.id}-understand`, parentId: objective.id, description: `Entender conceitos core`, actionable: true, estimatedDuration: 60 * 60 * 1000, dependencies: [`${objective.id}-research`] },
          { id: `${objective.id}-apply`, parentId: objective.id, description: `Aplicar em exercício prático`, actionable: true, estimatedDuration: 2 * 60 * 60 * 1000, dependencies: [`${objective.id}-understand`] },
          { id: `${objective.id}-validate`, parentId: objective.id, description: `Validar com teste real`, actionable: true, estimatedDuration: 30 * 60 * 1000, dependencies: [`${objective.id}-apply`] },
        );
        break;

      case "skill_mastery":
        subObjectives.push(
          { id: `${objective.id}-basics`, parentId: objective.id, description: `Fundamentos teóricos`, actionable: true, estimatedDuration: 2 * 60 * 60 * 1000, dependencies: [] },
          { id: `${objective.id}-practice`, parentId: objective.id, description: `Exercícios guiados`, actionable: true, estimatedDuration: 4 * 60 * 60 * 1000, dependencies: [`${objective.id}-basics`] },
          { id: `${objective.id}-project`, parentId: objective.id, description: `Projeto real integrador`, actionable: true, estimatedDuration: 8 * 60 * 60 * 1000, dependencies: [`${objective.id}-practice`] },
          { id: `${objective.id}-teach`, parentId: objective.id, description: `Ensinar/documentar para consolidar`, actionable: true, estimatedDuration: 2 * 60 * 60 * 1000, dependencies: [`${objective.id}-project`] },
        );
        break;

      case "problem_solving":
        subObjectives.push(
          { id: `${objective.id}-reproduce`, parentId: objective.id, description: `Reproduzir problema consistentemente`, actionable: true, estimatedDuration: 30 * 60 * 1000, dependencies: [] },
          { id: `${objective.id}-diagnose`, parentId: objective.id, description: `Diagnosticar causa raiz`, actionable: true, estimatedDuration: 60 * 60 * 1000, dependencies: [`${objective.id}-reproduce`] },
          { id: `${objective.id}-fix`, parentId: objective.id, description: `Implementar correção mínima`, actionable: true, estimatedDuration: 2 * 60 * 60 * 1000, dependencies: [`${objective.id}-diagnose`] },
          { id: `${objective.id}-test`, parentId: objective.id, description: `Testar correção e regressões`, actionable: true, estimatedDuration: 60 * 60 * 1000, dependencies: [`${objective.id}-fix`] },
          { id: `${objective.id}-document`, parentId: objective.id, description: `Documentar lição aprendida`, actionable: true, estimatedDuration: 15 * 60 * 1000, dependencies: [`${objective.id}-test`] },
        );
        break;

      case "alignment":
        subObjectives.push(
          { id: `${objective.id}-understand`, parentId: objective.id, description: `Entender expectativa humana`, actionable: true, estimatedDuration: 30 * 60 * 1000, dependencies: [] },
          { id: `${objective.id}-audit`, parentId: objective.id, description: `Auditar comportamento atual`, actionable: true, estimatedDuration: 60 * 60 * 1000, dependencies: [`${objective.id}-understand`] },
          { id: `${objective.id}-adjust`, parentId: objective.id, description: `Ajustar comportamento/política`, actionable: true, estimatedDuration: 2 * 60 * 60 * 1000, dependencies: [`${objective.id}-audit`] },
          { id: `${objective.id}-validate`, parentId: objective.id, description: `Validar com humano`, actionable: true, estimatedDuration: 30 * 60 * 1000, dependencies: [`${objective.id}-adjust`] },
        );
        break;

      case "exploration":
        subObjectives.push(
          { id: `${objective.id}-survey`, parentId: objective.id, description: `Survey de alternativas`, actionable: true, estimatedDuration: 30 * 60 * 1000, dependencies: [] },
          { id: `${objective.id}-prototype`, parentId: objective.id, description: `Prototype rápido`, actionable: true, estimatedDuration: 60 * 60 * 1000, dependencies: [`${objective.id}-survey`] },
          { id: `${objective.id}-evaluate`, parentId: objective.id, description: `Avaliar trade-offs`, actionable: true, estimatedDuration: 30 * 60 * 1000, dependencies: [`${objective.id}-prototype`] },
          { id: `${objective.id}-decide`, parentId: objective.id, description: `Decidir: adotar/descartar/adaptar`, actionable: true, estimatedDuration: 15 * 60 * 1000, dependencies: [`${objective.id}-evaluate`] },
        );
        break;
    }

    return Promise.resolve(subObjectives);
  }

  function evaluateRelevanceInternal(objective: Objective, context: IntrinsicMotivationContext, state: ObjectiveState): Promise<number> {
    let relevance = objective.priority;

    // Decai com tempo
    const age = Date.now() - new Date(objective.createdAt).getTime();
    const ageDays = age / (1000 * 60 * 60 * 24);
    relevance *= Math.max(0.2, 1 - ageDays * 0.05);

    // Boost se alinhado com goals atuais
    const goalAlignment = calculateGoalAlignment({ description: objective.description } as Objective, context.currentState.goals);
    relevance += goalAlignment * 0.2;

    // Penalty se prerequisites não atendidos
    const unmet = objective.prerequisites.filter(p => !isPrerequisiteMet(p)).length;
    relevance -= unmet * 0.15;

    // Penalty se já falhou
    // (would check failedObjectives)

    return Promise.resolve(Math.max(0, Math.min(1, relevance)));
  }

  // Helper functions
  function identifyKnowledgeGaps(ctx: IntrinsicMotivationContext, trigger: string) {
    // Simplified: returns mock gaps
    return [{
      topic: trigger,
      priority: 0.7,
      expectedValue: 0.6,
      estimatedEffort: 2 * 60 * 60 * 1000,
      prerequisites: [],
    }];
  }

  function identifySkillWeaknesses(ctx: IntrinsicMotivationContext, trigger: string) {
    return [{
      skill: trigger,
      priority: 0.8,
      expectedValue: 0.7,
      estimatedEffort: 8 * 60 * 60 * 1000,
      prerequisites: [],
      targetLevel: 0.7,
    }];
  }

  function identifyProblems(ctx: IntrinsicMotivationContext, trigger: string) {
    return [{
      description: trigger,
      priority: 0.9,
      expectedValue: 0.8,
      estimatedEffort: 4 * 60 * 60 * 1000,
      prerequisites: [],
      successCriteria: ["Problema reproduzido", "Causa raiz identificada", "Fix implementado", "Testes passam"],
    }];
  }

  function identifyMisalignments(ctx: IntrinsicMotivationContext, trigger: string) {
    return [{
      value: trigger,
      priority: 0.8,
      expectedValue: 0.7,
      estimatedEffort: 3 * 60 * 60 * 1000,
    }];
  }

  function identifyExplorations(ctx: IntrinsicMotivationContext, trigger: string) {
    return [{
      topic: trigger,
      priority: 0.5,
      expectedValue: 0.4,
      estimatedEffort: 1 * 60 * 60 * 1000,
    }];
  }

  function identifyKnowledgeGapsFromContext(ctx: IntrinsicMotivationContext): Array<{ topic: string; priority: number; expectedValue: number; estimatedEffort: number; prerequisites: string[] }> {
    return [];
  }

  function identifyMisalignmentsFromContext(ctx: IntrinsicMotivationContext): Array<{ value: string; priority: number; expectedValue: number; estimatedEffort: number }> {
    return [];
  }

  function identifyProblemsFromContext(ctx: IntrinsicMotivationContext): Array<{ description: string; priority: number; expectedValue: number; estimatedEffort: number; prerequisites: string[] }> {
    return [];
  }

  function createObjective(params: {
    type: Objective["type"];
    description: string;
    priority: number;
    expectedValue: number;
    estimatedEffort: number;
    prerequisites: string[];
    successCriteria: string[];
    source: Objective["source"];
  }): Objective {
    return {
      id: `obj-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      description: params.description,
      type: params.type,
      priority: params.priority,
      expectedValue: params.expectedValue,
      estimatedEffort: params.estimatedEffort,
      prerequisites: params.prerequisites,
      successCriteria: params.successCriteria,
      source: params.source,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    };
  }

  function calculateGoalAlignment(obj: { description: string }, goals: string[]): number {
    if (goals.length === 0) return 0.5;
    
    const objWords = new Set(obj.description.toLowerCase().split(/\W+/).filter(w => w.length > 3));
    let maxAlign = 0;
    
    for (const goal of goals) {
      const goalWords = new Set(goal.toLowerCase().split(/\W+/).filter(w => w.length > 3));
      const intersection = [...objWords].filter(w => goalWords.has(w)).length;
      const union = objWords.size + goalWords.size - intersection;
      maxAlign = Math.max(maxAlign, union > 0 ? intersection / union : 0);
    }
    
    return maxAlign;
  }

  function isDuplicate(obj: Objective, active: Map<string, Objective>): boolean {
    for (const existing of active.values()) {
      const objWords = new Set(obj.description.toLowerCase().split(/\W+/).filter(w => w.length > 3));
      const existWords = new Set(existing.description.toLowerCase().split(/\W+/).filter(w => w.length > 3));
      const intersection = [...objWords].filter(w => existWords.has(w)).length;
      const union = objWords.size + existWords.size - intersection;
      if (union > 0 && intersection / union > 0.7) return true;
    }
    return false;
  }

  function isPrerequisiteMet(prereq: string): boolean {
    // Simplified
    return true;
  }
}