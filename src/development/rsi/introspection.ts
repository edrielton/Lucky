/** Motor de Introspecção Técnica (P5.1).
 * Analisa a própria arquitetura, identifica limitações, detecta problemas. */

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { randomUUID } from "node:crypto";
import type {
  Diagnostic,
  DiagnosticType,
  DiagnosticSeverity,
  EvidenceType,
  IntrospectionResult,
  ModuleInfo,
  IntrospectionSummary,
} from "./types.ts";

const EXCLUDED_DIRS = new Set([".git", "node_modules", "dist", "build", ".cache", "tmp", "temp", "coverage", ".nyc_output"]);
const EXCLUDED_FILES = new Set(["package-lock.json", "yarn.lock", "pnpm-lock.yaml", "tsconfig.tsbuildinfo"]);
const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".mjs", ".cjs"]);

/** Mapeia diretórios para responsabilidades conhecidas. */
const MODULE_RESPONSIBILITIES: Record<string, string[]> = {
  "src/kernel": ["policy", "approval", "audit", "core_services"],
  "src/agent": ["agent_loop", "reasoning", "planning"],
  "src/intelligence": ["reasoning", "planning", "evolution", "learning"],
  "src/development": ["supervised_correction", "evolution", "state_machine", "analysis", "proposal"],
  "src/testing": ["test_runner", "quality_gate", "cli"],
  "src/security": ["sandbox", "integrity", "release_manifest"],
  "src/store": ["missions", "memory", "experiences", "learning"],
  "src/memory": ["learning_engine", "memory_items", "experiences", "insights"],
  "src/tools": ["builtin_tools", "tool_registry"],
  "src/bridge": ["server", "websocket"],
  "src/cli": ["command_parsing", "commands"],
  "src/model": ["providers", "model_interface"],
  "src/plugins": ["plugin_loader", "registry", "types"],
  "src/research": ["kaggle", "research_provider"],
  "src/db": ["database"],
  "src/types": ["core_types"],
  "src/exec": ["execution_boundary"],
  "src/verify": ["verification"],
  "src/sea": ["single_executable"],
};

/** Análise de acoplamento entre módulos. */
interface CouplingAnalysis {
  afferent: number; // quantos módulos dependem deste
  efferent: number; // de quantos módulos este depende
  instability: number; // efferent / (afferent + efferent)
}

/** Analisa a arquitetura do projeto. */
export async function analyzeArchitecture(projectRoot: string): Promise<IntrospectionResult> {
  const sourceRoot = fs.realpathSync(path.resolve(projectRoot));
  const modules = await discoverModules(sourceRoot);
  const couplingMap = analyzeCoupling(modules);
  const diagnostics = await runDiagnostics(sourceRoot, modules, couplingMap);
  const summary = buildSummary(modules, diagnostics);

  return {
    projectRoot: sourceRoot,
    timestamp: new Date().toISOString(),
    modules,
    diagnostics,
    summary,
  };
}

/** Descobre módulos no projeto. */
async function discoverModules(root: string): Promise<ModuleInfo[]> {
  const modules: ModuleInfo[] = [];

  async function visit(dir: string, relativePath: string): Promise<void> {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      const relPath = path.join(relativePath, entry.name);

      if (entry.isDirectory()) {
        if (!EXCLUDED_DIRS.has(entry.name) && !entry.name.startsWith(".")) {
          await visit(fullPath, relPath);
        }
        continue;
      }

      if (!SOURCE_EXTENSIONS.has(path.extname(entry.name))) continue;
      if (EXCLUDED_FILES.has(entry.name)) continue;

      const modulePath = relPath.replaceAll("\\", "/");
      const moduleInfo = await analyzeModule(root, modulePath);
      if (moduleInfo) modules.push(moduleInfo);
    }
  }

  await visit(root, "");
  return modules;
}

/** Analisa um módulo individual. */
async function analyzeModule(root: string, modulePath: string): Promise<ModuleInfo | null> {
  const fullPath = path.join(root, modulePath);
  const stat = fs.statSync(fullPath);
  const content = fs.readFileSync(fullPath, "utf8");
  const lines = content.split("\n");
  const linesOfCode = lines.filter((l) => l.trim() && !l.trim().startsWith("//")).length;

  // Detecta imports/dependencies
  const importRegex = /^\s*import\s+(?:[^'"\s]+\s+from\s+)?['"]([^'"]+)['"]/gm;
  const dependencies: string[] = [];
  let match;
  while ((match = importRegex.exec(content)) !== null) {
    const dep = match[1];
    if (dep.startsWith(".") || dep.startsWith("/")) {
      // Dependência local - resolve para caminho do módulo
      const depPath = path.resolve(path.dirname(modulePath), dep);
      const resolved = depPath.replaceAll("\\", "/");
      if (!dependencies.includes(resolved)) dependencies.push(resolved);
    }
  }

  // Calcula complexidade (proxy: nesting depth, function count)
  const complexityScore = calculateComplexity(content);
  const couplingScore = 0; // Será preenchido depois
  const testCoverage = 0; // Será preenchido depois

  // Determina responsabilidades
  const dirPath = path.dirname(modulePath);
  const responsibilities = MODULE_RESPONSIBILITIES[dirPath] || [dirPath.split("/").pop() || "unknown"];

  // Verifica se tem testes
  const testPath = modulePath.replace("src/", "test/").replace(/\.(ts|js)$/, ".test.$1");
  const hasTests = fs.existsSync(path.join(root, testPath));

  return {
    path: modulePath,
    responsibilities,
    dependencies,
    dependents: [],
    couplingScore,
    complexityScore,
    testCoverage,
    hasTests,
    fileCount: 1,
    linesOfCode,
  };
}

/** Calcula score de complexidade baseado em heurísticas. */
function calculateComplexity(content: string): number {
  let score = 0;

  // Conta funções
  const functionMatches = content.match(/^\s*(?:export\s+)?(?:async\s+)?function\s+\w+|^\s*(?:export\s+)?(?:async\s+)?\w+\s*=\s*(?:async\s+)?\(/gm);
  score += (functionMatches?.length || 0) * 2;

  // Conta classes
  const classMatches = content.match(/^\s*(?:export\s+)?class\s+\w+/gm);
  score += (classMatches?.length || 0) * 3;

  // Nesting depth proxy (chaves aninhadas)
  let depth = 0;
  let maxDepth = 0;
  for (const char of content) {
    if (char === "{") {
      depth++;
      maxDepth = Math.max(maxDepth, depth);
    } else if (char === "}") {
      depth = Math.max(0, depth - 1);
    }
  }
  score += maxDepth * 2;

  // Linhas de código
  const loc = content.split("\n").filter((l) => l.trim() && !l.trim().startsWith("//")).length;
  score += Math.floor(loc / 50);

  return Math.min(score, 100); // Normaliza para 0-100
}

/** Analisa acoplamento entre módulos. */
function analyzeCoupling(modules: ModuleInfo[]): Map<string, CouplingAnalysis> {
  const couplingMap = new Map<string, CouplingAnalysis>();

  // Inicializa
  for (const module of modules) {
    couplingMap.set(module.path, { afferent: 0, efferent: 0, instability: 0 });
  }

  // Conta dependências
  for (const module of modules) {
    const analysis = couplingMap.get(module.path)!;
    analysis.efferent = module.dependencies.length;

    for (const dep of module.dependencies) {
      const depAnalysis = couplingMap.get(dep);
      if (depAnalysis) {
        depAnalysis.afferent++;
      }
    }
  }

  // Calcula instabilidade
  for (const [path, analysis] of couplingMap) {
    const total = analysis.afferent + analysis.efferent;
    analysis.instability = total > 0 ? analysis.efferent / total : 0;
  }

  return couplingMap;
}

/** Executa diagnósticos. */
async function runDiagnostics(
  root: string,
  modules: ModuleInfo[],
  couplingMap: Map<string, CouplingAnalysis>
): Promise<Diagnostic[]> {
  const diagnostics: Diagnostic[] = [];

  // 1. Acoplamento excessivo
  for (const module of modules) {
    const coupling = couplingMap.get(module.path)!;
    if (coupling.instability > 0.8 && coupling.efferent > 10) {
      diagnostics.push(createDiagnostic(
        module.path,
        "coupling",
        `Módulo com acoplamento excessivo (instabilidade: ${coupling.instability.toFixed(2)}, dependências: ${coupling.efferent})`,
        "high",
        "Dificulta manutenção e testes isolados",
        "Muitas dependências externas sem abstrações",
        0.85,
        "Introduzir interfaces e injeção de dependência",
        ["instability < 0.7", "efferent < 8"]
      ));
    }
  }

  // 2. Duplicação de código (heurística simples)
  const contentMap = new Map<string, string[]>();
  for (const module of modules) {
    const fullPath = path.join(root, module.path);
    const content = fs.readFileSync(fullPath, "utf8");
    const functions = extractFunctions(content);
    for (const fn of functions) {
      const hash = createHash("sha256").update(fn.normalized).digest("hex").slice(0, 16);
      if (!contentMap.has(hash)) contentMap.set(hash, []);
      contentMap.get(hash)!.push(`${module.path}:${fn.name}`);
    }
  }

  for (const [hash, locations] of contentMap) {
    if (locations.length > 2) {
      diagnostics.push(createDiagnostic(
        locations[0],
        "duplication",
        `Possível duplicação de código encontrada em ${locations.length} locais`,
        "medium",
        "Aumenta superfície de bugs e manutenção",
        "Código copiado em vez de abstraído",
        0.7,
        "Extrair função/utilitário comum",
        ["locais únicos < 3"]
      ));
    }
  }

  // 3. Complexidade excessiva
  for (const module of modules) {
    if (module.complexityScore > 70) {
      diagnostics.push(createDiagnostic(
        module.path,
        "complexity",
        `Complexidade excessiva (score: ${module.complexityScore})`,
        "high",
        "Dificulta entendimento, testes e manutenção",
        "Muitas funções, classes, nesting profundo",
        0.8,
        "Refatorar em módulos menores, extrair funções",
        ["complexityScore < 50"]
      ));
    }
  }

  // 4. Cobertura de testes
  for (const module of modules) {
    if (!module.hasTests && module.linesOfCode > 50) {
      diagnostics.push(createDiagnostic(
        module.path,
        "missing_tests",
        `Módulo sem testes (LOC: ${module.linesOfCode})`,
        "medium",
        "Risco de regressões não detectadas",
        "Testes não criados durante desenvolvimento",
        0.9,
        "Criar testes unitários e de integração",
        ["hasTests == true"]
      ));
    }
  }

  // 5. Componentes sem testes (arquitetural)
  const modulesWithoutTests = modules.filter((m) => !m.hasTests && m.linesOfCode > 100);
  if (modulesWithoutTests.length > 5) {
    diagnostics.push(createDiagnostic(
      "architecture",
      "test_coverage",
      `${modulesWithoutTests.length} módulos significativos sem testes`,
      "critical",
      "Grande parte do código sem validação automatizada",
      "Cultura de testes não estabelecida ou prioridade baixa",
      0.95,
      "Estabelecer política de cobertura mínima, CI bloqueia PR sem testes",
      ["modulesWithoutTests < 3", "coverage > 80%"]
    ));
  }

  // 6. Funções complexas
  for (const module of modules) {
    if (module.complexityScore > 50) {
      const fullPath = path.join(root, module.path);
      const content = fs.readFileSync(fullPath, "utf8");
      const complexFunctions = findComplexFunctions(content);
      for (const fn of complexFunctions) {
        diagnostics.push(createDiagnostic(
          `${module.path}:${fn.name}`,
          "complexity",
          `Função complexa: ${fn.name} (complexidade: ${fn.complexity})`,
          "medium",
          "Dificulta testes unitários e manutenção",
          "Muitas responsabilidades em uma função",
          0.75,
          "Dividir em funções menores, responsabilidade única",
          ["complexity < 20"]
        ));
      }
    }
  }

  // 7. Pontos frágeis - arquivos PROTECTED_EXACT
  const protectedFiles = [
    "src/kernel/policy.ts",
    "src/kernel/approval.ts",
    "src/development/supervised.ts",
    "src/development/proposal.ts",
    "src/bridge/server.ts",
    "pc-extension/manifest.json",
  ];

  for (const pf of protectedFiles) {
    const fullPath = path.join(root, pf);
    if (fs.existsSync(fullPath)) {
      const stat = fs.statSync(fullPath);
      const ageDays = (Date.now() - stat.mtimeMs) / (1000 * 60 * 60 * 24);
      if (ageDays < 7) {
        diagnostics.push(createDiagnostic(
          pf,
          "security",
          `Arquivo crítico modificado recentemente (${ageDays.toFixed(1)} dias)`,
          "critical",
          "Mudanças em arquivos de segurança/política exigem auditoria rigorosa",
          "Modificação recente em arquivo protegido",
          0.9,
          "Requer revisão de segurança obrigatória antes de merge",
          ["audited == true"]
        ));
      }
    }
  }

  // 8. Gargalos de desempenho - arquivos grandes
  for (const module of modules) {
    if (module.linesOfCode > 500) {
      diagnostics.push(createDiagnostic(
        module.path,
        "performance",
        `Arquivo muito grande (${module.linesOfCode} LOC)`,
        "low",
        "Pode indicar responsabilidades excessivas, compilação lenta",
        "Funcionalidades acumuladas em um arquivo",
        0.6,
        "Dividir em múltiplos arquivos/módulos",
        ["linesOfCode < 300"]
      ));
    }
  }

  return diagnostics;
}

/** Extrai funções do código para detecção de duplicação. */
function extractFunctions(content: string): Array<{ name: string; normalized: string }> {
  const functions: Array<{ name: string; normalized: string }> = [];
  const fnRegex = /(?:export\s+)?(?:async\s+)?function\s+(\w+)\s*\([^)]*\)\s*\{([^}]*(?:\{[^}]*\}[^}]*)*)\}/g;
  let match;
  while ((match = fnRegex.exec(content)) !== null) {
    const name = match[1];
    const body = match[2];
    // Normaliza: remove espaços, comentários, nomes de variáveis locais
    const normalized = body
      .replace(/\s+/g, " ")
      .replace(/\/\/.*$/gm, "")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\b\w+\b/g, "IDENT");
    if (normalized.length > 50) { // Ignora funções triviais
      functions.push({ name, normalized });
    }
  }
  return functions;
}

/** Encontra funções complexas. */
function findComplexFunctions(content: string): Array<{ name: string; complexity: number }> {
  const functions: Array<{ name: string; complexity: number }> = [];
  const fnRegex = /(?:export\s+)?(?:async\s+)?function\s+(\w+)\s*\([^)]*\)\s*\{([^}]*(?:\{[^}]*\}[^}]*)*)\}/g;
  let match;
  while ((match = fnRegex.exec(content)) !== null) {
    const name = match[1];
    const body = match[2];
    let complexity = 1;
    // Conta estruturas de controle
    complexity += (body.match(/\bif\b/g) || []).length;
    complexity += (body.match(/\belse\b/g) || []).length;
    complexity += (body.match(/\bfor\b/g) || []).length;
    complexity += (body.match(/\bwhile\b/g) || []).length;
    complexity += (body.match(/\bswitch\b/g) || []).length;
    complexity += (body.match(/\bcatch\b/g) || []).length;
    complexity += (body.match(/\?\s*.*\s*:/g) || []).length; // ternário
    complexity += (body.match(/\&\&|\|\|/g) || []).length * 0.5;

    if (complexity > 15) {
      functions.push({ name, complexity: Math.round(complexity) });
    }
  }
  return functions;
}

/** Cria um diagnóstico estruturado. */
function createDiagnostic(
  component: string,
  type: DiagnosticType,
  problem: string,
  severity: DiagnosticSeverity,
  impact: string,
  probableCause: string,
  confidence: number,
  suggestion: string,
  validationCriteria: string[]
): Diagnostic {
  return {
    id: `diag-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    component,
    type,
    problem,
    evidence: [{
      type: "confirmed",
      description: problem,
      source: "static_analysis",
    }],
    severity,
    impact,
    probableCause,
    confidence,
    suggestion,
    validationCriteria,
    timestamp: new Date().toISOString(),
  };
}

/** Constrói resumo da introspecção. */
function buildSummary(modules: ModuleInfo[], diagnostics: Diagnostic[]): IntrospectionSummary {
  const criticalCount = diagnostics.filter((d) => d.severity === "critical").length;
  const highCount = diagnostics.filter((d) => d.severity === "high").length;
  const mediumCount = diagnostics.filter((d) => d.severity === "medium").length;
  const lowCount = diagnostics.filter((d) => d.severity === "low").length;
  const infoCount = diagnostics.filter((d) => d.severity === "info").length;

  return {
    totalModules: modules.length,
    totalDiagnostics: diagnostics.length,
    criticalCount,
    highCount,
    mediumCount,
    lowCount,
    infoCount,
    avgCoupling: modules.reduce((s, m) => s + m.couplingScore, 0) / (modules.length || 1),
    avgComplexity: modules.reduce((s, m) => s + m.complexityScore, 0) / (modules.length || 1),
    avgTestCoverage: modules.reduce((s, m) => s + m.testCoverage, 0) / (modules.length || 1),
    modulesWithoutTests: modules.filter((m) => !m.hasTests).length,
  };
}

/** Agrega módulos por diretório para visão de alto nível. */
export function aggregateModulesByDirectory(modules: ModuleInfo[]): Map<string, ModuleInfo[]> {
  const map = new Map<string, ModuleInfo[]>();
  for (const module of modules) {
    const dir = path.dirname(module.path);
    if (!map.has(dir)) map.set(dir, []);
    map.get(dir)!.push(module);
  }
  return map;
}