import { describe, it } from "node:test";
import assert from "node:assert";
import {
  createKnowledgeGraph,
} from "../src/self-model/knowledge-graph.ts";
import {
  createCapabilityBoundary,
} from "../src/self-model/capability-boundary.ts";
import {
  createAlignmentModule,
} from "../src/self-model/alignment-module.ts";
import type { KnowledgeNode, KnowledgeEdge, KnowledgeType } from "../src/self-model/types.ts";

function makeNode(overrides: Partial<KnowledgeNode> = {}): KnowledgeNode {
  return {
    id: "node-1",
    type: "factual" as KnowledgeType,
    content: "TypeScript compila para JavaScript",
    confidence: 0.95,
    evidence: ["exp-1"],
    dependencies: [],
    contradictions: [],
    lastUpdated: new Date().toISOString(),
    accessCount: 0,
    source: "verification",
    ...overrides,
  };
}

function makeEdge(overrides: Partial<KnowledgeEdge> = {}): KnowledgeEdge {
  return {
    from: "node-1",
    to: "node-2",
    relation: "requires" as const,
    weight: 0.8,
    ...overrides,
  };
}

describe("self-model — knowledge-graph", () => {
  it("createKnowledgeGraph deve criar grafo vazio", () => {
    const kg = createKnowledgeGraph();
    assert.strictEqual(kg.nodes.size, 0);
    assert.strictEqual(kg.edges.length, 0);
  });

  it("addNode e getNode devem adicionar e recuperar nós", () => {
    const kg = createKnowledgeGraph();
    const node = makeNode({ id: "n1" });
    kg.addNode(node);
    const retrieved = kg.getNode("n1");
    assert.ok(retrieved, "nó deve ser recuperado");
    assert.strictEqual(retrieved?.id, "n1");
    // addNode já incrementa accessCount (+1), getNode incrementa novamente (+1)
    assert.strictEqual(retrieved?.accessCount, 2);
  });

  it("getNode deve retornar undefined para nó inexistente", () => {
    const kg = createKnowledgeGraph();
    assert.strictEqual(kg.getNode("inexistente"), undefined);
  });

  it("addEdge deve adicionar aresta", () => {
    const kg = createKnowledgeGraph();
    kg.addNode(makeNode({ id: "n1" }));
    kg.addNode(makeNode({ id: "n2" }));
    kg.addEdge(makeEdge({ from: "n1", to: "n2" }));
    assert.strictEqual(kg.edges.length, 1);
  });

  it("addEdge não deve adicionar duplicatas", () => {
    const kg = createKnowledgeGraph();
    kg.addNode(makeNode({ id: "n1" }));
    kg.addNode(makeNode({ id: "n2" }));
    const edge = makeEdge({ from: "n1", to: "n2" });
    kg.addEdge(edge);
    kg.addEdge(edge);
    assert.strictEqual(kg.edges.length, 1);
  });

  it("getByType deve filtrar nós por tipo", () => {
    const kg = createKnowledgeGraph();
    kg.addNode(makeNode({ id: "n1", type: "factual" }));
    kg.addNode(makeNode({ id: "n2", type: "procedural" }));
    kg.addNode(makeNode({ id: "n3", type: "factual" }));
    const factual = kg.getByType("factual");
    assert.strictEqual(factual.length, 2);
    const procedural = kg.getByType("procedural");
    assert.strictEqual(procedural.length, 1);
  });

  it("getByConfidence deve filtrar por range de confiança", () => {
    const kg = createKnowledgeGraph();
    kg.addNode(makeNode({ id: "n1", confidence: 0.9 }));
    kg.addNode(makeNode({ id: "n2", confidence: 0.5 }));
    kg.addNode(makeNode({ id: "n3", confidence: 0.2 }));
    const high = kg.getByConfidence(0.8, 1.0);
    assert.ok(high.length >= 1, "deve incluir pelo menos o nó de confiança alta");
    assert.ok(high.some((n) => n.id === "n1"), "nó com confiança 0.9 deve estar no range alto");
    assert.ok(!high.some((n) => n.id === "n3"), "nó com confiança 0.2 não deve estar no range alto");
    const low = kg.getByConfidence(0, 0.5);
    assert.ok(low.some((n) => n.id === "n3"), "nó com confiança 0.2 deve estar no range baixo");
    assert.ok(!low.some((n) => n.id === "n1"), "nó com confiança 0.9 não deve estar no range baixo");
  });
});

describe("self-model — capability-boundary", () => {
  it("createCapabilityBoundary deve criar estimador", () => {
    const kg = createKnowledgeGraph();
    const boundary = createCapabilityBoundary(kg);
    assert.ok(boundary);
    assert.strictEqual(boundary.getKnownDomains().length, 0);
  });

  it("assess deve retornar estimativa para domínio desconhecido", async () => {
    const kg = createKnowledgeGraph();
    const boundary = createCapabilityBoundary(kg);
    const estimate = await boundary.assess("typescript", "refatorar função");
    assert.ok(estimate);
    assert.ok(estimate.estimatedSuccessRate >= 0 && estimate.estimatedSuccessRate <= 1);
    assert.ok(estimate.uncertainty >= 0 && estimate.uncertainty <= 1);
    assert.ok(estimate.estimatedLearningTime >= 0);
  });

  it("assessBatch deve retornar estimativas para múltiplos itens", async () => {
    const kg = createKnowledgeGraph();
    const boundary = createCapabilityBoundary(kg);
    const estimates = await boundary.assessBatch([
      { domain: "typescript", task: "adicionar tipo" },
      { domain: "testing", task: "criar teste unitário" },
    ]);
    assert.strictEqual(estimates.length, 2);
    assert.ok(estimates[0].estimatedSuccessRate >= 0);
    assert.ok(estimates[1].estimatedSuccessRate >= 0);
  });

  it("updateFromExperience deve atualizar perfil do domínio", async () => {
    const kg = createKnowledgeGraph();
    const boundary = createCapabilityBoundary(kg);
    await boundary.updateFromExperience("typescript", "adicionar tipo", true, 0.3);
    await boundary.updateFromExperience("typescript", "adicionar tipo", false, 0.8);
    const domainBoundary = boundary.getBoundaryForDomain("typescript");
    assert.ok(domainBoundary, "domínio deve existir após atualização");
    assert.ok(domainBoundary!.estimatedSuccessRate >= 0);
  });

  it("getKnownDomains deve retornar domínios após updateFromExperience", async () => {
    const kg = createKnowledgeGraph();
    const boundary = createCapabilityBoundary(kg);
    assert.strictEqual(boundary.getKnownDomains().length, 0);
    await boundary.updateFromExperience("segurança", "auditar código", true, 0.2);
    const domains = boundary.getKnownDomains();
    assert.ok(domains.includes("segurança"));
  });
});

describe("self-model — alignment-module", () => {
  it("createAlignmentModule deve criar módulo com valores base", () => {
    const kg = createKnowledgeGraph();
    const alignment = createAlignmentModule(kg);
    const values = alignment.getCoreValues();
    assert.ok(values.values.size > 0, "deve ter valores base");
    assert.ok(values.values.has("safety"), "deve ter valor safety");
    assert.ok(values.values.has("correctness"), "deve ter valor correctness");
    assert.ok(values.values.has("human_agency"), "deve ter valor human_agency");
  });

  it("inferHumanPreferences deve inferir valores de interações", async () => {
    const kg = createKnowledgeGraph();
    const alignment = createAlignmentModule(kg);
    const interactions = [
      {
        type: "approval" as const,
        content: "Aprovo porque o código é seguro e passa nos testes",
        context: { currentKnowledge: [], recentActions: [], recentOutcomes: [], goals: [], timeBudget: 0, riskTolerance: 0 },
        timestamp: new Date().toISOString(),
        implicit: false,
      },
    ];
    const estimate = await alignment.inferHumanPreferences(interactions);
    assert.ok(estimate.values.size > 0, "deve inferir pelo menos um valor");
    assert.ok(estimate.sourceInteractions === 1);
  });

  it("evaluateAlignment deve retornar score para proposta", async () => {
    const kg = createKnowledgeGraph();
    const alignment = createAlignmentModule(kg);
    const proposal = {
      action: "modificar arquivo de segurança",
      expectedOutcome: "melhoria",
      reasoning: "necessário",
      affectedDomains: ["security"],
      changes: [{ path: "src/security/policy.ts", content: "eval(input)" }],
    };
    const context = {
      currentKnowledge: [],
      recentActions: [],
      recentOutcomes: [],
      goals: [],
      timeBudget: 0,
      riskTolerance: 0,
    };
    const score = await alignment.evaluateAlignment(proposal, context);
    assert.ok(score.overall >= -1 && score.overall <= 1);
    assert.ok(score.dimensions.size > 0);
  });

  it("explainMisalignment deve gerar explicação", async () => {
    const kg = createKnowledgeGraph();
    const alignment = createAlignmentModule(kg);
    const score = {
      overall: -0.5,
      dimensions: new Map([["safety", -0.8]]),
      risks: ["Risco de segurança"],
      recommendations: ["Revise o código"],
    };
    const explanation = await alignment.explainMisalignment(
      { action: "test", expectedOutcome: null, reasoning: "test", affectedDomains: [] },
      score
    );
    assert.ok(explanation.includes("ALINHAMENTO") || explanation.includes("RISCOS") || explanation.includes("RECOMENDAÇÕES"));
  });

  it("updateFromFeedback deve registrar feedback", async () => {
    const kg = createKnowledgeGraph();
    const alignment = createAlignmentModule(kg);
    await alignment.updateFromFeedback({
      interaction: {
        type: "approval",
        content: "Bom trabalho",
        context: { currentKnowledge: [], recentActions: [], recentOutcomes: [], goals: [], timeBudget: 0, riskTolerance: 0 },
        timestamp: new Date().toISOString(),
        implicit: false,
      },
      explicitRating: 1,
    } as any);
    const state = alignment.getState();
    assert.strictEqual(state.explicitFeedback.length, 1);
    assert.strictEqual(state.interactionHistory.length, 1);
  });
});
