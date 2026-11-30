# Autodesenvolvimento supervisionado Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Corrigir F3–F8 e entregar análise, evolução experimental e promoção local de código com aprovação humana vinculada ao estado completo.

**Architecture:** Reutilizar a cópia temporária, as validações e o Docker existentes. Um manifesto canônico de alterações identifica o estado aprovado; um módulo independente recalcula esse estado antes da promoção local e bloqueia mudanças concorrentes.

**Tech Stack:** Node.js >=22.18, TypeScript com `--experimental-strip-types`, `node:test`, Docker, SQLite para auditoria existente.

**Spec:** `docs/superpowers/specs/2026-11-28-autodesenvolvimento-supervisionado-design.md`

## Global Constraints

- Não trabalhar na `main`; usar o worktree existente.
- Não fazer commit, push, merge ou publicação remota.
- Não executar código experimental fora do Docker no fluxo de produção.
- Não alterar automaticamente testes, manifesto, kernel, runner, quality gate ou políticas de segurança.
- Não apagar testes nem enfraquecer asserções.
- Declarar explicitamente qualquer validação não executada por ausência de Docker/modelo.

## Review Focus

- Alteração concorrente no original depois da aprovação: promoção deve falhar sem sobrescrever — Task 6.
- Falha de escrita no segundo arquivo: nenhum arquivo pode permanecer alterado — Tasks 2 e 6.
- JSON de ferramenta válido, mas não objeto: rejeitar antes da execução — Task 1.
- Arquivo criado/removido fora da proposta após aprovação: invalidar o hash final — Tasks 3 e 6.
- Quality gate chamado sem isolamento no fluxo de evolução: configuração de produção deve exigir Docker — Tasks 4 e 5.

---

### Task 1: Provedor com timeout e ferramentas fail-closed

**Files:**
- Modify: `src/model/providers.ts`
- Create: `test/providers.test.ts`

**Interfaces:**
- Produces: `OpenAICompatProvider.chat()` rejeita argumentos de ferramenta malformados; todas as chamadas HTTP têm timeout explícito de 60 segundos.

- [ ] Escrever testes com `node:http` local para JSON malformado, JSON não objeto e resposta que exceda um timeout configurável somente no construtor usado pelo teste.
- [ ] Executar `node --experimental-strip-types --test --no-warnings test/providers.test.ts` e confirmar RED: argumentos viram `{}` e a chamada pendente não falha no prazo.
- [ ] Implementar `AbortSignal.timeout`, mensagem explícita de timeout e parsing que exige objeto não nulo/não array, lançando erro antes de retornar chamadas ao agente.
- [ ] Repetir o teste e executar `npm run typecheck`; esperado PASS.

### Task 2: Propostas atômicas e aprovação do estado acumulado

**Files:**
- Create: `src/development/state.ts`
- Modify: `src/development/supervised.ts`
- Modify: `test/supervised.test.ts`

**Interfaces:**
- Produces: `snapshotProject(root): ProjectSnapshot`, `buildStateChanges(baseline, candidate): StateChange[]`, `hashStateChanges(changes): string`; `StateChange` contém `path`, `beforeHash`, `afterHash` em POSIX.
- Produces: `approveReview` recebe também `changes: StateChange[]` e `finalHash: string`.

- [ ] Adicionar teste em que o segundo arquivo é protegido/inexistente e provar que o primeiro permanece igual; adicionar sucesso após duas propostas e provar que o hash final cobre as duas.
- [ ] Executar o teste específico e confirmar RED pela escrita parcial e hash da última proposta.
- [ ] Implementar snapshots do universo elegível, manifesto canônico ordenado e pré-validação completa; fazer backup e rollback em qualquer erro de escrita.
- [ ] Passar diff acumulado e hash final à revisão e ao resultado; recalcular antes da revisão.
- [ ] Repetir `test/supervised.test.ts`; esperado PASS.

### Task 3: Quality gate com isolamento explícito

**Files:**
- Modify: `src/testing/quality.ts`
- Modify: `test/quality.test.ts`

**Interfaces:**
- Consumes: `runSelfTests(root, timeout?, { isolation })`.
- Produces: `QualityGateOptions.isolation?: "host" | "docker"`, padrão `host`; o valor é propagado aos testes.

- [ ] Escrever teste de opção Docker usando o backend real quando disponível e, na ausência dele, verificar falha fechada em vez de sucesso simulado.
- [ ] Confirmar RED se o quality gate ainda executar a suíte no host após `isolation: "docker"`.
- [ ] Propagar isolamento a `runSelfTests` sem alterar typecheck e `node --check`, que somente analisam arquivos.
- [ ] Executar testes de quality e typecheck; esperado PASS ou falha fechada explícita quando Docker estiver ausente.

### Task 4: Análise read-only e proposta orientada por objetivo

**Files:**
- Create: `src/development/analysis.ts`
- Modify: `src/development/proposal.ts`
- Create: `test/analysis.test.ts`
- Modify: `test/proposal.test.ts`

**Interfaces:**
- Produces: `analyzeProject(root, provider?): Promise<ProjectAnalysis>` com integridade, contexto limitado e achados `{ path, evidence, summary, impact }`.
- Produces: `requestEvolutionProposal(provider, { objective, analysis, sandboxPath, attempt, previousReport }): Promise<CorrectionProposal | null>`.

- [ ] Testar análise sem modelo, rejeição de caminho inexistente e evidência que não existe no arquivo; testar prompt de evolução com objetivo e baseline aprovada.
- [ ] Confirmar RED por ausência das interfaces.
- [ ] Implementar análise read-only e validação de achados; sugestões de modelo devem ser classificadas como não confirmadas até a execução dos testes.
- [ ] Repetir testes de análise/proposta; esperado PASS.

### Task 5: Ciclo de evolução supervisionada e auditoria

**Files:**
- Create: `src/development/evolution.ts`
- Modify: `src/development/supervised.ts`
- Create: `test/evolution.test.ts`
- Modify: `test/supervised.test.ts`

**Interfaces:**
- Consumes: Tasks 2–4.
- Produces: `runSupervisedEvolution(options): Promise<SupervisedEvolutionResult>`; callbacks `propose`, `authorizeExecution`, `approveReview`, `authorizePublication`; resultado contém `status`, `changes`, `finalHash`, `sandboxPath`, `baselinePath`, testes e qualidade.
- Produces: `onEvent?: (event: DevelopmentAuditEvent) => void` também no ciclo de autocorreção.

- [ ] Testar baseline reprovada, ausência de proposta, execução negada, qualidade reprovada, duas tentativas, revisão negada e publicação negada; verificar eventos e original intacto.
- [ ] Confirmar RED por ausência do ciclo e eventos.
- [ ] Implementar baseline aprovada como pré-requisito, candidato com quality gate Docker por padrão, hash final e callbacks separados; registrar cada transição e exceção.
- [ ] Executar testes específicos; esperado PASS sem qualquer caminho de aprovação após qualidade reprovada.

### Task 6: Promoção local transacional

**Files:**
- Create: `src/development/publication.ts`
- Create: `test/publication.test.ts`
- Modify: `src/development/evolution.ts`
- Modify: `test/evolution.test.ts`

**Interfaces:**
- Produces: `publishApprovedState({ originalRoot, baselineRoot, candidateRoot, expectedHash, backupRoot }): Promise<{ finalHash: string; files: string[] }>`.

- [ ] Testar hash divergente, mudança concorrente no original, symlink, falha no segundo rename e rollback; testar sucesso somente com manifesto exato.
- [ ] Confirmar RED por ausência da promoção e pelo ciclo ainda não promover após `PUBLICAR`.
- [ ] Implementar recálculo de estado, comparação original/baseline, backups externos, escrita temporária no mesmo diretório, rename e rollback; integrar após autorização explícita.
- [ ] Repetir testes e provar que recusa de publicação não altera o original.

### Task 7: CLI, documentação e validação completa

**Files:**
- Modify: `src/cli.ts`
- Modify: `src/security/release-manifest.ts`
- Modify: `README.md`
- Modify: `src/development/README.md`
- Modify: `test/supervised.test.ts`

**Interfaces:**
- Consumes: Tasks 1–6.
- Produces: comandos `analisar` e `evoluir <objetivo>`; confirmações `EXECUTAR`, `APROVAR` e `PUBLICAR` com hashes apropriados.

- [ ] Adicionar testes de CLI para erros de ciclo auditados e inicialização dos novos comandos com dependências controladas, sem fingir Docker/modelo.
- [ ] Implementar comandos, apresentação de achados/diff, auditoria de exceções e promoção opcional; atualizar documentação e hashes somente dos arquivos protegidos realmente alterados.
- [ ] Executar `npm run typecheck`, `npm test`, `npm run selftest`, `npm run verify:integrity` e `node src/testing/quality-cli.ts`.
- [ ] Iniciar a CLI com `LUCKY_HOME` e `LUCKY_WORKSPACE` temporários e verificar os novos comandos sem modelo/Docker.
- [ ] Revisar `git diff --check`, diff completo, escopo e status da `main`; registrar limitações no relatório.
