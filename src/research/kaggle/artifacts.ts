import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { KaggleClient } from "./client.ts";
import { DEFAULT_RESEARCH_LIMITS, SecurityPolicy } from "./policy.ts";
import type { ResearchStore } from "./store.ts";
import type { ResearchLimits } from "./types.ts";

export interface ArtifactManifest {
  id: string;
  datasetHandle: string;
  fileName: string;
  path: string;
  bytes: number;
  sha256: string;
  mediaKind: "csv" | "quarantined";
  state: "ready" | "quarantined";
  createdAt: string;
}

export class ArtifactManager {
  private store: ResearchStore;
  private client: KaggleClient;
  private limits: Readonly<ResearchLimits>;
  private policy: SecurityPolicy;
  private createId: () => string;

  constructor(store: ResearchStore, client: KaggleClient, createId: () => string = randomUUID, limits: Readonly<ResearchLimits> = DEFAULT_RESEARCH_LIMITS) {
    this.store = store;
    this.client = client;
    this.limits = limits;
    this.policy = new SecurityPolicy(limits);
    this.createId = createId;
  }

  async download(datasetHandle: string, fileName: string): Promise<ArtifactManifest> {
    const handle = this.policy.validateDatasetHandle(datasetHandle);
    const validName = this.policy.validateRelativeFile(fileName);
    const record = this.store.createRecord("artifacts", this.createId());
    const incoming = path.join(record.path, "incoming");
    fs.mkdirSync(incoming, { mode: 0o700 });
    await this.client.downloadDataset(handle, validName, incoming);
    const expected = this.store.resolveFile("artifacts", record.id, `incoming/${validName}`);
    const files = this.inspectTree(incoming);
    if (files.length !== 1 || files[0] !== expected) throw new Error("Download contém arquivos inesperados ou múltiplos artefatos.");
    const stat = fs.lstatSync(expected);
    if (stat.size > this.limits.maxDownloadBytes) throw new Error("Arquivo excede o limite de download.");
    const isCsv = validName.toLowerCase().endsWith(".csv");
    const manifest: ArtifactManifest = {
      id: record.id,
      datasetHandle: handle,
      fileName: validName,
      path: expected,
      bytes: stat.size,
      sha256: this.hashFile(expected),
      mediaKind: isCsv ? "csv" : "quarantined",
      state: isCsv ? "ready" : "quarantined",
      createdAt: new Date().toISOString(),
    };
    this.store.writeJson("artifacts", record.id, "record.json", manifest);
    return manifest;
  }

  get(id: string): ArtifactManifest {
    const manifest = this.store.readJson<ArtifactManifest>("artifacts", id, "record.json");
    if (manifest.id !== id) throw new Error("Manifesto de artefato inconsistente.");
    const fileName = this.policy.validateRelativeFile(manifest.fileName);
    const expected = this.store.resolveFile("artifacts", id, `incoming/${fileName}`);
    const stat = fs.lstatSync(expected);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("Artefato não é um arquivo regular.");
    if (stat.size > this.limits.maxDownloadBytes || stat.size !== manifest.bytes) throw new Error("Tamanho do artefato diverge do manifesto ou excede o limite.");
    const sha256 = this.hashFile(expected);
    if (sha256 !== manifest.sha256) throw new Error("Integridade do artefato diverge do manifesto.");
    return { ...manifest, fileName, path: expected };
  }

  private inspectTree(root: string): string[] {
    const files: string[] = [];
    const visit = (directory: string) => {
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const target = path.join(directory, entry.name);
        const stat = fs.lstatSync(target);
        if (stat.isSymbolicLink()) throw new Error("Link simbólico bloqueado na quarentena.");
        if (stat.isDirectory()) visit(target);
        else if (stat.isFile()) files.push(target);
        else throw new Error("Arquivo especial bloqueado na quarentena.");
      }
    };
    visit(root);
    return files.sort();
  }

  private hashFile(file: string): string {
    return createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  }
}
