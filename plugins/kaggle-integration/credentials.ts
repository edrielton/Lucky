/**
 * Detecção de credenciais Kaggle sem ler ou expor valores secretos.
 *
 * Verifica:
 * 1. Variáveis de ambiente KAGGLE_API_TOKEN / KAGGLE_USERNAME + KAGGLE_KEY
 * 2. Arquivo ~/.kaggle/access_token (moderno)
 * 3. Arquivo ~/.kaggle/kaggle.json (legacy)
 *
 * Para arquivos, verifica permissões POSIX (não deve ser legível por grupo/outros)
 * e rejeita links simbólicos. Nunca retorna o conteúdo dos arquivos.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type CredentialSource = "none" | "environment" | "access-token-file" | "legacy-file";

export interface CredentialInspection {
  configured: boolean;
  source: CredentialSource;
  secure: boolean;
}

export interface AuthenticationStatus {
  configured: boolean;
  authenticated: boolean;
  source: CredentialSource;
  message?: string;
}

export interface CredentialFileProbe {
  exists: boolean;
  mode: number | null;
  symbolicLink: boolean;
}

export interface CredentialOptions {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  home?: string;
  fileProbe?: (file: string) => CredentialFileProbe;
}

function defaultFileProbe(file: string): CredentialFileProbe {
  try {
    const stat = fs.lstatSync(file);
    return { exists: true, mode: stat.mode & 0o777, symbolicLink: stat.isSymbolicLink() };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { exists: false, mode: null, symbolicLink: false };
    }
    throw error;
  }
}

/**
 * Detecta fontes de credenciais da CLI oficial Kaggle sem ler segredos.
 * O callback `authenticate` é invocado apenas para testar a conexão real
 * (ex: `kaggle datasets list --mine`) e nunca recebe nem retorna credenciais.
 */
export class CredentialManager {
  private authenticate: () => Promise<void>;
  private env: NodeJS.ProcessEnv;
  private platform: NodeJS.Platform;
  private accessTokenPath: string;
  private legacyPath: string;
  private fileProbe: (file: string) => CredentialFileProbe;

  constructor(authenticate: () => Promise<void>, options: CredentialOptions = {}) {
    this.authenticate = authenticate;
    this.env = options.env ?? process.env;
    this.platform = options.platform ?? process.platform;
    const home = options.home ?? os.homedir();
    this.accessTokenPath = path.join(home, ".kaggle", "access_token");
    this.legacyPath = path.join(home, ".kaggle", "kaggle.json");
    this.fileProbe = options.fileProbe ?? defaultFileProbe;
  }

  inspect(): CredentialInspection {
    if (this.env.KAGGLE_API_TOKEN || (this.env.KAGGLE_USERNAME && this.env.KAGGLE_KEY)) {
      return { configured: true, source: "environment", secure: true };
    }
    const access = this.fileProbe(this.accessTokenPath);
    if (access.exists) return { configured: true, source: "access-token-file", secure: this.fileIsSecure(access) };
    const legacy = this.fileProbe(this.legacyPath);
    if (legacy.exists) return { configured: true, source: "legacy-file", secure: this.fileIsSecure(legacy) };
    return { configured: false, source: "none", secure: true };
  }

  async checkAuthentication(): Promise<AuthenticationStatus> {
    const inspection = this.inspect();
    if (!inspection.configured) {
      return { configured: false, source: inspection.source, authenticated: false };
    }
    if (!inspection.secure) {
      return {
        configured: true,
        source: inspection.source,
        authenticated: false,
        message: "Credencial em arquivo inseguro; corrija permissões ou remova links simbólicos antes de autenticar.",
      };
    }
    try {
      await this.authenticate();
      return { configured: true, source: inspection.source, authenticated: true };
    } catch (error) {
      return {
        configured: true,
        source: inspection.source,
        authenticated: false,
        message: sanitizeError(error),
      };
    }
  }

  private fileIsSecure(file: CredentialFileProbe): boolean {
    if (file.symbolicLink) return false;
    if (this.platform === "win32") return true;
    if (file.mode === null) return true;
    return (file.mode & 0o077) === 0;
  }
}

/** Remove segredos e caracteres de controle de mensagens de erro. */
export function sanitizeError(value: unknown): string {
  const raw = value instanceof Error ? value.message : String(value);
  return raw
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(
      /(["']?(?:KAGGLE_(?:API_TOKEN|KEY|USERNAME)|api[_-]?key|access[_-]?token|key|token|password)["']?\s*[:=]\s*["']?)([^"',\s;}]+)/gi,
      "$1[REDACTED]"
    )
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[REDACTED]")
    .slice(0, 300);
}
