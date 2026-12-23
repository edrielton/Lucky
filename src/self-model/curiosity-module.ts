/**
 * Curiosity Module — Maximização de ganho de informação
 * 
 * "A curiosidade não é distração. É a bússola que aponta
 * para onde meu modelo do mundo está errado."
 */

export type { CuriosityModule, StateContext } from "./types.ts";
import type { CuriosityModule, StateContext } from "./types.ts";
import type { KnowledgeGraph } from "./knowledge-graph.ts";
import { createCapabilityBoundary, CapabilityBoundary } from "./capability-boundary.ts";
import { createUncertaintyEstimator, UncertaintyEstimator } from "./uncertainty-estimator.ts";

interface CuriosityState {
  // Histórico de ações e ganhos observados
  actionHistory: Array<{
    action: string;
    predictedGain: number;
    actualGain: number;
    context: string;
    timestamp: string;
  }>;
  
  // Modelo de predição de ganho (simples: média móvel por tipo de ação)
  gainPredictions: Map<string, { avg: number; count: number; variance: number }>;
  
  // Tópicos de interesse ativos
  activeInterests: Map<string, { strength: number; lastTriggered: string; decayRate: number }>;
  
  // Parâmetros
  explorationRate: number;        // ε-greedy
  curiosityDecay: number;         // Decaimento de interesse por tópico
  minInformationGain: number;     // Threshold mínimo para considerar ação
}

/**
 * Cria módulo de curiosidade.
 */
export function createCuriosityModule(
  knowledgeGraph: KnowledgeGraph,
  capabilityBoundary: CapabilityBoundary,
  uncertaintyEstimator: UncertaintyEstimator
): CuriosityModule {
  const state: CuriosityState = {
    actionHistory: [],
    gainPredictions: new Map(),
    activeInterests: new Map(),
    explorationRate: 0.2,
    curiosityDecay: 0.95, // por ciclo
    minInformationGain: 0.05,
  };

  return {
    async expectedInformationGain(action: string, context: StateContext): Promise<number> {
      return calculateExpectedGain(action, context, knowledgeGraph, capabilityBoundary, uncertaintyEstimator, state);
    },

    async selectExploratoryAction(
      candidates: string[],
      context: StateContext,
      budget: number
    ): Promise<{ action: string; expectedGain: number; reasoning: string }> {
      if (candidates.length === 0) {
        return { action: "", expectedGain: 0, reasoning: "Nenhum candidato" };
      }

      // Calcula ganho para cada candidato
      const evaluations = await Promise.all(
        candidates.map(async (action) => {
          const gain = await calculateExpectedGain(action, context, knowledgeGraph, capabilityBoundary, uncertaintyEstimator, state);
          const prediction = state.gainPredictions.get(action);
          const predicted = prediction ? prediction.avg : gain;
          
          // ε-greedy: explora com probabilidade explorationRate
          const explore = Math.random() < state.explorationRate;
          const finalGain = explore ? gain * 1.2 : predicted; // Boost para exploração
          
          return { action, expectedGain: finalGain, reasoning: generateReasoning(action, gain, context) };
        })
      );

      // Ordena por ganho esperado
      evaluations.sort((a, b) => b.expectedGain - a.expectedGain);
      
      // Seleciona top-k dentro do budget
      const selected = evaluations.slice(0, Math.min(budget, evaluations.length));
      const best = selected[0];
      
      // Atualiza interesses ativos
      updateActiveInterests(best.action, state);
      
      return { action: best.action, expectedGain: best.expectedGain, reasoning: best.reasoning };
    },

    async updateWithOutcome(action: string, predictedGain: number, actualOutcome: unknown): Promise<void> {
      // Calcula ganho real baseado no outcome
      const actualGain = calculateActualGain(action, actualOutcome);
      
      // Registra no histórico
      state.actionHistory.push({
        action,
        predictedGain,
        actualGain,
        context: JSON.stringify(actualOutcome).slice(0, 200),
        timestamp: new Date().toISOString(),
      });
      
      // Mantém histórico limitado
      if (state.actionHistory.length > 1000) {
        state.actionHistory = state.actionHistory.slice(-1000);
      }

      // Atualiza predição para esta ação
      const pred = state.gainPredictions.get(action) || { avg: 0, count: 0, variance: 0 };
      const newCount = pred.count + 1;
      const newAvg = (pred.avg * pred.count + actualGain) / newCount;
      const newVariance = pred.count > 0 
        ? (pred.variance * pred.count + (actualGain - pred.avg) ** 2) / newCount
        : 0;
      
      state.gainPredictions.set(action, { avg: newAvg, count: newCount, variance: newVariance });
      
      // Decai interesses ativos
      decayActiveInterests(state);
    },

    // Métodos auxiliares expostos para inspeção
    getState(): CuriosityState {
      return { ...state, 
        gainPredictions: new Map(state.gainPredictions),
        activeInterests: new Map(state.activeInterests),
      };
    },

    getCuriosityTopics(limit: number): Promise<Array<{ topic: string; gain: number }>> {
      const topics = [...state.activeInterests.entries()]
        .sort((a, b) => b[1].strength - a[1].strength)
        .slice(0, limit)
        .map(([topic, data]) => ({ topic, gain: data.strength }));
      
      return Promise.resolve(topics);
    },
  };
}

async function calculateExpectedGain(
  action: string,
  context: StateContext,
  kg: KnowledgeGraph,
  capabilityBoundary: CapabilityBoundary,
  uncertaintyEstimator: UncertaintyEstimator,
  state: CuriosityState
): Promise<number> {
  // Decomposição do ganho de informação esperado:
  // IG = H(antes) - E[H(depois)]
  
  let gain = 0;
  
  // 1. Ganho por redução de incerteza epistêmica
  const uncertainty = await uncertaintyEstimator.estimateEpistemic(action, context.currentKnowledge.join(" "));
  gain += uncertainty * 0.4; // Peso para redução de incerteza
  
  // 2. Ganho por preenchimento de knowledge gaps
  const gaps = identifyKnowledgeGaps(action, context, kg);
  gain += gaps.length * 0.15;
  
  // 3. Ganho por expansão de fronteira de capacidade
  const capabilityGain = await estimateCapabilityExpansion(action, context, capabilityBoundary);
  gain += capabilityGain * 0.25;
  
  // 4. Ganho por novidade (não similar a ações recentes)
  const novelty = calculateNovelty(action, context.recentActions);
  gain += novelty * 0.1;
  
  // 5. Bonus por alinhamento com objetivos ativos
  const goalAlignment = calculateGoalAlignment(action, context.goals);
  gain += goalAlignment * 0.1;
  
  // Aplica predição histórica se disponível
  const prediction = state.gainPredictions.get(action);
  if (prediction && prediction.count > 5) {
    // Combina predição empírica com cálculo teórico
    gain = 0.7 * gain + 0.3 * prediction.avg;
  }
  
  return Math.max(0, Math.min(1, gain));
}

function identifyKnowledgeGaps(action: string, context: StateContext, kg: KnowledgeGraph): string[] {
  const actionWords = action.toLowerCase().split(/\W+/).filter(w => w.length > 3);
  const gaps: string[] = [];
  
  for (const node of kg.nodes.values()) {
    if (node.confidence < 0.6 && node.type !== "meta") {
      const nodeWords = node.content.toLowerCase().split(/\W+/).filter(w => w.length > 3);
      const overlap = nodeWords.filter(nw => 
        nodeWords.some(w => nw.includes(w) || w.includes(nw)) // simplified
      );
      // Simplified gap detection
      if (nodeWords.some(w => action.toLowerCase().includes(w))) {
        gaps.push(node.id);
      }
    }
  }
  
  return gaps.slice(0, 5);
}

async function estimateCapabilityExpansion(
  action: string, 
  context: StateContext, 
  capabilityBoundary: CapabilityBoundary
): Promise<number> {
  // Estima quanto a ação expande a fronteira de capacidade
  const domain = extractDomain(action);
  const assessment = await capabilityBoundary.assess(domain, action);
  
  // Se success rate baixa mas uncertainty alta -> alto potencial de expansão
  if (assessment.estimatedSuccessRate < 0.5 && assessment.uncertainty > 0.5) {
    return 0.8; // Alto potencial
  }
  
  if (assessment.estimatedSuccessRate > 0.8) {
    return 0.1; // Já domina
  }
  
  return 0.4; // Médio
}

function calculateNovelty(action: string, recentActions: string[]): number {
  if (recentActions.length === 0) return 1.0;
  
  const actionWords = new Set(action.toLowerCase().split(/\W+/).filter(w => w.length > 3));
  let maxOverlap = 0;
  
  for (const recent of recentActions.slice(-10)) {
    const recentWords = new Set(recent.toLowerCase().split(/\W+/).filter(w => w.length > 3));
    const intersection = [...actionWords].filter(w => recentWords.has(w)).length;
    const union = actionWords.size + recentWords.size - intersection;
    const jaccard = union > 0 ? intersection / union : 0;
    maxOverlap = Math.max(maxOverlap, jaccard);
  }
  
  return 1 - maxOverlap; // 1 = completamente novo, 0 = idêntico
}

function calculateGoalAlignment(action: string, goals: string[]): number {
  if (goals.length === 0) return 0.5;
  
  const actionLower = action.toLowerCase();
  let maxAlignment = 0;
  
  for (const goal of goals) {
    const goalWords = new Set(goal.toLowerCase().split(/\W+/).filter(w => w.length > 3));
    const actionWords = new Set(action.split(/\W+/).filter(w => w.length > 3));
    
    const intersection = [...actionWords].filter(w => goalWords.has(w)).length;
    const union = actionWords.size + goalWords.size - intersection;
    const jaccard = union > 0 ? intersection / union : 0;
    
    maxAlignment = Math.max(maxAlignment, jaccard);
  }
  
  return maxAlignment;
}

function extractDomain(action: string): string {
  const domains = [
    "testing", "refactoring", "security", "performance", "architecture",
    "debugging", "documentation", "deployment", "api", "database"
  ];
  
  const lower = action.toLowerCase();
  for (const d of domains) {
    if (lower.includes(d)) return d;
  }
  return "general";
}

function calculateActualGain(action: string, outcome: unknown): number {
  // Calcula ganho real observado
  let gain = 0;
  
  // Se outcome indica sucesso/learnizado
  const outcomeStr = String(outcome).toLowerCase();
  
  if (outcomeStr.includes("success") || outcomeStr.includes("pass")) gain += 0.3;
  if (outcomeStr.includes("learned") || outcomeStr.includes("discovered")) gain += 0.4;
  if (outcomeStr.includes("fixed") || outcomeStr.includes("resolved")) gain += 0.3;
  if (outcomeStr.includes("error") || outcomeStr.includes("fail")) gain -= 0.2;
  
  // Complexidade do outcome
  const complexity = Math.min(1, String(outcome).length / 5000);
  gain += complexity * 0.1;
  
  return Math.max(0, Math.min(1, gain));
}

function generateReasoning(action: string, gain: number, context: StateContext): string {
  const reasons: string[] = [];
  
  if (gain > 0.7) reasons.push("alto ganho de informação esperado");
  else if (gain > 0.4) reasons.push("ganho moderado de informação");
  else reasons.push("ganho incremental");
  
  const domain = extractDomain(action);
  if (domain !== "general") reasons.push(`domínio: ${domain}`);
  
  return reasons.join("; ");
}

function updateActiveInterests(action: string, state: CuriosityState): void {
  const domain = extractDomain(action);
  const key = `domain:${domain}`;
  
  const existing = state.activeInterests.get(key);
  if (existing) {
    existing.strength = Math.min(1, existing.strength + 0.1);
    existing.lastTriggered = new Date().toISOString();
  } else {
    state.activeInterests.set(key, {
      strength: 0.5,
      lastTriggered: new Date().toISOString(),
      decayRate: 0.95,
    });
  }
  
  // Também track ação específica
  const actionKey = `action:${action.slice(0, 50)}`;
  const actionExisting = state.activeInterests.get(actionKey);
  if (actionExisting) {
    actionExisting.strength = Math.min(1, actionExisting.strength + 0.05);
  } else {
    state.activeInterests.set(actionKey, {
      strength: 0.3,
      lastTriggered: new Date().toISOString(),
      decayRate: 0.98,
    });
  }
}

function decayActiveInterests(state: CuriosityState): void {
  for (const [key, data] of state.activeInterests.entries()) {
    data.strength *= data.decayRate;
    if (data.strength < 0.05) {
      state.activeInterests.delete(key);
    }
  }
}

function getCuriosityTopics(state: CuriosityState, limit: number): Array<{ topic: string; gain: number }> {
  return [...state.activeInterests.entries()]
    .sort((a, b) => b[1].strength - a[1].strength)
    .slice(0, limit)
    .map(([topic, data]) => ({ topic, gain: data.strength }));
}