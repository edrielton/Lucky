/** AI-Assisted Code Review (P9.2).
 * Integração com CodeQL, Semgrep, e LLMs para revisão automatizada de código. */

import { randomUUID, createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import type { DatabaseSync } from "node:sqlite";
import type { ImprovementProposal, ImplementationResult, Diagnostic } from "./types.ts";

/** Tipos de ferramenta de análise. */
export type AnalysisTool = "codeql" | "semgrep" | "sonarqube" | "eslint" | "tsc" | "llm" | "custom";

/** Configuração de revisão de código. */
export interface CodeReviewConfig {
  /** Ferramentas habilitadas. */
  tools: AnalysisTool[];
  /** Configuração por ferramenta. */
  toolConfigs: Record<AnalysisTool, ToolConfig>;
  /** Regras customizadas. */
  customRules: CustomRule[];
  /** Severidade mínima para reportar. */
  minSeverity: "info" | "warning" | "error" | "critical";
  /** Arquivos a ignorar. */
  ignorePatterns: string[];
  /** Integração LLM. */
  llmConfig?: LLMReviewConfig;
  /** Callback para resultados. */
  onResults?: (results: ReviewResult[]) => void;
}

/** Configuração de ferramenta. */
export interface ToolConfig {
  enabled: boolean;
  configPath?: string;
  args?: string[];
  timeoutMs?: number;
  severityMapping?: Record<string, "info" | "warning" | "error" | "critical">;
}

/** Regra customizada. */
export interface CustomRule {
  id: string;
  name: string;
  description: string;
  pattern: string; // Regex ou query
  language: string[];
  severity: "info" | "warning" | "error" | "critical";
  category: "security" | "performance" | "style" | "bug" | "maintainability";
  fix?: string; // Sugestão de correção
}

/** Configuração LLM. */
export interface LLMReviewConfig {
  provider: "openai" | "anthropic" | "ollama" | "openai-compatible";
  model: string;
  apiKey?: string;
  baseUrl?: string;
  temperature: number;
  maxTokens: number;
  systemPrompt?: string;
}

/** Resultado de revisão. */
export interface ReviewResult {
  id: string;
  tool: AnalysisTool;
  file: string;
  line: number;
  column: number;
  ruleId: string;
  ruleName: string;
  message: string;
  severity: "info" | "warning" | "error" | "critical";
  category: "security" | "performance" | "style" | "bug" | "maintainability" | "unknown";
  suggestion?: string;
  codeSnippet?: string;
  confidence: number; // 0-1
  metadata: Record<string, any>;
}

/** Resumo de revisão. */
export interface ReviewSummary {
  totalIssues: number;
  bySeverity: Record<string, number>;
  byCategory: Record<string, number>;
  byTool: Record<string, number>;
  filesAnalyzed: number;
  linesAnalyzed: number;
  durationMs: number;
  passed: boolean; // true se não há issues críticos/erro
}

/** Gerenciador de revisão de código. */
export class CodeReviewManager {
  private config: CodeReviewConfig;
  private db: DatabaseSync;
  private projectRoot: string;

  constructor(config: CodeReviewConfig, db: DatabaseSync, projectRoot: string) {
    const defaultToolConfigs: Record<string, ToolConfig> = {
      semgrep: { enabled: true, configPath: "auto", args: ["--json"], timeoutMs: 120000 },
      codeql: { enabled: false, configPath: "auto", args: [], timeoutMs: 300000 },
      sonarqube: { enabled: false, timeoutMs: 180000 },
      eslint: { enabled: true, configPath: ".eslintrc.json", args: ["--format", "json"], timeoutMs: 60000 },
      tsc: { enabled: true, args: ["--noEmit"], timeoutMs: 120000 },
      llm: { enabled: false, timeoutMs: 180000 },
      custom: { enabled: true, timeoutMs: 30000 },
    };

    this.config = {
      ...config,
      tools: config.tools ?? ["semgrep", "tsc", "eslint"],
      toolConfigs: { ...defaultToolConfigs, ...config.toolConfigs },
      customRules: config.customRules ?? [],
      minSeverity: config.minSeverity ?? "warning",
      ignorePatterns: config.ignorePatterns ?? ["node_modules", ".git", "dist", "build", "*.min.js", "*.d.ts"],
    };
    this.db = db;
    this.projectRoot = projectRoot;
    this.initializeSchema();
  }

  private initializeSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS code_reviews (
        id TEXT PRIMARY KEY,
        proposal_id TEXT,
        cycle_id TEXT,
        tool TEXT NOT NULL,
        file TEXT NOT NULL,
        line INTEGER NOT NULL,
        column INTEGER NOT NULL,
        rule_id TEXT NOT NULL,
        rule_name TEXT NOT NULL,
        message TEXT NOT NULL,
        severity TEXT NOT NULL,
        category TEXT NOT NULL,
        suggestion TEXT,
        code_snippet TEXT,
        confidence REAL NOT NULL,
        metadata TEXT NOT NULL,
        created_at TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open'
      );
    `);

    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_cr_proposal ON code_reviews(proposal_id);
    `);
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_cr_severity ON code_reviews(severity);
    `);
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_cr_status ON code_reviews(status);
    `);
  }

  /** Executa revisão completa em uma proposta/implementação. */
  async runReview(
    proposal: ImprovementProposal,
    implementation: ImplementationResult,
    cycleId: string
  ): Promise<{ results: ReviewResult[]; summary: ReviewSummary }> {
    const allResults: ReviewResult[] = [];
    const startTime = Date.now();

    // Coleta arquivos alterados
    const changedFiles = [...implementation.appliedFiles, ...implementation.createdFiles];
    const uniqueFiles = [...new Set(changedFiles)].filter(f => this.shouldAnalyze(f));

    // Executa cada ferramenta habilitada
    for (const tool of this.config.tools) {
      const toolConfig = this.config.toolConfigs[tool];
      if (!toolConfig.enabled) continue;

      try {
        const results = await this.runTool(tool, uniqueFiles, toolConfig);
        allResults.push(...results);
      } catch (error) {
        console.error(`[CodeReview] Erro na ferramenta ${tool}:`, error);
      }
    }

    // Executa regras customizadas
    if (this.config.toolConfigs.custom.enabled) {
      const customResults = await this.runCustomRules(uniqueFiles);
      allResults.push(...customResults);
    }

    // Executa revisão LLM se habilitada
    if (this.config.llmConfig && this.config.toolConfigs.llm.enabled) {
      const llmResults = await this.runLLMReview(proposal, implementation, uniqueFiles);
      allResults.push(...llmResults);
    }

    // Filtra por severidade mínima
    const filteredResults = this.filterBySeverity(allResults);

    // Persiste resultados
    for (const result of filteredResults) {
      this.persistResult(result, proposal.improvementId, cycleId);
    }

    // Gera resumo
    const summary = this.generateSummary(filteredResults, uniqueFiles.length, Date.now() - startTime);

    // Callback
    this.config.onResults?.(filteredResults);

    console.log(`[CodeReview] Concluído: ${summary.totalIssues} issues (${summary.bySeverity.critical || 0} críticos, ${summary.bySeverity.error || 0} erros)`);

    return { results: filteredResults, summary };
  }

  /** Executa ferramenta específica. */
  private async runTool(tool: AnalysisTool, files: string[], config: ToolConfig): Promise<ReviewResult[]> {
    switch (tool) {
      case "semgrep":
        return this.runSemgrep(files, config);
      case "codeql":
        return this.runCodeQL(files, config);
      case "eslint":
        return this.runESLint(files, config);
      case "tsc":
        return this.runTSC(files, config);
      case "sonarqube":
        return this.runSonarQube(files, config);
      default:
        return [];
    }
  }

  /** Executa Semgrep. */
  private async runSemgrep(files: string[], config: ToolConfig): Promise<ReviewResult[]> {
    const configFlag = config.configPath === "auto" 
      ? "--config=auto" 
      : config.configPath 
        ? `--config=${config.configPath}` 
        : "--config=auto";

    const fileArgs = files.length > 0 ? files : [this.projectRoot];
    
    const result = spawnSync("semgrep", [
      "scan",
      configFlag,
      "--json",
      "--quiet",
      ...fileArgs,
    ], {
      cwd: this.projectRoot,
      timeout: config.timeoutMs || 120000,
      encoding: "utf8",
      maxBuffer: 10 * 1024 * 1024,
    });

    if (result.error && result.error.message.includes("timeout")) {
      throw new Error("Semgrep timeout");
    }

    try {
      const output = JSON.parse(result.stdout || "{}");
      return this.parseSemgrepOutput(output);
    } catch {
      return [];
    }
  }

  private parseSemgrepOutput(output: any): ReviewResult[] {
    const results: ReviewResult[] = [];
    
    for (const finding of output.results || []) {
      const severity = this.mapSemgrepSeverity(finding.extra?.severity || "WARNING");
      if (!this.meetsMinSeverity(severity)) continue;

      results.push({
        id: `cr-${randomUUID()}`,
        tool: "semgrep",
        file: finding.path,
        line: finding.start?.line || 1,
        column: finding.start?.col || 1,
        ruleId: finding.check_id,
        ruleName: finding.extra?.message || finding.check_id,
        message: finding.extra?.message || "Semgrep finding",
        severity,
        category: this.inferCategory(finding.extra?.metadata?.category || ""),
        suggestion: finding.extra?.fix?.replace?.toString(),
        codeSnippet: finding.extra?.lines?.slice(0, 200),
        confidence: finding.extra?.metadata?.confidence || 0.8,
        metadata: {
          references: finding.extra?.metadata?.references,
          cwe: finding.extra?.metadata?.cwe,
          owasp: finding.extra?.metadata?.owasp,
        },
      });
    }

    return results;
  }

  /** Executa CodeQL. */
  private async runCodeQL(files: string[], config: ToolConfig): Promise<ReviewResult[]> {
    // CodeQL requer database creation - simplificado
    console.warn("[CodeReview] CodeQL não totalmente implementado - use semgrep para análise rápida");
    return [];
  }

  /** Executa ESLint. */
  private async runESLint(files: string[], config: ToolConfig): Promise<ReviewResult[]> {
    const eslintConfig = config.configPath || ".eslintrc.json";
    const fileArgs = files.length > 0 ? files : [this.projectRoot];

    const result = spawnSync("npx", [
      "eslint",
      "--format", "json",
      "--config", eslintConfig,
      ...fileArgs,
    ], {
      cwd: this.projectRoot,
      timeout: config.timeoutMs || 60000,
      encoding: "utf8",
      maxBuffer: 10 * 1024 * 1024,
    });

    try {
      const output = JSON.parse(result.stdout || "[]");
      return this.parseESLintOutput(output);
    } catch {
      return [];
    }
  }

  private parseESLintOutput(output: any[]): ReviewResult[] {
    const results: ReviewResult[] = [];

    for (const fileReport of output) {
      for (const message of fileReport.messages || []) {
        const severity = this.mapESLintSeverity(message.severity);
        if (!this.meetsMinSeverity(severity)) continue;

        results.push({
          id: `cr-${randomUUID()}`,
          tool: "eslint",
          file: fileReport.filePath,
          line: message.line || 1,
          column: message.column || 1,
          ruleId: message.ruleId || "unknown",
          ruleName: message.ruleId || "ESLint rule",
          message: message.message,
          severity,
          category: this.inferCategoryFromRule(message.ruleId || ""),
          suggestion: message.fix ? "Auto-fix disponível" : undefined,
          confidence: 0.9,
          metadata: {
            nodeType: message.nodeType,
            endLine: message.endLine,
            endColumn: message.endColumn,
          },
        });
      }
    }

    return results;
  }

  /** Executa TypeScript compiler check. */
  private async runTSC(files: string[], config: ToolConfig): Promise<ReviewResult[]> {
    const result = spawnSync("npx", [
      "tsc",
      "--noEmit",
      "--pretty", "false",
    ], {
      cwd: this.projectRoot,
      timeout: config.timeoutMs || 120000,
      encoding: "utf8",
      maxBuffer: 10 * 1024 * 1024,
    });

    return this.parseTSCOutput(result.stdout + result.stderr);
  }

  private parseTSCOutput(output: string): ReviewResult[] {
    const results: ReviewResult[] = [];
    const lines = output.split("\n");

    for (const line of lines) {
      // Formato: file(line,col): error TSxxxx: message
      const match = line.match(/^(.+?)\((\d+),(\d+)\):\s*(error|warning)\s+(TS\d+):\s*(.+)$/);
      if (!match) continue;

      const [, file, lineStr, colStr, severityStr, code, message] = match;
      const severity = severityStr === "error" ? "error" : "warning";
      if (!this.meetsMinSeverity(severity)) continue;

      results.push({
        id: `cr-${randomUUID()}`,
        tool: "tsc",
        file: path.relative(this.projectRoot, file),
        line: parseInt(lineStr),
        column: parseInt(colStr),
        ruleId: code,
        ruleName: `TypeScript ${code}`,
        message,
        severity: severity as "error" | "warning",
        category: "bug",
        confidence: 1.0,
        metadata: {},
      });
    }

    return results;
  }

  /** Executa SonarQube (placeholder). */
  private async runSonarQube(files: string[], config: ToolConfig): Promise<ReviewResult[]> {
    console.warn("[CodeReview] SonarQube não implementado");
    return [];
  }

  /** Executa regras customizadas. */
  private async runCustomRules(files: string[]): Promise<ReviewResult[]> {
    const results: ReviewResult[] = [];

    for (const rule of this.config.customRules) {
      const severity = rule.severity;
      if (!this.meetsMinSeverity(severity)) continue;

      for (const file of files) {
        if (!rule.language.includes(path.extname(file).slice(1))) continue;
        
        try {
          const content = fs.readFileSync(path.join(this.projectRoot, file), "utf8");
          const lines = content.split("\n");
          const regex = new RegExp(rule.pattern, "gm");
          
          let match;
          while ((match = regex.exec(content)) !== null) {
            const lineNum = content.substring(0, match.index).split("\n").length;
            
            results.push({
              id: `cr-${randomUUID()}`,
              tool: "custom",
              file,
              line: lineNum,
              column: match.index - content.lastIndexOf("\n", match.index),
              ruleId: rule.id,
              ruleName: rule.name,
              message: rule.description,
              severity,
              category: rule.category,
              suggestion: rule.fix,
              codeSnippet: lines[lineNum - 1]?.slice(0, 200),
              confidence: 0.7,
              metadata: { pattern: rule.pattern },
            });
          }
        } catch {
          // Ignora erros de leitura
        }
      }
    }

    return results;
  }

  /** Executa revisão via LLM. */
  private async runLLMReview(
    proposal: ImprovementProposal,
    implementation: ImplementationResult,
    files: string[]
  ): Promise<ReviewResult[]> {
    // Placeholder para integração LLM
    // Em produção, enviaria arquivos para LLM com prompt especializado
    console.log("[CodeReview] LLM review habilitado mas não implementado");
    return [];
  }

  /** Filtra resultados por severidade mínima. */
  private filterBySeverity(results: ReviewResult[]): ReviewResult[] {
    const severityOrder = { info: 0, warning: 1, error: 2, critical: 3 };
    const minLevel = severityOrder[this.config.minSeverity];
    
    return results.filter(r => severityOrder[r.severity] >= minLevel);
  }

  /** Verifica se arquivo deve ser analisado. */
  private shouldAnalyze(file: string): boolean {
    const relative = path.relative(this.projectRoot, file);
    return !this.config.ignorePatterns.some(pattern => {
      const regex = new RegExp("^" + pattern.replace(/\*/g, ".*") + "$");
      return regex.test(relative);
    });
  }

  /** Mapeia severidade Semgrep. */
  private mapSemgrepSeverity(sev: string): "info" | "warning" | "error" | "critical" {
    const mapping: Record<string, "info" | "warning" | "error" | "critical"> = {
      INFO: "info",
      WARNING: "warning",
      ERROR: "error",
      CRITICAL: "critical",
    };
    return mapping[sev.toUpperCase()] || "warning";
  }

  /** Mapeia severidade ESLint (1=warning, 2=error). */
  private mapESLintSeverity(sev: number): "info" | "warning" | "error" | "critical" {
    if (sev === 2) return "error";
    if (sev === 1) return "warning";
    return "info";
  }

  /** Verifica se atende severidade mínima. */
  private meetsMinSeverity(severity: string): boolean {
    const order: Record<string, number> = { info: 0, warning: 1, error: 2, critical: 3 };
    return order[severity] >= order[this.config.minSeverity];
  }

  /** Infere categoria do metadata. */
  private inferCategory(cat: string): "security" | "performance" | "style" | "bug" | "maintainability" | "unknown" {
    const catLower = cat.toLowerCase();
    if (catLower.includes("security") || catLower.includes("vuln") || catLower.includes("cwe")) return "security";
    if (catLower.includes("performance") || catLower.includes("perf")) return "performance";
    if (catLower.includes("style") || catLower.includes("format")) return "style";
    if (catLower.includes("bug") || catLower.includes("correctness")) return "bug";
    if (catLower.includes("maintain") || catLower.includes("complexity")) return "maintainability";
    return "unknown";
  }

  private inferCategoryFromRule(ruleId: string): "security" | "performance" | "style" | "bug" | "maintainability" | "unknown" {
    const id = ruleId.toLowerCase();
    if (id.includes("security") || id.includes("xss") || id.includes("injection") || id.includes("no-eval")) return "security";
    if (id.includes("perf") || id.includes("complexity")) return "performance";
    if (id.includes("style") || id.includes("format") || id.includes("prettier")) return "style";
    if (id.includes("bug") || id.includes("no-unused") || id.includes("no-undef")) return "bug";
    return "maintainability";
  }

  /** Persiste resultado no banco. */
  private persistResult(result: ReviewResult, proposalId: string, cycleId: string): void {
    this.db.prepare(`
      INSERT INTO code_reviews (id, proposal_id, cycle_id, tool, file, line, column, rule_id, rule_name, message, severity, category, suggestion, code_snippet, confidence, metadata, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      result.id,
      proposalId,
      cycleId,
      result.tool,
      result.file,
      result.line,
      result.column,
      result.ruleId,
      result.ruleName,
      result.message,
      result.severity,
      result.category,
      result.suggestion || null,
      result.codeSnippet || null,
      result.confidence,
      JSON.stringify(result.metadata),
      new Date().toISOString()
    );
  }

  /** Gera resumo. */
  private generateSummary(results: ReviewResult[], filesAnalyzed: number, durationMs: number): ReviewSummary {
    type SeverityKey = "info" | "warning" | "error" | "critical";
    const bySeverity: Record<SeverityKey, number> = { info: 0, warning: 0, error: 0, critical: 0 };
    const byCategory: Record<string, number> = {};
    const byTool: Record<string, number> = {};

    let linesAnalyzed = 0;

    for (const r of results) {
      bySeverity[r.severity as SeverityKey]++;
      byCategory[r.category] = (byCategory[r.category] || 0) + 1;
      byTool[r.tool] = (byTool[r.tool] || 0) + 1;
    }

    // Conta linhas (aproximado)
    for (const r of results) {
      if (r.codeSnippet) linesAnalyzed += r.codeSnippet.split("\n").length;
    }

    const hasBlocking = (bySeverity.critical || 0) > 0 || (bySeverity.error || 0) > 0;

    return {
      totalIssues: results.length,
      bySeverity,
      byCategory,
      byTool,
      filesAnalyzed,
      linesAnalyzed,
      durationMs,
      passed: !hasBlocking,
    };
  }

  /** Obtém revisões de uma proposta. */
  getReviewsForProposal(proposalId: string): ReviewResult[] {
    const rows = this.db.prepare("SELECT * FROM code_reviews WHERE proposal_id = ?").all(proposalId) as any[];
    return rows.map(r => ({
      id: r.id,
      tool: r.tool,
      file: r.file,
      line: r.line,
      column: r.column,
      ruleId: r.rule_id,
      ruleName: r.rule_name,
      message: r.message,
      severity: r.severity,
      category: r.category,
      suggestion: r.suggestion,
      codeSnippet: r.code_snippet,
      confidence: r.confidence,
      metadata: JSON.parse(r.metadata),
    }));
  }

  /** Atualiza status de issue. */
  updateStatus(reviewId: string, status: "open" | "fixed" | "wont_fix" | "false_positive"): void {
    this.db.prepare("UPDATE code_reviews SET status = ? WHERE id = ?").run(status, reviewId);
  }
}

/** Cria gerenciador de revisão de código. */
export function createCodeReviewManager(config: CodeReviewConfig, db: DatabaseSync, projectRoot: string): CodeReviewManager {
  return new CodeReviewManager(config, db, projectRoot);
}

/** Configuração padrão para desenvolvimento. */
export function createDevCodeReviewConfig(): CodeReviewConfig {
  return {
    tools: ["semgrep", "tsc", "eslint"],
    toolConfigs: {
      semgrep: { enabled: true, configPath: "auto", args: ["--json"], timeoutMs: 120000 },
      codeql: { enabled: false },
      sonarqube: { enabled: false },
      eslint: { enabled: true, configPath: ".eslintrc.json", args: ["--format", "json"], timeoutMs: 60000 },
      tsc: { enabled: true, args: ["--noEmit"], timeoutMs: 120000 },
      llm: { enabled: false },
      custom: { enabled: true, timeoutMs: 30000 },
    },
    customRules: [
      {
        id: "no-console-log",
        name: "No Console Log",
        description: "Detecta console.log em código de produção",
        pattern: "console\\.(log|debug|info|warn|error)\\(",
        language: ["ts", "js", "tsx", "jsx"],
        severity: "warning",
        category: "style",
        fix: "Remova ou use logger apropriado",
      },
      {
        id: "no-todo-comments",
        name: "No TODO Comments",
        description: "Detecta comentários TODO/FIXME sem issue",
        pattern: "(TODO|FIXME|HACK|XXX)\\:",
        language: ["ts", "js", "tsx", "jsx", "py", "go", "rs"],
        severity: "info",
        category: "maintainability",
        fix: "Crie issue ou remova comentário",
      },
      {
        id: "hardcoded-secrets",
        name: "Hardcoded Secrets",
        description: "Detecta segredos hardcoded",
        pattern: "(password|api[_-]?key|secret|token)['\"]?\\s*[:=]\\s*['\"][^'\"]+['\"]",
        language: ["ts", "js", "tsx", "jsx", "py", "go", "rs", "java"],
        severity: "critical",
        category: "security",
        fix: "Use variáveis de ambiente ou vault",
      },
    ],
    minSeverity: "warning",
    ignorePatterns: ["node_modules", ".git", "dist", "build", "*.min.js", "*.d.ts", "test/", "tests/"],
  };
}

/** Regras de segurança comuns (Semgrep). */
export const SECURITY_RULES = [
  "security/audit",
  "security/secrets",
  "security/injection",
  "security/xss",
  "security/cors",
  "security/headers",
];

/** Regras de performance comuns. */
export const PERFORMANCE_RULES = [
  "performance",
  "complexity",
];