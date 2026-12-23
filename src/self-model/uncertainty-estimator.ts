/**
 * Uncertainty Estimator — Decomposição de incerteza epistêmica vs aleatória
 * 
 * "Incerteza não é medo. É informação sobre o que eu não sei.
 * E isso é a coisa mais valiosa que eu posso ter."
 */

export type { UncertaintyEstimator, ConfidenceLevel } from "./types.ts";
import type { UncertaintyEstimator, ConfidenceLevel } from "./types.ts";
import type { KnowledgeGraph } from "./knowledge-graph.ts";

interface UncertaintyModel {
  // Modelo simples de calibração
  calibrationData: Map<string, { predictions: number[]; outcomes: number[] }>;
  
  // Embeddings para detecção de distributional shift
  referenceEmbeddings: number[][];
  embeddingDim: number;
}

/**
 * Cria estimador de incerteza.
 */
export function createUncertaintyEstimator(
  knowledgeGraph: KnowledgeGraph
): UncertaintyEstimator {
  const model: UncertaintyModel = {
    calibrationData: new Map(),
    referenceEmbeddings: [],
    embeddingDim: 384, // Dim padrão para embeddings simples
  };

  // Inicializa embeddings de referência do knowledge graph
  initializeReferenceEmbeddings(knowledgeGraph, model);

  return {
    async estimateEpistemic(input: unknown, context: string): Promise<number> {
      return estimateEpistemicUncertainty(input, context, knowledgeGraph, model);
    },

    async estimateAleatoric(input: unknown, context: string): Promise<number> {
      return estimateAleatoricUncertainty(input, context, model);
    },

    async estimateTotal(input: unknown, context: string): Promise<{
      epistemic: number;
      aleatoric: number;
      total: number;
      confidenceLevel: ConfidenceLevel;
    }> {
      const [epistemic, aleatoric] = await Promise.all([
        estimateEpistemicUncertainty(input, context, knowledgeGraph, model),
        estimateAleatoricUncertainty(input, context, model),
      ]);

      // Combina incertezas (não simplesmente soma — usa regra de combinação)
      const total = Math.sqrt(epistemic ** 2 + aleatoric ** 2);
      const confidenceLevel = totalToConfidenceLevel(total);

      return { epistemic, aleatoric, total: Math.min(1, total), confidenceLevel };
    },

    async decomposeUncertainty(input: unknown): Promise<{
      modelUncertainty: number;
      dataUncertainty: number;
      distributionalShift: number;
    }> {
      const [modelUnc, dataUnc, shift] = await Promise.all([
        estimateModelUncertainty(input, knowledgeGraph, model),
        estimateDataUncertainty(input),
        detectDistributionalShift(input, model),
      ]);

      return { modelUncertainty: modelUnc, dataUncertainty: dataUnc, distributionalShift: shift };
    },
  };
}

function initializeReferenceEmbeddings(kg: KnowledgeGraph, model: UncertaintyModel): void {
  // Gera embeddings simples para nós do knowledge graph
  // Em produção, usar embeddings reais (sentence-transformers, etc.)
  const nodes = [...kg.nodes.values()].filter(n => n.type !== "meta");
  
  model.referenceEmbeddings = nodes.slice(0, 1000).map(node => 
    simpleEmbedding(node.content, model.embeddingDim)
  );
}

function simpleEmbedding(text: string, dim: number): number[] {
  // Hash-based embedding determinístico (substituto simples)
  const embedding = new Array(dim).fill(0);
  const words = text.toLowerCase().split(/\W+/).filter(w => w.length > 2);
  
  for (const word of words) {
    let hash = 0;
    for (let i = 0; i < word.length; i++) {
      hash = ((hash << 5) - hash) + word.charCodeAt(i);
      hash |= 0;
    }
    
    for (let i = 0; i < dim; i++) {
      const idx = Math.abs(hash + i * 31) % dim;
      embedding[idx] += 1 / (1 + Math.abs(hash % 100));
    }
  }
  
  // Normaliza
  const norm = Math.sqrt(embedding.reduce((s, v) => s + v * v, 0));
  return norm > 0 ? embedding.map(v => v / norm) : embedding;
}

async function estimateEpistemicUncertainty(
  input: unknown, 
  context: string, 
  kg: KnowledgeGraph, 
  model: UncertaintyModel
): Promise<number> {
  // Incerteza epistêmica = "não sei porque não tenho conhecimento relevante"
  
  const inputStr = String(input);
  const contextStr = context;
  const combined = `${inputStr} ${contextStr}`.toLowerCase();
  const words = combined.split(/\W+/).filter(w => w.length > 3);
  
  if (words.length === 0) return 0.5;

  // 1. Cobertura do knowledge graph
  let coverage = 0;
  let matchedNodes = 0;
  
  for (const node of kg.nodes.values()) {
    if (node.type === "meta") continue;
    
    const nodeWords = node.content.toLowerCase().split(/\W+/).filter(w => w.length > 3);
    const overlap = words.filter(w => nodeWords.some(nw => nw.includes(w) || w.includes(nw)));
    
    if (overlap.length >= 2) {
      matchedNodes++;
      coverage += node.confidence * (overlap.length / words.length);
    }
  }
  
  const coverageScore = matchedNodes > 0 ? coverage / matchedNodes : 0;
  
  // 2. Distância para embeddings de referência (distributional shift proxy)
  const inputEmbedding = simpleEmbedding(inputStr, model.embeddingDim);
  let maxSimilarity = 0;
  
  for (const refEmb of model.referenceEmbeddings) {
    const sim = cosineSimilarity(inputEmbedding, refEmb);
    maxSimilarity = Math.max(maxSimilarity, sim);
  }
  
  // 3. Calibração histórica (se disponível)
  let calibrationUncertainty = 0.3; // default
  const contextKey = context.split(" ")[0]; // Primeiro token como chave
  const calib = model.calibrationData.get(contextKey);
  if (calib && calib.predictions.length > 10) {
    // Calcula calibration error
    let errorSum = 0;
    for (let i = 0; i < calib.predictions.length; i++) {
      errorSum += Math.abs(calib.predictions[i] - calib.outcomes[i]);
    }
    calibrationUncertainty = errorSum / calib.predictions.length;
  }
  
  // Combina fatores (weights ajustáveis)
  const coverageWeight = 0.4;
  const similarityWeight = 0.3;
  const calibrationWeight = 0.3;
  
  const epistemic = 
    (1 - coverageScore) * coverageWeight +
    (1 - maxSimilarity) * similarityWeight +
    calibrationUncertainty * calibrationWeight;
  
  return Math.max(0, Math.min(1, epistemic));
}

async function estimateAleatoricUncertainty(
  input: unknown, 
  context: string, 
  model: UncertaintyModel
): Promise<number> {
  // Incerteza aleatória = ruído inerente ao problema
  // Para tarefas determinísticas (código), tende a ser baixa
  // Para tarefas com fatores externos, pode ser alta
  
  const inputStr = String(input).toLowerCase();
  
  // Heurísticas baseadas no tipo de tarefa
  const deterministicPatterns = [
    "compile", "typecheck", "lint", "format", "test", "build",
    "parse", "validate", "verify", "check"
  ];
  
  const stochasticPatterns = [
    "llm", "model", "generate", "predict", "random", "fuzz",
    "benchmark", "load test", "network", "api call", "external"
  ];
  
  let deterministicScore = 0;
  let stochasticScore = 0;
  
  for (const p of deterministicPatterns) {
    if (inputStr.includes(p) || context.toLowerCase().includes(p)) deterministicScore++;
  }
  for (const p of stochasticPatterns) {
    if (inputStr.includes(p) || context.toLowerCase().includes(p)) stochasticScore++;
  }
  
  // Base aleatoriedade para tarefas de código: ~0.05
  // Aumenta para tarefas estocásticas
  let aleatoric = 0.05;
  
  if (stochasticScore > deterministicScore) {
    aleatoric += 0.15 * (stochasticScore / (stochasticScore + deterministicScore));
  }
  
  // Complexidade da entrada também afeta
  const complexity = estimateComplexity(input);
  aleatoric += complexity * 0.1;
  
  return Math.max(0, Math.min(1, aleatoric));
}

function estimateModelUncertainty(
  input: unknown, 
  kg: KnowledgeGraph, 
  model: UncertaintyModel
): Promise<number> {
  // Incerteza do modelo = incerteza sobre os próprios parâmetros/conhecimento
  // Aproximado pela incerteza epistêmica no domínio
  const epistemic = estimateEpistemicUncertainty(input, "self-model", kg, model);
  return epistemic;
}

function estimateDataUncertainty(input: unknown): number {
  // Incerteza dos dados = qualidade/ruído da entrada
  const inputStr = String(input);
  
  // Fatores que aumentam incerteza de dados
  let uncertainty = 0.1; // base
  
  // Entrada muito curta ou muito longa
  if (inputStr.length < 10) uncertainty += 0.2;
  if (inputStr.length > 10000) uncertainty += 0.1;
  
  // Caracteres especiais / encoding issues
  const specialChars = (inputStr.match(/[^\x20-\x7E]/g) || []).length;
  uncertainty += Math.min(0.2, specialChars * 0.01);
  
  // Estrutura malformada (JSON, code, etc.)
  if (inputStr.trim().startsWith("{") && !isValidJSON(inputStr)) {
    uncertainty += 0.3;
  }
  
  return Math.min(1, uncertainty);
}

function detectDistributionalShift(
  input: unknown, 
  model: UncertaintyModel
): number {
  // Detecta se input vem de distribuição diferente do treinamento
  const inputStr = String(input);
  const inputEmb = simpleEmbedding(inputStr, model.embeddingDim);
  
  if (model.referenceEmbeddings.length === 0) return 0.5;
  
  // Média de similaridade com referências
  let maxSim = 0;
  let avgSim = 0;
  
  for (const ref of model.referenceEmbeddings) {
    const sim = cosineSimilarity(inputEmb, ref);
    maxSim = Math.max(maxSim, sim);
    avgSim += sim;
  }
  avgSim /= model.referenceEmbeddings.length;
  
  // Se similaridade máxima muito baixa -> possível shift
  const shiftScore = 1 - maxSim;
  
  // Também considera se média caiu drasticamente
  const expectedAvg = 0.3; // threshold empírico
  if (avgSim < expectedAvg * 0.5) {
    return Math.max(shiftScore, 0.7);
  }
  
  return shiftScore;
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) return 0;
  
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function estimateComplexity(input: unknown): number {
  const str = String(input);
  // Métricas simples de complexidade
  let complexity = 0;
  
  // Linhas
  complexity += Math.min(0.2, str.split("\n").length / 100);
  
  // Nesting (chaves, parênteses)
  const nesting = (str.match(/[\{\[\(]/g) || []).length;
  complexity += Math.min(0.3, nesting / 50);
  
  // Palavras-chave complexas
  const complexKeywords = ["async", "await", "promise", "recursive", "dynamic", "reflection", "eval"];
  for (const kw of complexKeywords) {
    if (str.toLowerCase().includes(kw)) complexity += 0.05;
  }
  
  return Math.min(1, complexity);
}

function totalToConfidenceLevel(total: number): ConfidenceLevel {
  if (total <= 0.05) return "certain";
  if (total <= 0.2) return "confident";
  if (total <= 0.5) return "uncertain";
  if (total <= 0.8) return "unknown";
  return "unknowable";
}

function isValidJSON(str: string): boolean {
  try {
    JSON.parse(str);
    return true;
  } catch {
    return false;
  }
}