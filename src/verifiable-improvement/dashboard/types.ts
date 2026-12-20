/**
 * Dashboard Types for Verifiable Improvement Visualization
 * 
 * Types for rendering verification status, certification progress,
 * and improvement history in a dashboard UI.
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
  EvidenceType,
  VerificationSummary,
  CertificationDashboardSummary,
  ImprovementDashboardMetrics,
  TimelineEvent,
  DashboardConfig,
  DashboardFilters,
  DashboardState,
  ProofDetail,
  ExportFormat,
  VerificationContext,
  ProofValidationResult,
  VerifiableImprovementConfig,
  CRITICAL_VERIFICATION_PROPERTIES,
} from "../types.ts";

import { DEFAULT_DASHBOARD_CONFIG } from "../types.ts";

/**
 * Chart data point
 */
export interface ChartDataPoint {
  timestamp: string;
  value: number;
  label?: string;
}

/**
 * Verification trend data
 */
export interface VerificationTrend {
  propertyId: string;
  propertyName: string;
  data: ChartDataPoint[];
  currentStatus: VerificationStatus;
}

/**
 * Certification progress data
 */
export interface CertificationProgress {
  requirementId: string;
  requirementTitle: string;
  category: string;
  status: "satisfied" | "partially_satisfied" | "not_satisfied" | "not_applicable";
  progress: number; // 0-100
  evidenceTypes: EvidenceType[];
  collectedTypes: EvidenceType[];
  lastUpdated: string;
}

/**
 * Re-export main types for convenience
 */
export type {
  VerifiableImprovementProof,
  VerifiabilityLevel,
  VerificationResult,
  VerificationStatus,
  FormalTool,
  VerificationProperty,
  CertificationPackage,
  CertificationRequirement,
  CollectedEvidence,
  EvidenceType,
  VerificationSummary,
  CertificationDashboardSummary,
  ImprovementDashboardMetrics,
  TimelineEvent,
  DashboardConfig,
  DashboardFilters,
  DashboardState,
  ProofDetail,
  ExportFormat,
  VerificationContext,
  ProofValidationResult,
  VerifiableImprovementConfig,
  CRITICAL_VERIFICATION_PROPERTIES,
};

/**
 * Re-export values
 */
export { DEFAULT_DASHBOARD_CONFIG };