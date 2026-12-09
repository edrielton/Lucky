import { randomUUID } from "node:crypto";
import fs from "node:fs";
import type { ArtifactManager } from "./artifacts.ts";
import { DEFAULT_RESEARCH_LIMITS, sanitizeResearchError, SecurityPolicy } from "./policy.ts";
import type { ResearchStore } from "./store.ts";
import type { ResearchLimits } from "./types.ts";

export interface ExperimentSpecInput {
  artifactId: string;
  artifactSha256: string;
  actualColumn: string;
  baselineColumn: string;
  candidateColumn: string;
  minimumDelta: number;
  predecessorId?: string;
}
export interface ExperimentRecord extends ExperimentSpecInput { id: string; createdAt: string }
export interface EvaluationResult { status: "passed" | "failed"; rowCount: number; baselineAccuracy: number; candidateAccuracy: number; delta: number }
export interface EvaluationRecord extends Omit<Partial<EvaluationResult>, "status"> {
  id: string;
  experimentId: string;
  createdAt: string;
  status: "passed" | "failed" | "error";
  error?: string;
}

function validateSpec(spec: ExperimentSpecInput): void {
  for (const key of ["actualColumn", "baselineColumn", "candidateColumn"] as const) {
    const value = spec[key];
    if (typeof value !== "string" || !value.trim() || value.length > 128 || /[\u0000-\u001f\u007f]/.test(value)) throw new Error(`Coluna inválida: ${key}.`);
  }
  if (new Set([spec.actualColumn, spec.baselineColumn, spec.candidateColumn]).size !== 3) throw new Error("As colunas actual, baseline e candidate devem ser distintas.");
  if (!Number.isFinite(spec.minimumDelta) || spec.minimumDelta <= 0 || spec.minimumDelta > 1) throw new Error("minimumDelta deve ser finito e estar entre 0 (exclusive) e 1.");
}

export class ExperimentEvaluator {
  private limits: Readonly<ResearchLimits>;
  constructor(limits: Readonly<ResearchLimits> = DEFAULT_RESEARCH_LIMITS) { this.limits = limits; }

  evaluate(csv: string, spec: ExperimentSpecInput): EvaluationResult {
    validateSpec(spec);
    if (Buffer.byteLength(csv, "utf8") > this.limits.maxCsvBytes) throw new Error("CSV excede o limite de bytes.");
    const rows = parseCsv(csv, this.limits.maxCsvRows);
    const headers = rows.shift() ?? [];
    if (!headers.length || headers.some((header) => !header.trim())) throw new Error("Cabeçalho CSV ausente ou vazio.");
    if (new Set(headers).size !== headers.length) throw new Error("Cabeçalhos CSV duplicados.");
    if (headers.length > 1_000) throw new Error("CSV excede o limite de colunas.");
    const actual = headers.indexOf(spec.actualColumn);
    const baseline = headers.indexOf(spec.baselineColumn);
    const candidate = headers.indexOf(spec.candidateColumn);
    if (actual < 0 || baseline < 0 || candidate < 0) throw new Error("Coluna de avaliação ausente no CSV.");
    if (!rows.length) throw new Error("CSV não contém linhas de avaliação.");
    let baselineMatches = 0;
    let candidateMatches = 0;
    for (const row of rows) {
      if (row.length !== headers.length) throw new Error("Linha CSV com quantidade de colunas divergente.");
      if (!row[actual] || !row[baseline] || !row[candidate]) throw new Error("Rótulos e predições devem estar presentes nas mesmas linhas válidas.");
      if (row[actual] === row[baseline]) baselineMatches++;
      if (row[actual] === row[candidate]) candidateMatches++;
    }
    const baselineAccuracy = baselineMatches / rows.length;
    const candidateAccuracy = candidateMatches / rows.length;
    const delta = candidateAccuracy - baselineAccuracy;
    return { status: delta + Number.EPSILON >= spec.minimumDelta ? "passed" : "failed", rowCount: rows.length, baselineAccuracy, candidateAccuracy, delta };
  }
}

interface ExperimentOptions {
  limits?: Readonly<ResearchLimits>;
  readFile?: (file: string) => string;
}

export class ExperimentManager {
  private store: ResearchStore;
  private artifacts: ArtifactManager;
  private evaluator: ExperimentEvaluator;
  private limits: Readonly<ResearchLimits>;
  private policy = new SecurityPolicy();
  private readFile: (file: string) => string;

  constructor(store: ResearchStore, artifacts: ArtifactManager, options: ExperimentOptions = {}) {
    this.store = store;
    this.artifacts = artifacts;
    this.limits = options.limits ?? DEFAULT_RESEARCH_LIMITS;
    this.evaluator = new ExperimentEvaluator(this.limits);
    this.readFile = options.readFile ?? ((file) => new TextDecoder("utf-8", { fatal: true }).decode(fs.readFileSync(file)));
  }

  async create(spec: ExperimentSpecInput): Promise<ExperimentRecord> {
    validateSpec(spec);
    this.policy.validateId(spec.artifactId);
    if (spec.predecessorId) this.getExperiment(spec.predecessorId);
    const artifact = this.artifacts.get(spec.artifactId);
    if (artifact.mediaKind !== "csv" || artifact.state !== "ready") throw new Error("Somente CSV validado pode ser avaliado.");
    if (artifact.bytes > this.limits.maxCsvBytes) throw new Error("Artefato excede o limite de CSV.");
    if (artifact.sha256 !== spec.artifactSha256) throw new Error("Hash do artefato não corresponde à especificação.");
    const record = this.store.createRecord("experiments");
    const experiment: ExperimentRecord = { ...spec, id: record.id, createdAt: new Date().toISOString() };
    this.store.writeJson("experiments", record.id, "record.json", experiment);
    return experiment;
  }

  async evaluate(id: string): Promise<EvaluationRecord> {
    const experiment = this.getExperiment(id);
    let outcome: Omit<Partial<EvaluationResult>, "status"> & { status: "passed" | "failed" | "error"; error?: string };
    try {
      const artifact = this.artifacts.get(experiment.artifactId);
      if (artifact.sha256 !== experiment.artifactSha256) throw new Error("Hash do artefato diverge da especificação do experimento.");
      if (artifact.mediaKind !== "csv" || artifact.state !== "ready" || artifact.bytes > this.limits.maxCsvBytes) throw new Error("Artefato inelegível para avaliação CSV.");
      outcome = this.evaluator.evaluate(this.readFile(artifact.path), experiment);
    } catch (error) {
      outcome = { status: "error", error: sanitizeResearchError(error) };
    }
    const record = this.store.createRecord("evaluations");
    const evaluation: EvaluationRecord = { ...outcome, id: record.id, experimentId: id, createdAt: new Date().toISOString() };
    this.store.writeJson("evaluations", record.id, "record.json", evaluation);
    return evaluation;
  }

  getExperiment(id: string): ExperimentRecord {
    const experiment = this.store.readJson<ExperimentRecord>("experiments", id, "record.json");
    if (experiment.id !== id) throw new Error("Registro de experimento inconsistente.");
    validateSpec(experiment);
    return experiment;
  }

  getEvaluation(id: string): EvaluationRecord {
    const evaluation = this.store.readJson<EvaluationRecord>("evaluations", id, "record.json");
    if (evaluation.id !== id) throw new Error("Registro de avaliação inconsistente.");
    this.policy.validateId(evaluation.experimentId);
    return evaluation;
  }
}

function parseCsv(csv: string, maxRows: number): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let closedQuote = false;
  let endedRow = false;
  const pushField = () => { row.push(field); field = ""; closedQuote = false; };
  const pushRow = () => {
    pushField();
    rows.push(row);
    if (rows.length > maxRows + 1) throw new Error("CSV excede o limite de linhas.");
    row = [];
    endedRow = true;
  };
  for (let index = 0; index < csv.length; index++) {
    const char = csv[index];
    if (quoted) {
      if (char === '"') {
        if (csv[index + 1] === '"') { field += '"'; index++; }
        else { quoted = false; closedQuote = true; }
      } else field += char;
      endedRow = false;
      continue;
    }
    if (closedQuote && char !== "," && char !== "\n" && char !== "\r") throw new Error("Caractere inválido após campo CSV entre aspas.");
    if (char === '"') {
      if (field || closedQuote) throw new Error("Aspas inválidas em campo CSV.");
      quoted = true;
      endedRow = false;
    } else if (char === ",") { pushField(); endedRow = false; }
    else if (char === "\r") {
      if (csv[index + 1] !== "\n") throw new Error("Quebra de linha CSV inválida.");
      pushRow();
      index++;
    } else if (char === "\n") pushRow();
    else { field += char; endedRow = false; }
  }
  if (quoted) throw new Error("Campo CSV entre aspas não terminado.");
  if (!endedRow) pushRow();
  return rows;
}
