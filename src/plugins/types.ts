import type { Tool, ToolContext, ToolResult, ModelProvider, ChatMessage, Mode, Decision, Risk } from "../types.ts";
import type { CycleManager, CycleSnapshot, CycleState, CycleType } from "../development/cycle-types.ts";
import type { TestRunResult } from "../testing/runner.ts";
import type { QualityGateResult } from "../testing/quality.ts";
import type { Audit } from "../kernel/audit.ts";
import type { Store } from "../store.ts";
import type { ApprovalGate } from "../kernel/approval.ts";
import type { Criterion, Mission, MemoryItem, Experience, LearningInsight, Status } from "../store.ts";

// Re-export core types for plugin authors
export type { Tool, ToolContext, ToolResult, ModelProvider, ChatMessage, Mode, Decision, Risk } from "../types.ts";
export type { Criterion, Mission, MemoryItem, Experience, LearningInsight, Status } from "../store.ts";
export type { CycleManager, CycleSnapshot, CycleState, CycleType } from "../development/cycle-types.ts";
export type { Audit } from "../kernel/audit.ts";
export type { ApprovalGate } from "../kernel/approval.ts";
export type { QualityGateResult } from "../testing/quality.ts";

/** Manifesto do plugin (package.json-like). */
export interface PluginManifest {
  name: string;
  version: string;
  description: string;
  author?: string;
  license?: string;
  /** Mínimo de versão do Lucky core exigida. */
  luckyVersion: string;
  /** Dependências de outros plugins (nome -> semver range). */
  dependencies?: Record<string, string>;
  /** Permissões declaradas pelo plugin. */
  permissions?: PluginPermission[];
  /** Ponto de entrada do plugin (arquivo principal). */
  main: string;
  /** Tags para categorização. */
  tags?: string[];
  /** Configuração padrão do plugin. */
  defaultConfig?: Record<string, unknown>;
}

/** Permissão declarada por plugin. */
export interface PluginPermission {
  /** Identificador único da permissão (ex: fs.read:workspace). */
  id: string;
  /** Descrição legível. */
  description: string;
  /** Se verdadeiro, exige aprovação explícita do usuário na primeira vez. */
  requiresApproval?: boolean;
  /** Nível de risco: low, medium, high, critical. */
  riskLevel: "low" | "medium" | "high" | "critical";
}

/** Contexto de execução passado ao plugin. */
export interface PluginContext {
  /** ID único da instância do plugin. */
  pluginId: string;
  /** Diretório do plugin (onde estão seus arquivos). */
  pluginDir: string;
  /** Configuração mesclada (default + user). */
  config: Record<string, unknown>;
  /** Logger estruturado. */
  logger: PluginLogger;
  /** Acesso ao estado global do Lucky (somente leitura). */
  readonly core: ReadonlyCoreAPI;
  /** API para registrar ferramentas, comandos, hooks. */
  registrar: PluginRegistrar;
  /** Emite eventos para outros plugins/core. */
  eventBus: PluginEventBus;
}

/** Logger do plugin (não acessa logs de outros plugins). */
export interface PluginLogger {
  debug(msg: string, meta?: Record<string, unknown>): void;
  info(msg: string, meta?: Record<string, unknown>): void;
  warn(msg: string, meta?: Record<string, unknown>): void;
  error(msg: string, meta?: Record<string, unknown>): void;
}

/** API somente leitura do core do Lucky. */
export interface ReadonlyCoreAPI {
  /** Estado do agente atual. */
  readonly agentState: {
    workspace: string;
    home: string;
    mode: Mode;
  };
  /** Acesso ao store (somente leitura). */
  readonly store: Pick<Store, "getMission" | "listMissions" | "listStructuredMemory" | "listExperiences" | "listInsights">;
  /** Auditoria (somente leitura). */
  readonly audit: Pick<Audit, "count" | "verify">;
  /** Estado do ciclo atual (se houver). */
  readonly currentCycle?: CycleSnapshot;
}

/** Registrador de extensões do plugin. */
export interface PluginRegistrar {
  /** Registra uma ferramenta. */
  registerTool(tool: Tool, pluginId?: string): void;
  /** Remove uma ferramenta registrada por este plugin. */
  unregisterTool(toolName: string): void;
  /** Registra um comando CLI. */
  registerCommand(command: PluginCommand): void;
  /** Remove um comando. */
  unregisterCommand(commandName: string): void;
  /** Registra hook de ciclo de vida. */
  registerHook(hook: PluginHook): void;
  /** Registra provedor de modelo. */
  registerModelProvider(provider: ModelProvider): void;
  /** Registra provedor de pesquisa. */
  registerResearchProvider(provider: PluginResearchProvider): void;
  /** Declara permissão usada pelo plugin. */
  declarePermission(permission: PluginPermission): void;
}

/** Comando CLI exposto pelo plugin. */
export interface PluginCommand {
  name: string;
  aliases?: string[];
  description: string;
  usage?: string;
  /** Schema dos argumentos (JSON Schema). */
  argsSchema?: Record<string, unknown>;
  /** Handler do comando. */
  handler: (args: Record<string, unknown>, context: PluginCommandContext) => Promise<void>;
}

/** Contexto passado ao handler do comando. */
export interface PluginCommandContext {
  pluginId: string;
  output: (line: string) => void;
  error: (line: string) => void;
  question: (prompt: string) => Promise<string>;
  core: ReadonlyCoreAPI;
  config: Record<string, unknown>;
}

/** Hook de ciclo de vida. */
export interface PluginHook {
  /** Nome do hook. */
  name: PluginHookName;
  /** Prioridade (maior executa primeiro). */
  priority?: number;
  /** Handler do hook. */
  handler: (context: PluginHookContext) => Promise<PluginHookResult>;
}

/** Nomes de hooks disponíveis. */
export type PluginHookName =
  | "beforeToolExecute"
  | "afterToolExecute"
  | "beforeAgentStep"
  | "afterAgentStep"
  | "beforeCycleTransition"
  | "afterCycleTransition"
  | "onError"
  | "onConfigChange"
  | "onShutdown";

/** Contexto passado ao hook. */
export interface PluginHookContext {
  pluginId: string;
  hookName: PluginHookName;
  /** Dados específicos do hook. */
  data: Record<string, unknown>;
  /** API para modificar comportamento (ex: cancelar execução). */
  control: {
    /** Cancela a operação que disparou o hook. */
    cancel: (reason: string) => void;
    /** Modifica dados antes de prosseguir. */
    modify: (data: Record<string, unknown>) => void;
  };
}

/** Resultado do hook. */
export interface PluginHookResult {
  /** Se true, continua processamento normal. Se false, cancela (se hook suporta). */
  continue: boolean;
  /** Dados modificados (se apply). */
  modifiedData?: Record<string, unknown>;
}

/** Barramento de eventos entre plugins e core. */
export interface PluginEventBus {
  /** Emite evento. */
  emit(event: PluginEvent): void;
  /** Assina evento. Retorna função de unsubscribe. */
  on(eventName: string, handler: (event: PluginEvent) => void): () => void;
  /** Assina evento uma única vez. */
  once(eventName: string, handler: (event: PluginEvent) => void): () => void;
}

/** Evento do sistema de plugins. */
export interface PluginEvent {
  name: string;
  sourcePluginId?: string;
  timestamp: string;
  payload: Record<string, unknown>;
}

/** Provedor de pesquisa customizado (ex: Kaggle, GitHub, etc.). */
export interface PluginResearchProvider {
  id: string;
  name: string;
  /** Busca recursos. */
  search(query: string, options?: Record<string, unknown>): Promise<PluginSearchResult[]>;
  /** Obtém detalhes de um recurso. */
  getDetails(resourceId: string): Promise<PluginResourceDetails | null>;
  /** Baixa recurso para quarentena. */
  download(resourceId: string, fileName: string, destination: string): Promise<PluginDownloadResult>;
}

/** Resultado de busca de pesquisa. */
export interface PluginSearchResult {
  id: string;
  title: string;
  description?: string;
  type: "dataset" | "model" | "notebook" | "paper" | "code" | "other";
  metadata: Record<string, unknown>;
  sourceUrl?: string;
}

/** Detalhes de recurso de pesquisa. */
export interface PluginResourceDetails {
  id: string;
  title: string;
  description: string;
  type: string;
  files: PluginResourceFile[];
  metadata: Record<string, unknown>;
}

/** Arquivo dentro de recurso de pesquisa. */
export interface PluginResourceFile {
  name: string;
  size: number;
  mimeType?: string;
  path: string;
}

/** Resultado de download. */
export interface PluginDownloadResult {
  localPath: string;
  sha256: string;
  size: number;
  fileName: string;
}

/** Estado do plugin no registry. */
export interface PluginState {
  manifest: PluginManifest;
  status: "unloaded" | "loading" | "loaded" | "error" | "disabled";
  error?: string;
  loadedAt?: string;
  config: Record<string, unknown>;
  instance?: PluginInstance;
}

/** Instância carregada do plugin. */
export interface PluginInstance {
  /** Função de inicialização (opcional). */
  initialize?: (context: PluginContext) => Promise<void>;
  /** Função de cleanup (opcional). */
  shutdown?: (context: PluginContext) => Promise<void>;
  /** Exportações customizadas do plugin. */
  exports?: Record<string, unknown>;
}

/** Configuração do Plugin Manager. */
export interface PluginManagerConfig {
  pluginsDir: string;
  enabledPlugins?: string[];
  disabledPlugins?: string[];
  allowHotReload?: boolean;
  maxLoadTimeMs?: number;
}

/** Resultado de carregamento de plugin. */
export interface PluginLoadResult {
  success: boolean;
  pluginId: string;
  error?: string;
  warnings?: string[];
}

/** Interface do Plugin Manager. */
export interface PluginManager {
  /** Carrega todos os plugins do diretório. */
  loadAll(): Promise<PluginLoadResult[]>;
  /** Carrega plugin específico. */
  loadPlugin(pluginId: string): Promise<PluginLoadResult>;
  /** Descarrega plugin. */
  unloadPlugin(pluginId: string): Promise<void>;
  /** Recarrega plugin (hot reload). */
  reloadPlugin(pluginId: string): Promise<PluginLoadResult>;
  /** Obtém estado de um plugin. */
  getPluginState(pluginId: string): PluginState | undefined;
  /** Lista todos os plugins. */
  listPlugins(): PluginState[];
  /** Obtém API exportada de um plugin. */
  getPluginExports<T = unknown>(pluginId: string): T | undefined;
  /** Verifica se plugin está carregado e saudável. */
  isPluginHealthy(pluginId: string): boolean;
  /** Aplica configuração a plugin. */
  configurePlugin(pluginId: string, config: Record<string, unknown>): Promise<void>;
  /** Shutdown graceful de todos os plugins. */
  shutdownAll(): Promise<void>;
  /**
   * Retorna cópia das permissões registradas por todos os plugins.
   * Usado pelo ToolExecutionService para autorização central.
   */
  getToolPermissions(): Map<string, PluginPermission>;
  /**
   * Retorna o pluginId proprietário de uma ferramenta, ou undefined se for builtin.
   */
  getToolOwner(toolName: string): string | undefined;
  /**
   * Retorna cópia de todas as ferramentas registradas.
   */
  getRegisteredTools(): Tool[];
}

/** Fábrica de contexto para plugins. */
export interface PluginContextFactory {
  createContext(pluginId: string, pluginDir: string, config: Record<string, unknown>): PluginContext;
}