import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { sanitizeResearchError } from "./policy.ts";

export type CredentialSource = "none" | "environment" | "access-token-file" | "legacy-file";
export interface CredentialInspection { configured: boolean; source: CredentialSource; secure: boolean }
export interface AuthenticationStatus { configured: boolean; authenticated: boolean; source: CredentialSource; message?: string }
export interface CredentialFileProbe { exists: boolean; mode: number | null; symbolicLink: boolean }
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
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { exists: false, mode: null, symbolicLink: false };
    throw error;
  }
}

/** Detects official CLI credential sources without reading or returning secrets. */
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
    if (!inspection.configured) return { configured: false, source: inspection.source, authenticated: false };
    if (!inspection.secure) return { configured: true, source: inspection.source, authenticated: false, message: "Credencial em arquivo inseguro; corrija permissões ou links antes de autenticar." };
    try {
      await this.authenticate();
      return { configured: true, source: inspection.source, authenticated: true };
    } catch (error) {
      return { configured: true, source: inspection.source, authenticated: false, message: sanitizeResearchError(error) };
    }
  }

  private fileIsSecure(file: CredentialFileProbe): boolean {
    if (file.symbolicLink) return false;
    return this.platform === "win32" || file.mode === null || (file.mode & 0o077) === 0;
  }
}
