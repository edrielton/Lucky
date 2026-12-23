/**
 * Competence Module — Domínio e progressão de habilidades
 * 
 * "Competência não é saber tudo. É saber o que você domina,
 * o que está aprendendo, e exatamente onde travar."
 */

export type { CompetenceModule, SkillNode, StateContext } from "./types.ts";
import type {
  CompetenceModule,
  SkillNode,
  StateContext,
} from "./types.ts";
import type { KnowledgeGraph } from "./knowledge-graph.ts";
import { createCapabilityBoundary, CapabilityBoundary } from "./capability-boundary.ts";

interface CompetenceState {
  skillTree: Map<string, SkillNode>;
  practiceHistory: Array<{
    skill: string;
    timestamp: string;
    duration: number;
    quality: number;
    outcome: string;
    context: string;
  }>;
  skillAssessments: Map<string, {
    level: number;
    lastAssessed: string;
    evidence: string[];
    trajectory: "improving" | "stable" | "declining";
  }>;
  
  // Parâmetros de aprendizado
  learningRate: number;
  forgettingRate: number;
  masteryThreshold: number;      // Level para considerar "mastered"
  practiceQualityWeight: number;
}

/**
 * Cria módulo de competência.
 */
export function createCompetenceModule(
  knowledgeGraph: KnowledgeGraph,
  capabilityBoundary: CapabilityBoundary
): CompetenceModule {
  const state: CompetenceState = {
    skillTree: new Map(),
    practiceHistory: [],
    skillAssessments: new Map(),
    learningRate: 0.1,
    forgettingRate: 0.001, // por dia
    masteryThreshold: 0.85,
    practiceQualityWeight: 0.7,
  };

  // Inicializa skill tree base
  initializeSkillTree(state);

  return {
    async assessSkill(skill: string, context: StateContext): Promise<{
      level: number;
      trajectory: "improving" | "stable" | "declining";
      bottleneck: string | null;
      nextMilestone: string | null;
    }> {
      return assessSkillInternal(skill, context);
    },

    async suggestNextSkill(context: StateContext): Promise<{
      skill: string;
      reason: string;
      estimatedEffort: number;
      prerequisites: string[];
    }> {
      return suggestNextSkillInternal(context);
    },

    async recordPractice(
      skill: string, 
      duration: number, 
      quality: number, 
      outcome: unknown
    ): Promise<void> {
      recordPracticeInternal(skill, duration, quality, outcome);
    },

    getSkillTree(): SkillNode[] {
      return [...state.skillTree.values()];
    },

    // Métodos auxiliares expostos
    getState() {
      return {
        skillTree: new Map(state.skillTree),
        practiceHistory: [...state.practiceHistory],
        skillAssessments: new Map(state.skillAssessments),
      };
    },

    getSkillAssessment(skill: string) {
      return state.skillAssessments.get(skill);
    },
  };

  function initializeSkillTree(state: CompetenceState): void {
    // Árvore base de skills para desenvolvimento de software
    const baseSkills: SkillNode[] = [
      // Fundamentos
      {
        id: "typescript",
        name: "TypeScript",
        description: "Sistema de tipos, generics, utility types, configuração avançada",
        level: 0,
        dependencies: [],
        subskills: ["types", "generics", "inference", "config"],
        practiceHistory: [],
      },
      {
        id: "javascript",
        name: "JavaScript/ES2024",
        description: "Runtime, event loop, modules, async patterns",
        level: 0,
        dependencies: [],
        subskills: ["async", "modules", "event-loop", "stdlib"],
        practiceHistory: [],
      },
      {
        id: "testing",
        name: "Testing",
        description: "Unit, integration, property-based, mutation testing",
        level: 0,
        dependencies: ["typescript"],
        subskills: ["unit", "integration", "property-based", "mutation", "fixtures"],
        practiceHistory: [],
      },

      // Arquitetura & Design
      {
        id: "architecture",
        name: "Software Architecture",
        description: "Patterns, coupling, cohesion, boundaries, evolution",
        level: 0,
        dependencies: ["typescript"],
        subskills: ["patterns", "coupling", "boundaries", "evolution", "tradeoffs"],
        practiceHistory: [],
      },
      {
        id: "refactoring",
        name: "Refactoring",
        description: "Transformações seguras, preservação de comportamento",
        level: 0,
        dependencies: ["testing", "typescript"],
        subskills: ["extract", "inline", "move", "rename", "encapsulate", "safe-steps"],
        practiceHistory: [],
      },
      {
        id: "api-design",
        name: "API Design",
        description: "REST, GraphQL, gRPC, versioning, contracts",
        level: 0,
        dependencies: ["architecture"],
        subskills: ["rest", "graphql", "grpc", "versioning", "contracts"],
        practiceHistory: [],
      },

      // Qualidade & Segurança
      {
        id: "security",
        name: "Security",
        description: "Threat modeling, secure coding, vulnerabilities, compliance",
        level: 0,
        dependencies: ["architecture"],
        subskills: ["threat-modeling", "owasp", "crypto", "auth", "audit"],
        practiceHistory: [],
      },
      {
        id: "performance",
        name: "Performance Engineering",
        description: "Profiling, optimization, caching, concurrency",
        level: 0,
        dependencies: ["architecture"],
        subskills: ["profiling", "optimization", "caching", "concurrency", "memory"],
        practiceHistory: [],
      },

      // Operação & Entrega
      {
        id: "deployment",
        name: "Deployment & Operations",
        description: "CI/CD, containers, observability, reliability",
        level: 0,
        dependencies: ["architecture"],
        subskills: ["ci-cd", "containers", "observability", "reliability", "rollback"],
        practiceHistory: [],
      },
      {
        id: "debugging",
        name: "Debugging",
        description: "Root cause analysis, tooling, hypotheses",
        level: 0,
        dependencies: ["testing"],
        subskills: ["root-cause", "tooling", "hypothesis", "reproduction", "bisect"],
        practiceHistory: [],
      },

      // Meta-skills
      {
        id: "code-review",
        name: "Code Review",
        description: "Review eficaz, feedback construtivo, padrões",
        level: 0,
        dependencies: ["typescript", "testing"],
        subskills: ["feedback", "patterns", "standards", "mentoring"],
        practiceHistory: [],
      },
      {
        id: "documentation",
        name: "Technical Documentation",
        description: "API docs, architecture decisions, runbooks",
        level: 0,
        dependencies: ["architecture"],
        subskills: ["api-docs", "adr", "runbooks", "diagrams"],
        practiceHistory: [],
      },
      {
        id: "mentoring",
        name: "Mentoring & Knowledge Sharing",
        description: "Ensino, pair programming, onboarding",
        level: 0,
        dependencies: ["code-review"],
        subskills: ["pairing", "teaching", "onboarding", "feedback"],
        practiceHistory: [],
      },
    ];

    for (const skill of baseSkills) {
      state.skillTree.set(skill.id, { ...skill });
      state.skillAssessments.set(skill.id, {
        level: 0,
        lastAssessed: new Date().toISOString(),
        evidence: [],
        trajectory: "stable",
      });
    }
  }

  function assessSkillInternal(
    skill: string, 
    context: StateContext
  ): {
    level: number;
    trajectory: "improving" | "stable" | "declining";
    bottleneck: string | null;
    nextMilestone: string | null;
  } {
    const skillNode = state.skillTree.get(skill);
    const assessment = state.skillAssessments.get(skill);

    if (!skillNode || !assessment) {
      return {
        level: 0,
        trajectory: "stable",
        bottleneck: "Skill não encontrada",
        nextMilestone: "Iniciar aprendizado básico",
      };
    }

    // Aplica forgetting baseado em tempo
    const daysSinceAssessment = (Date.now() - new Date(assessment.lastAssessed).getTime()) / (1000 * 60 * 60 * 24);
    const forgetting = Math.min(0.3, daysSinceAssessment * state.forgettingRate);
    const currentLevel = Math.max(0, assessment.level - forgetting);

    // Determina trajetória baseada em prática recente
    const recentPractice = state.practiceHistory
      .filter(p => p.skill === skill && (Date.now() - new Date(p.timestamp).getTime()) < 30 * 24 * 60 * 60 * 1000)
      .slice(-10);

    let trajectory: "improving" | "stable" | "declining" = "stable";
    if (recentPractice.length >= 3) {
      const avgQuality = recentPractice.reduce((s, p) => s + p.quality, 0) / recentPractice.length;
      const trend = recentPractice.slice(-3).reduce((s, p, i, arr) => 
        s + (i > 0 ? (p.quality - arr[i-1].quality) : 0), 0);
      
      if (avgQuality > 0.7 && trend > 0) trajectory = "improving";
      else if (avgQuality < 0.4 || trend < -0.1) trajectory = "declining";
    } else if (daysSinceAssessment > 14) {
      trajectory = "declining";
    }

    // Identifica bottleneck
    const bottleneck = identifyBottleneck(skill, context);
    
    // Próximo milestone
    const nextMilestone = getNextMilestone(skill, currentLevel);

    return {
      level: currentLevel,
      trajectory,
      bottleneck,
      nextMilestone,
    };
  }

  function identifyBottleneck(skill: string, context: StateContext): string | null {
    const skillNode = state.skillTree.get(skill);
    if (!skillNode) return null;

    // Verifica dependências não atendidas
    for (const dep of skillNode.dependencies) {
      const depAssessment = state.skillAssessments.get(dep);
      if (!depAssessment || depAssessment.level < 0.5) {
        return `Dependência fraca: ${dep} (nível: ${depAssessment?.level ?? 0})`;
      }
    }

    // Verifica subskills não praticadas
    const unpracticed = skillNode.subskills.filter(sub => {
      const subAssessment = state.skillAssessments.get(`${skill}.${sub}`);
      return !subAssessment || subAssessment.level < 0.4;
    });

    if (unpracticed.length > 0) {
      return `Subskills negligenciadas: ${unpracticed.slice(0, 3).join(", ")}`;
    }

    // Verifica qualidade de prática recente
    const recent = state.practiceHistory
      .filter(p => p.skill === skill)
      .slice(-5);
    
    if (recent.length > 0) {
      const avgQuality = recent.reduce((s, p) => s + p.quality, 0) / recent.length;
      if (avgQuality < 0.5) {
        return "Qualidade de prática baixa (foque em deliberate practice)";
      }
    }

    return null;
  }

  function getNextMilestone(skill: string, level: number): string | null {
    const milestones = [
      { threshold: 0.2, name: "Básico: Entende conceitos e consegue aplicar com supervisão" },
      { threshold: 0.4, name: "Intermediário: Aplica independentemente em casos comuns" },
      { threshold: 0.6, name: "Avançado: Lida com edge cases e otimiza" },
      { threshold: 0.8, name: "Especialista: Ensina, define padrões, inova" },
      { threshold: 0.95, name: "Mestre: Define direção técnica, resolve problemas novos" },
    ];

    for (const m of milestones) {
      if (level < m.threshold) return m.name;
    }
    return null;
  }

  function suggestNextSkillInternal(context: StateContext): {
    skill: string;
    reason: string;
    estimatedEffort: number;
    prerequisites: string[];
  } {
    // Candidatos: skills não mastered com dependências atendidas
    const candidates = [...state.skillTree.entries()]
      .filter(([id, skill]) => {
        const assessment = state.skillAssessments.get(id);
        if (!assessment || assessment.level >= state.masteryThreshold) return false;
        
        // Verifica dependências
        return skill.dependencies.every(dep => {
          const depAssessment = state.skillAssessments.get(dep);
          return depAssessment && depAssessment.level >= 0.5;
        });
      })
      .map(([id, skill]) => {
        const assessment = state.skillAssessments.get(id);
        const level = assessment?.level ?? 0;
        
        // Score baseado em: gap até mastery, dependências prontas, alinhamento com goals
        const gapScore = state.masteryThreshold - level;
        const readinessScore = skill.dependencies.filter(dep => 
          (state.skillAssessments.get(dep)?.level ?? 0) >= 0.5
        ).length / Math.max(1, skill.dependencies.length);
        
        const goalAlignment = calculateGoalAlignment(skill.id, context.goals);
        
        const score = gapScore * 0.4 + readinessScore * 0.3 + goalAlignment * 0.3;
        
        return { id, skill, score, level };
      })
      .sort((a, b) => b.score - a.score);

    if (candidates.length === 0) {
      return {
        skill: "typescript",
        reason: "Nenhuma skill candidata — reforçando fundamentos",
        estimatedEffort: 30 * 60 * 1000,
        prerequisites: [],
      };
    }

    const best = candidates[0];
    const skillNode = state.skillTree.get(best.id);
    const assessment = state.skillAssessments.get(best.id);
    const level = assessment?.level ?? 0;

    // Calculate readinessScore for the best candidate
    const bestSkillNode = state.skillTree.get(best.id);
    const bestReadinessScore = bestSkillNode 
      ? bestSkillNode.dependencies.filter(dep => 
          (state.skillAssessments.get(dep)?.level ?? 0) >= 0.5
        ).length / Math.max(1, bestSkillNode.dependencies.length)
      : 0;

    return {
      skill: best.id,
      reason: `Maior gap até mastery (${(state.masteryThreshold - level).toFixed(0)}%) com dependências prontas (${(bestReadinessScore * 100).toFixed(0)}%)`,
      estimatedEffort: estimateEffortToNextLevel(best.id, level),
      prerequisites: skillNode?.dependencies.filter(d => 
        (state.skillAssessments.get(d)?.level ?? 0) < 0.5
      ) ?? [],
    };
  }

  function calculateGoalAlignment(skillId: string, goals: string[]): number {
    if (goals.length === 0) return 0.5;
    
    const skillNode = state.skillTree.get(skillId);
    if (!skillNode) return 0;
    
    const skillWords = new Set([skillNode.id, ...skillNode.subskills].join(" ").toLowerCase().split(/\W+/));
    
    let maxAlign = 0;
    for (const goal of goals) {
      const goalWords = new Set(goal.toLowerCase().split(/\W+/).filter(w => w.length > 3));
      const intersection = [...skillWords].filter(w => goalWords.has(w)).length;
      const union = skillWords.size + goalWords.size - intersection;
      maxAlign = Math.max(maxAlign, union > 0 ? intersection / union : 0);
    }
    
    return maxAlign;
  }

  function estimateEffortToNextLevel(skillId: string, currentLevel: number): number {
    // Estimativa baseada em curva de aprendizado logarítmica
    const gaps = [0.2, 0.4, 0.6, 0.8].filter(t => currentLevel < t).length;
    const baseHours = 20; // horas base por threshold
    return Math.round(gaps * baseHours * 60 * 60 * 1000 * (1 + currentLevel)); // ms
  }

  function recordPracticeInternal(
    skill: string, 
    duration: number, 
    quality: number, 
    outcome: unknown
  ): void {
    const skillNode = state.skillTree.get(skill);
    if (!skillNode) return;

    // Registra no histórico
    state.practiceHistory.push({
      skill,
      timestamp: new Date().toISOString(),
      duration,
      quality: Math.max(0, Math.min(1, quality)),
      outcome: String(outcome).slice(0, 500),
      context: "",
    });

    // Mantém histórico limitado
    if (state.practiceHistory.length > 5000) {
      state.practiceHistory = state.practiceHistory.slice(-5000);
    }

    // Atualiza assessment
    const assessment = state.skillAssessments.get(skill) || {
      level: 0,
      lastAssessed: new Date().toISOString(),
      evidence: [],
      trajectory: "stable",
    };

    // Calculo de ganho baseado em qualidade e duração
    const durationHours = duration / (1000 * 60 * 60);
    const effectivePractice = durationHours * quality * state.practiceQualityWeight;
    
    // Curva de aprendizado: diminishing returns
    const currentLevel = assessment.level;
    const learningPotential = 1 - currentLevel;
    const gain = effectivePractice * 0.02 * learningPotential; // 2% por hora de prática efetiva
    
    assessment.level = Math.min(state.masteryThreshold, currentLevel + gain);
    assessment.lastAssessed = new Date().toISOString();
    assessment.evidence.push(`Practice: ${durationHours.toFixed(1)}h @ quality ${quality.toFixed(2)}`);
    
    // Mantém evidence limitado
    if (assessment.evidence.length > 20) {
      assessment.evidence = assessment.evidence.slice(-20);
    }

    // Atualiza trajetória baseada em qualidade recente
    const recentQuality = state.practiceHistory
      .filter(p => p.skill === skill)
      .slice(-5)
      .reduce((s, p) => s + p.quality, 0) / Math.min(5, state.practiceHistory.filter(p => p.skill === skill).length);
    
    if (recentQuality > 0.7) assessment.trajectory = "improving";
    else if (recentQuality < 0.4) assessment.trajectory = "declining";
    else assessment.trajectory = "stable";

    state.skillAssessments.set(skill, assessment);
  }
}