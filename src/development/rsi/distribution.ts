/** Distribuição de Modelos e Lições RSI (P6.6).
 * Compartilha aprendizados entre instâncias Lucky via arquivos assinados. */

import { createHash, createSign, createVerify, generateKeyPairSync, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type {
  Lesson,
  EvolutionExperience,
  ImprovementProposal,
  EvaluationResult,
} from "./types.ts";

/** Configuração de distribuição. */
export interface DistributionConfig {
  /** Diretório local para pacotes recebidos. */
  inboxDir: string;
  /** Diretório para pacotes enviados/assinados. */
  outboxDir: string;
  /** Chave privada para assinar (PEM). */
  privateKeyPem?: string;
  /** Chaves públicas confiáveis (mapa instanceId -> PEM). */
  trustedPublicKeys: Map<string, string>;
  /** ID desta instância. */
  instanceId: string;
  /** Nome desta instância. */
  instanceName: string;
  /** Filtro de lições para exportar. */
  exportFilter?: LessonExportFilter;
  /** Callback ao receber pacote válido. */
  onPackageReceived?: (pkg: LessonPackage) => Promise<void>;
}

/** Filtro para exportação de lições. */
export interface LessonExportFilter {
  /** Tipos de lição a incluir. */
  types?: Lesson["type"][];
  /** Confiança mínima. */
  minConfidence?: Lesson["confidence"];
  /** Componentes aplicáveis (vazio = todos). */
  components?: string[];
  /** Máximo de lições por pacote. */
  maxLessons?: number;
  /** Apenas lições recentes (dias). */
  recentDays?: number;
}

/** Pacote de lições assinado. */
export interface LessonPackage {
  /** Metadados do pacote. */
  metadata: PackageMetadata;
  /** Lições incluídas. */
  lessons: ExportableLesson[];
  /** Assinatura digital. */
  signature: string;
}

/** Metadados do pacote. */
export interface PackageMetadata {
  /** ID único do pacote. */
  packageId: string;
  /** Instância de origem. */
  sourceInstanceId: string;
  /** Nome da instância de origem. */
  sourceInstanceName: string;
  /** Timestamp de criação. */
  createdAt: string;
  /** Versão do formato. */
  version: "1.0";
  /** Hash do conteúdo (para verificação). */
  contentHash: string;
  /** Número de lições. */
  lessonCount: number;
  /** Tags/categorias. */
  tags: string[];
}

/** Lição exportável (serializável). */
export interface ExportableLesson {
  /** Tipo da lição. */
  type: Lesson["type"];
  /** Descrição. */
  description: string;
  /** Contexto. */
  context: string;
  /** Confiança. */
  confidence: Lesson["confidence"];
  /** Componentes aplicáveis. */
  applicableComponents: string[];
  /** Timestamp original. */
  createdAt: string;
  /** Experiência de origem (anonimizada). */
  sourceExperience: {
    cycleType: "rsi" | "correction" | "evolution";
    outcome: EvolutionExperience["outcome"];
    strategy?: string;
    metrics?: Record<string, number>;
  };
  /** Proposta relacionada (resumida). */
  proposalSummary?: {
    problem: string;
    strategy: string;
    affectedFiles: string[];
  };
  /** Avaliação relacionada (resumida). */
  evaluationSummary?: {
    status: EvaluationResult["status"];
    score?: number;
    regressionsCount: number;
  };
}

/** Gerenciador de distribuição. */
export class DistributionManager {
  private config: DistributionConfig;
  private keyPair: { privateKey: string; publicKey: string } | null = null;

  constructor(config: DistributionConfig) {
    this.config = config;
    this.ensureDirectories();
    
    if (config.privateKeyPem) {
      this.keyPair = {
        privateKey: config.privateKeyPem,
        publicKey: this.extractPublicKey(config.privateKeyPem),
      };
    } else {
      // Gera par de chaves se não fornecido
      this.generateKeyPair();
    }
  }

  private ensureDirectories(): void {
    fs.mkdirSync(this.config.inboxDir, { recursive: true });
    fs.mkdirSync(this.config.outboxDir, { recursive: true });
  }

  private generateKeyPair(): void {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    this.keyPair = { privateKey, publicKey };
    console.log(`[Distribution] Par de chaves gerado para instância ${this.config.instanceId}`);
  }

  private extractPublicKey(privateKeyPem: string): string {
    // Extrai chave pública da privada (simplificado)
    // Em produção, usar crypto.createPublicKey()
    return privateKeyPem; // placeholder
  }

  /** Obtém chave pública desta instância. */
  getPublicKey(): string {
    return this.keyPair?.publicKey || "";
  }

  /** Adiciona chave pública confiável. */
  addTrustedKey(instanceId: string, publicKeyPem: string): void {
    this.config.trustedPublicKeys.set(instanceId, publicKeyPem);
  }

  /** Remove chave confiável. */
  removeTrustedKey(instanceId: string): boolean {
    return this.config.trustedPublicKeys.delete(instanceId);
  }

  /** Lista chaves confiáveis. */
  listTrustedKeys(): Map<string, string> {
    return new Map(this.config.trustedPublicKeys);
  }

  // ============================================================
  // EXPORTAÇÃO (Cria pacotes assinados)
  // ============================================================

  /**
   * Cria pacote de lições a partir do banco local.
   */
  async createPackage(
    db: DatabaseSync,
    filter?: LessonExportFilter
  ): Promise<LessonPackage> {
    const lessons = await this.fetchLessons(db, filter || this.config.exportFilter);
    const exportableLessons = lessons.map(l => this.toExportableLesson(l, db));

    const metadata: PackageMetadata = {
      packageId: `pkg-${randomUUID()}`,
      sourceInstanceId: this.config.instanceId,
      sourceInstanceName: this.config.instanceName,
      createdAt: new Date().toISOString(),
      version: "1.0",
      contentHash: "",
      lessonCount: exportableLessons.length,
      tags: this.extractTags(exportableLessons),
    };

    // Calcula hash do conteúdo
    const content = JSON.stringify({ metadata: { ...metadata, contentHash: "" }, lessons: exportableLessons });
    metadata.contentHash = createHash("sha256").update(content).digest("hex");

    // Assina
    const signature = this.signPackage({ ...metadata, contentHash: metadata.contentHash }, exportableLessons);

    const pkg: LessonPackage = {
      metadata,
      lessons: exportableLessons,
      signature,
    };

    // Salva no outbox
    const filename = `${metadata.packageId}.json`;
    const filepath = path.join(this.config.outboxDir, filename);
    fs.writeFileSync(filepath, JSON.stringify(pkg, null, 2));

    console.log(`[Distribution] Pacote criado: ${filename} (${exportableLessons.length} lições)`);
    return pkg;
  }

  private async fetchLessons(db: DatabaseSync, filter?: LessonExportFilter): Promise<Lesson[]> {
    let query = "SELECT * FROM lessons WHERE 1=1";
    const params: any[] = [];

    if (filter?.types?.length) {
      query += ` AND type IN (${filter.types.map(() => "?").join(",")})`;
      params.push(...filter.types);
    }

    if (filter?.minConfidence) {
      const confidenceOrder = { observed: 1, inferred: 2, confirmed: 3 };
      const minLevel = confidenceOrder[filter.minConfidence];
      if (minLevel > 1) {
        query += ` AND confidence IN (${Object.entries(confidenceOrder).filter(([, v]) => v >= minLevel).map(([k]) => `'${k}'`).join(",")})`;
      }
    }

    if (filter?.components?.length) {
      // Busca lições que tenham qualquer um dos componentes
      const placeholders = filter.components.map(() => "?").join(",");
      query += ` AND EXISTS (SELECT 1 FROM json_each(applicable_components) WHERE value IN (${placeholders}))`;
      params.push(...filter.components);
    }

    if (filter?.recentDays) {
      const cutoff = new Date(Date.now() - filter.recentDays * 24 * 60 * 60 * 1000).toISOString();
      query += ` AND created_at >= ?`;
      params.push(cutoff);
    }

    query += ` ORDER BY created_at DESC`;
    
    if (filter?.maxLessons) {
      query += ` LIMIT ?`;
      params.push(filter.maxLessons);
    }

    const rows = db.prepare(query).all(...params) as any[];
    return rows.map(row => ({
      ...row,
      applicableComponents: JSON.parse(row.applicable_components),
    }));
  }

  private toExportableLesson(lesson: Lesson, db: DatabaseSync): ExportableLesson {
    // Busca experiência relacionada para enriquecer
    let sourceExperience: ExportableLesson["sourceExperience"] = {
      cycleType: "rsi",
      outcome: "inconclusive",
    };
    let proposalSummary: ExportableLesson["proposalSummary"];
    let evaluationSummary: ExportableLesson["evaluationSummary"];

    // Tenta encontrar experiência via description/context (heurística)
    // Em produção, haveria FK direta

    return {
      type: lesson.type,
      description: lesson.description,
      context: lesson.context,
      confidence: lesson.confidence,
      applicableComponents: lesson.applicableComponents,
      createdAt: lesson.createdAt,
      sourceExperience,
      proposalSummary,
      evaluationSummary,
    };
  }

  private extractTags(lessons: ExportableLesson[]): string[] {
    const tags = new Set<string>();
    for (const l of lessons) {
      tags.add(l.type);
      tags.add(l.confidence);
      for (const comp of l.applicableComponents) {
        const dir = path.dirname(comp);
        if (dir !== ".") tags.add(dir);
      }
    }
    return [...tags];
  }

  private signPackage(metadata: PackageMetadata, lessons: ExportableLesson[]): string {
    if (!this.keyPair) throw new Error("Chave privada não disponível para assinatura");

    const content = JSON.stringify({ metadata, lessons });
    const sign = createSign("SHA256");
    sign.update(content);
    sign.end();
    return sign.sign(this.keyPair.privateKey, "base64");
  }

  // ============================================================
  // IMPORTAÇÃO (Processa pacotes recebidos)
  // ============================================================

  /**
   * Processa pacotes na inbox.
   */
  async processInbox(db: DatabaseSync): Promise<{ processed: number; failed: number; errors: string[] }> {
    const files = fs.readdirSync(this.config.inboxDir)
      .filter(f => f.endsWith(".json"))
      .sort();

    let processed = 0;
    let failed = 0;
    const errors: string[] = [];

    for (const file of files) {
      const filepath = path.join(this.config.inboxDir, file);
      try {
        const content = fs.readFileSync(filepath, "utf8");
        const pkg = JSON.parse(content) as LessonPackage;

        // Verifica assinatura
        const verification = this.verifyPackage(pkg);
        if (!verification.valid) {
          throw new Error(`Assinatura inválida: ${verification.reason}`);
        }

        // Verifica se origem é confiável
        const trustedKey = this.config.trustedPublicKeys.get(pkg.metadata.sourceInstanceId);
        if (!trustedKey) {
          throw new Error(`Instância não confiável: ${pkg.metadata.sourceInstanceId}`);
        }

        // Importa lições
        await this.importLessons(db, pkg, trustedKey);

        // Move para processados
        const processedDir = path.join(this.config.inboxDir, "processed");
        fs.mkdirSync(processedDir, { recursive: true });
        fs.renameSync(filepath, path.join(processedDir, file));

        processed++;
        console.log(`[Distribution] Pacote processado: ${file} (${pkg.metadata.lessonCount} lições)`);

        // Callback
        if (this.config.onPackageReceived) {
          await this.config.onPackageReceived(pkg);
        }

      } catch (error) {
        failed++;
        const errMsg = error instanceof Error ? error.message : String(error);
        errors.push(`${file}: ${errMsg}`);
        console.error(`[Distribution] Falha ao processar ${file}:`, errMsg);

        // Move para erros
        const errorDir = path.join(this.config.inboxDir, "errors");
        fs.mkdirSync(errorDir, { recursive: true });
        fs.renameSync(filepath, path.join(errorDir, file));
      }
    }

    return { processed, failed, errors };
  }

  /** Verifica assinatura e integridade de um pacote. */
  public verifyPackage(pkg: LessonPackage): { valid: boolean; reason?: string } {
    if (!pkg.signature || !pkg.metadata) {
      return { valid: false, reason: "Pacote malformado" };
    }

    // Verifica hash do conteúdo
    const contentForHash = JSON.stringify({ 
      metadata: { ...pkg.metadata, contentHash: "" }, 
      lessons: pkg.lessons 
    });
    const expectedHash = createHash("sha256").update(contentForHash).digest("hex");
    if (pkg.metadata.contentHash !== expectedHash) {
      return { valid: false, reason: "Hash do conteúdo divergente" };
    }

    // Verifica assinatura
    const trustedKey = this.config.trustedPublicKeys.get(pkg.metadata.sourceInstanceId);
    if (!trustedKey) {
      return { valid: false, reason: "Chave pública da origem não encontrada" };
    }

    const content = JSON.stringify({ metadata: pkg.metadata, lessons: pkg.lessons });
    const verify = createVerify("SHA256");
    verify.update(content);
    verify.end();

    try {
      const valid = verify.verify(trustedKey, pkg.signature, "base64");
      return { valid, reason: valid ? undefined : "Assinatura inválida" };
    } catch {
      return { valid: false, reason: "Erro na verificação criptográfica" };
    }
  }

  private async importLessons(db: DatabaseSync, pkg: LessonPackage, publicKey: string): Promise<void> {
    let imported = 0;
    let skipped = 0;

    for (const lesson of pkg.lessons) {
      // Verifica se já existe lição similar
      const existing = db.prepare(`
        SELECT id FROM lessons 
        WHERE type = ? AND description = ? AND context = ?
      `).get(lesson.type, lesson.description, lesson.context) as any;

      if (existing) {
        skipped++;
        continue;
      }

      // Insere lição
      db.prepare(`
        INSERT INTO lessons (type, description, context, confidence, applicable_components, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        lesson.type,
        lesson.description,
        lesson.context,
        lesson.confidence,
        JSON.stringify(lesson.applicableComponents),
        lesson.createdAt
      );

      imported++;
    }

    console.log(`[Distribution] Lições importadas: ${imported}, ignoradas (duplicadas): ${skipped}`);
  }

  // ============================================================
  // UTILITÁRIOS
  // ============================================================

  /** Lista pacotes no outbox. */
  listOutboxPackages(): PackageMetadata[] {
    const files = fs.readdirSync(this.config.outboxDir)
      .filter(f => f.endsWith(".json"))
      .sort((a, b) => b.localeCompare(a)); // Mais recentes primeiro

    return files.map(file => {
      const content = fs.readFileSync(path.join(this.config.outboxDir, file), "utf8");
      const pkg = JSON.parse(content) as LessonPackage;
      return pkg.metadata;
    });
  }

  /** Lista pacotes na inbox. */
  listInboxPackages(): { filename: string; metadata: PackageMetadata }[] {
    const files = fs.readdirSync(this.config.inboxDir)
      .filter(f => f.endsWith(".json"));

    return files.map(file => {
      const content = fs.readFileSync(path.join(this.config.inboxDir, file), "utf8");
      const pkg = JSON.parse(content) as LessonPackage;
      return { filename: file, metadata: pkg.metadata };
    });
  }

  /** Exporta chave pública para compartilhamento. */
  exportPublicKey(): string {
    return this.getPublicKey();
  }

  /** Gera arquivo de configuração de confiança para outra instância. */
  generateTrustConfig(outputPath: string): void {
    const config = {
      instanceId: this.config.instanceId,
      instanceName: this.config.instanceName,
      publicKey: this.getPublicKey(),
      trustedInstances: [...this.config.trustedPublicKeys.entries()].map(([id, key]) => ({
        instanceId: id,
        publicKey: key,
      })),
    };
    fs.writeFileSync(outputPath, JSON.stringify(config, null, 2));
    console.log(`[Distribution] Config de confiança gerado: ${outputPath}`);
  }
}

/** Cria gerenciador de distribuição. */
export function createDistributionManager(config: DistributionConfig): DistributionManager {
  return new DistributionManager(config);
}

/** Configuração padrão para desenvolvimento. */
export function createDevDistributionConfig(instanceId: string): DistributionConfig {
  return {
    inboxDir: `.lucky/distribution/inbox`,
    outboxDir: `.lucky/distribution/outbox`,
    instanceId,
    instanceName: `Lucky-${instanceId.slice(0, 8)}`,
    trustedPublicKeys: new Map(),
    exportFilter: {
      types: ["success_pattern", "strategy_effective", "risk_identified"],
      minConfidence: "confirmed",
      maxLessons: 50,
      recentDays: 30,
    },
  };
}