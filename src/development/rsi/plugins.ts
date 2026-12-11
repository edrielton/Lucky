/** Sistema de Plugins (P8.2).
 * Estratégias customizadas, hooks, e extensibilidade para RSI. */

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type {
  ImprovementProposal,
  Diagnostic,
  IntrospectionResult,
  ImplementationResult,
  EvaluationResult,
  EvolutionExperience,
  Lesson,
  RSIState,
  RSIEvent,
} from "./types.ts";

/** Tipos de plugin suportados. */
export type PluginType = 
  | "strategy"           // Estratégia de implementação customizada
  | "diagnostic"         // Detector de diagnóstico customizado
  | "evaluator"          // Avaliador customizado
  | "hook"               // Hook em eventos do ciclo
  | "notifier"           // Notificador customizado
  | "approver"           // Aprovador customizado (além do humano)
  | "analyzer";          // Analisador de código customizado

/** Metadados do plugin. */
export interface PluginMetadata {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  license: string;
  type: PluginType;
  entryPoint: string; // Caminho relativo para o arquivo principal
  dependencies: string[]; // IDs de plugins necessários
  configSchema?: Record<string, any>; // Schema JSON para configuração
  minLuckyVersion: string;
  maxLuckyVersion?: string;
  tags: string[];
}

/** Configuração de um plugin instalado. */
export interface InstalledPlugin {
  metadata: PluginMetadata;
  config: Record<string, any>;
  enabled: boolean;
  installedAt: string;
  source: "local" | "registry" | "git";
  sourceUrl?: string;
}

/** Contexto passado para plugins. */
export interface PluginContext {
  db: DatabaseSync;
  tenantId: string;
  projectRoot: string;
  cycleId: string;
  config: Record<string, any>;
  logger: PluginLogger;
}

/** Logger para plugins. */
export interface PluginLogger {
  debug: (msg: string, meta?: any) => void;
  info: (msg: string, meta?: any) => void;
  warn: (msg: string, meta?: any) => void;
  error: (msg: string, meta?: any) => void;
}

/** Interface base para todos os plugins. */
export interface RSIPlugin {
  metadata: PluginMetadata;
  initialize(ctx: PluginContext): Promise<void>;
  shutdown(): Promise<void>;
}

/** Plugin de Estratégia - implementa applyImprovement customizado. */
export interface StrategyPlugin extends RSIPlugin {
  type: "strategy";
  /** Aplica a melhoria no sandbox. */
  apply(sandboxPath: string, proposal: ImprovementProposal, context: PluginContext): Promise<ImplementationResult>;
  /** Valida se a estratégia é aplicável à proposta. */
  canApply(proposal: ImprovementProposal): boolean;
  /** Retorna arquivos que a estratégia costuma modificar. */
  getAffectedFiles(proposal: ImprovementProposal): string[];
}

/** Plugin de Diagnóstico - detecta problemas customizados. */
export interface DiagnosticPlugin extends RSIPlugin {
  type: "diagnostic";
  /** Executa análise e retorna diagnósticos. */
  analyze(projectRoot: string, introspection: IntrospectionResult, context: PluginContext): Promise<Diagnostic[]>;
  /** Tipos de diagnóstico que este plugin detecta. */
  getDiagnosticTypes(): string[];
}

/** Plugin de Avaliação - avaliação customizada. */
export interface EvaluatorPlugin extends RSIPlugin {
  type: "evaluator";
  /** Avalia implementação. */
  evaluate(proposal: ImprovementProposal, implementation: ImplementationResult, baselinePath: string, sandboxPath: string, context: PluginContext): Promise<Partial<EvaluationResult>>;
  /** Critérios que este avaliador verifica. */
  getCriteria(): string[];
}

/** Plugin de Hook - executa em eventos do ciclo. */
export interface HookPlugin extends RSIPlugin {
  type: "hook";
  /** Eventos que este hook escuta. */
  events: RSIEvent["type"][];
  /** Prioridade (maior executa primeiro). */
  priority: number;
  /** Executa quando evento ocorre. */
  onEvent(event: RSIEvent, context: PluginContext): Promise<void>;
}

/** Plugin de Notificação - envia notificações customizadas. */
export interface NotifierPlugin extends RSIPlugin {
  type: "notifier";
  /** Envia notificação. */
  notify(event: RSIEvent, context: PluginContext): Promise<void>;
  /** Canais suportados. */
  channels: string[];
}

/** Plugin de Aprovação - aprovador automático/condicional. */
export interface ApproverPlugin extends RSIPlugin {
  type: "approver";
  /** Tipos de aprovação que suporta. */
  approvalTypes: ("execution" | "review" | "publication")[];
  /** Decide aprovação automaticamente. */
  decide(approvalType: "execution" | "review" | "publication", context: PluginContext): Promise<{ approved: boolean; reason: string }>;
}

/** Plugin de Análise - análise de código customizada. */
export interface AnalyzerPlugin extends RSIPlugin {
  type: "analyzer";
  /** Analisa código e retorna achados. */
  analyze(filePath: string, content: string, context: PluginContext): Promise<AnalyzerFinding[]>;
  /** Extensões de arquivo suportadas. */
  extensions: string[];
}

/** Achado de analisador. */
export interface AnalyzerFinding {
  file: string;
  line: number;
  column: number;
  severity: "info" | "warning" | "error" | "critical";
  rule: string;
  message: string;
  suggestion?: string;
}

/** Gerenciador de plugins. */
export class PluginManager {
  private plugins: Map<string, InstalledPlugin> = new Map();
  private instances: Map<string, RSIPlugin> = new Map();
  private pluginDir: string;
  private db: DatabaseSync;
  private tenantId: string;
  private projectRoot: string;
  private hooks: Map<RSIEvent["type"], HookPlugin[]> = new Map();

  constructor(pluginDir: string, db: DatabaseSync, tenantId: string, projectRoot: string) {
    this.pluginDir = pluginDir;
    this.db = db;
    this.tenantId = tenantId;
    this.projectRoot = projectRoot;
    this.ensureDirectories();
    this.loadPlugins();
  }

  private ensureDirectories(): void {
    fs.mkdirSync(this.pluginDir, { recursive: true });
    fs.mkdirSync(path.join(this.pluginDir, "installed"), { recursive: true });
    fs.mkdirSync(path.join(this.pluginDir, "cache"), { recursive: true });
  }

  private loadPlugins(): void {
    const installedDir = path.join(this.pluginDir, "installed");
    if (!fs.existsSync(installedDir)) return;

    const dirs = fs.readdirSync(installedDir, { withFileTypes: true })
      .filter(d => d.isDirectory());

    for (const dir of dirs) {
      try {
        const manifestPath = path.join(installedDir, dir.name, "plugin.json");
        if (!fs.existsSync(manifestPath)) continue;

        const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as PluginMetadata;
        const configPath = path.join(installedDir, dir.name, "config.json");
        const config = fs.existsSync(configPath) 
          ? JSON.parse(fs.readFileSync(configPath, "utf8")) 
          : {};

        const installed: InstalledPlugin = {
          metadata: manifest,
          config,
          enabled: true,
          installedAt: new Date().toISOString(),
          source: "local",
        };

        this.plugins.set(manifest.id, installed);
      } catch (error) {
        console.error(`[Plugins] Erro ao carregar plugin ${dir.name}:`, error);
      }
    }

    console.log(`[Plugins] ${this.plugins.size} plugins carregados`);
  }

  /** Instala plugin de um diretório local. */
  async installFromLocal(sourcePath: string, config: Record<string, any> = {}): Promise<string> {
    const manifestPath = path.join(sourcePath, "plugin.json");
    if (!fs.existsSync(manifestPath)) {
      throw new Error("plugin.json não encontrado");
    }

    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as PluginMetadata;
    
    // Valida dependências
    for (const dep of manifest.dependencies) {
      if (!this.plugins.has(dep)) {
        throw new Error(`Dependência não satisfeita: ${dep}`);
      }
    }

    // Copia para diretório de instalação
    const targetDir = path.join(this.pluginDir, "installed", manifest.id);
    if (fs.existsSync(targetDir)) {
      fs.rmSync(targetDir, { recursive: true, force: true });
    }
    this.copyRecursive(sourcePath, targetDir);

    // Salva config
    fs.writeFileSync(
      path.join(targetDir, "config.json"),
      JSON.stringify(config, null, 2)
    );

    // Registra
    const installed: InstalledPlugin = {
      metadata: manifest,
      config,
      enabled: true,
      installedAt: new Date().toISOString(),
      source: "local",
      sourceUrl: sourcePath,
    };

    this.plugins.set(manifest.id, installed);
    await this.initializePlugin(installed);

    console.log(`[Plugins] Instalado: ${manifest.name} v${manifest.version}`);
    return manifest.id;
  }

  /** Instala plugin de registry (npm-like). */
  async installFromRegistry(pluginId: string, version: string = "latest"): Promise<string> {
    // Em produção, baixaria de registry
    // Por ora, simula
    throw new Error("Registry não implementado - use installFromLocal");
  }

  /** Desinstala plugin. */
  async uninstall(pluginId: string): Promise<void> {
    const plugin = this.plugins.get(pluginId);
    if (!plugin) throw new Error("Plugin não encontrado");

    // Verifica dependentes
    for (const [, p] of this.plugins) {
      if (p.metadata.dependencies.includes(pluginId) && p.enabled) {
        throw new Error(`Plugin ${p.metadata.name} depende de ${pluginId}`);
      }
    }

    // Shutdown
    const instance = this.instances.get(pluginId);
    if (instance) {
      await instance.shutdown();
      this.instances.delete(pluginId);
    }

    // Remove hooks
    for (const [event, hooks] of this.hooks) {
      this.hooks.set(event, hooks.filter(h => h.metadata.id !== pluginId));
    }

    // Remove arquivos
    const targetDir = path.join(this.pluginDir, "installed", pluginId);
    if (fs.existsSync(targetDir)) {
      fs.rmSync(targetDir, { recursive: true, force: true });
    }

    this.plugins.delete(pluginId);
    console.log(`[Plugins] Desinstalado: ${pluginId}`);
  }

  /** Habilita/desabilita plugin. */
  async setEnabled(pluginId: string, enabled: boolean): Promise<void> {
    const plugin = this.plugins.get(pluginId);
    if (!plugin) throw new Error("Plugin não encontrado");

    if (enabled && !plugin.enabled) {
      await this.initializePlugin(plugin);
    } else if (!enabled && plugin.enabled) {
      const instance = this.instances.get(pluginId);
      if (instance) {
        await instance.shutdown();
        this.instances.delete(pluginId);
      }
    }

    plugin.enabled = enabled;
  }

  /** Inicializa plugin. */
  private async initializePlugin(installed: InstalledPlugin): Promise<void> {
    const entryPath = path.join(this.pluginDir, "installed", installed.metadata.id, installed.metadata.entryPoint);
    
    if (!fs.existsSync(entryPath)) {
      throw new Error(`Entry point não encontrado: ${entryPath}`);
    }

    // Carrega módulo dinamicamente
    const module = await import(`file://${entryPath}`);
    const PluginClass = module.default || module[Object.keys(module).find(k => k.endsWith("Plugin")) || "Plugin"];
    
    if (!PluginClass) {
      throw new Error("Classe de plugin não exportada");
    }

    const instance = new PluginClass() as RSIPlugin;
    instance.metadata = installed.metadata;

    // Cria contexto
    const ctx: PluginContext = {
      db: this.db,
      tenantId: this.tenantId,
      projectRoot: this.projectRoot,
      cycleId: "",
      config: installed.config,
      logger: this.createLogger(installed.metadata.id),
    };

    await instance.initialize(ctx);
    this.instances.set(installed.metadata.id, instance);

    // Registra hooks se for HookPlugin
    if (instance.metadata.type === "hook") {
      const hookPlugin = instance as HookPlugin;
      for (const event of hookPlugin.events) {
        const existing = this.hooks.get(event) || [];
        existing.push(hookPlugin);
        // Ordena por prioridade
        existing.sort((a, b) => b.priority - a.priority);
        this.hooks.set(event, existing);
      }
    }
  }

  /** Executa hooks para um evento. */
  async executeHooks(event: RSIEvent): Promise<void> {
    const hooks = this.hooks.get(event.type) || [];
    for (const hook of hooks) {
      if (!this.plugins.get(hook.metadata.id)?.enabled) continue;
      try {
        await hook.onEvent(event, {
          db: this.db,
          tenantId: this.tenantId,
          projectRoot: this.projectRoot,
          cycleId: event.cycleId,
          config: this.plugins.get(hook.metadata.id)?.config || {},
          logger: this.createLogger(hook.metadata.id),
        });
      } catch (error) {
        console.error(`[Plugins] Erro no hook ${hook.metadata.name}:`, error);
      }
    }
  }

  /** Obtém estratégias disponíveis. */
  getStrategies(): StrategyPlugin[] {
    return Array.from(this.instances.values())
      .filter(p => p.metadata.type === "strategy" && this.plugins.get(p.metadata.id)?.enabled)
      .map(p => p as StrategyPlugin);
  }

  /** Obtém diagnósticos disponíveis. */
  getDiagnostics(): DiagnosticPlugin[] {
    return Array.from(this.instances.values())
      .filter(p => p.metadata.type === "diagnostic" && this.plugins.get(p.metadata.id)?.enabled)
      .map(p => p as DiagnosticPlugin);
  }

  /** Obtém avaliadores disponíveis. */
  getEvaluators(): EvaluatorPlugin[] {
    return Array.from(this.instances.values())
      .filter(p => p.metadata.type === "evaluator" && this.plugins.get(p.metadata.id)?.enabled)
      .map(p => p as EvaluatorPlugin);
  }

  /** Obtém notificadores disponíveis. */
  getNotifiers(): NotifierPlugin[] {
    return Array.from(this.instances.values())
      .filter(p => p.metadata.type === "notifier" && this.plugins.get(p.metadata.id)?.enabled)
      .map(p => p as NotifierPlugin);
  }

  /** Obtém aprovadores disponíveis. */
  getApprovers(): ApproverPlugin[] {
    return Array.from(this.instances.values())
      .filter(p => p.metadata.type === "approver" && this.plugins.get(p.metadata.id)?.enabled)
      .map(p => p as ApproverPlugin);
  }

  /** Obtém analisadores disponíveis. */
  getAnalyzers(): AnalyzerPlugin[] {
    return Array.from(this.instances.values())
      .filter(p => p.metadata.type === "analyzer" && this.plugins.get(p.metadata.id)?.enabled)
      .map(p => p as AnalyzerPlugin);
  }

  /** Lista plugins instalados. */
  listPlugins(): InstalledPlugin[] {
    return Array.from(this.plugins.values());
  }

  /** Obtém plugin por ID. */
  getPlugin(pluginId: string): InstalledPlugin | undefined {
    return this.plugins.get(pluginId);
  }

  private createLogger(pluginId: string): PluginLogger {
    const prefix = `[Plugin:${pluginId}]`;
    return {
      debug: (msg, meta) => console.debug(prefix, msg, meta || ""),
      info: (msg, meta) => console.info(prefix, msg, meta || ""),
      warn: (msg, meta) => console.warn(prefix, msg, meta || ""),
      error: (msg, meta) => console.error(prefix, msg, meta || ""),
    };
  }

  private copyRecursive(src: string, dest: string): void {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
      const srcPath = path.join(src, entry.name);
      const destPath = path.join(dest, entry.name);
      if (entry.isDirectory()) {
        this.copyRecursive(srcPath, destPath);
      } else {
        fs.copyFileSync(srcPath, destPath);
      }
    }
  }

  /** Shutdown de todos os plugins. */
  async shutdown(): Promise<void> {
    for (const [id, instance] of this.instances) {
      try {
        await instance.shutdown();
      } catch (error) {
        console.error(`[Plugins] Erro no shutdown de ${id}:`, error);
      }
    }
    this.instances.clear();
  }
}

/** Cria gerenciador de plugins. */
export function createPluginManager(pluginDir: string, db: DatabaseSync, tenantId: string, projectRoot: string): PluginManager {
  return new PluginManager(pluginDir, db, tenantId, projectRoot);
}

/** Template para criar novo plugin. */
export const PLUGIN_TEMPLATE = {
  strategy: `
import { StrategyPlugin, PluginContext, ImprovementProposal, ImplementationResult } from "lucky/rsi";

export default class MyStrategyPlugin implements StrategyPlugin {
  metadata = {
    id: "my-strategy",
    name: "Minha Estratégia",
    version: "1.0.0",
    description: "Descrição da estratégia",
    author: "Seu Nome",
    license: "MIT",
    type: "strategy" as const,
    entryPoint: "index.ts",
    dependencies: [],
    minLuckyVersion: "0.3.0",
    tags: ["custom", "refactor"],
  };

  async initialize(ctx: PluginContext): Promise<void> {
    ctx.logger.info("Estratégia inicializada");
  }

  async shutdown(): Promise<void> {}

  canApply(proposal: ImprovementProposal): boolean {
    return proposal.strategy === "my-strategy";
  }

  getAffectedFiles(proposal: ImprovementProposal): string[] {
    return proposal.affectedFiles;
  }

  async apply(sandboxPath: string, proposal: ImprovementProposal, context: PluginContext): Promise<ImplementationResult> {
    // Implementa lógica de aplicação
    return {
      improvementId: proposal.improvementId,
      success: true,
      appliedFiles: [],
      createdFiles: [],
      removedFiles: [],
      diff: "",
      staticAnalysis: { ok: true, errors: [], warnings: [] },
      testResult: null,
      timestamp: new Date().toISOString(),
    };
  }
}
  `,
  diagnostic: `
import { DiagnosticPlugin, PluginContext, IntrospectionResult, Diagnostic } from "lucky/rsi";

export default class MyDiagnosticPlugin implements DiagnosticPlugin {
  metadata = {
    id: "my-diagnostic",
    name: "Meu Diagnóstico",
    version: "1.0.0",
    description: "Detector customizado",
    author: "Seu Nome",
    license: "MIT",
    type: "diagnostic" as const,
    entryPoint: "index.ts",
    dependencies: [],
    minLuckyVersion: "0.3.0",
    tags: ["security", "custom"],
  };

  async initialize(ctx: PluginContext): Promise<void> {}

  async shutdown(): Promise<void> {}

  getDiagnosticTypes(): string[] {
    return ["my_custom_type"];
  }

  async analyze(projectRoot: string, introspection: IntrospectionResult, context: PluginContext): Promise<Diagnostic[]> {
    const diagnostics: Diagnostic[] = [];
    // Lógica de análise
    return diagnostics;
  }
}
  `,
  hook: `
import { HookPlugin, PluginContext, RSIEvent } from "lucky/rsi";

export default class MyHookPlugin implements HookPlugin {
  metadata = {
    id: "my-hook",
    name: "Meu Hook",
    version: "1.0.0",
    description: "Hook em eventos",
    author: "Seu Nome",
    license: "MIT",
    type: "hook" as const,
    entryPoint: "index.ts",
    dependencies: [],
    minLuckyVersion: "0.3.0",
    tags: ["audit", "notification"],
  };

  events = ["cycle_completed", "cycle_failed", "human_review_requested"] as RSIEvent["type"][];
  priority = 10;

  async initialize(ctx: PluginContext): Promise<void> {}

  async shutdown(): Promise<void> {}

  async onEvent(event: RSIEvent, context: PluginContext): Promise<void> {
    context.logger.info(\`Evento recebido: \${event.type}\`);
    // Lógica customizada
  }
}
  `,
};