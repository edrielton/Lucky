/**
 * Capability Boundary — Estimador de fronteira de capacidade
 * 
 * "Eu sei até onde chego. E sei exatamente o que me falta para ir além."
 */

export type { CapabilityBoundary, CapabilityEstimate } from "./types.ts";
import type { CapabilityBoundary, CapabilityEstimate } from "./types.ts";
import { createKnowledgeGraph, reinforceWithEvidence } from "./knowledge-graph.ts";
import type { KnowledgeGraph, KnowledgeNode } from "./knowledge-graph.ts";

interface DomainProfile {
  name: string;
  knownTasks: Map<string, TaskRecord>;
  successRate: number;
  avgDifficulty: number;
  knowledgeGaps: string[];
  lastUpdated: string;
}

interface TaskRecord {
  task: string;
  attempts: number;
  successes: number;
  lastDifficulty: number;
  lastAttempt: string;
  requiredKnowledge: string[];
}

/**
 * Cria estimador de fronteira de capacidade.
 */
export function createCapabilityBoundary(
  knowledgeGraph: KnowledgeGraph
): CapabilityBoundary {
  const domains = new Map<string, DomainProfile>();
  const difficultyCache = new Map<string, number>();

  // Carrega domínios conhecidos do knowledge graph
  initializeFromKnowledgeGraph(knowledgeGraph, domains);

  return {
    async assess(domain: string, task: string): Promise<CapabilityEstimate> {
      return assessSingle(domain, task, domains, knowledgeGraph);
    },

    async assessBatch(items: Array<{ domain: string; task: string }>): Promise<CapabilityEstimate[]> {
      return Promise.all(items.map(({ domain, task }) => 
        assessSingle(domain, task, domains, knowledgeGraph)
      ));
    },

    getKnownDomains() {
      return [...domains.keys()];
    },

    getBoundaryForDomain(domain: string) {
      const profile = domains.get(domain);
      if (!profile) return null;

      // Retorna estimativa agregada para o domínio
      const tasks = [...profile.knownTasks.values()];
      if (tasks.length === 0) return null;

      const avgSuccess = tasks.reduce((s, t) => s + t.successes / Math.max(1, t.attempts), 0) / tasks.length;
      const avgDiff = tasks.reduce((s, t) => s + t.lastDifficulty, 0) / tasks.length;

      return {
        domain,
        task: "domain_aggregate",
        estimatedSuccessRate: avgSuccess,
        uncertainty: tasks.length < 5 ? 0.5 : 0.2,
        requiredKnowledge: profile.knowledgeGaps,
        missingKnowledge: profile.knowledgeGaps,
        estimatedLearningTime: estimateLearningTime(profile),
        prerequisites: [],
        lastAssessed: new Date().toISOString(),
      };
    },

    async updateFromExperience(
      domain: string, 
      task: string, 
      success: boolean, 
      difficulty: number
    ): Promise<void> {
      let profile = domains.get(domain);
      if (!profile) {
        profile = {
          name: domain,
          knownTasks: new Map(),
          successRate: 0,
          avgDifficulty: 0,
          knowledgeGaps: [],
          lastUpdated: new Date().toISOString(),
        };
        domains.set(domain, profile);
      }

      const key = `${domain}:${task}`;
      let record = profile.knownTasks.get(key);
      if (!record) {
        record = {
          task,
          attempts: 0,
          successes: 0,
          lastDifficulty: difficulty,
          lastAttempt: new Date().toISOString(),
          requiredKnowledge: [],
        };
        profile.knownTasks.set(key, record);
      }

      record.attempts++;
      if (success) record.successes++;
      record.lastDifficulty = difficulty;
      record.lastAttempt = new Date().toISOString();

      // Atualiza métricas do domínio
      const tasks = [...profile.knownTasks.values()];
      const totalAttempts = tasks.reduce((s, t) => s + t.attempts, 0);
      const totalSuccesses = tasks.reduce((s, t) => s + t.successes, 0);
      profile.successRate = totalAttempts > 0 ? totalSuccesses / totalAttempts : 0;
      profile.avgDifficulty = tasks.reduce((s, t) => s + t.lastDifficulty, 0) / tasks.length;
      profile.lastUpdated = new Date().toISOString();

      // Atualiza knowledge gaps baseado em falhas
      if (!success && difficulty > 0.5) {
        updateKnowledgeGaps(profile, knowledgeGraph, task, difficulty);
      }
    },
  };
}

function initializeFromKnowledgeGraph(kg: KnowledgeGraph, domains: Map<string, DomainProfile>): void {
  // Extrai domínios dos nós de conhecimento procedural
  const proceduralNodes = kg.getByType("procedural");
  
  for (const node of proceduralNodes) {
    const domain = extractDomain(node.content);
    if (!domain) continue;

    let profile = domains.get(domain);
    if (!profile) {
      profile = {
        name: domain,
        knownTasks: new Map(),
        successRate: 0,
        avgDifficulty: 0,
        knowledgeGaps: [],
        lastUpdated: new Date().toISOString(),
      };
      domains.set(domain, profile);
    }

    // Adiciona task conhecida
    const taskKey = `${domain}:${node.content.slice(0, 50)}`;
    if (!profile.knownTasks.has(taskKey)) {
      profile.knownTasks.set(taskKey, {
        task: node.content,
        attempts: 0,
        successes: 0,
        lastDifficulty: 0.5,
        lastAttempt: node.lastUpdated,
        requiredKnowledge: node.dependencies,
      });
    }
  }
}

function extractDomain(content: string): string | null {
  const domains = [
    "typescript", "javascript", "testing", "security", "architecture",
    "refactoring", "debugging", "performance", "api-design", "database",
    "deployment", "monitoring", "documentation", "code-review"
  ];

  const lower = content.toLowerCase();
  for (const d of domains) {
    if (lower.includes(d)) return d;
  }
  return "general";
}

async function assessSingle(
  domain: string,
  task: string,
  domains: Map<string, DomainProfile>,
  kg: KnowledgeGraph
): Promise<CapabilityEstimate> {
  const profile = domains.get(domain);
  
  if (!profile || profile.knownTasks.size === 0) {
    // Domínio desconhecido — alta incerteza
    return {
      domain,
      task,
      estimatedSuccessRate: 0.3,
      uncertainty: 0.9,
      requiredKnowledge: [],
      missingKnowledge: [`unknown_domain:${domain}`],
      estimatedLearningTime: 2 * 60 * 60 * 1000, // 2h base
      prerequisites: [],
      lastAssessed: new Date().toISOString(),
    };
  }

  const key = `${domain}:${task}`;
  const record = profile.knownTasks.get(key);

  if (!record) {
    // Task nova no domínio conhecido
    const domainSuccess = profile.successRate;
    const difficulty = estimateTaskDifficulty(task, kg);
    
    return {
      domain,
      task,
      estimatedSuccessRate: Math.max(0.1, domainSuccess * (1 - difficulty * 0.5)),
      uncertainty: 0.7,
      requiredKnowledge: extractRequiredKnowledge(task, kg),
      missingKnowledge: [`untried_task:${task}`],
      estimatedLearningTime: estimateLearningTimeFromDifficulty(difficulty),
      prerequisites: [],
      lastAssessed: new Date().toISOString(),
    };
  }

  // Task conhecida — usa histórico
  const successRate = record.attempts > 0 ? record.successes / record.attempts : 0;
  const difficulty = record.lastDifficulty;
  const requiredKnowledge = record.requiredKnowledge;

  // Incerteza diminui com mais tentativas
  const uncertainty = Math.max(0.1, 1 / (1 + record.attempts * 0.5));

  return {
    domain,
    task,
    estimatedSuccessRate: successRate,
    uncertainty,
    requiredKnowledge,
    missingKnowledge: successRate < 0.7 ? [`low_success:${task}`] : [],
    estimatedLearningTime: successRate > 0.8 ? 0 : estimateLearningTimeFromDifficulty(difficulty),
    prerequisites: [],
    lastAssessed: new Date().toISOString(),
  };
}

function estimateTaskDifficulty(task: string, kg: KnowledgeGraph): number {
  const cacheKey = `difficulty:${task}`;
  // Simplificado: baseado em complexidade textual e conhecimento requerido
  const words = task.toLowerCase().split(/\s+/);
  const complexityWords = ["refactor", "architect", "design", "optimize", "secure", "distributed", "concurrent"];
  const simpleWords = ["fix", "add", "update", "change", "rename", "format"];
  
  let difficulty = 0.3; // base
  
  for (const w of complexityWords) {
    if (task.toLowerCase().includes(w)) difficulty += 0.15;
  }
  for (const w of simpleWords) {
    if (task.toLowerCase().includes(w)) difficulty -= 0.1;
  }
  
  // Verifica dependências no knowledge graph
  const relevantNodes = kg.getByType("procedural").filter(n => 
    n.content.toLowerCase().includes(task.toLowerCase().split(" ")[0])
  );
  if (relevantNodes.length > 0) {
    difficulty -= 0.1 * relevantNodes.length;
  }
  
  return Math.max(0.1, Math.min(1.0, difficulty));
}

function extractRequiredKnowledge(task: string, kg: KnowledgeGraph): string[] {
  const keywords = task.toLowerCase().split(/\s+/).filter(w => w.length > 3);
  const knowledge: string[] = [];
  
  for (const node of kg.nodes.values()) {
    if (node.type === "factual" || node.type === "procedural") {
      const nodeWords = node.content.toLowerCase().split(/\s+/);
      const overlap = keywords.filter(k => nodeWords.some(nw => nw.includes(k) || k.includes(nw)));
      if (overlap.length >= 2) {
        knowledge.push(node.id);
      }
    }
  }
  
  return knowledge.slice(0, 10);
}

function estimateLearningTimeFromDifficulty(difficulty: number): number {
  // Base: 30 min para dificuldade 0.1, escala exponencial
  return Math.round(30 * 60 * 1000 * Math.exp(difficulty * 3));
}

function estimateLearningTime(profile: DomainProfile): number {
  const gapCount = profile.knowledgeGaps.length;
  const avgDiff = profile.avgDifficulty;
  return Math.round(gapCount * 45 * 60 * 1000 * (1 + avgDiff));
}

function updateKnowledgeGaps(profile: DomainProfile, kg: KnowledgeGraph, task: string, difficulty: number): void {
  const required = extractRequiredKnowledge(task, kg);
  for (const k of required) {
    const node = kg.getNode(k);
    if (node && node.confidence < 0.7 && !profile.knowledgeGaps.includes(k)) {
      profile.knowledgeGaps.push(k);
    }
  }
  
  // Mantém apenas gaps mais recentes/relevantes
  if (profile.knowledgeGaps.length > 20) {
    profile.knowledgeGaps = profile.knowledgeGaps.slice(-20);
  }
}