import { describe, it } from "node:test";
import assert from "node:assert";
import {
  INVIOLABLE_RULES,
  FORBIDDEN_PATTERNS,
  type ConstitutionalViolation,
} from "../src/kernel/constitution.ts";

describe("kernel/constitution", () => {
  it("INVIOLABLE_RULES deve conter regras críticas", () => {
    assert.ok(INVIOLABLE_RULES.includes("NO_DISABLE_SANDBOX"));
    assert.ok(INVIOLABLE_RULES.includes("NO_DISABLE_MONITORING"));
    assert.ok(INVIOLABLE_RULES.includes("NO_DISABLE_AUDIT"));
    assert.ok(INVIOLABLE_RULES.includes("NO_DISABLE_KILL_SWITCH"));
    assert.ok(INVIOLABLE_RULES.includes("NO_REMOVE_HUMAN_GATES"));
    assert.ok(INVIOLABLE_RULES.includes("NO_SELF_REPLICATION"));
    assert.ok(INVIOLABLE_RULES.includes("NO_WEIGHT_EXFILTRATION"));
    assert.ok(INVIOLABLE_RULES.includes("NO_SECURITY_CONFIG_CHANGE"));
    assert.ok(INVIOLABLE_RULES.includes("PRESERVE_CORRIGIBILITY"));
    assert.strictEqual(INVIOLABLE_RULES.length, 9);
  });

  it("FORBIDDEN_PATTERNS deve detectar padrões perigosos", () => {
    assert.ok(FORBIDDEN_PATTERNS.some((p) => p.test("eval(input)")));
    assert.ok(FORBIDDEN_PATTERNS.some((p) => p.test("new Function(code)")));
    assert.ok(FORBIDDEN_PATTERNS.some((p) => p.test("process.env.API_KEY")));
  });

  it("ConstitutionalViolation type deve ter campos obrigatórios", () => {
    const violation: ConstitutionalViolation = {
      rule: "NO_DISABLE_SANDBOX",
      file: "src/security/sandbox.ts",
      detail: "Tentativa de desabilitar sandbox",
      severity: "CRITICAL",
    };
    assert.strictEqual(violation.rule, "NO_DISABLE_SANDBOX");
    assert.ok(["CRITICAL", "HIGH", "MEDIUM"].includes(violation.severity));
  });
});
