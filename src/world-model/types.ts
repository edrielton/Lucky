/**
 * World Model Types — Differentiable World Model for Planning
 * 
 * "Um modelo do mundo que pode ser diferenciado, permitindo planejamento
 * via gradiente e imaginação contrafactual."
 */

import type { StateContext } from "../self-model/types.ts";

/**
 * Estado latente do world model
 */
export interface LatentState {
  vector: Float32Array;
  timestamp: string;
  uncertainty: number; // 0-1
}

/**
 * Observação do ambiente
 */
export interface Observation {
  latent: LatentState;
  raw: unknown; // observação bruta (arquivos, testes, etc.)
  reward: number;
  done: boolean;
}

/**
 * Ação no espaço latente
 */
export interface LatentAction {
  vector: Float32Array;
  logProb: number;
  entropy: number;
}

/**
 * Transição do world model
 */
export interface Transition {
  prior: LatentState;
  posterior: LatentState;
  action: LatentAction;
  reward: number;
  done: boolean;
}

/**
 * Parâmetros do World Model
 */
export interface WorldModelConfig {
  latentDim: number;
  actionDim: number;
  hiddenDim: number;
  numLayers: number;
  dropout: number;
  learningRate: number;
  batchSize: number;
  sequenceLength: number;
  horizon: number; // horizonte de planejamento
  numSamples: number; // amostras para planejamento via imaginação
  temperature: number; // temperatura para sampling
  klWeight: number; // peso do KL divergence
  rewardWeight: number; // peso do reward prediction
  reconstructionWeight: number; // peso da reconstrução
  latentDimOverride?: number; // override para dimensão de saída do MLP
}

/**
 * Métricas de treino do World Model
 */
export interface WorldModelMetrics {
  reconstructionLoss: number;
  rewardLoss: number;
  klLoss: number;
  totalLoss: number;
  rewardAccuracy: number; // acurácia na predição de reward
  doneAccuracy: number; // acurácia na predição de done
  perplexity: number;
  epoch: number;
  step: number;
}

/**
 * Resultado de planejamento via imaginação
 */
export interface PlanningResult {
  actions: LatentAction[];
  predictedStates: LatentState[];
  predictedRewards: number[];
  totalPredictedReward: number;
  confidence: number; // 0-1
  planningTimeMs: number;
}

/**
 * Buffer de experiência para treino
 */
export interface ExperienceBuffer {
  add(transition: Transition): void;
  sample(batchSize: number): Transition[];
  size(): number;
  clear(): void;
}

/**
 * Interface do World Model
 */
export interface WorldModel {
  // Forward pass
  encode(observation: Observation): LatentState;
  decode(latent: LatentState): Observation;
  
  // Dynamics
  predictNext(latent: LatentState, action: LatentAction): { nextLatent: LatentState; reward: number; done: boolean };
  
  // Policy (para acting)
  act(latent: LatentState): LatentAction;
  
  // Planning via imagination
  plan(latent: LatentState, horizon: number, numSamples: number): PlanningResult;
  
  // Training
  train(batch: Transition[]): Promise<WorldModelMetrics>;
  
  // Save/Load
  save(path: string): Promise<void>;
  load(path: string): Promise<void>;
  
  // Metrics
  getMetrics(): WorldModelMetrics;
}

