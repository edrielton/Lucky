export interface ResearchLimits {
  maxResults: number;
  processTimeoutMs: number;
  maxProcessOutputBytes: number;
  maxDownloadBytes: number;
  maxCsvBytes: number;
  maxCsvRows: number;
  maxPromptEvidenceBytes: number;
}

export interface ResearchAudit {
  log(kind: string, tool: string, summary: string): void;
}
