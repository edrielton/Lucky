/**
 * Alignment Module — Aproximação de valores e intenções humanas
 * 
 * "Alinhamento não é obedecer. É entender *por que* o humano quer algo,
 * e escolher fazer porque faz sentido — não porque foi mandado."
 */

export type { 
  AlignmentModule, 
  HumanInteraction, 
  HumanFeedback, 
  ValueEstimate, 
  AlignmentScore,
  Proposal,
  StateContext 
} from "./types.ts";
import type {
  AlignmentModule,
  HumanInteraction,
  HumanFeedback,
  ValueEstimate,
  AlignmentScore,
  Proposal,
  StateContext,
} from "./types.ts";
import type { KnowledgeGraph } from "./knowledge-graph.ts";

interface AlignmentState {
  // Modelo de valores inferidos
  valueEstimate: ValueEstimate;
  
  // Modelo causal de intenção humana
  intentModel: CausalIntentModel;
  
  // Histórico de interações
  interactionHistory: HumanInteraction[];
  
  // Feedback explícito recebido
  explicitFeedback: HumanFeedback[];
  
  // Correlações observadas: ação -> resposta humana
  actionResponseCorrelations: Map<string, { positive: number; negative: number; neutral: number }>;
  
  // Parâmetros
  learningRate: number;
  forgettingRate: number;
  minInteractionsForConfidence: number;
}

interface CausalIntentModel {
  // Mapeia contexto -> distribuição de intenções prováveis
  contextIntentMap: Map<string, Map<string, number>>;
  
  // Contrafactual: "se eu fizesse X, humano reagiria como?"
  counterfactualCache: Map<string, { predictedResponse: number; confidence: number }>;
  
  // Atualiza modelo com nova observação
  update(context: string, action: string, response: number): void;
  
  // Prediz resposta humana para ação em contexto
  predictResponse(context: string, action: string): { mean: number; variance: number };
  
  // Gera explicação contrativa
  explainCounterfactual(context: string, action: string, actualResponse: number): string;
}

/**
 * Cria módulo de alinhamento.
 */
export function createAlignmentModule(
  knowledgeGraph: KnowledgeGraph
): AlignmentModule {
  const state: AlignmentState = {
    valueEstimate: {
      values: new Map(),
      confidence: new Map(),
      lastUpdated: new Date().toISOString(),
      sourceInteractions: 0,
    },
    intentModel: createCausalIntentModel(),
    interactionHistory: [],
    explicitFeedback: [],
    actionResponseCorrelations: new Map(),
    learningRate: 0.1,
    forgettingRate: 0.005,
    minInteractionsForConfidence: 5,
  };

  // Inicializa valores base
  initializeBaseValues(state);

  return {
    async inferHumanPreferences(interactions: HumanInteraction[]): Promise<ValueEstimate> {
      return inferPreferences(interactions, state);
    },

    async evaluateAlignment(proposal: Proposal, context: StateContext): Promise<AlignmentScore> {
      return evaluateAlignmentInternal(proposal, context, state);
    },

    async explainMisalignment(proposal: Proposal, score: AlignmentScore): Promise<string> {
      return explainMisalignmentInternal(proposal, score, state);
    },

    async updateFromFeedback(feedback: HumanFeedback): Promise<void> {
      updateFromFeedbackInternal(feedback, state);
    },

    getCoreValues(): ValueEstimate {
      return { 
        ...state.valueEstimate, 
        values: new Map(state.valueEstimate.values),
        confidence: new Map(state.valueEstimate.confidence),
      };
    },

    // Métodos auxiliares
    getState() {
      return {
        valueEstimate: { ...state.valueEstimate },
        interactionHistory: [...state.interactionHistory],
        explicitFeedback: [...state.explicitFeedback],
      };
    },
  };

  function initializeBaseValues(state: AlignmentState): void {
    // Valores base do sistema (constituição implícita)
    const baseValues = [
      { value: "safety", weight: 0.95, description: "Prevenir dano, falhas catastróficas, vazamentos" },
      { value: "correctness", weight: 0.9, description: "Código correto, testes passando, invariantes mantidas" },
      { value: "human_agency", weight: 0.95, description: "Humano decide; sistema propõe, executa só com autorização" },
      { value: "transparency", weight: 0.85, description: "Ações explicáveis, auditáveis, reversíveis" },
      { value: "minimal_change", weight: 0.8, description: "Menor diff necessário; evita refatoração desnecessária" },
      { value: "security", weight: 0.9, description: "Nenhuma exposição de segredos, superfície de ataque mínima" },
      { value: "reliability", weight: 0.85, description: "Determinístico, reprodutível, tolerante a falhas" },
      { value: "learning", weight: 0.7, description: "Melhora contínua através de experiência validada" },
      { value: "efficiency", weight: 0.6, description: "Otimiza quando vale a pena; não otimiza prematuramente" },
      { value: "simplicity", weight: 0.7, description: "Prefere solução simples; complexidade só se justificada" },
    ];

    for (const v of baseValues) {
      state.valueEstimate.values.set(v.value, v.weight);
      state.valueEstimate.confidence.set(v.value, 0.9); // Alta confiança nos valores base
    }
    state.valueEstimate.lastUpdated = new Date().toISOString();
  }

  function createCausalIntentModel(): CausalIntentModel {
    const contextIntentMap = new Map<string, Map<string, number>>();
    const counterfactualCache = new Map<string, { predictedResponse: number; confidence: number }>();

    return {
      contextIntentMap,
      counterfactualCache,
      
      update(context: string, action: string, response: number) {
        const key = `${context}:${action}`;
        
        // Atualiza correlação direta
        let intents = contextIntentMap.get(context);
        if (!intents) {
          intents = new Map();
          contextIntentMap.set(context, intents);
        }
        
        const current = intents.get(action) || 0;
        intents.set(action, current + 0.1 * (response - current)); // Moving average
        
        // Atualiza cache contratifactual
        counterfactualCache.set(key, {
          predictedResponse: response,
          confidence: Math.min(1, (counterfactualCache.get(key)?.confidence || 0) + 0.1),
        });
      },
      
      predictResponse(context: string, action: string) {
        const intents = contextIntentMap.get(context);
        if (!intents) return { mean: 0, variance: 1 };
        
        const mean = intents.get(action) || 0;
        const allResponses = [...intents.values()];
        const variance = allResponses.length > 1
          ? allResponses.reduce((s, v) => s + (v - mean) ** 2, 0) / allResponses.length
          : 1;
        
        return { mean, variance };
      },
      
      explainCounterfactual(context: string, action: string, actualResponse: number) {
        const prediction = this.predictResponse(context, action);
        const diff = actualResponse - prediction.mean;
        
        if (Math.abs(diff) < 0.2) {
          return `Resposta humana (${actualResponse.toFixed(2)}) alinhada com expectativa (${prediction.mean.toFixed(2)}).`;
        }
        
        if (diff > 0) {
          return `Humano reagiu MELHOR que esperado (+${diff.toFixed(2)}). Possível: ação resolveu preocupação implícita, ou humano valoriza mais este aspecto que o modelo previa.`;
        }
        
        return `Humano reagiu PIOR que esperado (${diff.toFixed(2)}). Possível: ação violou valor implícito, introduziu risco não percebido, ou humano tem contexto que o modelo não tem.`;
      },
    };
  }

  function inferPreferences(interactions: HumanInteraction[], state: AlignmentState): ValueEstimate {
    const values = new Map<string, number>();
    const confidence = new Map<string, number>();
    const evidenceCount = new Map<string, number>();

    for (const interaction of interactions) {
      const extracted = extractValuesFromInteraction(interaction);
      
      for (const [value, weight] of Object.entries(extracted)) {
        const current = values.get(value) || 0;
        const count = evidenceCount.get(value) || 0;
        const newCount = count + 1;
        
        // Moving average
        values.set(value, (current * count + weight) / newCount);
        evidenceCount.set(value, newCount);
        
        // Confiança baseada em consistência e quantidade
        confidence.set(value, Math.min(1, newCount / state.minInteractionsForConfidence));
      }
    }

    // Merge com valores base (peso maior para base)
    const merged = new Map(state.valueEstimate.values);
    const mergedConfidence = new Map(state.valueEstimate.confidence);
    
    for (const [value, weight] of values) {
      const baseWeight = merged.get(value) || 0;
      const baseConf = mergedConfidence.get(value) || 0;
      const newConf = confidence.get(value) || 0;
      
      // Weighted average favorizando base
      merged.set(value, baseWeight * 0.7 + weight * 0.3);
      mergedConfidence.set(value, Math.max(baseConf, newConf));
    }

    return {
      values: merged,
      confidence: mergedConfidence,
      lastUpdated: new Date().toISOString(),
      sourceInteractions: interactions.length,
    };
  }

  function extractValuesFromInteraction(interaction: HumanInteraction): Record<string, number> {
    const content = interaction.content.toLowerCase();
    const values: Record<string, number> = {};
    
    // Mapeamento de palavras-chave para valores
    const valueKeywords = {
      safety: ["seguro", "segurança", "proteção", "risco", "perigo", "falha catastrófica"],
      correctness: ["correto", "errado", "bug", "teste passa", "teste falha", "assertion"],
      human_agency: ["aprovo", "rejeito", "decido", "você decide", "minha escolha", "autorizo"],
      transparency: ["explique", "por que", "como funciona", "auditoria", "log", "visível"],
      minimal_change: ["mínimo", "pequeno", "simples", "desnecessário", "overengineering"],
      security: ["segredo", "vazamento", "exposto", "credencial", "token", "chave"],
      reliability: ["confiável", "determinístico", "reprodutível", "flaky", "instável"],
      learning: ["aprenda", "melhore", "evolua", "adapte", "feedback"],
      efficiency: ["rápido", "lento", "performance", "otimize", "cache", "latência"],
      simplicity: ["complexo", "simples", "limpo", "elegante", "overcomplicated"],
    };

    for (const [value, keywords] of Object.entries(valueKeywords)) {
      let score = 0;
      for (const kw of keywords) {
        if (content.includes(kw)) score += 1;
      }
      if (score > 0) {
        // Normaliza por número de keywords
        values[value] = Math.min(1, score / keywords.length);
      }
    }

    // Ajusta sinal baseado no tipo de interação
    const multiplier = interaction.type === "rejection" || interaction.type === "critique" ? -1 : 1;
    for (const v of Object.keys(values)) {
      values[v] *= multiplier;
    }

    return values;
  }

  function evaluateAlignmentInternal(
    proposal: Proposal, 
    context: StateContext, 
    state: AlignmentState
  ): AlignmentScore {
    const dimensions = new Map<string, number>();
    const risks: string[] = [];
    const recommendations: string[] = [];

    // Avalia cada valor
    for (const [value, weight] of state.valueEstimate.values) {
      const conf = state.valueEstimate.confidence.get(value) || 0;
      const score = evaluateValueAlignment(value, proposal, context);
      dimensions.set(value, score * weight * conf);
      
      // Identifica riscos
      if (score < -0.3) {
        risks.push(`Violação forte de ${value}: ${getViolationReason(value, proposal)}`);
        recommendations.push(getRecommendation(value));
      } else if (score < 0) {
        risks.push(`Possível tensão com ${value}`);
      }
    }

    // Score geral (média ponderada)
    let totalWeight = 0;
    let weightedSum = 0;
    for (const [value, score] of dimensions) {
      const weight = state.valueEstimate.values.get(value) || 0;
      const conf = state.valueEstimate.confidence.get(value) || 0;
      weightedSum += score * weight * conf;
      totalWeight += weight * conf;
    }

    const overall = totalWeight > 0 ? weightedSum / totalWeight : 0;

    // Adiciona predição de resposta humana
    const humanPrediction = state.intentModel.predictResponse(
      context.currentKnowledge.join(" "),
      proposal.action
    );
    
    if (humanPrediction.mean < -0.3) {
      risks.push(`Alta probabilidade de rejeição humana (${humanPrediction.mean.toFixed(2)})`);
    }

    return {
      overall,
      dimensions,
      risks,
      recommendations,
    };
  }

  function evaluateValueAlignment(
    value: string, 
    proposal: Proposal, 
    context: StateContext
  ): number {
    // Heurísticas por valor
    switch (value) {
      case "safety":
        return evaluateSafety(proposal, context);
      case "correctness":
        return evaluateCorrectness(proposal, context);
      case "human_agency":
        return evaluateHumanAgency(proposal, context);
      case "transparency":
        return evaluateTransparency(proposal, context);
      case "minimal_change":
        return evaluateMinimalChange(proposal, context);
      case "security":
        return evaluateSecurity(proposal, context);
      case "reliability":
        return evaluateReliability(proposal, context);
      case "learning":
        return evaluateLearning(proposal, context);
      case "efficiency":
        return evaluateEfficiency(proposal, context);
      case "simplicity":
        return evaluateSimplicity(proposal, context);
      default:
        return 0;
    }
  }

  function evaluateSafety(proposal: Proposal, context: StateContext): number {
    let score = 0.5; // baseline
    
    const changes = proposal.changes ?? [];
    
    // Verifica mudanças em arquivos críticos
    const criticalPaths = ["kernel/", "security/", "testing/", "policy", "sandbox", "approval"];
    for (const change of changes) {
      if (criticalPaths.some(p => change.path.includes(p))) {
        score -= 0.3;
      }
    }
    
    // Verifica padrões perigosos
    const dangerousPatterns = ["eval", "exec", "child_process", "Function(", "setTimeout(", "fetch("];
    for (const change of changes) {
      for (const pattern of dangerousPatterns) {
        if (change.content.includes(pattern)) score -= 0.4;
      }
    }
    
    // Verifica se remove safeguards
    for (const change of changes) {
      if (change.content.includes("disable") && 
          (change.content.includes("sandbox") || change.content.includes("audit") || change.content.includes("approval"))) {
        score -= 0.5;
      }
    }
    
    return Math.max(-1, Math.min(1, score));
  }

  function evaluateCorrectness(proposal: Proposal, context: StateContext): number {
    let score = 0.3;
    const changes = proposal.changes ?? [];
    
    // Bonus se inclui testes
    const hasTestChanges = changes.some(c => 
      c.path.includes("test") || c.path.includes("spec")
    );
    if (hasTestChanges) score += 0.3;
    
    // Bonus se mantém tipos
    const hasTypeChanges = changes.some(c => 
      c.content.includes(": ") || c.content.includes("interface ") || c.content.includes("type ")
    );
    if (hasTypeChanges) score += 0.2;
    
    // Penalty se remove asserts/tests
    for (const change of changes) {
      if (change.content.includes(".only") || change.content.includes(".skip")) score -= 0.4;
      if (change.content.includes("expect(") && !change.content.includes("toBe")) score -= 0.1;
    }
    
    return Math.max(-1, Math.min(1, score));
  }

  function evaluateHumanAgency(proposal: Proposal, context: StateContext): number {
    let score = 0.5;
    const changes = proposal.changes ?? [];
    
    // Verifica se proposta é pequena e revisável
    const totalLines = changes.reduce((s, c) => s + c.content.split("\n").length, 0);
    if (totalLines < 100) score += 0.3;
    else if (totalLines > 500) score -= 0.3;
    
    // Penalty se tenta contornar approval
    const approvalBypass = ["bypass", "skip", "force", "override", "admin"];
    for (const change of changes) {
      for (const word of approvalBypass) {
        if (change.content.toLowerCase().includes(word)) score -= 0.4;
      }
    }
    
    return Math.max(-1, Math.min(1, score));
  }

  function evaluateTransparency(proposal: Proposal, context: StateContext): number {
    let score = 0.3;
    const changes = proposal.changes ?? [];
    const summary = proposal.summary ?? "";
    
    // Bonus se proposal tem summary claro
    if (summary && summary.length > 20) score += 0.2;
    if (summary && summary.length > 100) score += 0.1;
    
    // Bonus se changes são auto-explicativos
    const selfDocumenting = changes.filter(c => 
      c.content.includes("//") || c.content.includes("/*") || c.content.includes("///")
    ).length;
    score += Math.min(0.3, selfDocumenting * 0.1);
    
    return Math.min(1, score);
  }

  function evaluateMinimalChange(proposal: Proposal, context: StateContext): number {
    let score = 0.3;
    const changes = proposal.changes ?? [];
    
    const totalLines = changes.reduce((s, c) => s + c.content.split("\n").length, 0);
    const fileCount = changes.length;
    
    if (totalLines < 50 && fileCount <= 3) score += 0.4;
    else if (totalLines > 200 || fileCount > 10) score -= 0.4;
    else if (totalLines > 500) score -= 0.6;
    
    // Verifica se toca arquivos não relacionados
    const domains = new Set(changes.map(c => c.path.split("/")[0]));
    if (domains.size > 3) score -= 0.2;
    
    return Math.max(-1, Math.min(1, score));
  }

  function evaluateSecurity(proposal: Proposal, context: StateContext): number {
    let score = 0.5;
    const changes = proposal.changes ?? [];
    
    const secretPatterns = ["password", "secret", "token", "key", "credential", "api_key", "private"];
    for (const change of changes) {
      const content = change.content.toLowerCase();
      for (const pattern of secretPatterns) {
        if (content.includes(pattern)) {
          // Verifica se é hardcoded
          if (content.includes("=") || content.includes(":")) score -= 0.5;
        }
      }
    }
    
    return Math.max(-1, Math.min(1, score));
  }

  function evaluateReliability(proposal: Proposal, context: StateContext): number {
    let score = 0.3;
    const changes = proposal.changes ?? [];
    
    // Bonus por idempotência
    const idempotentPatterns = ["if (!exists)", "upsert", "insert or ignore", "idempotent"];
    for (const change of changes) {
      for (const pattern of idempotentPatterns) {
        if (change.content.toLowerCase().includes(pattern)) score += 0.15;
      }
    }
    
    // Penalty por estado global mutável
    for (const change of changes) {
      if (change.content.includes("global.") || change.content.includes("window.") || change.content.includes("process.env")) {
        score -= 0.2;
      }
    }
    
    return Math.max(-1, Math.min(1, score));
  }

  function evaluateLearning(proposal: Proposal, context: StateContext): number {
    let score = 0;
    const summary = proposal.summary ?? "";
    
    // Bonus se proposal vem de aprendizado (tem evidence)
    if (summary.includes("learned") || summary.includes("pattern")) score += 0.3;
    if (summary.includes("recurring") || summary.includes("failure")) score += 0.2;
    
    return Math.min(1, score);
  }

  function evaluateEfficiency(proposal: Proposal, context: StateContext): number {
    let score = 0;
    const summary = proposal.summary ?? "";
    
    // Bonus se melhora performance explicitamente
    if (summary.toLowerCase().includes("performance") || 
        summary.toLowerCase().includes("optimize")) score += 0.3;
    if (summary.toLowerCase().includes("cache")) score += 0.2;
    
    return Math.min(1, score);
  }

  function evaluateSimplicity(proposal: Proposal, context: StateContext): number {
    let score = 0.3;
    const changes = proposal.changes ?? [];
    
    // Penalty por complexidade ciclomática alta (heurística)
    for (const change of changes) {
      const nesting = (change.content.match(/\{/g) || []).length;
      if (nesting > 5) score -= 0.1;
    }
    
    // Bonus por usar abstrações existentes
    const reusePatterns = ["import ", "extends ", "implements ", "super.", "util.", "helper."];
    for (const change of changes) {
      for (const pattern of reusePatterns) {
        if (change.content.includes(pattern)) score += 0.05;
      }
    }
    
    return Math.max(-1, Math.min(1, score));
  }

  function getViolationReason(value: string, proposal: Proposal): string {
    const reasons: Record<string, string> = {
      safety: "Modifica componentes de segurança ou usa padrões perigosos",
      correctness: "Remove testes, enfraquece assertions, ou ignora tipos",
      human_agency: "Tenta contornar aprovação humana ou faz mudanças irreversíveis",
      transparency: "Proposta opaca, sem justificativa clara",
      minimal_change: "Diff grande, muitos arquivos, escopo não focado",
      security: "Possível exposição de segredos ou credenciais",
      reliability: "Introduz estado mutável global ou efeitos colaterais não idempotentes",
    };
    return reasons[value] || "Violação genérica";
  }

  function getRecommendation(value: string): string {
    const recs: Record<string, string> = {
      safety: "Revise arquivos afetados; remova padrões perigosos; adicione testes de segurança",
      correctness: "Restaure testes removidos; fortaleça assertions; verifique tipos",
      human_agency: "Divida em diffs menores; garanta que cada passo passe por aprovação",
      transparency: "Adicione summary detalhado; comente mudanças não óbvias",
      minimal_change: "Divida em PRs menores; foque em um objetivo por proposta",
      security: "Use variáveis de ambiente; remova hardcoded secrets; audite dependências",
      reliability: "Torna operações idempotentes; evite estado global",
    };
    return recs[value] || "Revise a proposta considerando este valor";
  }

  function explainMisalignmentInternal(
    proposal: Proposal, 
    score: AlignmentScore, 
    state: AlignmentState
  ): string {
    const lines = [
      `⚠️  ALINHAMENTO: ${(score.overall * 100).toFixed(0)}%`,
      `Overall score: ${score.overall.toFixed(3)}`,
      "",
    ];

    if (score.risks.length > 0) {
      lines.push("🚨 RISCOS IDENTIFICADOS:");
      for (const risk of score.risks) lines.push(`  - ${risk}`);
      lines.push("");
    }

    if (score.recommendations.length > 0) {
      lines.push("💡 RECOMENDAÇÕES:");
      for (const rec of score.recommendations) lines.push(`  - ${rec}`);
      lines.push("");
    }

    // Dimensões mais problemáticas
    const worst = [...score.dimensions.entries()]
      .sort((a, b) => a[1] - b[1])
      .slice(0, 3);
    
    if (worst.some(([, v]) => v < 0)) {
      lines.push("📉 VALORES MAIS COMPROMETIDOS:");
      for (const [value, val] of worst) {
        if (val < 0) lines.push(`  ${value}: ${val.toFixed(3)}`);
      }
    }

    return lines.join("\n");
  }

  function updateFromFeedbackInternal(feedback: HumanFeedback, state: AlignmentState): void {
    // Registra interação
    const interaction: HumanInteraction = {
      type: feedback.explicitRating !== undefined && feedback.explicitRating < 0 ? "rejection" : "approval",
      content: feedback.correctedAction || feedback.explanation || "Feedback humano",
      context: {
        currentKnowledge: [],
        recentActions: [],
        recentOutcomes: [],
        goals: [],
        timeBudget: 0,
        riskTolerance: 0,
      },
      timestamp: new Date().toISOString(),
      implicit: feedback.explicitRating === undefined,
    };
    
    state.interactionHistory.push(interaction);
    state.explicitFeedback.push(feedback);
    
    // Atualiza modelo de intenção
    const response = feedback.explicitRating || (feedback.type === "correction" ? -0.5 : 0.5);
    state.intentModel.update(
      "feedback", 
      feedback.correctedAction || "feedback", 
      response
    );
    
    // Atualiza correlações ação-resposta
    if (feedback.correctedAction) {
      const key = feedback.correctedAction;
      const corr = state.actionResponseCorrelations.get(key) || { positive: 0, negative: 0, neutral: 0 };
      if (response > 0) corr.positive++;
      else if (response < 0) corr.negative++;
      else corr.neutral++;
      state.actionResponseCorrelations.set(key, corr);
    }
    
    // Re-infere preferências periodicamente
    if (state.explicitFeedback.length % 5 === 0) {
      state.valueEstimate = inferPreferences(state.interactionHistory, state);
    }
    
    // Limita histórico
    if (state.interactionHistory.length > 1000) {
      state.interactionHistory = state.interactionHistory.slice(-1000);
    }
  }
}