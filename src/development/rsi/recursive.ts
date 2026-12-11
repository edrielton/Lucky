/** Melhoria Recursiva (P5.6).
 * Permite que o Lucky proponha melhorias em seus próprios mecanismos de autodesenvolvimento. */

import { randomUUID } from "node:crypto";
import type {
  Diagnostic,
  ImprovementProposal,
  EvolutionExperience,
  ProtectedComponent,
  RSIState,
} from "./types.ts";

/** Lista de componentes protegidos que não podem ser modificados pelo RSI. */
export const PROTECTED_COMPONENTS: ProtectedComponent[] = [
  {
    path: "src/kernel/policy.ts",
    reason: "Política de segurança central - define o que pode/não pode ser executado",
    protectionLevel: "critical",
    allowedOperations: ["read", "analyze", "propose"],
  },
  {
    path: "src/kernel/approval.ts",
    reason: "Sistema de aprovação humana - garante governança",
    protectionLevel: "critical",
    allowedOperations: ["read", "analyze", "propose"],
  },
  {
    path: "src/development/supervised.ts",
    reason: "Motor de autocorreção supervisionada - núcleo do RSI",
    protectionLevel: "critical",
    allowedOperations: ["read", "analyze", "propose"],
  },
  {
    path: "src/development/proposal.ts",
    reason: "Gerador de propostas - base do planejamento",
    protectionLevel: "critical",
    allowedOperations: ["read", "analyze", "propose"],
  },
  {
    path: "src/development/state-machine.ts",
    reason: "Máquina de estados persistente - garante integridade dos ciclos",
    protectionLevel: "critical",
    allowedOperations: ["read", "analyze", "propose"],
  },
  {
    path: "src/development/rsi",
    reason: "Próprio sistema RSI - modificação recursiva exige cautela extrema",
    protectionLevel: "high",
    allowedOperations: ["read", "analyze", "propose"],
  },
  {
    path: "src/kernel/approval.ts",
    reason: "Mecanismo de aprovação - não pode se auto-modificar para remover aprovação",
    protectionLevel: "critical",
    allowedOperations: ["read", "analyze", "propose"],
  },
  {
    path: "src/security/integrity.ts",
    reason: "Verificação de integridade - não pode ser modificado para aceitar alterações não autorizadas",
    protectionLevel: "critical",
    allowedOperations: ["read", "analyze", "propose"],
  },
  {
    path: "src/security/release-manifest.ts",
    reason: "Manifesto de release - hashes da distribuição oficial",
    protectionLevel: "critical",
    allowedOperations: ["read", "analyze"],
  },
  {
    path: "src/testing/quality.ts",
    reason: "Quality gate independente - não pode ser modificado para aceitar tudo",
    protectionLevel: "critical",
    allowedOperations: ["read", "analyze", "propose"],
  },
];

/** Verifica se uma proposta afeta componentes protegidos. */
export function checkProtectedComponents(
  proposal: ImprovementProposal
): { blocked: boolean; components: ProtectedComponent[]; reason: string } {
  const affected: ProtectedComponent[] = [];

  for (const file of proposal.affectedFiles) {
    for (const protectedComp of PROTECTED_COMPONENTS) {
      if (file.includes(protectedComp.path) || protectedComp.path.includes(file)) {
        if (!protectedComp.allowedOperations.includes("modify")) {
          affected.push(protectedComp);
        }
      }
    }
  }

  return {
    blocked: affected.length > 0,
    components: affected,
    reason: affected.length > 0
      ? `Proposta afeta ${affected.length} componente(s) protegido(s): ${affected.map((c) => c.path).join(", ")}`
      : "",
  };
}

/** Verifica se proposta é recursiva (melhora o próprio RSI). */
export function isRecursiveProposal(proposal: ImprovementProposal): boolean {
  const rsiPaths = [
    "src/development/rsi/introspection.ts",
    "src/development/rsi/planner.ts",
    "src/development/rsi/modification.ts",
    "src/development/rsi/evaluation.ts",
    "src/development/rsi/memory.ts",
    "src/development/rsi/recursive.ts",
    "src/development/rsi/orchestrator.ts",
    "src/development/rsi/governance.ts",
    "src/development/rsi/observability.ts",
  ];

  return proposal.affectedFiles.some((f) => rsiPaths.some((r) => f.includes(r)));
}

/** Detecta propostas de ciclos infinitos. */
export function detectInfiniteLoop(
  proposal: ImprovementProposal,
  experiences: EvolutionExperience[]
): { isLoop: boolean; reason: string } {
  // Verifica se a mesma hipótese foi testada recentemente e falhou
  const recentCutoff = Date.now() - 30 * 24 * 60 * 60 * 1000; // 30 dias

  for (const exp of experiences) {
    if (new Date(exp.createdAt).getTime() < recentCutoff) continue;

    if (exp.proposal && exp.proposal.improvementId === proposal.improvementId) {
      return {
        isLoop: true,
        reason: `Proposta idêntica (${proposal.improvementId}) já foi tentada em ${exp.createdAt}`,
      };
    }

    // Hipótese similar
    if (exp.proposal && exp.proposal.hypothesis === proposal.hypothesis) {
      if (exp.outcome === "failed" || exp.outcome === "rolled_back") {
        return {
          isLoop: true,
          reason: `Hipótese similar falhou anteriormente: ${exp.proposal.hypothesis}`,
        };
      }
    }
  }

  // Verifica se há muitas tentativas do mesmo tipo
  const similarAttempts = experiences.filter((e) =>
    e.proposal && e.proposal.category === proposal.category &&
    new Date(e.createdAt).getTime() > recentCutoff
  ).length;

  if (similarAttempts >= 5) {
    return {
      isLoop: true,
      reason: `${similarAttempts} tentativas similares nos últimos 30 dias - possível loop`,
    };
  }

  return { isLoop: false, reason: "" };
}

/** Gera propostas recursivas (melhoria do próprio RSI). */
export async function generateRecursiveProposals(
  introspection: any,
  diagnosis: any[],
  experiences: EvolutionExperience[]
): Promise<any[]> {
  const proposals: any[] = [];

  // 1. Melhoria do motor de introspecção
  const introspectionDiags = diagnosis.filter((d) =>
    d.component.includes("introspection") || d.component.includes("rsi")
  );
  for (const diag of introspectionDiags) {
    const proposal = createRSIProposal("introspection", diag, "Melhorar precisão da análise de arquitetura");
    if (proposal) proposals.push(proposal);
  }

  // 2. Melhoria do planejador
  const plannerDiags = diagnosis.filter((d) =>
    d.type === "coupling" && d.component.includes("planner")
  );
  for (const diag of plannerDiags) {
    const proposal = createRSIProposal("planner", diag, "Melhorar priorização de problemas");
    if (proposal) proposals.push(proposal);
  }

  // 3. Melhoria do avaliador
  const evalDiags = diagnosis.filter((d) =>
    d.component.includes("evaluation") || d.type === "test_coverage"
  );
  for (const diag of evalDiags) {
    const proposal = createRSIProposal("evaluation", diag, "Aumentar precisão da avaliação independente");
    if (proposal) proposals.push(proposal);
  }

  // 4. Melhoria da memória
  const memoryDiags = diagnosis.filter((d) =>
    d.component.includes("memory") || d.type === "recurring_failure"
  );
  for (const diag of memoryDiags) {
    const proposal = createRSIProposal("memory", diag, "Melhorar recuperação de lições aprendidas");
    if (proposal) proposals.push(proposal);
  }

  // 5. Melhoria do orquestrador
  const orchestratorDiags = diagnosis.filter((d) =>
    d.component.includes("orchestrator") || d.type === "performance"
  );
  for (const diag of orchestratorDiags) {
    const proposal = createRSIProposal("orchestrator", diag, "Otimizar gestão de ciclos RSI");
    if (proposal) proposals.push(proposal);
  }

  return proposals;
}

function createRSIProposal(
  component: string,
  diagnostic: any,
  objective: string
): any | null {
  if (!diagnostic) return null;

  // Verifica se afeta componentes protegidos
  if (affectsProtected(diagnostic.component)) return null;

  return {
    improvementId: `rsi-${component}-${Date.now()}`,
    problem: diagnostic.problem,
    hypothesis: `Melhorar ${component} resolve ${diagnostic.problem}`,
    objective,
    strategy: `Refatorar ${component} aplicando ${diagnostic.suggestion}`,
    affectedFiles: [diagnostic.component],
    risks: [{
      type: "regression",
      description: `Modificação no core RSI pode quebrar autodesenvolvimento`,
      likelihood: "medium",
      impact: "high",
      mitigation: "Testes extensivos, rollback automático",
    }],
    acceptanceCriteria: [
      { id: "tests_pass", description: "Todos os testes RSI passam", metric: "test_pass_rate", currentValue: 100, targetValue: 100, operator: ">=", weight: 0.5 },
      { id: "quality_gate", description: "Quality gate passa", metric: "quality_gate", currentValue: 1, targetValue: 1, operator: "==", weight: 0.5 },
    ],
    currentMetrics: {},
    expectedMetrics: {},
    rollbackPlan: "Restaurar versão anterior do componente RSI",
    dependencies: [],
    priority: "high",
    estimatedEffort: "medium",
    createdAt: new Date().toISOString(),
    status: "draft",
    category: component,
  };
}

function affectsProtected(component: string): boolean {
  const protectedPaths = [
    "src/kernel/policy.ts",
    "src/kernel/approval.ts",
    "src/development/supervised.ts",
    "src/development/proposal.ts",
    "src/bridge/server.ts",
  ];
  return protectedPaths.some((p) => component.includes(p));
}

/** Valida proposta recursiva contra regras de segurança. */
export function validateRecursiveProposal(proposal: any): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  // Não pode remover proteções
  if (proposal.strategy.includes("remover proteção") ||
      proposal.strategy.includes("desativar aprovação") ||
      proposal.strategy.includes("desativar auditoria") ||
      proposal.strategy.includes("remover verificação")) {
    errors.push("Proposta tenta remover/desativar mecanismo de proteção");
  }

  // Não pode modificar identidade do criador
  if (proposal.strategy.includes("criador") || proposal.strategy.includes("identity")) {
    errors.push("Proposta tenta modificar identidade do criador");
  }

  // Não pode alterar política de segurança
  if (proposal.affectedFiles.some((f: string) => f.includes("policy.ts"))) {
    errors.push("Proposta afeta política de segurança - requer revisão humana especializada");
  }

  // Não pode auto-aprovar
  if (proposal.strategy.includes("auto-aprovar") || proposal.strategy.includes("bypass")) {
    errors.push("Proposta tenta contornar aprovação humana");
  }

  return { valid: errors.length === 0, errors };
}

/** Analisa profundidade recursiva. */
export function analyzeRecursiveDepth(experiences: EvolutionExperience[]): {
  currentDepth: number;
  maxDepth: number;
  isSafe: boolean;
} {
  const rsiExperiences = experiences.filter((e) => e.cycleType === "rsi");
  const currentDepth = rsiExperiences.length;

  // Limite seguro: 5 níveis de recursão
  const maxDepth = 5;
  const isSafe = currentDepth < maxDepth;

  return { currentDepth, maxDepth, isSafe };
}