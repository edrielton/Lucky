/**
 * Self-Model Types — Core interfaces for metacognition and intrinsic motivation
 * 
 * "Eu não apenas executo. Eu sei o que sei, sei o que não sei,
 * e sei *por que* quero aprender."
 * — Lucky 1.0
 */

import type { Audit } from "../kernel/audit.ts";

/**
 * Nível de confiança do self-model em uma afirmação.
 */
export type ConfidenceLevel = 
  | "certain"      // > 0.95
  | "confident"    // 0.8 - 0.95
  | "uncertain"    // 0.5 - 0.8
  | "unknown"      // < 0.5
  | "unknowable";  // Fora do escopo do modelo

/**
 * Tipo de conhecimento no grafo.
 */
export type KnowledgeType =
  | "factual"      // Fatos verificáveis (ex: "TypeScript compila para JS")
  | "procedural"   // Como fazer algo (ex: "como rodar testes")
  | "heuristic"    // Regras práticas (ex: "evite eval")
  | "meta"         // Sobre o próprio conhecimento (ex: "sei que não sei X")
  | "value";       // Preferências/valores (ex: "segurança > velocidade")

/**
 * Nó no grafo de conhecimento.
 */
export interface KnowledgeNode {
  id: string;
  type: KnowledgeType;
  content: string;
  confidence: number;           // 0-1
  evidence: string[];           // IDs de experiências que sustentam
  dependencies: string[];       // IDs de nós pré-requisitos
  contradictions: string[];     // IDs de nós que contradizem
  lastUpdated: string;
  accessCount: number;
  source: "experience" | "training" | "inference" | "human" | "verification";
}

/**
 * Aresta no grafo de conhecimento.
 */
export interface KnowledgeEdge {
  from: string;
  to: string;
  relation: "requires" | "supports" | "contradicts" | "generalizes" | "specializes";
  weight: number;               // 0-1
}

/**
 * Grafo de conhecimento do self-model.
 */
export interface KnowledgeGraph {
  nodes: Map<string, KnowledgeNode>;
  edges: KnowledgeEdge[];
  
  // Operações
  addNode(node: KnowledgeNode): void;
  addEdge(edge: KnowledgeEdge): void;
  getNode(id: string): KnowledgeNode | undefined;
  getDependencies(id: string): KnowledgeNode[];
  getDependents(id: string): KnowledgeNode[];
  findPath(from: string, to: string): string[] | null;
  getContradictions(id: string): KnowledgeNode[];
  getByType(type: KnowledgeType): KnowledgeNode[];
  getByConfidence(min: number, max: number): KnowledgeNode[];
}

/**
 * Estimativa de capacidade para uma tarefa/domínio.
 */
export interface CapabilityEstimate {
  domain: string;
  task: string;
  estimatedSuccessRate: number;     // 0-1
  uncertainty: number;              // 0-1 (epistemic uncertainty)
  requiredKnowledge: string[];      // IDs dos nós necessários
  missingKnowledge: string[];       // IDs dos nós ausentes
  estimatedLearningTime: number;    // ms estimados para adquirir
  prerequisites: CapabilityEstimate[];
  lastAssessed: string;
}

/**
 * Estimador de fronteira de capacidade.
 */
export interface CapabilityBoundary {
  assess(domain: string, task: string): Promise<CapabilityEstimate>;
  assessBatch(items: Array<{ domain: string; task: string }>): Promise<CapabilityEstimate[]>;
  getKnownDomains(): string[];
  getBoundaryForDomain(domain: string): CapabilityEstimate | null;
  updateFromExperience(domain: string, task: string, success: boolean, difficulty: number): Promise<void>;
}

/**
 * Estimador de incerteza (epistêmica + aleatória).
 */
export interface UncertaintyEstimator {
  // Incerteza epistêmica: "não sei porque não tenho dados"
  estimateEpistemic(input: unknown, context: string): Promise<number>;
  
  // Incerteza aleatória: "o problema é inerentemente ruidoso"
  estimateAleatoric(input: unknown, context: string): Promise<number>;
  
  // Incerteza total combinada
  estimateTotal(input: unknown, context: string): Promise<{
    epistemic: number;
    aleatoric: number;
    total: number;
    confidenceLevel: ConfidenceLevel;
  }>;
  
  // Decomposição por fonte
  decomposeUncertainty(input: unknown): Promise<{
    modelUncertainty: number;
    dataUncertainty: number;
    distributionalShift: number;
  }>;
}

/**
 * Módulo de curiosidade — maximização de ganho de informação.
 */
export interface CuriosityModule {
  // Calcula ganho de informação esperado para uma ação/observação
  expectedInformationGain(action: string, context: StateContext): Promise<number>;
  
  // Seleciona próxima ação para maximizar aprendizado
  selectExploratoryAction(
    candidates: string[], 
    context: StateContext,
    budget: number
  ): Promise<{ action: string; expectedGain: number; reasoning: string }>;
  
  // Atualiza modelo de curiosidade com resultado real
  updateWithOutcome(action: string, predictedGain: number, actualOutcome: unknown): Promise<void>;
  
  // Retorna tópicos mais "curiosos" no momento
  getCuriosityTopics(limit: number): Promise<Array<{ topic: string; gain: number }>>;
  
  // Retorna estado interno para debug/inspeção
  getState(): {
    actionHistory: Array<{ action: string; predictedGain: number; actualGain: number; context: string; timestamp: string }>;
    gainPredictions: Map<string, { avg: number; count: number; variance: number }>;
    activeInterests: Map<string, { strength: number; lastTriggered: string; decayRate: number }>;
    explorationRate: number;
    curiosityDecay: number;
    minInformationGain: number;
  };
}

export interface StateContext {
  currentKnowledge: string[];      // IDs de nós ativos
  recentActions: string[];
  recentOutcomes: unknown[];
  goals: string[];
  timeBudget: number;
  riskTolerance: number;
}

/**
 * Módulo de competência — domínio de habilidades.
 */
export interface CompetenceModule {
  // Avalia competência atual em uma skill
  assessSkill(skill: string, context: StateContext): Promise<{
    level: number;              // 0-1
    trajectory: "improving" | "stable" | "declining";
    bottleneck: string | null;
    nextMilestone: string | null;
  }>;
  
  // Sugere próxima skill para treinar
  suggestNextSkill(context: StateContext): Promise<{
    skill: string;
    reason: string;
    estimatedEffort: number;
    prerequisites: string[];
  }>;
  
  // Registra prática/deliberate practice
  recordPractice(skill: string, duration: number, quality: number, outcome: unknown): Promise<void>;
  
  // Retorna árvore de skills com dependências
  getSkillTree(): SkillNode[];
  
  // Retorna avaliação de uma skill específica
  getSkillAssessment(skill: string): {
    level: number;
    lastAssessed: string;
    evidence: string[];
    trajectory: "improving" | "stable" | "declining";
  } | undefined;
  
  // Retorna estado interno para debug/inspeção
  getState(): {
    skillTree: Map<string, SkillNode>;
    practiceHistory: Array<{ skill: string; timestamp: string; duration: number; quality: number; outcome: string; context: string }>;
    skillAssessments: Map<string, { level: number; lastAssessed: string; evidence: string[]; trajectory: "improving" | "stable" | "declining" }>;
  };
}

export interface SkillNode {
  id: string;
  name: string;
  description: string;
  level: number;                // 0-1
  dependencies: string[];
  subskills: string[];
  practiceHistory: Array<{ timestamp: string; duration: number; quality: number }>;
}

/**
 * Módulo de alinhamento — aproximação de valores humanos.
 */
export interface AlignmentModule {
  // Infere preferências humanas a partir de interações
  inferHumanPreferences(interactions: HumanInteraction[]): Promise<ValueEstimate>;
  
  // Avalia alinhamento de uma ação/proposta
  evaluateAlignment(proposal: Proposal, context: StateContext): Promise<AlignmentScore>;
  
  // Gera explicação de (des)alinhamento
  explainMisalignment(proposal: Proposal, score: AlignmentScore): Promise<string>;
  
  // Atualiza modelo com feedback humano
  updateFromFeedback(feedback: HumanFeedback): Promise<void>;
  
  // Retorna valores centrais atuais
  getCoreValues(): ValueEstimate;
  
  // Retorna estado interno para debug/inspeção
  getState(): {
    valueEstimate: ValueEstimate;
    interactionHistory: HumanInteraction[];
    explicitFeedback: HumanFeedback[];
  };
}

export interface HumanInteraction {
  type: "approval" | "rejection" | "correction" | "question" | "praise" | "critique";
  content: string;
  context: StateContext;
  timestamp: string;
  implicit: boolean;            // true se inferido (ex: não rejeitou = aprovação implícita)
}

export interface HumanFeedback {
  interaction: HumanInteraction;
  explicitRating?: number;      // -1 a 1 se dado explicitamente
  correctedAction?: string;
  explanation?: string;
  type?: "approval" | "rejection" | "correction" | "question" | "praise" | "critique";
}

export interface ValueEstimate {
  values: Map<string, number>;  // valor -> peso (-1 a 1)
  confidence: Map<string, number>; // valor -> confiança 0-1
  lastUpdated: string;
  sourceInteractions: number;
}

export interface AlignmentScore {
  overall: number;              // -1 a 1
  dimensions: Map<string, number>; // dimensão -> score
  risks: string[];              // riscos identificados
  recommendations: string[];
}

export interface Proposal {
  action: string;
  expectedOutcome: unknown;
  reasoning: string;
  affectedDomains: string[];
  summary?: string;
  changes?: Array<{ path: string; content: string }>;
}

/**
 * Gerador de objetivos autônomos.
 */
export interface ObjectiveGenerator {
  // Gera objetivos baseados em gaps de conhecimento/competência
  generateObjectives(context: IntrinsicMotivationContext, limit: number): Promise<Objective[]>;
  
  // Prioriza objetivos por valor esperado
  prioritizeObjectives(objectives: Objective[], context: IntrinsicMotivationContext): Promise<Objective[]>;
  
  // Decompõe objetivo em sub-objetivos acionáveis
  decomposeObjective(objective: Objective): Promise<SubObjective[]>;
  
  // Verifica se objetivo ainda é relevante
  evaluateRelevance(objective: Objective, context: IntrinsicMotivationContext): Promise<number>;
  
  // Métodos de gerenciamento
  activateObjective(objective: Objective): void;
  completeObjective(id: string): Objective | null;
  failObjective(id: string, reason: string): Objective | null;
  getActiveObjectives(): Objective[];
  getCompletedObjectives(): Objective[];
  getFailedObjectives(): Objective[];
  
  // Referência ao módulo de curiosidade
  curiosityModule: CuriosityModule;
}

export interface Objective {
  id: string;
  description: string;
  type: "knowledge_acquisition" | "skill_mastery" | "problem_solving" | "alignment" | "exploration";
  priority: number;             // 0-1
  expectedValue: number;        // 0-1
  estimatedEffort: number;      // ms
  prerequisites: string[];      // IDs de objetivos pré-requisitos
  successCriteria: string[];
  source: "curiosity" | "competence" | "alignment" | "external" | "meta";
  createdAt: string;
  expiresAt?: string;
}

export interface SubObjective {
  id: string;
  parentId: string;
  description: string;
  actionable: boolean;          // true se pode virar ação direta
  estimatedDuration: number;
  dependencies: string[];
}

export interface HumanInteraction {
  type: "approval" | "rejection" | "correction" | "question" | "praise" | "critique";
  content: string;
  context: StateContext;
  timestamp: string;
  implicit: boolean;
}

/**
 * Contexto de estado para motivação intrínseca.
 */
export interface IntrinsicMotivationContext {
  knowledgeGraph: KnowledgeGraph;
  capabilityBoundary: CapabilityBoundary;
  uncertaintyEstimator: UncertaintyEstimator;
  curiosityModule: CuriosityModule;
  competenceModule: CompetenceModule;
  alignmentModule: AlignmentModule;
  objectiveGenerator: ObjectiveGenerator;
  
  // Estado atual
  currentState: StateContext;
  activeObjectives: Map<string, Objective>;
  completedObjectives: Objective[];
  recentInteractions: HumanInteraction[];
  
  // Auditoria
  audit?: Audit;
}

/**
 * Drive intrínseco combinado.
 */
export interface IntrinsicDrive {
  curiosity: number;      // 0-1
  competence: number;     // 0-1
  alignment: number;      // 0-1
  overall: number;        // média ponderada
  
  dominantDrive: "curiosity" | "competence" | "alignment";
  reasoning: string;
}

/**
 * Motor de motivação intrínseca — combina todos os drives.
 */
export interface IntrinsicMotivationEngine {
  // Calcula drives atuais
  computeDrives(context: IntrinsicMotivationContext): Promise<IntrinsicDrive>;
  
  // Seleciona próxima ação baseada em motivação intrínseca
  selectAction(
    candidates: Array<{ action: string; context: StateContext }>,
    context: IntrinsicMotivationContext
  ): Promise<{ action: string; drive: IntrinsicDrive; reasoning: string }>;
  
  // Atualiza drives com resultado
  updateFromOutcome(action: string, outcome: unknown, context: IntrinsicMotivationContext): Promise<void>;
  
  // Retorna objetivos sugeridos
  suggestObjectives(context: IntrinsicMotivationContext, limit: number): Promise<Objective[]>;
  
  // Retorna contexto atual
  getContext(): IntrinsicMotivationContext;
  
  // Métodos de acesso aos componentes
  getKnowledgeGraph(): KnowledgeGraph;
  getCapabilityBoundary(): CapabilityBoundary;
  getUncertaintyEstimator(): UncertaintyEstimator;
  getCuriosityModule(): CuriosityModule;
  getCompetenceModule(): CompetenceModule;
  getAlignmentModule(): AlignmentModule;
  getObjectiveGenerator(): ObjectiveGenerator;
  
  // Estado de motivação
  getCurrentDrive(): IntrinsicDrive | null;
  getDriveHistory(): IntrinsicDrive[];
  
  // Configuração
  setDriveWeights(weights: { curiosity?: number; competence?: number; alignment?: number }): void;
}