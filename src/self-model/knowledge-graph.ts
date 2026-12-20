/**
 * Knowledge Graph — Grafo de conhecimento do self-model
 * 
 * "O que eu sei, como eu sei, e quão certo eu estou."
 */

import { createHash } from "node:crypto";
import type {
  KnowledgeGraph,
  KnowledgeNode,
  KnowledgeEdge,
  KnowledgeType,
} from "./types.ts";

export type {
  KnowledgeGraph,
  KnowledgeNode,
  KnowledgeEdge,
  KnowledgeType,
};

const MAX_NODES = 100_000;
const MAX_EDGES = 500_000;
const EVIDENCE_DECAY_HALFLIFE_DAYS = 30;

/**
 * Cria um novo grafo de conhecimento vazio.
 */
export function createKnowledgeGraph(): KnowledgeGraph {
  const nodes = new Map<string, KnowledgeNode>();
  const edges: KnowledgeEdge[] = [];

  return {
    nodes,
    edges,
    
    addNode(node: KnowledgeNode) {
      if (nodes.size >= MAX_NODES) {
        // Remove nó menos acessado e mais antigo
        const oldest = [...nodes.values()].sort((a, b) => 
          a.accessCount - b.accessCount || 
          new Date(a.lastUpdated).getTime() - new Date(b.lastUpdated).getTime()
        )[0];
        if (oldest) {
          nodes.delete(oldest.id);
          // Remove edges connected to it
          const idx = edges.findIndex(e => e.from === oldest.id || e.to === oldest.id);
          if (idx >= 0) edges.splice(idx, 1);
        }
      }
      nodes.set(node.id, { ...node, accessCount: node.accessCount + 1 });
    },

    addEdge(edge: KnowledgeEdge) {
      if (edges.length >= MAX_EDGES) {
        edges.shift(); // Remove mais antiga
      }
      // Evita duplicatas
      const exists = edges.some(e => 
        e.from === edge.from && e.to === edge.to && e.relation === edge.relation
      );
      if (!exists) {
        edges.push(edge);
      }
    },

    getNode(id: string) {
      const node = nodes.get(id);
      if (node) {
        node.accessCount++;
        node.lastUpdated = new Date().toISOString();
      }
      return node;
    },

    getDependencies(id: string) {
      return edges
        .filter(e => e.to === id && e.relation === "requires")
        .map(e => nodes.get(e.from))
        .filter((n): n is KnowledgeNode => n !== undefined);
    },

    getDependents(id: string) {
      return edges
        .filter(e => e.from === id && e.relation === "requires")
        .map(e => nodes.get(e.to))
        .filter((n): n is KnowledgeNode => n !== undefined);
    },

    findPath(from: string, to: string) {
      // BFS para caminho mais curto
      const queue: Array<{ node: string; path: string[] }> = [{ node: from, path: [from] }];
      const visited = new Set<string>([from]);
      
      while (queue.length > 0) {
        const { node, path } = queue.shift()!;
        if (node === to) return path;
        
        const neighbors = edges
          .filter(e => e.from === node)
          .map(e => e.to)
          .filter(n => !visited.has(n));
        
        for (const neighbor of neighbors) {
          visited.add(neighbor);
          queue.push({ node: neighbor, path: [...path, neighbor] });
        }
      }
      return null;
    },

    getContradictions(id: string) {
      return edges
        .filter(e => (e.from === id || e.to === id) && e.relation === "contradicts")
        .map(e => nodes.get(e.from === id ? e.to : e.from))
        .filter((n): n is KnowledgeNode => n !== undefined);
    },

    getByType(type: KnowledgeType) {
      return [...nodes.values()].filter(n => n.type === type);
    },

    getByConfidence(min: number, max: number) {
      return [...nodes.values()].filter(n => n.confidence >= min && n.confidence <= max);
    },
  };
}

/**
 * Gera ID determinístico para conteúdo.
 */
export function generateNodeId(content: string, type: KnowledgeType): string {
  const hash = createHash("sha256").update(`${type}:${content}`).digest("hex");
  return `${type}_${hash.slice(0, 16)}`;
}

/**
 * Cria nó de conhecimento a partir de experiência.
 */
export function createNodeFromExperience(
  content: string,
  type: KnowledgeType,
  confidence: number,
  evidence: string[],
  source: KnowledgeNode["source"],
  dependencies: string[] = []
): KnowledgeNode {
  return {
    id: generateNodeId(content, type),
    type,
    content,
    confidence,
    evidence,
    dependencies,
    contradictions: [],
    lastUpdated: new Date().toISOString(),
    accessCount: 0,
    source,
  };
}

/**
 * Decai confiança baseada em tempo sem reforço.
 */
export function decayConfidence(node: KnowledgeNode, now: Date = new Date()): number {
  const lastUpdate = new Date(node.lastUpdated);
  const daysSinceUpdate = (now.getTime() - lastUpdate.getTime()) / (1000 * 60 * 60 * 24);
  
  if (daysSinceUpdate < 1) return node.confidence;
  
  // Half-life decay: confiança cai pela metade a cada EVIDENCE_DECAY_HALFLIFE_DAYS
  const decayFactor = Math.pow(0.5, daysSinceUpdate / EVIDENCE_DECAY_HALFLIFE_DAYS);
  return node.confidence * decayFactor;
}

/**
 * Atualiza grafo com nova evidência.
 */
export function reinforceWithEvidence(
  graph: KnowledgeGraph,
  nodeId: string,
  newEvidence: string,
  confidenceBoost: number = 0.1
): boolean {
  const node = graph.getNode(nodeId);
  if (!node) return false;

  // Adiciona evidência se nova
  if (!node.evidence.includes(newEvidence)) {
    node.evidence.push(newEvidence);
  }

  // Aumenta confiança (com teto em 1.0)
  node.confidence = Math.min(1.0, node.confidence + confidenceBoost);
  node.lastUpdated = new Date().toISOString();
  node.accessCount++;

  return true;
}

/**
 * Detecta contradições entre nós.
 */
export function detectContradictions(graph: KnowledgeGraph): KnowledgeEdge[] {
  const contradictions: KnowledgeEdge[] = [];
  const nodes = [...graph.nodes.values()];

  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i];
      const b = nodes[j];

      // Heurística simples: conteúdos mutuamente exclusivos com alta confiança
      if (a.confidence > 0.7 && b.confidence > 0.7) {
        if (areContradictory(a.content, b.content)) {
          const edge: KnowledgeEdge = {
            from: a.id,
            to: b.id,
            relation: "contradicts",
            weight: Math.min(a.confidence, b.confidence),
          };
          
          // Verifica se já existe
          const exists = graph.edges.some(e => 
            (e.from === a.id && e.to === b.id) || (e.from === b.id && e.to === a.id)
          );
          if (!exists) {
            graph.addEdge(edge);
            contradictions.push(edge);
          }
        }
      }
    }
    }

  return contradictions;
}

/**
 * Heurística simples para detectar contradição textual.
 */
function areContradictory(a: string, b: string): boolean {
  const negations = ["não", "nao", "never", "nunca", "false", "falso", "incorreto", "errado"];
  const affirmations = ["sim", "yes", "true", "verdadeiro", "correto", "certo"];

  const aLower = a.toLowerCase();
  const bLower = b.toLowerCase();

  // Verifica se um afirma e outro nega conceito similar
  const aHasNegation = negations.some(n => aLower.includes(n));
  const bHasNegation = negations.some(n => bLower.includes(n));
  const aHasAffirmation = affirmations.some(n => aLower.includes(n));
  const bHasAffirmation = affirmations.some(n => bLower.includes(n));

  // Se um nega e outro afirma, possível contradição
  if ((aHasNegation && bHasAffirmation) || (bHasNegation && aHasAffirmation)) {
    // Verifica sobreposição de termos-chave (simplificado)
    const aWords = new Set(aLower.split(/\W+/).filter(w => w.length > 3));
    const bWords = new Set(bLower.split(/\W+/).filter(w => w.length > 3));
    const intersection = [...aWords].filter(w => bWords.has(w));
    return intersection.length >= 2; // Pelo menos 2 palavras-chave em comum
  }

  return false;
}

/**
 * Serializa grafo para persistência.
 */
export function serializeGraph(graph: KnowledgeGraph): string {
  return JSON.stringify({
    nodes: [...graph.nodes.entries()],
    edges: graph.edges,
  });
}

/**
 * Desserializa grafo.
 */
export function deserializeGraph(data: string): KnowledgeGraph {
  const { nodes, edges } = JSON.parse(data);
  const graph = createKnowledgeGraph();
  
  for (const [id, node] of nodes) {
    graph.nodes.set(id, node);
  }
  graph.edges.push(...edges);
  
  return graph;
}
