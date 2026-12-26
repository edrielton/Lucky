import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import type {
  PluginManifest,
  PluginState,
  PluginInstance,
  PluginContext,
  PluginRegistrar,
  PluginEventBus,
  PluginLogger,
  PluginCommand,
  PluginHook,
  PluginHookName,
  PluginHookContext,
  PluginHookResult,
  PluginEvent,
  PluginPermission,
  Tool,
  ModelProvider,
  ReadonlyCoreAPI,
  PluginResearchProvider,
  PluginLoadResult,
  PluginManagerConfig,
  PluginManager,
  PluginContextFactory,
  Mode,
} from "./types.ts";
import type { Audit } from "../kernel/audit.ts";
import type { Store } from "../store.ts";
import type { ApprovalGate } from "../kernel/approval.ts";
import type { CycleManager, CycleSnapshot } from "../development/cycle-types.ts";

/** Carrega manifesto de plugin (plugin.json ou package.json com campo lucky). */
export function loadManifest(pluginDir: string): PluginManifest | null {
  const manifestPath = path.join(pluginDir, "plugin.json");
  const packagePath = path.join(pluginDir, "package.json");

  if (fs.existsSync(manifestPath)) {
    try {
      return JSON.parse(fs.readFileSync(manifestPath, "utf8")) as PluginManifest;
    } catch {
      return null;
    }
  }

  if (fs.existsSync(packagePath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(packagePath, "utf8"));
      if (pkg.lucky && pkg.lucky.manifest) {
        return { ...pkg.lucky.manifest, main: pkg.main ?? pkg.lucky.manifest.main };
      }
    } catch {
      return null;
    }
  }

  return null;
}

/** Valida manifesto do plugin. */
export function validateManifest(manifest: unknown): manifest is PluginManifest {
  if (!manifest || typeof manifest !== "object") return false;
  const m = manifest as Record<string, unknown>;
  return (
    typeof m.name === "string" &&
    m.name.length > 0 &&
    /^[a-z0-9-]+$/.test(m.name) &&
    typeof m.version === "string" &&
    typeof m.description === "string" &&
    typeof m.luckyVersion === "string" &&
    typeof m.main === "string"
  );
}

/** Lê a versão do Lucky a partir do package.json do projeto. */
export function readLuckyVersion(packageJsonPath?: string): string {
  const pkgPath = packageJsonPath ?? path.join(process.cwd(), "package.json");
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as {
      version?: string;
    };
    const version = pkg.version;
    if (typeof version === "string" && /^\d+\.\d+\.\d+/.test(version)) {
      return version;
    }
  } catch {
    // Ignora erros de leitura/parse
  }
  return "0.0.0";
}

/** Calcula hash do diretório do plugin (para verificação de integridade). */
export function hashPluginDir(pluginDir: string): string {
  const files = getPluginFiles(pluginDir).sort();
  const hasher = createHash("sha256");
  for (const file of files) {
    const content = fs.readFileSync(file);
    hasher.update(file);
    hasher.update(content);
  }
  return hasher.digest("hex");
}

function getPluginFiles(dir: string): string[] {
  const result: string[] = [];
  function walk(d: string) {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) {
        if (!entry.name.startsWith(".") && entry.name !== "node_modules") {
          walk(full);
        }
      } else if (entry.isFile()) {
        result.push(full);
      }
    }
  }
  walk(dir);
  return result;
}

/** Cria PluginManager. */
export function createPluginManager(
  config: PluginManagerConfig,
  coreDeps: {
    audit: Audit;
    store: Store;
    approvalGate: ApprovalGate;
    cycleManager: CycleManager;
    workspace: string;
    home: string;
    mode: Mode;
  }
): PluginManager {
  const pluginStates = new Map<string, PluginState>();
  const pluginInstances = new Map<string, PluginInstance>();
  const eventHandlers = new Map<string, Set<(event: PluginEvent) => void>>();
  const globalPermissions = new Map<string, PluginPermission>();
  const registeredTools = new Map<string, Tool>();
  const toolOwners = new Map<string, string>(); // nome da ferramenta -> pluginId
  const registeredCommands = new Map<string, { command: PluginCommand; pluginId: string }>();
  const registeredHooks = new Map<PluginHookName, Array<{ pluginId: string; hook: PluginHook }>>();
  const modelProviders = new Map<string, ModelProvider>();
  const researchProviders = new Map<string, PluginResearchProvider>();

  const logger = createCoreLogger();

  // ============================================
  // Core API (somente leitura)
  // ============================================
  const readonlyCore: ReadonlyCoreAPI = {
    agentState: {
      workspace: coreDeps.workspace,
      home: coreDeps.home,
      mode: coreDeps.mode,
    },
    store: {
      getMission: coreDeps.store.getMission.bind(coreDeps.store),
      listMissions: coreDeps.store.listMissions.bind(coreDeps.store),
      listStructuredMemory: coreDeps.store.listStructuredMemory.bind(coreDeps.store),
      listExperiences: coreDeps.store.listExperiences.bind(coreDeps.store),
      listInsights: coreDeps.store.listInsights.bind(coreDeps.store),
    },
    audit: {
      count: coreDeps.audit.count.bind(coreDeps.audit),
      verify: coreDeps.audit.verify.bind(coreDeps.audit),
    },
  };

  // ============================================
  // Event Bus
  // ============================================
  const eventBus: PluginEventBus = {
    emit(event: PluginEvent) {
      const handlers = eventHandlers.get(event.name) ?? new Set();
      for (const handler of handlers) {
        try {
          handler(event);
        } catch (e) {
          logger.error(`Erro no handler de evento ${event.name}`, { error: String(e) });
        }
      }
      // Wildcard handlers
      const wildcards = eventHandlers.get("*") ?? new Set();
      for (const handler of wildcards) {
        try {
          handler(event);
        } catch (e) {
          logger.error(`Erro no wildcard handler`, { error: String(e) });
        }
      }
    },
    on(eventName: string, handler: (event: PluginEvent) => void) {
      const set = eventHandlers.get(eventName) ?? new Set();
      set.add(handler);
      eventHandlers.set(eventName, set);
      return () => set.delete(handler);
    },
    once(eventName: string, handler: (event: PluginEvent) => void) {
      const wrapper = (event: PluginEvent) => {
        handler(event);
        eventBus.on(eventName, wrapper); // remove after first call
      };
      return eventBus.on(eventName, wrapper);
    },
  };

  // ============================================
  // Logger Factory
  // ============================================
  function createPluginLogger(pluginId: string): PluginLogger {
    return {
      debug: (msg, meta) => logger.debug(`[${pluginId}] ${msg}`, meta),
      info: (msg, meta) => logger.info(`[${pluginId}] ${msg}`, meta),
      warn: (msg, meta) => logger.warn(`[${pluginId}] ${msg}`, meta),
      error: (msg, meta) => logger.error(`[${pluginId}] ${msg}`, meta),
    };
  }

  // ============================================
  // Registrar
  // ============================================
  const registrar: PluginRegistrar = {
    registerTool(tool: Tool, pluginId?: string) {
      if (registeredTools.has(tool.name)) {
        throw new Error(`Ferramenta já registrada: ${tool.name}`);
      }
      registeredTools.set(tool.name, tool);
      if (pluginId) {
        toolOwners.set(tool.name, pluginId);
      }
      logger.info(`Tool registrada: ${tool.name}${pluginId ? ` (plugin: ${pluginId})` : ""}`);
    },
    unregisterTool(toolName: string) {
      registeredTools.delete(toolName);
    },
    registerCommand(command: PluginCommand) {
      if (registeredCommands.has(command.name)) {
        throw new Error(`Comando já registrado: ${command.name}`);
      }
      // pluginId será preenchido pelo manager
      logger.info(`Comando registrado: ${command.name}`);
    },
    unregisterCommand(commandName: string) {
      registeredCommands.delete(commandName);
    },
    registerHook(hook: PluginHook) {
      // pluginId será preenchido pelo manager
      const hooks = registeredHooks.get(hook.name) ?? [];
      hooks.push({ pluginId: "", hook });
      hooks.sort((a, b) => (b.hook.priority ?? 0) - (a.hook.priority ?? 0));
      registeredHooks.set(hook.name, hooks);
      logger.info(`Hook registrado: ${hook.name}`);
    },
    registerModelProvider(provider: ModelProvider) {
      if (modelProviders.has(provider.name)) {
        throw new Error(`Model provider já registrado: ${provider.name}`);
      }
      modelProviders.set(provider.name, provider);
      logger.info(`Model provider registrado: ${provider.name}`);
    },
    registerResearchProvider(provider: PluginResearchProvider) {
      if (researchProviders.has(provider.id)) {
        throw new Error(`Research provider já registrado: ${provider.id}`);
      }
      researchProviders.set(provider.id, provider);
      logger.info(`Research provider registrado: ${provider.id}`);
    },
    declarePermission(permission: PluginPermission) {
      globalPermissions.set(permission.id, permission);
    },
  };

  // ============================================
  // Plugin Context Factory
  // ============================================
  const contextFactory: PluginContextFactory = {
    createContext(pluginId: string, pluginDir: string, config: Record<string, unknown>): PluginContext {
      return {
        pluginId,
        pluginDir,
        config,
        logger: createPluginLogger(pluginId),
        core: readonlyCore,
        registrar,
        eventBus,
      };
    },
  };

  // ============================================
  // Plugin Manager Implementation
  // ============================================
  const manager: PluginManager = {
    async loadAll(): Promise<PluginLoadResult[]> {
      const results: PluginLoadResult[] = [];
      const pluginDirs = discoverPlugins(config.pluginsDir);

      for (const dir of pluginDirs) {
        const result = await loadPlugin(dir);
        results.push(result);
      }
      return results;
    },

    async loadPlugin(pluginId: string): Promise<PluginLoadResult> {
      const pluginDir = findPluginDir(pluginId);
      if (!pluginDir) {
        return { success: false, pluginId, error: `Plugin não encontrado: ${pluginId}` };
      }
      return loadPlugin(pluginDir);
    },

    async unloadPlugin(pluginId: string): Promise<void> {
      const state = pluginStates.get(pluginId);
      if (!state || state.status === "unloaded") return;

      // Chama shutdown se existir
      if (state.instance?.shutdown) {
        const context = contextFactory.createContext(pluginId, state.manifest.main, state.config);
        try {
          await state.instance.shutdown(context);
        } catch (e) {
          logger.warn(`Erro no shutdown do plugin ${pluginId}`, { error: String(e) });
        }
      }

      // Remove ferramentas, comandos, hooks registrados por este plugin
      for (const [name, tool] of registeredTools) {
        // Not ideal: would need to track which plugin registered what
        // For now, just log
      }
      for (const [name, { pluginId: pid }] of registeredCommands) {
        if (pid === pluginId) registeredCommands.delete(name);
      }
      for (const hookName of ["beforeToolExecute", "afterToolExecute", "beforeAgentStep", "afterAgentStep", "beforeCycleTransition", "afterCycleTransition", "onError", "onConfigChange", "onShutdown"] as PluginHookName[]) {
        const hooks = registeredHooks.get(hookName);
        if (hooks) {
          const filtered = hooks.filter((h) => h.pluginId !== pluginId);
          registeredHooks.set(hookName, filtered);
        }
      }

      // Remove providers
      for (const [name, provider] of modelProviders) {
        // Would need tracking
      }
      for (const [id, provider] of researchProviders) {
        // Would need tracking
      }

      pluginStates.delete(pluginId);
      pluginInstances.delete(pluginId);
      logger.info(`Plugin descarregado: ${pluginId}`);
    },

    async reloadPlugin(pluginId: string): Promise<PluginLoadResult> {
      await manager.unloadPlugin(pluginId);
      return manager.loadPlugin(pluginId);
    },

    getPluginState(pluginId: string): PluginState | undefined {
      return pluginStates.get(pluginId);
    },

    listPlugins(): PluginState[] {
      return Array.from(pluginStates.values());
    },

    /**
     * Retorna cópia das permissões registradas por todos os plugins.
     * Usado pelo ToolExecutionService para autorização central.
     */
    getToolPermissions(): Map<string, PluginPermission> {
      return new Map(globalPermissions);
    },

    /**
     * Retorna o pluginId proprietário de uma ferramenta, ou undefined se for builtin.
     */
    getToolOwner(toolName: string): string | undefined {
      return toolOwners.get(toolName);
    },

    /**
     * Retorna cópia de todas as ferramentas registradas.
     */
    getRegisteredTools(): Tool[] {
      return Array.from(registeredTools.values());
    },

    getPluginExports<T = unknown>(pluginId: string): T | undefined {
      const instance = pluginInstances.get(pluginId);
      return instance?.exports as T | undefined;
    },

    isPluginHealthy(pluginId: string): boolean {
      const state = pluginStates.get(pluginId);
      return state?.status === "loaded";
    },

    async configurePlugin(pluginId: string, newConfig: Record<string, unknown>): Promise<void> {
      const state = pluginStates.get(pluginId);
      if (!state) throw new Error(`Plugin não encontrado: ${pluginId}`);
      state.config = { ...state.config, ...newConfig };
      // Emite evento de mudança de config
      eventBus.emit({
        name: "plugin.config.changed",
        sourcePluginId: pluginId,
        timestamp: new Date().toISOString(),
        payload: { pluginId, config: state.config },
      });
    },

    async shutdownAll(): Promise<void> {
      for (const pluginId of pluginStates.keys()) {
        await manager.unloadPlugin(pluginId);
      }
    },
  };

  // ============================================
  // Internal Functions
  // ============================================

  function discoverPlugins(pluginsDir: string): string[] {
    if (!fs.existsSync(pluginsDir)) return [];
    const dirs: string[] = [];
    for (const entry of fs.readdirSync(pluginsDir, { withFileTypes: true })) {
      if (entry.isDirectory() && !entry.name.startsWith(".")) {
        dirs.push(path.join(pluginsDir, entry.name));
      }
    }
    return dirs;
  }

  function findPluginDir(pluginId: string): string | null {
    const dirs = discoverPlugins(config.pluginsDir);
    for (const dir of dirs) {
      const manifest = loadManifest(dir);
      if (manifest && manifest.name === pluginId) return dir;
    }
    return null;
  }

  async function loadPlugin(pluginDir: string): Promise<PluginLoadResult> {
    const startTime = Date.now();
    const manifest = loadManifest(pluginDir);

    if (!manifest || !validateManifest(manifest)) {
      return { success: false, pluginId: path.basename(pluginDir), error: "Manifesto inválido ou ausente" };
    }

    const pluginId = manifest.name;
    const warnings: string[] = [];

    // Verifica se já carregado
    if (pluginStates.has(pluginId)) {
      const existing = pluginStates.get(pluginId)!;
      if (existing.status === "loaded") {
        return { success: true, pluginId, warnings: [`Plugin ${pluginId} já carregado`] };
      }
    }

    // Verifica versão do Lucky
    const luckyVersion = readLuckyVersion();
    if (!semverSatisfies(luckyVersion, manifest.luckyVersion)) {
      warnings.push(`Versão do Lucky (${luckyVersion}) pode não satisfazer requisito: ${manifest.luckyVersion}`);
    }

    // Verifica dependências
    if (manifest.dependencies) {
      for (const [depName, depVersion] of Object.entries(manifest.dependencies)) {
        const depState = pluginStates.get(depName);
        if (!depState || depState.status !== "loaded") {
          return { success: false, pluginId, error: `Dependência não satisfeita: ${depName}@${depVersion}` };
        }
      }
    }

    // Marca como carregando
    const initialState: PluginState = {
      manifest,
      status: "loading",
      config: { ...manifest.defaultConfig },
    };
    pluginStates.set(pluginId, initialState);

    try {
      // Carrega módulo principal
      const entryPath = path.join(pluginDir, manifest.main);
      if (!fs.existsSync(entryPath)) {
        throw new Error(`Arquivo principal não encontrado: ${manifest.main}`);
      }

      // Carrega como módulo ES
      const moduleUrl = pathToFileURL(entryPath);
      const mod = await import(moduleUrl);

      // Verifica exportação padrão ou named
      const pluginModule = mod.default ?? mod;
      if (!pluginModule || typeof pluginModule !== "object") {
        throw new Error("Plugin deve exportar um objeto (default ou named)");
      }

      // Instancia plugin
      const context = contextFactory.createContext(pluginId, pluginDir, initialState.config);
      const instance: PluginInstance = {
        initialize: pluginModule.initialize,
        shutdown: pluginModule.shutdown,
        exports: pluginModule.exports,
      };

      // Registra ferramentas, comandos, hooks do plugin
      if (pluginModule.tools) {
        for (const tool of pluginModule.tools) {
          registrar.registerTool(tool, pluginId);
        }
      }
      if (pluginModule.commands) {
        for (const cmd of pluginModule.commands) {
          registeredCommands.set(cmd.name, { command: cmd, pluginId });
        }
      }
      if (pluginModule.hooks) {
        for (const hook of pluginModule.hooks) {
          const hooks = registeredHooks.get(hook.name) ?? [];
          hooks.push({ pluginId, hook });
          hooks.sort((a, b) => (b.hook.priority ?? 0) - (a.hook.priority ?? 0));
          registeredHooks.set(hook.name, hooks);
        }
      }
      if (pluginModule.modelProvider) {
        modelProviders.set(pluginModule.modelProvider.name, pluginModule.modelProvider);
      }
      if (pluginModule.researchProvider) {
        researchProviders.set(pluginModule.researchProvider.id, pluginModule.researchProvider);
      }
      if (pluginModule.permissions) {
        for (const perm of pluginModule.permissions) {
          registrar.declarePermission(perm);
        }
      }

      // Chama initialize se existir
      if (instance.initialize) {
        await instance.initialize(context);
      }

      // Atualiza estado
      const finalState: PluginState = {
        ...initialState,
        status: "loaded",
        loadedAt: new Date().toISOString(),
        instance,
      };
      pluginStates.set(pluginId, finalState);
      pluginInstances.set(pluginId, instance);

      logger.info(`Plugin carregado: ${pluginId}@${manifest.version} (${Date.now() - startTime}ms)`);

      return { success: true, pluginId, warnings };
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error);
      pluginStates.set(pluginId, {
        ...initialState,
        status: "error",
        error: errorMsg,
      });
      logger.error(`Falha ao carregar plugin ${pluginId}`, { error: errorMsg });
      return { success: false, pluginId, error: errorMsg };
    }
  }

  return manager;
}

function createCoreLogger(): PluginLogger {
  return {
    debug: (msg, meta) => console.debug(`[PLUGIN] ${msg}`, meta ?? ""),
    info: (msg, meta) => console.info(`[PLUGIN] ${msg}`, meta ?? ""),
    warn: (msg, meta) => console.warn(`[PLUGIN] ${msg}`, meta ?? ""),
    error: (msg, meta) => console.error(`[PLUGIN] ${msg}`, meta ?? ""),
  };
}

function pathToFileURL(filePath: string): string {
  return `file://${path.resolve(filePath).replace(/\\/g, "/")}`;
}

function semverSatisfies(version: string, range: string): boolean {
  // Simplified semver check - in production use a proper semver library
  if (range === "*" || range === "") return true;
  if (range.startsWith("^")) {
    const [major] = range.slice(1).split(".").map(Number);
    const [vMajor] = version.split(".").map(Number);
    return vMajor === major;
  }
  if (range.startsWith("~")) {
    const [major, minor] = range.slice(1).split(".").map(Number);
    const [vMajor, vMinor] = version.split(".").map(Number);
    return vMajor === major && vMinor === minor;
  }
  return version === range;
}