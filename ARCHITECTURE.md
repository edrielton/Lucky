# Lucky Command Center — Arquitetura

## Visão Geral

O Lucky Command Center é o painel web de gerenciamento, monitoramento e interação com a inteligência artificial autônoma do Lucky. Ele é uma camada de interface que consome as APIs internas existentes do Lucky **sem modificar o núcleo**, seguindo o princípio de separação clara entre frontend, backend e lógica central.

## Princípios de Design

1. **Integração real, sem simulação**: Todos os dados exibidos têm origem verificável nas APIs internas do Lucky (banco SQLite, auditoria encadeada por hash, CycleManager, Store, provedores de modelo, etc.).
2. **Segurança no backend**: Autenticação, autorização e auditoria são aplicadas no backend. O frontend nunca contém lógica crítica de segurança.
3. **Sem dependências desnecessárias**: O servidor web usa apenas módulos nativos do Node.js (http, fs, crypto, sqlite). Não há Express, Fastify ou frameworks web externos.
4. **Frontend sem build step**: A interface é vanilla JavaScript (módulos ES) + CSS custom, servida estaticamente. Não há Node.js build, Webpack, Vite ou TypeScript no frontend.
5. **Tema JARVIS**: Escuro por padrão, fundo preto-azulado, ciano elétrico como cor de destaque, glassmorphism moderado, animações suaves e tipografia moderna.

## Arquitetura Técnica

```
┌─────────────────────────────────────────────────────────────┐
│                    Frontend (Browser)                        │
│  web/index.html  •  web/css/style.css  •  web/js/*.js       │
│  - Tema JARVIS (escuro, ciano, glassmorphism)              │
│  - Comunicação via REST + SSE (tempo real)                  │
│  - Autenticação por cookie HttpOnly + Bearer token          │
└─────────────────────────────────────────────────────────────┘
                              HTTPS (localhost)
                              127.0.0.1:43128
┌─────────────────────────────────────────────────────────────┐
│                    Backend (Node.js)                         │
│  src/web/server.ts                                           │
│  - Servidor HTTP nativo (127.0.0.1 apenas)                  │
│  - API REST + SSE (Server-Sent Events)                      │
│  - Sessões em memória (TTL 4h)                              │
│  - Servidor de arquivos estáticos                            │
└─────────────────────────────────────────────────────────────┘
                              Importa (sem modificar)
┌─────────────────────────────────────────────────────────────┐
│                 Núcleo Lucky (existente)                     │
│  src/db.ts          •  SQLite (banco de dados)               │
│  src/kernel/audit.ts •  Auditoria encadeada por hash SHA-256 │
│  src/store.ts       •  Missões, memórias, experiências       │
│  src/model/providers.ts  •  Ollama, OpenAI-compat, Null      │
│  src/development/*   •  CycleManager, evolução, correção     │
│  src/testing/*       •  Testes, quality gate                 │
│  src/security/*      •  Integridade, sandbox, políticas      │
│  src/agent/loop.ts   •  Agente autônomo                      │
└─────────────────────────────────────────────────────────────┘
```

## Módulos do Frontend

| Módulo | View | Descrição |
|--------|------|-----------|
| Dashboard | `#dashboard` | Centro de comando: estado do sistema, versão, provedor de IA, saúde dos serviços, CPU/RAM, atividades recentes, tarefas, aprovações pendentes |
| Intelligence Center | `#intelligence` | Provedor de IA, latência, histórico de interações, chat com o modelo |
| Evolution Center | `#evolution` | Ciclos de autodesenvolvimento supervisionado, fluxo de aprovação, regras obrigatórias |
| Security Center | `#security` | Sandbox, políticas de execução, histórico de acesso, operações críticas, integridade |
| Task Center | `#tasks` | Tarefas/missões: estatísticas, lista, criação, cancelamento, conclusão |
| System Monitoring | `#monitoring` | CPU, RAM, processo, uptime, métricas em tempo real |
| Terminal e Logs | `#terminal` | Logs do sistema, eventos, erros, histórico |
| Settings | `#settings` | Aparência, modelos de IA, conexões, segurança, sistema |

## Segurança

### Autenticação
- Token de acesso único gerado em `~/.lucky/web.access.token` (primeiro login)
- Sessão por cookie HttpOnly + Bearer token
- TTL de 4 horas
- Validação no backend com `timingSafeEqual`

### Autorização
- Todas as rotas API (exceto auth) requerem sessão válida
- Sessões validadas no backend a cada requisição
- SSE também requer autenticação

### Auditoria
- Todas as operações são registradas no banco SQLite com cadeia de hashes SHA-256
- Verificação de integridade da cadeia disponível via API
- Não é possível adulterar registros sem detectar quebra na cadeia

### Regras Obrigatórias (Evolution Center)
- Nenhuma alteração é publicada no sistema principal sem autorização explícita (`PUBLICAR <hash>`)
- Testes não executados não são aprovados
- Execução e revisão requerem aprovação humana separada
- Publicação é atômica com backup e rollback

## Endpoints da API

### Auth (sem sessão)
- `POST /api/v1/auth/login` — cria sessão
- `POST /api/v1/auth/logout` — encerra sessão
- `GET /api/v1/auth/session` — verifica sessão

### Sistema (requer sessão)
- `GET /api/v1/system/status` — estado geral
- `GET /api/v1/system/health` — saúde dos serviços
- `GET /api/v1/system/metrics` — CPU/RAM/processo
- `GET /api/v1/system/integrity` — integridade do release
- `GET /api/v1/system/version` — versão instalada

### Missões/Tasks
- `GET /api/v1/tasks` — lista tarefas
- `GET /api/v1/tasks/stats` — estatísticas por status
- `POST /api/v1/tasks` — cria tarefa
- `POST /api/v1/tasks/:id/cancel` — cancela
- `GET /api/v1/tasks/:id/logs` — logs da tarefa

### Ciclos/Evolution
- `GET /api/v1/cycles` — lista ciclos
- `POST /api/v1/cycles` — cria ciclo
- `POST /api/v1/cycles/:id/transition` — transiciona estado
- `POST /api/v1/cycles/:id/cancel` — cancela
- `POST /api/v1/evolution/run` — inicia evolução
- `POST /api/v1/evolution/correction` — inicia autocorreção
- `POST /api/v1/evolution/stop` — interrompe operação

### Segurança
- `GET /api/v1/security/sandbox` — capacidade da sandbox
- `GET /api/v1/security/policies` — políticas de execução
- `GET /api/v1/security/integrity` — integridade do release

### Auditoria
- `GET /api/v1/audit/entries` — entradas de auditoria
- `GET /api/v1/audit/verify` — verifica cadeia de hashes
- `GET /api/v1/audit/search` — busca por tipo/ferramenta

### Modelo/IA
- `GET /api/v1/model/provider` — provedor configurado
- `GET /api/v1/model/status` — status da conexão
- `POST /api/v1/model/chat` — chat com o modelo

### Configurações
- `GET /api/v1/settings` — todas as configurações
- `PUT /api/v1/settings/:categoria` — atualiza categoria

## Execução

```bash
# Iniciar o servidor web do Command Center
LUCKY_WEB_PORT=43128 node --experimental-strip-types --no-warnings src/web/server.ts

# Acessar: http://127.0.0.1:43128
# Token de acesso: cat ~/.lucky/web.access.token
```

## Variáveis de Ambiente

| Variável | Padrão | Descrição |
|----------|--------|-----------|
| `LUCKY_WEB_PORT` | 43128 | Porta do servidor web |
| `LUCKY_HOME` | `~/.lucky` | Diretório de dados do Lucky |
| `LUCKY_WORKSPACE` | `workspace` | Diretório de workspace |
| `LUCKY_PROVIDER` | `none` | Provedor de IA (ollama, openai, none) |
| `LUCKY_MODEL` | `qwen2.5:7b` | Modelo de IA |
| `LUCKY_BASE_URL` | — | URL base do provedor |
| `LUCKY_API_KEY` | — | Chave de API (se necessário) |
| `LUCKY_MODE` | `ask` | Modo de operação (plan, ask, auto) |

## Qualidade

- `npm run typecheck` — verificação de tipos TypeScript (sem erros)
- `npm test` — 199 testes unitários (todos passam)
- `npm run qa` — portão de qualidade (aprovado)
- `npm run verify:integrity` — verificação de integridade do release (OK)
