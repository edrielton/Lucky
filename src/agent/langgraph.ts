/**
 * Lucky Agent — LangGraph
 *
 * Implementação nativa do padrão LangGraph em TypeScript, rodando em paralelo
 * ao State Machine nativo do Lucky (não substitui, complementa).
 *
 * Camadas:
 * 1. State — estado tipado do grafo
 * 2. Nós — planner, executor, reflector, memoria, cycle_machine
 * 3. Arestas — regras de transição condicional
 * 4. Executor — motor que executa nós em sequência
 * 5. Integração — adaptador com State Machine nativo do Lucky
 *
 * Regras de segurança do Lucky são respeitadas:
 * - decide() (policy.ts) controla toda execução de ferramenta
 * - ApprovalGate controla aprovação humana (human-in-the-loop)
 * - Store (SQLite) é o único mecanismo de persistência
 * - Publicação sempre exige autorização humana
 */

import type { Tool, ModelProvider, ChatMessage, Mode } from "../types.ts";
import { ApprovalGate } from "../kernel/approval.ts";
import { ToolExecutionService } from "../kernel/tool-execution.ts";
import { Audit } from "../kernel/audit.ts";
import type { Store } from "../store.ts";
import { buildPlan, type PlanStep } from "../intelligence/planning.ts";
import { reason, type Fact } from "../intelligence/reasoning.ts";
import type { CycleSnapshot, CycleState } from "../development/cycle-types.ts";
import { CycleManager } from "../development/state-machine.ts";

// ══════════════════════════════════════════════════════════════════════════════
// 1. STATE
// ══════════════════════════════════════════════════════════════════════════════

export type LangGraphNodeStatus = "idle" | "running" | "completed" | "failed" | "paused";

export interface LangGraphMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  toolCalls?: Array<{ id: string; name: string; args: Record<string, unknown> }>;
  toolCallId?: string;
  toolName?: string;
}

export interface LangGraphState {
  runId: string;
  goal: string;
  status: LangGraphNodeStatus;
  messages: LangGraphMessage[];
  nextNode: string | null;
  executedNodes: string[];
  nodeResults: Record<string, unknown>;
  errors: Array<{ node: string; error: string; timestamp: string }>;
  metrics: {
    steps: number;
    toolCalls: number;
    deniedCalls: number;
    startTime: string;
    endTime?: string;
  };
  cycleSnapshot?: CycleSnapshot;
  cycleState?: CycleState;
  availableTools: Tool[];
  workspace: string;
  home: string;
  mode: Mode;
  seed: number;
  reflections?: string[];
}

export function createLangGraphState(
  runId: string,
  goal: string,
  tools: Tool[],
  workspace: string,
  home: string,
  mode: Mode = "ask"
): LangGraphState {
  return {
    runId,
    goal,
    status: "idle",
    messages: [
      { role: "system", content: `Você é o Lucky, um agente autônomo. Objetivo: ${goal}` },
      { role: "user", content: goal },
    ],
    nextNode: "planner",
    executedNodes: [],
    nodeResults: {},
    errors: [],
    metrics: {
      steps: 0,
      toolCalls: 0,
      deniedCalls: 0,
      startTime: new Date().toISOString(),
    },
    availableTools: tools,
    workspace,
    home,
    mode,
    seed: Date.now(),
    reflections: [],
  };
}

// ══════════════════════════════════════════════════════════════════════════════
// 2. DEPENDÊNCIAS E TIPOS DE NÓ
// ══════════════════════════════════════════════════════════════════════════════

export interface LangGraphNodeResult {
  state: LangGraphState;
  nextNode: string | null;
}

export interface LangGraphDeps {
  provider: ModelProvider;
  tools: Tool[];
  gate: ApprovalGate;
  audit: Audit;
  store?: Store;
  workspace: string;
  home: string;
  mode: Mode;
  toolExecutionService: ToolExecutionService;
}

// ══════════════════════════════════════════════════════════════════════════════
// 3. NÓS
// ══════════════════════════════════════════════════════════════════════════════


/**
 * Executa uma ferramenta com decisão de política e gate de aprovação.
 * Toda execução passa pelo ToolExecutionService (decide + ApprovalGate + permissões de plugin).
 */
async function execTool(
  call: { id: string; name: string; args: Record<string, unknown> },
  state: LangGraphState,
  deps: LangGraphDeps,
  byName: Map<string, Tool>
): Promise<{ out: string; denied: boolean }> {
  const tool = byName.get(call.name);
  if (!tool) {
    return { out: `Ferramenta desconhecida: ${call.name}`, denied: false };
  }

  // Execução via serviço central de autorização
  const result = await deps.toolExecutionService.execute(tool, call.args, deps.mode, deps.workspace);

  if (!result.ok) {
    const denied = result.output.startsWith("NEGADO:") || result.output.startsWith("REJEITADO:") || result.output.startsWith("ERRO:");
    deps.audit.log("deny", tool.name, result.output);
    return { out: `NEGADO: ${result.output}`, denied: true };
  }

  deps.audit.log("run", tool.name, `${result.ok ? "ok" : "falha"} ${JSON.stringify(call.args)}`);
  return { out: result.output, denied: false };
}

/**
 * NÓ: Planner
 * Decompõe o objetivo em sub-tarefas hierárquicas usando buildPlan.
 */
export async function plannerNode(
  state: LangGraphState,
  deps: LangGraphDeps
): Promise<LangGraphNodeResult> {
  const goal = state.goal;

  const parts = goal.split(/(?:e depois|então|,|;|\n)/i).map((p: string) => p.trim()).filter(Boolean);
  const steps: PlanStep[] = [];
  for (let i = 0; i < parts.length; i++) {
    steps.push({
      id: `step-${i + 1}`,
      description: parts[i],
      dependsOn: i > 0 ? [`step-${i}`] : undefined,
    });
  }
  if (steps.length === 0) {
    steps.push({ id: "step-1", description: goal });
  }

  const plan = buildPlan(steps);
  const orderedSteps = plan.valid ? plan.ordered : steps;

  state.nodeResults["planner"] = {
    steps: orderedSteps.map((s: PlanStep) => ({ id: s.id, description: s.description, dependsOn: s.dependsOn })),
    valid: plan.valid,
  };
  state.executedNodes.push("planner");
  state.nextNode = "executor";
  state.metrics.steps++;

  return { state, nextNode: "executor" };
}

/**
 * NÓ: Executor
 * Chama o modelo para decidir a próxima ação e executa ferramentas via decide() + gate.
 */
export async function executorNode(
  state: LangGraphState,
  deps: LangGraphDeps
): Promise<LangGraphNodeResult> {
  const byName = new Map(deps.tools.map((t) => [t.name, t]));

  const messages: Array<{ role: ChatMessage["role"]; content: string; toolCalls?: any[] }> = [
    ...state.messages.map((m) => ({ role: m.role, content: m.content, toolCalls: m.toolCalls })),
    { role: "user", content: `Objetivo: ${state.goal}\nDecida qual ferramenta usar ou responda com o resultado final.` },
  ];

  const reply = await deps.provider.chat(messages, deps.tools);
  const calls = reply.toolCalls.map((c: any, i: number) => ({
    ...c,
    id: c.id || `call-${Date.now()}-${i}`,
  }));

  state.messages.push({
    role: "assistant",
    content: reply.content,
    toolCalls: calls,
  });

  if (!calls.length) {
    state.messages.push({ role: "user", content: "Tarefa concluída. Resuma o resultado." });
    state.nextNode = "reflector";
    state.metrics.steps++;
    return { state, nextNode: "reflector" };
  }

  const toolResults: string[] = [];
  for (const call of calls) {
    const result = await execTool(call, state, deps, byName);
    if (result.denied) state.metrics.deniedCalls++;
    else state.metrics.toolCalls++;
    toolResults.push(`[${call.name}]: ${result.out}`);

    state.messages.push({
      role: "tool",
      content: result.out,
      toolName: call.name,
      toolCallId: call.id,
    });
  }

  state.nodeResults["executor"] = {
    toolCalls: calls.length,
    results: toolResults,
  };
  state.executedNodes.push("executor");
  state.metrics.steps++;

  state.nextNode = "reflector";
  return { state, nextNode: "reflector" };
}

/**
 * NÓ: Reflector
 * Auto-avalia o desempenho usando raciocínio simbólico (reason).
 */
export async function reflectorNode(
  state: LangGraphState,
  deps: LangGraphDeps
): Promise<LangGraphNodeResult> {
  const facts: Fact[] = [
    { subject: "agente", predicate: "objetivo", object: state.goal, source: "usuario", confidence: 1 },
    { subject: "agente", predicate: "passos", object: String(state.metrics.steps), source: "interno", confidence: 1 },
    { subject: "agente", predicate: "ferramentas_chamadas", object: String(state.metrics.toolCalls), source: "interno", confidence: 1 },
    { subject: "agente", predicate: "chamadas_negadas", object: String(state.metrics.deniedCalls), source: "interno", confidence: 1 },
  ];

  const rules = [
    {
      id: "se_muitas_negacoes_revisar",
      when: [{ subject: "agente", predicate: "chamadas_negadas", object: "?n" }],
      then: { subject: "agente", predicate: "recomendacao", object: "revisar_abordagem" },
    },
  ];

  const reasoning = reason(facts, rules, { maxRounds: 3, maxFacts: 50 });
  const recomendacoes = reasoning.derived
    .filter((d: { predicate: string; object: string }) => d.predicate === "recomendacao")
    .map((d: { object: string }) => d.object);

  if (!state.reflections) state.reflections = [];
  if (recomendacoes.length > 0) {
    state.reflections.push(`Passo ${state.metrics.steps}: ${recomendacoes.join("; ")}`);
  }

  state.nodeResults["reflector"] = {
    recommendations: recomendacoes,
    reflections: state.reflections,
  };
  state.executedNodes.push("reflector");

  const resultado = state.nodeResults["executor"] as any;
  const temErro = (resultado?.results ?? []).some((r: string) =>
    r.startsWith("ERRO:") || r.startsWith("NEGADO:") || r.startsWith("REJEITADO:")
  );

  if (temErro && state.metrics.steps < 20) {
    state.nextNode = "executor";
  } else {
    state.nextNode = "memoria";
  }

  return { state, nextNode: state.nextNode };
}

/**
 * NÓ: Memória
 * Salva experiências no Store (único mecanismo de persistência).
 */
export async function memoriaNode(
  state: LangGraphState,
  deps: LangGraphDeps
): Promise<LangGraphNodeResult> {
  if (deps.store) {
    const resultado = state.nodeResults["executor"] as any;
    const resultados = (resultado?.results ?? []).join("; ");

    deps.store.recordExperience({
      kind: state.metrics.deniedCalls > 0 ? "error" : "outcome",
      context: "langgraph_agent",
      action: state.goal.slice(0, 200),
      result: `${state.status} em ${state.metrics.steps} passo(s), ${state.metrics.toolCalls} chamada(s), ${state.metrics.deniedCalls} negada(s)`,
    });

    deps.store.addMemory({
      kind: "semantic",
      content: `Objetivo: ${state.goal}. Resultado: ${resultados.slice(0, 1000)}`,
      confidence: "observed",
      source: "langgraph_agent",
      tags: ["langgraph", "agente", "objetivo"],
    });
  }

  state.status = "completed";
  state.metrics.endTime = new Date().toISOString();
  state.executedNodes.push("memoria");
  state.nextNode = null;

  return { state, nextNode: null };
}

// ══════════════════════════════════════════════════════════════════════════════
// 4. ARESTAS
// ══════════════════════════════════════════════════════════════════════════════

export type LangGraphEdge = (state: LangGraphState) => string | null;

export function plannerToExecutor(state: LangGraphState): string | null {
  return state.nextNode ?? "executor";
}

export function executorToReflector(state: LangGraphState): string | null {
  return state.nextNode ?? "reflector";
}

export function reflectorToNext(state: LangGraphState): string | null {
  return state.nextNode ?? "memoria";
}

export function memoriaToEnd(state: LangGraphState): string | null {
  return null;
}

export const EDGES: Record<string, LangGraphEdge> = {
  planner: plannerToExecutor,
  executor: executorToReflector,
  reflector: reflectorToNext,
  memoria: memoriaToEnd,
};

export function resolveNextNode(currentNode: string, state: LangGraphState): string | null {
  const edge = EDGES[currentNode];
  if (!edge) return null;
  return edge(state);
}

// ══════════════════════════════════════════════════════════════════════════════
// 5. EXECUTOR
// ══════════════════════════════════════════════════════════════════════════════

export interface LangGraphExecutorOptions {
  maxSteps?: number;
  onEvent?: (event: { node: string; state: LangGraphState }) => void;
}

export async function runLangGraph(
  state: LangGraphState,
  nodes: Record<string, (state: LangGraphState, deps: LangGraphDeps) => Promise<LangGraphNodeResult>>,
  deps: LangGraphDeps,
  options: LangGraphExecutorOptions = {}
): Promise<{ finalState: LangGraphState; history: Array<{ node: string; timestamp: string }> }> {
  const maxSteps = options.maxSteps ?? 50;
  const history: Array<{ node: string; timestamp: string }> = [];
  let currentNode: string | null = state.nextNode ?? "planner";
  let steps = 0;

  state.status = "running";

  while (currentNode && steps < maxSteps) {
    const nodeFn = nodes[currentNode];
    if (!nodeFn) {
      state.errors.push({
        node: currentNode,
        error: `Nó não encontrado: ${currentNode}`,
        timestamp: new Date().toISOString(),
      });
      break;
    }

    let result: LangGraphNodeResult;
    try {
      result = await nodeFn(state, deps);
      state = result.state;
    } catch (e) {
      state.errors.push({
        node: currentNode,
        error: String(e),
        timestamp: new Date().toISOString(),
      });
      state.status = "failed";
      break;
    }

    history.push({ node: currentNode, timestamp: new Date().toISOString() });
    options.onEvent?.({ node: currentNode, state });

    const next: string | null = result.nextNode ?? resolveNextNode(currentNode!, state);
    currentNode = next;
    steps++;
  }

  if (!currentNode) {
    state.status = "completed";
  } else if (steps >= maxSteps) {
    state.status = "failed";
    state.errors.push({
      node: currentNode!,
      error: "Limite máximo de steps atingido",
      timestamp: new Date().toISOString(),
    });
  }

  state.metrics.endTime = new Date().toISOString();

  return { finalState: state, history };
}

// ══════════════════════════════════════════════════════════════════════════════
// 6. INTEGRAÇÃO COM STATE MACHINE NATIVA
// ══════════════════════════════════════════════════════════════════════════════

/**
 * Cria um nó LangGraph que encapsula o State Machine nativo do Lucky.
 * Permite usar ciclos de evolução supervisionada dentro de fluxos LangGraph.
 * A publicação SEMPRE exige autorização humana (regra 5).
 */
export function createCycleMachineNode(
  cycleManager: CycleManager,
  lockOwner: string = "langgraph-agent"
) {
  return async function cycleMachineNode(
    state: LangGraphState,
    deps: LangGraphDeps
  ): Promise<LangGraphNodeResult> {
    const cycleId = state.nodeResults["cycleId"] as string | undefined;

    let snapshot: CycleSnapshot;

    if (cycleId) {
      const resumed = cycleManager.resumeCycle(cycleId, lockOwner);
      if (!resumed) {
        state.errors.push({
          node: "cycle_machine",
          error: `Não foi possível retomar ciclo ${cycleId}`,
          timestamp: new Date().toISOString(),
        });
        state.nextNode = "memoria";
        return { state, nextNode: "memoria" };
      }
      snapshot = resumed;
    } else {
      const config = {
        type: "evolution" as const,
        projectRoot: deps.workspace,
        objective: state.goal,
        maxAttempts: 3,
        timeoutMs: 300_000,
        autoApproveExecutionAndReview: false,
        id: `langgraph-${Date.now().toString(36)}`,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      snapshot = cycleManager.createCycle(config);
      state.nodeResults["cycleId"] = snapshot.id;
    }

    state.cycleSnapshot = snapshot;
    state.cycleState = snapshot.state;
    state.executedNodes.push("cycle_machine");
    state.nodeResults["cycle_machine"] = {
      cycleId: snapshot.id,
      state: snapshot.state,
      objective: snapshot.objective,
    };

    if (snapshot.state === "COMPLETED" || snapshot.state === "FAILED" || snapshot.state === "CANCELLED") {
      state.nextNode = "memoria";
    } else if (snapshot.state.includes("APPROVAL") || snapshot.state.includes("AWAITING")) {
      state.nextNode = "reflector";
    } else {
      state.nextNode = "executor";
    }

    state.metrics.steps++;
    return { state, nextNode: state.nextNode };
  };
}

/**
 * Constrói dependências do LangGraph a partir dos recursos do Lucky.
 */
export function buildLangGraphDeps(
  provider: ModelProvider,
  store: Store,
  audit: Audit,
  gate: ApprovalGate,
  workspace: string,
  home: string,
  mode: Mode,
  toolExecutionService: ToolExecutionService
): LangGraphDeps {
  return {
    provider,
    tools: [], // Preenchido pelo caller
    gate,
    audit,
    store,
    workspace,
    home,
    mode,
    toolExecutionService,
  };
}
