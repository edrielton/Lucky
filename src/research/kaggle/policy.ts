import path from "node:path";
import type { ResearchLimits } from "./types.ts";

export const DEFAULT_RESEARCH_LIMITS: Readonly<ResearchLimits> = Object.freeze({
  maxResults: 20,
  processTimeoutMs: 30_000,
  maxProcessOutputBytes: 1024 * 1024,
  maxDownloadBytes: 25 * 1024 * 1024,
  maxCsvBytes: 2 * 1024 * 1024,
  maxCsvRows: 100_000,
  maxPromptEvidenceBytes: 64 * 1024,
});

const DATASET_HANDLE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,100}\/[A-Za-z0-9][A-Za-z0-9._-]{0,150}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SECRET_ARGUMENT = /(?:KAGGLE_(?:KEY|API_TOKEN|USERNAME)\s*=|Bearer\s+[A-Za-z0-9])/i;

export function sanitizeResearchError(value: unknown): string {
  const raw = value instanceof Error ? value.message : String(value);
  return raw
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/(["']?(?:KAGGLE_(?:API_TOKEN|KEY|USERNAME)|api[_-]?key|access[_-]?token|key|token|password)["']?\s*[:=]\s*["']?)([^"',\s;}]+)/gi, "$1[REDACTED]")
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[REDACTED]")
    .slice(0, 300);
}

export class SecurityPolicy {
  readonly limits: Readonly<ResearchLimits>;

  constructor(limits: Readonly<ResearchLimits> = DEFAULT_RESEARCH_LIMITS) {
    this.limits = limits;
  }

  validateQuery(value: string): string {
    if (typeof value !== "string") throw new Error("A consulta deve ser texto.");
    const query = value.trim();
    if (!query || query.length > 200 || /[\u0000-\u001f\u007f]/.test(query)) throw new Error("A consulta deve ter entre 1 e 200 caracteres, sem controles.");
    if (SECRET_ARGUMENT.test(query)) throw new Error("Credenciais não são permitidas em argumentos de pesquisa.");
    return query;
  }

  validateDatasetHandle(value: string): string {
    if (typeof value !== "string" || !DATASET_HANDLE.test(value)) throw new Error("Handle de dataset inválido; use owner/dataset.");
    return value;
  }

  validateRelativeFile(value: string): string {
    if (typeof value !== "string" || !value || value.length > 500 || value.includes("\0") || value.includes("\\")) throw new Error("Nome de arquivo inválido.");
    if (path.posix.isAbsolute(value) || path.win32.isAbsolute(value) || /^[a-zA-Z]:/.test(value)) throw new Error("O arquivo deve usar caminho relativo POSIX.");
    const parts = value.split("/");
    if (parts.some((part) => !part || part === "." || part === ".." || /[\u0000-\u001f\u007f]/.test(part))) throw new Error("Traversal ou componente de arquivo inválido.");
    if (SECRET_ARGUMENT.test(value)) throw new Error("Credenciais não são permitidas em nomes de arquivo.");
    return value;
  }

  validateId(value: string): string {
    if (typeof value !== "string" || !UUID.test(value)) throw new Error("Identificador de pesquisa inválido.");
    return value;
  }
}
