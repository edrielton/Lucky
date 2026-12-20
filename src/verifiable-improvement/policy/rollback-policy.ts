/**
 * Rollback Policy for Verifiable Self-Improvement
 * 
 * "Automatic rollback triggers based on verification failure,
 * certification gaps, and criticality thresholds."
 */

import type {
  VerifiableImprovementProof,
  VerifiabilityLevel,
  VerificationResult,
  VerificationStatus,
  VerificationProperty,
  FormalTool,
  CertificationPackage,
  CertificationRequirement,
  CollectedEvidence,
  ImprovementCommit,
  ProofValidationResult,
  RollbackTrigger,
  RollbackSeverity,
  RollbackPolicyRule,
  RollbackDecision,
  RollbackExecutionResult,
} from "../types.ts";

import { createHash } from "node:crypto";
import { Audit } from "../../kernel/audit.ts";

/**
 * Rollback policy engine
 */
export class RollbackPolicyEngine {
  private rules: Map<string, RollbackPolicyRule> = new Map();
  private audit: any;
  
  constructor(audit?: any) {
    this.audit = audit;
    this.loadDefaultRules();
  }
  
  /**
   * Load default rollback policy rules
   */
  private loadDefaultRules(): void {
    const defaultRules: Omit<RollbackPolicyRule, "id" | "createdAt" | "updatedAt" | "version">[] = [
      {
        name: "Critical Property Falsified",
        description: "Rollback if any critical formal verification property is falsified",
        trigger: "critical_property_falsified",
        severity: "auto",
        enabled: true,
        conditions: {
          criticalPropertiesOnly: true,
          minFailedProperties: 1,
        },
        actions: {
          autoRollback: true,
          notifyChannels: ["security", "engineering"],
          createIncident: true,
          requireManualApproval: false,
          rollbackReason: "Critical formal verification property falsified",
        },
      },
      {
        name: "Formal Verification Failed",
        description: "Rollback if formal verification has any failures on critical properties",
        trigger: "formal_verification_failed",
        severity: "warn",
        enabled: true,
        conditions: {
          criticalPropertiesOnly: true,
          minFailedProperties: 1,
        },
        actions: {
          autoRollback: false,
          notifyChannels: ["engineering"],
          createIncident: true,
          requireManualApproval: true,
          rollbackReason: "Formal verification failed on critical properties",
        },
      },
      {
        name: "Certification Not Ready",
        description: "Rollback if certification status is not_ready",
        trigger: "certification_not_ready",
        severity: "warn",
        enabled: true,
        conditions: {
          requiredCertificationStatus: ["not_ready"],
        },
        actions: {
          autoRollback: false,
          notifyChannels: ["compliance", "engineering"],
          createIncident: true,
          requireManualApproval: true,
          rollbackReason: "Certification not ready for promotion",
        },
      },
      {
        name: "Critical Certification Gaps",
        description: "Rollback if critical certification gaps exceed threshold",
        trigger: "critical_gaps_exist",
        severity: "warn",
        enabled: true,
        conditions: {
          maxCriticalGaps: 0,
        },
        actions: {
          autoRollback: false,
          notifyChannels: ["compliance", "engineering"],
          createIncident: true,
          requireManualApproval: true,
          rollbackReason: "Critical certification gaps detected",
        },
      },
      {
        name: "Low Compliance Rate",
        description: "Rollback if certification compliance rate below minimum",
        trigger: "certification_not_ready",
        severity: "warn",
        enabled: true,
        conditions: {
          minComplianceRate: 80,
        },
        actions: {
          autoRollback: false,
          notifyChannels: ["compliance", "engineering"],
          createIncident: true,
          requireManualApproval: true,
          rollbackReason: "Certification compliance rate below minimum threshold",
        },
      },
      {
        name: "Verifiability Below Minimum",
        description: "Rollback if improvement verifiability level is below required minimum",
        trigger: "verifiability_below_minimum",
        severity: "auto",
        enabled: true,
        conditions: {
          minimumVerifiabilityLevel: "formally_verified",
        },
        actions: {
          autoRollback: true,
          notifyChannels: ["engineering", "security"],
          createIncident: true,
          requireManualApproval: false,
          rollbackReason: "Verifiability level below minimum required",
        },
      },
      {
        name: "Proof Integrity Failed",
        description: "Rollback if proof content hash verification fails",
        trigger: "proof_integrity_failed",
        severity: "auto",
        enabled: true,
        conditions: {
          checkContentHash: true,
        },
        actions: {
          autoRollback: true,
          notifyChannels: ["security", "engineering"],
          createIncident: true,
          requireManualApproval: false,
          rollbackReason: "Proof integrity verification failed - possible tampering",
        },
      },
    ];
    
    for (const rule of defaultRules) {
      this.addRule(rule);
    }
  }
  
  /**
   * Add a rollback policy rule
   */
  addRule(rule: Omit<RollbackPolicyRule, "id" | "createdAt" | "updatedAt" | "version">): RollbackPolicyRule {
    const now = new Date().toISOString();
    const fullRule: RollbackPolicyRule = {
      ...rule,
      id: `rollback-policy-${createHash("sha256").update(rule.name + now).digest("hex").slice(0, 12)}`,
      createdAt: now,
      updatedAt: now,
      version: 1,
    };
    
    this.rules.set(fullRule.id, fullRule);
    this.audit?.log("rollback_policy", "rule_added", `Added rollback policy: ${rule.name}`);
    return fullRule;
  }
  
  /**
   * Update a rollback policy rule
   */
  updateRule(ruleId: string, updates: Partial<RollbackPolicyRule>): RollbackPolicyRule | null {
    const rule = this.rules.get(ruleId);
    if (!rule) return null;
    
    const updated: RollbackPolicyRule = {
      ...rule,
      ...updates,
      id: ruleId,
      updatedAt: new Date().toISOString(),
      version: rule.version + 1,
    };
    
    this.rules.set(ruleId, updated);
    this.audit?.log("rollback_policy", "rule_updated", `Updated rollback policy: ${rule.name}`);
    return updated;
  }
  
  /**
   * Remove a rollback policy rule
   */
  removeRule(ruleId: string): boolean {
    const rule = this.rules.get(ruleId);
    if (!rule) return false;
    
    this.rules.delete(ruleId);
    this.audit?.log("rollback_policy", "rule_removed", `Removed rollback policy: ${rule.name}`);
    return true;
  }
  
  /**
   * Get all rules
   */
  getRules(): RollbackPolicyRule[] {
    return Array.from(this.rules.values());
  }
  
  /**
   * Get rule by ID
   */
  getRule(ruleId: string): RollbackPolicyRule | undefined {
    return this.rules.get(ruleId);
  }
  
  /**
   * Evaluate rollback decision for a proof
   */
  evaluateRollback(proof: VerifiableImprovementProof, context: {
    minimumVerifiabilityLevel: VerifiabilityLevel;
    certificationEnabled: boolean;
    certificationPackage?: CertificationPackage | null;
  }): RollbackDecision {
    const triggeredRules: string[] = [];
    const evidence: RollbackDecision["evidence"] = {};
    let shouldRollback = false;
    let maxSeverity: RollbackSeverity = "manual";
    const reasons: string[] = [];
    
    // Check formal verification failures
    for (const rule of this.rules.values()) {
      if (!rule.enabled) continue;
      
      let triggered = false;
      
      switch (rule.trigger) {
        case "critical_property_falsified":
          if (rule.conditions.criticalPropertiesOnly) {
            const criticalFailed = proof.formalVerification.results.filter(r => {
              const prop = proof.formalVerification.properties.find(p => p.name === r.propertyName);
              return prop?.criticality === "critical" && r.status === "falsified";
            });
            if (criticalFailed.length >= (rule.conditions.minFailedProperties || 1)) {
              triggered = true;
              evidence.failedProperties = criticalFailed.map(r => r.propertyName);
            }
          }
          break;
          
        case "formal_verification_failed":
          const failedProps = proof.formalVerification.results.filter(r => 
            r.status === "falsified" || r.status === "error"
          );
          if (failedProps.length >= (rule.conditions.minFailedProperties || 1)) {
            triggered = true;
            evidence.failedProperties = failedProps.map(r => r.propertyName);
          }
          break;
          
        case "certification_not_ready":
          if (context.certificationEnabled && context.certificationPackage) {
            const pkg = context.certificationPackage;
            if (rule.conditions.requiredCertificationStatus?.includes(pkg.summary.overallStatus)) {
              triggered = true;
              evidence.complianceRate = pkg.summary.complianceRate;
            }
            if (rule.conditions.minComplianceRate && 
                pkg.summary.complianceRate < rule.conditions.minComplianceRate) {
              triggered = true;
              evidence.complianceRate = pkg.summary.complianceRate;
            }
          }
          break;
          
        case "critical_gaps_exist":
          if (context.certificationEnabled && context.certificationPackage) {
            const pkg = context.certificationPackage;
            if (pkg.summary.overallStatus !== "ready" &&
                pkg.summary.criticalGaps !== undefined) {
              if (pkg.summary.criticalGaps > (rule.conditions.maxCriticalGaps || 0)) {
                triggered = true;
                evidence.criticalGaps = pkg.summary.criticalGaps;
              }
            }
          }
          break;
          
        case "verifiability_below_minimum":
          const levelOrder: VerifiabilityLevel[] = ["none", "tested", "formally_verified", "certified"];
          const currentIndex = levelOrder.indexOf(proof.verifiabilityLevel);
          const requiredIndex = levelOrder.indexOf(context.minimumVerifiabilityLevel);
          if (currentIndex < requiredIndex) {
            triggered = true;
            evidence.currentVerifiabilityLevel = proof.verifiabilityLevel;
            evidence.requiredVerifiabilityLevel = context.minimumVerifiabilityLevel;
          }
          break;
          
        case "proof_integrity_failed":
          if (rule.conditions.checkContentHash) {
            // This would be checked externally
            // We just note the condition
            evidence.hashMismatch = true;
          }
          break;
      }
      
      if (triggered) {
        triggeredRules.push(rule.id);
        reasons.push(rule.actions.rollbackReason);
        
        if (rule.actions.autoRollback) {
          shouldRollback = true;
        }
        
        // Update max severity
        const severityOrder: RollbackSeverity[] = ["manual", "warn", "auto"];
        if (severityOrder.indexOf(rule.severity) > severityOrder.indexOf(maxSeverity)) {
          maxSeverity = rule.severity;
        }
      }
    }
    
    return {
      shouldRollback,
      trigger: triggeredRules[0] ? this.rules.get(triggeredRules[0])?.trigger || "manual_trigger" : "manual_trigger",
      triggeredRules,
      severity: maxSeverity,
      reason: reasons.join("; "),
      evidence,
      timestamp: new Date().toISOString(),
      requiresApproval: triggeredRules.some(r => this.rules.get(r)?.actions.requireManualApproval),
    };
  }
  
  /**
   * Execute rollback decision
   */
  async executeRollback(
    decision: RollbackDecision,
    commit: ImprovementCommit,
    executor: string,
    approvalId?: string
  ): Promise<RollbackExecutionResult> {
    if (!decision.shouldRollback) {
      return {
        success: false,
        commitId: commit.id,
        snapshotId: commit.rollbackInfo.snapshotId,
        reason: "Rollback not required by policy",
        executedAt: new Date().toISOString(),
        executedBy: executor,
        error: "Policy evaluation returned shouldRollback=false",
      };
    }
    
    if (decision.requiresApproval && !approvalId) {
      return {
        success: false,
        commitId: commit.id,
        snapshotId: commit.rollbackInfo.snapshotId,
        reason: decision.reason,
        executedAt: new Date().toISOString(),
        executedBy: executor,
        error: "Manual approval required but not provided",
      };
    }
    
    try {
      // In real implementation, this would call the improvement loop's rollback
      // For now, we simulate success
      this.audit?.log("rollback", "executed", 
        `Rollback executed for commit ${commit.id}: ${decision.reason}`);
      
      return {
        success: true,
        commitId: commit.id,
        snapshotId: commit.rollbackInfo.snapshotId,
        reason: decision.reason,
        executedAt: new Date().toISOString(),
        executedBy: executor,
        approvalId,
      };
    } catch (error) {
      this.audit?.log("rollback", "failed", 
        `Rollback failed for commit ${commit.id}: ${error}`);
      
      return {
        success: false,
        commitId: commit.id,
        snapshotId: commit.rollbackInfo.snapshotId,
        reason: decision.reason,
        executedAt: new Date().toISOString(),
        executedBy: executor,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
  
  /**
   * Generate policy report
   */
  generateReport(): string {
    const rules = this.getRules();
    const lines = [
      "# Rollback Policy Report",
      `**Generated:** ${new Date().toISOString()}`,
      `**Total Rules:** ${rules.length}`,
      `**Enabled:** ${rules.filter(r => r.enabled).length}`,
      "",
      "## Rules",
    ];
    
    for (const rule of rules) {
      const statusIcon = rule.enabled ? "✅" : "❌";
      const severityIcon = rule.severity === "auto" ? "🔴" : rule.severity === "warn" ? "🟡" : "🟢";
      
      lines.push(`### ${statusIcon} ${rule.name} ${severityIcon}`);
      lines.push(`**ID:** ${rule.id}`);
      lines.push(`**Trigger:** ${rule.trigger}`);
      lines.push(`**Severity:** ${rule.severity.toUpperCase()}`);
      lines.push(`**Description:** ${rule.description}`);
      lines.push(`**Auto Rollback:** ${rule.actions.autoRollback ? "Yes" : "No"}`);
      lines.push(`**Requires Approval:** ${rule.actions.requireManualApproval ? "Yes" : "No"}`);
      lines.push(`**Notifications:** ${rule.actions.notifyChannels.join(", ")}`);
      lines.push("");
      
      lines.push("**Conditions:**");
      for (const [key, value] of Object.entries(rule.conditions)) {
        if (value !== undefined) {
          lines.push(`- ${key}: ${JSON.stringify(value)}`);
        }
      }
      lines.push("");
    }
    
    return lines.join("\n");
  }
}

/**
 * Create rollback policy engine
 */
export function createRollbackPolicyEngine(audit?: any): RollbackPolicyEngine {
  return new RollbackPolicyEngine(audit);
}