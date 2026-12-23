/**
 * Lucky — FallbackProvider
 *
 * Encadeia múltiplos ModelProvider em ordem de prioridade. Tenta cada um
 * até obter uma resposta válida. Se todos falharem, lança o último erro.
 * Segue o padrão de fail-fast com fallback: não mascara erros silenciosamente.
 */

import type { ChatMessage, ModelProvider, ModelReply, Tool } from "../types.ts";

export class FallbackProvider implements ModelProvider {
  name: string;
  private providers: ModelProvider[];

  constructor(providers: ModelProvider[]) {
    if (!providers || providers.length === 0) {
      throw new Error("FallbackProvider requer pelo menos um provedor.");
    }
    this.providers = providers;
    this.name = `fallback:${providers.map((p) => p.name).join(",")}`;
  }

  async chat(messages: ChatMessage[], tools: Tool[]): Promise<ModelReply> {
    let lastError: Error | null = null;

    for (const provider of this.providers) {
      try {
        const reply = await provider.chat(messages, tools);
        return reply;
      } catch (error) {
        lastError = error as Error;
        // Continua para o próximo provedor
      }
    }

    throw new Error(
      `Todos os provedores de fallback falharam. Último erro: ${lastError?.message ?? "desconhecido"}`
    );
  }
}
