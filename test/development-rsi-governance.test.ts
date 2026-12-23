import { describe, it } from "node:test";
import assert from "node:assert";
import Database from "node:sqlite";
import {
  verifyAuthorization,
  recordAuthorization,
  initializeAuthorizationTable,
  hashAction,
} from "../src/development/rsi/governance.ts";

function nowIso(): string {
  return new Date().toISOString();
}

function createTestDb(): Database.DatabaseSync {
  const db = new Database.DatabaseSync(":memory:");
  initializeAuthorizationTable(db);
  return db;
}

function insertAuthorization(
  db: Database.DatabaseSync,
  hash: string,
  type: "execution" | "review" | "publication",
  cycleId: string,
  artifactHash: string,
  authorizedBy: string
): void {
  db.prepare(
    "INSERT INTO authorizations (hash, type, cycle_id, artifact_hash, authorized_by, created_at) VALUES (?, ?, ?, ?, ?, ?)"
  ).run(hash, type, cycleId, artifactHash, authorizedBy, nowIso());
}

describe("development/rsi/governance — TODO A2/A3: expectedType e context.type", () => {
  it("verifyAuthorization deve usar o expectedType fornecido na consulta SQL", () => {
    const db = createTestDb();

    // Registra uma autorização do tipo "execution"
    const hashExec = hashAction({
      type: "execution",
      cycleId: "ciclo-1",
      artifactHash: "artefato-1",
      timestamp: nowIso(),
    });
    insertAuthorization(db, hashExec, "execution", "ciclo-1", "artefato-1", "criador");

    // Registra uma autorização do tipo "review"
    const hashReview = hashAction({
      type: "review",
      cycleId: "ciclo-1",
      artifactHash: "artefato-1",
      timestamp: nowIso(),
    });
    insertAuthorization(db, hashReview, "review", "ciclo-1", "artefato-1", "criador");

    // Verificar com expectedType="execution" deve encontrar a autorização de execution
    const resultExec = verifyAuthorization(db, hashExec, "execution");
    assert.ok(resultExec.valid, `esperado válido para execution, obteve: ${resultExec.reason}`);

    // Verificar com expectedType="review" para o hash de execution deve FALHAR (tipo diferente)
    const resultWrong = verifyAuthorization(db, hashExec, "review");
    assert.ok(!resultWrong.valid, `esperado inválido ao verificar execution com expectedType=review`);

    // Verificar com expectedType="review" deve encontrar a autorização de review
    const resultReview = verifyAuthorization(db, hashReview, "review");
    assert.ok(resultReview.valid, `esperado válido para review, obteve: ${resultReview.reason}`);
  });

  it("recordAuthorization deve inserir o context.type correto no SQL", () => {
    const db = createTestDb();

    const result = recordAuthorization(db, {
      type: "publication",
      cycleId: "ciclo-2",
      artifactHash: "artefato-2",
      authorizedBy: "criador",
    });

    assert.ok(result, "deve retornar o actionHash");

    // Verifica que a autorização foi registrada com o tipo "publication"
    const verify = verifyAuthorization(db, result, "publication");
    assert.ok(verify.valid, `esperado válido para publication, obteve: ${verify.reason}`);

    // Verifica que NÃO é encontrado com tipo "execution" (que era o hardcoded antigo)
    const verifyWrong = verifyAuthorization(db, result, "execution");
    assert.ok(!verifyWrong.valid, "não deve ser encontrado com tipo execution quando foi registrado como publication");
  });
});
