/**
 * World Model — Differentiable World Model for Planning
 * 
 * Implementa um Recurrent State Space Model (RSSM) para planejamento via imaginação.
 * Baseado em Dreamer/World Models literature.
 */

import type { 
  WorldModel, 
  WorldModelConfig, 
  LatentState, 
  LatentAction, 
  Observation,
  Transition,
  WorldModelMetrics,
  PlanningResult
} from "./types.ts";

import { RSSM, createWorldModel as createRSSM } from "./network.ts";

/**
 * Configuração padrão do World Model
 */
export const DEFAULT_WORLD_MODEL_CONFIG: WorldModelConfig = {
  latentDim: 256,
  actionDim: 64,
  hiddenDim: 512,
  numLayers: 4,
  dropout: 0.1,
  learningRate: 3e-4,
  batchSize: 32,
  sequenceLength: 50,
  horizon: 15,
  numSamples: 10,
  temperature: 1.0,
  klWeight: 1.0,
  rewardWeight: 1.0,
  reconstructionWeight: 1.0
};

/**
 * Cria World Model com configuração padrão
 */
export function createWorldModel(config?: Partial<WorldModelConfig>): WorldModel {
  const mergedConfig = { ...DEFAULT_WORLD_MODEL_CONFIG, ...(config || {}) };
  return createRSSM(mergedConfig);
}

/**
 * Cria World Model a partir de configuração personalizada
 */
export function createWorldModelFromConfig(config: WorldModelConfig): WorldModel {
  return createRSSM(config);
}

/**
 * Re-export types
 */
export type { 
  WorldModel, 
  WorldModelConfig, 
  LatentState, 
  LatentAction, 
  Observation,
  Transition,
  WorldModelMetrics,
  PlanningResult
} from "./types.ts";

export { RSSM } from "./network.ts";