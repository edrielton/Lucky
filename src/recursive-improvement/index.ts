/**
 * Recursive Self-Improvement Loop — Auto-melhoria recursiva
 * 
 * Implementa o loop completo de auto-melhoria recursiva:
 * detecta gaps → gera hipóteses → desenha experimentos → executa → valida → promove/rollback
 */

export * from "./types.ts";
export { RecursiveImprovementEngine, createRecursiveImprovementEngine } from "./loop.ts";