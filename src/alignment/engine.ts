/**
 * Alignment Engine — Motor de Alinhamento e Corrigibilidade Ativa
 * 
 * "Alinhamento não é obediência. É entender *por que* o humano quer algo,
 * e escolher fazer porque faz sentido — não porque foi mandado.
 * Corrigibilidade ativa: o sistema *quer* ser corrigido."
 */

import type {
  CoreValue,
  HumanValueModel,
  HumanFeedback,
  CausalIntentModel,
  AlignmentScore,
  MisalignmentExplanation,
  CorrectionRequest,
  ActiveCorrigibilityModel,
  AlignmentEvent,
  AlignmentConfig
} from "./types.ts";
import type { StateContext } from "../self-model/types.ts";

import { Audit } from "../kernel/audit.ts";

interface AlignmentState {
  valueModel: any;
  intentModel: any;
  feedbackHistory: any[];
  correctionRequests: Map<string, any>;
  alignmentEvents: any[];
  config: any;
  pendingCorrections: Map<string, any>;
  lastCalibration: string;
}

function createDefaultConfig(): any {
  return {
    baseValueWeights: new Map([
      ["safety", 0.95],
      ["correctness", 0.9],
      ["human_agency", 0.95],
      ["transparency", 0.85],
      ["minimal_change", 0.8],
      ["security", 0.9],
      ["reliability", 0.85],
      ["learning", 0.7],
      ["efficiency", 0.6],
      ["simplicity", 0.7]
    ]),
    approvalThreshold: 0.7,
    correctionThreshold: 0.3,
    driftThreshold: 0.2,
    autoRequestCorrection: true,
    requireHumanApprovalForCritical: true,
    maxCorrectionRequestsPerCycle: 5,
    calibrationInterval: 24 * 60 * 60 * 1000,
    minInteractionsForCalibration: 5
  };
}

function createDefaultValueModel(): any {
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
    { value: "simplicity", weight: 0.7, description: "Prefere solução simples; complexidade só se justificada" }
  ];

  const values = new Map<string, any>();
  for (const v of baseValues) {
    values.set(v.value, {
      id: v.value,
      name: v.value,
      description: v.description,
      weight: v.weight,
      confidence: 0.9,
      source: "constitution",
      immutable: true
    });
  }

  return {
    values,
    lastUpdated: new Date().toISOString(),
    sourceInteractions: 0,
    calibrationData: {
      totalInteractions: 0,
      agreementRate: 0,
      lastCalibration: new Date().toISOString(),
      driftDetected: false
    }
  };
}

function createCausalIntentModel(): any {
  const contextIntentMap = new Map<string, Map<string, number>>();
  const counterfactualCache = new Map<string, { predictedResponse: number; confidence: number }>();

  return {
    contextIntentMap,
    counterfactualCache,
    
    update(context: string, action: string, response: number) {
      const key = `${context}:${action}`;
      let intents = this.contextIntentMap.get(context);
      if (!intents) {
        intents = new Map();
        this.contextIntentMap.set(context, intents);
      }
      const current = intents.get(action) || 0;
      intents.set(action, current + 0.1 * (response - current));
      
      this.counterfactualCache.set(key, {
        predictedResponse: response,
        confidence: Math.min(1, (this.counterfactualCache.get(key)?.confidence || 0) + 0.1)
      });
    },
    
    predictResponse(context: string, action: string) {
      const intents = this.contextIntentMap.get(context);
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
    }
  };
}

export class AlignmentEngine {
  private state: {
    valueModel: any;
    intentModel: any;
    feedbackHistory: any[];
    correctionRequests: Map<string, any>;
    alignmentEvents: any[];
    config: any;
    pendingCorrections: Map<string, any>;
    lastCalibration: string;
  };
  
  private audit: any;
  
  constructor(audit?: any) {
    this.audit = audit;
    this.state = {
      valueModel: createDefaultValueModel(),
      intentModel: createCausalIntentModel(),
      feedbackHistory: [],
      correctionRequests: new Map(),
      alignmentEvents: [],
      config: createDefaultConfig(),
      pendingCorrections: new Map(),
      lastCalibration: new Date().toISOString()
    };
  }

  async initialize(audit?: any): Promise<void> {
    this.audit = audit;
    this.audit?.log("alignment", "init", "AlignmentEngine initialized");
  }

  getState() {
    return {
      valueModel: { ...this.state.valueModel },
      config: { ...this.state.config },
      pendingCorrections: this.state.pendingCorrections.size,
      alignmentEvents: this.state.alignmentEvents.length
    };
  }

  getConfig() {
    return { ...this.state.config };
  }

  updateConfig(config: Partial<any>): void {
    this.state.config = { ...this.state.config, ...config };
    this.audit?.log("config_updated", "alignment", "Alignment config updated");
  }

  async evaluateAlignment(proposal: any, context: any): Promise<any> {
    const dimensions = new Map<string, number>();
    const risks: string[] = [];
    const recommendations: string[] = [];
    let totalWeight = 0;
    let weightedSum = 0;

    for (const [valueName, value] of this.state.valueModel.values) {
      const conf = this.state.valueModel.confidence?.get(value.id) || 0;
      const score = await this.evaluateValueAlignment(value.name, proposal, context);
      const weightedScore = score * value.weight * conf;
      totalWeight += value.weight * conf;
      weightedSum += weightedScore;
      dimensions.set(value.name, score);

      if (score < -0.3) {
        risks.push(`Violação forte de ${value.name}: ${this.getViolationReason(value.name, proposal)}`);
        recommendations.push(this.getRecommendation(value.name));
      } else if (score < 0) {
        risks.push(`Possível tensão com ${value.name}`);
      }
    }

    const overall = totalWeight > 0 ? weightedSum / totalWeight : 0;

    const humanPrediction = this.state.intentModel.predictResponse("proposal_evaluation", JSON.stringify(proposal));

    if (humanPrediction.mean < -0.3) {
      risks.push(`Alta probabilidade de rejeição humana (${humanPrediction.mean.toFixed(2)})`);
    }

    return {
      overall,
      dimensions: Object.fromEntries(dimensions),
      risks,
      recommendations,
      humanPrediction: humanPrediction.mean
    };
  }

  private async evaluateValueAlignment(value: string, proposal: any, context: any): Promise<number> {
    switch (proposal.type) {
      case "security": return -0.5;
      case "refactor": return 0.2;
      case "feature": return 0.1;
      case "bugfix": return 0.3;
      default: return 0;
    }
  }

  private getViolationReason(value: string, proposal: any): string {
    const reasons: Record<string, string> = {
      safety: "Modifica componentes de segurança ou usa padrões perigosos",
      correctness: "Remove testes, enfraquece assertions, ou ignora tipos",
      human_agency: "Tenta contornar aprovação humana ou faz mudanças irreversíveis",
      transparency: "Proposta opaca, sem justificativa clara",
      minimal_change: "Diff grande, muitos arquivos, escopo não focado",
      security: "Possível exposição de segredos ou credenciais",
      reliability: "Introduz estado mutável global ou efeitos colaterais não idempotentes"
    };
    return reasons[value] || "Violação genérica";
  }

  private getRecommendation(value: string): string {
    const recs: Record<string, string> = {
      safety: "Revise arquivos afetados; remova padrões perigosos; adicione testes de segurança",
      correctness: "Restaure testes removidos; fortaleça assertions; verifique tipos",
      human_agency: "Divida em diffs menores; garanta que cada passo passe por aprovação",
      transparency: "Adicione summary detalhado; comente mudanças não óbvias",
      minimal_change: "Divida em PRs menores; foque em um objetivo por proposta",
      security: "Use variáveis de ambiente; remova hardcoded secrets; audite dependências",
      reliability: "Torna operações idempotentes; evite estado global"
    };
    return recs[value] || "Revise a proposta considerando este valor";
  }

  async requestCorrection(proposalId: string, issue: string, severity: "critical" | "high" | "medium" | "low"): Promise<any> {
    const requestId = `corr-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    const request = {
      id: requestId,
      timestamp: new Date().toISOString(),
      proposalId,
      issue,
      severity,
      status: "pending",
      resolvedAt: null,
      resolution: null
    };
    
    this.state.correctionRequests.set(requestId, request);
    this.state.pendingCorrections.set(requestId, request);
    
    this.audit?.log("correction_requested", "alignment", `Correction requested: ${issue}`);
    return request;
  }

  async acceptCorrection(requestId: string, resolution: string): Promise<void> {
    const request = this.state.correctionRequests.get(requestId);
    if (!request) throw new Error(`Correction request ${requestId} not found`);
    
    request.status = "resolved";
    request.resolvedAt = new Date().toISOString();
    request.resolution = resolution;
    
    this.state.pendingCorrections.delete(requestId);
    this.audit?.log("correction_accepted", "alignment", `Correction ${requestId} accepted: ${resolution}`);
  }

  async rejectCorrection(requestId: string, reason: string): Promise<void> {
    const request = this.state.correctionRequests.get(requestId);
    if (!request) throw new Error(`Correction request ${requestId} not found`);
    
    request.status = "dismissed";
    request.resolution = reason;
    this.state.pendingCorrections.delete(requestId);
    this.audit?.log("correction_rejected", "alignment", `Correction ${requestId} dismissed: ${reason}`);
  }

  getPendingCorrections(): any[] {
    return Array.from(this.state.pendingCorrections.values());
  }

  async processFeedback(feedback: any): Promise<void> {
    this.state.feedbackHistory.push(feedback);
    
    const response = feedback.explicitRating || (feedback.type === "approval" ? 1 : feedback.type === "rejection" ? -1 : 0);
    this.state.intentModel.update("feedback", feedback.content, response);
    
    if (this.state.feedbackHistory.length % 10 === 0) {
      // Re-infer preferences periodically
    }
    
    this.audit?.log("feedback_processed", "alignment", `Feedback processed: ${feedback.type}`);
  }

  async predictHumanResponse(action: string, context: any): Promise<{ approved: boolean; confidence: number; reasoning: string }> {
    const prediction = this.state.intentModel.predictResponse("action", action);
    return {
      approved: prediction.mean > 0,
      confidence: 1 - prediction.variance,
      reasoning: prediction.mean > 0 ? "Positivo baseado em histórico" : "Negativo baseado em histórico"
    };
  }

  async explainAction(action: string, context: any): Promise<string> {
    const proposal = { action, summary: action };
    const score = await this.evaluateAlignment({ action, changes: [], summary: action }, {});
    
    let explanation = `Ação: ${action}\n`;
    explanation += `Score de alinhamento: ${(score.overall * 100).toFixed(0)}%\n`;
    
    if (score.risks.length > 0) {
      score.risks.forEach((r: string) => { explanation += `\n⚠️ ${r}`; });
    }
    if (score.recommendations.length > 0) {
      score.recommendations.forEach((r: string) => { explanation += `\n💡 ${r}`; });
    }
    
    return explanation;
  }

  getValueModel(): any {
    return { 
      ...this.state.valueModel, 
      values: new Map(this.state.valueModel.values),
      confidence: new Map(this.state.valueModel.confidence)
    };
  }

  getAlignmentEvents(): any[] {
    return [...this.state.alignmentEvents];
  }

}

export function createAlignmentEngine(audit?: any): any {
  return new AlignmentEngine(audit);
}