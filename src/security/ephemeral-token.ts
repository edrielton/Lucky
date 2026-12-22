// SPDX-FileCopyrightText: 2026 Lucky Project
// SPDX-License-Identifier: MIT
// Lucky — tokens efêmeros de uso único (inspirado em agente-isabella/token-worker).
// Tokens para operações sensíveis (publicação, correção, evolução) com expiração e uso único.

import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const TOKEN_TTL_MS = 10 * 60 * 1000; // 10 minutos de validade
const MAX_USES = 1; // uso único

export interface EphemeralToken {
  token: string;
  hash: string;
  operation: string;
  createdAt: number;
  expiresAt: number;
  uses: number;
  maxUses: number;
  usedAt?: number;
}

export class EphemeralTokenStore {
  private tokens = new Map<string, EphemeralToken>();
  private readonly tokenDir: string;

  constructor(tokenDir?: string) {
    this.tokenDir = tokenDir ?? path.join(os.homedir(), ".lucky", "ephemeral-tokens");
    fs.mkdirSync(this.tokenDir, { recursive: true });
    this.carregar();
  }

  private arquivo(operation: string): string {
    return path.join(this.tokenDir, `${createHash("sha256").update(operation).digest("hex").slice(0, 16)}.json`);
  }

  private carregar(): void {
    try {
      const entries = fs.readdirSync(this.tokenDir);
      for (const entry of entries) {
        if (!entry.endsWith(".json")) continue;
        try {
          const data = JSON.parse(fs.readFileSync(path.join(this.tokenDir, entry), "utf8")) as EphemeralToken;
          this.tokens.set(data.token, data);
        } catch {
          // ignora arquivo corrompido
        }
      }
      this.limparExpirados();
    } catch {
      // diretório vazio ou inexistente
    }
  }

  private salvar(token: EphemeralToken): void {
    const opHash = createHash("sha256").update(token.operation).digest("hex").slice(0, 16);
    fs.writeFileSync(path.join(this.tokenDir, `${opHash}.json`), JSON.stringify(token, null, 2));
  }

  private limparExpirados(): void {
    const agora = Date.now();
    for (const [token, t] of this.tokens.entries()) {
      // Remove apenas tokens expirados (não usados). Tokens já usados
      // permanecem no mapa para que consumir() possa reportar "token_ja_usado".
      if (t.expiresAt < agora && t.uses < t.maxUses) {
        this.tokens.delete(token);
        try { fs.unlinkSync(this.arquivo(t.operation)); } catch {}
      }
    }
  }

  /**
   * Gera um token efêmero para uma operação sensível.
   * Retorna o token em texto puro (mostrar uma vez ao usuário) e seu hash.
   */
  gerar(operation: string, ttlMs = TOKEN_TTL_MS): { token: string; hash: string; expiresAt: number } {
    this.limparExpirados();
    const token = randomBytes(32).toString("hex");
    const hash = createHash("sha256").update(token).digest("hex");
    const agora = Date.now();
    const t: EphemeralToken = {
      token,
      hash,
      operation,
      createdAt: agora,
      expiresAt: agora + ttlMs,
      uses: 0,
      maxUses: MAX_USES,
    };
    this.tokens.set(token, t);
    this.salvar(t);
    return { token, hash, expiresAt: t.expiresAt };
  }

  /**
   * Valida e consome um token. Retorna true se o token é válido e ainda não foi usado.
   * Após a validação bem-sucedida, o token é marcado como usado (não pode ser reutilizado).
   */
  consumir(token: string): { ok: boolean; operation?: string; reason?: string } {
    this.limparExpirados();
    const t = this.tokens.get(token);
    if (!t) return { ok: false, reason: "token_invalido" };
    if (Date.now() > t.expiresAt) {
      this.tokens.delete(token);
      try { fs.unlinkSync(this.arquivo(t.operation)); } catch {}
      return { ok: false, reason: "token_expirado" };
    }
    if (t.uses >= t.maxUses) {
      return { ok: false, reason: "token_ja_usado" };
    }
    t.uses++;
    t.usedAt = Date.now();
    this.salvar(t);
    return { ok: true, operation: t.operation };
  }

  /** Verifica se um token existe e é válido (sem consumir). */
  validar(token: string): { ok: boolean; operation?: string; reason?: string } {
    this.limparExpirados();
    const t = this.tokens.get(token);
    if (!t) return { ok: false, reason: "token_invalido" };
    if (Date.now() > t.expiresAt) return { ok: false, reason: "token_expirado" };
    if (t.uses >= t.maxUses) return { ok: false, reason: "token_ja_usado" };
    return { ok: true, operation: t.operation };
  }

  /** Lista operações pendentes (útil para auditoria). */
  listarPendentes(): Array<{ operation: string; expiresAt: number; uses: number; maxUses: number }> {
    this.limparExpirados();
    return Array.from(this.tokens.values())
      .filter((t) => t.uses < t.maxUses)
      .map((t) => ({
        operation: t.operation,
        expiresAt: t.expiresAt,
        uses: t.uses,
        maxUses: t.maxUses,
      }));
  }

  /** Revoga um token (invalida antes do uso). */
  revogar(token: string): boolean {
    const t = this.tokens.get(token);
    if (!t) return false;
    this.tokens.delete(token);
    try { fs.unlinkSync(this.arquivo(t.operation)); } catch {}
    return true;
  }

  /** Conta tokens ativos (para métricas). */
  contarAtivos(): number {
    this.limparExpirados();
    return this.tokens.size;
  }
}

// Instância singleton
export const ephemeralTokens = new EphemeralTokenStore();
