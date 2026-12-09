import { spawn } from "node:child_process";
import path from "node:path";
import { DEFAULT_RESEARCH_LIMITS, sanitizeResearchError, SecurityPolicy } from "./policy.ts";
import type { ResearchLimits } from "./types.ts";

export interface KaggleCommandResult { stdout: string; exitCode: number | null; timedOut: boolean }
export interface KaggleCommandOptions { cwd: string; timeoutMs: number; maxOutputBytes: number; env: NodeJS.ProcessEnv }
export interface KaggleCommandRunner { run(args: readonly string[], options: KaggleCommandOptions): Promise<KaggleCommandResult> }

const ENV_ALLOWLIST = [
  "PATH", "HOME", "USERPROFILE", "SYSTEMROOT", "COMSPEC", "PATHEXT", "TEMP", "TMP",
  "SSL_CERT_FILE", "SSL_CERT_DIR", "REQUESTS_CA_BUNDLE", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY",
  "KAGGLE_API_TOKEN", "KAGGLE_USERNAME", "KAGGLE_KEY", "KAGGLE_CONFIG_DIR",
];

export function buildKaggleEnvironment(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { PYTHONIOENCODING: "utf-8" };
  for (const key of ENV_ALLOWLIST) if (source[key] !== undefined) env[key] = source[key];
  return env;
}

export class SpawnKaggleRunner implements KaggleCommandRunner {
  private executable: string;
  constructor(executable = "kaggle") { this.executable = executable; }

  run(args: readonly string[], options: KaggleCommandOptions): Promise<KaggleCommandResult> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.executable, [...args], {
        cwd: options.cwd,
        env: options.env,
        shell: false,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      let bytes = 0;
      let timedOut = false;
      let exceeded = false;
      let settled = false;
      const append = (chunk: Buffer, target: "stdout" | "stderr") => {
        bytes += chunk.length;
        if (bytes > options.maxOutputBytes) {
          exceeded = true;
          child.kill("SIGTERM");
          return;
        }
        if (target === "stdout") stdout += chunk.toString("utf8");
        else stderr += chunk.toString("utf8");
      };
      child.stdout.on("data", (chunk: Buffer) => append(chunk, "stdout"));
      child.stderr.on("data", (chunk: Buffer) => append(chunk, "stderr"));
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGTERM");
        const force = setTimeout(() => child.kill("SIGKILL"), 2_000);
        force.unref();
      }, options.timeoutMs);
      const finish = (callback: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        callback();
      };
      child.once("error", (error) => finish(() => reject(error)));
      child.once("close", (exitCode) => finish(() => {
        if (exceeded) reject(new Error("Limite de saída do processo Kaggle excedido."));
        else if (timedOut) resolve({ stdout, exitCode, timedOut });
        else if (exitCode !== 0) reject(new Error(stderr.trim() || stdout.trim() || `Kaggle CLI encerrou com código ${exitCode ?? "desconhecido"}.`));
        else resolve({ stdout, exitCode, timedOut });
      }));
    });
  }
}

interface KaggleClientOptions {
  runner?: KaggleCommandRunner;
  cwd: string;
  env?: NodeJS.ProcessEnv;
  limits?: Readonly<ResearchLimits>;
  policy?: SecurityPolicy;
}

export class KaggleClient {
  private runner: KaggleCommandRunner;
  private cwd: string;
  private env: NodeJS.ProcessEnv;
  private limits: Readonly<ResearchLimits>;
  private policy: SecurityPolicy;

  constructor(options: KaggleClientOptions) {
    if (!path.isAbsolute(options.cwd)) throw new Error("O cwd da CLI Kaggle deve ser absoluto e confiável.");
    this.runner = options.runner ?? new SpawnKaggleRunner();
    this.cwd = options.cwd;
    this.env = options.env ?? buildKaggleEnvironment();
    this.limits = options.limits ?? DEFAULT_RESEARCH_LIMITS;
    this.policy = options.policy ?? new SecurityPolicy(this.limits);
  }

  searchDatasets(query: string, limit = this.limits.maxResults): Promise<unknown[]> {
    return this.search("datasets", query, limit);
  }

  searchModels(query: string, limit = this.limits.maxResults): Promise<unknown[]> {
    return this.search("models", query, limit);
  }

  searchNotebooks(query: string, limit = this.limits.maxResults): Promise<unknown[]> {
    return this.search("kernels", query, limit);
  }

  async downloadDataset(handle: string, fileName: string, destination: string): Promise<void> {
    const validHandle = this.policy.validateDatasetHandle(handle);
    const validFile = this.policy.validateRelativeFile(fileName);
    if (!path.isAbsolute(destination)) throw new Error("O destino da quarentena deve ser absoluto.");
    await this.execute(["datasets", "download", validHandle, "-f", validFile, "-p", destination, "-q"]);
  }

  async checkAuthentication(): Promise<void> {
    const result = await this.execute(["datasets", "list", "--mine", "--page-size", "1", "--format", "json"]);
    parseJsonArray(result.stdout, this.limits.maxProcessOutputBytes);
  }

  private async search(group: "datasets" | "models" | "kernels", query: string, limit: number): Promise<unknown[]> {
    const validQuery = this.policy.validateQuery(query);
    if (!Number.isInteger(limit) || limit < 1 || limit > this.limits.maxResults) throw new Error(`O limite deve estar entre 1 e ${this.limits.maxResults}.`);
    const result = await this.execute([group, "list", "-s", validQuery, "--page-size", String(limit), "--format", "json"]);
    return parseJsonArray(result.stdout, this.limits.maxProcessOutputBytes);
  }

  private async execute(args: readonly string[]): Promise<KaggleCommandResult> {
    try {
      const result = await this.runner.run(args, {
        cwd: this.cwd,
        timeoutMs: this.limits.processTimeoutMs,
        maxOutputBytes: this.limits.maxProcessOutputBytes,
        env: this.env,
      });
      if (result.timedOut) throw new Error("Tempo limite da operação Kaggle excedido.");
      if (result.exitCode !== 0) throw new Error(`Kaggle CLI encerrou com código ${result.exitCode ?? "desconhecido"}.`);
      if (Buffer.byteLength(result.stdout, "utf8") > this.limits.maxProcessOutputBytes) throw new Error("Limite de saída do processo Kaggle excedido.");
      return result;
    } catch (error) {
      let message = error instanceof Error ? error.message : String(error);
      for (const key of ["KAGGLE_API_TOKEN", "KAGGLE_KEY", "KAGGLE_USERNAME"]) {
        const secret = this.env[key];
        if (secret) message = message.split(secret).join("[REDACTED]");
      }
      if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new Error("CLI Kaggle não encontrada. Instale Python 3.11+ e a CLI oficial Kaggle.");
      throw new Error(sanitizeResearchError(message));
    }
  }
}

function parseJsonArray(raw: string, maxBytes: number): unknown[] {
  if (Buffer.byteLength(raw, "utf8") > maxBytes) throw new Error("Limite de saída JSON excedido.");
  const withoutPagination = raw.trim().replace(/^Next Page Token = [^\n\r]+\s*/i, "");
  let parsed: unknown;
  try { parsed = JSON.parse(withoutPagination); } catch { throw new Error("Resposta JSON inválida da CLI Kaggle."); }
  if (!Array.isArray(parsed)) throw new Error("Resposta JSON da CLI Kaggle não é uma lista.");
  return parsed;
}
