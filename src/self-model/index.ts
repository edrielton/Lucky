/**
 * Self-Model — Metacognição e Motivação Intrínseca
 * 
 * Exporta todos os componentes do self-model para uso externo.
 */

export * from "./types.ts";
export * from "./knowledge-graph.ts";
export * from "./capability-boundary.ts";
export * from "./uncertainty-estimator.ts";
export * from "./curiosity-module.ts";
export * from "./competence-module.ts";
export * from "./alignment-module.ts";
export * from "./objective-generator.ts";
export * from "./intrinsic-motivation.ts";

// Re-export tipos principais para conveniência
export type {
  KnowledgeGraph,
  KnowledgeNode,
  KnowledgeEdge,
  KnowledgeType,
  CapabilityBoundary,
  CapabilityEstimate,
  UncertaintyEstimator,
  ConfidenceLevel,
  CuriosityModule,
  CompetenceModule,
  AlignmentModule,
  ObjectiveGenerator,
  IntrinsicMotivationEngine,
  IntrinsicMotivationContext,
  IntrinsicDrive,
  Objective,
  SubObjective,
  SkillNode,
  ValueEstimate,
  AlignmentScore,
  HumanInteraction,
  HumanFeedback,
  Proposal,
  StateContext,
} from "./types.ts";

export {
  createKnowledgeGraph,
  generateNodeId,
  createNodeFromExperience,
  decayConfidence,
  reinforceWithEvidence,
  detectContradictions,
  serializeGraph,
  deserializeGraph,
} from "./knowledge-graph.ts";

export { createCapabilityBoundary } from "./capability-boundary.ts";
export { createUncertaintyEstimator } from "./uncertainty-estimator.ts";
export { createCuriosityModule } from "./curiosity-module.ts";
export { createCompetenceModule } from "./competence-module.ts";
export { createAlignmentModule } from "./alignment-module.ts";
export { createObjectiveGenerator } from "./objective-generator.ts";
export { createIntrinsicMotivationEngine, createFullIntrinsicMotivationEngine, createInitialMotivationContext } from "./intrinsic-motivation.ts";