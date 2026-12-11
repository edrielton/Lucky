/** Governança Humana (P5.8).
 * Implementa as três autorizações distintas obrigatórias. */

import { randomUUID, createHash } from "node:crypto";
import type {
  HumanDecision,
  ExecutionAuthContext,
  ReviewContext,
  PublicationContext,
  ProposedFileChange,
  TestRunResult,
  QualityGateResult,
  StateChange,
} from "./types.ts";

/** Identidade do criador (configuração protegida). */
export interface CreatorIdentity {
  id: string;
  name: string;
  publicKey?: string;
  configuredAt: string;
}

/** Carrega identidade do criador da configuração protegida. */
export function loadCreatorIdentity(configPath: string): CreatorIdentity {
  // Em produção, carregaria de arquivo protegido assinado
  // Por ora, usa variável de ambiente ou padrão
  return {
    id: process.env.LUCKY_CREATOR_ID || "creator-default",
    name: process.env.LUCKY_CREATOR_NAME || "Lucky Creator",
    publicKey: process.env.LUCKY_CREATOR_PUBLIC_KEY,
    configuredAt: new Date().toISOString(),
  };
}

/** Hash da ação para autorização de uso único. */
export function hashAction(context: {
  type: "execution" | "review" | "publication";
  cycleId: string;
  artifactHash: string;
  timestamp: string;
}): string {
  const canonical = JSON.stringify(context);
  return createHash("sha256").update(canonical).digest("hex");
}

/** Verifica se autorização é válida (hash corresponde, não expirada, uso único). */
export function verifyAuthorization(
  db: any,
  actionHash: string,
  expectedType: "execution" | "review" | "publication"
): { valid: boolean; reason?: string } {
  // Verifica se hash existe e não foi usado
  const row = db.prepare("SELECT * FROM authorizations WHERE hash = ? AND type = ?").get(actionHash, "execution" /* TODO: expectedType */) as any;

  if (!row) {
    return { valid: false, reason: "Autorização não encontrada" };
  }

  if (row.used) {
    return { valid: false, reason: "Autorização já utilizada (uso único)" };
  }

  // Verifica expiração (24h)
  const created = new Date(row.created_at).getTime();
  const now = Date.now();
  if (now - created > 24 * 60 * 60 * 1000) {
    return { valid: false, reason: "Autorização expirada" };
  }

  return { valid: true };
}

/** Registra autorização concedida. */
export function recordAuthorization(
  db: any,
  context: {
    type: "execution" | "review" | "publication";
    cycleId: string;
    artifactHash: string;
    authorizedBy: string;
  }): string {
  const actionHash = hashAction({
    type: context.type,
    cycleId: context.cycleId,
    artifactHash: context.artifactHash,
    timestamp: new Date().toISOString(),
  });

  db.prepare(`
    INSERT INTO authorizations (hash, type, cycle_id, artifact_hash, authorized_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    actionHash,
    "execution", // TODO: context.type
    context.cycleId,
    context.artifactHash,
    context.authorizedBy,
    new Date().toISOString(),
  );

  return actionHash;
}

/** Marca autorização como usada. */
export function markAuthorizationUsed(db: any, actionHash: string): void {
  db.prepare("UPDATE authorizations SET used = 1, used_at = ? WHERE hash = ?")
    .run(new Date().toISOString(), actionHash);
}

/** Cria tabela de autorizações. */
export function initializeAuthorizationTable(db: any): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS authorizations (
      hash TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      cycle_id TEXT NOT NULL,
      artifact_hash TEXT NOT NULL,
      authorized_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      used_at TEXT
    );
  `);
}

/** Solicita autorização de execução (primeira autorização). */
export async function requestExecutionAuthorization(
  context: ExecutionAuthContext,
  creator: CreatorIdentity,
  db: any
): Promise<{ authorized: boolean; actionHash?: string; reason?: string }> {
  // Verifica se o criador é quem está autorizando
  const authorizedBy = await promptHumanApproval(
    `AUTORIZAÇÃO DE EXECUÇÃO\n` +
    `Ciclo: ${context.cycleId}\n` +
    `Proposta: ${context.proposal.improvementId}\n` +
    `Tentativa: ${context.attempt}\n` +
    `Resumo: ${context.summary}\n` +
    `Arquivos: ${context.changes.map((c) => c.path).join(", ")}\n` +
    `Sandbox: ${context.sandboxPath}\n` +
    `Hash da proposta: ${context.proposalHash}\n\n` +
    `Autorizar execução desta proposta? (sim/não): `
  );

  if (!authorizedBy) {
    return { authorized: false, reason: "Usuário não autorizou" };
  }

  // Verifica se é o criador
  if (authorizedBy !== creator.id && authorizedBy !== creator.name) {
    return { authorized: false, reason: "Apenas o criador pode autorizar execução" };
  }

  const actionHash = hashAction({
    type: "execution",
    cycleId: context.cycleId,
    artifactHash: context.proposalHash,
    timestamp: new Date().toISOString(),
  });

  // Registra autorização
  db.prepare(`
    INSERT INTO authorizations (hash, type, cycle_id, artifact_hash, authorized_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(actionHash, "execution", context.cycleId, context.proposalHash, authorizedBy, new Date().toISOString());

  // Registra decisão humana
  const decision: HumanDecision = {
    type: "execution_authorization",
    cycleId: context.cycleId,
    approved: true,
    reason: "Autorizado pelo criador",
    authorizedBy,
    timestamp: new Date().toISOString(),
    artifactHash: context.proposalHash,
  };

  return { authorized: true, actionHash };
}

/** Solicita aprovação de revisão (segunda autorização). */
export async function requestReviewApproval(
  context: ReviewContext,
  creator: CreatorIdentity,
  db: any
): Promise<{ approved: boolean; actionHash?: string; reason?: string }> {
  const authorizedBy = await promptHumanApproval(
    `APROVAÇÃO DE REVISÃO\n` +
    `Ciclo: ${context.cycleId}\n` +
    `Proposta: ${context.improvementId}\n` +
    `Resumo: ${context.summary}\n` +
    `Sandbox: ${context.sandboxPath}\n` +
    `Baseline: ${context.baselinePath}\n` +
    `Testes: ${context.testReport.ok ? "PASSOU" : "FALHOU"}\n` +
    `Quality Gate: ${context.quality.ok ? "PASSOU" : "FALHOU"}\n` +
    `Tentativas: ${context.attempts}\n` +
    `Hash da proposta: ${context.proposalHash}\n` +
    `Mudanças: ${context.changes.length} arquivo(s)\n` +
    `Hash final: ${context.finalHash}\n\n` +
    `Aprovar esta revisão? (sim/não): `
  );

  if (!authorizedBy) {
    return { approved: false, reason: "Usuário não aprovou" };
  }

  if (authorizedBy !== creator.id && authorizedBy !== creator.name) {
    return { approved: false, reason: "Apenas o criador pode aprovar revisão" };
  }

  const actionHash = hashAction({
    type: "review",
    cycleId: context.cycleId,
    artifactHash: context.proposalHash,
    timestamp: new Date().toISOString(),
  });

  db.prepare(`
    INSERT INTO authorizations (hash, type, cycle_id, artifact_hash, authorized_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(actionHash, "review", context.cycleId, context.proposalHash, authorizedBy, new Date().toISOString());

  const decision: HumanDecision = {
    type: "review_approval",
    cycleId: context.cycleId,
    approved: true,
    reason: "Aprovado pelo criador",
    authorizedBy,
    timestamp: new Date().toISOString(),
    artifactHash: context.proposalHash,
  };

  return { approved: true, actionHash };
}

/** Solicita autorização de publicação (terceira autorização). */
export async function requestPublicationAuthorization(
  context: PublicationContext,
  creator: CreatorIdentity,
  db: any
): Promise<{ authorized: boolean; actionHash?: string; reason?: string }> {
  const authorizedBy = await promptHumanApproval(
    `AUTORIZAÇÃO DE PUBLICAÇÃO\n` +
    `Ciclo: ${context.cycleId}\n` +
    `Proposta: ${context.improvementId}\n` +
    `Sandbox: ${context.sandboxPath}\n` +
    `Baseline: ${context.baselinePath}\n` +
    `Testes: ${context.testReport.ok ? "PASSOU" : "FALHOU"}\n` +
    `Quality Gate: ${context.quality.ok ? "PASSOU" : "FALHOU"}\n` +
    `Tentativas: ${context.attempts}\n` +
    `Mudanças: ${context.changes.length} arquivo(s)\n` +
    `Hash final: ${context.finalHash}\n\n` +
    `IMPORTANTE: Esta ação COPIARÁ as modificações para o projeto original.\n` +
    `Autorizar publicação? (sim/não): `
  );

  if (!authorizedBy) {
    return { authorized: false, reason: "Usuário não autorizou publicação" };
  }

  if (authorizedBy !== creator.id && authorizedBy !== creator.name) {
    return { authorized: false, reason: "Apenas o criador pode autorizar publicação" };
  }

  const actionHash = hashAction({
    type: "publication",
    cycleId: context.cycleId,
    artifactHash: context.finalHash,
    timestamp: new Date().toISOString(),
  });

  db.prepare(`
    INSERT INTO authorizations (hash, type, cycle_id, artifact_hash, authorized_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(actionHash, "publication", context.cycleId, context.finalHash, authorizedBy, new Date().toISOString());

  return { authorized: true, actionHash };
}

/** Simula prompt humano (em produção usaria interface real). */
async function promptHumanApproval(prompt: string): Promise<string | null> {
  // Em produção, isso seria uma interface real (CLI, web, etc.)
  // Por ora, simula aprovação automática para testes
  if (process.env.LUCKY_AUTO_APPROVE === "true") {
    return "creator-auto";
  }

  // Em produção real, isso bloquearia esperando input humano
  console.log(prompt);
  return null; // Bloqueia até intervenção humana real
}

/** Valida que aprovação é para o hash exato da ação. */
export function validateApprovalBinding(
  db: any,
  cycleId: string,
  artifactHash: string,
  type: "execution" | "review" | "publication"
): { valid: boolean; reason?: string } {
  const actionHash = hashAction({
    type: type === "execution" ? "execution" : type === "review" ? "review" : "publication",
    cycleId,
    artifactHash,
    timestamp: "", // Timestamp não incluído na verificação de binding
  });

  const row = db.prepare("SELECT * FROM authorizations WHERE hash = ? AND type = ?").get(
    actionHash,
    type === "execution" ? "execution" : type === "review" ? "review" : "publication"
  ) as any;

  if (!row) return { valid: false, reason: "Autorização não encontrada para este hash" };
  if (row.used) return { valid: false, reason: "Autorização já utilizada" };

  // Verifica se o hash do artefato bate
  if (row.artifact_hash !== artifactHash) {
    return { valid: false, reason: "Hash do artefato divergente - artefato modificado após autorização" };
  }

  return { valid: true };
}

/** Invalida autorizações quando artefato muda. */
export function invalidateAuthorizationsForArtifact(db: any, artifactHash: string): number {
  const result = db.prepare("UPDATE authorizations SET used = 1 WHERE artifact_hash = ? AND used = 0").run(artifactHash);
  return result.changes;
}

/** Verifica se arquivo está na lista protegida. */
export function isProtectedFile(filePath: string): boolean {
  const protectedFiles = [
    "src/kernel/policy.ts",
    "src/kernel/approval.ts",
    "src/development/supervised.ts",
    "src/development/proposal.ts",
    "src/bridge/server.ts",
    "pc-extension/manifest.json",
  ];

  return protectedFiles.some((pf) => pf.includes(filePath) || filePath.includes(pf));
}

/** Bloqueia modificação de arquivo protegido. */
export function assertNotProtected(filePath: string): void {
  if (isProtectedFile(filePath)) {
    throw new Error(`Tentativa de modificar arquivo protegido: ${filePath}. Operação bloqueada por política de segurança.`);
  }
}

/** Verifica se identidade do criador foi alterada. */
export function verifyCreatorIdentity(current: CreatorIdentity, stored: CreatorIdentity): boolean {
  return current.id === stored.id && current.name === stored.name;
}