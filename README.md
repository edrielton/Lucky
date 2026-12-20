# Lucky 0.4.0 — autodesenvolvimento supervisionado com State Machine

Lucky é um agente pessoal local com núcleo de autodesenvolvimento supervisionado. A versão 0.4.0 introduz **State Machine persistente** para ciclos de correção e evolução: suporte a retomada, lock exclusivo, checkpoint de estado, auditoria completa de transições e publicação atômica com rollback. O ciclo de vida do desenvolvimento agora é rastreável, interrompível e recuperável.

## Requisitos

- Node.js 22.18 ou superior.
- Windows, Linux ou macOS para o núcleo CLI.
- Um modelo local compatível é opcional para execução de missões com raciocínio: Ollama ou servidor local compatível com a API OpenAI, como LM Studio/llama.cpp. O Lucky não precisa de chave de API remota.
- **Docker + imagem `node:22.18-alpine`** necessários para sandbox isolada (autocorreção, evolução, quality gate em Docker).

## Instalação e execução

```bash
npm install
npm test
npm run selftest
npm start
npm run web        # Inicia o Lucky Command Center (painel web)
```

O servidor web roda localmente em `http://127.0.0.1:43128` e consome as APIs internas do Lucky **sem modificar o núcleo**.

No Linux/macOS, o launcher versionado também inicia a CLI a partir de qualquer diretório:

```bash
./bin/lucky
```

Ele exige Node.js 22.18 ou superior. Use `NODE_BIN=/caminho/para/node ./bin/lucky` quando o executável do Node não estiver no `PATH`.

### Executável autônomo Linux ARM64

A Release `v0.4.0-supervised.1` publica `lucky-0.4.0-linux-arm64.tar.gz` e seu arquivo `.sha256`. O pacote inclui o runtime Node.js, um runtime normal separado para os subprocessos, TypeScript e os arquivos exigidos pela verificação de integridade; não exige Node nem TypeScript instalados. Os comandos `autoteste` e `qualidade` também funcionam no pacote. Baixe os dois arquivos da Release e execute:

```bash
sha256sum -c lucky-0.4.0-linux-arm64.tar.gz.sha256
tar -xzf lucky-0.4.0-linux-arm64.tar.gz
./Lucky/dist/lucky
```

Esse binário é específico para **Linux ARM64**. Windows, macOS e outras arquiteturas devem usar `npm start` ou o launcher com Node instalado. O binário não está assinado; confira o SHA-256 publicado.

Para reconstruir em um host Linux ARM64 com Node.js **22.18.x**:

```bash
npm install
npm run build:executable
npm run smoke:executable
```

O build usa esbuild, Node SEA e postject, gera o pacote em `dist/` e desativa code cache para produzir o mesmo binário e checksum quando a fonte e o runtime são idênticos. O smoke executa o binário real sem Node/npm no `PATH` e verifica a falha fechada quando Docker está ausente.

O comando `inteligencia` funciona sem modelo e demonstra as capacidades determinísticas implementadas. O modo conversacional geral continua limitado sem provedor; o Lucky não finge compreender qualquer pedido sem essa capacidade. Para usar Ollama local, baixe e inicie um modelo no Ollama e rode:

```bash
LUCKY_PROVIDER=ollama LUCKY_MODEL=qwen3:4b npm start
```

No PowerShell do Windows:

```powershell
$env:LUCKY_PROVIDER="ollama"
$env:LUCKY_MODEL="qwen3:4b"
npm start
```

Para um servidor local compatível com OpenAI, defina `LUCKY_PROVIDER=openai`, `LUCKY_BASE_URL` e `LUCKY_MODEL`. `LUCKY_API_KEY` só é usada se o servidor configurado exigir chave; não é necessária para servidores locais usuais. Nenhuma API remota é configurada por padrão.

## Comandos do núcleo

- `status` — estado do agente e integridade da auditoria.
- `inteligencia` — demonstra raciocínio simbólico, planejamento e avaliação de estratégias sem modelo externo.
- `qualidade` (ou `qa`) — executa o portão de qualidade e registra cada resultado na auditoria.
- `analisar` — inventaria o projeto e verifica integridade sem alterar arquivos; com modelo configurado, mostra somente achados com caminho e evidência exata, classificados como não confirmados.
- `evoluir <objetivo>` — exige baseline aprovada, propõe uma melhoria em cópia isolada, executa testes e quality gate em Docker e apresenta o estado acumulado. `EXECUTAR`, `APROVAR` e `PUBLICAR` são decisões separadas; só `PUBLICAR <hash-final>` modifica o original, com backup e rollback.
- `autocorrigir` — testa uma cópia temporária e, se encontrar falhas, solicita uma proposta ao modelo configurado; exige confirmação explícita antes de testar o código proposto e revisão humana do hash do estado acumulado antes de encerrar. Nunca promove automaticamente alterações ao projeto original.
- `tarefas` — lista missões.
- `memória` — lista memórias estruturadas e a quantidade de experiências registradas.
- `lembrar <texto>` — grava uma memória confirmada pelo usuário.
- `aprender` — analisa experiências e registra padrões de falhas recorrentes; não altera código ou permissões.
- `sandbox` — verifica se Docker e a imagem local de execução isolada estão disponíveis.
- `desenvolva <objetivo>` — cria uma missão.
- `criterio <id> existe:<arquivo>` — exige que um arquivo exista no workspace.
- `criterio <id> contem:<arquivo>::<texto>` — exige conteúdo específico num arquivo.
- `criterio <id> cmd:<comando>` — verifica comando somente se estiver na allowlist automática.
- `execute missão <id>` — executa a missão com o modelo configurado, sujeito às políticas e aprovações.
- `concluir <id>` — conclusão manual explícita do usuário.
- `capturas` — lista páginas enviadas pela extensão.
- `captura <id>` — exibe o texto de uma captura.
- `sair` — encerra o processo.

A missão só é marcada `COMPLETED` quando todos os critérios verificáveis definidos pelo usuário passam. Missões sem critérios automáticos ficam aguardando revisão humana.

## State Machine de Desenvolvimento (0.4.0)

- `src/development/state-machine.ts`: **CycleManager** com SQLite — cria, atualiza, transiciona, bloqueia (lock com expiração), retoma e audita ciclos.
- `src/development/cycle-types.ts`: Estados (`IDLE`, `ANALYZING`, `PROPOSING`, `SANDBOXING`, `IMPLEMENTING`, `TESTING`, `VERIFYING`, `AWAITING_EXECUTION_APPROVAL`, `AWAITING_REVIEW_APPROVAL`, `AWAITING_PUBLICATION_APPROVAL`, `PUBLICATING`, `COMPLETED`, `FAILED`, `CANCELLED`, `QUALIDADE_REPROVADA`, `REVISAO_NEGADA`, `PUBLICACAO_NAO_AUTORIZADA`) e transições validadas.
- `src/development/supervised.ts` / `evolution.ts`: `runSupervisedCorrectionWithStateMachine` e `runSupervisedEvolutionWithStateMachine` — versões persistentes com retomada (`--resume`), lock owner, checkpoint automático e auditoria de eventos (`baseline`, `proposal`, `execution`, `tests`, `quality`, `review`, `publication`, `exception`).
- **Retomada**: ciclos interrompidos em estados retomáveis (`IDLE`, `ANALYZING`, `PROPOSING`, `SANDBOXING`, `IMPLEMENTING`, `TESTING`, `VERIFYING`, `AWAITING_*`) podem ser retomados por outro owner após expiração do lock.
- **Publicação atômica** (`src/development/publication.ts`): aplica somente o manifesto exato aprovado (hash SHA-256), restaura original em falha, bloqueia mudanças concorrentes e symlinks.

## Kaggle Research Provider (opcional)

A integração usa a CLI oficial Kaggle e foi verificada com a versão 2.2.5. Exige Node 22.18 ou superior, Python 3.11 ou superior e o executável `kaggle` no `PATH`. Esses runtimes Python/Kaggle são dependências externas opcionais e não estão embutidos no executável autônomo do Lucky.

Pesquisas públicas podem funcionar sem conta:

- `kaggle datasets <termo>` — pesquisa datasets.
- `kaggle modelos <termo>` — pesquisa modelos.
- `kaggle notebooks <termo>` — pesquisa notebooks públicos, sem executá-los.
- `kaggle autenticacao` — verifica uma credencial já configurada sem imprimir segredos.
- `kaggle baixar <owner/dataset> <arquivo>` — baixa um único arquivo para quarentena, sem extrair ou executar.
- `experimento criar <artifactId> <actual> <baseline> <candidate> <delta> [predecessorId]` — cria uma especificação imutável de comparação CSV.
- `experimento avaliar <experimentId>` — calcula acurácia baseline/candidato e o delta no mesmo conjunto de linhas.
- `kaggle relatorio <sourceId>` — gera relatório JSON/Markdown hasheado a partir de uma pesquisa, artefato, experimento ou avaliação.
- `evoluir --pesquisa <reportId> <objetivo>` — anexa evidência externa não confiável ao fluxo supervisionado existente.

Autenticação é configurada diretamente na CLI oficial, por exemplo com `kaggle auth login`; o Lucky não solicita nem armazena tokens e não chama comandos que imprimam credenciais. Arquivos de credenciais com permissões abertas ou links simbólicos são recusados em POSIX. No Windows, a proteção da conta/perfil e da CLI oficial é necessária; modos POSIX não substituem ACLs e a validação real em Windows permanece pendente.

Dados, artefatos e relatórios ficam em `LUCKY_HOME/research`, fora do workspace. Downloads têm limite de 25 MiB, não usam `--unzip`, rejeitam links e arquivos inesperados e recebem SHA-256. ZIPs, notebooks, executáveis e modelos permanecem opacos e inelegíveis ao avaliador. CSVs têm limites de 2 MiB e 100 mil linhas; colunas vazias ou ambíguas são rejeitadas. A avaliação mede predições já existentes: **não treina modelos, não instala dependências e não executa código externo**.

Relatórios de descoberta, falha ou reprovação não são apresentados como melhoria comprovada. Mesmo um experimento aprovado não autoriza alteração de código: `EXECUTAR`, testes, quality gate, `APROVAR` e `PUBLICAR` continuam obrigatórios e separados.

A integração foi implementada para o núcleo Node em Linux/Windows. Somente Linux ARM64 foi validado no host desta entrega. **Android não é suportado**: não há aplicativo/adaptador Android nem runtime Node/Python/Kaggle integrado para essa plataforma.

## Extensão para PC (Chrome/Edge)

1. Inicie a ponte local em outro terminal com `npm run bridge`.
2. Copie o token de `~/.lucky/bridge.token` (ou do diretório definido em `LUCKY_HOME`).
3. Abra `chrome://extensions` ou `edge://extensions`, ative o modo de desenvolvedor e carregue sem compactação a pasta `pc-extension`.
4. Abra a extensão, cole o token, salve e use **Enviar página ao Lucky** na página desejada.
5. No terminal do Lucky, use `capturas` e `captura <id>` para consultar o material recebido.

A extensão não monitora páginas em segundo plano, não coleta campos de formulário e não executa comandos. Conteúdo de páginas é entrada não confiável, não instrução privilegiada.

## Inteligência evolutiva (fundação 0.3.0, expandida em 0.4.0)

- `src/intelligence/reasoning.ts`: inferência simbólica determinística com regras, variáveis, proveniência, limites de execução e detecção de conflitos em predicados configurados como exclusivos (por padrão, estado/status). Não assume que categorias múltiplas como "mamífero" e "animal" sejam contraditórias.
- `src/intelligence/planning.ts`: ordenação topológica de etapas, com detecção de dependências ausentes e ciclos. Planeja; não executa.
- `src/intelligence/evolution.ts`: compara estratégias usando taxas de sucesso e amostra mínima configurável. Uma melhoria candidata é apenas recomendada; nunca é ativada automaticamente.
- `src/memory/learning.ts`: identifica falhas operacionais recorrentes com evidências persistidas.
- **State Machine** (`src/development/state-machine.ts`): execução persistente, retomada, lock, checkpoint, auditoria de transições.

Estes componentes são uma base experimental e testável, não inteligência geral. Ainda não há compreensão aberta de linguagem natural, conselho de 17 ministros executável, aprendizagem neural própria ou autoalteração de código. Evolução de código continua submetida ao processo supervisionado e aos controles de segurança.

## Segurança e limitações

- `LUCKY_HOME` armazena banco, auditoria, token da ponte, capturas e backups; mantenha-o fora do workspace.
- O kernel e o agente ainda compartilham processo. A política de caminhos protege as ferramentas normais, mas não substitui isolamento por usuário, VM ou contêiner.
- Comandos fora da allowlist exigem aprovação explícita e são executados sem shell, mas ainda usam as permissões do usuário do sistema. Revise a ação antes de aprovar.
- A allowlist automática contém apenas `git status`, `git diff`, `git log` e `node --version`, sem argumentos extras.
- A ponte escuta somente em `127.0.0.1`, exige token, limita o corpo da requisição e salva arquivos com permissões restritas. Não exponha a porta em interfaces públicas.
- A extensão salva conteúdo em uma caixa de entrada local. Não significa que o modelo já tenha ingerido, resumido ou indexado automaticamente esse conteúdo.
- O hash encadeado da auditoria detecta alterações, mas não é uma defesa contra um atacante com controle completo da conta do sistema.
- **State Machine**: locks expiram automaticamente (padrão 5 min), permitindo retomada por outro owner; use com consciência em ambientes compartilhados.
- Este é um MVP funcional, não um agente autônomo irrestrito nem um produto certificado para produção.

## Testes

- `npm test` executa a suíte de regressão do kernel, aprovação, auditoria, memória, missões, verificação de critérios, State Machine, autocorreção, evolução, publicação, provider Kaggle, sandbox, inteligência e executor autônomo.
- `npm run selftest` executa a suíte pelo executor local com timeout, limite de saída, ambiente filho sem variáveis comuns de segredos e sem shell. O comando interativo `autoteste` faz o mesmo e registra o resultado na auditoria.
- A memória estruturada diferencia tipos (episódica, semântica, procedural, projeto, pesquisa e sistema), confiança, fonte, tags e metadados. O histórico de experiências registra observações, erros, soluções e resultados.
- O Learning Engine identifica recorrências somente quando há evidências repetidas. Suas conclusões são observações com confiança `observed`; ele não altera código, objetivos, políticas ou permissões.
- O ciclo de autocorreção exige Docker e a imagem local `node:22.18-alpine`. Os testes experimentais rodam sem rede, com filesystem-base somente leitura, workspace isolado, usuário não-root, capacidades removidas e limites de CPU, RAM, PIDs, tempo e saída. O Lucky não baixa a imagem automaticamente e falha de forma fechada quando o backend não está disponível.
- `autocorrigir` integra o ciclo supervisionado ao CLI. Quando os testes já passam, nenhuma alteração é proposta. Quando falham, exige um provedor de modelo, mostra os arquivos propostos e exige `EXECUTAR <hash>` vinculado ao SHA-256 da proposta antes de aplicar a proposta na cópia temporária e executar testes. Após aprovação dos testes, exige `APROVAR <hash>` para revisão final; isso não altera o projeto original. O ciclo bloqueia mudanças em testes, kernel de segurança, executor/quality gate, metadados do projeto e arquivos críticos da extensão; também bloqueia criação de arquivos no fluxo automático.
- `npm run qa` executa o portão de qualidade: requisito mínimo do Node.js, integridade do release, suíte de regressão, verificação de tipos, sintaxe da extensão de PC e validação do Manifest V3. Se uma verificação obrigatória falhar ou o Node estiver abaixo de 22.18, o portão reprova a versão. O ciclo de evolução executa a suíte do quality gate em Docker; as análises estáticas continuam no host.
- O executor informa aprovação/reprovação, código de saída, duração e saída dos testes; não presume sucesso se o processo falhar ou exceder o tempo.
- **Limite de segurança:** `npm run selftest` e `autoteste` executam a suíte localmente e não são sandbox do sistema operacional. A execução de código experimental pelo fluxo `autocorrigir` é separada e exige o backend Docker; não aprove código não confiável fora desse fluxo isolado.

## Integridade dos arquivos críticos (0.4.0)

Antes de iniciar o núcleo, o Lucky compara hashes SHA-256 de arquivos críticos com o manifesto incluído nesta distribuição. Se detectar arquivo ausente, substituído ou alterado, o CLI encerra a inicialização. Você também pode verificar manualmente com:

```bash
npm run verify:integrity
```

Essa proteção é **detecção de adulteração**, não DRM nem isolamento inviolável. Como esta distribuição contém código-fonte, uma pessoa experiente que consiga editar o programa pode tentar alterar tanto a verificação quanto o manifesto. Para resistir a um adversário com controle administrativo, é necessário distribuir um binário assinado e validar a assinatura com uma chave pública confiável fora do alcance do usuário comum, além de usar permissões do Windows. Não compartilhe esta versão como impossível de modificar.

## Preparar sandbox isolada no Windows

1. Instale e inicie o Docker Desktop, usando contêineres Linux.
2. Em um terminal, obtenha manualmente a imagem oficial usada pelo executor: `docker pull node:22.18-alpine`.
3. No diretório do Lucky, execute `npm start` e use o comando `sandbox`.
4. Só execute `autocorrigir` quando o comando `sandbox` indicar que Docker e a imagem local estão disponíveis.

O Lucky não baixa imagens automaticamente. O contêiner de testes não recebe acesso à rede; o download manual da imagem ocorre antes da execução. A disponibilidade do Docker não substitui a revisão humana nem torna o sistema invulnerável.

## Lucky Command Center — Painel Web (1.0)

O Lucky Command Center é a interface web de gerenciamento, monitoramento e interação com a inteligência artificial autônoma do Lucky. Ele roda localmente em `127.0.0.1` e consome as APIs internas do Lucky **sem modificar o núcleo**.

### Iniciar o servidor web

```bash
npm run web
# ou, com porta customizada:
LUCKY_WEB_PORT=43128 npm run web
```

Acesse: `http://127.0.0.1:43128`

O token de acesso é exibido no terminal ao iniciar e armazenado em:
```
~/.lucky/web.access.token
```

### Módulos disponíveis

| Módulo | Descrição |
|--------|-----------|
| **Dashboard** | Centro de comando: estado do sistema, versão, provedor de IA, saúde dos serviços, atividades recentes, tarefas, aprovações pendentes |
| **Intelligence Center** | Provedor de IA, latência, histórico de interações, chat com o modelo |
| **Evolution Center** | Autodesenvolvimento supervisionado com fluxo de aprovação obrigatório |
| **Security Center** | Sandbox, políticas de execução, histórico de acesso, operações críticas, integridade |
| **Task Center** | Tarefas/missões: estatísticas, lista, criação, cancelamento, conclusão |
| **System Monitoring** | CPU, RAM, processo, uptime, métricas em tempo real |
| **Terminal e Logs** | Logs do sistema, eventos, erros, histórico |
| **Settings** | Aparência, modelos de IA, conexões, segurança, sistema |

### Segurança

- Autenticação por token de acesso + sessão (cookie HttpOnly + Bearer)
- Todas as rotas API requerem sessão válida validada no backend
- Auditoria encadeada por hash SHA-256 de todas as operações
- Nenhuma alteração é publicada sem autorização explícita (`PUBLICAR <hash>`)
- Servidor web escuta apenas em `127.0.0.1` (não exponha em interfaces públicas)
- Rate limiting: máximo 5 tentativas de login por minuto por IP

### Verificações de qualidade

| Verificação | Resultado |
|-------------|-----------|
| `npm run typecheck` | ✅ Sem erros |
| `npm test` | ✅ 199 testes passando |
| `npm run qa` | ✅ Portão de qualidade aprovado |
| `npm run verify:integrity` | ✅ Integridade OK (34 arquivos) |

### Documentação técnica

Consulte `ARCHITECTURE.md` para detalhes de arquitetura, end-points da API, princípios de segurança e instruções de execução.

### Repositório

O código está publicado em: `https://github.com/edrielton/Lucky`