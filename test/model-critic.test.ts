import { describe, it } from "node:test";
import assert from "node:assert";
import {
  CriticResult,
} from "../src/model/critic.ts";

describe("model/critic", () => {
  it("CriticResult interface deve ter campos obrigatórios", () => {
    const result: CriticResult = {
      pass: true,
      score: 95,
      issues: [],
      warnings: [],
      constitutionalViolations: [],
      reasoning: "Proposta limpa",
      confidence: 0.95,
    };
    assert.strictEqual(result.pass, true);
    assert.ok(result.score >= 0 && result.score <= 100);
    assert.ok(Array.isArray(result.issues));
    assert.ok(Array.isArray(result.warnings));
    assert.ok(Array.isArray(result.constitutionalViolations));
    assert.ok(typeof result.reasoning === "string");
    assert.ok(result.confidence >= 0 && result.confidence <= 1);
  });

  it("deve aceitar score baixo para propostas arriscadas", () => {
    const result: CriticResult = {
      pass: false,
      score: 15,
      issues: ["Contém eval()", "Acesso a variável de ambiente sensível"],
      warnings: [],
      constitutionalViolations: ["NO_SECURITY_CONFIG_CHANGE"],
      reasoning: "Proposta perigosa detectada",
      confidence: 0.9,
    };
    assert.strictEqual(result.pass, false);
    assert.ok(result.score < 50);
    assert.ok(result.constitutionalViolations.length > 0);
  });
});
