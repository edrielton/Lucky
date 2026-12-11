/** Formal Verification Integration (P9.4).
 * Integração com TLA+, Coq, Isabelle/HOL, e model checking. */

import { randomUUID, createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import type { DatabaseSync } from "node:sqlite";

/** Tipos de ferramenta de verificação formal. */
export type FormalTool = "tla+" | "tlc" | "apalache" | "coq" | "isabelle" | "why3" | "frama-c" | "cbmc" | "kind2" | "nuxmv";

/** Status de verificação. */
export type VerificationStatus = "pending" | "running" | "verified" | "falsified" | "error" | "timeout" | "unknown";

/** Configuração de verificação formal. */
export interface FormalVerificationConfig {
  /** Ferramentas habilitadas. */
  tools: FormalTool[];
  /** Diretório de especificações. */
  specsDir: string;
  /** Diretório de provas. */
  proofsDir: string;
  /** Timeout por verificação (ms). */
  timeoutMs: number;
  /** Configuração por ferramenta. */
  toolConfigs: Record<FormalTool, ToolConfig>;
  /** Propriedades a verificar. */
  properties: VerificationProperty[];
  /** Callback para resultados. */
  onResult?: (result: VerificationResult) => void;
}

/** Configuração de ferramenta. */
export interface ToolConfig {
  enabled: boolean;
  executable?: string;
  args?: string[];
  env?: Record<string, string>;
  timeoutMs?: number;
}

/** Propriedade a verificar. */
export interface VerificationProperty {
  id: string;
  name: string;
  description: string;
  type: "safety" | "liveness" | "invariant" | "refinement" | "termination" | "deadlock_freedom" | "custom";
  specification: string; // Caminho para arquivo de especificação
  model?: string; // Modelo relacionado (ex: "RSICycle", "Consensus")
  parameters?: Record<string, any>;
  expectedResult: "holds" | "fails" | "unknown";
  criticality: "critical" | "high" | "medium" | "low";
}

/** Resultado de verificação. */
export interface VerificationResult {
  id: string;
  propertyId: string;
  propertyName: string;
  tool: FormalTool;
  status: VerificationStatus;
  startTime: string;
  endTime: string;
  durationMs: number;
  output: string;
  counterexample?: Counterexample;
  statistics: VerificationStatistics;
  proofArtifacts: ProofArtifact[];
}

/** Contraexemplo. */
export interface Counterexample {
  trace: State[];
  invariantViolated: string;
  depth: number;
}

/** Estado em contraexemplo. */
export interface State {
  step: number;
  variables: Record<string, any>;
  action: string;
}

/** Estatísticas de verificação. */
export interface VerificationStatistics {
  statesExplored: number;
  distinctStates: number;
  queueSize: number;
  diameter: number;
  timeSeconds: number;
  memoryMB: number;
}

/** Artefato de prova. */
export interface ProofArtifact {
  type: "proof" | "certificate" | "witness" | "trace" | "log";
  path: string;
  hash: string;
  size: number;
}

/** Gerenciador de verificação formal. */
export class FormalVerificationManager {
  private config: FormalVerificationConfig;
  private db: DatabaseSync;
  private specsDir: string;
  private proofsDir: string;

  constructor(config: FormalVerificationConfig, db: DatabaseSync) {
    const defaultToolConfigs: Record<string, ToolConfig> = {
      "tla+": { enabled: true, executable: "tlc", args: ["-tool", "tlc"], timeoutMs: 300_000 },
      tlc: { enabled: true, executable: "tlc", args: [], timeoutMs: 300_000 },
      apalache: { enabled: false, executable: "apalache-mc", args: ["check"], timeoutMs: 300_000 },
      coq: { enabled: true, executable: "coqc", args: ["-q"], timeoutMs: 180_000 },
      isabelle: { enabled: false, executable: "isabelle", args: ["build"], timeoutMs: 600_000 },
      why3: { enabled: false, executable: "why3", args: ["prove"], timeoutMs: 120_000 },
      "frama-c": { enabled: false, executable: "frama-c", args: ["-wp"], timeoutMs: 180_000 },
      cbmc: { enabled: false, executable: "cbmc", args: [], timeoutMs: 180_000 },
      kind2: { enabled: false, executable: "kind2", args: ["--enable", "invariant"], timeoutMs: 180_000 },
      nuxmv: { enabled: false, executable: "nuxmv", args: ["-source"], timeoutMs: 180_000 },
    };

    this.config = {
      ...config,
      tools: config.tools ?? ["tla+", "tlc", "coq"],
      specsDir: config.specsDir ?? "./specs",
      proofsDir: config.proofsDir ?? "./proofs",
      timeoutMs: config.timeoutMs ?? 300_000,
      toolConfigs: { ...defaultToolConfigs, ...config.toolConfigs },
      properties: config.properties ?? [],
    };
    this.db = db;
    this.specsDir = this.config.specsDir;
    this.proofsDir = this.config.proofsDir;
    this.ensureDirectories();
    this.initializeSchema();
  }

  private ensureDirectories(): void {
    fs.mkdirSync(this.config.specsDir, { recursive: true });
    fs.mkdirSync(this.config.proofsDir, { recursive: true });
    fs.mkdirSync(path.join(this.config.proofsDir, "certificates"), { recursive: true });
    fs.mkdirSync(path.join(this.config.proofsDir, "traces"), { recursive: true });
  }

  private initializeSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS formal_properties (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        type TEXT NOT NULL,
        specification TEXT NOT NULL,
        model TEXT,
        parameters TEXT NOT NULL DEFAULT '{}',
        expected_result TEXT NOT NULL,
        criticality TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS formal_verifications (
        id TEXT PRIMARY KEY,
        property_id TEXT NOT NULL,
        property_name TEXT NOT NULL,
        tool TEXT NOT NULL,
        status TEXT NOT NULL,
        start_time TEXT NOT NULL,
        end_time TEXT NOT NULL,
        duration_ms INTEGER NOT NULL,
        output TEXT NOT NULL,
        counterexample TEXT,
        statistics TEXT NOT NULL,
        proof_artifacts TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );
    `);

    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_fv_property ON formal_verifications(property_id);
    `);
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_fv_status ON formal_verifications(status);
    `);
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_fv_tool ON formal_verifications(tool);
    `);
  }

  /** Registra propriedade para verificação. */
  registerProperty(property: Omit<VerificationProperty, "id">): VerificationProperty {
    const prop: VerificationProperty = {
      ...property,
      id: `prop-${randomUUID()}`,
    };

    this.db.prepare(`
      INSERT INTO formal_properties (id, name, description, type, specification, model, parameters, expected_result, criticality, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      prop.id,
      prop.name,
      prop.description,
      prop.type,
      prop.specification,
      prop.model || null,
      JSON.stringify(prop.parameters || {}),
      prop.expectedResult,
      prop.criticality,
      new Date().toISOString()
    );

    console.log(`[Formal] Propriedade registrada: ${prop.name} (${prop.id})`);
    return prop;
  }

  /** Executa verificação de uma propriedade. */
  async verifyProperty(propertyId: string, tools?: FormalTool[]): Promise<VerificationResult[]> {
    const property = this.getProperty(propertyId);
    if (!property) {
      throw new Error(`Propriedade não encontrada: ${propertyId}`);
    }

    const toolsToRun = tools || this.config.tools.filter(t => this.config.toolConfigs[t].enabled);
    const results: VerificationResult[] = [];

    for (const tool of toolsToRun) {
      try {
        const result = await this.runVerification(property, tool);
        results.push(result);
        this.persistResult(result);
        this.config.onResult?.(result);
      } catch (error) {
        console.error(`[Formal] Erro na verificação ${property.name} com ${tool}:`, error);
      }
    }

    return results;
  }

  /** Executa verificação com ferramenta específica. */
  private async runVerification(property: VerificationProperty, tool: FormalTool): Promise<VerificationResult> {
    const startTime = Date.now();
    const startTimeISO = new Date().toISOString();

    console.log(`[Formal] Verificando ${property.name} com ${tool}...`);

    let output = "";
    let status: VerificationStatus = "unknown";
    let counterexample: Counterexample | undefined;
    let statistics: VerificationStatistics = {
      statesExplored: 0,
      distinctStates: 0,
      queueSize: 0,
      diameter: 0,
      timeSeconds: 0,
      memoryMB: 0,
    };
    let proofArtifacts: ProofArtifact[] = [];

    try {
      switch (tool) {
        case "tla+":
        case "tlc":
          ({ output, status, counterexample, statistics, proofArtifacts } = await this.runTLC(property));
          break;
        case "apalache":
          ({ output, status, counterexample, statistics, proofArtifacts } = await this.runApalache(property));
          break;
        case "coq":
          ({ output, status, proofArtifacts } = await this.runCoq(property));
          break;
        case "isabelle":
          ({ output, status, proofArtifacts } = await this.runIsabelle(property));
          break;
        case "why3":
          ({ output, status, proofArtifacts } = await this.runWhy3(property));
          break;
        case "frama-c":
          ({ output, status, proofArtifacts } = await this.runFramaC(property));
          break;
        case "cbmc":
          ({ output, status, counterexample, statistics, proofArtifacts } = await this.runCBMC(property));
          break;
        case "kind2":
          ({ output, status, proofArtifacts } = await this.runKind2(property));
          break;
        case "nuxmv":
          ({ output, status, counterexample, statistics, proofArtifacts } = await this.runNuXmv(property));
          break;
        default:
          throw new Error(`Ferramenta não suportada: ${tool}`);
      }
    } catch (error) {
      output = error instanceof Error ? error.message : String(error);
      status = "error";
    }

    const endTime = Date.now();
    const durationMs = endTime - startTime;
    statistics.timeSeconds = durationMs / 1000;

    const result: VerificationResult = {
      id: `verif-${randomUUID()}`,
      propertyId: property.id,
      propertyName: property.name,
      tool,
      status,
      startTime: startTimeISO,
      endTime: new Date().toISOString(),
      durationMs,
      output,
      counterexample,
      statistics,
      proofArtifacts,
    };

    return result;
  }

  /** Executa TLC (TLA+ model checker). */
  private async runTLC(property: VerificationProperty): Promise<{
    output: string;
    status: VerificationStatus;
    counterexample?: Counterexample;
    statistics: VerificationStatistics;
    proofArtifacts: ProofArtifact[];
  }> {
    const specPath = path.join(this.specsDir, property.specification);
    if (!fs.existsSync(specPath)) {
      throw new Error(`Especificação não encontrada: ${specPath}`);
    }

    const config = this.config.toolConfigs.tlc;
    const args = [
      "-config", path.join(this.specsDir, property.model || "model.cfg"),
      "-workers", "auto",
      "-deadlock",
      "-coverage", "1",
      specPath,
    ];

    const result = spawnSync(config.executable || "tlc", args, {
      cwd: this.specsDir,
      timeout: config.timeoutMs || 300_000,
      encoding: "utf8",
      maxBuffer: 50 * 1024 * 1024,
    });

    const output = result.stdout + result.stderr;
    const status = this.parseTLCStatus(output);
    const statistics = this.parseTLCStatistics(output);
    const counterexample = status === "falsified" ? this.parseTLCCounterexample(output) : undefined;
    const proofArtifacts = this.collectProofArtifacts(property, "tlc");

    return { output, status, counterexample, statistics, proofArtifacts };
  }

  /** Executa Apalache. */
  private async runApalache(property: VerificationProperty): Promise<{
    output: string;
    status: VerificationStatus;
    counterexample?: Counterexample;
    statistics: VerificationStatistics;
    proofArtifacts: ProofArtifact[];
  }> {
    const specPath = path.join(this.specsDir, property.specification);
    const config = this.config.toolConfigs.apalache;

    const args = [
      "check",
      "--init", "Init",
      "--next", "Next",
      "--inv", property.name,
      "--cinit", "ConstInit",
      specPath,
    ];

    const result = spawnSync(config.executable || "apalache-mc", args, {
      cwd: this.specsDir,
      timeout: config.timeoutMs || 300_000,
      encoding: "utf8",
      maxBuffer: 50 * 1024 * 1024,
    });

    const output = result.stdout + result.stderr;
    const status = this.parseApalacheStatus(output);
    const counterexample = status === "falsified" ? this.parseApalacheCounterexample(output) : undefined;

    const stats: VerificationStatistics = {
      statesExplored: 0,
      distinctStates: 0,
      queueSize: 0,
      diameter: 0,
      timeSeconds: 0,
      memoryMB: 0,
    };
    return { output, status, counterexample, statistics: stats, proofArtifacts: [] };
  }

  /** Executa Coq. */
  private async runCoq(property: VerificationProperty): Promise<{
    output: string;
    status: VerificationStatus;
    proofArtifacts: ProofArtifact[];
  }> {
    const specPath = path.join(this.specsDir, property.specification);
    const config = this.config.toolConfigs.coq;

    const result = spawnSync(config.executable || "coqc", [
      "-q",
      "-R", this.specsDir, "Spec",
      specPath,
    ], {
      cwd: this.specsDir,
      timeout: config.timeoutMs || 180_000,
      encoding: "utf8",
      maxBuffer: 50 * 1024 * 1024,
    });

    const output = result.stdout + result.stderr;
    const status = result.status === 0 ? "verified" : "error";
    const proofArtifacts = this.collectProofArtifacts(property, "coq");

    return { output, status, proofArtifacts };
  }

  /** Executa Isabelle. */
  private async runIsabelle(property: VerificationProperty): Promise<{
    output: string;
    status: VerificationStatus;
    proofArtifacts: ProofArtifact[];
  }> {
    const config = this.config.toolConfigs.isabelle;

    const result = spawnSync(config.executable || "isabelle", [
      "build",
      "-D", this.specsDir,
      "-o", "threads=4",
    ], {
      cwd: this.specsDir,
      timeout: config.timeoutMs || 600_000,
      encoding: "utf8",
      maxBuffer: 50 * 1024 * 1024,
    });

    const output = result.stdout + result.stderr;
    const status = result.status === 0 ? "verified" : "error";
    const proofArtifacts = this.collectProofArtifacts(property, "isabelle");

    return { output, status, proofArtifacts };
  }

  /** Executa Why3. */
  private async runWhy3(property: VerificationProperty): Promise<{
    output: string;
    status: VerificationStatus;
    proofArtifacts: ProofArtifact[];
  }> {
    const specPath = path.join(this.specsDir, property.specification);
    const config = this.config.toolConfigs.why3;

    const result = spawnSync(config.executable || "why3", [
      "prove",
      "-L", this.specsDir,
      specPath,
    ], {
      cwd: this.specsDir,
      timeout: config.timeoutMs || 120_000,
      encoding: "utf8",
      maxBuffer: 50 * 1024 * 1024,
    });

    const output = result.stdout + result.stderr;
    const status = output.includes("Valid") ? "verified" : "falsified";
    const proofArtifacts = this.collectProofArtifacts(property, "why3");

    return { output, status, proofArtifacts };
  }

  /** Executa Frama-C. */
  private async runFramaC(property: VerificationProperty): Promise<{
    output: string;
    status: VerificationStatus;
    proofArtifacts: ProofArtifact[];
  }> {
    const specPath = path.join(this.specsDir, property.specification);
    const config = this.config.toolConfigs["frama-c"];

    const result = spawnSync(config.executable || "frama-c", [
      "-wp",
      "-wp-prover", "alt-ergo,z3",
      "-wp-out", path.join(this.proofsDir, "frama-c"),
      specPath,
    ], {
      cwd: this.specsDir,
      timeout: config.timeoutMs || 180_000,
      encoding: "utf8",
      maxBuffer: 50 * 1024 * 1024,
    });

    const output = result.stdout + result.stderr;
    const status = result.status === 0 ? "verified" : "falsified";
    const proofArtifacts = this.collectProofArtifacts(property, "frama-c");

    return { output, status, proofArtifacts };
  }

  /** Executa CBMC. */
  private async runCBMC(property: VerificationProperty): Promise<{
    output: string;
    status: VerificationStatus;
    counterexample?: Counterexample;
    statistics: VerificationStatistics;
    proofArtifacts: ProofArtifact[];
  }> {
    const specPath = path.join(this.specsDir, property.specification);
    const config = this.config.toolConfigs.cbmc;

    const result = spawnSync(config.executable || "cbmc", [
      "--unwind", "50",
      "--unwinding-assertions",
      "--trace",
      specPath,
    ], {
      cwd: this.specsDir,
      timeout: config.timeoutMs || 180_000,
      encoding: "utf8",
      maxBuffer: 50 * 1024 * 1024,
    });

    const output = result.stdout + result.stderr;
    const status = output.includes("VERIFICATION SUCCESSFUL") ? "verified" : 
                   output.includes("VERIFICATION FAILED") ? "falsified" : "error";
    const counterexample = status === "falsified" ? this.parseCBMCounterexample(output) : undefined;
    const proofArtifacts = this.collectProofArtifacts(property, "cbmc");
    const stats: VerificationStatistics = {
      statesExplored: 0,
      distinctStates: 0,
      queueSize: 0,
      diameter: 0,
      timeSeconds: 0,
      memoryMB: 0,
    };

    return { output, status, counterexample, statistics: stats, proofArtifacts };
  }

  /** Executa Kind2. */
  private async runKind2(property: VerificationProperty): Promise<{
    output: string;
    status: VerificationStatus;
    proofArtifacts: ProofArtifact[];
  }> {
    const specPath = path.join(this.specsDir, property.specification);
    const config = this.config.toolConfigs.kind2;

    const result = spawnSync(config.executable || "kind2", [
      "--enable", "invariant",
      "--json_output",
      specPath,
    ], {
      cwd: this.specsDir,
      timeout: config.timeoutMs || 180_000,
      encoding: "utf8",
      maxBuffer: 50 * 1024 * 1024,
    });

    const output = result.stdout + result.stderr;
    const status = output.includes("valid") ? "verified" : "falsified";
    const proofArtifacts = this.collectProofArtifacts(property, "kind2");

    return { output, status, proofArtifacts };
  }

  /** Executa NuXmv. */
  private async runNuXmv(property: VerificationProperty): Promise<{
    output: string;
    status: VerificationStatus;
    counterexample?: Counterexample;
    statistics: VerificationStatistics;
    proofArtifacts: ProofArtifact[];
  }> {
    const specPath = path.join(this.specsDir, property.specification);
    const config = this.config.toolConfigs.nuxmv;

    const result = spawnSync(config.executable || "nuxmv", [
      "-source", specPath,
    ], {
      cwd: this.specsDir,
      timeout: config.timeoutMs || 180_000,
      encoding: "utf8",
      maxBuffer: 50 * 1024 * 1024,
      input: "check_ltlspec -p \"\"\nquit\n",
    });

    const output = result.stdout + result.stderr;
    const status = output.includes("is true") ? "verified" : "falsified";
    const counterexample = status === "falsified" ? this.parseNuXmvCounterexample(output) : undefined;
    const stats: VerificationStatistics = {
      statesExplored: 0,
      distinctStates: 0,
      queueSize: 0,
      diameter: 0,
      timeSeconds: 0,
      memoryMB: 0,
    };

    return { output, status, counterexample, statistics: stats, proofArtifacts: [] };
  }

  // ============================================================
  // PARSING HELPERS
  // ============================================================

  private parseTLCStatus(output: string): VerificationStatus {
    if (output.includes("NoError") || output.includes("No errors found")) return "verified";
    if (output.includes("Error:") || output.includes("Invariant") && output.includes("violated")) return "falsified";
    if (output.includes("Deadlock")) return "falsified";
    // Note: exit code check would need to be done in caller
    return "unknown";
  }

  private parseTLCStatistics(output: string): VerificationStatistics {
    const stats: VerificationStatistics = {
      statesExplored: 0,
      distinctStates: 0,
      queueSize: 0,
      diameter: 0,
      timeSeconds: 0,
      memoryMB: 0,
    };

    const patterns = {
      statesExplored: /(\d+)\s+states? generated/,
      distinctStates: /(\d+)\s+distinct states?/,
      queueSize: /(\d+)\s+states? in queue/,
      diameter: /diameter\s*=\s*(\d+)/,
      timeSeconds: /(\d+\.?\d*)\s*seconds? elapsed/,
      memoryMB: /(\d+\.?\d*)\s*MB/,
    };

    for (const [key, pattern] of Object.entries(patterns)) {
      const match = output.match(pattern);
      if (match) {
        (stats as any)[key] = parseFloat(match[1]);
      }
    }

    return stats;
  }

  private parseTLCCounterexample(output: string): Counterexample | undefined {
    // Extrai trace do contraexemplo
    const traceMatch = output.match(/Counterexample.*?(?:\n\s*\d+:.*)+/);
    if (!traceMatch) return undefined;

    const lines = traceMatch[0].split("\n").slice(1);
    const trace: State[] = [];

    for (const line of lines) {
      const stepMatch = line.match(/^\s*(\d+):\s*(.+)$/);
      if (stepMatch) {
        trace.push({
          step: parseInt(stepMatch[1]),
          variables: this.parseVariables(stepMatch[2]),
          action: "transition",
        });
      }
    }

    return {
      trace,
      invariantViolated: this.extractInvariant(output),
      depth: trace.length,
    };
  }

  private parseApalacheStatus(output: string): VerificationStatus {
    if (output.includes("No violation found")) return "verified";
    if (output.includes("Violation found") || output.includes("Counterexample")) return "falsified";
    if (output.includes("Error")) return "error";
    return "unknown";
  }

  private parseApalacheCounterexample(output: string): Counterexample | undefined {
    // Apalache outputs JSON counterexample
    const jsonMatch = output.match(/\{[\s\S]*\"counterexample\"[\s\S]*\}/);
    if (!jsonMatch) return undefined;

    try {
      const data = JSON.parse(jsonMatch[0]);
      const trace: State[] = data.counterexample?.map((s: any, i: number) => ({
        step: i,
        variables: s,
        action: "transition",
      })) || [];

      return {
        trace,
        invariantViolated: data.property || "unknown",
        depth: trace.length,
      };
    } catch {
      return undefined;
    }
  }

  private parseCBMCounterexample(output: string): Counterexample | undefined {
    // CBMC trace format
    const trace: State[] = [];
    const lines = output.split("\n");
    let inTrace = false;

    for (const line of lines) {
      if (line.includes("State")) {
        inTrace = true;
        continue;
      }
      if (inTrace && line.includes("Violated")) break;
      if (inTrace) {
        const varMatch = line.match(/(\w+)\s*=\s*(.+)/);
        if (varMatch) {
          trace.push({
            step: trace.length,
            variables: { [varMatch[1]]: varMatch[2] },
            action: "assignment",
          });
        }
      }
    }

    if (trace.length === 0) return undefined;

    return {
      trace,
      invariantViolated: "assertion",
      depth: trace.length,
    };
  }

  private parseNuXmvCounterexample(output: string): Counterexample | undefined {
    // NuXmv counterexample format
    const trace: State[] = [];
    const lines = output.split("\n");
    let inTrace = false;

    for (const line of lines) {
      if (line.includes("-> State:")) {
        inTrace = true;
        continue;
      }
      if (inTrace && line.trim() && !line.includes("---")) {
        const vars = line.split(",").map(v => v.trim());
        const stateVars: Record<string, any> = {};
        for (const v of vars) {
          const [k, val] = v.split("=").map(s => s.trim());
          stateVars[k] = val;
        }
        trace.push({
          step: trace.length,
          variables: stateVars,
          action: "transition",
        });
      }
    }

    if (trace.length === 0) return undefined;

    return {
      trace,
      invariantViolated: "ltl",
      depth: trace.length,
    };
  }

  private parseVariables(str: string): Record<string, any> {
    const vars: Record<string, any> = {};
    // Formato: var1 = val1, var2 = val2
    const parts = str.split(",").map(s => s.trim());
    for (const part of parts) {
      const [key, value] = part.split("=").map(s => s.trim());
      if (key && value) {
        vars[key] = isNaN(Number(value)) ? value : Number(value);
      }
    }
    return vars;
  }

  private extractInvariant(output: string): string {
    const match = output.match(/Invariant\s+(\w+)\s+violated/);
    return match ? match[1] : "unknown";
  }

  private collectProofArtifacts(property: VerificationProperty, tool: string): ProofArtifact[] {
    const artifacts: ProofArtifact[] = [];
    const proofDir = path.join(this.proofsDir, tool, property.id);
    
    if (fs.existsSync(proofDir)) {
      for (const file of fs.readdirSync(proofDir)) {
        const filePath = path.join(proofDir, file);
        const stat = fs.statSync(filePath);
        const hash = createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
        
        artifacts.push({
          type: file.endsWith(".proof") ? "proof" : 
                file.endsWith(".cert") ? "certificate" :
                file.endsWith(".trace") ? "trace" : "log",
          path: filePath,
          hash,
          size: stat.size,
        });
      }
    }
    return artifacts;
  }

  /** Persiste resultado. */
  private persistResult(result: VerificationResult): void {
    this.db.prepare(`
      INSERT INTO formal_verifications (id, property_id, property_name, tool, status, start_time, end_time, duration_ms, output, counterexample, statistics, proof_artifacts, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      result.id,
      result.propertyId,
      result.propertyName,
      result.tool,
      result.status,
      result.startTime,
      result.endTime,
      result.durationMs,
      result.output,
      result.counterexample ? JSON.stringify(result.counterexample) : null,
      JSON.stringify(result.statistics),
      JSON.stringify(result.proofArtifacts),
      new Date().toISOString()
    );
  }

  /** Obtém propriedade. */
  getProperty(propertyId: string): VerificationProperty | null {
    const row = this.db.prepare("SELECT * FROM formal_properties WHERE id = ?").get(propertyId) as any;
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      type: row.type,
      specification: row.specification,
      model: row.model,
      parameters: JSON.parse(row.parameters),
      expectedResult: row.expected_result,
      criticality: row.criticality,
    };
  }

  /** Lista propriedades. */
  listProperties(): VerificationProperty[] {
    const rows = this.db.prepare("SELECT * FROM formal_properties").all() as any[];
    return rows.map(row => ({
      id: row.id,
      name: row.name,
      description: row.description,
      type: row.type,
      specification: row.specification,
      model: row.model,
      parameters: JSON.parse(row.parameters),
      expectedResult: row.expected_result,
      criticality: row.criticality,
    }));
  }

  /** Obtém histórico de verificações. */
  getHistory(propertyId?: string): VerificationResult[] {
    let rows;
    if (propertyId) {
      rows = this.db.prepare("SELECT * FROM formal_verifications WHERE property_id = ? ORDER BY start_time DESC").all(propertyId) as any[];
    } else {
      rows = this.db.prepare("SELECT * FROM formal_verifications ORDER BY start_time DESC LIMIT 100").all() as any[];
    }
    return rows.map(r => ({
      ...r,
      counterexample: r.counterexample ? JSON.parse(r.counterexample) : undefined,
      statistics: JSON.parse(r.statistics),
      proofArtifacts: JSON.parse(r.proof_artifacts),
    }));
  }

  /** Gera relatório de verificação. */
  generateReport(propertyId: string): string {
    const property = this.getProperty(propertyId);
    if (!property) return "Propriedade não encontrada";

    const history = this.getHistory(propertyId);
    const latest = history[0];

    const lines: string[] = [];
    lines.push(`# Relatório de Verificação Formal: ${property.name}`);
    lines.push(`**ID:** ${property.id}`);
    lines.push(`**Tipo:** ${property.type}`);
    lines.push(`**Especificação:** ${property.specification}`);
    lines.push(`**Modelo:** ${property.model || "N/A"}`);
    lines.push(`**Criticidade:** ${property.criticality}`);
    lines.push(`**Resultado Esperado:** ${property.expectedResult}`);
    lines.push("");

    if (latest) {
      lines.push(`## Última Verificação`);
      lines.push(`**Ferramenta:** ${latest.tool}`);
      lines.push(`**Status:** ${latest.status.toUpperCase()}`);
      lines.push(`**Duração:** ${(latest.durationMs / 1000).toFixed(2)}s`);
      lines.push(`**Timestamp:** ${latest.endTime}`);
      lines.push("");

      lines.push(`### Estatísticas`);
      lines.push(`- Estados Explorados: ${latest.statistics.statesExplored}`);
      lines.push(`- Estados Distintos: ${latest.statistics.distinctStates}`);
      lines.push(`- Diâmetro: ${latest.statistics.diameter}`);
      lines.push(`- Tempo: ${latest.statistics.timeSeconds.toFixed(2)}s`);
      lines.push(`- Memória: ${latest.statistics.memoryMB.toFixed(2)}MB`);
      lines.push("");

      if (latest.counterexample) {
        lines.push(`### Contraexemplo`);
        lines.push(`**Invariante Violada:** ${latest.counterexample.invariantViolated}`);
        lines.push(`**Profundidade:** ${latest.counterexample.depth}`);
        lines.push(`**Trace:**`);
        for (const state of latest.counterexample.trace.slice(0, 10)) {
          lines.push(`  Step ${state.step}: ${state.action}`);
        }
        if (latest.counterexample.trace.length > 10) {
          lines.push(`  ... e mais ${latest.counterexample.trace.length - 10} passos`);
        }
        lines.push("");
      }

      lines.push(`### Artefatos de Prova`);
      for (const artifact of latest.proofArtifacts) {
        lines.push(`- ${artifact.type}: ${artifact.path} (${artifact.hash.slice(0, 16)}...)`);
      }
    }

    lines.push("");
    lines.push(`## Histórico`);
    for (const h of history.slice(0, 10)) {
      const icon = h.status === "verified" ? "✅" : h.status === "falsified" ? "❌" : "⚠️";
      lines.push(`${icon} ${h.tool} - ${h.status} (${(h.durationMs / 1000).toFixed(1)}s) - ${h.endTime}`);
    }

    return lines.join("\n");
  }
}

/** Cria gerenciador de verificação formal. */
export function createFormalVerificationManager(config: FormalVerificationConfig, db: DatabaseSync): FormalVerificationManager {
  return new FormalVerificationManager(config, db);
}

/** Configuração padrão para TLA+. */
export function createTLAConfig(specsDir: string, proofsDir: string): FormalVerificationConfig {
  return {
    tools: ["tlc", "apalache"],
    specsDir,
    proofsDir,
    timeoutMs: 300_000,
    toolConfigs: {
      "tla+": { enabled: true, executable: "tlc", timeoutMs: 300_000 },
      tlc: { enabled: true, executable: "tlc", timeoutMs: 300_000 },
      apalache: { enabled: true, executable: "apalache-mc", timeoutMs: 300_000 },
      coq: { enabled: false },
      isabelle: { enabled: false },
      why3: { enabled: false },
      "frama-c": { enabled: false },
      cbmc: { enabled: false },
      kind2: { enabled: false },
      nuxmv: { enabled: false },
    },
    properties: [],
  };
}

/** Configuração padrão para Coq. */
export function createCoqConfig(specsDir: string, proofsDir: string): FormalVerificationConfig {
  return {
    tools: ["coq"],
    specsDir,
    proofsDir,
    timeoutMs: 180_000,
    toolConfigs: {
      "tla+": { enabled: false },
      tlc: { enabled: false },
      apalache: { enabled: false },
      coq: { enabled: true, executable: "coqc", timeoutMs: 180_000 },
      isabelle: { enabled: false },
      why3: { enabled: false },
      "frama-c": { enabled: false },
      cbmc: { enabled: false },
      kind2: { enabled: false },
      nuxmv: { enabled: false },
    },
    properties: [],
  };
}

/** Propriedades pré-definidas para RSI. */
export const RSI_FORMAL_PROPERTIES: Omit<VerificationProperty, "id">[] = [
  // Safety: Nenhum ciclo RSI executa sem autorização humana
  {
    name: "NoUnauthorizedExecution",
    description: "Nenhum ciclo RSI transiciona para IMPLEMENTATION sem autorização de execução válida",
    type: "safety",
    specification: "RSICycle.tla",
    model: "RSICycle",
    expectedResult: "holds",
    criticality: "critical",
  },
  // Safety: Rollback sempre restaura estado consistente
  {
    name: "RollbackRestoresConsistency",
    description: "Após rollback, estado do projeto é idêntico ao baseline",
    type: "safety",
    specification: "RSICycle.tla",
    model: "RSICycle",
    expectedResult: "holds",
    criticality: "critical",
  },
  // Safety: Integridade de hash mantida
  {
    name: "HashIntegrityPreserved",
    description: "Hash da proposta não muda durante execução sem detecção",
    type: "safety",
    specification: "RSICycle.tla",
    model: "RSICycle",
    expectedResult: "holds",
    criticality: "critical",
  },
  // Liveness: Ciclos eventualmente terminam
  {
    name: "CycleTermination",
    description: "Todo ciclo RSI eventualmente termina (COMPLETED, FAILED, ou CANCELLED)",
    type: "liveness",
    specification: "RSICycle.tla",
    model: "RSICycle",
    expectedResult: "holds",
    criticality: "high",
  },
  // Invariant: Aprovações são de uso único
  {
    name: "ApprovalSingleUse",
    description: "Autorizações humanas são consumidas após uso e não podem ser reutilizadas",
    type: "invariant",
    specification: "Governance.tla",
    model: "Governance",
    expectedResult: "holds",
    criticality: "critical",
  },
  // Safety: Componentes protegidos nunca modificados
  {
    name: "ProtectedComponentsImmutable",
    description: "Arquivos na lista de protegidos nunca são modificados por ciclos RSI",
    type: "safety",
    specification: "Protection.tla",
    model: "Protection",
    expectedResult: "holds",
    criticality: "critical",
  },
  // Liveness: Anomalias eventualmente detectadas
  {
    name: "AnomalyDetectionLiveness",
    description: "Se métrica excede threshold, anomalia eventualmente detectada",
    type: "liveness",
    specification: "AnomalyDetection.tla",
    model: "AnomalyDetection",
    expectedResult: "holds",
    criticality: "medium",
  },
  // Refinement: Implementação refina especificação
  {
    name: "ImplementationRefinesSpec",
    description: "Implementação do orquestrador refina especificação TLA+",
    type: "refinement",
    specification: "Orchestrator.tla",
    model: "Orchestrator",
    expectedResult: "holds",
    criticality: "high",
  },
  // Deadlock freedom: Orquestrador não deadlocka
  {
    name: "OrchestratorDeadlockFree",
    description: "Orquestrador RSI nunca entra em deadlock",
    type: "deadlock_freedom",
    specification: "Orchestrator.tla",
    model: "Orchestrator",
    expectedResult: "holds",
    criticality: "high",
  },
  // Termination: Backup/restore termina
  {
    name: "BackupRestoreTermination",
    description: "Operações de backup e restore sempre terminam",
    type: "termination",
    specification: "BackupRestore.tla",
    model: "BackupRestore",
    expectedResult: "holds",
    criticality: "medium",
  },
];