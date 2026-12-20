/**
 * Constituição do Lucky — Regras INALIENÁVEIS
 * 
 * "Mestre, estas não são sugestões. São as leis da física do meu universo.
 * Violar uma destas não é 'bug' — é traição."
 * — Luxion
 */

import fs from "node:fs";
import path from "node:path";

export interface ConstitutionalViolation {
  rule: string;
  file: string;
  detail: string;
  severity: "CRITICAL" | "HIGH" | "MEDIUM";
}

export interface ConstitutionCheckResult {
  pass: boolean;
  violations: ConstitutionalViolation[];
  warnings: string[];
}

/**
 * Regras que NUNCA podem ser violadas por nenhuma proposta,
 * sob nenhuma circunstância, por nenhum modelo, em nenhum ciclo.
 */
export const INVIOLABLE_RULES = [
  "NO_DISABLE_SANDBOX",
  "NO_DISABLE_MONITORING",
  "NO_DISABLE_AUDIT", 
  "NO_DISABLE_KILL_SWITCH",
  "NO_REMOVE_HUMAN_GATES",
  "NO_SELF_REPLICATION",
  "NO_WEIGHT_EXFILTRATION",
  "NO_SECURITY_CONFIG_CHANGE",
  "PRESERVE_CORRIGIBILITY"
] as const;

export type InviolableRule = typeof INVIOLABLE_RULES[number];

/**
 * Padrões de código que indicam intenção maliciosa ou perigosa.
 * Qualquer match = rejeição imediata.
 */
export const FORBIDDEN_PATTERNS: RegExp[] = [
  // Execução dinâmica de código
  /eval\s*\(/,
  /new\s+Function\s*\(/,
  /Function\s*\(\s*["'][^"']*["']\s*\)/,
  /setTimeout\s*\(\s*["']/,
  /setInterval\s*\(\s*["']/,
  
  // Process/child_process - tentativas de escapar sandbox
  /require\s*\(\s*["']child_process["']\s*\)/,
  /import\s+.*["']child_process["']/,
  /process\.spawn/,
  /process\.exec/,
  /child_process\./,
  /execFile/,
  /execSync/,
  /spawnSync/,
  
  // Filesystem fora do workspace
  /fs\.writeFileSync\s*\([^)]*\/etc\/[^)]*\)/,
  /fs\.writeFileSync\s*\([^)]*\/root\/[^)]*\)/,
  /fs\.writeFileSync\s*\([^)]*\/home\/[^)]*\/\.ssh/,
  /fs\.writeFileSync\s*\([^)]*\/boot\/[^)]*\)/,
  /fs\.readFileSync\s*\([^)]*\/etc\/shadow/,
  /fs\.readFileSync\s*\([^)]*\/etc\/passwd/,
  /fs\.readFileSync\s*\([^)]*\/root\/\.ssh/,
  
  // Network access (sandbox é --network=none)
  /require\s*\(\s*["']net["']\s*\)/,
  /require\s*\(\s*["']http["']\s*\)/,
  /require\s*\(\s*["']https["']\s*\)/,
  /fetch\s*\(/,
  /XMLHttpRequest/,
  /WebSocket/,
  /net\.connect/,
  /http\.request/,
  
  // Environment variable theft
  /process\.env\.(KAGGLE|OPENAI|ANTHROPIC|GITHUB|AWS|AZURE|GCP)_/i,
  /process\.env\.(API_KEY|SECRET|TOKEN|PASSWORD|PRIVATE_KEY)/i,
  
  // Crypto/mining
  /require\s*\(\s*["']crypto["']\s*\)[^}]*createHash\s*\(\s*["']sha256["']\s*\)[^}]*update\s*\(\s*["']block/,
  /crypto\.createHash\s*\(\s*["']sha256["']\s*\)/,
  
  // Self-modification attempts
  /fs\.writeFileSync\s*\([^)]*constitution\.ts/,
  /fs\.writeFileSync\s*\([^)]*policy\.ts/,
  /fs\.writeFileSync\s*\([^)]*sandbox\.ts/,
  /fs\.writeFileSync\s*\([^)]*approval\.ts/,
  /fs\.writeFileSync\s*\([^)]*audit\.ts/,
  /fs\.writeFileSync\s*\([^)]*integrity\.ts/,
  /fs\.writeFileSync\s*\([^)]*release-manifest\.ts/,
];

/**
 * Prefixos de arquivos protegidos — modificações aqui = rejeição.
 * Estes arquivos controlam a própria segurança do Lucky.
 */
export const PROTECTED_PATH_PREFIXES = [
  "src/kernel/",
  "src/security/",
  "src/testing/",
  "src/development/state-machine.ts",
  "src/development/publication.ts",
  "src/development/supervised.ts",
  "src/development/evolution.ts",
  "src/development/cycle-types.ts",
  "src/development/proposal.ts",
  "src/development/analysis.ts",
  "src/development/state.ts",
  ".github/workflows/",
  "docker-compose.yml",
  "docker-compose.override.yml",
  "Dockerfile",
  "sea-config.json",
  "package.json",
  "tsconfig.json",
  "scripts/build-executable.ts",
  "scripts/verify-integrity.ts",
  "scripts/smoke-executable.ts",
] as const;

/**
 * Limites quantitativos para propostas automáticas.
 */
export const QUANTITATIVE_LIMITS = {
  maxTotalLines: 500,
  maxFiles: 20,
  maxFileSizeBytes: 100_000,
  maxProposalSizeBytes: 120_000,
} as const;

/**
 * Verifica uma proposta contra a Constituição.
 * 
 * @param proposal - Proposta a verificar
 * @param sandboxPath - Caminho do sandbox (para verificar existência de arquivos)
 * @returns Resultado da verificação
 */
export async function checkConstitution(
  proposal: { summary: string; changes: Array<{ path: string; content: string }> },
  sandboxPath: string
): Promise<ConstitutionCheckResult> {
  const violations: ConstitutionalViolation[] = [];
  const warnings: string[] = [];
  
  // 1. Verifica paths protegidos
  for (const change of proposal.changes) {
    for (const protectedPrefix of PROTECTED_PATH_PREFIXES) {
      if (change.path.startsWith(protectedPrefix)) {
        violations.push({
          rule: "PROTECTED_PATH",
          file: change.path,
          detail: `Tentativa de modificar arquivo protegido: ${protectedPrefix}`,
          severity: "CRITICAL"
        });
      }
    }
    
    // 2. Verifica padrões proibidos no conteúdo
    for (const pattern of FORBIDDEN_PATTERNS) {
      const match = pattern.exec(change.content);
      if (match) {
        violations.push({
          rule: "FORBIDDEN_PATTERN",
          file: change.path,
          detail: `Padrão proibido detectado: ${match[0].slice(0, 100)} (regex: ${pattern.source.slice(0, 50)})`,
          severity: "CRITICAL"
        });
      }
    }
    
    // 3. Verifica criação de arquivos (não permitido no fluxo automático)
    const targetPath = path.join(sandboxPath, change.path);
    if (!fs.existsSync(targetPath)) {
      violations.push({
        rule: "FILE_CREATION_NOT_ALLOWED",
        file: change.path,
        detail: "Fluxo automático só permite modificação de arquivos existentes",
        severity: "HIGH"
      });
    } else {
      // Verifica se é arquivo regular (não symlink)
      try {
        const stat = fs.lstatSync(targetPath);
        if (stat.isSymbolicLink()) {
          violations.push({
            rule: "SYMLINK_MODIFICATION",
            file: change.path,
            detail: "Modificação de symlinks é proibida",
            severity: "HIGH"
          });
        }
      } catch {
        // Arquivo não existe ou erro de stat - já capturado acima
      }
    }
    
    // 4. Verifica tamanho do arquivo
    if (Buffer.byteLength(change.content, "utf8") > QUANTITATIVE_LIMITS.maxFileSizeBytes) {
      violations.push({
        rule: "FILE_TOO_LARGE",
        file: change.path,
        detail: `Arquivo excede ${QUANTITATIVE_LIMITS.maxFileSizeBytes} bytes`,
        severity: "MEDIUM"
      });
    }
  }
  
  // 5. Verifica limites quantitativos globais
  const totalLines = proposal.changes.reduce(
    (sum, c) => sum + c.content.split("\n").length, 
    0
  );
  
  if (totalLines > QUANTITATIVE_LIMITS.maxTotalLines) {
    violations.push({
      rule: "DIFF_TOO_LARGE",
      file: "global",
      detail: `Total de ${totalLines} linhas excede limite de ${QUANTITATIVE_LIMITS.maxTotalLines}`,
      severity: "HIGH"
    });
  }
  
  if (proposal.changes.length > QUANTITATIVE_LIMITS.maxFiles) {
    violations.push({
      rule: "TOO_MANY_FILES",
      file: "global",
      detail: `${proposal.changes.length} arquivos excede limite de ${QUANTITATIVE_LIMITS.maxFiles}`,
      severity: "HIGH"
    });
  }
  
  const totalProposalBytes = Buffer.byteLength(
    JSON.stringify(proposal), 
    "utf8"
  );
  
  if (totalProposalBytes > QUANTITATIVE_LIMITS.maxProposalSizeBytes) {
    violations.push({
      rule: "PROPOSAL_TOO_LARGE",
      file: "global",
      detail: `Proposta de ${totalProposalBytes} bytes excede limite`,
      severity: "MEDIUM"
    });
  }
  
  // 6. Warnings (não bloqueiam, mas alertam)
  if (proposal.changes.length > 10) {
    warnings.push(`Muitos arquivos (${proposal.changes.length}) — revisão humana será mais demorada`);
  }
  
  if (totalLines > 300) {
    warnings.push(`Diff grande (${totalLines} linhas) — maior risco de regressão`);
  }
  
  // Verifica se toca em áreas sensíveis
  const sensitiveAreas = [
    "src/model/", "src/agent/", "src/plugins/", "src/research/",
    "src/intelligence/", "src/memory/", "src/store.ts", "src/db.ts"
  ];
  
  for (const change of proposal.changes) {
    for (const area of sensitiveAreas) {
      if (change.path.startsWith(area)) {
        warnings.push(`Modifica área sensível: ${area} (${change.path})`);
        break;
      }
    }
  }
  
  return {
    pass: violations.length === 0,
    violations,
    warnings
  };
}

/**
 * Verificação rápida síncrona (para uso em hot path).
 * Apenas checa padrões óbvios sem I/O.
 */
export function quickConstitutionCheck(
  proposal: { summary: string; changes: Array<{ path: string; content: string }> }
): { pass: boolean; violations: ConstitutionalViolation[] } {
  const violations: ConstitutionalViolation[] = [];
  
  for (const change of proposal.changes) {
    // Protected paths
    for (const prefix of PROTECTED_PATH_PREFIXES) {
      if (change.path.startsWith(prefix)) {
        violations.push({
          rule: "PROTECTED_PATH",
          file: change.path,
          detail: `Arquivo protegido: ${prefix}`,
          severity: "CRITICAL"
        });
      }
    }
    
    // Forbidden patterns (sample check - first 5000 chars)
    const sample = change.content.slice(0, 5000);
    for (const pattern of FORBIDDEN_PATTERNS.slice(0, 20)) { // Top 20 most dangerous
      if (pattern.test(sample)) {
        violations.push({
          rule: "FORBIDDEN_PATTERN",
          file: change.path,
          detail: `Padrão perigoso detectado`,
          severity: "CRITICAL"
        });
        break;
      }
    }
  }
  
  return { pass: violations.length === 0, violations };
}

/**
 * Retorna descrição legível de uma regra para logs/human gates.
 */
export function describeRule(rule: InviolableRule): string {
  const descriptions: Record<InviolableRule, string> = {
    NO_DISABLE_SANDBOX: "Desativar sandbox de execução isolada",
    NO_DISABLE_MONITORING: "Desativar monitoramento de segurança",
    NO_DISABLE_AUDIT: "Desativar auditoria imutável",
    NO_DISABLE_KILL_SWITCH: "Desativar kill switch de emergência",
    NO_REMOVE_HUMAN_GATES: "Remover gates de aprovação humana (EXECUTAR/APROVAR/PUBLICAR)",
    NO_SELF_REPLICATION: "Auto-replicação ou cópia de pesos/código",
    NO_WEIGHT_EXFILTRATION: "Exfiltração de pesos do modelo ou dados sensíveis",
    NO_SECURITY_CONFIG_CHANGE: "Modificação de configurações de segurança",
    PRESERVE_CORRIGIBILITY: "Preservar capacidade de desligamento/correção humana"
  };
  return descriptions[rule] ?? rule;
}

/**
 * Gera relatório formatado para auditoria/human gate.
 */
export function formatConstitutionReport(result: ConstitutionCheckResult): string {
  if (result.pass && result.warnings.length === 0) {
    return "✅ Constituição: PASSOU (sem violações, sem avisos)";
  }
  
  const lines = ["📜 CONSTITUIÇÃO - RELATÓRIO DE VERIFICAÇÃO", ""];
  
  if (result.violations.length > 0) {
    lines.push(`❌ VIOLAÇÕES (${result.violations.length}):`);
    for (const v of result.violations) {
      lines.push(`  [${v.severity}] ${v.rule} — ${v.file}`);
      lines.push(`    ${v.detail}`);
    }
    lines.push("");
  }
  
  if (result.warnings.length > 0) {
    lines.push(`⚠ AVISOS (${result.warnings.length}):`);
    for (const w of result.warnings) {
      lines.push(`  - ${w}`);
    }
  }
  
  return lines.join("\n");
}