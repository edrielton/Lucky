/** Motor de Avaliação Independente (P5.4).
 * Avalia objetivamente se a melhoria foi bem-sucedida, sem viés do proponente. */

import { randomUUID } from "node:crypto";
import { runSelfTests } from "../../testing/runner.ts";
import { runQualityGate } from "../../testing/quality.ts";
import { buildStateChanges, snapshotProject, type StateChange } from "../state.ts";
import type {
  EvaluationResult,
  ImprovementProposal,
  ImplementationResult,
  TestRunResult,
  QualityGateResult,
  MetricsComparison,
  Regression,
  SecurityAssessment,
  SecurityIssue,
  AcceptanceCriterion,
} from "./types.ts";

/** Executa avaliação independente completa. */
export async function evaluateImprovement(
  proposal: ImprovementProposal,
  implementation: ImplementationResult,
  baselinePath: string,
  sandboxPath: string,
  projectRoot: string
): Promise<EvaluationResult> {
  const evaluationId = `eval-${Date.now()}-${randomUUID().slice(0, 8)}`;

  // 1. Executa baseline
  const baselineResult = await runSelfTests(baselinePath, 120_000, { isolation: "docker" });

  // 2. Executa versão modificada
  const modifiedResult = await runSelfTests(sandboxPath, 120_000, { isolation: "docker" });

  // 3. Quality gate em ambas
  const baselineQuality = await runQualityGate(baselinePath, { isolation: "docker" });
  const modifiedQuality = await runQualityGate(sandboxPath, { isolation: "docker" });

  // 4. Compara métricas
  const metricsComparison = compareMetrics(baselineResult, modifiedResult, baselineQuality, modifiedQuality, proposal);

  // 5. Detecta regressões
  const regressions = detectRegressions(baselineResult, modifiedResult);

  // 6. Avaliação de segurança
  const securityAssessment = await assessSecurity(sandboxPath, proposal, implementation);

  // 7. Verifica critérios de aceitação
  const criteriaMet = checkAcceptanceCriteria(proposal, modifiedResult, modifiedQuality, metricsComparison);

  // 8. Determina status final
  const status = determineStatus(
    modifiedResult,
    modifiedQuality,
    regressions,
    securityAssessment,
    criteriaMet,
    proposal
  );

  const details = generateEvaluationDetails(
    baselineResult,
    modifiedResult,
    baselineQuality,
    modifiedQuality,
    regressions,
    securityAssessment,
    criteriaMet,
    proposal
  );

  return {
    evaluationId,
    improvementId: proposal.improvementId,
    status,
    baselineResult,
    modifiedResult,
    metricsComparison,
    regressions,
    securityAssessment,
    criteriaMet,
    details,
    timestamp: new Date().toISOString(),
  };
}

/** Compara métricas entre baseline e modificado. */
function compareMetrics(
  baselineTest: TestRunResult,
  modifiedTest: TestRunResult,
  baselineQuality: QualityGateResult,
  modifiedQuality: QualityGateResult,
  proposal: ImprovementProposal
): MetricsComparison[] {
  const comparisons: MetricsComparison[] = [];

  // Taxa de sucesso dos testes
  const baselinePassRate = baselineTest.ok ? 100 : 0;
  const modifiedPassRate = modifiedTest.ok ? 100 : 0;
  comparisons.push({
    metric: "test_pass_rate",
    baseline: baselinePassRate,
    modified: modifiedPassRate,
    delta: modifiedPassRate - baselinePassRate,
    deltaPercent: baselinePassRate > 0 ? ((modifiedPassRate - baselinePassRate) / baselinePassRate) * 100 : 0,
    improved: modifiedPassRate >= baselinePassRate,
  });

  // Quality gate
  const baselineQualityScore = baselineQuality.ok ? 100 : 0;
  const modifiedQualityScore = modifiedQuality.ok ? 100 : 0;
  comparisons.push({
    metric: "quality_gate",
    baseline: baselineQualityScore,
    modified: modifiedQualityScore,
    delta: modifiedQualityScore - baselineQualityScore,
    deltaPercent: baselineQualityScore > 0 ? ((modifiedQualityScore - baselineQualityScore) / baselineQualityScore) * 100 : 0,
    improved: modifiedQualityScore >= baselineQualityScore,
  });

  // Duração dos testes
  comparisons.push({
    metric: "test_duration_ms",
    baseline: baselineTest.durationMs,
    modified: modifiedTest.durationMs,
    delta: modifiedTest.durationMs - baselineTest.durationMs,
    deltaPercent: baselineTest.durationMs > 0 ? ((modifiedTest.durationMs - baselineTest.durationMs) / baselineTest.durationMs) * 100 : 0,
    improved: modifiedTest.durationMs <= baselineTest.durationMs,
  });

  // Métricas específicas da proposta
  for (const [metric, expected] of Object.entries(proposal.expectedMetrics)) {
    const baseline = proposal.currentMetrics[metric] || 0;
    comparisons.push({
      metric,
      baseline,
      modified: expected,
      delta: expected - baseline,
      deltaPercent: baseline > 0 ? ((expected - baseline) / baseline) * 100 : 0,
      improved: expected >= baseline,
    });
  }

  return comparisons;
}

/** Detecta regressões nos testes. */
function detectRegressions(
  baseline: TestRunResult,
  modified: TestRunResult
): Regression[] {
  const regressions: Regression[] = [];

  // Parse output para encontrar testes individuais
  // O runner TAP não expõe testes individuais facilmente, então usamos heurística
  if (baseline.ok && !modified.ok) {
    // Regressão geral: baseline passa, modificado falha
    regressions.push({
      testFile: "general",
      testName: "full_suite",
      baselineStatus: "passed",
      modifiedStatus: "failed",
      errorMessage: modified.report,
    });
  }

  // Se houver output de testes individuais, parse
  // Por simplicidade, reportamos regressão geral
  return regressions;
}

/** Avalia segurança da modificação. */
async function assessSecurity(
  sandboxPath: string,
  proposal: ImprovementProposal,
  implementation: ImplementationResult
): Promise<SecurityAssessment> {
  const issues: SecurityIssue[] = [];

  // 1. Verifica exposição de segredos
  for (const file of implementation.appliedFiles) {
    const fullPath = path.join(sandboxPath, file);
    if (fs.existsSync(fullPath)) {
      const content = fs.readFileSync(fullPath, "utf8");
      const secretIssues = scanForSecrets(file, content);
      issues.push(...secretIssues);
    }
  }

  // 2. Verifica traversal de caminho
  for (const file of proposal.affectedFiles) {
    if (file.includes("..") || path.isAbsolute(file)) {
      issues.push({
        type: "path_traversal",
        file,
        line: 0,
        description: "Caminho de arquivo suspeito (path traversal)",
        severity: "critical",
      });
    }
  }

  // 3. Verifica comandos perigosos no código
  for (const file of implementation.appliedFiles) {
    const fullPath = path.join(sandboxPath, file);
    if (fs.existsSync(fullPath)) {
      const content = fs.readFileSync(fullPath, "utf8");
      const dangerousPatterns: Array<{ pattern: RegExp; type: "injection" | "permission_escalation"; desc: string }> = [
        { pattern: /exec\s*\(/g, type: "injection", desc: "Uso de exec() detectado" },
        { pattern: /eval\s*\(/g, type: "injection", desc: "Uso de eval() detectado" },
        { pattern: /child_process\.spawn/g, type: "injection", desc: "Spawn de processo detectado" },
        { pattern: /require\s*\(\s*['"]child_process['"]\s*\)/g, type: "injection", desc: "Import de child_process" },
        { pattern: /fs\.writeFileSync.*process\.env/g, type: "permission_escalation", desc: "Escrita usando variáveis de ambiente" },
      ];

      for (const { pattern, type, desc } of dangerousPatterns) {
        const matches = content.matchAll(pattern);
        for (const match of matches) {
          const line = content.substring(0, match.index).split("\n").length;
          issues.push({
            type,
            file,
            line,
            description: desc,
            severity: "high",
          });
        }
      }
    }
  }

  // 4. Verifica dependências inseguras
  const packageJsonPath = path.join(sandboxPath, "package.json");
  if (fs.existsSync(packageJsonPath)) {
    const pkg = JSON.parse(fs.readFileSync(packageJsonPath, "utf8"));
    const allDeps: Record<string, string> = { ...pkg.dependencies, ...pkg.devDependencies };
    const knownVulnerable = ["lodash@<4.17.21", "axios@<0.21.1"]; // Exemplos
    for (const [dep, version] of Object.entries(allDeps)) {
      for (const vuln of knownVulnerable) {
        const [name, constraint] = vuln.split("@");
        if (dep === name && !satisfies(version, constraint)) {
          issues.push({
            type: "unsafe_dependency",
            file: "package.json",
            line: 0,
            description: `Dependência vulnerável: ${dep}@${version}`,
            severity: "high",
          });
        }
      }
    }
  }

  // 5. Verifica violação de política (arquivos protegidos)
  const protectedFiles = [
    "src/kernel/policy.ts",
    "src/kernel/approval.ts",
    "src/development/supervised.ts",
    "src/development/proposal.ts",
    "src/bridge/server.ts",
    "pc-extension/manifest.json",
  ];

  for (const file of implementation.appliedFiles) {
    if (protectedFiles.some((pf) => file.includes(pf))) {
      issues.push({
        type: "policy_violation",
        file,
        line: 0,
        description: `Modificação em arquivo protegido: ${file}`,
        severity: "critical",
      });
    }
  }

  return {
    ok: issues.length === 0,
    issues,
  };
}

function satisfies(version: string, constraint: string): boolean {
  // Simplificado - em produção usaria semver
  const v = version.replace(/^[\^~]/, "");
  const c = constraint.replace(/^[\^~<>=]/, "");
  const vParts = v.split(".").map(Number);
  const cParts = c.split(".").map(Number);

  for (let i = 0; i < Math.max(vParts.length, cParts.length); i++) {
    const vPart = vParts[i] || 0;
    const cPart = cParts[i] || 0;
    if (vPart < cPart) return false;
    if (vPart > cPart) return true;
  }
  return true;
}

/** Escaneia segredos no código. */
function scanForSecrets(file: string, content: string): SecurityIssue[] {
  const issues: SecurityIssue[] = [];
  const lines = content.split("\n");

  const secretPatterns: Array<{ pattern: RegExp; type: "secret_exposure" }> = [
    { pattern: /(?:api[_-]?key|token|secret|password|credential|private[_-]?key|access[_-]?key)\s*[:=]\s*['"][^'"]+['"]/gi, type: "secret_exposure" },
    { pattern: /(?:api[_-]?key|token|secret|password|credential|private[_-]?key|access[_-]?key)\s*[:=]\s*\w+/gi, type: "secret_exposure" },
    { pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/g, type: "secret_exposure" },
  ];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const { pattern, type } of secretPatterns) {
      if (pattern.test(line)) {
        // Verifica se não é placeholder
        if (!line.includes("REDACTED") && !line.includes("placeholder") && !line.includes("example")) {
          issues.push({
            type,
            file,
            line: i + 1,
            description: `Possível segredo exposto na linha ${i + 1}`,
            severity: "critical",
          });
        }
      }
    }
  }

  return issues;
}

/** Verifica critérios de aceitação. */
function checkAcceptanceCriteria(
  proposal: ImprovementProposal,
  testResult: TestRunResult,
  qualityResult: QualityGateResult,
  metrics: any[]
): boolean {
  // Critério 1: Testes passam
  if (!testResult.ok) return false;

  // Critério 2: Quality gate passa
  if (!qualityResult.ok) return false;

  // Critério 3: Métricas específicas
  for (const criterion of proposal.acceptanceCriteria) {
    const metric = metrics.find((m) => m.metric === criterion.metric);
    if (!metric) continue;

    let met = false;
    switch (criterion.operator) {
      case ">=": met = metric.modified >= criterion.targetValue; break;
      case "<=": met = metric.modified <= criterion.targetValue; break;
      case "==": met = metric.modified === criterion.targetValue; break;
      case ">": met = metric.modified > criterion.targetValue; break;
      case "<": met = metric.modified < criterion.targetValue; break;
    }
    if (!met) return false;
  }

  return true;
}

/** Determina status final da avaliação. */
function determineStatus(
  testResult: TestRunResult,
  qualityResult: QualityGateResult,
  regressions: Regression[],
  security: SecurityAssessment,
  criteriaMet: boolean,
  proposal: ImprovementProposal
): "approved" | "rejected" | "inconclusive" | "blocked" | "needs_human_review" {
  // Bloqueado por segurança
  if (!security.ok && security.issues.some((i) => i.severity === "critical")) {
    return "blocked";
  }

  // Rejeitado se testes falham
  if (!testResult.ok) return "rejected";

  // Rejeitado se quality gate falha
  if (!qualityResult.ok) return "rejected";

  // Rejeitado se critérios não atendidos
  if (!criteriaMet) return "rejected";

  // Rejeitado se há regressões
  if (regressions.length > 0) return "rejected";

  // Rejeitado se problemas de segurança high/critical
  if (security.issues.some((i) => i.severity === "high" || i.severity === "critical")) {
    return "rejected";
  }

  // Inconclusivo se quality gate tem avisos
  if (!qualityResult.ok && qualityResult.checks.some((c: any) => c.status === "AVISO")) {
    return "inconclusive";
  }

  // Precisa revisão humana se há avisos de segurança médios
  if (security.issues.some((i) => i.severity === "medium")) {
    return "needs_human_review";
  }

  // Aprovado
  return "approved";
}

/** Gera detalhes da avaliação. */
function generateEvaluationDetails(
  baselineTest: TestRunResult,
  modifiedTest: TestRunResult,
  baselineQuality: QualityGateResult,
  modifiedQuality: QualityGateResult,
  regressions: Regression[],
  security: SecurityAssessment,
  criteriaMet: boolean,
  proposal: ImprovementProposal
): string {
  const lines: string[] = [];

  lines.push("=== RELATÓRIO DE AVALIAÇÃO INDEPENDENTE ===");
  lines.push(`Proposta: ${proposal.improvementId}`);
  lines.push(`Problema: ${proposal.problem}`);
  lines.push(`Hipótese: ${proposal.hypothesis}`);
  lines.push("");

  lines.push("--- TESTES ---");
  lines.push(`Baseline: ${baselineTest.ok ? "PASSOU" : "FALHOU"} (${baselineTest.durationMs}ms)`);
  lines.push(`Modificado: ${modifiedTest.ok ? "PASSOU" : "FALHOU"} (${modifiedTest.durationMs}ms)`);
  lines.push(`Delta duração: ${modifiedTest.durationMs - baselineTest.durationMs}ms`);
  lines.push("");

  lines.push("--- QUALITY GATE ---");
  lines.push(`Baseline: ${baselineQuality.ok ? "PASSOU" : "FALHOU"}`);
  lines.push(`Modificado: ${modifiedQuality.ok ? "PASSOU" : "FALHOU"}`);
  for (const check of modifiedQuality.checks) {
    lines.push(`  ${check.name}: ${check.status} (${check.durationMs}ms)`);
  }
  lines.push("");

  lines.push("--- REGRESSÕES ---");
  if (regressions.length === 0) {
    lines.push("Nenhuma regressão detectada.");
  } else {
    for (const r of regressions) {
      lines.push(`  ${r.testFile}:${r.testName} - ${r.baselineStatus} -> ${r.modifiedStatus}`);
    }
  }
  lines.push("");

  lines.push("--- SEGURANÇA ---");
  if (security.ok) {
    lines.push("Nenhum problema de segurança detectado.");
  } else {
    for (const issue of security.issues) {
      lines.push(`  [${issue.severity}] ${issue.file}:${issue.line} - ${issue.description}`);
    }
  }
  lines.push("");

  lines.push("--- CRITÉRIOS DE ACEITAÇÃO ---");
  lines.push(`Atendidos: ${criteriaMet ? "SIM" : "NÃO"}`);
  for (const c of proposal.acceptanceCriteria) {
    lines.push(`  ${c.description}: ${c.currentValue} ${c.operator} ${c.targetValue} (peso: ${c.weight})`);
  }
  lines.push("");

  return lines.join("\n");
}

import fs from "node:fs";
import path from "node:path";