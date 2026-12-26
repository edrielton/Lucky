/**
 * Lucky — Serviço Central de Execução e Autorização de Ferramentas.
 *
 * Camada única e obrigatória para todas as execuções de ferramentas no Lucky.
 * Integra:
 *   - Permissões declaradas pelos plugins (manifesto + requiresApproval)
 *   - Política de risco do Lucky (decide em policy.ts)
 *   - ApprovalGate (aprovação humana human-in-the-loop)
 *
 * Nenhum executor de agente deve implementar lógica própria de autorização.
 * Todas as chamadas a tool.run() devem passar por este serviço.
 */

import { ApprovalGate } from "./approval.ts";
import { Audit } from "./audit.ts";
import { decide } from "./policy.ts";
import type { Tool, ToolContext, ToolResult, Risk, Mode, Decision } from "../types.ts";
import type { PluginPermission } from "../plugins/types.ts";
import type { Store } from "../store.ts";

/**
 * Nível de risco efetivo após considerar tanto a declaração da ferramenta
 * quanto a permissão do manifesto do plugin.
 *
 * A política efetiva prevalece sobre classificações menos restritivas:
 * um plugin não pode reduzir seu risco declarando risk: "read" quando
 * sua permissão no manifesto exige aprovação ou tem riskLevel maior.
 */
export type EffectiveRisk = "read" | "write_reversible" | "irreversible";

const RISK_ORDER: Record<Risk, number> = {
  read: 0,
  write_reversible: 1,
  irreversible: 2,
};

function maxRisk(a: Risk, b: Risk): Risk {
  return RISK_ORDER[a] >= RISK_ORDER[b] ? a : b;
}

/**
 * Mapeia riskLevel do PluginPermission para Risk da ferramenta.
 */
export function riskLevelToRisk(riskLevel: PluginPermission["riskLevel"]): Risk {
  switch (riskLevel) {
    case "low": return "read";
    case "medium": return "write_reversible";
    case "high": return "irreversible";
    case "critical": return "irreversible";
  }
}

/**
 * Resultado da autorização antes da execução da ferramenta.
 */
export interface AuthorizationResult {
  /** Se a execução foi autorizada. */
  authorized: boolean;
  /** Se a execução foi negada por política (não depende do usuário). */
  denied: boolean;
  /** Se aguarda/requer aprovação humana. */
  requiresApproval: boolean;
  /** Motivo da decisão (para auditoria e exibição ao usuário). */
  reason: string;
  /** Risco efetivo calculado. */
  effectiveRisk: EffectiveRisk;
  /** Se a aprovação foi concedida (apenas quando requiresApproval é true). */
  approved: boolean;
  /** Contexto de execução aprovado (inclui approved=true quando aplicável). */
  toolContext: ToolContext;
}

/**
 * Erro de autorização lançado quando a execução não pode prosseguir.
 */
export class AuthorizationError extends Error {
  public reason: string;
  public code: string;
  constructor(reason: string, code: string) {
    super(reason);
    this.name = "AuthorizationError";
    this.reason = reason;
    this.code = code;
  }
}

/**
 * Informações do plugin proprietário de uma ferramenta.
 * Mantido pelo serviço central para associar ferramentas a permissões.
 */
interface PluginToolInfo {
  pluginId: string;
}

/**
 * Serviço central de execução de ferramentas.
 *
 * Implementa o ponto único de autorização para todas as ferramentas do Lucky,
 * incluindo builtins e plugins.
 */
export class ToolExecutionService {
  private gate: ApprovalGate;
  private audit: Audit;
  private store?: Store;
  private defaultWorkspace: string;
  private defaultHome: string;
  /** Map: nome da ferramenta -> informações do plugin proprietário */
  private toolPlugins: Map<string, PluginToolInfo> = new Map();
  /** Map: permissão ID -> PluginPermission (registradas pelos plugins) */
  private permissions: Map<string, PluginPermission> = new Map();

  constructor(opts: {
    gate: ApprovalGate;
    audit: Audit;
    store?: Store;
    workspace: string;
    home: string;
  }) {
    this.gate = opts.gate;
    this.audit = opts.audit;
    this.store = opts.store;
    this.defaultWorkspace = opts.workspace;
    this.defaultHome = opts.home;
  }

  // ══════════════════════════════════════════════════════════════════════════════
  // Registro de ferramentas e permissões (chamado pelo Plugin Manager / núcleo)
  // ══════════════════════════════════════════════════════════════════════════════

  /**
   * Registra uma ferramenta associada a um plugin proprietário.
   * pluginId pode ser undefined para builtins (núcleo do Lucky).
   */
  registerTool(tool: Tool, pluginId?: string): void {
    this.toolPlugins.set(tool.name, { pluginId: pluginId ?? "lucky-core" });
  }

  /**
   * Registra uma permissão declarada por um plugin.
   */
  registerPermission(permission: PluginPermission): void {
    this.permissions.set(permission.id, permission);
  }

  /**
   * Limpa todos os registros (útil para testes e hot-reload).
   */
  clear(): void {
    this.toolPlugins.clear();
    this.permissions.clear();
  }

  // ══════════════════════════════════════════════════════════════════════════════
  // Autorização central
  // ══════════════════════════════════════════════════════════════════════════════

  /**
   * Autoriza a execução de uma ferramenta com os argumentos fornecidos.
   *
   * Fluxo:
   * 1. Verifica se a ferramenta é conhecida (registrada).
   * 2. Recupera permissão declarada pelo plugin proprietário.
   * 3. Calcula risco efetivo (máximo entre tool.risk e permission.riskLevel).
   * 4. Aplica decide() da política do Lucky.
   * 5. Se requer aprovação, chama ApprovalGate.request().
   * 6. Retorna contexto de execução aprovado (approved=true se aplicável).
   *
   * NUNCA executa a ferramenta diretamente — apenas autoriza.
   */
  async authorize(
    tool: Tool,
    args: Record<string, unknown>,
    mode: Mode,
    workspace: string,
  ): Promise<AuthorizationResult> {
    // 1. Ferramenta deve ser conhecida (registrada no serviço)
    const pluginInfo = this.toolPlugins.get(tool.name);
    if (!pluginInfo) {
      return {
        authorized: false,
        denied: true,
        requiresApproval: false,
        reason: `Ferramenta não registrada no serviço de execução: ${tool.name}`,
        effectiveRisk: tool.risk,
        approved: false,
        toolContext: { workspace, home: this.defaultHome, approved: undefined },
      };
    }

    // 2. Recuperar permissões declaradas pelo plugin (via tool.permissions)
    const toolPerms = tool.permissions ?? [];
    let requiresApprovalByPermission = false;
    let maxPermRisk: Risk = "read";

    for (const permId of toolPerms) {
      const perm = this.permissions.get(permId);
      if (perm) {
        if (perm.requiresApproval === true) {
          requiresApprovalByPermission = true;
        }
        const permRisk = riskLevelToRisk(perm.riskLevel);
        if (RISK_ORDER[permRisk] > RISK_ORDER[maxPermRisk]) {
          maxPermRisk = permRisk;
        }
      }
    }

    // 3. Calcular risco efetivo: máximo entre tool.risk e todas as permissões da ferramenta
    let effectiveRisk: EffectiveRisk = maxRisk(tool.risk, maxPermRisk);

    // Se alguma permissão declara requiresApproval, forçar risco efetivo não-read
    if (requiresApprovalByPermission && effectiveRisk === "read") {
      effectiveRisk = "write_reversible";
    }

    // 4. Aplicar política do Lucky (decide)
    // Criamos uma cópia do tool com o risco efetivo para a decisão política
    const effectiveTool: Tool = { ...tool, risk: effectiveRisk };
    const decision = decide(effectiveTool, args, mode, workspace);

    if (decision.action === "deny") {
      this.audit.log("deny", tool.name, decision.reason);
      return {
        authorized: false,
        denied: true,
        requiresApproval: false,
        reason: decision.reason,
        effectiveRisk,
        approved: false,
        toolContext: { workspace, home: this.defaultHome, approved: undefined },
      };
    }

    // 5. Se política diz "allow" e não requer aprovação por permissão, executar diretamente
    if (decision.action === "allow" && !requiresApprovalByPermission) {
      this.audit.log("allow", tool.name, `risco=${effectiveRisk}`);
      return {
        authorized: true,
        denied: false,
        requiresApproval: false,
        reason: (decision as { reason?: string }).reason ?? "permitido",
        effectiveRisk,
        approved: false,
        toolContext: { workspace, home: this.defaultHome, approved: false },
      };
    }

    // 6. Requer aprovação humana (decision.action === "ask" OU requiresApprovalByPermission)
    const summary = this.summarize(tool, args);
    let gateOk = false;
    try {
      gateOk = await this.gate.request(tool.name, args, summary);
    } catch {
      // Falha no ApprovalGate NUNCA libera a execução
      this.audit.log("gate_error", tool.name, "Falha no ApprovalGate durante solicitação de aprovação");
      return {
        authorized: false,
        denied: true,
        requiresApproval: true,
        reason: "Falha no sistema de aprovação. Execução bloqueada.",
        effectiveRisk,
        approved: false,
        toolContext: { workspace, home: this.defaultHome, approved: false },
      };
    }

    this.audit.log(gateOk ? "approve" : "reject", tool.name, JSON.stringify(args));

    if (!gateOk) {
      return {
        authorized: false,
        denied: true,
        requiresApproval: true,
        reason: "Rejeitado pelo usuário",
        effectiveRisk,
        approved: false,
        toolContext: { workspace, home: this.defaultHome, approved: false },
      };
    }

    // Consumir a aprovação (vinculada à ferramenta + argumentos exatos)
    if (!this.gate.consume(tool.name, args)) {
      return {
        authorized: false,
        denied: true,
        requiresApproval: true,
        reason: "Aprovação não corresponde à ação exata (hash inválido ou expirado)",
        effectiveRisk,
        approved: false,
        toolContext: { workspace, home: this.defaultHome, approved: false },
      };
    }

    this.audit.log("authorized", tool.name, `aprovado para execução (risco=${effectiveRisk})`);
    return {
      authorized: true,
      denied: false,
      requiresApproval: true,
      reason: "Aprovado",
      effectiveRisk,
      approved: true,
      toolContext: { workspace, home: this.defaultHome, approved: true },
    };
  }

  /**
   * Executa uma ferramenta apenas após autorização bem-sucedida.
   *
   * Este é o ponto único de entrada para todas as execuções de ferramenta.
   * Nenhum executor deve chamar tool.run() diretamente.
   */
  async execute(
    tool: Tool,
    args: Record<string, unknown>,
    mode: Mode,
    workspace: string,
  ): Promise<ToolResult> {
    const auth = await this.authorize(tool, args, mode, workspace);

    if (!auth.authorized || auth.denied) {
      return { ok: false, output: `NEGADO: ${auth.reason}` };
    }

    // Executar com contexto aprovado
    try {
      const result = await tool.run(args, auth.toolContext);
      this.audit.log("run", tool.name, `${result.ok ? "ok" : "falha"} ${JSON.stringify(args)}`);
      return result;
    } catch (e) {
      this.audit.log("error", tool.name, String(e));
      return { ok: false, output: `ERRO: ${String(e)}` };
    }
  }

  // ══════════════════════════════════════════════════════════════════════════════
  // Helpers
  // ══════════════════════════════════════════════════════════════════════════════

  private summarize(tool: Tool, args: Record<string, unknown>): string {
    if (tool.name === "write_file") {
      const c = String(args.content ?? "");
      return `ESCREVER ${args.path} (${c.length} caracteres)\n--- início do conteúdo ---\n${c.slice(0, 600)}${c.length > 600 ? "\n[...]" : ""}`;
    }
    return `${tool.name.toUpperCase()} ${JSON.stringify(args)}`;
  }

  /**
   * Verifica se uma ferramenta está registrada e pode ser executada.
   * Útil para endpoints de listagem e validação prévia.
   */
  isRegistered(toolName: string): boolean {
    return this.toolPlugins.has(toolName);
  }

  /**
   * Obtém o plugin proprietário de uma ferramenta (undefined se builtin).
   */
  getPluginOwner(toolName: string): string | undefined {
    return this.toolPlugins.get(toolName)?.pluginId ?? undefined;
  }
}

/**
 * Instância singleton do serviço. Inicializada pelo núcleo do Lucky.
 * Todos os executores devem usar esta instância.
 */
let globalService: ToolExecutionService | null = null;

export function getToolExecutionService(): ToolExecutionService {
  if (!globalService) {
    throw new Error("ToolExecutionService não inicializado. Chame initToolExecutionService primeiro.");
  }
  return globalService;
}

export function initToolExecutionService(opts: {
  gate: ApprovalGate;
  audit: Audit;
  store?: Store;
  workspace: string;
  home: string;
}): ToolExecutionService {
  globalService = new ToolExecutionService(opts);
  return globalService;
}

export function resetToolExecutionService(): void {
  globalService = null;
}
