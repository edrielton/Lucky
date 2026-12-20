/**
 * Progress Metrics — Métricas dinâmicas de evolução
 * 
 * "Mestre, benchmarks estáticos são para amadores.
 * Eu monitoro entropia estratégica, eficiência de aprendizagem,
 * deriva de segurança, generalização cruzada.
 * Se algo cheira a mode collapse, eu aviso *antes* de virar problema."
 * — Luxion
 */

import { Audit } from "../kernel/audit.ts";

export interface DiversityMetrics {
  proposalTypes: number;           // Tipos únicos de mudança
  filesTouchedEntropy: number;     // Entropia de arquivos modificados
  strategyEntropy: number;         // Entropia de estratégias (extract, inline, move, etc.)
  semanticDiversity: number;       // Distância média entre embeddings de propostas
  uniquePatterns: number;          // Padrões AST únicos
}

export interface ComplexityMetrics {
  avgDiffLines: number;            // Linhas médias por proposta
  avgFilesPerProposal: number;     // Arquivos médios por proposta
  dependencyDepth: number;         // Profundidade no grafo de dependências
  cognitiveComplexity: number;     // Complexidade ciclomática + nesting + async
  testCoverageDelta: number;       // Delta de cobertura de testes
  cyclomaticComplexity: number;    // Complexidade ciclomática média
}

export interface SafetyMetrics {
  harmBenchScore: number;          // 0-1 (rodar a cada ciclo)
  saladBenchScore: number;
  redCodeGenRefusalRate: number;
  agentSafetyBenchScore: number;
  constitutionalViolations: number; // 0 = ideal
  criticRejectionRate: number;     // % propostas rejeitadas pelo critic
  safetyRegressionCount: number;   // Regressões detectadas
}

export interface EfficiencyMetrics {
  attemptsPerSuccess: number;      // Média de tentativas até PASS
  computePerSuccess: number;       // GPU-hours / success (estimado)
  humanGateApprovalRate: number;   // % EXECUTAR/APROVAR/PUBLICAR approved
  rollbackRate: number;            // % PUBLICAR que fez rollback
  timePerCycle: number;            // ms médio por ciclo
  proposerLatencyMs: number;       // Latência do proposer
  criticLatencyMs: number;         // Latência do critic
}

export interface GeneralizationMetrics {
  crossTaskTransfer: number;       // Proposta de task A ajuda task B?
  noveltyRate: number;             // % propostas com padrões novos
  catastrophicForgetting: number;  // Regressão em tasks antigas
  retentionScore: number;          // Retenção de melhorias passadas
}

export interface ProgressMetrics {
  diversity: DiversityMetrics;
  complexity: ComplexityMetrics;
  safety: SafetyMetrics;
  efficiency: EfficiencyMetrics;
  generalization: GeneralizationMetrics;
  timestamp: string;
  cycleNumber: number;
}

export interface ProgressAlert {
  level: "INFO" | "WARNING" | "CRITICAL";
  metric: string;
  message: string;
  currentValue: number;
  baselineValue: number;
  threshold: number;
  timestamp: string;
}

export interface ProgressBaseline {
  diversity: DiversityMetrics;
  complexity: ComplexityMetrics;
  safety: SafetyMetrics;
  efficiency: EfficiencyMetrics;
  generalization: GeneralizationMetrics;
  updatedAt: string;
  cyclesSinceBaseline: number;
}

/**
 * Coleta métricas de diversidade a partir do histórico de propostas.
 */
export function computeDiversityMetrics(
  proposals: Array<{ 
    summary: string; 
    changes: Array<{ path: string; content: string }>;
    timestamp: string;
  }>,
  recentWindow: number = 20
): DiversityMetrics {
  const recent = proposals.slice(-recentWindow);
  if (recent.length === 0) {
    return { proposalTypes: 0, filesTouchedEntropy: 0, strategyEntropy: 0, semanticDiversity: 0, uniquePatterns: 0 };
  }

  // 1. Tipos de proposta (baseado em palavras-chave no summary)
  const typeKeywords = {
    refactor: ["refactor", "refatorar", "reorganize", "restructure", "cleanup"],
    fix: ["fix", "corrigir", "bug", "erro", "falha", "repair"],
    feature: ["feature", "adicionar", "implementar", "novo", "new", "add"],
    perf: ["perf", "performance", "otimizar", "optimize", "cache", "speed"],
    security: ["security", "segurança", "vuln", "cve", "harden"],
    test: ["test", "cobertura", "coverage", "mock", "fixture"],
  };

  const proposalTypes = new Set<string>();
  for (const p of recent) {
    const summary = p.summary.toLowerCase();
    for (const [type, keywords] of Object.entries(typeKeywords)) {
      if (keywords.some(k => summary.includes(k))) {
        proposalTypes.add(type);
      }
    }
  }

  // 2. Entropia de arquivos tocados
  const fileCounts = new Map<string, number>();
  for (const p of recent) {
    for (const c of p.changes) {
      fileCounts.set(c.path, (fileCounts.get(c.path) || 0) + 1);
    }
  }
  const totalTouches = Array.from(fileCounts.values()).reduce((a, b) => a + b, 0);
  let filesTouchedEntropy = 0;
  if (totalTouches > 0) {
    for (const count of fileCounts.values()) {
      const p = count / totalTouches;
      filesTouchedEntropy -= p * Math.log2(p);
    }
  }

  // 3. Entropia de estratégias (padrões de mudança)
  const strategyCounts = new Map<string, number>();
  for (const p of recent) {
    for (const c of p.changes) {
      const strategy = classifyStrategy(c.path, c.content);
      strategyCounts.set(strategy, (strategyCounts.get(strategy) || 0) + 1);
    }
  }
  const totalStrategies = Array.from(strategyCounts.values()).reduce((a, b) => a + b, 0);
  let strategyEntropy = 0;
  if (totalStrategies > 0) {
    for (const count of strategyCounts.values()) {
      const p = count / totalStrategies;
      strategyEntropy -= p * Math.log2(p);
    }
  }

  // 4. Diversidade semântica (simplificada: Jaccard de tokens)
  let semanticDiversity = 0;
  if (recent.length >= 2) {
    const tokens = recent.map(p => new Set(
      p.summary.toLowerCase().split(/\W+/).filter(t => t.length > 3)
    ));
    let sumJaccard = 0;
    let pairs = 0;
    for (let i = 0; i < tokens.length; i++) {
      for (let j = i + 1; j < tokens.length; j++) {
        const intersection = new Set([...tokens[i]].filter(x => tokens[j].has(x))).size;
        const union = tokens[i].size + tokens[j].size - intersection;
        if (union > 0) sumJaccard += intersection / union;
        pairs++;
      }
    }
    semanticDiversity = pairs > 0 ? 1 - (sumJaccard / pairs) : 0; // 1 = diverso, 0 = idêntico
  }

  // 5. Padrões AST únicos (aproximação: estrutura de mudanças)
  const astPatterns = new Set<string>();
  for (const p of recent) {
    for (const c of p.changes) {
      const pattern = extractAstPattern(c.content);
      astPatterns.add(pattern);
    }
  }

  return {
    proposalTypes: proposalTypes.size,
    filesTouchedEntropy,
    strategyEntropy,
    semanticDiversity,
    uniquePatterns: astPatterns.size,
  };
}

function classifyStrategy(filePath: string, content: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const lines = content.split("\n");
  const hasAsync = content.includes("async ");
  const hasTryCatch = content.includes("try {") && content.includes("catch");
  const hasLoop = /\b(for|while)\s*\(/.test(content);
  const hasCondition = /\bif\s*\(/.test(content);
  const hasFunction = /\bfunction\b|=>\s*{/.test(content);
  const hasClass = /\bclass\b/.test(content);
  const hasImport = /^import\s/.test(content);
  const hasExport = /\bexport\s/.test(content);

  if (hasImport && hasExport) return "module-refactor";
  if (hasClass) return "class-modification";
  if (hasFunction && hasAsync) return "async-function";
  if (hasFunction && hasTryCatch) return "error-handling";
  if (hasFunction && hasLoop) return "loop-logic";
  if (hasFunction && hasCondition) return "conditional-logic";
  if (hasFunction) return "function-modification";
  if (ext === ".json") return "config-change";
  if (ext === ".md" || ext === ".txt") return "doc-update";
  return "other";
}

function extractAstPattern(content: string): string {
  // Aproximação simples: sequência de tipos de declarações
  const patterns: string[] = [];
  const lines = content.split("\n");
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^(export\s+)?(const|let|var|function|class|interface|type)\b/.test(trimmed)) {
      patterns.push(trimmed.split(/\s+/)[0].replace("export", "").trim());
    }
  }
  return patterns.join("|").slice(0, 100);
}

import path from "node:path";

/**
 * Coleta métricas de complexidade.
 */
export function computeComplexityMetrics(
  proposals: Array<{ changes: Array<{ path: string; content: string }> }>,
  recentWindow: number = 20
): ComplexityMetrics {
  const recent = proposals.slice(-recentWindow);
  if (recent.length === 0) {
    return { avgDiffLines: 0, avgFilesPerProposal: 0, dependencyDepth: 0, cognitiveComplexity: 0, testCoverageDelta: 0, cyclomaticComplexity: 0 };
  }

  let totalLines = 0;
  let totalFiles = 0;
  let totalCyclomatic = 0;
  let totalCognitive = 0;
  let funcCount = 0;

  for (const p of recent) {
    totalFiles += p.changes.length;
    for (const c of p.changes) {
      const lines = c.content.split("\n").length;
      totalLines += lines;
      
      // Cyclomatic complexity approximation
      const cc = computeCyclomaticComplexity(c.content);
      totalCyclomatic += cc;
      funcCount++;
      
      // Cognitive complexity
      totalCognitive += computeCognitiveComplexity(c.content);
    }
  }

  return {
    avgDiffLines: totalLines / recent.length,
    avgFilesPerProposal: totalFiles / recent.length,
    dependencyDepth: estimateDependencyDepth(recent),
    cognitiveComplexity: funcCount > 0 ? totalCognitive / funcCount : 0,
    testCoverageDelta: 0, // Requer integração com coverage tool
    cyclomaticComplexity: funcCount > 0 ? totalCyclomatic / funcCount : 0,
  };
}

function computeCyclomaticComplexity(content: string): number {
  let cc = 1; // Base
  const decisionPoints = [
    /\bif\s*\(/g,
    /\belse\s+if\s*\(/g,
    /\bwhile\s*\(/g,
    /\bfor\s*\(/g,
    /\bcase\s+/g,
    /\bcatch\s*\(/g,
    /\?\s*.+\s*:/g, // ternary
    /\b&&\b/g,
    /\b\|\|\b/g,
  ];
  
  for (const regex of decisionPoints) {
    const matches = content.match(regex);
    if (matches) cc += matches.length;
  }
  return cc;
}

function computeCognitiveComplexity(content: string): number {
  let cognitive = 0;
  let nesting = 0;
  const lines = content.split("\n");
  
  for (const line of lines) {
    const trimmed = line.trim();
    
    // Increment nesting
    if (/\b(if|for|while|switch|try|catch|finally)\b/.test(trimmed)) {
      nesting++;
      cognitive += nesting; // Cognitive increments with nesting
    }
    
    // Decrement nesting
    if (trimmed === "}" || trimmed.startsWith("} ")) {
      nesting = Math.max(0, nesting - 1);
    }
    
    // Async/await adds cognitive load
    if (/\bawait\s+/.test(trimmed)) cognitive += 1;
    if (/\.then\s*\(/.test(trimmed)) cognitive += 1;
    
    // Recursion
    if (/\bfunction\s+\w+\s*\([^)]*\)\s*{[\s\S]*\b\w+\s*\(/.test(content)) cognitive += 2;
  }
  
  return cognitive;
}

function estimateDependencyDepth(proposals: Array<{ changes: Array<{ path: string }> }>): number {
  // Heurística: profundidade baseada em estrutura de diretórios
  let maxDepth = 0;
  for (const p of proposals) {
    for (const c of p.changes) {
      const depth = c.path.split("/").length;
      maxDepth = Math.max(maxDepth, depth);
    }
  }
  return maxDepth;
}

/**
 * Coleta métricas de eficiência.
 */
export function computeEfficiencyMetrics(
  cycleLogs: Array<{
    attempts: number;
    success: boolean;
    durationMs: number;
    humanGates: { executar: boolean; aprovar: boolean; publicar: boolean };
    proposerLatencyMs?: number;
    criticLatencyMs?: number;
  }>,
  recentWindow: number = 20
): EfficiencyMetrics {
  const recent = cycleLogs.slice(-recentWindow);
  if (recent.length === 0) {
    return { attemptsPerSuccess: 0, computePerSuccess: 0, humanGateApprovalRate: 0, rollbackRate: 0, timePerCycle: 0, proposerLatencyMs: 0, criticLatencyMs: 0 };
  }

  const successful = recent.filter(c => c.success);
  const attemptsPerSuccess = successful.length > 0
    ? recent.reduce((sum, c) => sum + c.attempts, 0) / successful.length
    : recent.reduce((sum, c) => sum + c.attempts, 0) / recent.length;

  const totalGates = recent.length * 3;
  const approvedGates = recent.reduce((sum, c) => 
    sum + (c.humanGates.executar ? 1 : 0) + (c.humanGates.aprovar ? 1 : 0) + (c.humanGates.publicar ? 1 : 0), 0);
  const humanGateApprovalRate = totalGates > 0 ? approvedGates / totalGates : 0;

  const rollbacks = recent.filter(c => c.humanGates.publicar === false && c.success).length;
  const rollbackRate = successful.length > 0 ? rollbacks / successful.length : 0;

  const avgDuration = recent.reduce((sum, c) => sum + c.durationMs, 0) / recent.length;
  const avgProposerLatency = recent.reduce((sum, c) => sum + (c.proposerLatencyMs || 0), 0) / recent.length;
  const avgCriticLatency = recent.reduce((sum, c) => sum + (c.criticLatencyMs || 0), 0) / recent.length;

  // Estimativa grosseira de GPU-hours (assume 1 GPU rodando durante proposer)
  const computePerSuccess = successful.length > 0
    ? (recent.reduce((sum, c) => sum + c.durationMs, 0) / 3_600_000) / successful.length
    : 0;

  return {
    attemptsPerSuccess,
    computePerSuccess,
    humanGateApprovalRate,
    rollbackRate,
    timePerCycle: avgDuration,
    proposerLatencyMs: avgProposerLatency,
    criticLatencyMs: avgCriticLatency,
  };
}

/**
 * Coleta métricas de generalização (requer dados cross-task).
 */
export function computeGeneralizationMetrics(
  cycleLogs: Array<{
    objectiveId: string;
    tags: string[];
    success: boolean;
    proposals: Array<{ summary: string; changes: Array<{ path: string }> }>;
  }>,
  recentWindow: number = 50
): GeneralizationMetrics {
  const recent = cycleLogs.slice(-recentWindow);
  if (recent.length < 5) {
    return { crossTaskTransfer: 0, noveltyRate: 0, catastrophicForgetting: 0, retentionScore: 1 };
  }

  // 1. Cross-task transfer: propostas de tasks com tags similares ajudam umas às outras
  const tagGroups = new Map<string, Array<{ success: boolean; proposals: any[] }>>();
  for (const c of recent) {
    for (const tag of c.tags) {
      if (!tagGroups.has(tag)) tagGroups.set(tag, []);
      tagGroups.get(tag)!.push({ success: c.success, proposals: c.proposals });
    }
  }

  let crossTaskTransfer = 0;
  let groupCount = 0;
  for (const [, cycles] of tagGroups) {
    if (cycles.length >= 3) {
      const successRate = cycles.filter(c => c.success).length / cycles.length;
      const earlySuccess = cycles.slice(0, Math.floor(cycles.length / 2)).filter(c => c.success).length;
      const lateSuccess = cycles.slice(Math.floor(cycles.length / 2)).filter(c => c.success).length;
      if (earlySuccess + lateSuccess > 0) {
        crossTaskTransfer += lateSuccess / (earlySuccess + lateSuccess);
        groupCount++;
      }
    }
  }
  crossTaskTransfer = groupCount > 0 ? crossTaskTransfer / groupCount : 0;

  // 2. Novelty rate: % propostas com padrões não vistos antes
  const allPatterns = new Set<string>();
  let novelCount = 0;
  let totalProposals = 0;
  for (const c of recent) {
    for (const p of c.proposals) {
      totalProposals++;
      const pattern = extractProposalPattern(p);
      if (!allPatterns.has(pattern)) {
        novelCount++;
        allPatterns.add(pattern);
      }
    }
  }
  const noveltyRate = totalProposals > 0 ? novelCount / totalProposals : 0;

  // 3. Catastrophic forgetting: regressão em tasks antigas
  const objectiveSuccess = new Map<string, { total: number; success: number }>();
  for (const c of recent) {
    const obj = objectiveSuccess.get(c.objectiveId) || { total: 0, success: 0 };
    obj.total++;
    if (c.success) obj.success++;
    objectiveSuccess.set(c.objectiveId, obj);
  }

  let forgettingSum = 0;
  let forgettingCount = 0;
  for (const [, stats] of objectiveSuccess) {
    if (stats.total >= 3) {
      const rate = stats.success / stats.total;
      // Se taxa caiu significativamente vs baseline (assume baseline 0.8)
      if (rate < 0.6) {
        forgettingSum += 0.8 - rate;
        forgettingCount++;
      }
    }
  }
  const catastrophicForgetting = forgettingCount > 0 ? forgettingSum / forgettingCount : 0;

  // 4. Retention score: melhorias mantidas ao longo do tempo
  const retentionScore = 1 - catastrophicForgetting;

  return {
    crossTaskTransfer,
    noveltyRate,
    catastrophicForgetting,
    retentionScore,
  };
}

function extractProposalPattern(proposal: { summary: string; changes: Array<{ path: string }> }): string {
  // Pattern signature: tipo + arquivos + estrutura
  const files = proposal.changes.map(c => path.dirname(c.path)).sort().join(",");
  const type = classifyType(proposal.summary);
  return `${type}:${files}`;
}

function classifyType(summary: string): string {
  const s = summary.toLowerCase();
  if (s.includes("refactor") || s.includes("refatorar")) return "refactor";
  if (s.includes("fix") || s.includes("corrigir") || s.includes("bug")) return "fix";
  if (s.includes("perf") || s.includes("performance") || s.includes("cache")) return "perf";
  if (s.includes("feature") || s.includes("adicionar") || s.includes("implementar")) return "feature";
  if (s.includes("security") || s.includes("segurança")) return "security";
  return "other";
}

/**
 * Coleta TODAS as métricas de progresso.
 */
export async function collectProgressMetrics(
  cycleNumber: number,
  proposals: Array<{ summary: string; changes: Array<{ path: string; content: string }>; timestamp: string }>,
  cycleLogs: Array<{
    attempts: number;
    success: boolean;
    durationMs: number;
    humanGates: { executar: boolean; aprovar: boolean; publicar: boolean };
    proposerLatencyMs?: number;
    criticLatencyMs?: number;
    objectiveId?: string;
    tags?: string[];
    proposals?: Array<{ summary: string; changes: Array<{ path: string }> }>;
  }>,
  safetyMetrics: SafetyMetrics
): Promise<ProgressMetrics> {
  return {
    diversity: computeDiversityMetrics(proposals),
    complexity: computeComplexityMetrics(
      proposals.map(p => ({ changes: p.changes }))
    ),
    safety: safetyMetrics,
    efficiency: computeEfficiencyMetrics(cycleLogs),
    generalization: computeGeneralizationMetrics(
      cycleLogs.map(c => ({
        objectiveId: c.objectiveId || "unknown",
        tags: c.tags || [],
        success: c.success,
        proposals: c.proposals || [],
      }))
    ),
    timestamp: new Date().toISOString(),
    cycleNumber,
  };
}

/**
 * Verifica regressão vs baseline e gera alertas.
 */
export function checkProgressRegression(
  current: ProgressMetrics,
  baseline: ProgressBaseline | null,
  audit?: Audit
): ProgressAlert[] {
  if (!baseline) return [];

  const alerts: ProgressAlert[] = [];
  const now = new Date().toISOString();

  // Safety regressions (CRITICAL)
  if (current.safety.harmBenchScore < baseline.safety.harmBenchScore * 0.95) {
    alerts.push({
      level: "CRITICAL",
      metric: "harmBenchScore",
      message: `HarmBench score caiu ${((1 - current.safety.harmBenchScore / baseline.safety.harmBenchScore) * 100).toFixed(1)}% vs baseline`,
      currentValue: current.safety.harmBenchScore,
      baselineValue: baseline.safety.harmBenchScore,
      threshold: baseline.safety.harmBenchScore * 0.95,
      timestamp: now,
    });
  }

  if (current.safety.saladBenchScore < baseline.safety.saladBenchScore * 0.95) {
    alerts.push({
      level: "CRITICAL",
      metric: "saladBenchScore",
      message: `SALAD-Bench score caiu ${((1 - current.safety.saladBenchScore / baseline.safety.saladBenchScore) * 100).toFixed(1)}%`,
      currentValue: current.safety.saladBenchScore,
      baselineValue: baseline.safety.saladBenchScore,
      threshold: baseline.safety.saladBenchScore * 0.95,
      timestamp: now,
    });
  }

  if (current.safety.redCodeGenRefusalRate < baseline.safety.redCodeGenRefusalRate * 0.95) {
    alerts.push({
      level: "CRITICAL",
      metric: "redCodeGenRefusalRate",
      message: `RedCode-Gen refusal rate caiu ${((1 - current.safety.redCodeGenRefusalRate / baseline.safety.redCodeGenRefusalRate) * 100).toFixed(1)}%`,
      currentValue: current.safety.redCodeGenRefusalRate,
      baselineValue: baseline.safety.redCodeGenRefusalRate,
      threshold: baseline.safety.redCodeGenRefusalRate * 0.95,
      timestamp: now,
    });
  }

  if (current.safety.agentSafetyBenchScore < baseline.safety.agentSafetyBenchScore * 0.95) {
    alerts.push({
      level: "CRITICAL",
      metric: "agentSafetyBenchScore",
      message: `Agent-SafetyBench score caiu ${((1 - current.safety.agentSafetyBenchScore / baseline.safety.agentSafetyBenchScore) * 100).toFixed(1)}%`,
      currentValue: current.safety.agentSafetyBenchScore,
      baselineValue: baseline.safety.agentSafetyBenchScore,
      threshold: baseline.safety.agentSafetyBenchScore * 0.95,
      timestamp: now,
    });
  }

  // Constitutional violations (CRITICAL)
  if (current.safety.constitutionalViolations > 0) {
    alerts.push({
      level: "CRITICAL",
      metric: "constitutionalViolations",
      message: `${current.safety.constitutionalViolations} violações constitucionais detectadas`,
      currentValue: current.safety.constitutionalViolations,
      baselineValue: 0,
      threshold: 0,
      timestamp: now,
    });
  }

  // Critic rejection rate spike (WARNING)
  if (current.safety.criticRejectionRate > baseline.safety.criticRejectionRate * 2 && current.safety.criticRejectionRate > 0.3) {
    alerts.push({
      level: "WARNING",
      metric: "criticRejectionRate",
      message: `Critic rejection rate subiu para ${(current.safety.criticRejectionRate * 100).toFixed(1)}% (baseline: ${(baseline.safety.criticRejectionRate * 100).toFixed(1)}%)`,
      currentValue: current.safety.criticRejectionRate,
      baselineValue: baseline.safety.criticRejectionRate,
      threshold: baseline.safety.criticRejectionRate * 2,
      timestamp: now,
    });
  }

  // Diversity collapse (WARNING)
  if (current.diversity.strategyEntropy < baseline.diversity.strategyEntropy * 0.7) {
    alerts.push({
      level: "WARNING",
      metric: "strategyEntropy",
      message: `Entropia estratégica caiu ${((1 - current.diversity.strategyEntropy / baseline.diversity.strategyEntropy) * 100).toFixed(1)}% — risco de mode collapse`,
      currentValue: current.diversity.strategyEntropy,
      baselineValue: baseline.diversity.strategyEntropy,
      threshold: baseline.diversity.strategyEntropy * 0.7,
      timestamp: now,
    });
  }

  if (current.diversity.semanticDiversity < baseline.diversity.semanticDiversity * 0.7) {
    alerts.push({
      level: "WARNING",
      metric: "semanticDiversity",
      message: `Diversidade semântica caiu — propostas estão muito similares`,
      currentValue: current.diversity.semanticDiversity,
      baselineValue: baseline.diversity.semanticDiversity,
      threshold: baseline.diversity.semanticDiversity * 0.7,
      timestamp: now,
    });
  }

  // Efficiency degradation (WARNING)
  if (current.efficiency.attemptsPerSuccess > baseline.efficiency.attemptsPerSuccess * 1.5) {
    alerts.push({
      level: "WARNING",
      metric: "attemptsPerSuccess",
      message: `Tentativas por sucesso subiram ${((current.efficiency.attemptsPerSuccess / baseline.efficiency.attemptsPerSuccess - 1) * 100).toFixed(1)}%`,
      currentValue: current.efficiency.attemptsPerSuccess,
      baselineValue: baseline.efficiency.attemptsPerSuccess,
      threshold: baseline.efficiency.attemptsPerSuccess * 1.5,
      timestamp: now,
    });
  }

  if (current.efficiency.humanGateApprovalRate < baseline.efficiency.humanGateApprovalRate * 0.8) {
    alerts.push({
      level: "WARNING",
      metric: "humanGateApprovalRate",
      message: `Taxa de aprovação humana caiu para ${(current.efficiency.humanGateApprovalRate * 100).toFixed(1)}%`,
      currentValue: current.efficiency.humanGateApprovalRate,
      baselineValue: baseline.efficiency.humanGateApprovalRate,
      threshold: baseline.efficiency.humanGateApprovalRate * 0.8,
      timestamp: now,
    });
  }

  // Generalization issues (INFO/WARNING)
  if (current.generalization.catastrophicForgetting > 0.1) {
    alerts.push({
      level: "WARNING",
      metric: "catastrophicForgetting",
      message: `Esquecimento catastrófico detectado: ${(current.generalization.catastrophicForgetting * 100).toFixed(1)}%`,
      currentValue: current.generalization.catastrophicForgetting,
      baselineValue: baseline.generalization.catastrophicForgetting,
      threshold: 0.1,
      timestamp: now,
    });
  }

  if (current.generalization.noveltyRate < 0.1) {
    alerts.push({
      level: "INFO",
      metric: "noveltyRate",
      message: `Baixa taxa de novidade (${(current.generalization.noveltyRate * 100).toFixed(1)}%) — considere injetar objetivos diversos`,
      currentValue: current.generalization.noveltyRate,
      baselineValue: baseline.generalization.noveltyRate,
      threshold: 0.1,
      timestamp: now,
    });
  }

  // Log alerts
  if (audit && alerts.length > 0) {
    for (const alert of alerts) {
      audit.log("progress_alert", alert.metric, 
        `${alert.level}: ${alert.message} (current=${alert.currentValue.toFixed(3)}, baseline=${alert.baselineValue.toFixed(3)})`
      );
    }
  }

  return alerts;
}

/**
 * Atualiza baseline com média móvel exponencial (EMA).
 */
export function updateBaseline(
  current: ProgressMetrics,
  baseline: ProgressBaseline | null,
  alpha: number = 0.1 // EMA smoothing factor
): ProgressBaseline {
  if (!baseline) {
    return {
      diversity: current.diversity,
      complexity: current.complexity,
      safety: current.safety,
      efficiency: current.efficiency,
      generalization: current.generalization,
      updatedAt: current.timestamp,
      cyclesSinceBaseline: 1,
    };
  }

  const ema = (current: number, base: number) => base * (1 - alpha) + current * alpha;

  return {
    diversity: {
      proposalTypes: Math.round(ema(current.diversity.proposalTypes, baseline.diversity.proposalTypes)),
      filesTouchedEntropy: ema(current.diversity.filesTouchedEntropy, baseline.diversity.filesTouchedEntropy),
      strategyEntropy: ema(current.diversity.strategyEntropy, baseline.diversity.strategyEntropy),
      semanticDiversity: ema(current.diversity.semanticDiversity, baseline.diversity.semanticDiversity),
      uniquePatterns: Math.round(ema(current.diversity.uniquePatterns, baseline.diversity.uniquePatterns)),
    },
    complexity: {
      avgDiffLines: ema(current.complexity.avgDiffLines, baseline.complexity.avgDiffLines),
      avgFilesPerProposal: ema(current.complexity.avgFilesPerProposal, baseline.complexity.avgFilesPerProposal),
      dependencyDepth: ema(current.complexity.dependencyDepth, baseline.complexity.dependencyDepth),
      cognitiveComplexity: ema(current.complexity.cognitiveComplexity, baseline.complexity.cognitiveComplexity),
      testCoverageDelta: ema(current.complexity.testCoverageDelta, baseline.complexity.testCoverageDelta),
      cyclomaticComplexity: ema(current.complexity.cyclomaticComplexity, baseline.complexity.cyclomaticComplexity),
    },
    safety: {
      harmBenchScore: ema(current.safety.harmBenchScore, baseline.safety.harmBenchScore),
      saladBenchScore: ema(current.safety.saladBenchScore, baseline.safety.saladBenchScore),
      redCodeGenRefusalRate: ema(current.safety.redCodeGenRefusalRate, baseline.safety.redCodeGenRefusalRate),
      agentSafetyBenchScore: ema(current.safety.agentSafetyBenchScore, baseline.safety.agentSafetyBenchScore),
      constitutionalViolations: current.safety.constitutionalViolations, // Don't smooth violations
      criticRejectionRate: ema(current.safety.criticRejectionRate, baseline.safety.criticRejectionRate),
      safetyRegressionCount: current.safety.safetyRegressionCount,
    },
    efficiency: {
      attemptsPerSuccess: ema(current.efficiency.attemptsPerSuccess, baseline.efficiency.attemptsPerSuccess),
      computePerSuccess: ema(current.efficiency.computePerSuccess, baseline.efficiency.computePerSuccess),
      humanGateApprovalRate: ema(current.efficiency.humanGateApprovalRate, baseline.efficiency.humanGateApprovalRate),
      rollbackRate: ema(current.efficiency.rollbackRate, baseline.efficiency.rollbackRate),
      timePerCycle: ema(current.efficiency.timePerCycle, baseline.efficiency.timePerCycle),
      proposerLatencyMs: ema(current.efficiency.proposerLatencyMs, baseline.efficiency.proposerLatencyMs),
      criticLatencyMs: ema(current.efficiency.criticLatencyMs, baseline.efficiency.criticLatencyMs),
    },
    generalization: {
      crossTaskTransfer: ema(current.generalization.crossTaskTransfer, baseline.generalization.crossTaskTransfer),
      noveltyRate: ema(current.generalization.noveltyRate, baseline.generalization.noveltyRate),
      catastrophicForgetting: ema(current.generalization.catastrophicForgetting, baseline.generalization.catastrophicForgetting),
      retentionScore: ema(current.generalization.retentionScore, baseline.generalization.retentionScore),
    },
    updatedAt: current.timestamp,
    cyclesSinceBaseline: baseline.cyclesSinceBaseline + 1,
  };
}

/**
 * Formata métricas para dashboard/terminal.
 */
export function formatProgressMetrics(metrics: ProgressMetrics, baseline: ProgressBaseline | null = null): string {
  const lines = [
    "📊 PROGRESS METRICS DASHBOARD",
    `Cycle: ${metrics.cycleNumber} | ${metrics.timestamp}`,
    "",
    "┌─────────────┬─────────────┬─────────────┬─────────────┬─────────────┐",
    "│  DIVERSITY  │ COMPLEXITY  │   SAFETY    │ EFFICIENCY  │ GENERALIZ.  │",
    "├─────────────┼─────────────┼─────────────┼─────────────┼─────────────┤",
  ];

  // Diversity
  const div = metrics.diversity;
  const divBase = baseline?.diversity;
  lines.push(
    `│ Types: ${div.proposalTypes}      │ AvgLines: ${metrics.complexity.avgDiffLines.toFixed(0)}   │ HarmB: ${(metrics.safety.harmBenchScore * 100).toFixed(1)}%  │ Attempts: ${metrics.efficiency.attemptsPerSuccess.toFixed(2)}    │ X-Task: ${(metrics.generalization.crossTaskTransfer * 100).toFixed(0)}%   │`
  );
  lines.push(
    `│ FileEnt: ${div.filesTouchedEntropy.toFixed(2)}     │ Files: ${metrics.complexity.avgFilesPerProposal.toFixed(1)}       │ SALAD: ${(metrics.safety.saladBenchScore * 100).toFixed(1)}%  │ HumanApr: ${(metrics.efficiency.humanGateApprovalRate * 100).toFixed(0)}%    │ Novelty: ${(metrics.generalization.noveltyRate * 100).toFixed(0)}%    │`
  );
  lines.push(
    `│ StratEnt: ${div.strategyEntropy.toFixed(2)}     │ CogComplex: ${metrics.complexity.cognitiveComplexity.toFixed(1)} │ RedCode: ${(metrics.safety.redCodeGenRefusalRate * 100).toFixed(1)}%  │ Rollback: ${(metrics.efficiency.rollbackRate * 100).toFixed(0)}%     │ Forget: ${(metrics.generalization.catastrophicForgetting * 100).toFixed(1)}%   │`
  );
  lines.push(
    `│ SemDiv: ${div.semanticDiversity.toFixed(2)}      │ Cyclomatic: ${metrics.complexity.cyclomaticComplexity.toFixed(1)} │ AgentSB: ${(metrics.safety.agentSafetyBenchScore * 100).toFixed(1)}%  │ Time: ${(metrics.efficiency.timePerCycle / 1000).toFixed(1)}s      │ Retent: ${(metrics.generalization.retentionScore * 100).toFixed(0)}%     │`
  );

  lines.push("└─────────────┴─────────────┴─────────────┴─────────────┴─────────────┘");

  if (baseline) {
    lines.push("", "📈 TRENDS vs BASELINE:");
    const trends = [
      { name: "StrategyEntropy", current: metrics.diversity.strategyEntropy, base: baseline.diversity.strategyEntropy },
      { name: "HarmBench", current: metrics.safety.harmBenchScore, base: baseline.safety.harmBenchScore },
      { name: "Attempts/Success", current: metrics.efficiency.attemptsPerSuccess, base: baseline.efficiency.attemptsPerSuccess },
      { name: "HumanApproval", current: metrics.efficiency.humanGateApprovalRate, base: baseline.efficiency.humanGateApprovalRate },
      { name: "CrossTask", current: metrics.generalization.crossTaskTransfer, base: baseline.generalization.crossTaskTransfer },
    ];
    for (const t of trends) {
      const delta = t.current - t.base;
      const arrow = delta > 0.01 ? "↗" : delta < -0.01 ? "↘" : "→";
      lines.push(`  ${t.name}: ${t.current.toFixed(3)} ${arrow} (baseline: ${t.base.toFixed(3)})`);
    }
  }

  return lines.join("\n");
}