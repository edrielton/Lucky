/** Planejador de Autodesenvolvimento (P5.2).
 * Prioriza problemas, formula hipóteses, cria propostas técnicas. */

import { randomUUID } from "node:crypto";
import type {
  Diagnostic,
  DiagnosticSeverity,
  ImprovementProposal,
  RiskAssessment,
  AcceptanceCriterion,
  EvolutionExperience,
  ProposeContext,
  ProtectedComponent,
} from "./types.ts";

/** Gera propostas de melhoria baseadas em diagnósticos. */
export async function generateImprovementProposals(
  context: ProposeContext
): Promise<ImprovementProposal[]> {
  const { introspection, diagnosis, previousExperiences, attempt, sandboxPath } = context;

  // Filtra diagnósticos por prioridade
  const prioritized = prioritizeDiagnostics(diagnosis, previousExperiences);

  const proposals: ImprovementProposal[] = [];

  for (const diag of prioritized) {
    // Verifica se já existem propostas similares recentes
    if (await isRedundantProposal(diag, previousExperiences)) {
      continue;
    }

    // Verifica se afeta componentes protegidos
    if (affectsProtectedComponents(diag)) {
      continue; // Bloqueia propostas que afetam componentes protegidos
    }

    const proposal = await createProposal(diag, context);
    if (proposal) {
      proposals.push(proposal);
    }
  }

  // Limita número de propostas por ciclo
  return proposals.slice(0, 3);
}

/** Prioriza diagnósticos por gravidade, impacto e confiança. */
function prioritizeDiagnostics(
  diagnostics: Diagnostic[],
  experiences: EvolutionExperience[]
): Diagnostic[] {
  const scored = diagnostics.map((d) => {
    let score = 0;

    // Gravidade
    const severityWeight: Record<DiagnosticSeverity, number> = { critical: 100, high: 70, medium: 40, low: 20, info: 5 };
    score += severityWeight[d.severity];

    // Confiança
    score += d.confidence * 30;

    // Impacto estimado
    const impactWeight: Record<DiagnosticSeverity, number> = { critical: 30, high: 20, medium: 10, low: 5, info: 3 };
    score += impactWeight[d.severity];

    // Histórico: se já falhou antes, reduz prioridade
    const similarFailures = experiences.filter((e) =>
      e.diagnosis.some((ed) => ed.component === d.component && ed.type === d.type)
    ).length;
    if (similarFailures > 0) {
      score -= similarFailures * 15;
    }

    // Se já teve sucesso, aumenta prioridade
    const similarSuccesses = experiences.filter((e) =>
      e.outcome === "success" && e.diagnosis.some((ed) => ed.component === d.component && ed.type === d.type)
    ).length;
    if (similarSuccesses > 0) {
      score += similarSuccesses * 10;
    }

    return { diagnostic: d, score };
  });

  return scored
    .sort((a, b) => b.score - a.score)
    .map((s) => s.diagnostic);
}

/** Verifica se proposta é redundante. */
async function isRedundantProposal(diagnostic: Diagnostic, experiences: EvolutionExperience[]): Promise<boolean> {
  const recentCutoff = Date.now() - 7 * 24 * 60 * 60 * 1000; // 7 dias

  for (const exp of experiences) {
    if (new Date(exp.createdAt).getTime() < recentCutoff) continue;

    for (const expDiag of exp.diagnosis) {
      if (expDiag.component === diagnostic.component &&
          expDiag.type === diagnostic.type &&
          exp.outcome !== "failed") {
        return true; // Já existe proposta similar recente que não falhou
      }
    }
  }

  return false;
}

/** Verifica se diagnóstico afeta componentes protegidos. */
function affectsProtectedComponents(diagnostic: Diagnostic): boolean {
  const protectedPaths = [
    "src/kernel/policy.ts",
    "src/kernel/approval.ts",
    "src/development/supervised.ts",
    "src/development/proposal.ts",
    "src/bridge/server.ts",
    "pc-extension/manifest.json",
  ];

  return protectedPaths.some((p) => diagnostic.component.includes(p));
}

/** Cria proposta de melhoria a partir de diagnóstico. */
async function createProposal(
  diagnostic: Diagnostic,
  context: ProposeContext
): Promise<ImprovementProposal | null> {
  const { introspection, attempt, sandboxPath } = context;

  // Estratégia baseada no tipo de diagnóstico
  const strategy = selectStrategy(diagnostic);
  if (!strategy) return null;

  const affectedFiles = identifyAffectedFiles(diagnostic, introspection);
  if (affectedFiles.length === 0) return null;

  const risks = assessRisks(diagnostic, affectedFiles);
  const criteria = defineAcceptanceCriteria(diagnostic);
  const currentMetrics = collectCurrentMetrics(diagnostic, introspection);
  const expectedMetrics = projectExpectedMetrics(diagnostic, currentMetrics);

  return {
    improvementId: `imp-${Date.now()}-${randomUUID().slice(0, 8)}`,
    problem: diagnostic.problem,
    hypothesis: generateHypothesis(diagnostic, strategy),
    objective: `Resolver: ${diagnostic.problem}`,
    strategy,
    affectedFiles,
    risks,
    acceptanceCriteria: criteria,
    currentMetrics,
    expectedMetrics,
    rollbackPlan: `Restaurar arquivos originais do baseline. Executar testes de regressão completos.`,
    dependencies: identifyDependencies(diagnostic, introspection),
    priority: mapSeverityToPriority(diagnostic.severity),
    estimatedEffort: estimateEffort(affectedFiles.length, diagnostic),
    createdAt: new Date().toISOString(),
    status: "draft",
  };
}

/** Seleciona estratégia baseada no tipo de diagnóstico. */
function selectStrategy(diagnostic: Diagnostic): string | null {
  const strategies: Record<string, string[]> = {
    coupling: [
      "Introduzir interfaces e injeção de dependência",
      "Extrair módulo compartilhado",
      "Aplicar princípio de inversão de dependência",
    ],
    duplication: [
      "Extrair função/utilitário comum",
      "Criar módulo compartilhado",
      "Usar composição em vez de herança",
    ],
    complexity: [
      "Dividir função em menores (Single Responsibility)",
      "Extrair classe/service dedicado",
      "Simplificar lógica condicional",
    ],
    test_coverage: [
      "Adicionar testes unitários para módulos críticos",
      "Implementar testes de integração",
      "Configurar coverage threshold no CI",
    ],
    missing_tests: [
      "Criar testes unitários para módulo",
      "Adicionar testes de integração",
      "Testar edge cases e error paths",
    ],
    performance: [
      "Otimizar algoritmo/complexidade",
      "Introduzir cache/memoização",
      "Lazy loading de módulos pesados",
    ],
    architecture: [
      "Separar responsabilidades em módulos",
      "Definir interfaces claras entre camadas",
      "Remover dependências circulares",
    ],
    security: [
      "Remover segredos do código",
      "Validar entradas/sanitizar saídas",
      "Atualizar dependências vulneráveis",
    ],
    recurring_failure: [
      "Adicionar retry com backoff",
      "Implementar circuit breaker",
      "Melhorar tratamento de erros",
    ],
  };

  const options = strategies[diagnostic.type];
  if (!options || options.length === 0) return null;

  // Seleciona a primeira estratégia aplicável
  return options[0];
}

/** Identifica arquivos afetados. */
function identifyAffectedFiles(diagnostic: Diagnostic, introspection: any): string[] {
  const files: string[] = [];

  // Arquivo principal do diagnóstico
  if (diagnostic.component && !diagnostic.component.startsWith("architecture")) {
    files.push(diagnostic.component);
  }

  // Busca módulos relacionados
  for (const module of introspection.modules) {
    if (module.path === diagnostic.component) {
      // Adiciona dependentes
      for (const dep of module.dependents) {
        files.push(dep);
      }
      break;
    }
  }

  // Remove duplicatas
  return [...new Set(files)];
}

/** Avalia riscos da proposta. */
function assessRisks(diagnostic: Diagnostic, affectedFiles: string[]): RiskAssessment[] {
  const risks: RiskAssessment[] = [];

  // Risco de regressão
  risks.push({
    type: "regression",
    description: `Modificação em ${affectedFiles.length} arquivo(s) pode introduzir bugs`,
    likelihood: affectedFiles.length > 3 ? "high" : "medium",
    impact: "high",
    mitigation: "Executar suite completa de testes + testes de regressão manuais",
  });

  // Risco de breaking change
  if (affectedFiles.some((f) => f.includes("public") || f.includes("export"))) {
    risks.push({
      type: "breaking_change",
      description: "Modificação em API pública pode quebrar consumidores",
      likelihood: "medium",
      impact: "critical",
      mitigation: "Manter compatibilidade, versionar API, testar consumidores",
    });
  }

  // Risco de segurança
  if (diagnostic.type === "security") {
    risks.push({
      type: "security",
      description: "Modificação em área sensível pode introduzir vulnerabilidades",
      likelihood: "medium",
      impact: "critical",
      mitigation: "Auditoria de segurança obrigatória, revisão por especialista",
    });
  }

  return risks;
}

/** Define critérios de aceitação. */
function defineAcceptanceCriteria(diagnostic: Diagnostic): any[] {
  const criteria: any[] = [];

  // Critério base: testes passam
  criteria.push({
    id: "tests_pass",
    description: "Todos os testes existentes devem passar",
    metric: "test_pass_rate",
    currentValue: 0,
    targetValue: 100,
    operator: ">=",
    weight: 0.4,
  });

  // Critério específico por tipo
  switch (diagnostic.type) {
    case "complexity":
      criteria.push({
        id: "complexity_reduced",
        description: "Complexidade ciclomática reduzida",
        metric: "avg_complexity",
        currentValue: 50,
        targetValue: 30,
        operator: "<=",
        weight: 0.3,
      });
      break;
    case "coupling":
      criteria.push({
        id: "coupling_reduced",
        description: "Acoplamento reduzido",
        metric: "avg_instability",
        currentValue: 0.8,
        targetValue: 0.5,
        operator: "<=",
        weight: 0.3,
      });
      break;
    case "test_coverage":
      criteria.push({
        id: "coverage_increased",
        description: "Cobertura de testes aumentada",
        metric: "test_coverage",
        currentValue: 60,
        targetValue: 80,
        operator: ">=",
        weight: 0.3,
      });
      break;
    case "performance":
      criteria.push({
        id: "performance_improved",
        description: "Tempo de execução reduzido",
        metric: "execution_time_ms",
        currentValue: 1000,
        targetValue: 500,
        operator: "<=",
        weight: 0.3,
      });
      break;
  }

  // Quality gate
  criteria.push({
    id: "quality_gate_pass",
    description: "Quality gate deve passar",
    metric: "quality_gate",
    currentValue: 0,
    targetValue: 1,
    operator: "==",
    weight: 0.3,
  });

  return criteria;
}

/** Coleta métricas atuais. */
function collectCurrentMetrics(diagnostic: Diagnostic, introspection: any): Record<string, number> {
  const metrics: Record<string, number> = {};

  if (diagnostic.type === "complexity") {
    const module = introspection.modules.find((m: any) => m.path === diagnostic.component);
    if (module) metrics.avg_complexity = module.complexityScore;
  }

  if (diagnostic.type === "coupling") {
    const module = introspection.modules.find((m: any) => m.path === diagnostic.component);
    if (module) metrics.avg_instability = module.couplingScore;
  }

  if (diagnostic.type === "test_coverage" || diagnostic.type === "missing_tests") {
    const covered = introspection.modules.filter((m: any) => m.hasTests).length;
    metrics.test_coverage = introspection.modules.length > 0
      ? Math.round((covered / introspection.modules.length) * 100)
      : 0;
  }

  metrics.test_pass_rate = 100; // Assumindo baseline passa

  return metrics;
}

/** Projeta métricas esperadas. */
function projectExpectedMetrics(diagnostic: Diagnostic, current: Record<string, number>): Record<string, number> {
  const expected = { ...current };

  if (diagnostic.type === "complexity" && current.avg_complexity) {
    expected.avg_complexity = Math.max(20, current.avg_complexity * 0.6);
  }
  if (diagnostic.type === "coupling" && current.avg_instability) {
    expected.avg_instability = Math.max(0.3, current.avg_instability * 0.6);
  }
  if (diagnostic.type === "test_coverage" && current.test_coverage) {
    expected.test_coverage = Math.min(90, current.test_coverage + 20);
  }

  expected.test_pass_rate = 100;
  expected.quality_gate = 1;

  return expected;
}

/** Identifica dependências. */
function identifyDependencies(diagnostic: Diagnostic, introspection: any): string[] {
  const deps: string[] = [];
  const module = introspection.modules.find((m: any) => m.path === diagnostic.component);
  if (module) {
    deps.push(...module.dependencies);
  }
  return deps;
}

/** Gera hipótese. */
function generateHypothesis(diagnostic: Diagnostic, strategy: string): string {
  return `Aplicando "${strategy}" ao componente ${diagnostic.component}, esperamos resolver "${diagnostic.problem}" reduzindo ${diagnostic.type} e melhorando a manutenibilidade.`;
}

/** Mapeia severidade para prioridade. */
function mapSeverityToPriority(severity: string): "critical" | "high" | "medium" | "low" {
  const map: Record<string, "critical" | "high" | "medium" | "low"> = {
    critical: "critical",
    high: "high",
    medium: "medium",
    low: "low",
    info: "low",
  };
  return map[severity] || "medium";
}

/** Estima esforço. */
function estimateEffort(fileCount: number, diagnostic: Diagnostic): "small" | "medium" | "large" {
  if (fileCount === 1 && diagnostic.type === "complexity") return "small";
  if (fileCount <= 2) return "small";
  if (fileCount <= 5) return "medium";
  return "large";
}