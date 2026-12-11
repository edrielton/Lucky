/** Marketplace de Lições e Pacotes (P8.3).
 * Compartilhamento seguro de aprendizados entre organizações. */

import { createHash, randomUUID, createSign, createVerify } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { Lesson, EvolutionExperience, ImprovementProposal } from "./types.ts";
import { DistributionManager, LessonPackage, createDistributionManager } from "./distribution.ts";

/** Configuração do marketplace. */
export interface MarketplaceConfig {
  /** Diretório local para cache. */
  cacheDir: string;
  /** URL do registry remoto (opcional). */
  registryUrl?: string;
  /** Chave privada para assinar pacotes. */
  privateKeyPem?: string;
  /** Chaves públicas confiáveis. */
  trustedKeys: Map<string, string>;
  /** ID desta instância. */
  instanceId: string;
  /** Nome desta instância. */
  instanceName: string;
  /** Filtros de publicação automática. */
  autoPublishFilter?: {
    minConfidence?: "observed" | "inferred" | "confirmed";
    allowedTypes?: string[];
    allowedTags?: string[];
  };
}

/** Entrada no marketplace. */
export interface MarketplaceEntry {
  /** Metadados do pacote. */
  package: LessonPackage;
  /** Metadados de publicação. */
  publication: PublicationMetadata;
  /** Avaliações da comunidade. */
  ratings: Rating[];
  /** Estatísticas de uso. */
  stats: UsageStats;
}

/** Metadados de publicação. */
export interface PublicationMetadata {
  publishedBy: string; // instanceId
  publishedAt: string;
  version: string;
  changelog: string;
  verified: boolean;
  verifiedAt?: string;
  verifiedBy?: string;
}

/** Avaliação da comunidade. */
export interface Rating {
  id: string;
  instanceId: string;
  instanceName: string;
  rating: 1 | 2 | 3 | 4 | 5;
  comment: string;
  createdAt: string;
  verified: boolean;
}

/** Estatísticas de uso. */
export interface UsageStats {
  downloads: number;
  imports: number;
  successRate: number; // % de imports que resultaram em sucesso
  lastUsed: string;
  usedByInstances: string[];
}

/** Consulta de busca. */
export interface SearchQuery {
  /** Termo de busca. */
  query?: string;
  /** Tipos de lição. */
  types?: string[];
  /** Tags. */
  tags?: string[];
  /** Confiança mínima. */
  minConfidence?: "observed" | "inferred" | "confirmed";
  /** Autor/Instância. */
  author?: string;
  /** Ordenação. */
  sortBy?: "relevance" | "downloads" | "rating" | "recent" | "verified";
  /** Paginação. */
  limit?: number;
  offset?: number;
}

/** Resultado de busca. */
export interface SearchResult {
  entries: MarketplaceEntry[];
  total: number;
  hasMore: boolean;
}

/** Gerenciador do marketplace. */
export class MarketplaceManager {
  private config: MarketplaceConfig;
  private db: DatabaseSync;
  private distribution: DistributionManager;
  private localCache: Map<string, MarketplaceEntry> = new Map();
  private registryCache: Map<string, MarketplaceEntry> = new Map();

  constructor(config: MarketplaceConfig, db: DatabaseSync) {
    this.config = config;
    this.db = db;
    this.distribution = createDistributionManager({
      inboxDir: path.join(config.cacheDir, "inbox"),
      outboxDir: path.join(config.cacheDir, "outbox"),
      instanceId: config.instanceId,
      instanceName: config.instanceName,
      trustedPublicKeys: config.trustedKeys,
      privateKeyPem: config.privateKeyPem,
    });
    this.ensureDirectories();
    this.initializeSchema();
    this.loadLocalCache();
  }

  private ensureDirectories(): void {
    fs.mkdirSync(this.config.cacheDir, { recursive: true });
    fs.mkdirSync(path.join(this.config.cacheDir, "marketplace"), { recursive: true });
    fs.mkdirSync(path.join(this.config.cacheDir, "registry"), { recursive: true });
  }

  private initializeSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS marketplace_entries (
        package_id TEXT PRIMARY KEY,
        package_data TEXT NOT NULL,
        publication_data TEXT NOT NULL,
        ratings TEXT NOT NULL DEFAULT '[]',
        stats TEXT NOT NULL,
        cached_at TEXT NOT NULL,
        source TEXT NOT NULL
      );
    `);

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS marketplace_ratings (
        id TEXT PRIMARY KEY,
        package_id TEXT NOT NULL,
        instance_id TEXT NOT NULL,
        instance_name TEXT NOT NULL,
        rating INTEGER NOT NULL,
        comment TEXT,
        created_at TEXT NOT NULL,
        verified INTEGER NOT NULL DEFAULT 0
      );
    `);

    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_marketplace_ratings_pkg ON marketplace_ratings(package_id);
    `);

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS marketplace_usage (
        id TEXT PRIMARY KEY,
        package_id TEXT NOT NULL,
        instance_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        success INTEGER,
        created_at TEXT NOT NULL
      );
    `);

    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_marketplace_usage_pkg ON marketplace_usage(package_id);
    `);
  }

  private loadLocalCache(): void {
    const rows = this.db.prepare("SELECT * FROM marketplace_entries WHERE source = 'local'").all() as any[];
    for (const row of rows) {
      const entry: MarketplaceEntry = {
        package: JSON.parse(row.package_data),
        publication: JSON.parse(row.publication_data),
        ratings: JSON.parse(row.ratings),
        stats: JSON.parse(row.stats),
      };
      this.localCache.set(entry.package.metadata.packageId, entry);
    }
    console.log(`[Marketplace] ${this.localCache.size} pacotes locais carregados`);
  }

  // ============================================================
  // PUBLICAÇÃO
  // ============================================================

  /** Publica lições no marketplace local/registry. */
  async publishLessons(
    lessons: Lesson[],
    version: string,
    changelog: string,
    options: {
      minConfidence?: "observed" | "inferred" | "confirmed";
      allowedTypes?: string[];
      tags?: string[];
    } = {}
  ): Promise<LessonPackage> {
    // Cria pacote via distribution manager
    const pkg = await this.distribution.createPackage(this.db, {
      types: options.allowedTypes as ("success_pattern" | "failure_pattern" | "risk_identified" | "strategy_effective" | "strategy_ineffective")[] | undefined,
      minConfidence: options.minConfidence,
    });

    // Adiciona metadados de publicação
    const publication: PublicationMetadata = {
      publishedBy: this.config.instanceId,
      publishedAt: new Date().toISOString(),
      version,
      changelog,
      verified: false,
    };

    const stats: UsageStats = {
      downloads: 0,
      imports: 0,
      successRate: 0,
      lastUsed: new Date().toISOString(),
      usedByInstances: [],
    };

    const entry: MarketplaceEntry = {
      package: pkg,
      publication,
      ratings: [],
      stats,
    };

    // Salva localmente
    this.saveEntry(entry, "local");

    // Se tem registry, publica lá também
    if (this.config.registryUrl) {
      await this.publishToRegistry(entry);
    }

    console.log(`[Marketplace] Publicado: ${pkg.metadata.packageId} (${pkg.metadata.lessonCount} lições)`);
    return pkg;
  }

  /** Publica no registry remoto. */
  private async publishToRegistry(entry: MarketplaceEntry): Promise<void> {
    if (!this.config.registryUrl) return;

    try {
      const response = await fetch(`${this.config.registryUrl}/api/v1/packages`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Instance-ID": this.config.instanceId,
          "X-Instance-Name": this.config.instanceName,
        },
        body: JSON.stringify({
          package: entry.package,
          publication: entry.publication,
        }),
      });

      if (!response.ok) {
        throw new Error(`Registry error: ${response.status}`);
      }

      console.log(`[Marketplace] Publicado no registry: ${entry.package.metadata.packageId}`);
    } catch (error) {
      console.error("[Marketplace] Falha ao publicar no registry:", error);
    }
  }

  // ============================================================
  // BUSCA E DESCOBERTA
  // ============================================================

  /** Busca pacotes no marketplace. */
  async search(query: SearchQuery = {}): Promise<SearchResult> {
    const allEntries = [
      ...this.localCache.values(),
      ...this.registryCache.values(),
    ];

    let filtered = allEntries;

    // Filtros
    if (query.query) {
      const q = query.query.toLowerCase();
      filtered = filtered.filter(e => 
        e.package.metadata.tags.some(t => t.toLowerCase().includes(q)) ||
        e.package.lessons.some(l => l.description.toLowerCase().includes(q) || l.context.toLowerCase().includes(q))
      );
    }

    if (query.types?.length) {
      filtered = filtered.filter(e => 
        e.package.lessons.some(l => query.types!.includes(l.type))
      );
    }

    if (query.tags?.length) {
      filtered = filtered.filter(e =>
        query.tags!.some(t => e.package.metadata.tags.includes(t))
      );
    }

    if (query.minConfidence) {
      const order = { observed: 1, inferred: 2, confirmed: 3 };
      const min = order[query.minConfidence];
      filtered = filtered.filter(e =>
        e.package.lessons.some(l => order[l.confidence] >= min)
      );
    }

    if (query.author) {
      filtered = filtered.filter(e => e.publication.publishedBy === query.author);
    }

    // Ordenação
    const sortBy = query.sortBy || "relevance";
    filtered.sort((a, b) => {
      switch (sortBy) {
        case "downloads": return b.stats.downloads - a.stats.downloads;
        case "rating": return this.getAvgRating(b) - this.getAvgRating(a);
        case "recent": return new Date(b.publication.publishedAt).getTime() - new Date(a.publication.publishedAt).getTime();
        case "verified": return (b.publication.verified ? 1 : 0) - (a.publication.verified ? 1 : 0);
        default: return 0; // relevance - manter ordem original
      }
    });

    const offset = query.offset || 0;
    const limit = query.limit || 20;
    const paginated = filtered.slice(offset, offset + limit);

    return {
      entries: paginated,
      total: filtered.length,
      hasMore: offset + limit < filtered.length,
    };
  }

  /** Obtém detalhes de um pacote. */
  async getPackage(packageId: string): Promise<MarketplaceEntry | null> {
    return this.localCache.get(packageId) || this.registryCache.get(packageId) || null;
  }

  /** Sincroniza com registry remoto. */
  async syncWithRegistry(): Promise<{ synced: number; errors: string[] }> {
    if (!this.config.registryUrl) {
      return { synced: 0, errors: ["Registry não configurado"] };
    }

    try {
      const response = await fetch(`${this.config.registryUrl}/api/v1/packages?limit=100`, {
        headers: { "X-Instance-ID": this.config.instanceId },
      });

      if (!response.ok) {
        throw new Error(`Registry error: ${response.status}`);
      }

      const data = await response.json() as { packages: MarketplaceEntry[] };
      let synced = 0;
      const errors: string[] = [];

      for (const entry of data.packages) {
        try {
          // Verifica assinatura
          const verification = this.distribution.verifyPackage(entry.package);
          if (!verification.valid) {
            errors.push(`${entry.package.metadata.packageId}: ${verification.reason}`);
            continue;
          }

          this.registryCache.set(entry.package.metadata.packageId, entry);
          this.saveEntry(entry, "registry");
          synced++;
        } catch (e) {
          errors.push(`${entry.package.metadata.packageId}: ${e}`);
        }
      }

      console.log(`[Marketplace] Sincronizado: ${synced} pacotes, ${errors.length} erros`);
      return { synced, errors };
    } catch (error) {
      return { synced: 0, errors: [String(error)] };
    }
  }

  // ============================================================
  // AVALIAÇÕES E USO
  // ============================================================

  /** Avalia um pacote. */
  async ratePackage(
    packageId: string,
    rating: 1 | 2 | 3 | 4 | 5,
    comment: string
  ): Promise<void> {
    const entry = await this.getPackage(packageId);
    if (!entry) throw new Error("Pacote não encontrado");

    const newRating: Rating = {
      id: `rating-${randomUUID()}`,
      instanceId: this.config.instanceId,
      instanceName: this.config.instanceName,
      rating,
      comment,
      createdAt: new Date().toISOString(),
      verified: false,
    };

    entry.ratings.push(newRating);
    this.updateEntryRatings(packageId, entry.ratings);

    // Persiste no banco
    this.db.prepare(`
      INSERT INTO marketplace_ratings (id, package_id, instance_id, instance_name, rating, comment, created_at, verified)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      newRating.id,
      packageId,
      newRating.instanceId,
      newRating.instanceName,
      newRating.rating,
      newRating.comment,
      newRating.createdAt,
      0
    );
  }

  /** Registra uso de pacote (download/import). */
  async recordUsage(packageId: string, eventType: "download" | "import" | "success" | "failure"): Promise<void> {
    const entry = await this.getPackage(packageId);
    if (!entry) return;

    // Atualiza stats
    if (eventType === "download") entry.stats.downloads++;
    if (eventType === "import") entry.stats.imports++;
    
    if (eventType === "success" || eventType === "failure") {
      const total = entry.stats.imports || 1;
      const successes = (entry.stats.successRate / 100 * (total - 1)) + (eventType === "success" ? 1 : 0);
      entry.stats.successRate = (successes / total) * 100;
    }

    entry.stats.lastUsed = new Date().toISOString();
    if (!entry.stats.usedByInstances.includes(this.config.instanceId)) {
      entry.stats.usedByInstances.push(this.config.instanceId);
    }

    this.saveEntry(entry, this.localCache.has(packageId) ? "local" : "registry");

    // Persiste evento
    this.db.prepare(`
      INSERT INTO marketplace_usage (id, package_id, instance_id, event_type, success, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      `usage-${randomUUID()}`,
      packageId,
      this.config.instanceId,
      eventType,
      eventType === "success" ? 1 : eventType === "failure" ? 0 : null,
      new Date().toISOString()
    );
  }

  /** Obtém média de avaliações. */
  private getAvgRating(entry: MarketplaceEntry): number {
    if (entry.ratings.length === 0) return 0;
    return entry.ratings.reduce((sum, r) => sum + r.rating, 0) / entry.ratings.length;
  }

  // ============================================================
  // VERIFICAÇÃO E CONFIANÇA
  // ============================================================

  /** Solicita verificação de pacote (por mantenedor confiável). */
  async requestVerification(packageId: string, verifierInstanceId: string): Promise<void> {
    const entry = this.localCache.get(packageId);
    if (!entry) throw new Error("Pacote não encontrado localmente");

    // Em produção, notificaria o verificador
    console.log(`[Marketplace] Verificação solicitada para ${packageId} por ${verifierInstanceId}`);
  }

  /** Marca pacote como verificado. */
  async verifyPackage(packageId: string, verifierInstanceId: string): Promise<void> {
    const entry = this.localCache.get(packageId) || this.registryCache.get(packageId);
    if (!entry) throw new Error("Pacote não encontrado");

    entry.publication.verified = true;
    entry.publication.verifiedAt = new Date().toISOString();
    entry.publication.verifiedBy = verifierInstanceId;

    this.saveEntry(entry, this.localCache.has(packageId) ? "local" : "registry");
    console.log(`[Marketplace] Pacote verificado: ${packageId} por ${verifierInstanceId}`);
  }

  // ============================================================
  // IMPORTAÇÃO
  // ============================================================

  /** Importa pacote para o banco local. */
  async importPackage(packageId: string): Promise<{ imported: number; skipped: number }> {
    const entry = await this.getPackage(packageId);
    if (!entry) throw new Error("Pacote não encontrado");

    // Verifica assinatura
    const verification = this.distribution.verifyPackage(entry.package);
    if (!verification.valid) {
      throw new Error(`Assinatura inválida: ${verification.reason}`);
    }

    // Importa via distribution manager
    const result = await this.distribution.processInbox(this.db);
    
    // Registra uso
    await this.recordUsage(packageId, "import");

    return { imported: result.processed, skipped: 0 };
  }

  // ============================================================
  // PERSISTÊNCIA
  // ============================================================

  private saveEntry(entry: MarketplaceEntry, source: "local" | "registry"): void {
    const cache = source === "local" ? this.localCache : this.registryCache;
    cache.set(entry.package.metadata.packageId, entry);

    this.db.prepare(`
      INSERT OR REPLACE INTO marketplace_entries (package_id, package_data, publication_data, ratings, stats, cached_at, source)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      entry.package.metadata.packageId,
      JSON.stringify(entry.package),
      JSON.stringify(entry.publication),
      JSON.stringify(entry.ratings),
      JSON.stringify(entry.stats),
      new Date().toISOString(),
      source
    );
  }

  private updateEntryRatings(packageId: string, ratings: Rating[]): void {
    const entry = this.localCache.get(packageId) || this.registryCache.get(packageId);
    if (!entry) return;
    entry.ratings = ratings;
    this.saveEntry(entry, this.localCache.has(packageId) ? "local" : "registry");
  }

  /** Obtém estatísticas do marketplace. */
  getStats(): {
    localPackages: number;
    registryPackages: number;
    totalRatings: number;
    totalDownloads: number;
  } {
    let totalRatings = 0;
    let totalDownloads = 0;

    for (const entry of this.localCache.values()) {
      totalRatings += entry.ratings.length;
      totalDownloads += entry.stats.downloads;
    }
    for (const entry of this.registryCache.values()) {
      totalRatings += entry.ratings.length;
      totalDownloads += entry.stats.downloads;
    }

    return {
      localPackages: this.localCache.size,
      registryPackages: this.registryCache.size,
      totalRatings,
      totalDownloads,
    };
  }
}

/** Cria gerenciador do marketplace. */
export function createMarketplaceManager(config: MarketplaceConfig, db: DatabaseSync): MarketplaceManager {
  return new MarketplaceManager(config, db);
}

/** Configuração padrão para desenvolvimento. */
export function createDevMarketplaceConfig(instanceId: string): MarketplaceConfig {
  return {
    cacheDir: `.lucky/marketplace`,
    instanceId,
    instanceName: `Lucky-${instanceId.slice(0, 8)}`,
    trustedKeys: new Map(),
    autoPublishFilter: {
      minConfidence: "confirmed",
      allowedTypes: ["success_pattern", "strategy_effective", "risk_identified"],
    },
  };
}