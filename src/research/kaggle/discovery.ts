import type { KaggleClient } from "./client.ts";

export interface DatasetSummary { ref: string; title: string; size: number; lastUpdated: string; downloadCount: number; voteCount: number; usabilityRating: number }
export interface ModelSummary { id: number; ref: string; title: string; subtitle: string; author: string }
export interface NotebookSummary { ref: string; title: string; author: string; lastRunTime: string; totalVotes: number }

type SearchKind = "searchDatasets" | "searchModels" | "searchNotebooks";

function records(value: unknown[]): Record<string, unknown>[] {
  return value.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("Item de pesquisa Kaggle inválido.");
    return item as Record<string, unknown>;
  });
}
function text(item: Record<string, unknown>, key: string): string {
  if (typeof item[key] !== "string" || !(item[key] as string).trim()) throw new Error(`Campo Kaggle inválido: ${key}.`);
  return item[key] as string;
}
function optionalText(item: Record<string, unknown>, key: string): string {
  if (item[key] === undefined || item[key] === null) return "";
  if (typeof item[key] !== "string") throw new Error(`Campo Kaggle inválido: ${key}.`);
  return item[key];
}
function numberField(item: Record<string, unknown>, key: string): number {
  if (typeof item[key] !== "number" || !Number.isFinite(item[key])) throw new Error(`Campo Kaggle inválido: ${key}.`);
  return item[key] as number;
}

abstract class Discovery<T> {
  protected abstract kind: SearchKind;
  protected abstract normalize(item: Record<string, unknown>): T;
  protected client: KaggleClient;
  constructor(client: KaggleClient) { this.client = client; }
  async search(query: string, limit = 20): Promise<T[]> {
    const method = this.client[this.kind].bind(this.client) as (query: string, limit: number) => Promise<unknown[]>;
    return records(await method(query, limit)).slice(0, limit).map((item) => this.normalize(item));
  }
}

export class DatasetDiscovery extends Discovery<DatasetSummary> {
  protected kind: SearchKind = "searchDatasets";
  protected normalize(item: Record<string, unknown>): DatasetSummary {
    return { ref: text(item, "ref"), title: text(item, "title"), size: numberField(item, "size"), lastUpdated: text(item, "lastUpdated"), downloadCount: numberField(item, "downloadCount"), voteCount: numberField(item, "voteCount"), usabilityRating: numberField(item, "usabilityRating") };
  }
}

export class ModelDiscovery extends Discovery<ModelSummary> {
  protected kind: SearchKind = "searchModels";
  protected normalize(item: Record<string, unknown>): ModelSummary {
    return { id: numberField(item, "id"), ref: text(item, "ref"), title: text(item, "title"), subtitle: optionalText(item, "subtitle"), author: text(item, "author") };
  }
}

export class NotebookDiscovery extends Discovery<NotebookSummary> {
  protected kind: SearchKind = "searchNotebooks";
  protected normalize(item: Record<string, unknown>): NotebookSummary {
    return { ref: text(item, "ref"), title: text(item, "title"), author: text(item, "author"), lastRunTime: text(item, "lastRunTime"), totalVotes: numberField(item, "totalVotes") };
  }
}
