/**
 * Adaptador sobre a Kaggle CLI 2.2.6.
 *
 * Executa o binário ~/Lucky/.venv-kaggle/bin/kaggle via child_process.spawn
 * com shell: false, allowlist de variáveis de ambiente, timeout, limite de
 * saída e sanitização de erros. Nunca exibe credenciais em mensagens de erro.
 */

import { spawn } from "node:child_process";
import path from "node:path";
import os from "node:os";

export interface KaggleCommandResult {
  stdout: string;
  exitCode: number | null;
  timedOut: boolean;
}

export interface KaggleCommandOptions {
  cwd: string;
  timeoutMs: number;
  maxOutputBytes: number;
  env: NodeJS.ProcessEnv;
}

export interface KaggleCommandRunner {
  run(args: readonly string[], options: KaggleCommandOptions): Promise<KaggleCommandResult>;
}

/** Variáveis de ambiente permitidas para o processo Kaggle. */
const ENV_ALLOWLIST = [
  "PATH", "HOME", "USERPROFILE", "SYSTEMROOT", "COMSPEC", "PATHEXT", "TEMP", "TMP",
  "SSL_CERT_FILE", "SSL_CERT_DIR", "REQUESTS_CA_BUNDLE", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY",
  "KAGGLE_API_TOKEN", "KAGGLE_USERNAME", "KAGGLE_KEY", "KAGGLE_CONFIG_DIR",
];

/** Chaves secretas que devem ser redigidas de mensagens de erro. */
const SECRET_KEYS = ["KAGGLE_API_TOKEN", "KAGGLE_KEY", "KAGGLE_USERNAME"];

/** Expande ~ para o diretório home do usuário. */
function expandHome(p: string): string {
  if (p.startsWith("~/") || p === "~") {
    const home = os.homedir();
    return p === "~" ? home : path.join(home, p.slice(2));
  }
  return p;
}

export function buildKaggleEnvironment(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { PYTHONIOENCODING: "utf-8" };
  for (const key of ENV_ALLOWLIST) {
    if (source[key] !== undefined) env[key] = source[key];
  }
  return env;
}

/** Redige valores de chaves secretas de uma string de erro. */
function redactSecrets(message: string, env: NodeJS.ProcessEnv): string {
  let result = message;
  for (const key of SECRET_KEYS) {
    const secret = env[key];
    if (secret) {
      result = result.split(secret).join("[REDACTED]");
    }
  }
  return result;
}

export class SpawnKaggleRunner implements KaggleCommandRunner {
  private executable: string;

  constructor(executable = "kaggle") {
    this.executable = expandHome(executable);
  }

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
          try { child.kill("SIGTERM"); } catch { /* ignore */ }
          return;
        }
        const text = chunk.toString("utf8");
        if (target === "stdout") stdout += text;
        else stderr += text;
      };

      child.stdout.on("data", (chunk: Buffer) => append(chunk, "stdout"));
      child.stderr.on("data", (chunk: Buffer) => append(chunk, "stderr"));

      const timer = setTimeout(() => {
        timedOut = true;
        try { child.kill("SIGTERM"); } catch { /* ignore */ }
        const force = setTimeout(() => {
          try { child.kill("SIGKILL"); } catch { /* ignore */ }
        }, 2_000);
        force.unref();
      }, options.timeoutMs);

      const finish = (callback: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        callback();
      };

      child.once("error", (error: Error & { code?: string }) => {
        finish(() => {
          if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            reject(new Error("CLI Kaggle não encontrada. Instale Python 3.11+ e a CLI oficial Kaggle."));
          } else {
            reject(new Error(`Falha ao executar CLI Kaggle: ${error.message}`));
          }
        });
      });

      child.once("close", (exitCode: number | null) => {
        finish(() => {
          if (exceeded) {
            reject(new Error("Limite de saída do processo Kaggle excedido."));
            return;
          }
          if (timedOut) {
            resolve({ stdout, exitCode, timedOut: true });
            return;
          }
          if (exitCode !== 0) {
            const raw = (stderr.trim() || stdout.trim() || `Kaggle CLI encerrou com código ${exitCode ?? "desconhecido"}.`);
            reject(new Error(redactSecrets(raw, options.env)));
            return;
          }
          resolve({ stdout, exitCode, timedOut: false });
        });
      });
    });
  }
}

export class KaggleClient {
  private runner: KaggleCommandRunner;
  private cwd: string;
  private env: NodeJS.ProcessEnv;

  constructor(options: { runner?: KaggleCommandRunner; cwd: string; env?: NodeJS.ProcessEnv }) {
    if (!path.isAbsolute(options.cwd)) {
      throw new Error("O cwd da CLI Kaggle deve ser absoluto e confiável.");
    }
    this.runner = options.runner ?? new SpawnKaggleRunner();
    this.cwd = options.cwd;
    this.env = options.env ?? buildKaggleEnvironment();
  }

  async execute(args: readonly string[]): Promise<KaggleCommandResult> {
    try {
      const result = await this.runner.run(args, {
        cwd: this.cwd,
        timeoutMs: 30_000,
        maxOutputBytes: 1024 * 1024,
        env: this.env,
      });
      if (result.timedOut) throw new Error("Tempo limite da operação Kaggle excedido.");
      if (result.exitCode !== 0) throw new Error(`Kaggle CLI encerrou com código ${result.exitCode ?? "desconhecido"}.`);
      return result;
    } catch (error) {
      const err = error as Error & { code?: string };
      if (err.code === "ENOENT") {
        throw new Error("CLI Kaggle não encontrada. Instale Python 3.11+ e a CLI oficial Kaggle.");
      }
      let message = err.message;
      message = redactSecrets(message, this.env);
      throw new Error(message);
    }
  }

  /** Verifica se o binário da CLI é acessível (não autentica). */
  async ping(): Promise<boolean> {
    try {
      await this.execute(["--version"]);
      return true;
    } catch {
      return false;
    }
  }
}
