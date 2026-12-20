/**
 * Webhook Integrations for Verifiable Improvement
 * 
 * Sends notifications to external systems (Slack, Jira, SIEM, etc.)
 * when verification results, certifications, or rollbacks occur.
 */

import type {
  VerifiableImprovementProof,
  VerificationResult,
  VerificationStatus,
  CertificationPackage,
  CertificationSummary,
  ImprovementCommit,
  RollbackDecision,
  RollbackExecutionResult,
  WebhookEventType,
  WebhookPayload,
  WebhookConfig,
  WebhookFilter,
  WebhookDeliveryResult,
} from "../types.ts";

import { createHash } from "node:crypto";
import { Audit } from "../../kernel/audit.ts";

/**
 * Webhook manager
 */
export class WebhookManager {
  private webhooks: Map<string, WebhookConfig> = new Map();
  private audit: Audit;
  private deliveryHistory: WebhookDeliveryResult[] = [];
  private maxHistory = 1000;
  
  constructor(audit?: Audit) {
    this.audit = audit || new Audit(null as any);
  }
  
  /**
   * Register a webhook
   */
  registerWebhook(config: Omit<WebhookConfig, "id">): WebhookConfig {
    const id = `webhook-${createHash("sha256").update(config.url + Date.now().toString()).digest("hex").slice(0, 12)}`;
    const fullConfig: WebhookConfig = { ...config, id };
    this.webhooks.set(id, fullConfig);
    this.audit.log("webhook", "registered", `Webhook registered: ${config.name} (${id})`);
    return fullConfig;
  }
  
  /**
   * Unregister a webhook
   */
  unregisterWebhook(id: string): boolean {
    const webhook = this.webhooks.get(id);
    if (!webhook) return false;
    this.webhooks.delete(id);
    this.audit.log("webhook", "unregistered", `Webhook unregistered: ${webhook.name} (${id})`);
    return true;
  }
  
  /**
   * Update webhook configuration
   */
  updateWebhook(id: string, updates: Partial<WebhookConfig>): WebhookConfig | null {
    const webhook = this.webhooks.get(id);
    if (!webhook) return null;
    const updated = { ...webhook, ...updates, id };
    this.webhooks.set(id, updated);
    this.audit.log("webhook", "updated", `Webhook updated: ${webhook.name} (${id})`);
    return updated;
  }
  
  /**
   * Get webhook by ID
   */
  getWebhook(id: string): WebhookConfig | undefined {
    return this.webhooks.get(id);
  }
  
  /**
   * List all webhooks
   */
  listWebhooks(): WebhookConfig[] {
    return Array.from(this.webhooks.values());
  }
  
  /**
   * Get delivery history
   */
  getDeliveryHistory(limit = 100): WebhookDeliveryResult[] {
    return this.deliveryHistory.slice(-limit);
  }
  
  /**
   * Send webhook for an event
   */
  async sendWebhook(
    event: WebhookEventType,
    data: any,
    options: { minVerifiabilityLevel?: string } = {}
  ): Promise<WebhookDeliveryResult[]> {
    const payload = this.createPayload(event, data);
    const results: WebhookDeliveryResult[] = [];
    
    for (const webhook of this.webhooks.values()) {
      if (!webhook.enabled) continue;
      if (!webhook.events.includes(event)) continue;
      if (!this.matchesFilter(webhook, payload, options)) continue;
      
      const result = await this.deliverWebhook(webhook, payload);
      results.push(result);
      this.recordDelivery(result);
    }
    
    return results;
  }
  
  /**
   * Create signed webhook payload
   */
  private createPayload(event: WebhookEventType, data: any): WebhookPayload {
    const payload: WebhookPayload = {
      event,
      timestamp: new Date().toISOString(),
      signature: "",
      data,
    };
    
    // Will be signed per-webhook with their secret
    return payload;
  }
  
  /**
   * Check if payload matches webhook filter
   */
  private matchesFilter(webhook: WebhookConfig, payload: WebhookPayload, options: any): boolean {
    const filter = webhook.filter;
    const data = payload.data;
    
    if (filter.minVerifiabilityLevel && data.verifiabilityLevel) {
      const levels = ["none", "tested", "formally_verified", "certified"];
      const payloadLevel = levels.indexOf(data.verifiabilityLevel);
      const filterLevel = levels.indexOf(filter.minVerifiabilityLevel);
      if (payloadLevel < filterLevel) return false;
    }
    
    if (filter.verificationTools?.length && data.toolsUsed) {
      const hasTool = data.toolsUsed.some((t: string) => filter.verificationTools!.includes(t));
      if (!hasTool) return false;
    }
    
    if (filter.certificationTypes?.length && data.targetCertification) {
      if (!filter.certificationTypes.includes(data.targetCertification)) return false;
    }
    
    if (filter.custom && !filter.custom(payload)) return false;
    
    return true;
  }
  
  /**
   * Deliver webhook to endpoint
   */
  private async deliverWebhook(webhook: WebhookConfig, payload: WebhookPayload): Promise<WebhookDeliveryResult> {
    const startTime = Date.now();
    let attempts = 0;
    let lastError: string | undefined;
    
    // Sign payload for this webhook
    const signedPayload = this.signPayload(payload, webhook.secret);
    
    while (attempts <= webhook.retryPolicy.maxRetries) {
      attempts++;
      
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), webhook.timeoutMs);
        
        const response = await fetch(webhook.url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Webhook-Signature": signedPayload.signature,
            "X-Webhook-Timestamp": signedPayload.timestamp,
            "X-Webhook-Event": payload.event,
            ...webhook.headers,
          },
          body: JSON.stringify(signedPayload),
          signal: controller.signal,
        });
        
        clearTimeout(timeoutId);
        
        const responseBody = await response.text();
        
        if (response.ok) {
          return {
            webhookId: webhook.id,
            event: payload.event,
            success: true,
            statusCode: response.status,
            responseBody,
            durationMs: Date.now() - startTime,
            attempts,
            timestamp: new Date().toISOString(),
          };
        } else {
          lastError = `HTTP ${response.status}: ${responseBody}`;
        }
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
      }
      
      // Wait before retry
      if (attempts <= webhook.retryPolicy.maxRetries) {
        const delay = webhook.retryPolicy.retryDelayMs * 
          Math.pow(webhook.retryPolicy.backoffMultiplier, attempts - 1);
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    }
    
    return {
      webhookId: webhook.id,
      event: payload.event,
      success: false,
      error: lastError,
      durationMs: Date.now() - startTime,
      attempts,
      timestamp: new Date().toISOString(),
    };
  }
  
  /**
   * Sign payload with webhook secret
   */
  private signPayload(payload: WebhookPayload, secret: string): WebhookPayload {
    const timestamp = new Date().toISOString();
    const payloadToSign = JSON.stringify({
      event: payload.event,
      timestamp,
      data: payload.data,
    });
    const signature = createHash("sha256").update(payloadToSign + secret).digest("hex");
    
    return { ...payload, timestamp, signature };
  }
  
  /**
   * Record delivery result
   */
  private recordDelivery(result: WebhookDeliveryResult): void {
    this.deliveryHistory.push(result);
    if (this.deliveryHistory.length > this.maxHistory) {
      this.deliveryHistory = this.deliveryHistory.slice(-this.maxHistory);
    }
    
    this.audit.log("webhook", result.success ? "delivered" : "failed", 
      `Webhook ${result.webhookId} for ${result.event}: ${result.success ? "OK" : result.error}`);
  }
  
  /**
   * Convenience methods for common events
   */
  async notifyProofGenerated(proof: VerifiableImprovementProof): Promise<void> {
    await this.sendWebhook("proof_generated", {
      proofId: proof.id,
      commitId: proof.commitId,
      hypothesisId: proof.hypothesisId,
      experimentId: proof.experimentId,
      verifiabilityLevel: proof.verifiabilityLevel,
      formalVerification: {
        allPassed: proof.formalVerification.allPassed,
        toolsUsed: proof.formalVerification.toolsUsed,
        overallStatus: proof.formalVerification.overallStatus,
      },
      certification: {
        targetCertification: proof.certification.targetCertification,
        complianceRate: proof.certification.complianceRate,
        overallStatus: proof.certification.overallStatus,
      },
      createdAt: proof.createdAt,
      contentHash: proof.contentHash,
    });
  }
  
  async notifyVerificationResult(result: VerificationResult): Promise<void> {
    const event: WebhookEventType = result.status === "verified" ? "verification_completed" : 
                                   result.status === "falsified" ? "verification_failed" : 
                                   "verification_completed";
    
    await this.sendWebhook(event, {
      verificationId: result.id,
      propertyId: result.propertyId,
      propertyName: result.propertyName,
      tool: result.tool,
      status: result.status,
      durationMs: result.durationMs,
      startTime: result.startTime,
      endTime: result.endTime,
      hasCounterexample: !!result.counterexample,
      statistics: result.statistics,
    });
  }
  
  async notifyCertificationUpdate(pkg: CertificationPackage): Promise<void> {
    const event: WebhookEventType = pkg.summary.overallStatus === "ready" ? "certification_ready" :
                                   pkg.summary.overallStatus === "not_ready" ? "certification_not_ready" :
                                   "certification_updated";
    
    await this.sendWebhook(event, {
      packageId: pkg.metadata.packageId,
      certificationType: pkg.metadata.certificationType,
      overallStatus: pkg.summary.overallStatus,
      complianceRate: pkg.summary.complianceRate,
      totalRequirements: pkg.summary.totalRequirements,
      satisfied: pkg.summary.satisfied,
      partiallySatisfied: pkg.summary.partiallySatisfied,
      notSatisfied: pkg.summary.notSatisfied,
      criticalGaps: pkg.summary.criticalGaps,
      assessmentPeriod: pkg.metadata.assessmentPeriod,
    });
  }
  
  async notifyRollbackTriggered(decision: RollbackDecision, commit: ImprovementCommit): Promise<void> {
    await this.sendWebhook("rollback_triggered", {
      commitId: commit.id,
      hypothesisId: commit.hypothesisId,
      trigger: decision.trigger,
      triggeredRules: decision.triggeredRules,
      severity: decision.severity,
      reason: decision.reason,
      evidence: decision.evidence,
      requiresApproval: decision.requiresApproval,
      timestamp: decision.timestamp,
    });
  }
  
  async notifyRollbackExecuted(result: RollbackExecutionResult): Promise<void> {
    const event: WebhookEventType = result.success ? "rollback_executed" : "rollback_failed";
    
    await this.sendWebhook(event, {
      commitId: result.commitId,
      snapshotId: result.snapshotId,
      success: result.success,
      reason: result.reason,
      executedAt: result.executedAt,
      executedBy: result.executedBy,
      approvalId: result.approvalId,
      error: result.error,
    });
  }
  
  async notifyCriticalPropertyFalsified(result: VerificationResult): Promise<void> {
    await this.sendWebhook("critical_property_falsified", {
      verificationId: result.id,
      propertyId: result.propertyId,
      propertyName: result.propertyName,
      tool: result.tool,
      status: result.status,
      counterexample: result.counterexample,
      output: result.output,
      timestamp: result.endTime,
    });
  }
}

/**
 * Create webhook manager
 */
export function createWebhookManager(audit?: Audit): WebhookManager {
  return new WebhookManager(audit);
}

/**
 * Predefined webhook templates
 */
export const WEBHOOK_TEMPLATES = {
  slack: (webhookUrl: string): Omit<WebhookConfig, "id"> => ({
    name: "Slack Notifications",
    url: webhookUrl,
    events: [
      "proof_generated",
      "verification_failed",
      "certification_ready",
      "certification_not_ready",
      "rollback_triggered",
      "rollback_executed",
      "rollback_failed",
      "critical_property_falsified",
    ],
    secret: createHash("sha256").update("slack-secret-" + Date.now()).digest("hex"),
    enabled: true,
    timeoutMs: 10000,
    retryPolicy: { maxRetries: 3, retryDelayMs: 1000, backoffMultiplier: 2 },
    headers: { "User-Agent": "Lucky-Webhook/1.0" },
    filter: {},
  }),
  
  jira: (webhookUrl: string): Omit<WebhookConfig, "id"> => ({
    name: "Jira Issue Creation",
    url: webhookUrl,
    events: [
      "verification_failed",
      "certification_not_ready",
      "rollback_triggered",
      "critical_property_falsified",
    ],
    secret: createHash("sha256").update("jira-secret-" + Date.now()).digest("hex"),
    enabled: true,
    timeoutMs: 30000,
    retryPolicy: { maxRetries: 2, retryDelayMs: 5000, backoffMultiplier: 2 },
    headers: { "User-Agent": "Lucky-Webhook/1.0", "Content-Type": "application/json" },
    filter: { minVerifiabilityLevel: "tested" },
  }),
  
  siem: (webhookUrl: string): Omit<WebhookConfig, "id"> => ({
    name: "SIEM Security Events",
    url: webhookUrl,
    events: [
      "critical_property_falsified",
      "rollback_triggered",
      "rollback_executed",
      "proof_generated",
    ],
    secret: createHash("sha256").update("siem-secret-" + Date.now()).digest("hex"),
    enabled: true,
    timeoutMs: 5000,
    retryPolicy: { maxRetries: 5, retryDelayMs: 500, backoffMultiplier: 1.5 },
    headers: { "User-Agent": "Lucky-Webhook/1.0" },
    filter: {},
  }),
  
  generic: (webhookUrl: string, events: WebhookEventType[] = []): Omit<WebhookConfig, "id"> => ({
    name: "Generic Webhook",
    url: webhookUrl,
    events: events.length > 0 ? events : [
      "proof_generated",
      "verification_completed",
      "verification_failed",
      "certification_updated",
      "rollback_triggered",
      "rollback_executed",
      "rollback_failed",
    ],
    secret: createHash("sha256").update("generic-secret-" + Date.now()).digest("hex"),
    enabled: true,
    timeoutMs: 10000,
    retryPolicy: { maxRetries: 3, retryDelayMs: 1000, backoffMultiplier: 2 },
    headers: { "User-Agent": "Lucky-Webhook/1.0" },
    filter: {},
  }),
};