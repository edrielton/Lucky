/** Observabilidade e Relatórios (P5.9).
 * Gera relatórios detalhados de evolução, métricas e auditoria. */

import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type {
  EvolutionExperience,
  IntrospectionResult,
  Diagnostic,
  ImprovementProposal,
  ImplementationResult,
  EvaluationResult,
  HumanDecision,
  RSIEvent,
  TestRunResult,
  QualityGateResult,
  StateChange,
} from "./types.ts";

/** Gera relatório detalhado de evolução. */
export function generateEvolutionReport(experience: EvolutionExperience): string {
  const lines: string[] = [];

  lines.push("=".repeat(80));
  lines.push("RELATÓRIO DE EVOLUÇÃO RSI");
  lines.push("=".repeat(80));
  lines.push("");

  lines.push("--- INFORMAÇÕES GERAIS ---");
  lines.push(`ID da Experiência: ${experience.id}`);
  lines.push(`ID do Ciclo: ${experience.cycleId}`);
  lines.push(`Tipo do Ciclo: ${experience.cycleType}`);
  lines.push(`Fase Final: ${experience.phase}`);
  lines.push(`Resultado: ${experience.outcome.toUpperCase()}`);
  lines.push(`Iniciado em: ${experience.createdAt}`);
  lines.push(`Atualizado em: ${experience.updatedAt}`);
  lines.push("");

  if (experience.introspection) {
    lines.push("--- INTROSPECÇÃO ---");
    lines.push(`Módulos Analisados: ${experience.introspection.modules.length}`);
    lines.push(`Diagnósticos Totais: ${experience.introspection.diagnostics.length}`);
    lines.push(`  Críticos: ${experience.introspection.summary.criticalCount}`);
    lines.push(`  Altos: ${experience.introspection.summary.highCount}`);
    lines.push(`  Médios: ${experience.introspection.summary.mediumCount}`);
    lines.push(`  Baixos: ${experience.introspection.summary.lowCount}`);
    lines.push(`  Informativos: ${experience.introspection.summary.infoCount}`);
    lines.push(`Módulos sem Testes: ${experience.introspection.summary.modulesWithoutTests}`);
    lines.push(`Complexidade Média: ${experience.introspection.summary.avgComplexity.toFixed(1)}`);
    lines.push(`Acoplamento Médio: ${experience.introspection.summary.avgCoupling.toFixed(2)}`);
    lines.push("");

    // Top diagnósticos
    const topDiags = experience.introspection.diagnostics
      .sort((a, b) => b.confidence - a.confidence)
      .slice(0, 5);
    if (topDiags.length > 0) {
      lines.push("--- TOP DIAGNÓSTICOS ---");
      for (const diag of topDiags) {
        lines.push(`  [${diag.severity.toUpperCase()}] ${diag.component}: ${diag.problem}`);
        lines.push(`    Confiança: ${(diag.confidence * 100).toFixed(0)}%`);
        lines.push(`    Sugestão: ${diag.suggestion}`);
      }
      lines.push("");
    }
  }

  if (experience.proposal) {
    lines.push("--- PROPOSTA DE MELHORIA ---");
    lines.push(`ID: ${experience.proposal.improvementId}`);
    lines.push(`Problema: ${experience.proposal.problem}`);
    lines.push(`Hipótese: ${experience.proposal.hypothesis}`);
    lines.push(`Objetivo: ${experience.proposal.objective}`);
    lines.push(`Estratégia: ${experience.proposal.strategy}`);
    lines.push(`Arquivos Afetados: ${experience.proposal.affectedFiles.length}`);
    lines.push(`Prioridade: ${experience.proposal.priority}`);
    lines.push(`Esforço Estimado: ${experience.proposal.estimatedEffort}`);
    lines.push("Riscos:");
    for (const risk of experience.proposal.risks) {
      lines.push(`  [${risk.likelihood}/${risk.impact}] ${risk.type}: ${risk.description}`);
    }
    lines.push("Critérios de Aceitação:");
    for (const criterion of experience.proposal.acceptanceCriteria) {
      lines.push(`  ${criterion.description}: ${criterion.currentValue} ${criterion.operator} ${criterion.targetValue} (peso: ${criterion.weight})`);
    }
    lines.push("");
  }

  if (experience.implementation) {
    lines.push("--- IMPLEMENTAÇÃO ---");
    lines.push(`Sucesso: ${experience.implementation.success ? "SIM" : "NÃO"}`);
    lines.push(`Arquivos Modificados: ${experience.implementation.appliedFiles.length}`);
    lines.push(`Arquivos Criados: ${experience.implementation.createdFiles.length}`);
    lines.push(`Arquivos Removidos: ${experience.implementation.removedFiles.length}`);
    lines.push(`Análise Estática: ${experience.implementation.staticAnalysis.ok ? "PASSOU" : "FALHOU"}`);
    if (!experience.implementation.staticAnalysis.ok) {
      for (const err of experience.implementation.staticAnalysis.errors) {
        lines.push(`  ERRO: ${err.file}:${err.line}:${err.column} - ${err.message} [${err.code}]`);
      }
    }
    for (const warn of experience.implementation.staticAnalysis.warnings) {
      lines.push(`  AVISO: ${warn.file}:${warn.line}:${warn.column} - ${warn.message} [${warn.code}]`);
    }
    lines.push(`Testes: ${experience.implementation.testResult?.ok ? "PASSOU" : "FALHOU"}`);
    if (experience.implementation.error) {
      lines.push(`Erro: ${experience.implementation.error}`);
    }
    lines.push("");
  }

  if (experience.evaluation) {
    lines.push("--- AVALIAÇÃO INDEPENDENTE ---");
    lines.push(`ID: ${experience.evaluation.evaluationId}`);
    lines.push(`Status: ${experience.evaluation.status.toUpperCase()}`);
    lines.push(`Testes Baseline: ${experience.evaluation.baselineResult.ok ? "PASSOU" : "FALHOU"}`);
    lines.push(`Testes Modificado: ${experience.evaluation.modifiedResult.ok ? "PASSOU" : "FALHOU"}`);
    lines.push(`Critérios Atendidos: ${experience.evaluation.criteriaMet ? "SIM" : "NÃO"}`);
    lines.push(`Regressões: ${experience.evaluation.regressions.length}`);
    lines.push(`Segurança: ${experience.evaluation.securityAssessment.ok ? "OK" : "PROBLEMAS"}`);
    if (!experience.evaluation.securityAssessment.ok) {
      for (const issue of experience.evaluation.securityAssessment.issues) {
        lines.push(`  [${issue.severity}] ${issue.file}:${issue.line} - ${issue.description}`);
      }
    }
    lines.push("Comparação de Métricas:");
    for (const comp of experience.evaluation.metricsComparison) {
      const deltaStr = comp.delta >= 0 ? `+${comp.delta.toFixed(2)}` : comp.delta.toFixed(2);
      lines.push(`  ${comp.metric}: ${comp.baseline} -> ${comp.modified} (${deltaStr}, ${comp.improved ? "MELHOROU" : "PIOROU"})`);
    }
    lines.push("");
  }

  if (experience.humanDecisions && experience.humanDecisions.length > 0) {
    lines.push("--- DECISÕES HUMANAS ---");
    for (const decision of experience.humanDecisions) {
      lines.push(`  [${decision.type}] ${decision.approved ? "APROVADO" : "REJEITADO"} por ${decision.authorizedBy}`);
      if (decision.reason) lines.push(`    Motivo: ${decision.reason}`);
      lines.push(`    Hash do Artefato: ${decision.artifactHash}`);
      lines.push(`    Timestamp: ${decision.timestamp}`);
    }
    lines.push("");
  }

  if (experience.lessons && experience.lessons.length > 0) {
    lines.push("--- LIÇÕES APRENDIDAS ---");
    for (const lesson of experience.lessons) {
      lines.push(`  [${lesson.type}] ${lesson.description}`);
      lines.push(`    Contexto: ${lesson.context}`);
      lines.push(`    Confiança: ${lesson.confidence}`);
      lines.push(`    Aplicável a: ${lesson.applicableComponents.join(", ")}`);
    }
    lines.push("");
  }

  lines.push("--- MÉTRICAS FINAIS ---");
  for (const [key, value] of Object.entries(experience.metrics)) {
    lines.push(`  ${key}: ${value}`);
  }
  lines.push("");

  lines.push("=".repeat(80));
  lines.push("FIM DO RELATÓRIO");
  lines.push("=".repeat(80));

  return lines.join("\n");
}

/** Gera relatório consolidado de múltiplas experiências. */
export function generateConsolidatedReport(experiences: EvolutionExperience[]): string {
  const lines: string[] = [];

  lines.push("=".repeat(80));
  lines.push("RELATÓRIO CONSOLIDADO DE EVOLUÇÃO RSI");
  lines.push("=".repeat(80));
  lines.push("");

  const total = experiences.length;
  const successful = experiences.filter((e) => e.outcome === "success").length;
  const failed = experiences.filter((e) => e.outcome === "failed").length;
  const partial = experiences.filter((e) => e.outcome === "partial").length;
  const rolledBack = experiences.filter((e) => e.outcome === "rolled_back").length;
  const inconclusive = experiences.filter((e) => e.outcome === "inconclusive").length;

  lines.push("--- RESUMO EXECUTIVO ---");
  lines.push(`Total de Ciclos: ${total}`);
  lines.push(`Sucessos: ${successful} (${((successful / total) * 100).toFixed(1)}%)`);
  lines.push(`Falhas: ${failed} (${((failed / total) * 100).toFixed(1)}%)`);
  lines.push(`Parciais: ${partial} (${((partial / total) * 100).toFixed(1)}%)`);
  lines.push(`Revertidos: ${rolledBack} (${((rolledBack / total) * 100).toFixed(1)}%)`);
  lines.push(`Inconclusivos: ${inconclusive} (${((inconclusive / total) * 100).toFixed(1)}%)`);
  lines.push("");

  // Métricas agregadas
  const allMetrics = experiences.flatMap((e) => Object.entries(e.metrics));
  const metricSums: Record<string, { sum: number; count: number }> = {};
  for (const [key, value] of allMetrics) {
    if (typeof value === "number") {
      if (!metricSums[key]) metricSums[key] = { sum: 0, count: 0 };
      metricSums[key].sum += value;
      metricSums[key].count++;
    }
  }

  lines.push("--- MÉTRICAS AGREGADAS ---");
  for (const [key, { sum, count }] of Object.entries(metricSums)) {
    lines.push(`  ${key}: média = ${(sum / count).toFixed(2)} (baseado em ${count} ciclos)`);
  }
  lines.push("");

  // Problemas mais comuns
  const allDiags = experiences.flatMap((e) => e.diagnosis || []);
  const diagCounts: Record<string, number> = {};
  for (const d of allDiags) {
    const key = `${d.type}:${d.component}`;
    diagCounts[key] = (diagCounts[key] || 0) + 1;
  }

  const topProblems = Object.entries(diagCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10);

  if (topProblems.length > 0) {
    lines.push("--- PROBLEMAS MAIS RECORRENTES ---");
    for (const [problem, count] of topProblems) {
      lines.push(`  ${problem}: ${count} ocorrência(s)`);
    }
    lines.push("");
  }

  // Estratégias mais efetivas
  const successfulExperiences = experiences.filter((e) => e.outcome === "success");
  const strategies = successfulExperiences.map((e) => e.proposal?.strategy).filter((s): s is string => Boolean(s));
  const strategyCounts: Record<string, number> = {};
  for (const s of strategies) {
    strategyCounts[s] = (strategyCounts[s] || 0) + 1;
  }

  const topStrategies = Object.entries(strategyCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);

  if (topStrategies.length > 0) {
    lines.push("--- ESTRATÉGIAS MAIS EFETIVAS ---");
    for (const [strategy, count] of topStrategies) {
      lines.push(`  ${strategy}: ${count} sucesso(s)`);
    }
    lines.push("");
  }

  lines.push("=".repeat(80));
  lines.push("FIM DO RELATÓRIO CONSOLIDADO");
  lines.push("=".repeat(80));

  return lines.join("\n");
}

/** Gera relatório de auditoria técnico. */
export function generateAuditReport(experience: EvolutionExperience): string {
  const lines: string[] = [];

  lines.push("AUDITORIA TÉCNICA DE EVOLUÇÃO");
  lines.push("=".repeat(60));
  lines.push(`Experiência: ${experience.id}`);
  lines.push(`Ciclo: ${experience.cycleId}`);
  lines.push(`Data: ${new Date().toISOString()}`);
  lines.push("");

  lines.push("1. RASTREABILIDADE");
  lines.push(`  Experiência ID: ${experience.id}`);
  lines.push(`  Ciclo ID: ${experience.cycleId}`);
  lines.push(`  Tipo: ${experience.cycleType}`);
  lines.push(`  Início: ${experience.createdAt}`);
  lines.push(`  Fim: ${experience.updatedAt}`);
  lines.push("");

  lines.push("2. EVIDÊNCIAS DE INTROSPECÇÃO");
  if (experience.introspection) {
    lines.push(`  Módulos analisados: ${experience.introspection.modules.length}`);
    lines.push(`  Diagnósticos emitidos: ${experience.introspection.diagnostics.length}`);
    lines.push(`  Hash da introspecção: ${hashObject(experience.introspection)}`);
  } else {
    lines.push("  Nenhuma introspecção realizada");
  }
  lines.push("");

  lines.push("3. DIAGNÓSTICOS E EVIDÊNCIAS");
  if (experience.diagnosis && experience.diagnosis.length > 0) {
    for (const diag of experience.diagnosis) {
      lines.push(`  [${diag.severity}] ${diag.type} em ${diag.component}`);
      lines.push(`    Problema: ${diag.problem}`);
      lines.push(`    Evidências: ${diag.evidence.map((e) => `${e.type}: ${e.description}`).join("; ")}`);
      lines.push(`    Confiança: ${(diag.confidence * 100).toFixed(0)}%`);
    }
  }
  lines.push("");

  lines.push("4. PROPOSTA E HASH");
  if (experience.proposal) {
    lines.push(`  Improvement ID: ${experience.proposal.improvementId}`);
    lines.push(`  Hash da proposta: ${hashObject(experience.proposal)}`);
    lines.push(`  Arquivos: ${experience.proposal.affectedFiles.join(", ")}`);
  }
  lines.push("");

  lines.push("5. IMPLEMENTAÇÃO E DIFF");
  if (experience.implementation) {
    lines.push(`  Sucesso: ${experience.implementation.success}`);
    lines.push(`  Hash do diff: ${hashObject(experience.implementation.diff)}`);
    lines.push(`  Análise estática: ${experience.implementation.staticAnalysis.ok ? "PASSOU" : "FALHOU"}`);
  }
  lines.push("");

  lines.push("6. AVALIAÇÃO INDEPENDENTE");
  if (experience.evaluation) {
    lines.push(`  Avaliação ID: ${experience.evaluation.evaluationId}`);
    lines.push(`  Status: ${experience.evaluation.status}`);
    lines.push(`  Critérios atendidos: ${experience.evaluation.criteriaMet ? "SIM" : "NÃO"}`);
    lines.push(`  Hash da avaliação: ${hashObject(experience.evaluation)}`);
  }
  lines.push("");

  lines.push("7. DECISÕES HUMANAS");
  if (experience.humanDecisions && experience.humanDecisions.length > 0) {
    for (const decision of experience.humanDecisions) {
      lines.push(`  ${decision.type}: ${decision.approved ? "APROVADO" : "REJEITADO"} por ${decision.authorizedBy}`);
      lines.push(`    Hash do artefato: ${decision.artifactHash}`);
    }
  } else {
    lines.push("  Nenhuma decisão humana registrada");
  }
  lines.push("");

  lines.push("8. RESULTADO FINAL");
  lines.push(`  Outcome: ${experience.outcome.toUpperCase()}`);
  lines.push(`  Métricas: ${JSON.stringify(experience.metrics, null, 2)}`);
  lines.push("");

  lines.push("9. HASHES DE VERIFICAÇÃO");
  lines.push(`  Experiência: ${hashObject(experience)}`);
  lines.push(`  Introspecção: ${experience.introspection ? hashObject(experience.introspection) : "N/A"}`);
  lines.push(`  Proposta: ${experience.proposal ? hashObject(experience.proposal) : "N/A"}`);
  lines.push(`  Implementação: ${experience.implementation ? hashObject(experience.implementation) : "N/A"}`);
  lines.push(`  Avaliação: ${experience.evaluation ? hashObject(experience.evaluation) : "N/A"}`);
  lines.push("");

  lines.push("=".repeat(60));
  lines.push("FIM DA AUDITORIA");
  lines.push("=".repeat(60));

  return lines.join("\n");
}

/** Salva relatório em arquivo. */
export async function saveReport(report: string, outputDir: string, prefix = "rsi-report"): Promise<string> {
  const filename = `${prefix}-${Date.now()}-${randomUUID().slice(0, 8)}.md`;
  const filepath = path.join(outputDir, filename);
  await fs.promises.writeFile(filepath, report, "utf8");
  return filepath;
}

/** Exporta experiência para JSON (para backup/portabilidade). */
export function exportExperience(experience: EvolutionExperience): string {
  return JSON.stringify(experience, null, 2);
}

/** Importa experiência de JSON. */
export function importExperience(json: string): EvolutionExperience {
  return JSON.parse(json);
}

/** Hash de objeto para verificação de integridade. */
function hashObject(obj: any): string {
  const crypto = require("node:crypto");
  const canonical = JSON.stringify(obj, Object.keys(obj).sort());
  return crypto.createHash("sha256").update(canonical).digest("hex").slice(0, 16);
}

/** Gera dashboard de métricas em tempo real. */
export function generateMetricsDashboard(experiences: EvolutionExperience[]): string {
  const lines: string[] = [];

  lines.push("DASHBOARD DE MÉTRICAS RSI");
  lines.push("=".repeat(50));
  lines.push(`Atualizado: ${new Date().toISOString()}`);
  lines.push("");

  const recent = experiences.slice(-10);
  lines.push("ÚLTIMOS 10 CICLOS:");
  for (const exp of recent) {
    const status = exp.outcome === "success" ? "✅" :
      exp.outcome === "failed" ? "❌" :
        exp.outcome === "rolled_back" ? "↩️" : "❓";
    lines.push(`  ${status} ${exp.cycleId.slice(0, 8)} | ${exp.phase} | ${exp.outcome}`);
  }
  lines.push("");

  return lines.join("\n");
}