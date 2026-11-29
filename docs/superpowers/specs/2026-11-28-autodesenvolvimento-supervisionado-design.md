# Autodesenvolvimento supervisionado — design

Data: 2026-11-28

## Intenção

Completar o fluxo pelo qual o Lucky analisa o próprio código, propõe uma melhoria, experimenta em cópia isolada, executa testes e quality gate, apresenta o diff completo e só promove a alteração ao checkout original depois de autorização humana específica. Corrigir também os defeitos confirmados F3–F8 sem enfraquecer as proteções existentes.

## Objetivos

1. Oferecer análise real e read-only do próprio projeto.
2. Permitir evolução orientada por um objetivo mesmo quando a baseline já passa.
3. Validar propostas antes de qualquer escrita e evitar aplicação parcial.
4. Vincular a revisão final ao diff completo acumulado, não apenas à última proposta.
5. Exigir testes e quality gate no candidato.
6. Registrar propostas, autorizações, rejeições, resultados e exceções.
7. Rejeitar chamadas de ferramentas com JSON malformado e limitar espera por provedores.
8. Permitir promoção local explícita do estado exato aprovado, com detecção de mudanças concorrentes e backups.

## Não objetivos

- Não implementar ministros, nuvem, Android ou novas interfaces.
- Não fazer commit, push, merge ou publicação remota automática.
- Não executar código experimental fora do Docker no fluxo de produção.
- Não alegar inteligência geral nem garantir que toda melhoria encontrada seja correta.
- Não permitir alteração automática de testes, políticas de segurança, runner, quality gate ou manifesto de release.

## Abordagens consideradas

### A. Somente corrigir F3–F8

Menor risco, mas não entrega análise proativa nem promoção controlada. Rejeitada porque o proprietário escolheu completar o autodesenvolvimento.

### B. Estender o ciclo de autocorreção existente

Reutiliza cópia, validações, Docker e aprovações. Exige separar claramente reparo de falhas e evolução de uma baseline válida para não alterar o comportamento de `autocorrigir`. É a abordagem escolhida.

### C. Substituir por agente irrestrito com acesso ao Git

Poderia produzir mudanças mais flexíveis, mas viola proteção do original, reprodutibilidade e aprovação explícita. Rejeitada.

## Componentes

### 1. Análise read-only

Criar um analisador que:

- confirma que a raiz é Lucky;
- coleta contexto limitado pelas regras existentes;
- executa verificações determinísticas disponíveis, incluindo inventário de arquivos e integridade;
- opcionalmente solicita ao provedor achados justificados com arquivo, evidência, resumo e impacto;
- valida que caminhos citados existem e pertencem ao projeto;
- não altera arquivos nem apresenta achados de modelo como defeitos confirmados sem evidência.

O CLI terá `analisar` para relatório read-only. A evolução usará o objetivo explícito do proprietário e o contexto da análise, sem presumir que uma sugestão automática seja válida.

### 2. Evolução supervisionada

Criar um ciclo separado, reutilizando as primitivas de `supervised.ts`:

1. Exigir Docker antes de criar/executar o experimento.
2. Preservar uma baseline somente leitura lógica para comparação de hashes.
3. Executar baseline; se estiver reprovada, exigir reparo antes de evolução.
4. Solicitar proposta ao modelo com base no objetivo, código e análise.
5. Mostrar conteúdo e hash da proposta e exigir `EXECUTAR <hash>`.
6. Validar todos os arquivos antes de escrever; restaurar o estado anterior em erro de aplicação.
7. Executar testes e quality gate no candidato.
8. Gerar diff completo contra a baseline e hash SHA-256 desse diff/estado final.
9. Exigir `APROVAR <hash-final>` para aprovar exatamente o estado acumulado.
10. Exigir `PUBLICAR <hash-final>` em uma decisão separada para promover localmente; recusar não altera o original.

O ciclo `autocorrigir` existente permanece sem promoção automática.

### 3. Aplicação segura e diff acumulado

- Extrair validação de destino para uso antes de qualquer escrita.
- Pré-validar caminho, tipo, duplicatas, tamanho, proteções e conteúdo de todos os itens.
- Criar backups internos da cópia experimental para rollback em erro de I/O.
- Calcular diff por arquivos entre baseline e candidato após cada tentativa.
- Impedir alterações em qualquer arquivo listado no manifesto de integridade, além das regras já existentes.
- Representar o estado final exclusivamente como manifesto canônico JSON, ordenado por caminho POSIX, com operações `modify` e SHA-256 antes/depois por arquivo. O hash de `APROVAR` e `PUBLICAR` será o SHA-256 desse manifesto, não de um diff textual ou da última proposta.
- Limitar snapshots e verificação de concorrência ao universo elegível da cópia, excluindo `.git`, `node_modules`, `.env*` e symlinks.

### 4. Quality gate do candidato

- Integrar `runQualityGate` ao resultado experimental com opção explícita de isolamento; o fluxo de evolução deve obrigatoriamente usar `isolation: "docker"` também dentro do quality gate.
- Testes experimentais continuam no Docker.
- TypeScript e `node --check` apenas analisam os arquivos, sem executar o código do candidato; essa distinção será documentada.
- Aprovação exige testes e quality gate aprovados; erro em qualquer etapa reprova.

### 5. Promoção local controlada

Criar módulo separado que:

- recebe baseline, candidato, original e hash final revisado;
- recalcula diff e hash, sem confiar em valores armazenados;
- verifica que o original continua idêntico à baseline;
- revalida todos os destinos no original e bloqueia symlinks/traversal;
- preserva backups fora do workspace;
- aplica somente arquivos presentes no diff aprovado;
- restaura os backups se a promoção falhar;
- registra sucesso ou falha;
- não executa Git nem publica remotamente.

### 6. Auditoria

Adicionar callback de eventos ao núcleo do ciclo para registrar proposta, autorização, rejeição, teste, qualidade, revisão, promoção e exceções. O CLI também registrará erros que escapem do ciclo. A trilha existente encadeada permanece inalterada.

### 7. Provedores e ferramentas

- Adicionar timeout com `AbortSignal` e erro explícito para chamadas ao modelo.
- Rejeitar resposta de ferramenta cujos argumentos não sejam JSON válido ou objeto.
- Não executar a chamada malformada com argumentos vazios.
- Testar com servidor HTTP local real, sem depender de provedor externo.

## Testes e validação

- RED antes de cada correção.
- Proposta inválida em segundo arquivo não altera o primeiro.
- Duas tentativas exigem hash do diff acumulado na revisão.
- Falha de quality gate impede aprovação e promoção.
- Ausência de autorização impede qualquer alteração no original.
- Mudança concorrente no original bloqueia promoção.
- Traversal, symlink e arquivos protegidos permanecem bloqueados.
- JSON malformado não executa ferramenta.
- Timeout de modelo é reprovado e auditável.
- Suíte completa, typecheck, integridade, quality gate e CLI ao final.
- Um teste controlado de evolução usará fixture real e executores host somente nos testes unitários, claramente identificados. Sem Docker/modelo configurado, não será declarada validação ponta a ponta de produção.

## Limitações esperadas

- Docker e provedor não estão disponíveis no ambiente atual; a integração real com esses serviços permanecerá bloqueada até que existam.
- A promoção local não é assinatura criptográfica nem proteção contra administrador host.
- O modelo pode não encontrar melhoria válida; nesse caso o ciclo termina sem alterações.
