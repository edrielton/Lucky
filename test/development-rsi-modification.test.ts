import { describe, it } from "node:test";
import assert from "node:assert";
import {
  generateFileContent,
} from "../src/development/rsi/modification.ts";

function makeProposal(strategy: string, improvementId = "test-001"): any {
  return {
    improvementId,
    strategy,
    affectedFiles: ["src/novo-arquivo.ts"],
  };
}

describe("development/rsi/modification — TODO A7: conteúdo baseado na estratégia", () => {
  it("deve gerar conteúdo diferente para estratégia de introduzir interfaces", () => {
    const content = generateFileContent("src/interfaces.ts", makeProposal("Introduzir interfaces e injeção de dependência"));
    assert.ok(content.includes("interface"), "deve conter palavra-chave 'interface'");
    assert.ok(!content.includes("TODO"), "não deve conter TODO");
  });

  it("deve gerar conteúdo diferente para estratégia de extrair utilitário", () => {
    const content = generateFileContent("src/utils.ts", makeProposal("Extrair função/utilitário comum"));
    assert.ok(content.includes("export"), "deve conter export");
    assert.ok(!content.includes("TODO"), "não deve conter TODO");
  });

  it("deve gerar conteúdo diferente para estratégia de dividir função", () => {
    const content = generateFileContent("src/funcoes.ts", makeProposal("Dividir função em menores (Single Responsibility)"));
    assert.ok(content.includes("export"), "deve conter export");
    assert.ok(!content.includes("TODO"), "não deve conter TODO");
  });

  it("deve gerar conteúdo diferente para estratégia de otimizar complexidade", () => {
    const content = generateFileContent("src/algoritmo.ts", makeProposal("Otimizar algoritmo/complexidade"));
    assert.ok(content.includes("export"), "deve conter export");
    assert.ok(!content.includes("TODO"), "não deve conter TODO");
  });

  it("deve gerar conteúdo diferente para estratégia de remover segredos", () => {
    const content = generateFileContent("src/config.ts", makeProposal("Remover segredos do código"));
    assert.ok(!content.includes("TODO"), "não deve conter TODO");
    assert.ok(content.includes("export"), "deve conter export");
  });

  it("deve gerar conteúdo para estratégia desconhecida (fallback)", () => {
    const content = generateFileContent("src/outro.ts", makeProposal("Estratégia desconhecida"));
    assert.ok(content.includes("export"), "deve conter export");
    assert.ok(!content.includes("TODO"), "não deve conter TODO");
  });

  it("deve incluir o header com improvementId e strategy", () => {
    const content = generateFileContent("src/teste.ts", makeProposal("Qualquer estratégia", "meu-id-123"));
    assert.ok(content.includes("meu-id-123"), "deve incluir o improvementId");
    assert.ok(content.includes("Qualquer estratégia"), "deve incluir a strategy");
  });
});
