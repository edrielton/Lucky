/** Multi-Tenancy para RSI (P7.2).
 * Suporta múltiplas organizações/projetos isolados no mesmo banco. */

import { randomUUID, createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  EvolutionExperience,
  ImprovementProposal,
  Diagnostic,
  Lesson,
  HumanDecision,
} from "./types.ts";

/** Identidade do tenant. */
export interface Tenant {
  /** ID único do tenant. */
  id: string;
  /** Nome legível. */
  name: string;
  /** Domínio/origem (ex: github.com/org, gitlab.com/group). */
  domain?: string;
  /** Chave API para autenticação. */
  apiKey: string;
  /** Configurações específicas do tenant. */
  settings: TenantSettings;
  /** Status. */
  status: "active" | "suspended" | "archived";
  /** Criação. */
  createdAt: string;
  /** Último acesso. */
  lastAccessAt?: string;
}

/** Configurações por tenant. */
export interface TenantSettings {
  /** Raiz do projeto (relativa ou absoluta). */
  projectRoot: string;
  /** Objetivo padrão para ciclos RSI. */
  defaultObjective?: string;
  /** Limites de recursos. */
  limits: {
    maxCyclesPerDay: number;
    maxConcurrentCycles: number;
    maxFilesChangedPerCycle: number;
    maxDiskUsageMb: number;
  };
  /** Componentes protegidos adicionais. */
  extraProtectedComponents?: string[];
  /** Callbacks de aprovação (serializados). */
  approvalCallbacks?: {
    authorizeExecution: string;
    approveReview: string;
    authorizePublication: string;
  };
  /** Webhooks configurados. */
  webhooks?: Array<{
    url: string;
    events: string[];
    secret?: string;
  }>;
  /** Retenção de dados (dias). */
  retentionDays?: number;
  /** Auto-aprovação para testes. */
  allowAutoApprove?: boolean;
}

/** Contexto de execução com tenant. */
export interface TenantContext {
  tenantId: string;
  tenant: Tenant;
  db: DatabaseSync;
  schemaPrefix: string;
}

/** Gerenciador multi-tenancy. */
export class MultiTenancyManager {
  private db: DatabaseSync;
  private tenants: Map<string, Tenant> = new Map();
  private tenantContexts: Map<string, TenantContext> = new Map();

  constructor(db: DatabaseSync) {
    this.db = db;
    this.initializeSchema();
    this.loadTenants();
  }

  private initializeSchema(): void {
    // Tabela de tenants
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tenants (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        domain TEXT,
        api_key_hash TEXT NOT NULL,
        settings TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        last_access_at TEXT,
        updated_at TEXT NOT NULL
      );
    `);

    // Índice por API key hash
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_tenants_api_key ON tenants(api_key_hash);
    `);

    // Adiciona tenant_id nas tabelas RSI existentes (migração)
    this.migrateExistingTables();
  }

  private migrateExistingTables(): void {
    const tables = [
      "experiences",
      "diagnostics", 
      "proposals",
      "implementations",
      "evaluations",
      "human_decisions",
      "lessons",
      "authorizations",
    ];

    for (const table of tables) {
      try {
        // Verifica se coluna tenant_id existe
        const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as any[];
        const hasTenantId = cols.some(c => c.name === "tenant_id");
        
        if (!hasTenantId) {
          this.db.exec(`ALTER TABLE ${table} ADD COLUMN tenant_id TEXT DEFAULT 'default';`);
          this.db.exec(`CREATE INDEX IF NOT EXISTS idx_${table}_tenant ON ${table}(tenant_id);`);
        }
      } catch {
        // Tabela pode não existir ainda
      }
    }
  }

  private loadTenants(): void {
    const rows = this.db.prepare("SELECT * FROM tenants WHERE status != 'archived'").all() as any[];
    
    for (const row of rows) {
      const tenant: Tenant = {
        id: row.id,
        name: row.name,
        domain: row.domain,
        apiKey: "", // Não carrega a chave real, só o hash
        settings: JSON.parse(row.settings),
        status: row.status,
        createdAt: row.created_at,
        lastAccessAt: row.last_access_at,
      };
      this.tenants.set(tenant.id, tenant);
    }

    console.log(`[MultiTenancy] ${this.tenants.size} tenants carregados`);
  }

  /** Cria novo tenant. */
  createTenant(
    name: string,
    projectRoot: string,
    options: Partial<{
      domain: string;
      apiKey: string;
      settings: Partial<TenantSettings>;
    }> = {}
  ): Tenant {
    const apiKey = options.apiKey || `lucky_${randomUUID().replace(/-/g, "")}`;
    const apiKeyHash = createHash("sha256").update(apiKey).digest("hex");
    
    const id = `tenant-${randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();

    const defaultSettings: TenantSettings = {
      projectRoot,
      limits: {
        maxCyclesPerDay: 50,
        maxConcurrentCycles: 2,
        maxFilesChangedPerCycle: 20,
        maxDiskUsageMb: 1024,
      },
      retentionDays: 90,
      allowAutoApprove: false,
      ...options.settings,
    };

    const tenant: Tenant = {
      id,
      name,
      domain: options.domain,
      apiKey, // Retornado apenas na criação
      settings: defaultSettings,
      status: "active",
      createdAt: now,
    };

    // Persiste
    this.db.prepare(`
      INSERT INTO tenants (id, name, domain, api_key_hash, settings, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      name,
      options.domain || null,
      apiKeyHash,
      JSON.stringify(defaultSettings),
      "active",
      now,
      now
    );

    this.tenants.set(id, tenant);
    console.log(`[MultiTenancy] Tenant criado: ${name} (${id})`);
    
    return tenant;
  }

  /** Obtém tenant por ID. */
  getTenant(tenantId: string): Tenant | undefined {
    return this.tenants.get(tenantId);
  }

  /** Obtém tenant por API key. */
  getTenantByApiKey(apiKey: string): Tenant | undefined {
    const hash = createHash("sha256").update(apiKey).digest("hex");
    const row = this.db.prepare("SELECT id FROM tenants WHERE api_key_hash = ? AND status = 'active'").get(hash) as any;
    return row ? this.tenants.get(row.id) : undefined;
  }

  /** Lista todos os tenants. */
  listTenants(): Tenant[] {
    return [...this.tenants.values()].filter(t => t.status !== "archived");
  }

  /** Atualiza tenant. */
  updateTenant(tenantId: string, updates: Partial<Tenant>): boolean {
    const tenant = this.tenants.get(tenantId);
    if (!tenant) return false;

    const updated = { ...tenant, ...updates };
    if (updates.settings) {
      updated.settings = { ...tenant.settings, ...updates.settings };
    }

    this.db.prepare(`
      UPDATE tenants SET name = ?, domain = ?, settings = ?, status = ?, updated_at = ?
      WHERE id = ?
    `).run(
      updated.name,
      updated.domain || null,
      JSON.stringify(updated.settings),
      updated.status,
      new Date().toISOString(),
      tenantId
    );

    this.tenants.set(tenantId, updated);
    return true;
  }

  /** Suspende tenant. */
  suspendTenant(tenantId: string): boolean {
    return this.updateTenant(tenantId, { status: "suspended" });
  }

  /** Arquiva tenant (soft delete). */
  archiveTenant(tenantId: string): boolean {
    return this.updateTenant(tenantId, { status: "archived" });
  }

  /** Registra acesso do tenant. */
  recordAccess(tenantId: string): void {
    this.db.prepare("UPDATE tenants SET last_access_at = ? WHERE id = ?")
      .run(new Date().toISOString(), tenantId);
    
    const tenant = this.tenants.get(tenantId);
    if (tenant) tenant.lastAccessAt = new Date().toISOString();
  }

  /** Cria contexto isolado para um tenant. */
  getTenantContext(tenantId: string): TenantContext | null {
    const tenant = this.tenants.get(tenantId);
    if (!tenant) return null;

    // Cria schema prefixado se não existir
    const schemaPrefix = `tenant_${tenantId.replace(/-/g, "_")}_`;
    
    // Em SQLite, usamos views ou prefixo nas queries
    // Para simplicidade, filtramos por tenant_id nas queries

    return {
      tenantId,
      tenant,
      db: this.db,
      schemaPrefix,
    };
  }

  /** Executa query no contexto do tenant. */
  queryTenant<T>(context: TenantContext, sql: string, params: any[] = []): T[] {
    // Adiciona filtro de tenant_id automaticamente
    const tenantId = context.tenantId;
    let filteredSql = sql;
    
    // Heurística simples: adiciona WHERE tenant_id = ? se não tiver WHERE
    if (!/where/i.test(sql)) {
      filteredSql += ` WHERE tenant_id = ?`;
      params = [...params, tenantId];
    } else if (!/tenant_id/i.test(sql)) {
      filteredSql += ` AND tenant_id = ?`;
      params = [...params, tenantId];
    }

    return this.db.prepare(filteredSql).all(...params) as T[];
  }

  /** Executa comando no contexto do tenant. */
  executeTenant(context: TenantContext, sql: string, params: any[] = []): any {
    const tenantId = context.tenantId;
    let filteredSql = sql;
    
    if (!/where/i.test(sql)) {
      filteredSql += ` WHERE tenant_id = ?`;
      params = [...params, tenantId];
    } else if (!/tenant_id/i.test(sql)) {
      filteredSql += ` AND tenant_id = ?`;
      params = [...params, tenantId];
    }

    return this.db.prepare(filteredSql).run(...params);
  }

  /** Obtém estatísticas do tenant. */
  getTenantStats(tenantId: string): any {
    const context = this.getTenantContext(tenantId);
    if (!context) return null;

    const stats = this.db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM experiences WHERE tenant_id = ? AND cycle_type = 'rsi') as total_cycles,
        (SELECT COUNT(*) FROM experiences WHERE tenant_id = ? AND cycle_type = 'rsi' AND outcome = 'success') as successful,
        (SELECT COUNT(*) FROM experiences WHERE tenant_id = ? AND cycle_type = 'rsi' AND outcome = 'failed') as failed,
        (SELECT COUNT(*) FROM lessons WHERE tenant_id = ?) as total_lessons,
        (SELECT COUNT(*) FROM human_decisions WHERE tenant_id = ?) as total_decisions,
        (SELECT MAX(updated_at) FROM experiences WHERE tenant_id = ?) as last_activity
    `).get(tenantId, tenantId, tenantId, tenantId, tenantId, tenantId) as any;

    return stats;
  }

  /** Limpeza de dados antigos por tenant. */
  cleanupTenantData(tenantId: string, retentionDays: number): number {
    const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
    let totalDeleted = 0;

    const tables = [
      "experiences",
      "diagnostics",
      "proposals", 
      "implementations",
      "evaluations",
      "human_decisions",
      "lessons",
    ];

    for (const table of tables) {
      try {
        const result = this.db.prepare(`
          DELETE FROM ${table} WHERE tenant_id = ? AND created_at < ?
        `).run(tenantId, cutoff);
        totalDeleted += Number(result.changes);
      } catch {
        // Tabela pode não ter tenant_id ainda
      }
    }

    console.log(`[MultiTenancy] Limpeza tenant ${tenantId}: ${totalDeleted} registros removidos`);
    return totalDeleted;
  }

  /** Verifica limites do tenant. */
  checkLimits(tenantId: string): { ok: boolean; violations: string[] } {
    const tenant = this.tenants.get(tenantId);
    if (!tenant) return { ok: false, violations: ["Tenant não encontrado"] };

    const stats = this.getTenantStats(tenantId);
    const violations: string[] = [];

    // Verifica ciclos hoje
    const today = new Date().toISOString().split("T")[0];
    const cyclesToday = this.db.prepare(`
      SELECT COUNT(*) as c FROM experiences 
      WHERE tenant_id = ? AND date(created_at) = ? AND cycle_type = 'rsi'
    `).get(tenantId, today) as any;

    if ((cyclesToday?.c || 0) >= tenant.settings.limits.maxCyclesPerDay) {
      violations.push(`Limite diário de ciclos atingido (${tenant.settings.limits.maxCyclesPerDay})`);
    }

    // Verifica ciclos concorrentes
    const concurrent = this.db.prepare(`
      SELECT COUNT(*) as c FROM experiences 
      WHERE tenant_id = ? AND phase NOT IN ('COMPLETED', 'FAILED', 'CANCELLED', 'ROLLED_BACK')
      AND cycle_type = 'rsi'
    `).get(tenantId) as any;

    if ((concurrent?.c || 0) >= tenant.settings.limits.maxConcurrentCycles) {
      violations.push(`Limite de ciclos concorrentes atingido (${tenant.settings.limits.maxConcurrentCycles})`);
    }

    return { ok: violations.length === 0, violations };
  }
}

/** Cria gerenciador multi-tenancy. */
export function createMultiTenancyManager(db: DatabaseSync): MultiTenancyManager {
  return new MultiTenancyManager(db);
}

/** Middleware de autenticação para APIs. */
export function createTenantAuthMiddleware(manager: MultiTenancyManager) {
  return async (apiKey: string): Promise<TenantContext | null> => {
    const tenant = manager.getTenantByApiKey(apiKey);
    if (!tenant) return null;
    
    manager.recordAccess(tenant.id);
    return manager.getTenantContext(tenant.id);
  };
}