/**
 * Dashboard Generator for Verifiable Improvement
 * 
 * Generates HTML dashboard and JSON API for visualization.
 */

import type {
  VerifiableImprovementProof,
  VerifiabilityLevel,
  VerificationResult,
  VerificationStatus,
  FormalTool,
  VerificationProperty,
  CertificationPackage,
  CertificationRequirement,
  CollectedEvidence,
  CertificationSummary,
  RequirementEvidence,
  VerificationContext,
  ProofValidationResult,
} from "../types.ts";

import type {
  VerificationSummary,
  CertificationDashboardSummary,
  ImprovementDashboardMetrics,
  ProofDetail,
  TimelineEvent,
  DashboardConfig,
  DashboardFilters,
  DashboardState,
  ChartDataPoint,
  VerificationTrend,
  CertificationProgress,
  ExportFormat,
} from "./types.ts";

import { DEFAULT_DASHBOARD_CONFIG } from "./types.ts";

import { createHash } from "node:crypto";
import { Audit } from "../../kernel/audit.ts";
import { DatabaseSync } from "node:sqlite";

/**
 * Dashboard data provider interface
 */
export interface DashboardDataProvider {
  getAllProofs(): Promise<VerifiableImprovementProof[]>;
  getVerificationResults(): Promise<VerificationResult[]>;
  getCertificationPackage(): Promise<CertificationPackage | null>;
  getImprovementMetrics(): Promise<{
    totalCycles: number;
    improvementsPromoted: number;
    rollbacksPerformed: number;
    averageCycleTimeMs: number;
    verifiabilityDistribution: Record<VerifiabilityLevel, number>;
    verificationPassRate: number;
    certificationReadiness: number;
    lastCycleAt: string;
  }>;
  getTimelineEvents(filters: DashboardFilters): Promise<TimelineEvent[]>;
}

/**
 * In-memory dashboard data provider
 */
export class InMemoryDashboardProvider implements DashboardDataProvider {
  private proofs: Map<string, VerifiableImprovementProof> = new Map();
  private verificationResults: VerificationResult[] = [];
  private certificationPackage: CertificationPackage | null = null;
  private timelineEvents: TimelineEvent[] = [];
  private audit: Audit;
  
  constructor(db?: DatabaseSync) {
    // Create in-memory SQLite database for audit if not provided
    const database = db || new DatabaseSync(':memory:');
    database.exec('CREATE TABLE IF NOT EXISTS audit (id TEXT PRIMARY KEY, type TEXT, action TEXT, message TEXT, timestamp TEXT)');
    this.audit = new Audit(database);
  }
  
  addProof(proof: VerifiableImprovementProof): void {
    this.proofs.set(proof.id, proof);
    this.addTimelineEvent({
      id: `event-${proof.id}`,
      type: "proof_generated",
      timestamp: proof.createdAt,
      proofId: proof.id,
      title: `Proof Generated: ${proof.verifiabilityLevel}`,
      description: `Commit ${proof.commitId} verified at ${proof.verifiabilityLevel} level`,
      verifiabilityLevel: proof.verifiabilityLevel,
      status: "success",
      metadata: { commitId: proof.commitId, hypothesisId: proof.hypothesisId },
    });
  }
  
  addVerificationResult(result: VerificationResult): void {
    this.verificationResults.push(result);
  }
  
  setCertificationPackage(pkg: CertificationPackage): void {
    this.certificationPackage = pkg;
  }
  
  addTimelineEvent(event: TimelineEvent): void {
    this.timelineEvents.push(event);
    if (this.timelineEvents.length > 1000) {
      this.timelineEvents = this.timelineEvents.slice(-1000);
    }
  }
  
  async getAllProofs(): Promise<VerifiableImprovementProof[]> {
    return Array.from(this.proofs.values()).sort((a, b) => 
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }
  
  async getVerificationResults(): Promise<VerificationResult[]> {
    return [...this.verificationResults].sort((a, b) => 
      new Date(b.endTime).getTime() - new Date(a.endTime).getTime()
    );
  }
  
  async getCertificationPackage(): Promise<CertificationPackage | null> {
    return this.certificationPackage;
  }
  
  async getImprovementMetrics() {
    const proofs = await this.getAllProofs();
    const verifiabilityDistribution: Record<VerifiabilityLevel, number> = {
      none: 0, tested: 0, formally_verified: 0, certified: 0
    };
    
    for (const p of proofs) {
      verifiabilityDistribution[p.verifiabilityLevel]++;
    }
    
    const formallyVerified = verifiabilityDistribution.formally_verified + verifiabilityDistribution.certified;
    const verificationPassRate = proofs.length > 0 ? (formallyVerified / proofs.length) * 100 : 0;
    
    return {
      totalCycles: Math.max(...proofs.map(p => parseInt(p.commitId.split("-")[1] || "0"), 0)),
      improvementsPromoted: proofs.filter(p => p.verifiabilityLevel !== "none").length,
      rollbacksPerformed: 0,
      averageCycleTimeMs: 0,
      verifiabilityDistribution,
      verificationPassRate,
      certificationReadiness: this.certificationPackage?.summary.complianceRate || 0,
      lastCycleAt: proofs[0]?.createdAt || new Date().toISOString(),
    };
  }
  
  async getTimelineEvents(filters: DashboardFilters): Promise<TimelineEvent[]> {
    let events = [...this.timelineEvents].sort((a, b) => 
      new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    );
    
    const now = Date.now();
    const ranges: Record<string, number> = {
      last_hour: 3600000,
      last_24h: 86400000,
      last_7d: 604800000,
      last_30d: 2592000000,
      all: Infinity,
    };
    const cutoff = now - (ranges[filters.timeRange] || ranges.last_24h);
    events = events.filter(e => new Date(e.timestamp).getTime() > cutoff);
    
    if (filters.verifiabilityLevels.length > 0) {
      events = events.filter(e => 
        !e.verifiabilityLevel || filters.verifiabilityLevels.includes(e.verifiabilityLevel)
      );
    }
    
    if (filters.cycleIds.length > 0) {
      events = events.filter(e => 
        !e.cycleId || filters.cycleIds.includes(e.cycleId)
      );
    }
    
    if (filters.searchQuery) {
      const q = filters.searchQuery.toLowerCase();
      events = events.filter(e => 
        e.title.toLowerCase().includes(q) || 
        e.description.toLowerCase().includes(q)
      );
    }
    
    return events.slice(0, filters.maxTimelineEvents || 100);
  }
}

/**
 * Dashboard HTML Generator
 */
export class DashboardGenerator {
  private provider: DashboardDataProvider;
  private config: DashboardConfig;
  
  constructor(provider: DashboardDataProvider, config: Partial<DashboardConfig> = {}) {
    this.provider = provider;
    this.config = { ...DEFAULT_DASHBOARD_CONFIG, ...config };
  }
  
  /**
   * Generate complete HTML dashboard
   */
  async generateHTML(): Promise<string> {
    const [
      proofs,
      verificationResults,
      certPackage,
      improvementMetrics,
      timelineEvents,
    ] = await Promise.all([
      this.provider.getAllProofs(),
      this.provider.getVerificationResults(),
      this.provider.getCertificationPackage(),
      this.provider.getImprovementMetrics(),
      this.provider.getTimelineEvents({
        timeRange: this.config.defaultTimeRange,
        verifiabilityLevels: [],
        verificationTools: [],
        certificationTypes: [],
        cycleIds: [],
        searchQuery: "",
        maxTimelineEvents: this.config.maxTimelineEvents,
      }),
    ]);
    
    const verificationSummary = this.computeVerificationSummary(verificationResults);
    const certificationSummary = this.computeCertificationSummary(certPackage);
    
    return this.renderHTML({
      proofs,
      verificationResults,
      certPackage,
      verificationSummary,
      certificationSummary,
      improvementMetrics,
      timelineEvents,
      config: this.config,
    });
  }
  
  /**
   * Generate JSON API response
   */
  async generateJSON(): Promise<DashboardState> {
    const [
      proofs,
      verificationResults,
      certPackage,
      improvementMetrics,
      timelineEvents,
    ] = await Promise.all([
      this.provider.getAllProofs(),
      this.provider.getVerificationResults(),
      this.provider.getCertificationPackage(),
      this.provider.getImprovementMetrics(),
      this.provider.getTimelineEvents({
        timeRange: this.config.defaultTimeRange,
        verifiabilityLevels: [],
        verificationTools: [],
        certificationTypes: [],
        cycleIds: [],
        searchQuery: "",
        maxTimelineEvents: this.config.maxTimelineEvents,
      }),
    ]);
    
    return {
      view: "overview",
      filters: {
        timeRange: this.config.defaultTimeRange,
        verifiabilityLevels: [],
        verificationTools: [],
        certificationTypes: [],
        cycleIds: [],
        searchQuery: "",
      },
      config: this.config,
      verificationSummary: this.computeVerificationSummary(verificationResults),
      certificationSummary: this.computeCertificationSummary(certPackage),
      improvementMetrics,
      timelineEvents,
      selectedProof: null,
      loading: false,
      error: null,
    };
  }
  
  /**
   * Generate proof detail view
   */
  async generateProofDetail(proofId: string): Promise<ProofDetail | null> {
    const proofs = await this.provider.getAllProofs();
    const proof = proofs.find(p => p.id === proofId);
    
    if (!proof) return null;
    
    return {
      proof,
      formalResults: proof.formalVerification.results.map(r => ({
        propertyName: r.propertyName,
        tool: r.tool,
        status: r.status,
        durationMs: r.durationMs,
        output: r.output,
        counterexample: r.counterexample ? JSON.stringify(r.counterexample, null, 2) : undefined,
        statistics: r.statistics,
      })),
      certificationEvidence: proof.certification.evidence.map(e => {
        const req = proof.certification.requirements.find(r => r.id === e.requirementId);
        const status: "satisfied" | "partially_satisfied" | "not_satisfied" = 
          proof.certification.overallStatus === "ready" ? "satisfied" :
          proof.certification.overallStatus === "needs_work" ? "partially_satisfied" : "not_satisfied";
        return {
          requirementId: e.requirementId,
          requirementTitle: req?.title || e.requirementId,
          status,
          evidenceCount: 1,
          verifiedCount: e.verified ? 1 : 0,
          gaps: req ? proof.certification.requirements
            .filter(r => r.id === e.requirementId)
            .flatMap(r => r.evidenceTypes.filter(et => !proof.certification.evidence.some(ev => ev.type === et && ev.verified)))
            : [],
        };
      }),
      relatedFiles: proof.formalVerification.properties.flatMap(p => 
        p.specification ? [p.specification] : []
      ),
    };
  }
  
  /**
   * Export dashboard data
   */
  async exportData(format: ExportFormat, filters: DashboardFilters): Promise<string> {
    const state = await this.generateJSON();
    const filteredEvents = await this.provider.getTimelineEvents(filters);
    state.timelineEvents = filteredEvents;
    
    switch (format) {
      case "json":
        return JSON.stringify(state, null, 2);
      case "csv":
        return this.toCSV(state.timelineEvents);
      case "markdown":
        return this.toMarkdown(state);
      case "pdf":
        return "PDF export not implemented - use markdown and convert";
      default:
        return JSON.stringify(state, null, 2);
    }
  }
  
  private computeVerificationSummary(results: VerificationResult[]): VerificationSummary {
    const byTool: Record<FormalTool, { verified: number; total: number }> = {
      "tla+": { verified: 0, total: 0 },
      tlc: { verified: 0, total: 0 },
      apalache: { verified: 0, total: 0 },
      coq: { verified: 0, total: 0 },
      isabelle: { verified: 0, total: 0 },
      why3: { verified: 0, total: 0 },
      "frama-c": { verified: 0, total: 0 },
      cbmc: { verified: 0, total: 0 },
      kind2: { verified: 0, total: 0 },
      nuxmv: { verified: 0, total: 0 },
    };
    
    const byCriticality: Record<"critical" | "high" | "medium" | "low", { verified: number; total: number }> = {
      critical: { verified: 0, total: 0 },
      high: { verified: 0, total: 0 },
      medium: { verified: 0, total: 0 },
      low: { verified: 0, total: 0 },
    };
    
    let verified = 0, falsified = 0, error = 0, unknown = 0;
    let totalDuration = 0;
    
    for (const r of results) {
      if (byTool[r.tool]) {
        byTool[r.tool].total++;
        if (r.status === "verified") byTool[r.tool].verified++;
      }
      
      switch (r.status) {
        case "verified": verified++; break;
        case "falsified": falsified++; break;
        case "error": error++; break;
        default: unknown++;
      }
      
      totalDuration += r.durationMs;
    }
    
    return {
      totalProperties: results.length,
      verified,
      falsified,
      error,
      unknown,
      byTool,
      byCriticality,
      lastRun: results[0]?.endTime || new Date().toISOString(),
      durationMs: totalDuration,
    };
  }
  
  private computeCertificationSummary(pkg: CertificationPackage | null): CertificationDashboardSummary | null {
    if (!pkg) return null;
    
    const now = Date.now();
    const end = new Date(pkg.metadata.assessmentPeriod.end).getTime();
    const daysRemaining = Math.max(0, Math.ceil((end - now) / 86400000));
    
    const evidenceCollected = pkg.requirements.reduce((sum: number, r: RequirementEvidence) => sum + r.evidence.length, 0);
    const evidenceVerified = pkg.requirements.reduce(
      (sum: number, r: RequirementEvidence) => sum + r.evidence.filter((e: CollectedEvidence) => e.verified).length, 0
    );
    
    return {
      targetCertification: pkg.metadata.certificationType,
      overallStatus: pkg.summary.overallStatus,
      complianceRate: pkg.summary.complianceRate,
      totalRequirements: pkg.summary.totalRequirements,
      satisfied: pkg.summary.satisfied,
      partiallySatisfied: pkg.summary.partiallySatisfied,
      notSatisfied: pkg.summary.notSatisfied,
      criticalGaps: pkg.summary.criticalGaps,
      evidenceCollected,
      evidenceVerified,
      assessmentPeriod: {
        start: pkg.metadata.assessmentPeriod.start,
        end: pkg.metadata.assessmentPeriod.end,
        daysRemaining,
      },
    };
  }
  
  private renderHTML(data: {
    proofs: VerifiableImprovementProof[];
    verificationResults: VerificationResult[];
    certPackage: CertificationPackage | null;
    verificationSummary: VerificationSummary;
    certificationSummary: CertificationDashboardSummary | null;
    improvementMetrics: ImprovementDashboardMetrics;
    timelineEvents: TimelineEvent[];
    config: DashboardConfig;
  }): string {
    const { proofs, verificationResults, certPackage, verificationSummary, certificationSummary, improvementMetrics, timelineEvents, config } = data;
    
    const levelIcons: Record<VerifiabilityLevel, string> = {
      none: "✕",
      tested: "🧪",
      formally_verified: "✓",
      certified: "◆",
    };
    
    const levelColors: Record<VerifiabilityLevel, string> = {
      none: "#ef4444",
      tested: "#f59e0b",
      formally_verified: "#10b981",
      certified: "#8b5cf6",
    };
    
    const statusColors = {
      verified: "#10b981",
      falsified: "#ef4444",
      error: "#f59e0b",
      unknown: "#6b7280",
      pending: "#6b7280",
      timeout: "#f59e0b",
      running: "#3b82f6",
      success: "#10b981",
      failed: "#ef4444",
      rolled_back: "#f59e0b",
      satisfied: "#10b981",
      partially_satisfied: "#f59e0b",
      not_satisfied: "#ef4444",
      not_applicable: "#6b7280",
      danger: "#ef4444",
      warn: "#f59e0b",
    };
    
    const statusLabels: Record<string, string> = {
      verified: "Verified",
      falsified: "Falsified",
      error: "Error",
      unknown: "Unknown",
      pending: "Pending",
      timeout: "Timeout",
      running: "Running",
      success: "Success",
      failed: "Failed",
      rolled_back: "Rolled Back",
      satisfied: "Satisfied",
      partially_satisfied: "Partial",
      not_satisfied: "Not Satisfied",
      not_applicable: "N/A",
      danger: "Danger",
      warn: "Warning",
    };

    return `<!DOCTYPE html>
<html lang="en" data-theme="light">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Lucky Verifiable Improvement Dashboard</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600&family=Inter:wght@300;400;500;600;700&display=swap" rel="stylesheet">
  <style>
    :root {
      --bg-primary: #f8fafc;
      --bg-secondary: #ffffff;
      --bg-tertiary: #f1f5f9;
      --text-primary: #0f172a;
      --text-secondary: #475569;
      --text-muted: #94a3b8;
      --accent-primary: #6366f1;
      --accent-secondary: #8b5cf6;
      --accent-glow: rgba(99, 102, 241, 0.15);
      --border-color: #e2e8f0;
      --shadow-sm: 0 1px 2px rgba(0,0,0,0.05);
      --shadow-md: 0 4px 6px -1px rgba(0,0,0,0.1), 0 2px 4px -2px rgba(0,0,0,0.1);
      --shadow-lg: 0 10px 15px -3px rgba(0,0,0,0.1), 0 4px 6px -4px rgba(0,0,0,0.1);
      --radius-sm: 8px;
      --radius-md: 12px;
      --radius-lg: 16px;
      --transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1);
      --font-mono: 'JetBrains Mono', monospace;
      --font-sans: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    }
    
    [data-theme="dark"] {
      --bg-primary: #020617;
      --bg-secondary: #0f172a;
      --bg-tertiary: #1e293b;
      --text-primary: #f8fafc;
      --text-secondary: #cbd5e1;
      --text-muted: #64748b;
      --accent-primary: #818cf8;
      --accent-secondary: #a78bfa;
      --accent-glow: rgba(129, 140, 248, 0.15);
      --border-color: #334155;
      --shadow-sm: 0 1px 2px rgba(0,0,0,0.3);
      --shadow-md: 0 4px 6px -1px rgba(0,0,0,0.4), 0 2px 4px -2px rgba(0,0,0,0.3);
      --shadow-lg: 0 10px 15px -3px rgba(0,0,0,0.4), 0 4px 6px -4px rgba(0,0,0,0.3);
    }
    
    * { box-sizing: border-box; margin: 0; padding: 0; }
    
    @keyframes fadeInUp {
      from { opacity: 0; transform: translateY(20px); }
      to { opacity: 1; transform: translateY(0); }
    }
    
    @keyframes pulse {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.5; }
    }
    
    @keyframes shimmer {
      0% { background-position: -200% 0; }
      100% { background-position: 200% 0; }
    }
    
    @keyframes slideIn {
      from { opacity: 0; transform: translateX(-10px); }
      to { opacity: 1; transform: translateX(0); }
    }
    
    html { font-size: 16px; }
    
    body {
      font-family: var(--font-sans);
      background: var(--bg-primary);
      color: var(--text-primary);
      line-height: 1.6;
      min-height: 100vh;
      transition: background 0.3s ease, color 0.3s ease;
    }
    
    /* Background pattern */
    body::before {
      content: '';
      position: fixed;
      inset: 0;
      background-image: 
        radial-gradient(circle at 20% 80%, var(--accent-glow) 0%, transparent 50%),
        radial-gradient(circle at 80% 20%, rgba(139, 92, 246, 0.1) 0%, transparent 50%),
        linear-gradient(180deg, var(--bg-primary) 0%, var(--bg-tertiary) 100%);
      z-index: -1;
      pointer-events: none;
    }
    
    [data-theme="dark"] body::before {
      background-image: 
        radial-gradient(circle at 20% 80%, var(--accent-glow) 0%, transparent 50%),
        radial-gradient(circle at 80% 20%, rgba(139, 92, 246, 0.15) 0%, transparent 50%);
    }
    
    /* Header */
    .header {
      position: sticky;
      top: 0;
      z-index: 100;
      background: rgba(255, 255, 255, 0.8);
      backdrop-filter: blur(20px);
      border-bottom: 1px solid var(--border-color);
      padding: 1rem 2rem;
      display: flex;
      justify-content: space-between;
      align-items: center;
      transition: background 0.3s ease, border-color 0.3s ease;
    }
    
    [data-theme="dark"] .header {
      background: rgba(15, 23, 42, 0.8);
    }
    
    .header-left { display: flex; align-items: center; gap: 1rem; }
    .logo {
      width: 40px;
      height: 40px;
      border-radius: 10px;
      background: linear-gradient(135deg, var(--accent-primary), var(--accent-secondary));
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 1.25rem;
      box-shadow: var(--shadow-md);
      animation: pulse 3s ease-in-out infinite;
    }
    
    .header h1 {
      font-size: 1.25rem;
      font-weight: 700;
      background: linear-gradient(135deg, var(--text-primary), var(--accent-primary));
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
      background-clip: text;
    }
    
    .header-right { display: flex; align-items: center; gap: 1rem; }
    .stats-chip {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.5rem 1rem;
      background: var(--bg-secondary);
      border: 1px solid var(--border-color);
      border-radius: 100px;
      font-size: 0.8rem;
      font-weight: 500;
      color: var(--text-secondary);
      transition: var(--transition);
    }
    
    .stats-chip:hover {
      border-color: var(--accent-primary);
      color: var(--accent-primary);
      transform: translateY(-2px);
      box-shadow: var(--shadow-md);
    }
    
    .stats-chip .value { color: var(--text-primary); font-weight: 700; }
    .stats-chip.pass .value { color: #10b981; }
    .stats-chip.warn .value { color: #f59e0b; }
    .stats-chip.danger .value { color: #ef4444; }
    
    .theme-toggle {
      width: 44px;
      height: 44px;
      border-radius: 12px;
      border: 1px solid var(--border-color);
      background: var(--bg-secondary);
      color: var(--text-primary);
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: var(--transition);
    }
    
    .theme-toggle:hover {
      border-color: var(--accent-primary);
      background: var(--accent-glow);
      transform: scale(1.05);
    }
    
    .theme-toggle svg { width: 20px; height: 20px; }
    .theme-toggle .sun { display: none; }
    [data-theme="dark"] .theme-toggle .sun { display: block; }
    [data-theme="dark"] .theme-toggle .moon { display: none; }
    
    .refresh-btn {
      padding: 0.5rem 1.25rem;
      background: var(--accent-primary);
      color: white;
      border: none;
      border-radius: 100px;
      font-weight: 600;
      font-size: 0.875rem;
      cursor: pointer;
      display: flex;
      align-items: center;
      gap: 0.5rem;
      transition: var(--transition);
      box-shadow: var(--shadow-md);
    }
    
    .refresh-btn:hover {
      background: var(--accent-secondary);
      transform: translateY(-2px);
      box-shadow: var(--shadow-lg);
    }
    
    .refresh-btn:active { transform: translateY(0); }
    .refresh-btn.loading { animation: pulse 1s ease-in-out infinite; }
    
    /* Container */
    .container {
      max-width: 1600px;
      margin: 0 auto;
      padding: 2rem;
    }
    
    /* Tabs */
    .tabs {
      display: flex;
      gap: 0.5rem;
      margin-bottom: 2rem;
      padding: 0.5rem;
      background: var(--bg-secondary);
      border: 1px solid var(--border-color);
      border-radius: var(--radius-md);
      flex-wrap: wrap;
    }
    
    .tab {
      padding: 0.75rem 1.25rem;
      background: transparent;
      border: none;
      border-radius: var(--radius-sm);
      font-family: var(--font-sans);
      font-size: 0.875rem;
      font-weight: 500;
      color: var(--text-secondary);
      cursor: pointer;
      transition: var(--transition);
      display: flex;
      align-items: center;
      gap: 0.5rem;
      white-space: nowrap;
    }
    
    .tab:hover {
      background: var(--bg-tertiary);
      color: var(--text-primary);
    }
    
    .tab.active {
      background: var(--accent-primary);
      color: white;
      box-shadow: var(--shadow-md);
    }
    
    .tab .icon { font-size: 1rem; }
    
    .tab-content {
      display: none;
      animation: fadeInUp 0.3s ease;
    }
    
    .tab-content.active { display: block; }
    
    /* Grid */
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
      gap: 1.5rem;
      margin-bottom: 1.5rem;
    }
    
    /* Cards */
    .card {
      background: var(--bg-secondary);
      border: 1px solid var(--border-color);
      border-radius: var(--radius-lg);
      padding: 1.5rem;
      box-shadow: var(--shadow-sm);
      transition: var(--transition);
      position: relative;
      overflow: hidden;
    }
    
    .card::before {
      content: '';
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      height: 3px;
      background: linear-gradient(90deg, var(--accent-primary), var(--accent-secondary));
      opacity: 0;
      transition: var(--transition);
    }
    
    .card:hover {
      box-shadow: var(--shadow-lg);
      transform: translateY(-2px);
      border-color: var(--accent-primary);
    }
    
    .card:hover::before { opacity: 1; }
    
    .card h2 {
      font-size: 1rem;
      font-weight: 600;
      color: var(--text-primary);
      margin-bottom: 1.25rem;
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    
    .card h2 .icon { font-size: 1.1rem; }
    
    /* Metrics */
    .metrics-grid { display: grid; gap: 0.75rem; }
    
    .metric {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 0.875rem 1rem;
      background: var(--bg-tertiary);
      border-radius: var(--radius-md);
      transition: var(--transition);
      border: 1px solid transparent;
    }
    
    .metric:hover {
      border-color: var(--border-color);
      background: var(--bg-secondary);
      transform: translateX(4px);
    }
    
    .metric-label {
      font-size: 0.875rem;
      color: var(--text-secondary);
      font-weight: 500;
    }
    
    .metric-value {
      font-family: var(--font-mono);
      font-size: 1rem;
      font-weight: 700;
      color: var(--text-primary);
    }
    
    .metric-value.accent { color: var(--accent-primary); }
    .metric-value.success { color: #10b981; }
    .metric-value.warn { color: #f59e0b; }
    .metric-value.danger { color: #ef4444; }
    
    /* Chart Bars */
    .chart-container {
      display: flex;
      align-items: flex-end;
      gap: 12px;
      height: 180px;
      padding: 1rem 0.5rem 0.5rem;
    }
    
    .chart-bar-wrapper {
      flex: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 0.5rem;
    }
    
    .chart-bar {
      width: 100%;
      border-radius: var(--radius-sm) var(--radius-sm) 0 0;
      min-height: 8px;
      transition: height 0.6s cubic-bezier(0.4, 0, 0.2, 1), background 0.3s;
      position: relative;
      overflow: hidden;
    }
    
    .chart-bar::after {
      content: '';
      position: absolute;
      inset: 0;
      background: linear-gradient(180deg, rgba(255,255,255,0.2) 0%, transparent 50%);
      border-radius: inherit;
    }
    
    .chart-bar.verified { background: linear-gradient(180deg, #10b981, #059669); }
    .chart-bar.tested { background: linear-gradient(180deg, #f59e0b, #d97706); }
    .chart-bar.none { background: linear-gradient(180deg, #ef4444, #dc2626); }
    .chart-bar.certified { background: linear-gradient(180deg, #8b5cf6, #7c3aed); }
    
    .chart-bar-label {
      font-size: 0.7rem;
      color: var(--text-muted);
      text-align: center;
      font-weight: 500;
    }
    
    .chart-bar-value {
      font-family: var(--font-mono);
      font-size: 0.8rem;
      font-weight: 700;
      color: var(--text-primary);
    }
    
    /* Badges */
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 0.375rem;
      padding: 0.25rem 0.625rem;
      border-radius: 100px;
      font-size: 0.7rem;
      font-weight: 600;
      font-family: var(--font-mono);
      letter-spacing: 0.02em;
    }
    
    .badge-level { background: var(--bg-tertiary); }
    .badge-status { background: var(--bg-tertiary); }
    
    /* Proof List */
    .list-container { max-height: 500px; overflow-y: auto; }
    
    .list-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 1rem;
      border-radius: var(--radius-md);
      background: var(--bg-tertiary);
      margin-bottom: 0.5rem;
      transition: var(--transition);
      border: 1px solid transparent;
      cursor: pointer;
    }
    
    .list-item:last-child { margin-bottom: 0; }
    
    .list-item:hover {
      background: var(--bg-secondary);
      border-color: var(--border-color);
      transform: translateX(4px);
      box-shadow: var(--shadow-md);
    }
    
    .list-item.primary { flex: 1; min-width: 0; }
    .list-item-title {
      font-weight: 600;
      font-size: 0.9rem;
      margin-bottom: 0.25rem;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    
    .list-item-meta {
      font-size: 0.75rem;
      color: var(--text-muted);
      font-family: var(--font-mono);
    }
    
    .list-item-actions { display: flex; align-items: center; gap: 0.5rem; flex-shrink: 0; }
    
    /* Timeline */
    .timeline {
      position: relative;
      padding-left: 1.5rem;
      max-height: 600px;
      overflow-y: auto;
    }
    
    .timeline::before {
      content: '';
      position: absolute;
      left: 6px;
      top: 0;
      bottom: 0;
      width: 2px;
      background: linear-gradient(180deg, var(--accent-primary), var(--accent-secondary));
      opacity: 0.3;
    }
    
    .timeline-item {
      position: relative;
      padding: 1rem 0 1rem 1.5rem;
      opacity: 0;
      animation: slideIn 0.4s ease forwards;
    }
    
    .timeline-item:nth-child(1) { animation-delay: 0.1s; }
    .timeline-item:nth-child(2) { animation-delay: 0.15s; }
    .timeline-item:nth-child(3) { animation-delay: 0.2s; }
    .timeline-item:nth-child(4) { animation-delay: 0.25s; }
    .timeline-item:nth-child(5) { animation-delay: 0.3s; }
    
    .timeline-item::before {
      content: '';
      position: absolute;
      left: -14px;
      top: 1.5rem;
      width: 12px;
      height: 12px;
      border-radius: 50%;
      background: var(--bg-secondary);
      border: 3px solid var(--border-color);
      box-shadow: 0 0 0 4px var(--bg-primary);
      z-index: 1;
      transition: var(--transition);
    }
    
    .timeline-item:hover::before {
      transform: scale(1.3);
      border-color: var(--accent-primary);
    }
    
    .timeline-item.success::before { border-color: #10b981; background: #10b981; }
    .timeline-item.failed::before { border-color: #ef4444; background: #ef4444; }
    .timeline-item.rolled_back::before { border-color: #f59e0b; background: #f59e0b; }
    
    .timeline-time {
      font-size: 0.75rem;
      color: var(--text-muted);
      font-family: var(--font-mono);
      white-space: nowrap;
      margin-bottom: 0.375rem;
    }
    
    .timeline-title {
      font-weight: 600;
      font-size: 0.9rem;
      margin-bottom: 0.25rem;
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.5rem;
    }
    
    .timeline-desc {
      font-size: 0.8rem;
      color: var(--text-secondary);
      line-height: 1.5;
    }
    
    /* Progress Bars */
    .progress-bar {
      height: 8px;
      background: var(--bg-tertiary);
      border-radius: 100px;
      overflow: hidden;
      margin-top: 0.5rem;
    }
    
    .progress-fill {
      height: 100%;
      border-radius: inherit;
      transition: width 0.8s cubic-bezier(0.4, 0, 0.2, 1);
      background: var(--accent-primary);
    }
    
    .progress-fill.success { background: #10b981; }
    .progress-fill.warn { background: #f59e0b; }
    .progress-fill.danger { background: #ef4444; }
    .progress-fill.muted { background: #6b7280; }
    
    /* Empty State */
    .empty-state {
      text-align: center;
      padding: 3rem 2rem;
      color: var(--text-muted);
    }
    
    .empty-state .icon {
      font-size: 3rem;
      margin-bottom: 1rem;
      opacity: 0.5;
    }
    
    .empty-state p { font-size: 1rem; }
    
    /* Footer */
    .footer {
      margin-top: 3rem;
      padding: 1.5rem;
      text-align: center;
      color: var(--text-muted);
      font-size: 0.8rem;
      border-top: 1px solid var(--border-color);
    }
    
    /* Responsive */
    @media (max-width: 768px) {
      .header { padding: 1rem; flex-wrap: wrap; gap: 1rem; }
      .header-right { width: 100%; justify-content: space-between; }
      .stats-chip { flex: 1; justify-content: center; }
      .container { padding: 1rem; }
      .grid { grid-template-columns: 1fr; }
      .tabs { overflow-x: auto; flex-wrap: nowrap; }
    }
    
    /* Scrollbar */
    ::-webkit-scrollbar { width: 8px; height: 8px; }
    ::-webkit-scrollbar-track { background: var(--bg-tertiary); }
    ::-webkit-scrollbar-thumb { background: var(--border-color); border-radius: 4px; }
    ::-webkit-scrollbar-thumb:hover { background: var(--text-muted); }
    
    /* Focus */
    button:focus-visible, a:focus-visible {
      outline: 2px solid var(--accent-primary);
      outline-offset: 2px;
    }
    
    /* Loading skeleton */
    .skeleton {
      background: linear-gradient(90deg, var(--bg-tertiary) 25%, var(--bg-secondary) 50%, var(--bg-tertiary) 75%);
      background-size: 200% 100%;
      animation: shimmer 1.5s infinite;
      border-radius: var(--radius-sm);
    }
  </style>
</head>
<body>
  <header class="header">
    <div class="header-left">
      <div class="logo" aria-hidden="true">◆</div>
      <h1>Lucky Verifiable Improvement</h1>
    </div>
    <div class="header-right">
      <div class="stats-chip"><span>Cycles</span><span class="value">${improvementMetrics.totalCycles}</span></div>
      <div class="stats-chip pass"><span>Promoted</span><span class="value">${improvementMetrics.improvementsPromoted}</span></div>
      <div class="stats-chip warn"><span>Rollbacks</span><span class="value">${improvementMetrics.rollbacksPerformed}</span></div>
      <div class="stats-chip pass"><span>Pass Rate</span><span class="value">${improvementMetrics.verificationPassRate.toFixed(1)}%</span></div>
      <button class="theme-toggle" onclick="toggleTheme()" aria-label="Toggle theme">
        <svg class="moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>
        </svg>
        <svg class="sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="12" cy="12" r="5"></circle>
          <line x1="12" y1="1" x2="12" y2="3"></line>
          <line x1="12" y1="21" x2="12" y2="23"></line>
          <line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line>
          <line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line>
          <line x1="1" y1="12" x2="3" y2="12"></line>
          <line x1="21" y1="12" x2="23" y2="12"></line>
          <line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line>
          <line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line>
        </svg>
      </button>
      <button class="refresh-btn" id="refreshBtn" onclick="refreshDashboard()">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <polyline points="23 4 23 10 17 10"></polyline>
          <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path>
        </svg>
        Refresh
      </button>
    </div>
  </header>
  
  <main class="container">
    <nav class="tabs" role="tablist">
      <button class="tab active" role="tab" aria-selected="true" onclick="showTab('overview')"><span class="icon">📊</span>Overview</button>
      <button class="tab" role="tab" aria-selected="false" onclick="showTab('verification')"><span class="icon">✅</span>Verification</button>
      <button class="tab" role="tab" aria-selected="false" onclick="showTab('certification')"><span class="icon">🏆</span>Certification</button>
      <button class="tab" role="tab" aria-selected="false" onclick="showTab('improvements')"><span class="icon">📈</span>Improvements</button>
      <button class="tab" role="tab" aria-selected="false" onclick="showTab('proofs')"><span class="icon">📜</span>Proofs</button>
    </nav>
    
    <!-- Overview Tab -->
    <section id="tab-overview" class="tab-content active" role="tabpanel">
      <div class="grid">
        <article class="card">
          <h2><span class="icon">✅</span>Formal Verification</h2>
          <div class="metrics-grid">
            ${verificationSummary ? `
            <div class="metric"><span class="metric-label">Total Properties</span><span class="metric-value accent">${verificationSummary.totalProperties}</span></div>
            <div class="metric"><span class="metric-label">Verified</span><span class="metric-value success">${verificationSummary.verified}</span></div>
            <div class="metric"><span class="metric-label">Falsified</span><span class="metric-value danger">${verificationSummary.falsified}</span></div>
            <div class="metric"><span class="metric-label">Errors</span><span class="metric-value warn">${verificationSummary.error}</span></div>
            <div class="metric"><span class="metric-label">Unknown</span><span class="metric-value">${verificationSummary.unknown}</span></div>
            <div class="metric"><span class="metric-label">Total Duration</span><span class="metric-value">${(verificationSummary.durationMs / 1000).toFixed(1)}s</span></div>
            ` : '<div class="empty-state"><div class="icon">🔍</div><p>No verification data yet</p></div>'}
          </div>
        </article>
        
        <article class="card">
          <h2><span class="icon">🏆</span>Certification</h2>
          <div class="metrics-grid">
            ${certificationSummary ? `
            <div class="metric"><span class="metric-label">Target Standard</span><span class="metric-value">${certificationSummary.targetCertification}</span></div>
            <div class="metric"><span class="metric-label">Overall Status</span><span class="metric-value status-${certificationSummary.overallStatus}">${certificationSummary.overallStatus.toUpperCase()}</span></div>
            <div class="metric"><span class="metric-label">Compliance Rate</span><span class="metric-value accent">${certificationSummary.complianceRate.toFixed(1)}%</span></div>
            <div class="metric"><span class="metric-label">Requirements</span><span class="metric-value">${certificationSummary.totalRequirements}</span></div>
            <div class="metric"><span class="metric-label">Satisfied</span><span class="metric-value success">${certificationSummary.satisfied}</span></div>
            <div class="metric"><span class="metric-label">Partial</span><span class="metric-value warn">${certificationSummary.partiallySatisfied}</span></div>
            <div class="metric"><span class="metric-label">Not Satisfied</span><span class="metric-value danger">${certificationSummary.notSatisfied}</span></div>
            <div class="metric"><span class="metric-label">Critical Gaps</span><span class="metric-value danger">${certificationSummary.criticalGaps}</span></div>
            <div class="metric"><span class="metric-label">Days Remaining</span><span class="metric-value">${certificationSummary.assessmentPeriod.daysRemaining}</span></div>
            <div class="metric"><span class="metric-label">Evidence Collected</span><span class="metric-value">${certificationSummary.evidenceCollected}</span></div>
            <div class="metric"><span class="metric-label">Evidence Verified</span><span class="metric-value success">${certificationSummary.evidenceVerified}</span></div>
            ` : '<div class="empty-state"><div class="icon">📋</div><p>No certification package loaded</p></div>'}
          </div>
        </article>
        
        <article class="card">
          <h2><span class="icon">📈</span>Verifiability Distribution</h2>
          <div class="chart-container">
            ${Object.entries(improvementMetrics.verifiabilityDistribution).map(([level, count]) => `
              <div class="chart-bar-wrapper">
                <div class="chart-bar ${level}" style="height: ${improvementMetrics.improvementsPromoted > 0 ? Math.max(8, (count / improvementMetrics.improvementsPromoted * 170)) : 8}px" title="${level}: ${count}"></div>
                <span class="chart-bar-value">${count}</span>
                <span class="chart-bar-label">
                  <span class="badge badge-level" style="background:${levelColors[level as VerifiabilityLevel]}20; color:${levelColors[level as VerifiabilityLevel]}">${levelIcons[level as VerifiabilityLevel]} ${level.replace('_', ' ')}</span>
                </span>
              </div>
            `).join('')}
          </div>
        </article>
      </div>
    </section>
    
    <!-- Verification Tab -->
    <section id="tab-verification" class="tab-content" role="tabpanel">
      <div class="grid">
        <article class="card">
          <h2><span class="icon">🔧</span>By Tool</h2>
          <div class="metrics-grid">
            ${Object.entries(verificationSummary.byTool).filter(([,v]) => v.total > 0).map(([tool, stats]) => `
              <div class="metric">
                <span class="metric-label">${tool.toUpperCase()}</span>
                <span class="metric-value">${stats.verified}/${stats.total}</span>
              </div>
            `).join('') || '<div class="empty-state"><p>No tool data</p></div>'}
          </div>
        </article>
        <article class="card">
          <h2><span class="icon">⚠️</span>By Criticality</h2>
          <div class="metrics-grid">
            ${Object.entries(verificationSummary.byCriticality).filter(([,v]) => v.total > 0).map(([crit, stats]) => `
              <div class="metric">
                <span class="metric-label">${crit.toUpperCase()}</span>
                <span class="metric-value">${stats.verified}/${stats.total}</span>
              </div>
            `).join('') || '<div class="empty-state"><p>No criticality data</p></div>'}
          </div>
        </article>
      </div>
      
      <article class="card">
        <h2><span class="icon">📋</span>Recent Verification Results</h2>
        <div class="list-container">
          ${verificationResults.slice(0, 30).map(r => `
            <div class="list-item" onclick="showDetail('verification', '${r.propertyName}')">
              <div class="list-item-primary">
                <div class="list-item-title">${r.propertyName}</div>
                <div class="list-item-meta">${r.tool.toUpperCase()} • ${(r.durationMs/1000).toFixed(1)}s • ${new Date(r.endTime).toLocaleString()}</div>
              </div>
              <div class="list-item-actions">
                <span class="badge badge-status" style="background:${statusColors[r.status]}20; color:${statusColors[r.status]}">${statusLabels[r.status]}</span>
              </div>
            </div>
          `).join('') || '<div class="empty-state"><div class="icon">📄</div><p>No verification results</p></div>'}
        </div>
      </article>
    </section>
    
    <!-- Certification Tab -->
    <section id="tab-certification" class="tab-content" role="tabpanel">
      ${certificationSummary && certPackage ? `
      <article class="card">
        <h2><span class="icon">📋</span>Requirements Progress</h2>
        <div class="list-container">
          ${certPackage.requirements.map(r => {
            const reqStatusColors = { satisfied: '#10b981', partially_satisfied: '#f59e0b', not_satisfied: '#ef4444', not_applicable: '#6b7280', pending: '#6b7280' };
            const progress = r.status === 'satisfied' ? 100 : r.status === 'partially_satisfied' ? 50 : 0;
            return `
              <div class="list-item">
                <div class="list-item-primary">
                  <div class="list-item-title">
                    ${r.requirementId}: ${r.requirementTitle}
                    <span class="badge badge-status" style="background:${reqStatusColors[r.status]}20; color:${reqStatusColors[r.status]}">${statusLabels[r.status]}</span>
                  </div>
                  <div class="list-item-meta">${r.evidence.length} evidence • ${r.gaps.length} gaps</div>
                  <div class="progress-bar">
                    <div class="progress-fill ${r.status === 'satisfied' ? 'success' : r.status === 'partially_satisfied' ? 'warn' : r.status === 'not_satisfied' ? 'danger' : 'muted'}" style="width: ${progress}%"></div>
                  </div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </article>
      ` : '<article class="card"><div class="empty-state"><div class="icon">🏷️</div><p>No certification data available</p></div></article>'}
    </section>
    
    <!-- Improvements Tab -->
    <section id="tab-improvements" class="tab-content" role="tabpanel">
      <article class="card">
        <h2><span class="icon">⏱️</span>Activity Timeline</h2>
        <div class="timeline">
          ${timelineEvents.slice(0, 60).map((e, i) => `
            <div class="timeline-item ${e.status}" style="animation-delay: ${Math.min(i * 0.05, 0.5)}s">
              <div class="timeline-time">${new Date(e.timestamp).toLocaleString()}</div>
              <div class="timeline-title">
                ${e.title}
                ${e.verifiabilityLevel ? `<span class="badge badge-level" style="background:${levelColors[e.verifiabilityLevel]}20; color:${levelColors[e.verifiabilityLevel]}">${levelIcons[e.verifiabilityLevel]} ${e.verifiabilityLevel.replace('_', ' ')}</span>` : ''}
                <span class="badge badge-status" style="background:${statusColors[e.status]}20; color:${statusColors[e.status]}">${statusLabels[e.status]}</span>
              </div>
              <div class="timeline-desc">${e.description}</div>
            </div>
          `).join('') || '<div class="empty-state"><p>No timeline events</p></div>'}
        </div>
      </article>
    </section>
    
    <!-- Proofs Tab -->
    <section id="tab-proofs" class="tab-content" role="tabpanel">
      <article class="card">
        <h2><span class="icon">📜</span>All Proofs <span style="font-weight:400; color:var(--text-muted); font-size:0.875rem;">(${proofs.length})</span></h2>
        <div class="list-container">
          ${proofs.map(p => {
            const level = p.verifiabilityLevel;
            const icon = levelIcons[level];
            const color = levelColors[level];
            const formalStatus = p.formalVerification.allPassed ? 'success' : 'danger';
            const certStatus = p.certification.overallStatus === 'ready' ? 'success' : p.certification.overallStatus === 'needs_work' ? 'warn' : 'danger';
            return `
            <div class="list-item" onclick="showProofDetail('${p.id}')">
              <div class="list-item-primary">
                <div class="list-item-title">${p.id} <span class="badge badge-level" style="background:${color}20; color:${color}">${icon} ${level.replace('_', ' ').toUpperCase()}</span></div>
                <div class="list-item-meta">Commit: ${p.commitId} • Hypothesis: ${p.hypothesisId} • ${new Date(p.createdAt).toLocaleString()}</div>
              </div>
              <div class="list-item-actions">
                <span class="badge badge-status" style="background:${statusColors[formalStatus]}20; color:${statusColors[formalStatus]}">${p.formalVerification.allPassed ? '✓ Formal' : '✗ Formal'}</span>
                <span class="badge badge-status" style="background:${statusColors[certStatus]}20; color:${statusColors[certStatus]}">${p.certification.overallStatus === 'ready' ? '✓ Cert' : '✗ Cert'}</span>
              </div>
            </div>
          `;
          }).join('') || '<div class="empty-state"><div class="icon">📂</div><p>No proofs generated yet</p></div>'}
        </div>
      </article>
    </section>
  </main>
  
  <footer class="footer">
    Lucky Verifiable Improvement Dashboard • ${new Date().toLocaleString()} • Auto-refresh: ${config.enableRealTimeUpdates ? 'ON' : 'OFF'}
  </footer>
  
  <script>
    // Theme management
    function initTheme() {
      const saved = localStorage.getItem('lucky-theme');
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      document.documentElement.setAttribute('data-theme', saved || (prefersDark ? 'dark' : 'light'));
    }
    
    function toggleTheme() {
      const current = document.documentElement.getAttribute('data-theme');
      const next = current === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      localStorage.setItem('lucky-theme', next);
    }
    
    // Tab switching
    function showTab(tab) {
      document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      document.getElementById('tab-' + tab)?.classList.add('active');
      document.querySelector('.tab[onclick*="' + tab + '"]')?.classList.add('active');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    
    // Refresh
    function refreshDashboard() {
      const btn = document.getElementById('refreshBtn');
      btn.classList.add('loading');
      btn.innerHTML = '<svg class="spin" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10" stroke-opacity="0.25"></circle><path d="M12 2a10 10 0 0 1 10 10" stroke-linecap="round"></path></svg> Refreshing...';
      
      fetch('/api/state', { cache: 'no-store' })
        .then(() => location.reload())
        .catch(() => {
          btn.classList.remove('loading');
          btn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"></polyline><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path></svg> Retry';
        });
    }
    
    // Proof detail
    function showProofDetail(proofId) {
      window.open('/api/proof/' + proofId, '_blank');
    }
    
    function showDetail(type, id) {
      // Could open modal or navigate
      console.log('Detail:', type, id);
    }
    
    // Auto-refresh
    if (${config.enableRealTimeUpdates}) {
      setInterval(() => {
        if (document.visibilityState === 'visible') refreshDashboard();
      }, ${config.refreshIntervalMs});
    }
    
    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      if (e.key === 'r' && !e.ctrlKey && !e.metaKey) refreshDashboard();
      if (e.key === 'd' && !e.ctrlKey && !e.metaKey) toggleTheme();
      if (e.key >= '1' && e.key <= '5') showTab(['overview', 'verification', 'certification', 'improvements', 'proofs'][parseInt(e.key) - 1]);
    });
    
    // Initialize
    initTheme();
    
    // Add spin animation for refresh
    const style = document.createElement('style');
    style.textContent = '@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } } .spin { animation: spin 1s linear infinite; }';
    document.head.appendChild(style);
  </script>
</body>
</html>`;
  }
  
  private toCSV(events: TimelineEvent[]): string {
    const headers = ["id", "type", "timestamp", "cycleId", "commitId", "proofId", "title", "description", "verifiabilityLevel", "status"];
    const rows = events.map(e => headers.map(h => `"${(e as any)[h] || ""}"`).join(","));
    return [headers.join(","), ...rows].join("\n");
  }
  
  private toMarkdown(state: DashboardState): string {
    const lines = [
      "# Lucky Verifiable Improvement Dashboard Report",
      `**Generated:** ${new Date().toISOString()}`,
      "",
      "## Verification Summary",
      `| Metric | Value |`,
      `|--------|-------|`,
      `| Total Properties | ${state.verificationSummary?.totalProperties || 0} |`,
      `| Verified | ${state.verificationSummary?.verified || 0} |`,
      `| Falsified | ${state.verificationSummary?.falsified || 0} |`,
      `| Errors | ${state.verificationSummary?.error || 0} |`,
      "",
      "## Certification Summary",
      state.certificationSummary ? [
        `| Metric | Value |`,
        `|--------|-------|`,
        `| Target | ${state.certificationSummary.targetCertification} |`,
        `| Status | ${state.certificationSummary.overallStatus} |`,
        `| Compliance | ${state.certificationSummary.complianceRate.toFixed(1)}% |`,
        `| Satisfied | ${state.certificationSummary.satisfied} |`,
        `| Partial | ${state.certificationSummary.partiallySatisfied} |`,
        `| Not Satisfied | ${state.certificationSummary.notSatisfied} |`,
      ].join("\n") : "No certification data",
      "",
      "## Improvement Metrics",
      `| Metric | Value |`,
      `|--------|-------|`,
      `| Total Cycles | ${state.improvementMetrics?.totalCycles || 0} |`,
      `| Promoted | ${state.improvementMetrics?.improvementsPromoted || 0} |`,
      `| Rollbacks | ${state.improvementMetrics?.rollbacksPerformed || 0} |`,
      `| Pass Rate | ${state.improvementMetrics?.verificationPassRate.toFixed(1) || 0}% |`,
      "",
      "## Timeline Events",
      state.timelineEvents.slice(0, 20).map(e => 
        `- **${e.timestamp}** [${e.status.toUpperCase()}] ${e.title}: ${e.description}`
      ).join("\n"),
    ];
    return lines.join("\n");
  }
}

/**
 * Create dashboard generator with in-memory provider
 */
export function createDashboardGenerator(config?: Partial<DashboardConfig>): {
  provider: InMemoryDashboardProvider;
  generator: DashboardGenerator;
} {
  const provider = new InMemoryDashboardProvider();
  const generator = new DashboardGenerator(provider, config);
  return { provider, generator };
}