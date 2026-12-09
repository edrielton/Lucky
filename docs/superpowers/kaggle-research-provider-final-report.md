# Kaggle Research Provider — relatório final

Data: 2026-12-09  
Base original: `a4553922b4905b8b71a4af9a2c56d92b8f6be2aa`  
Cópia: `/home/dev/projects/Lucky/.claude/worktrees/kaggle-research-provider`  
Branch: `worktree-kaggle-research-provider`

## 1. Diagnóstico da arquitetura original

O Lucky é um núcleo local ESM/TypeScript executado por Node.js >=22.18, sem dependências npm de runtime. A inspeção confirmou:

- CLI interativa em `src/cli.ts` e ferramentas estáticas em `src/tools/builtin.ts`; não existia integração Kaggle nem registro genérico de providers de pesquisa.
- `ModelProvider` é exclusivamente um contrato de chat e não foi reutilizado incorretamente para o Kaggle.
- Políticas e aprovações de ferramentas passam por `decide`, `ApprovalGate` e `Audit` no loop do agente.
- Auditoria SQLite com cadeia SHA-256 em `src/kernel/audit.ts`.
- Evolução supervisionada com baseline aprovada, cópia temporária, Docker e decisões humanas separadas `EXECUTAR`, `APROVAR` e `PUBLICAR`.
- Sandbox Docker sem rede, filesystem-base somente leitura e cotas de recursos.
- Testes com `node:test`, TypeScript estrito e quality gate com integridade de arquivos críticos.
- O workspace padrão fica no projeto; por isso, artefatos de pesquisa precisavam ficar fora dele para não contaminar snapshots/evolução.
- Não há aplicativo/adaptador Android no repositório. Windows é previsto para o núcleo Node, mas não estava disponível como host de teste.

Baseline original executada antes da implementação:

- `npm run qa`: aprovado.
- 95/95 testes em 13 arquivos.
- TypeScript aprovado.
- Integridade de 22 arquivos críticos aprovada.

A baseline do worktree também passou em 95/95 testes antes das alterações.

## 2. Arquitetura implementada

Nova camada independente em `src/research/kaggle/`:

- `client.ts`: `KaggleClient`, runner injetável e implementação com `spawn`, `shell:false`, `windowsHide:true`, timeout, encerramento do processo, limites de saída, ambiente minimizado e JSON validado.
- `credentials.ts`: `CredentialManager`, detecção de fontes oficiais sem ler/retornar segredos, verificação de permissões POSIX e diagnóstico autenticado por listagem mínima `--mine`.
- `policy.ts`: `SecurityPolicy`, limites, validação de consultas/handles/IDs/paths e sanitização de erros.
- `discovery.ts`: `DatasetDiscovery`, `ModelDiscovery` e `NotebookDiscovery`, com normalização estrita dos formatos reais.
- `store.ts`: armazenamento isolado em `LUCKY_HOME/research`, JSON canônico, IDs UUID, permissões restritas e recusa de symlinks.
- `artifacts.ts`: quarentena de downloads individuais, inspeção da árvore, rejeição de arquivos inesperados/especiais/links, tamanho e SHA-256.
- `experiments.ts`: `ExperimentManager` e `ExperimentEvaluator`, especificações imutáveis, cadeia de predecessores e avaliação CSV determinística baseline/candidato.
- `report.ts`: `ResearchReport`, JSON/Markdown limitados e escapados, hashes independentes e estado honesto de descoberta/artefato/experimento/sucesso/falha/erro.
- `provider.ts`: `KaggleResearchProvider`, composição da camada e auditoria injetada.
- `types.ts`: contratos compartilhados de limites e auditoria.

Integrações mínimas com o núcleo:

- Comandos humanos `kaggle` e `experimento` em `src/cli.ts`.
- `evoluir --pesquisa <reportId> <objetivo>` carrega evidência hasheada e a envia como `UNTRUSTED KAGGLE RESEARCH EVIDENCE`.
- Nenhum tool Kaggle foi adicionado ao loop autônomo do modelo.
- `src/development/supervised.ts` bloqueia autoalteração de `src/research/kaggle/`.
- `src/testing/runner.ts` remove também `KAGGLE_KEY` e `KAGGLE_USERNAME` do ambiente de testes.
- Manifesto de integridade ampliado de 22 para 33 arquivos críticos.

O módulo não contém rota para `applyProposal`, `publishApprovedState`, git, npm, Docker ou escrita remota Kaggle.

## 3. Arquivos criados e modificados

### Criados — produção

Os dez arquivos listados em `src/research/kaggle/`.

### Criados — testes

- `test/kaggle-policy.test.ts`
- `test/kaggle-client.test.ts`
- `test/kaggle-store.test.ts`
- `test/kaggle-artifacts.test.ts`
- `test/kaggle-experiments.test.ts`
- `test/kaggle-report.test.ts`
- `test/kaggle-cli.test.ts`

### Criados — documentação

- `docs/superpowers/specs/2026-12-07-kaggle-research-provider-design.md`
- `docs/superpowers/plans/2026-12-08-kaggle-research-provider.md`
- `docs/superpowers/kaggle-research-provider-final-report.md`

### Modificados

- `README.md`
- `scripts/smoke-executable.ts`
- `src/cli.ts`
- `src/development/proposal.ts`
- `src/development/supervised.ts`
- `src/security/release-manifest.ts`
- `src/testing/runner.ts`
- `test/integrity.test.ts`
- `test/proposal.test.ts`
- `test/supervised.test.ts`
- `test/testing.test.ts`

O churn de `node_modules/.package-lock.json` gerado pelo `npm install` foi revertido. Nenhum arquivo da `main` foi editado por esta implementação.

## 4. Dependências adicionadas

**Nenhuma dependência npm foi adicionada.** `package.json` e `package-lock.json` permanecem inalterados.

Pré-requisitos externos opcionais para pesquisa real:

- Python 3.11 ou superior.
- CLI oficial Kaggle; os testes reais usaram a versão 2.2.5.
- Rede para consultas/downloads reais.

Esses componentes não foram embutidos no executável SEA. Sua ausência afeta somente os comandos Kaggle.

## 5. Testes executados e resultados

### Testes unitários e regressão

- `npm test`: **147/147 testes aprovados**, 0 falhas, em 20 arquivos.
- `npm run selftest`: **147/147 testes aprovados**, 0 falhas.
- `npm run typecheck`: aprovado.
- `npm run verify:integrity`: **33 arquivos críticos verificados**.
- `npm run qa`: **PORTÃO DE QUALIDADE APROVADO**, incluindo regressão 147/147, TypeScript, extensão e integridade.
- `npm --prefix cloud test`: **6/6 testes aprovados**.
- `git diff --check`: aprovado.

Foram cobertos com mocks e filesystem temporário: autenticação válida/falha/ausente/inválida, pesquisas dos três tipos, JSON inválido, timeout, rede, CLI ausente, limites, segredos em erros, paths maliciosos, symlinks, múltiplos arquivos, tipos opacos, integridade, isolamento entre homes, experimentos imutáveis, CSV inválido, recuperação após falha, relatórios adulterados, evidência não confiável, proteção contra autoalteração e preservação das aprovações de evolução.

O incremento foi de 95 para 147 testes: 52 novos comportamentos de teste, sem remoção das asserções originais.

### Build e executável

- `npm run build:executable`: pacote Linux ARM64 gerado.
- `npm run smoke:executable`: **APROVADO**.
- O pacote executou autoteste 147/147 e quality gate sem Node/npm externo no PATH inicial.
- `evoluir` e `autocorrigir` falharam fechado sem Docker, como esperado.
- Arquivo: `dist/lucky-0.3.0-linux-arm64.tar.gz`.
- Tamanho: **87.914.601 bytes**.
- SHA-256: `7c1b6c27dfc0fb628eeb3eeec2bcd0cbd45dd437d474ab561d28a37006276ea8`.
- Um segundo build produziu o mesmo SHA-256, confirmando reprodutibilidade no host testado.

O primeiro smoke detectou uma expectativa antiga de 95 testes, embora o binário já tivesse executado 143 testes com sucesso. A asserção foi atualizada; após as correções da revisão, o total final passou a 147 e o smoke voltou a ser executado e aprovado.

## 6. Evidências de testes reais Kaggle

As operações usaram o provider implementado e um `LUCKY_HOME` temporário fora dos checkouts. Não houve escrita remota, upload, submissão, criação de kernel ou alteração de conta.

### Pesquisas públicas

- Datasets `titanic`: **20 resultados**, sucesso.
- Notebooks `titanic`: **20 resultados**, sucesso.
- Modelos `gemma`: a primeira chamada revelou um modelo sem `subtitle`; após regressão RED→GREEN para campo opcional, a repetição retornou **20 resultados**, sucesso.

IDs das pesquisas bem-sucedidas:

- Datasets: `7454ccd7-38b3-40d4-bae1-bd7980fa18dc`.
- Notebooks: `28eec06e-b382-4dc5-be6b-f21b6fa4836c`.
- Modelos: `d9ee3c6e-c6a7-4701-b102-a68390383326`.

### Downloads públicos

1. `heptapod/titanic`, arquivo inicialmente suposto `train.csv`: a API respondeu 404. A inspeção pública mostrou que o nome real era `train_and_test2.csv`; a integração não fingiu sucesso.
2. `heptapod/titanic`, `train_and_test2.csv`: sucesso, **83.879 bytes**, SHA-256 `5c3c684032fa169dcc8b4853e06a9a5296fbb2f1b8061a5527710c418f5feac4`. O arquivo possui cabeçalhos `zero` duplicados e, corretamente, não foi usado para uma avaliação ambígua.
3. `yasserh/titanic-dataset`, `Titanic-Dataset.csv`: sucesso, **61.194 bytes**, SHA-256 `7d118fef8b6ccf7f81111877bc388536f7b1e498a655e3d649d19aaa010e9f6f`.

### Experimento real controlado

- Dataset: `yasserh/titanic-dataset`, artefato `f84fcfb0-f8d2-40dd-934d-b0c38911b51f`.
- Coluna real: `Survived`.
- Baseline ilustrativo: `Sex`.
- Candidato ilustrativo: `SibSp`.
- Experimento: `5a0267f7-d925-4a46-833d-a1f473909a38`.
- Avaliação: `05a1dc34-8784-42d8-b999-a30c52af51b3`.
- Linhas avaliadas: **891**.
- Acurácia baseline: `0`.
- Acurácia candidato: `0,5723905723905723`.
- Delta: `0,5723905723905723`.
- Critério mínimo: `0,001`; estado `passed`.
- Relatório: `e1cc6a2f-0c4e-49df-9250-03be5c449b97`.
- SHA-256 da evidência: `3527aa5640921b7413a65bf87db6fdf96dc649f9182420e33eddb186ae29aabc`.

Essa comparação comprova a execução real do avaliador sobre um CSV público. As colunas são uma fixture ilustrativa, **não um modelo treinado nem evidência de melhoria do Lucky ou de generalização de ML**.

### Autenticação real

Não havia `KAGGLE_API_TOKEN`, `KAGGLE_USERNAME`/`KAGGLE_KEY`, `~/.kaggle/access_token` ou `~/.kaggle/kaggle.json`. O diagnóstico retornou corretamente `authenticated:false`. A autenticação real de uma conta não foi testada; apenas os fluxos públicos reais e os fluxos autenticados mockados foram validados.

## 7. Auditoria de segurança

Uma revisão independente focada em segurança examinou subprocessos, credenciais, paths, quarentena, execução externa, CSV, hashes, prompt e evolução.

Resultado: **nenhuma vulnerabilidade alta ou média qualificada encontrada**.

A revisão confirmou:

- argv fixo e `shell:false`;
- paths e handles limitados;
- quarentena nova e rejeição de links/arquivos especiais/inesperados;
- nenhuma execução de artefatos externos;
- CSV tratado somente como dados;
- relatórios não confiáveis e hasheados;
- redação de credenciais em erros;
- preservação das aprovações humanas.

`npm audit --json`: **0 vulnerabilidades** em 31 dependências no momento e escopo da verificação.

Esses resultados não provam ausência absoluta de vulnerabilidades nem transformam a auditoria local em certificação de produção.

## 8. Compatibilidade efetivamente validada

| Plataforma/componente | Estado validado |
|---|---|
| Linux ARM64, Node 22.18.0 | Implementação, testes, integração Kaggle real, build e smoke aprovados |
| Kaggle CLI 2.2.5 | Pesquisas públicas reais e downloads reais aprovados |
| Executável autônomo Linux ARM64 | Autoteste 147/147, quality gate e smoke aprovados |
| Cloud | 6/6 testes; nenhum arquivo Cloud alterado |
| Windows | Código portátil e testes de paths; **não executado em host Windows** |
| Android | **Não suportado**; não há app/adaptador/runtime integrado |
| Docker/evolução ponta a ponta | Não executado porque o backend não estava disponível; falha fechada confirmada |
| Conta Kaggle autenticada | Não validada por ausência de credenciais; pesquisa pública validada |

## 9. Problemas encontrados e correções

- O modo strip-only do Node rejeitou uma propriedade de parâmetro TypeScript; substituída por campo explícito após falha reproduzida.
- Respostas reais de modelos podem omitir `subtitle`; teste de regressão adicionado e normalização para string vazia implementada.
- O primeiro nome de arquivo de dataset estava incorreto; o 404 foi preservado como evidência e a lista pública de arquivos orientou a correção.
- O primeiro CSV continha headers duplicados; a validação impediu avaliação ambígua e outro dataset foi usado.
- O smoke tinha 95 testes hardcoded; atualizado para os 147 testes efetivamente executados.
- O classificador automático de ferramentas apresentou indisponibilidade intermitente. Os comandos foram repetidos sem contornar permissões; nenhum sucesso foi inferido de chamadas não executadas.
- O revisor Opus solicitado não iniciou porque o endpoint rejeitou `claude-opus-5-5`; a revisão final usa o modelo disponível na sessão.

## 10. Pendências e limitações

- Não executar notebooks, scripts, modelos, binários ou dependências externas é uma restrição intencional, não funcionalidade ausente simulada.
- Não há treinamento arbitrário de ML nem avaliação de generalização; o avaliador compara colunas de predição existentes em CSV.
- Downloads não são extraídos automaticamente. Artefatos compactados/executáveis permanecem opacos.
- Autenticação real, Windows físico e Android permanecem não validados; Android é explicitamente não suportado.
- A evolução completa com modelo e Docker não foi executada. A inclusão de evidência e a preservação dos três gates foram testadas com injeções/mocks.
- A comparação real usa colunas ilustrativas e não deve fundamentar sozinha uma alteração de código.
- A asserção existente do smoke contém o total atual de 147 testes e precisa ser atualizada quando a suíte crescer.

## 11. Comparação entre original e cópia modificada

| Aspecto | Original `a455392` | Cópia isolada |
|---|---|---|
| Integração Kaggle | Ausente | Pesquisa, download, experimentos e relatórios implementados |
| Testes raiz | 95/95 | 147/147 |
| Arquivos críticos | 22 | 33 |
| Dependências npm | Inalteradas | Nenhuma adicionada |
| Evolução | `evoluir <objetivo>` | Também `evoluir --pesquisa <id> <objetivo>` |
| Autodesenvolvimento | Gates existentes | Mesmos gates; módulo Kaggle protegido contra autoalteração |
| Credenciais | Sem módulo Kaggle | Delegadas à CLI oficial, sem tokens em prompts/logs |
| Execução externa | Fluxo supervisionado existente | Nenhuma execução de conteúdo Kaggle adicionada |
| Compatibilidade | Linux/Windows Node; Linux ARM64 SEA | Linux ARM64 validado; demais limites documentados |

O diff rastreado possui 11 arquivos modificados, com 183 inserções e 15 remoções, além dos novos módulos, testes e documentos listados acima. A `main` permanece no commit `a455392`; não houve commit, merge, push, release ou publicação local no projeto original.

## 12. Revisão final independente

A revisão independente do working tree completo não encontrou problemas críticos e apontou cinco problemas importantes. Todos foram corrigidos com regressões RED→GREEN:

1. Relatórios de artefato agora revalidam conteúdo/path antes da geração e também quando a evidência é carregada; mutação posterior invalida a evidência.
2. Relatórios de avaliação agora incluem experimento completo, colunas, limiar, ID e SHA-256 do artefato, com nova revalidação real do experimento público.
3. A sanitização agora cobre `api_key`/`api-key`, `=`, `:`, JSON e mixed case, inclusive sem credenciais conhecidas no ambiente.
4. A CLI recebeu tokenizer determinístico com suporte a aspas e erro para aspas não terminadas; arquivos e colunas com espaços foram testados.
5. `src/development/proposal.ts` foi adicionado ao manifesto; o total final é 33 arquivos críticos.

Após as correções: **147/147 testes**, selftest 147/147, QA aprovado, TypeScript aprovado, Cloud 6/6 e smoke Linux ARM64 aprovado.

### Menores deferidos

- `KAGGLE_CONFIG_DIR` é propagado à CLI, mas a detecção local de credenciais ainda não procura arquivos nesse diretório customizado.
- Falhas de `lstat` diferentes de `ENOENT` na inspeção de arquivos de credenciais ainda podem produzir erro de sistema não normalizado.
- O smoke mantém o padrão preexistente de total de testes literal, agora 147; crescer a suíte exige atualizar essa asserção.

O item menor sobre ausência do relatório final foi resolvido pela criação deste documento após a leitura do revisor. Treinamento arbitrário/execução de notebooks, comportamento real Windows/Android e disponibilidade futura do serviço Kaggle ficaram fora do julgamento estático, pelos limites já documentados.

---

**Estado de publicação:** trabalho mantido somente no worktree. Nenhuma integração na `main`, commit, push ou publicação remota foi realizada. Após a entrega, aguardar aprovação humana.
