import { describe, it } from "node:test";
import assert from "node:assert";
import Database from "node:sqlite";
import {
  DashboardGenerator,
  InMemoryDashboardProvider,
} from "../src/verifiable-improvement/dashboard/generator.ts";
import {
  WebhookManager,
  createWebhookManager,
  WEBHOOK_TEMPLATES,
} from "../src/verifiable-improvement/integrations/webhooks.ts";

async function makeAudit(): Promise<any> {
  const db = new Database.DatabaseSync(":memory:");
  db.exec(`CREATE TABLE IF NOT EXISTS audit(
    id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT, kind TEXT, tool TEXT, summary TEXT, prev TEXT, hash TEXT)`);
  const { Audit } = await import("../src/kernel/audit.ts");
  return new Audit(db);
}

// Mock de DashboardDataProvider com dados simples
function createMockProvider(): any {
  return {
    proofs: [],
    verificationResults: [],
    certificationPackage: null,
    timelineEvents: [],
    async getAllProofs() { return this.proofs; },
    async getVerificationResults() { return this.verificationResults; },
    async getCertificationPackage() { return this.certificationPackage; },
    async getImprovementMetrics() {
      return {
        totalCycles: this.proofs.length,
        improvementsPromoted: this.proofs.filter((p: any) => p.verifiabilityLevel !== "none").length,
        rollbacksPerformed: 0,
        averageCycleTimeMs: 0,
        verifiabilityDistribution: { none: 0, tested: 0, formally_verified: 0, certified: 0 },
        verificationPassRate: 0,
        certificationReadiness: 0,
        lastCycleAt: new Date().toISOString(),
      };
    },
    async getTimelineEvents() { return this.timelineEvents; },
  };
}

describe("verifiable-improvement — dashboard generator", () => {
  it("DashboardGenerator deve gerar HTML", async () => {
    const provider = createMockProvider();
    const generator = new DashboardGenerator(provider);
    const html = await generator.generateHTML();
    assert.ok(typeof html === "string");
    assert.ok(html.includes("<!DOCTYPE html>"));
    assert.ok(html.includes("Lucky Verifiable Improvement"));
  });

  it("DashboardGenerator deve gerar JSON", async () => {
    const provider = createMockProvider();
    const generator = new DashboardGenerator(provider);
    const json = await generator.generateJSON();
    assert.ok(json);
    assert.ok(json.view);
    assert.ok(json.config);
    assert.ok(json.improvementMetrics);
  });

  it("InMemoryDashboardProvider deve adicionar e recuperar proofs", async () => {
    const provider = new InMemoryDashboardProvider();
    const proof = {
      id: "proof-1",
      commitId: "commit-001",
      hypothesisId: "hyp-001",
      experimentId: "exp-001",
      verifiabilityLevel: "tested" as const,
      createdAt: new Date().toISOString(),
      contentHash: "abc123",
      formalVerification: {
        allPassed: true,
        toolsUsed: ["coq"],
        overallStatus: "verified",
        properties: [],
        results: [],
      },
      certification: {
        targetCertification: "ISO-27001",
        complianceRate: 0.8,
        overallStatus: "needs_work",
        requirements: [],
        evidence: [],
      },
    } as any;
    provider.addProof(proof);
    const proofs = await provider.getAllProofs();
    assert.strictEqual(proofs.length, 1);
    assert.strictEqual(proofs[0].id, "proof-1");
  });

  it("InMemoryDashboardProvider deve calcular métricas", async () => {
    const provider = new InMemoryDashboardProvider();
    const proof = {
      id: "proof-1",
      commitId: "commit-001",
      hypothesisId: "hyp-001",
      experimentId: "exp-001",
      verifiabilityLevel: "formally_verified" as const,
      createdAt: new Date().toISOString(),
      contentHash: "abc123",
      formalVerification: {
        allPassed: true,
        toolsUsed: ["coq"],
        overallStatus: "verified",
        properties: [],
        results: [],
      },
      certification: {
        targetCertification: "ISO-27001",
        complianceRate: 0.9,
        overallStatus: "ready",
        requirements: [],
        evidence: [],
      },
    } as any;
    provider.addProof(proof);
    const metrics = await provider.getImprovementMetrics();
    assert.strictEqual(metrics.totalCycles, 1);
    assert.strictEqual(metrics.improvementsPromoted, 1);
    assert.strictEqual(metrics.verificationPassRate, 100);
    assert.strictEqual(metrics.verifiabilityDistribution.formally_verified, 1);
  });
});

describe("verifiable-improvement — webhooks", () => {
  it("WebhookManager deve registrar e listar webhooks", async () => {
    const manager = new WebhookManager(await makeAudit());
    const config = manager.registerWebhook({
      name: "Slack",
      url: "https://hooks.slack.com/test",
      events: ["proof_generated"],
      secret: "secret-123",
      enabled: true,
      timeoutMs: 10000,
      retryPolicy: { maxRetries: 3, retryDelayMs: 1000, backoffMultiplier: 2 },
      headers: {},
      filter: {},
    });
    assert.ok(config.id);
    assert.strictEqual(config.name, "Slack");
    const webhooks = manager.listWebhooks();
    assert.strictEqual(webhooks.length, 1);
    assert.strictEqual(webhooks[0].id, config.id);
  });

  it("WebhookManager deve desregistrar webhook", async () => {
    const manager = new WebhookManager(await makeAudit());
    const config = manager.registerWebhook({
      name: "Test",
      url: "https://example.com/webhook",
      events: ["proof_generated"],
      secret: "secret",
      enabled: true,
      timeoutMs: 10000,
      retryPolicy: { maxRetries: 1, retryDelayMs: 100, backoffMultiplier: 1 },
      headers: {},
      filter: {},
    });
    assert.ok(manager.unregisterWebhook(config.id));
    assert.strictEqual(manager.listWebhooks().length, 0);
    assert.ok(!manager.unregisterWebhook("inexistente"));
  });

  it("WebhookManager deve obter webhook por ID", async () => {
    const manager = new WebhookManager(await makeAudit());
    const config = manager.registerWebhook({
      name: "GetById",
      url: "https://example.com",
      events: ["proof_generated"],
      secret: "secret",
      enabled: true,
      timeoutMs: 10000,
      retryPolicy: { maxRetries: 1, retryDelayMs: 100, backoffMultiplier: 1 },
      headers: {},
      filter: {},
    });
    const found = manager.getWebhook(config.id);
    assert.ok(found);
    assert.strictEqual(found?.name, "GetById");
    assert.strictEqual(manager.getWebhook("inexistente"), undefined);
  });

  it("createWebhookManager deve criar instância", async () => {
    const manager = createWebhookManager(await makeAudit());
    assert.ok(manager);
    assert.strictEqual(manager.listWebhooks().length, 0);
  });

  it("WEBHOOK_TEMPLATES deve ter templates válidos", () => {
    const slack = WEBHOOK_TEMPLATES.slack("https://hooks.slack.com/test");
    assert.strictEqual(slack.name, "Slack Notifications");
    assert.ok(slack.events.includes("proof_generated"));
    assert.ok(slack.enabled);

    const jira = WEBHOOK_TEMPLATES.jira("https://jira.example.com/webhook");
    assert.strictEqual(jira.name, "Jira Issue Creation");
    assert.ok(jira.events.includes("verification_failed"));

    const siem = WEBHOOK_TEMPLATES.siem("https://siem.example.com");
    assert.strictEqual(siem.name, "SIEM Security Events");

    const generic = WEBHOOK_TEMPLATES.generic("https://example.com");
    assert.strictEqual(generic.name, "Generic Webhook");
  });

  it("sendWebhook deve retornar resultados de entrega (sem rede)", async () => {
    const manager = new WebhookManager(await makeAudit());
    manager.registerWebhook({
      name: "Test Webhook",
      url: "https://localhost:1/webhook",
      events: ["proof_generated"],
      secret: "secret",
      enabled: true,
      timeoutMs: 1000,
      retryPolicy: { maxRetries: 0, retryDelayMs: 100, backoffMultiplier: 1 },
      headers: {},
      filter: {},
    });

    const results = await manager.sendWebhook("proof_generated", {
      proofId: "proof-1",
      verifiabilityLevel: "tested",
    } as any);
    assert.ok(Array.isArray(results));
    assert.strictEqual(results.length, 1);
    assert.ok(results[0].webhookId);
    assert.ok(results[0].event === "proof_generated");
    assert.ok(typeof results[0].success === "boolean");
    assert.ok(!results[0].success);
  });
});
