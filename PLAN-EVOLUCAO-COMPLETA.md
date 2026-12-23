# Plano de Evolução Completa — Lucky

Todos os itens pendentes identificados no FINAL_REPORT.md, AUDIT_REPORT.md (seção 11) e EVOLUTION-24H.md (roadmap).

## Itens a evoluir

| # | Item | Fonte | Prioridade |
|---|------|-------|------------|
| 1 | Dashboard Web de Monitoramento (ciclos, aprovações, métricas) | FINAL_REPORT #1, AUDIT #11 | Alta |
| 2 | Notificações de transição (webhook quando ciclo trava em PUBLICAR) | FINAL_REPORT #2, AUDIT #11, EVOLUTION-24H #309 | Alta |
| 3 | Multi-model Fallback (Ollama → OpenAI → Null) | FINAL_REPORT #4, EVOLUTION-24H #314 | Alta |
| 4 | Busca Semântica (FTS5/Vector) no memory system | FINAL_REPORT #3 | Média |
| 5 | Suporte Cross-Platform (Windows/macOS) | FINAL_REPORT #5 | Média |
| 6 | Modo --dry-run (só gera propostas, não executa) | EVOLUTION-24H #310 | Média |
| 7 | Métricas Prometheus (exportar métricas de ciclo) | AUDIT #11, EVOLUTION-24H #315 | Baixa |
| 8 | Testes de carga Docker (isolamento real em containers) | AUDIT #11 | Baixa |

## Metodologia

Cada item segue TDD (RED → GREEN → Refactor) com checkpoint commits na branch `feat/evolucao-completa`.

---

## Fase 1 — Dashboard Web + Notificações de Transição

### 1.1 API REST de ciclos no Command Center
Endpoints: GET /api/v1/cycles, GET /api/v1/cycles/:id, POST /api/v1/cycles/:id/approve-publication, SSE para eventos de transição.

### 1.2 Frontend do Dashboard
Página para listar ciclos, ver detalhes, aprovar publicação, acompanhar status em tempo real via SSE.

### 1.3 Notificações de transição
Disparar webhook/telegram/email quando ciclo entra em AWAITING_PUBLICATION_APPROVAL, QUALIDADE_REPROVADA, REVISAO_NEGADA, PUBLICACAO_NAO_AUTORIZADA.

---

## Fase 2 — Multi-model Fallback

Criar FallbackProvider que encadeia Ollama → OpenAI → Null, tentando cada um até obter resposta válida.

---

## Fase 3 — Busca Semântica (FTS5/Vector)

Adicionar tabela FTS5 no SQLite do Store para busca full-text nas memórias e experiências.

---

## Fase 4 — Suporte Cross-Platform

Detectar plataforma (win32/darwin/linux) e adaptar caminhos, comandos de shell, Docker, sandbox.

---

## Fase 5 — Modo --dry-run + Métricas + Testes de Carga

Adicionar flag --dry-run à evolução, endpoint de métricas Prometheus, e testes de carga isolados.

---

## Checkpoint de qualidade

- [ ] Todos os testes passam (80%+ coverage)
- [ ] TypeScript strict limpo
- [ ] Sem secrets hardcoded
- [ ] Quality gate aprovado
- [ ] Checkpoint commits em feat/evolucao-completa
