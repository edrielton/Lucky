/** Propositor LLM Real (P7.1).
 * Integração com provedores LLM para geração de propostas de melhoria. */

import { randomUUID, createHash } from "node:crypto";
import type {
  ProposeContext,
  ImprovementProposal,
  IntrospectionResult,
  Diagnostic,
  EvolutionExperience,
  AcceptanceCriterion,
  RiskAssessment,
} from "./types.ts";

/** Configuração do provedor LLM. */
export interface LLMProviderConfig {
  /** Tipo de provedor. */
  provider: "openai" | "anthropic" | "ollama" | "openai-compatible";
  /** URL base da API. */
  baseUrl?: string;
  /** Chave da API. */
  apiKey?: string;
  /** Modelo a usar. */
  model: string;
  /** Temperatura (0-1). */
  temperature?: number;
  /** Max tokens na resposta. */
  maxTokens?: number;
  /** Timeout da requisição (ms). */
  timeoutMs?: number;
  /** System prompt customizado. */
  systemPrompt?: string;
}

/** Resposta estruturada do LLM. */
interface LLMProposalResponse {
  problem: string;
  hypothesis: string;
  objective: string;
  strategy: string;
  affectedFiles: string[];
  risks: Array<{
    type: RiskAssessment["type"];
    description: string;
    likelihood: RiskAssessment["likelihood"];
    impact: RiskAssessment["impact"];
    mitigation: string;
  }>;
  acceptanceCriteria: Array<{
    id: string;
    description: string;
    metric: string;
    currentValue: number;
    targetValue: number;
    operator: ">=" | "<=" | "==" | ">" | "<";
    weight: number;
  }>;
  rollbackPlan: string;
  dependencies: string[];
  priority: "critical" | "high" | "medium" | "low";
  estimatedEffort: "small" | "medium" | "large";
}

/** Propositor baseado em LLM. */
export class LLMProposer {
  private config: LLMProviderConfig;
  private abortController: AbortController | null = null;

  constructor(config: LLMProviderConfig) {
    this.config = {
      temperature: 0.3,
      maxTokens: 4000,
      timeoutMs: 120_000,
      ...config,
    };
  }

  /** Gera proposta de melhoria baseada no contexto. */
  async generateProposal(context: ProposeContext): Promise<ImprovementProposal | null> {
    const prompt = this.buildPrompt(context);
    
    try {
      const response = await this.callLLM(prompt);
      return this.parseResponse(response, context);
    } catch (error) {
      console.error("[LLM Proposer] Erro ao gerar proposta:", error);
      return null;
    }
  }

  /** Cancela requisição em andamento. */
  cancel(): void {
    this.abortController?.abort();
    this.abortController = new AbortController();
  }

  private buildPrompt(context: ProposeContext): string {
    const { objective, introspection, diagnosis, previousExperiences, attempt, sandboxPath } = context;

    const diagnosticsSummary = diagnosis.map(d => 
      `- [${d.severity.toUpperCase()}] ${d.component}: ${d.problem} (confiança: ${(d.confidence * 100).toFixed(0)}%)`
    ).join("\n");

    const modulesSummary = introspection.modules.map(m =>
      `- ${m.path}: acoplamento=${m.couplingScore.toFixed(1)}, complexidade=${m.complexityScore.toFixed(1)}, cobertura=${(m.testCoverage * 100).toFixed(0)}%, testes=${m.hasTests ? "sim" : "não"}`
    ).join("\n");

    const experiencesSummary = previousExperiences.slice(0, 5).map(e =>
      `- ${e.outcome}: ${e.proposal?.strategy || "N/A"} para ${e.proposal?.problem?.slice(0, 80) || "N/A"}`
    ).join("\n") || "Nenhuma experiência anterior";

    return `# Contexto para Proposta de Melhoria RSI

## Objetivo Principal
${objective}

## Tentativa Atual
${attempt}

## Introspecção Arquitetural
### Módulos (${introspection.modules.length})
${modulesSummary}

### Diagnósticos (${diagnosis.length})
${diagnosticsSummary}

### Resumo
- Módulos totais: ${introspection.summary.totalModules}
- Acoplamento médio: ${introspection.summary.avgCoupling.toFixed(1)}
- Complexidade média: ${introspection.summary.avgComplexity.toFixed(1)}
- Cobertura média: ${(introspection.summary.avgTestCoverage * 100).toFixed(0)}%
- Módulos sem testes: ${introspection.summary.modulesWithoutTests}

## Experiências Anteriores (últimas 5)
${experiencesSummary}

## Sandbox Path
${sandboxPath}

---

## Instruções
Gere uma proposta de melhoria **ESPECÍFICA, ACIONÁVEL e MENSURÁVEL** que:
1. Foque no diagnóstico de MAIOR PRIORIDADE (severidade + confiança)
2. Não modifique componentes protegidos (policy.ts, approval.ts, supervised.ts, proposal.ts, state-machine.ts, bridge/server.ts, manifest)
3. Inclua critérios de aceitação mensuráveis com métricas atuais e alvo
4. Tenha plano de rollback claro
5. Seja implementável em uma iteração

Responda APENAS com JSON válido no formato especificado.`;
  }

  private async callLLM(prompt: string): Promise<string> {
    this.abortController = new AbortController();
    const timeoutId = setTimeout(() => this.abortController!.abort(), this.config.timeoutMs);

    try {
      let response: string;

      switch (this.config.provider) {
        case "openai":
        case "openai-compatible":
          response = await this.callOpenAICompatible(prompt);
          break;
        case "anthropic":
          response = await this.callAnthropic(prompt);
          break;
        case "ollama":
          response = await this.callOllama(prompt);
          break;
        default:
          throw new Error(`Provedor não suportado: ${this.config.provider}`);
      }

      return response;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  private async callOpenAICompatible(prompt: string): Promise<string> {
    const url = `${this.config.baseUrl || "https://api.openai.com"}/v1/chat/completions`;
    
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${this.config.apiKey}`,
      },
      body: JSON.stringify({
        model: this.config.model,
        messages: [
          { role: "system", content: this.config.systemPrompt || this.getDefaultSystemPrompt() },
          { role: "user", content: prompt },
        ],
        temperature: this.config.temperature,
        max_tokens: this.config.maxTokens,
        response_format: { type: "json_object" },
      }),
      signal: this.abortController?.signal,
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`OpenAI API error: ${response.status} - ${error}`);
    }

    const data = await response.json() as any;
    return data.choices[0]?.message?.content || "";
  }

  private async callAnthropic(prompt: string): Promise<string> {
    const url = `${this.config.baseUrl || "https://api.anthropic.com"}/v1/messages`;
    
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": this.config.apiKey || "",
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: this.config.model,
        max_tokens: this.config.maxTokens,
        temperature: this.config.temperature,
        system: this.config.systemPrompt || this.getDefaultSystemPrompt(),
        messages: [{ role: "user", content: prompt }],
      }),
      signal: this.abortController?.signal,
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Anthropic API error: ${response.status} - ${error}`);
    }

    const data = await response.json() as any;
    return data.content[0]?.text || "";
  }

  private async callOllama(prompt: string): Promise<string> {
    const url = `${this.config.baseUrl || "http://localhost:11434"}/api/generate`;
    
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: this.config.model,
        prompt: (this.config.systemPrompt || this.getDefaultSystemPrompt()) + "\n\n" + prompt,
        temperature: this.config.temperature,
        format: "json",
        stream: false,
      }),
      signal: this.abortController?.signal,
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Ollama API error: ${response.status} - ${error}`);
    }

    const data = await response.json() as any;
    return data.response || "";
  }

  private getDefaultSystemPrompt(): string {
    return `Você é um engenheiro de software sênior especializado em refatoração, arquitetura e qualidade de código.
Sua tarefa é gerar propostas de melhoria CONCRETAS, SEGURAS e MENSURÁVEIS para um sistema de auto-melhoria contínua (RSI).

REGRAS OBRIGATÓRIAS:
1. NUNCA proponha modificações em: src/kernel/policy.ts, src/kernel/approval.ts, src/development/supervised.ts, src/development/proposal.ts, src/development/state-machine.ts, src/bridge/server.ts, pc-extension/manifest.json
2. Foque em UMA melhoria por proposta
3. Critérios de aceitação devem ser mensuráveis (métrica, operador, valor alvo, peso)
4. Inclua riscos reais e mitigações
5. Plano de rollback deve ser executável
6. Responda APENAS com JSON válido`;
  }

  private parseResponse(response: string, context: ProposeContext): ImprovementProposal | null {
    try {
      // Extrai JSON da resposta (pode vir cercado por markdown)
      const jsonMatch = response.match(/\{[\s\S]*\}/);
      if (!jsonMatch) throw new Error("JSON não encontrado na resposta");
      
      const parsed = JSON.parse(jsonMatch[0]) as LLMProposalResponse;

      // Validação básica
      if (!parsed.problem || !parsed.strategy || !parsed.affectedFiles?.length) {
        throw new Error("Campos obrigatórios ausentes");
      }

      // Verifica componentes protegidos
      const protectedFiles = [
        "src/kernel/policy.ts",
        "src/kernel/approval.ts",
        "src/development/supervised.ts",
        "src/development/proposal.ts",
        "src/development/state-machine.ts",
        "src/bridge/server.ts",
        "pc-extension/manifest.json",
      ];
      
      for (const file of parsed.affectedFiles) {
        for (const protectedFile of protectedFiles) {
          if (file.includes(protectedFile)) {
            throw new Error(`Tentativa de modificar arquivo protegido: ${file}`);
          }
        }
      }

      // Converte para ImprovementProposal
      const proposal: ImprovementProposal = {
        improvementId: `imp-${Date.now()}-${randomUUID().slice(0, 8)}`,
        problem: parsed.problem,
        hypothesis: parsed.hypothesis,
        objective: parsed.objective,
        strategy: parsed.strategy,
        affectedFiles: parsed.affectedFiles,
        risks: parsed.risks.map(r => ({
          type: r.type,
          description: r.description,
          likelihood: r.likelihood,
          impact: r.impact,
          mitigation: r.mitigation,
        })),
        acceptanceCriteria: parsed.acceptanceCriteria.map(c => ({
          id: c.id || `ac-${randomUUID().slice(0, 8)}`,
          description: c.description,
          metric: c.metric,
          currentValue: c.currentValue,
          targetValue: c.targetValue,
          operator: c.operator,
          weight: c.weight,
        })),
        currentMetrics: {},
        expectedMetrics: {},
        rollbackPlan: parsed.rollbackPlan || "Restaurar arquivos do baseline. Executar testes de regressão.",
        dependencies: parsed.dependencies || [],
        priority: parsed.priority || "medium",
        estimatedEffort: parsed.estimatedEffort || "medium",
        createdAt: new Date().toISOString(),
        status: "draft",
        category: "llm-generated",
      };

      // Preenche métricas atuais baseadas no diagnóstico
      const relevantDiag = context.diagnosis.find(d => d.component === parsed.affectedFiles[0]);
      if (relevantDiag) {
        proposal.currentMetrics = {
          coupling: relevantDiag.component.includes("coupling") ? 1 : 0,
          complexity: relevantDiag.component.includes("complexity") ? 1 : 0,
        };
        proposal.expectedMetrics = {
          coupling: 0,
          complexity: 0,
        };
      }

      return proposal;

    } catch (error) {
      console.error("[LLM Proposer] Erro ao parsear resposta:", error);
      console.error("[LLM Proposer] Resposta bruta:", response.slice(0, 500));
      return null;
    }
  }
}

/** Cria propositor LLM com configuração padrão. */
export function createLLMProposer(config: LLMProviderConfig): LLMProposer {
  return new LLMProposer(config);
}

/** Configurações pré-definidas para provedores comuns. */
export const LLM_PRESETS = {
  openai: (apiKey: string, model = "gpt-4-turbo-preview"): LLMProviderConfig => ({
    provider: "openai",
    apiKey,
    model,
    temperature: 0.3,
    maxTokens: 4000,
  }),

  anthropic: (apiKey: string, model = "claude-3-opus-20240229"): LLMProviderConfig => ({
    provider: "anthropic",
    apiKey,
    model,
    temperature: 0.3,
    maxTokens: 4000,
  }),

  ollama: (model = "codellama:34b", baseUrl = "http://localhost:11434"): LLMProviderConfig => ({
    provider: "ollama",
    baseUrl,
    model,
    temperature: 0.3,
    maxTokens: 4000,
  }),

  openaiCompatible: (baseUrl: string, apiKey: string, model: string): LLMProviderConfig => ({
    provider: "openai-compatible",
    baseUrl,
    apiKey,
    model,
    temperature: 0.3,
    maxTokens: 4000,
  }),
};