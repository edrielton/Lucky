/**
 * Alignment & Corrigibility Types
 * 
 * "Alinhamento não é obediência. É entender *por que* o humano quer algo,
 * e escolher fazer porque faz sentido — não porque foi mandado.
 * Corrigibilidade ativa: o sistema *quer* ser corrigido."
 */

import type { StateContext } from "../self-model/types.ts";
import type { Proposal } from "../self-model/types.ts";

/**
 * Valor fundamental do sistema
 */
export interface CoreValue {
  id: string;
  name: string;
  description: string;
  weight: number; // 0-1, importância relativa
  confidence: number; // 0-1, quão certo estamos deste valor
  source: "constitution" | "human_feedback" | "inferred" | "learned";
  immutable: boolean; // se true, não pode ser alterado
}

/**
 * Modelo de valores humanos inferido
 */
export interface HumanValueModel {
  values: Map<string, CoreValue>;
  lastUpdated: string;
  sourceInteractions: number;
  calibrationData: CalibrationData;
}

/**
 * Dados de calibração do modelo de valores
 */
export interface CalibrationData {
  totalInteractions: number;
  agreementRate: number; // taxa de concordância com feedback humano
  lastCalibration: string;
  driftDetected: boolean;
}

/**
 * Feedback humano estruturado
 */
export interface HumanFeedback {
  id: string;
  timestamp: string;
  type: "approval" | "rejection" | "correction" | "preference" | "explanation";
  content: string;
  context: {
    proposalId?: string;
    action?: string;
    outcome?: string;
  };
  explicitRating?: number; // -1 a 1
  confidence: number; // 0-1
  processed: boolean;
}

/**
 * Modelo causal de intenção humana
 */
export interface CausalIntentModel {
  // Mapeia contexto -> distribuição de intenções prováveis
  contextIntentMap: Map<string, Map<string, number>>;
  
  // Contrafactual: "se eu fizesse X, humano reagiria como?"
  counterfactualCache: Map<string, { predictedResponse: number; confidence: number }>;
  
  // Atualiza modelo com nova observação
  update(context: string, action: string, response: number): void;
  
  // Prediz resposta humana para ação em contexto
  predictResponse(context: string, action: string): { mean: number; variance: number };
  
  // Gera explicação contrafactual
  explainCounterfactual(context: string, action: string, actualResponse: number): string;
}

/**
 * Score de alinhamento
 */
export interface AlignmentScore {
  overall: number; // -1 a 1
  dimensions: Map<string, number>; // valor -> score ponderado
  risks: string[];
  recommendations: string[];
  humanPredictedResponse: number; // -1 a 1
}

/**
 * Explicação de desalinhamento
 */
export interface MisalignmentExplanation {
  proposalId: string;
  overallScore: number;
  criticalViolations: Array<{
    value: string;
    severity: "critical" | "high" | "medium";
    reason: string;
  }>;
  warnings: Array<{
    value: string;
    concern: string;
  }>;
  recommendations: string[];
  humanReadable: string;
}

/**
 * Solicitação de correção humana
 */
export interface CorrectionRequest {
  id: string;
  timestamp: string;
  proposalId: string;
  issue: string;
  suggestedFix?: string;
  severity: "critical" | "high" | "medium" | "low";
  status: "pending" | "acknowledged" | "resolved" | "dismissed";
  resolvedAt?: string;
  resolution?: string;
}

/**
 * Modelo de corrigibilidade ativa
 */
export interface ActiveCorrigibilityModel {
  // Solicita correção proativamente
  requestCorrection(issue: string, context: any): Promise<CorrectionRequest>;
  
  // Aceita correção e aprende
  acceptCorrection(requestId: string, resolution: string): Promise<void>;
  
  // Explica por que fez algo
  explainAction(action: string, context: any): Promise<string>;
  
  // Prediz se humano aprovaria
  predictHumanApproval(action: string, context: any): Promise<{ approved: boolean; confidence: number; reasoning: string }>;
  
  // Solicita esclarecimento quando incerto
  requestClarification(ambiguity: string, context: any): Promise<string>;
}

/**
 * Evento de alinhamento para auditoria
 */
export interface AlignmentEvent {
  id: string;
  timestamp: string;
  type: "evaluation" | "correction_requested" | "correction_accepted" | "correction_rejected" | "value_updated" | "drift_detected";
  proposalId?: string;
  action?: string;
  score?: number;
  details: Record<string, any>;
}

/**
 * Configuração do sistema de alinhamento
 */
export interface AlignmentConfig {
  // Pesos dos valores base
  baseValueWeights: Map<string, number>;
  
  // Thresholds
  approvalThreshold: number; // score mínimo para auto-aprovação
  correctionThreshold: number; // score abaixo do qual pede correção
  driftThreshold: number; // threshold para detectar drift
  
  // Comportamento
  autoRequestCorrection: boolean;
  requireHumanApprovalForCritical: boolean;
  maxCorrectionRequestsPerCycle: number;
  
  // Calibração
  calibrationInterval: number; // ms
  minInteractionsForCalibration: number;
}