# Estilo adaptativo e voz local Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Adicionar personalidade adaptativa persistente e voz local opcional ao Lucky, sem rede nem mudanças nas proteções existentes.

**Architecture:** Um módulo de estilo transforma sinais agregados das mensagens em instruções para o modelo; configurações JSON no `Store` persistem estilo e voz. Um adaptador de fala detecta mecanismos nativos e usa processos sem shell, com executor injetável nos testes. O CLI integra conversa sem ferramentas, comandos de configuração e fala apenas da resposta final.

**Tech Stack:** Node.js 22.18+, TypeScript ESM, `node:sqlite`, `node:child_process`, testes `node:test`; nenhum pacote novo.

**Spec:** `docs/superpowers/specs/2026-12-05-estilo-adaptativo-e-voz-design.md`

## Global Constraints

- Não guardar mensagens brutas nem enviar texto a serviços externos.
- Não instalar sintetizadores nem declarar áudio validado sem um dispositivo/mecanismo real.
- Palavrões nunca são obrigatórios nem usados para ataques ou discriminação.
- A conversa usa zero ferramentas; aprovações, auditoria, hashes e políticas permanecem intactos.
- Voz desligada por padrão; falha de síntese não apaga nem substitui a resposta textual.
- Não fazer commit, push ou publicação remota.

## Review Focus

- Entrada com controles ANSI ou muito longa: fala deve ser limpa e limitada; teste na Task 2.
- Texto malicioso como `$()`, `;` ou aspas: deve chegar como argumento/stdin, sem shell; teste na Task 2.
- JSON de preferência corrompido: perfil deve voltar a valores seguros; teste na Task 1.
- Ausência de modelo ou sintetizador: CLI conserva a interação textual e explica a indisponibilidade; testes nas Tasks 2 e 3.
- Entrada de ferramenta tentando alterar estilo: somente mensagens explícitas do usuário alimentam o perfil; integração na Task 3.

---

### Task 1: Perfil de estilo persistente

**Files:**
- Create: `src/personality/style.ts`
- Modify: `src/store.ts`
- Test: `test/style.test.ts`

**Interfaces:**
- Produces: `StyleProfile`, `DEFAULT_STYLE_PROFILE`, `observeStyle(profile, text)`, `buildStylePrompt(profile)`, `loadStyle(store)`, `saveStyle(store, profile)`, `updateStyle(store, settings)`.
- `Store.getSetting(key: string): string | undefined` e `Store.setSetting(key: string, value: string): void`.
- Consome: banco existente aberto por `openDb`.

- [ ] **Step 1: Write the failing tests**
  Cobrir persistência de configurações; valores padrão; aprendizado de `mano ... kkkk` elevando informalidade/humor e guardando somente `mano`; média com mensagem neutra; `palavroes=nunca` proibindo palavrões no prompt; `contexto` exigindo proporcionalidade e proibindo ataques; normalização de JSON inválido; reinício do perfil.

- [ ] **Step 2: Run tests to verify failure**
  Run: `node --experimental-strip-types --test --no-warnings test/style.test.ts`
  Expected: FAIL porque módulo e métodos ainda não existem.

- [ ] **Step 3: Implement profile and persistence**
  Criar tabela `settings(key,value,updated)` e os métodos genéricos. Implementar médias limitadas a 20 amostras, no máximo cinco expressões de lista conhecida, limites de texto e prompt em português. Não persistir a mensagem original.

- [ ] **Step 4: Run tests to verify pass**
  Run: `node --experimental-strip-types --test --no-warnings test/style.test.ts`
  Expected: PASS.

- [ ] **Step 5: Run focused regression and typecheck**
  Run: `node --experimental-strip-types --test --no-warnings test/style.test.ts test/lucky.test.ts && npm run typecheck`
  Expected: PASS, exceto integridade somente se alterações posteriores já tiverem começado; registrar qualquer falha real antes de seguir.

### Task 2: Adaptador de voz local

**Files:**
- Create: `src/voice/speech.ts`
- Test: `test/speech.test.ts`

**Interfaces:**
- Produces: `SpeechResult { ok: boolean; output: string }`, `SpeechCapability { available: boolean; engine: string; reason: string }`, `prepareSpokenText(text: string): string`, `detectSpeechEngine(options?)`, `speakLocally(text: string, options?): Promise<SpeechResult>`.
- Options permitem injetar plataforma, ambiente, localizador e executor, sem executar programas nos testes unitários.

- [ ] **Step 1: Write the failing tests**
  Cobrir Linux sem mecanismo; seleção `espeak-ng` com `-v pt-br`; `spd-say`; macOS `say`; Windows PowerShell recebendo texto por stdin; texto com controles removidos e limite de 4.000 caracteres; string com metacaracteres preservada sem shell; texto vazio rejeitado; falha do processo convertida em `ok=false` e sem exceção destrutiva.

- [ ] **Step 2: Run tests to verify failure**
  Run: `node --experimental-strip-types --test --no-warnings test/speech.test.ts`
  Expected: FAIL porque o adaptador não existe.

- [ ] **Step 3: Implement local speech**
  Detectar somente os mecanismos do design, executar com `execFile`, `shell:false`, timeout e saída limitada. PowerShell usa script fixo `System.Speech` e stdin; Linux/macOS recebem o texto como um único argumento. Limpar controles e truncar sem ler logs ou arquivos.

- [ ] **Step 4: Run tests and typecheck**
  Run: `node --experimental-strip-types --test --no-warnings test/speech.test.ts && npm run typecheck`
  Expected: PASS.

### Task 3: Conversa, comandos CLI e integração

**Files:**
- Modify: `src/agent/loop.ts`
- Modify: `src/cli.ts`
- Modify: `test/lucky.test.ts`
- Modify: `test/executable.test.ts`

**Interfaces:**
- `AgentDeps.stylePrompt?: string`.
- `runConversation(deps, text): Promise<{ text: string; steps: number; denied: number }>` usa o mesmo provedor, prompt de estilo e lista vazia de ferramentas.
- CLI: `conversar <mensagem>`, `estilo [humor ...|palavroes ...|reiniciar]`, `voz [ligar|desligar|testar]`.

- [ ] **Step 1: Write the failing tests**
  No agente, capturar mensagens e verificar prompt de estilo e ausência de ferramentas na conversa. No CLI real, enviar `estilo`, `estilo humor solto`, `estilo palavroes nunca`, `voz`, `voz testar` e `sair`; verificar configuração persistida e indisponibilidade explícita sem encerrar com erro.

- [ ] **Step 2: Run tests to verify failure**
  Run: `node --experimental-strip-types --test --no-warnings test/lucky.test.ts test/executable.test.ts`
  Expected: FAIL pelos comportamentos ausentes; se a integridade bloquear o CLI antes disso, registrar e validar novamente após a Task 4.

- [ ] **Step 3: Implement integration**
  Carregar/salvar estilo apenas em `conversar` e `desenvolva`; injetar o prompt em missões e conversas. Falar apenas o texto final dessas operações quando a preferência estiver ativa. Implementar comandos, aliases sem acento e auditoria sem conteúdo bruto.

- [ ] **Step 4: Run focused tests**
  Run: `node --experimental-strip-types --test --no-warnings test/lucky.test.ts test/executable.test.ts test/style.test.ts test/speech.test.ts`
  Expected: novos testes PASS; qualquer bloqueio de integridade será resolvido na Task 4 sem ignorar outros erros.

### Task 4: Documentação, integridade e verificação final

**Files:**
- Modify: `README.md`
- Modify: `src/security/release-manifest.ts`
- Modify: `test/integrity.test.ts`

**Interfaces:**
- Consome os comandos e limites públicos das Tasks 1–3.

- [ ] **Step 1: Update documentation and manifest expectation**
  Documentar comandos, aprendizado agregado, voz opcional, instalação manual de `espeak-ng` e limites reais. Atualizar a contagem esperada de 22 para 25 arquivos protegidos.

- [ ] **Step 2: Refresh reviewed release hashes**
  Calcular SHA-256 somente para os caminhos alterados/novos e atualizar o manifesto depois de revisar os arquivos. Não alterar hashes de arquivos intocados.

- [ ] **Step 3: Run complete verification**
  Run: `npm run typecheck && npm run verify:integrity && npm run qa && npm --prefix cloud test`
  Expected: todos aprovados; registrar números reais de testes e qualquer limitação.

- [ ] **Step 4: Smoke-test explicit voice failure**
  Run: CLI real com `voz testar` no ambiente atual.
  Expected: mensagem de sintetizador ausente, resposta/CLI íntegros; não declarar teste de áudio.

- [ ] **Step 5: Review final diff**
  Verificar `git diff --check`, diff e status. Confirmar que alterações preexistentes em `node_modules/.package-lock.json`, `.claude/` e arquivos de skills não foram modificados pelo trabalho.
