/** Backup e Restauração Automatizada (P7.4).
 * Snapshots completos do estado RSI + arquivos do projeto. */

import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import type { DatabaseSync } from "node:sqlite";
import type { TenantContext } from "./multi-tenancy.ts";

/** Configuração de backup. */
export interface BackupConfig {
  /** Diretório para armazenar backups. */
  backupDir: string;
  /** Retenção (dias). */
  retentionDays: number;
  /** Compressão. */
  compress: boolean;
  /** Inclui arquivos do projeto. */
  includeProjectFiles: boolean;
  /** Exclui padrões. */
  excludePatterns: string[];
  /** Tamanho máximo de backup individual (MB). */
  maxBackupSizeMb: number;
}

/** Metadados de backup. */
export interface BackupMetadata {
  backupId: string;
  tenantId: string;
  type: "full" | "incremental" | "schema_only";
  status: "pending" | "running" | "completed" | "failed";
  createdAt: string;
  completedAt?: string;
  sizeBytes: number;
  checksum: string;
  components: {
    database: boolean;
    projectFiles: boolean;
    config: boolean;
    logs: boolean;
  };
  error?: string;
}

/** Resultado de backup. */
export interface BackupResult {
  success: boolean;
  backupId: string;
  path: string;
  sizeBytes: number;
  durationMs: number;
  error?: string;
}

/** Gerenciador de backup/restore. */
export class BackupRestoreManager {
  private config: BackupConfig;
  private db: DatabaseSync;
  private tenantId: string;
  private currentBackup: BackupMetadata | null = null;

  constructor(config: BackupConfig, db: DatabaseSync, tenantId: string) {
    this.config = {
      ...config,
      retentionDays: config.retentionDays ?? 30,
      compress: config.compress ?? true,
      includeProjectFiles: config.includeProjectFiles ?? true,
      excludePatterns: config.excludePatterns ?? [".git", "node_modules", "*.log", "*.tmp", ".env*"],
      maxBackupSizeMb: config.maxBackupSizeMb ?? 500,
    };
    this.db = db;
    this.tenantId = tenantId;
    this.ensureDirectories();
  }

  private ensureDirectories(): void {
    fs.mkdirSync(this.config.backupDir, { recursive: true });
    fs.mkdirSync(path.join(this.config.backupDir, "metadata"), { recursive: true });
    fs.mkdirSync(path.join(this.config.backupDir, "data"), { recursive: true });
  }

  /** Executa backup completo. */
  async fullBackup(tenantContext: TenantContext): Promise<BackupResult> {
    const backupId = `backup-${this.tenantId}-${Date.now()}-${randomUUID().slice(0, 8)}`;
    const started = Date.now();

    this.currentBackup = {
      backupId,
      tenantId: this.tenantId,
      type: "full",
      status: "running",
      createdAt: new Date().toISOString(),
      sizeBytes: 0,
      checksum: "",
      components: {
        database: true,
        projectFiles: this.config.includeProjectFiles,
        config: true,
        logs: false,
      },
    };

    this.saveMetadata();

    try {
      const backupDir = path.join(this.config.backupDir, "data", backupId);
      fs.mkdirSync(backupDir, { recursive: true });

      // 1. Backup do banco SQLite
      await this.backupDatabase(backupDir, tenantContext);

      // 2. Backup de arquivos do projeto (opcional)
      if (this.config.includeProjectFiles) {
        await this.backupProjectFiles(backupDir, tenantContext);
      }

      // 3. Backup de configurações
      await this.backupConfig(backupDir, tenantContext);

      // 4. Cria arquivo final (tar.gz se compress)
      let finalPath: string;
      if (this.config.compress) {
        finalPath = await this.compressBackup(backupDir, backupId);
        // Remove diretório temporário
        fs.rmSync(backupDir, { recursive: true, force: true });
      } else {
        finalPath = backupDir;
      }

      // Calcula checksum e tamanho
      const stats = fs.statSync(finalPath);
      const checksum = this.calculateChecksum(finalPath);

      // Verifica tamanho
      const sizeMb = stats.size / (1024 * 1024);
      if (sizeMb > this.config.maxBackupSizeMb) {
        throw new Error(`Backup excede tamanho máximo: ${sizeMb.toFixed(1)}MB > ${this.config.maxBackupSizeMb}MB`);
      }

      // Atualiza metadata
      this.currentBackup = {
        ...this.currentBackup,
        status: "completed",
        completedAt: new Date().toISOString(),
        sizeBytes: stats.size,
        checksum,
      };

      this.saveMetadata();

      // Limpeza de backups antigos
      await this.cleanupOldBackups();

      console.log(`[Backup] Completo: ${backupId} (${(stats.size / 1024 / 1024).toFixed(2)}MB, ${Date.now() - started}ms)`);

      return {
        success: true,
        backupId,
        path: finalPath,
        sizeBytes: stats.size,
        durationMs: Date.now() - started,
      };

    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      this.currentBackup = {
        ...this.currentBackup!,
        status: "failed",
        completedAt: new Date().toISOString(),
        error: errMsg,
      };
      this.saveMetadata();

      console.error(`[Backup] Falha: ${errMsg}`);
      return {
        success: false,
        backupId,
        path: "",
        sizeBytes: 0,
        durationMs: Date.now() - started,
        error: errMsg,
      };
    }
  }

  /** Backup incremental (apenas mudanças desde último backup). */
  async incrementalBackup(tenantContext: TenantContext, sinceBackupId?: string): Promise<BackupResult> {
    const backupId = `inc-${this.tenantId}-${Date.now()}-${randomUUID().slice(0, 8)}`;
    const started = Date.now();

    // Encontra último backup completo
    const lastFull = sinceBackupId || this.getLastFullBackupId();
    if (!lastFull) {
      console.log("[Backup] Sem backup base, executando full backup");
      return this.fullBackup(tenantContext);
    }

    this.currentBackup = {
      backupId,
      tenantId: this.tenantId,
      type: "incremental",
      status: "running",
      createdAt: new Date().toISOString(),
      sizeBytes: 0,
      checksum: "",
      components: {
        database: true,
        projectFiles: this.config.includeProjectFiles,
        config: false,
        logs: false,
      },
    };

    this.saveMetadata();

    try {
      const backupDir = path.join(this.config.backupDir, "data", backupId);
      fs.mkdirSync(backupDir, { recursive: true });

      // Backup incremental do banco (apenas registros novos/modificados)
      await this.backupDatabaseIncremental(backupDir, tenantContext, lastFull);

      if (this.config.includeProjectFiles) {
        await this.backupProjectFilesIncremental(backupDir, tenantContext, lastFull);
      }

      let finalPath: string;
      if (this.config.compress) {
        finalPath = await this.compressBackup(backupDir, backupId);
        fs.rmSync(backupDir, { recursive: true, force: true });
      } else {
        finalPath = backupDir;
      }

      const stats = fs.statSync(finalPath);
      const checksum = this.calculateChecksum(finalPath);

      this.currentBackup = {
        ...this.currentBackup,
        status: "completed",
        completedAt: new Date().toISOString(),
        sizeBytes: stats.size,
        checksum,
      };

      this.saveMetadata();

      console.log(`[Backup] Incremental: ${backupId} (${(stats.size / 1024 / 1024).toFixed(2)}MB)`);

      return {
        success: true,
        backupId,
        path: finalPath,
        sizeBytes: stats.size,
        durationMs: Date.now() - started,
      };

    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      this.currentBackup = {
        ...this.currentBackup!,
        status: "failed",
        completedAt: new Date().toISOString(),
        error: errMsg,
      };
      this.saveMetadata();
      return { success: false, backupId, path: "", sizeBytes: 0, durationMs: Date.now() - started, error: errMsg };
    }
  }

  /** Backup apenas do schema (estrutura). */
  async schemaBackup(): Promise<BackupResult> {
    const backupId = `schema-${this.tenantId}-${Date.now()}`;
    const started = Date.now();

    const backupDir = path.join(this.config.backupDir, "data", backupId);
    fs.mkdirSync(backupDir, { recursive: true });

    // Exporta schema SQL
    const schemaSql = this.db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND sql NOT NULL").all() as any[];
    const schemaContent = schemaSql.map(s => s.sql).join(";\n\n") + ";";
    
    fs.writeFileSync(path.join(backupDir, "schema.sql"), schemaContent);

    const finalPath = this.config.compress 
      ? await this.compressBackup(backupDir, backupId)
      : backupDir;

    if (this.config.compress) fs.rmSync(backupDir, { recursive: true, force: true });

    const stats = fs.statSync(finalPath);
    const checksum = this.calculateChecksum(finalPath);

    return {
      success: true,
      backupId,
      path: finalPath,
      sizeBytes: stats.size,
      durationMs: Date.now() - started,
    };
  }

  /** Restaura backup. */
  async restore(backupId: string, tenantContext: TenantContext, options: {
    restoreDatabase?: boolean;
    restoreProjectFiles?: boolean;
    restoreConfig?: boolean;
    targetDir?: string;
  } = {}): Promise<{ success: boolean; error?: string }> {
    const opts = {
      restoreDatabase: true,
      restoreProjectFiles: true,
      restoreConfig: true,
      ...options,
    };

    try {
      // Encontra backup
      const backupPath = this.findBackupPath(backupId);
      if (!backupPath) {
        throw new Error(`Backup não encontrado: ${backupId}`);
      }

      // Verifica integridade
      const metadata = this.loadMetadata(backupId);
      if (metadata) {
        const actualChecksum = this.calculateChecksum(backupPath);
        if (actualChecksum !== metadata.checksum) {
          throw new Error("Checksum do backup não confere - arquivo corrompido");
        }
      }

      // Extrai se comprimido
      let extractDir = backupPath;
      if (this.config.compress && backupPath.endsWith(".tar.gz")) {
        extractDir = await this.extractBackup(backupPath);
      }

      // Restaura banco
      if (opts.restoreDatabase) {
        await this.restoreDatabase(extractDir, tenantContext);
      }

      // Restaura arquivos do projeto
      if (opts.restoreProjectFiles && this.config.includeProjectFiles) {
        await this.restoreProjectFiles(extractDir, tenantContext, opts.targetDir);
      }

      // Restaura config
      if (opts.restoreConfig) {
        await this.restoreConfig(extractDir, tenantContext);
      }

      // Limpa diretório extraído se temporário
      if (extractDir !== backupPath && extractDir.includes("tmp")) {
        fs.rmSync(extractDir, { recursive: true, force: true });
      }

      console.log(`[Restore] Restaurado: ${backupId}`);
      return { success: true };

    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      console.error(`[Restore] Falha: ${errMsg}`);
      return { success: false, error: errMsg };
    }
  }

  /** Lista backups disponíveis. */
  listBackups(): BackupMetadata[] {
    const metadataDir = path.join(this.config.backupDir, "metadata");
    if (!fs.existsSync(metadataDir)) return [];

    const files = fs.readdirSync(metadataDir).filter(f => f.endsWith(".json"));
    return files.map(f => {
      const content = fs.readFileSync(path.join(metadataDir, f), "utf8");
      return JSON.parse(content) as BackupMetadata;
    }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /** Obtém metadata de backup. */
  getBackupMetadata(backupId: string): BackupMetadata | null {
    return this.loadMetadata(backupId);
  }

  /** Deleta backup. */
  deleteBackup(backupId: string): boolean {
    const metadata = this.loadMetadata(backupId);
    if (!metadata) return false;

    // Remove arquivo de dados
    const dataDir = path.join(this.config.backupDir, "data");
    const candidates = [
      path.join(dataDir, backupId),
      path.join(dataDir, `${backupId}.tar.gz`),
    ];

    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        fs.rmSync(candidate, { recursive: true, force: true });
      }
    }

    // Remove metadata
    const metaPath = path.join(this.config.backupDir, "metadata", `${backupId}.json`);
    if (fs.existsSync(metaPath)) {
      fs.unlinkSync(metaPath);
    }

    console.log(`[Backup] Deletado: ${backupId}`);
    return true;
  }

  // ============================================================
  // IMPLEMENTAÇÃO INTERNA
  // ============================================================

  private async backupDatabase(backupDir: string, tenantContext: TenantContext): Promise<void> {
    const dbPath = path.join(backupDir, "database.sqlite");
    
    // Usa backup API do SQLite se disponível, senão copia arquivo
    try {
      // Para SQLite, podemos usar .backup() se usar better-sqlite3
      // Aqui fazemos dump SQL
      const dumpPath = path.join(backupDir, "database.sql");
      const tables = this.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as any[];
      
      let sqlContent = "";
      for (const table of tables) {
        const name = table.name;
        if (name.startsWith("sqlite_")) continue;
        
        const createSql = this.db.prepare(`SELECT sql FROM sqlite_master WHERE type='table' AND name=?`).get(name) as any;
        if (createSql?.sql) {
          sqlContent += createSql.sql + ";\n\n";
        }

        // Dados filtrados por tenant
        const rows = this.db.prepare(`SELECT * FROM ${name} WHERE tenant_id = ?`).all(tenantContext.tenantId) as any[];
        if (rows.length > 0) {
          const columns = Object.keys(rows[0]).filter(c => c !== "tenant_id"); // tenant_id será reinsertido
          const placeholders = columns.map(() => "?").join(",");
          
          for (const row of rows) {
            const values = columns.map(c => row[c]);
            sqlContent += `INSERT INTO ${name} (${columns.join(",")}, tenant_id) VALUES (${placeholders}, '${tenantContext.tenantId}');\n`;
          }
          sqlContent += "\n";
        }
      }
      
      fs.writeFileSync(dumpPath, sqlContent);
    } catch (error) {
      // Fallback: copia arquivo do banco
      const dbFile = this.findDatabaseFile();
      if (dbFile) {
        fs.copyFileSync(dbFile, dbPath);
      }
    }
  }

  private async backupDatabaseIncremental(backupDir: string, tenantContext: TenantContext, sinceBackupId: string): Promise<void> {
    const metadata = this.loadMetadata(sinceBackupId);
    if (!metadata) throw new Error("Backup base não encontrado");

    const sinceDate = metadata.createdAt;
    const dumpPath = path.join(backupDir, "database_incremental.sql");
    
    let sqlContent = `-- Incremental desde ${sinceDate}\n\n`;
    
    const tables = ["experiences", "diagnostics", "proposals", "implementations", "evaluations", "human_decisions", "lessons", "authorizations"];
    
    for (const table of tables) {
      try {
        const rows = this.db.prepare(`
          SELECT * FROM ${table} 
          WHERE tenant_id = ? AND created_at > ?
        `).all(tenantContext.tenantId, sinceDate) as any[];
        
        if (rows.length > 0) {
          const columns = Object.keys(rows[0]).filter(c => c !== "tenant_id");
          const placeholders = columns.map(() => "?").join(",");
          
          for (const row of rows) {
            const values = columns.map(c => row[c]);
            sqlContent += `INSERT INTO ${table} (${columns.join(",")}, tenant_id) VALUES (${placeholders}, '${tenantContext.tenantId}');\n`;
          }
          sqlContent += `\n`;
        }
      } catch {
        // Tabela pode não existir
      }
    }
    
    fs.writeFileSync(dumpPath, sqlContent);
  }

  private async backupProjectFiles(backupDir: string, tenantContext: TenantContext): Promise<void> {
    const tenant = this.getTenantInfo(tenantContext);
    if (!tenant) return;

    const projectRoot = tenant.settings.projectRoot;
    if (!fs.existsSync(projectRoot)) return;

    const targetDir = path.join(backupDir, "project");
    fs.mkdirSync(targetDir, { recursive: true });

    // Usa rsync ou copy recursivo com exclusões
    this.copyWithExclusions(projectRoot, targetDir);
  }

  private async backupProjectFilesIncremental(backupDir: string, tenantContext: TenantContext, sinceBackupId: string): Promise<void> {
    // Para incremental de arquivos, seria necessário snapshot anterior
    // Simplificação: faz backup completo dos arquivos modificados recentemente
    const metadata = this.loadMetadata(sinceBackupId);
    if (!metadata) return;

    const sinceDate = new Date(metadata.createdAt);
    const tenant = this.getTenantInfo(tenantContext);
    if (!tenant) return;

    const projectRoot = tenant.settings.projectRoot;
    const targetDir = path.join(backupDir, "project");
    fs.mkdirSync(targetDir, { recursive: true });

    this.copyModifiedSince(projectRoot, targetDir, sinceDate);
  }

  private copyWithExclusions(src: string, dest: string): void {
    const entries = fs.readdirSync(src, { withFileTypes: true });
    
    for (const entry of entries) {
      if (this.shouldExclude(entry.name)) continue;
      
      const srcPath = path.join(src, entry.name);
      const destPath = path.join(dest, entry.name);
      
      if (entry.isDirectory()) {
        fs.mkdirSync(destPath, { recursive: true });
        this.copyWithExclusions(srcPath, destPath);
      } else if (entry.isFile()) {
        fs.copyFileSync(srcPath, destPath);
      }
    }
  }

  private copyModifiedSince(src: string, dest: string, since: Date): void {
    const entries = fs.readdirSync(src, { withFileTypes: true });
    
    for (const entry of entries) {
      if (this.shouldExclude(entry.name)) continue;
      
      const srcPath = path.join(src, entry.name);
      const destPath = path.join(dest, entry.name);
      
      if (entry.isDirectory()) {
        fs.mkdirSync(destPath, { recursive: true });
        this.copyModifiedSince(srcPath, destPath, since);
      } else if (entry.isFile()) {
        const stat = fs.statSync(srcPath);
        if (stat.mtime > since) {
          fs.copyFileSync(srcPath, destPath);
        }
      }
    }
  }

  private shouldExclude(name: string): boolean {
    for (const pattern of this.config.excludePatterns) {
      if (pattern.includes("*")) {
        const regex = new RegExp("^" + pattern.replace(/\*/g, ".*") + "$");
        if (regex.test(name)) return true;
      } else if (name === pattern || name.includes(pattern)) {
        return true;
      }
    }
    return false;
  }

  private async backupConfig(backupDir: string, tenantContext: TenantContext): Promise<void> {
    const configDir = path.join(backupDir, "config");
    fs.mkdirSync(configDir, { recursive: true });

    // Salva configurações do tenant
    const tenant = this.getTenantInfo(tenantContext);
    if (tenant) {
      fs.writeFileSync(
        path.join(configDir, "tenant.json"),
        JSON.stringify({ id: tenant.id, name: tenant.name, settings: tenant.settings }, null, 2)
      );
    }

    // Salva variáveis de ambiente relevantes (sem segredos)
    const safeEnv = { ...process.env };
    for (const key of Object.keys(safeEnv)) {
      if (/KEY|SECRET|TOKEN|PASSWORD/i.test(key)) {
        safeEnv[key] = "[REDACTED]";
      }
    }
    fs.writeFileSync(
      path.join(configDir, "env.json"),
      JSON.stringify(safeEnv, null, 2)
    );
  }

  private async compressBackup(sourceDir: string, backupId: string): Promise<string> {
    const outputPath = path.join(this.config.backupDir, "data", `${backupId}.tar.gz`);
    
    const result = spawnSync("tar", ["-czf", outputPath, "-C", sourceDir, "."], {
      encoding: "utf8",
      timeout: 300_000,
    });

    if (result.status !== 0) {
      throw new Error(`Falha na compressão: ${result.stderr}`);
    }

    return outputPath;
  }

  private async extractBackup(archivePath: string): Promise<string> {
    const extractDir = path.join(this.config.backupDir, "tmp", `extract-${Date.now()}`);
    fs.mkdirSync(extractDir, { recursive: true });

    const result = spawnSync("tar", ["-xzf", archivePath, "-C", extractDir], {
      encoding: "utf8",
      timeout: 300_000,
    });

    if (result.status !== 0) {
      throw new Error(`Falha na extração: ${result.stderr}`);
    }

    return extractDir;
  }

  private async restoreDatabase(extractDir: string, tenantContext: TenantContext): Promise<void> {
    const sqlFile = path.join(extractDir, "database.sql");
    const incFile = path.join(extractDir, "database_incremental.sql");

    if (fs.existsSync(sqlFile)) {
      const sql = fs.readFileSync(sqlFile, "utf8");
      this.db.exec(sql);
    }

    if (fs.existsSync(incFile)) {
      const sql = fs.readFileSync(incFile, "utf8");
      this.db.exec(sql);
    }
  }

  private async restoreProjectFiles(extractDir: string, tenantContext: TenantContext, targetDir?: string): Promise<void> {
    const projectBackup = path.join(extractDir, "project");
    if (!fs.existsSync(projectBackup)) return;

    const tenant = this.getTenantInfo(tenantContext);
    if (!tenant) return;

    const dest = targetDir || tenant.settings.projectRoot;
    
    // Backup do estado atual antes de restaurar
    const backupCurrent = `${dest}.backup-${Date.now()}`;
    if (fs.existsSync(dest)) {
      fs.cpSync(dest, backupCurrent, { recursive: true });
    }

    // Restaura
    this.copyWithExclusions(projectBackup, dest);
  }

  private async restoreConfig(extractDir: string, tenantContext: TenantContext): Promise<void> {
    const configDir = path.join(extractDir, "config");
    if (!fs.existsSync(configDir)) return;

    // Em produção, restauraria configs se necessário
    console.log("[Restore] Configurações disponíveis em:", configDir);
  }

  private calculateChecksum(filePath: string): string {
    const hash = createHash("sha256");
    const content = fs.readFileSync(filePath);
    hash.update(content);
    return hash.digest("hex");
  }

  private saveMetadata(): void {
    if (!this.currentBackup) return;
    const metaPath = path.join(this.config.backupDir, "metadata", `${this.currentBackup.backupId}.json`);
    fs.writeFileSync(metaPath, JSON.stringify(this.currentBackup, null, 2));
  }

  private loadMetadata(backupId: string): BackupMetadata | null {
    const metaPath = path.join(this.config.backupDir, "metadata", `${backupId}.json`);
    if (!fs.existsSync(metaPath)) return null;
    return JSON.parse(fs.readFileSync(metaPath, "utf8"));
  }

  private findBackupPath(backupId: string): string | null {
    const dataDir = path.join(this.config.backupDir, "data");
    const candidates = [
      path.join(dataDir, `${backupId}.tar.gz`),
      path.join(dataDir, backupId),
    ];
    for (const c of candidates) {
      if (fs.existsSync(c)) return c;
    }
    return null;
  }

  private getLastFullBackupId(): string | null {
    const backups = this.listBackups();
    const full = backups.find(b => b.type === "full" && b.status === "completed");
    return full?.backupId || null;
  }

  private getTenantInfo(tenantContext: TenantContext): { id: string; name: string; settings: any } | null {
    // Em produção, buscaria do multi-tenancy manager
    return { 
      id: tenantContext.tenantId, 
      name: tenantContext.tenant.settings.projectRoot.split("/").pop() || "unknown",
      settings: { projectRoot: tenantContext.tenant.settings.projectRoot } 
    };
  }

  private findDatabaseFile(): string | null {
    // Tenta encontrar arquivo do banco
    const candidates = [".lucky/rsi.db", "rsi.db", "data.db"];
    for (const c of candidates) {
      if (fs.existsSync(c)) return path.resolve(c);
    }
    return null;
  }

  private async cleanupOldBackups(): Promise<void> {
    const cutoff = Date.now() - this.config.retentionDays * 24 * 60 * 60 * 1000;
    const backups = this.listBackups();

    for (const backup of backups) {
      const created = new Date(backup.createdAt).getTime();
      if (created < cutoff) {
        this.deleteBackup(backup.backupId);
      }
    }
  }
}

/** Cria gerenciador de backup. */
export function createBackupManager(config: BackupConfig, db: DatabaseSync, tenantId: string): BackupRestoreManager {
  return new BackupRestoreManager(config, db, tenantId);
}

/** Agenda backups automáticos. */
export function scheduleAutoBackup(
  manager: BackupRestoreManager,
  tenantContext: TenantContext,
  cronExpression: string = "0 2 * * *" // 2h da manhã
): () => void {
  // Parser simples de cron (apenas hora/minuto)
  const [minute, hour] = cronExpression.split(" ").map(Number);
  
  const interval = setInterval(() => {
    const now = new Date();
    if (now.getHours() === hour && now.getMinutes() === minute) {
      manager.fullBackup(tenantContext).catch(console.error);
    }
  }, 60_000); // Verifica a cada minuto

  return () => clearInterval(interval);
}