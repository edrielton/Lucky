import { ArtifactManager, type ArtifactManifest } from "./artifacts.ts";
import { KaggleClient } from "./client.ts";
import { CredentialManager, type AuthenticationStatus, type CredentialOptions } from "./credentials.ts";
import { DatasetDiscovery, ModelDiscovery, NotebookDiscovery, type DatasetSummary, type ModelSummary, type NotebookSummary } from "./discovery.ts";
import { ExperimentManager, type EvaluationRecord, type ExperimentRecord, type ExperimentSpecInput } from "./experiments.ts";
import { sanitizeResearchError } from "./policy.ts";
import { ResearchReport, type LoadedResearchReport } from "./report.ts";
import { ResearchStore } from "./store.ts";
import type { ResearchAudit } from "./types.ts";

export type DiscoveryItem = DatasetSummary | ModelSummary | NotebookSummary;
export interface SearchRecord<T extends DiscoveryItem = DiscoveryItem> {
  id: string;
  kind: "datasets" | "models" | "notebooks";
  query: string;
  createdAt: string;
  items: T[];
}

interface ProviderOptions {
  home: string;
  client?: KaggleClient;
  audit?: ResearchAudit;
  credentialOptions?: CredentialOptions;
}

export class KaggleResearchProvider {
  readonly store: ResearchStore;
  protected client: KaggleClient;
  private audit?: ResearchAudit;
  private credentialOptions?: CredentialOptions;

  constructor(options: ProviderOptions) {
    this.store = new ResearchStore(options.home);
    this.client = options.client ?? new KaggleClient({ cwd: this.store.root });
    this.audit = options.audit;
    this.credentialOptions = options.credentialOptions;
  }

  searchDatasets(query: string): Promise<SearchRecord<DatasetSummary>> {
    return this.search("datasets", query, () => new DatasetDiscovery(this.client).search(query)) as Promise<SearchRecord<DatasetSummary>>;
  }

  searchModels(query: string): Promise<SearchRecord<ModelSummary>> {
    return this.search("models", query, () => new ModelDiscovery(this.client).search(query)) as Promise<SearchRecord<ModelSummary>>;
  }

  searchNotebooks(query: string): Promise<SearchRecord<NotebookSummary>> {
    return this.search("notebooks", query, () => new NotebookDiscovery(this.client).search(query)) as Promise<SearchRecord<NotebookSummary>>;
  }

  getSearch(id: string): SearchRecord {
    const record = this.store.readJson<SearchRecord>("searches", id, "record.json");
    if (record.id !== id || !Array.isArray(record.items)) throw new Error("Registro de pesquisa inválido.");
    return record;
  }

  async downloadDataset(handle: string, fileName: string): Promise<ArtifactManifest> {
    try {
      const result = await new ArtifactManager(this.store, this.client).download(handle, fileName);
      this.audit?.log("kaggle_download", "artifacts", `status=ok; id=${result.id}; bytes=${result.bytes}; sha256=${result.sha256}`);
      return result;
    } catch (error) {
      this.recordError("artifacts", error);
      throw error;
    }
  }

  getArtifact(id: string): ArtifactManifest {
    return new ArtifactManager(this.store, this.client).get(id);
  }

  async createExperiment(spec: ExperimentSpecInput): Promise<ExperimentRecord> {
    try {
      const result = await this.experiments().create(spec);
      this.audit?.log("kaggle_experiment", "experiments", `status=created; id=${result.id}; artifact=${result.artifactId}`);
      return result;
    } catch (error) {
      this.recordError("experiments", error);
      throw error;
    }
  }

  async evaluateExperiment(id: string): Promise<EvaluationRecord> {
    const result = await this.experiments().evaluate(id);
    this.audit?.log("kaggle_evaluation", "experiments", `status=${result.status}; id=${result.id}; experiment=${id}; rows=${result.rowCount ?? 0}`);
    return result;
  }

  getExperiment(id: string): ExperimentRecord {
    return this.experiments().getExperiment(id);
  }

  getEvaluation(id: string): EvaluationRecord {
    return this.experiments().getEvaluation(id);
  }

  async generateReport(sourceId: string): Promise<LoadedResearchReport> {
    try {
      const report = await this.reports().generate(sourceId);
      this.audit?.log("kaggle_report", "reports", `status=${report.status}; id=${report.id}; source=${sourceId}; sha256=${report.sha256}`);
      return report;
    } catch (error) {
      this.recordError("reports", error);
      throw error;
    }
  }

  getResearchEvidence(id: string): { id: string; sha256: string; content: string } {
    const report = this.reports().load(id);
    return { id: report.id, sha256: report.sha256, content: report.markdown };
  }

  private experiments(): ExperimentManager {
    return new ExperimentManager(this.store, new ArtifactManager(this.store, this.client));
  }

  private reports(): ResearchReport {
    return new ResearchReport(this.store, {
      validateArtifact: (id) => new ArtifactManager(this.store, this.client).get(id),
      getExperiment: (id) => this.experiments().getExperiment(id),
    });
  }

  async checkAuthentication(): Promise<AuthenticationStatus> {
    const manager = new CredentialManager(() => this.client.checkAuthentication(), this.credentialOptions);
    const status = await manager.checkAuthentication();
    this.audit?.log("kaggle_authentication", "credentials", `configured=${status.configured}; authenticated=${status.authenticated}; source=${status.source}`);
    return status;
  }

  protected recordError(tool: string, error: unknown): void {
    this.audit?.log("kaggle_research_error", tool, `status=error; message=${sanitizeResearchError(error)}`);
  }

  private async search(kind: SearchRecord["kind"], query: string, discover: () => Promise<DiscoveryItem[]>): Promise<SearchRecord> {
    try {
      const items = await discover();
      const record = this.store.createRecord("searches");
      const result: SearchRecord = { id: record.id, kind, query, createdAt: new Date().toISOString(), items };
      this.store.writeJson("searches", record.id, "record.json", result);
      this.audit?.log("kaggle_research", kind, `status=ok; count=${items.length}; id=${record.id}`);
      return result;
    } catch (error) {
      this.recordError(kind, error);
      throw error;
    }
  }
}
