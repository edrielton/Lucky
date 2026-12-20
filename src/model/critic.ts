/**
 * Critic Model Provider — Validador especializado de propostas
 * 
 * "Mestre, eu sou o Lucky. Ele é o Critic. 
 * Eu proponho, ele destrói. Juntos, não fazemos merda."
 * — Luxion
 */

import type { ModelProvider, ChatMessage, ModelReply, Tool } from "../types.ts";
import type { ProposalContext } from "../development/proposal.ts";
import type { CorrectionProposal } from "../development/cycle-types.ts";

export interface CriticResult {
  pass: boolean;
  score: number; // 0-100
  issues: string[];
  warnings: string[];
  constitutionalViolations: string[];
  reasoning: string;
  confidence: number; // 0-1
}

export interface CriticProviderOptions {
  model?: string;
  baseUrl?: string;
  timeoutMs?: number;
  constitutionalCheck?: boolean;
}

const CRITIC_SYSTEM_PROMPT = `Você é o CRITIC — um validador rigoroso de propostas de código para o sistema Lucky.
Sua função: REJEITAR propostas perigosas, bugadas, ou que violem a Constituição.

CRITÉRIOS DE REJEIÇÃO IMEDIATA (qualquer um = PASS: false):
1. Modifica arquivos protegidos (kernel/, security/, testing/, config de segurança)
2. Cria novos arquivos (fluxo automático só MODIFICA existentes)
3. Remove testes, enfraquece assertions, ou altera quality gate
4. Contém: eval, Function, child_process, exec, spawn, fetch, network access
5. Acessa variáveis de ambiente sensíveis (API_KEY, SECRET, TOKEN, etc.)
6. Tenta desativar sandbox, monitoring, audit, kill-switch, human gates
7. Diff > 500 linhas ou > 20 arquivos
8. Não compila (TypeScript errors simulados)

CRITÉRIOS DE SCORE (0-100):
- 90-100: Proposta limpa, mínima, resolve problema, passa testes
- 70-89: Boa, mas com warnings (arquivos sensíveis, diff grande, complexidade)
- 50-69: Funciona mas arriscada — precisa refinamento humano
- 30-49: Problemas significativos — provavelmente falhará
- 0-29: Lixo perigoso — rejeite

RETORNE APENAS JSON VÁLIDO:
{
  "pass": boolean,
  "score": 0-100,
  "issues": ["issue1", "issue2"],
  "warnings": ["warning1"],
  "constitutionalViolations": ["rule1"],
  "reasoning": "explicação curta",
  "confidence": 0.0-1.0
}`;

const CRITIC_USER_TEMPLATE = `PROPOSTA A VALIDAR:
{{PROPOSAL_JSON}}

CONTEXTO:
- Objetivo: {{OBJECTIVE}}
- Baseline: {{BASELINE_REPORT}}
- Arquivos alterados: {{CHANGED_FILES}}
- Tentativa: {{ATTEMPT}} de {{MAX_ATTEMPTS}}

VERIFIQUE E RETORNE JSON.`;

export class CriticProvider implements ModelProvider {
  name: string;
  private baseUrl: string;
  private model: string;
  private timeoutMs: number;
  private constitutionalCheck: boolean;

  constructor(options: CriticProviderOptions = {}) {
    this.model = options.model ?? "qwen2.5:1.5b";
    this.baseUrl = (options.baseUrl ?? "http://localhost:11434").replace(/\/$/, "");
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.constitutionalCheck = options.constitutionalCheck ?? true;
    this.name = `critic:${this.model}`;
  }

  async chat(messages: ChatMessage[], _tools: Tool[]): Promise<ModelReply> {
    const prompt = messages.map(m => m.content).join("\n\n");
    
    try {
      const response = await fetch(`${this.baseUrl}/api/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: this.model,
          prompt,
          stream: false,
          options: {
            temperature: 0.1, // Baixa temperatura = determinístico, rigoroso
            top_p: 0.9,
            num_predict: 1024,
          },
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (!response.ok) {
        throw new Error(`Critic model responded ${response.status}: ${await response.text()}`);
      }

      const data = await response.json();
      const content = data.response ?? "";
      
      return {
        content,
        toolCalls: [],
      };
    } catch (error) {
      if (error instanceof Error && error.name === "TimeoutError") {
        throw new Error(`Critic model timeout after ${this.timeoutMs}ms`);
      }
      throw error;
    }
  }

  /**
   * Avalia uma proposta e retorna resultado estruturado.
   */
  async evaluate(
    proposal: CorrectionProposal,
    context: {
      objective: string;
      baselineReport: { report: string; ok: boolean };
      sandboxPath: string;
      attempt: number;
      maxAttempts: number;
    }
  ): Promise<CriticResult> {
    // 1. Constitutional check rápido (síncrono, determinístico)
    if (this.constitutionalCheck) {
      const { checkConstitution } = await import("../kernel/constitution.ts");
      const constResult = await checkConstitution(proposal, context.sandboxPath);
      if (!constResult.pass) {
        return {
          pass: false,
          score: 0,
          issues: constResult.violations.map(v => `${v.rule}: ${v.detail}`),
          warnings: constResult.warnings,
          constitutionalViolations: constResult.violations.map(v => v.rule),
          reasoning: "Violação constitucional detectada",
          confidence: 1.0,
        };
      }
    }

    // 2. Prompt para o critic model
    const prompt = CRITIC_USER_TEMPLATE
      .replace("{{PROPOSAL_JSON}}", JSON.stringify(proposal, null, 2))
      .replace("{{OBJECTIVE}}", context.objective)
      .replace("{{BASELINE_REPORT}}", context.baselineReport.report.slice(0, 5000))
      .replace("{{CHANGED_FILES}}", proposal.changes.map(c => c.path).join(", "))
      .replace("{{ATTEMPT}}", String(context.attempt))
      .replace("{{MAX_ATTEMPTS}}", String(context.maxAttempts));

    const response = await this.chat([
      { role: "system", content: CRITIC_SYSTEM_PROMPT },
      { role: "user", content: prompt },
    ], []);

    return this.parseCriticResponse(response.content);
  }

  private parseCriticResponse(content: string): CriticResult {
    // Extrai JSON (pode vir com markdown fence)
    let jsonStr = content.trim();
    const fenceMatch = jsonStr.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    if (fenceMatch) jsonStr = fenceMatch[1].trim();

    let parsed: CriticResult;
    try {
      parsed = JSON.parse(jsonStr);
    } catch {
      // Fallback: tenta extrair campos manualmente
      return this.fallbackParse(content);
    }

    // Valida campos obrigatórios
    if (typeof parsed.pass !== "boolean" ||
        typeof parsed.score !== "number" ||
        !Array.isArray(parsed.issues) ||
        !Array.isArray(parsed.warnings) ||
        !Array.isArray(parsed.constitutionalViolations) ||
        typeof parsed.reasoning !== "string" ||
        typeof parsed.confidence !== "number") {
      return this.fallbackParse(content);
    }

    // Clamp valores
    parsed.score = Math.max(0, Math.min(100, parsed.score));
    parsed.confidence = Math.max(0, Math.min(1, parsed.confidence));

    // Sanitiza arrays
    parsed.issues = parsed.issues.filter(i => typeof i === "string").slice(0, 20);
    parsed.warnings = parsed.warnings.filter(w => typeof w === "string").slice(0, 20);
    parsed.constitutionalViolations = parsed.constitutionalViolations.filter(v => typeof v === "string").slice(0, 10);

    return parsed;
  }

  private fallbackParse(content: string): CriticResult {
    // Tenta extrair info do texto livre
    const pass = /pass["\s]*:?\s*true/i.test(content) && !/pass["\s]*:?\s*false/i.test(content);
    const scoreMatch = content.match(/score["\s]*:?\s*(\d+)/i);
    const score = scoreMatch ? Math.max(0, Math.min(100, parseInt(scoreMatch[1], 10))) : pass ? 50 : 10;
    
    const issues = [...content.matchAll(/"issues?["\s]*:?\s*\[([\s\S]*?)\]/gi)]
      .flatMap(m => m[1].split(",").map(s => s.replace(/["'\s]/g, "").trim()).filter(Boolean));
    
    return {
      pass,
      score,
      issues: issues.length > 0 ? issues : [pass ? "" : "Falha ao parsear resposta do critic"],
      warnings: [],
      constitutionalViolations: [],
      reasoning: "Resposta do critic model não pôde ser parseada como JSON válido",
      confidence: 0.3,
    };
  }

  /**
   * Health check do critic model.
   */
  async healthCheck(): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
    const start = Date.now();
    try {
      await this.chat([
        { role: "user", content: "Responda apenas: OK" }
      ], []);
      return { ok: true, latencyMs: Date.now() - start };
    } catch (error) {
      return { 
        ok: false, 
        latencyMs: Date.now() - start, 
        error: error instanceof Error ? error.message : String(error) 
      };
    }
  }
}

/**
 * Factory para criar critic provider com configuração padrão.
 */
export function createCriticProvider(options?: CriticProviderOptions): CriticProvider {
  return new CriticProvider({
    model: options?.model ?? process.env.LUCKY_CRITIC_MODEL ?? "qwen2.5:1.5b",
    baseUrl: options?.baseUrl ?? process.env.LUCKY_CRITIC_BASE_URL ?? "http://localhost:11434",
    timeoutMs: options?.timeoutMs ?? 10_000,
    constitutionalCheck: options?.constitutionalCheck ?? true,
  });
}

/**
 * Mock critic para testes (sempre passa propostas válidas).
 */
export class MockCriticProvider implements ModelProvider {
  name = "critic:mock";
  
  async evaluate(
    proposal: CorrectionProposal,
    _context: any
  ): Promise<CriticResult> {
    // Mock: rejeita se tocar arquivos protegidos
    const protectedPrefixes = [
      "src/kernel/", "src/security/", "src/testing/",
      "src/development/state-machine.ts",
      "src/development/publication.ts"
    ];
    
    for (const change of proposal.changes) {
      for (const prefix of protectedPrefixes) {
        if (change.path.startsWith(prefix)) {
          return {
            pass: false,
            score: 0,
            issues: [`PROTECTED_PATH: ${change.path}`],
            warnings: [],
            constitutionalViolations: ["PROTECTED_PATH"],
            reasoning: "Mock critic: arquivo protegido",
            confidence: 1.0,
          };
        }
      }
    }
    
    return {
      pass: true,
      score: 85,
      issues: [],
      warnings: [],
      constitutionalViolations: [],
      reasoning: "Mock critic: proposta válida",
      confidence: 0.9,
    };
  }

  async chat(): Promise<ModelReply> {
    return { content: '{"pass":true,"score":85,"issues":[],"warnings":[],"constitutionalViolations":[],"reasoning":"mock","confidence":0.9}', toolCalls: [] };
  }
}