# 🎯 Lucky 0.4.0 — Autodesenvolvimento Supervisionado com State Machine

<p align="center">
  <b>Núcleo local com raciocínio simbólico, planejamento, aprendizagem auditável e evolução supervisionada</b>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Node.js-22.18+-green?style=for-the-badge&logo=node.js" alt="Node.js"/>
  <img src="https://img.shields.io/badge/TypeScript-5.8-blue?style=for-the-badge&logo=typescript" alt="TypeScript"/>
  <img src="https://img.shields.io/badge/Coq-8.20.1-purple?style=for-the-badge" alt="Coq"/>
  <img src="https://img.shields.io/badge/Tests-199%20passing-brightgreen?style=for-the-badge" alt="Tests"/>
  <img src="https://img.shields.io/badge/Quality%20Gate-APPROVED-green?style=for-the-badge" alt="QA"/>
  <img src="https://img.shields.io/badge/Integrity-OK-blue?style=for-the-badge" alt="Integrity"/>
</p>

---

## 📖 Sobre o Lucky

Lucky é um **agente pessoal local** com núcleo de autodesenvolvimento supervisionado. A versão 0.4.0 introduz **State Machine persistente** para ciclos de correção e evolução: suporte a retomada, lock exclusivo, checkpoint de estado, auditoria completa de transições e publicação atômica com rollback. O ciclo de vida do desenvolvimento agora é rastreável, interrompível e recuperável.

### 🚀 Começando Rápido

```bash
# 1. Instale dependências
npm install

# 2. Execute os testes (199 testes)
npm test

# 3. Execute o autoteste
npm run selftest

# 4. Inicie o núcleo CLI
npm start

# 5. Inicie o Command Center (painel web)
npm run web
```

> 💡 **Dica:** No Linux/macOS, também pode usar o launcher versionado: `./bin/lucky`

---

## 🖥️ Lucky Command Center — Painel Web (1.0)

O **Lucky Command Center** é a interface web de gerenciamento, monitoramento e interação com a inteligência artificial autônoma do Lucky. Ele roda localmente em `127.0.0.1` e consome as APIs internas do Lucky **sem modificar o núcleo**.

### 🎨 Identidade Visual

- 🌙 **Tema escuro** como padrão (fundo preto-azulado)
- ⚡ **Ciano elétrico** como cor de destaque
- 🪟 **Glassmorphism** moderado com elementos translúcidos
- ✨ **Animações suaves** e funcionais
- 📱 **Layout responsivo** (desktop, tablet e celular)
- 🎯 Tipografia moderna e ícones consistentes

### 🚀 Iniciar o Servidor Web

```bash
npm run web
# ou, com porta customizada:
LUCKY_WEB_PORT=43128 npm run web
```

Acesse: **`http://127.0.0.1:43128`**

O token de acesso é exibido no terminal ao iniciar e armazenado em:
```
~/.lucky/web.access.token
```

### 📋 Módulos Disponíveis

| Módulo | Ícone | Descrição |
|--------|-------|-----------|
| **Dashboard** | 📊 | Centro de comando: estado do sistema, versão, provedor de IA, saúde dos serviços, atividades recentes |
| **Intelligence Center** | 🧠 | Provedor de IA, latência, histórico de interações, chat com o modelo |
| **Evolution Center** | 🔄 | Autodesenvolvimento supervisionado com fluxo de aprovação obrigatório |
| **Security Center** | 🛡️ | Sandbox, políticas de execução, histórico de acesso, integridade |
| **Task Center** | ✅ | Tarefas/missões: estatísticas, lista, criação, cancelamento, conclusão |
| **System Monitoring** | 📈 | CPU, RAM, processo, uptime, métricas em tempo real |
| **Terminal e Logs** | 💻 | Logs do sistema, eventos, erros, histórico |
| **Settings** | ⚙️ | Aparência, modelos de IA, conexões, segurança, sistema |

### 🔒 Segurança

- 🔑 Autenticação por token de acesso + sessão (cookie HttpOnly + Bearer)
- 🛡️ Todas as rotas API requerem sessão válida validada no backend
- 📋 Auditoria encadeada por hash SHA-256 de todas as operações
- 🚫 Nenhuma alteração é publicada sem autorização explícita (`PUBLICAR <hash>`)
- 🏠 Servidor web escuta apenas em `127.0.0.1` (não exponha em interfaces públicas)
- ⏱️ Rate limiting: máximo 5 tentativas de login por minuto por IP

---

## 📦 Instalação e Requisitos

| Requisito | Versão | Notas |
|-----------|--------|-------|
| Node.js | >= 22.18 | Obrigatório |
| Docker | node:22.18-alpine | Para sandbox isolada (opcional) |
| Ollama / OpenAI | Local | Para modelo de IA (opcional) |

### Sistemas Suportados

- ✅ Windows
- ✅ Linux
- ✅ macOS

---

## 🔧 Comandos do Núcleo

| Comando | Descrição |
|---------|-----------|
| `status` | Estado do agente e integridade da auditoria |
| `inteligencia` | Demonstra raciocínio simbólico e planejamento |
| `qualidade` / `qa` | Executa o portão de qualidade |
| `analisar` | Inventaria o projeto e verifica integridade |
| `evoluir <objetivo>` | Autodesenvolvimento supervisionado |
| `autocorrigir` | Autocorreção de testes em sandbox |
| `tarefas` | Lista missões |
| `memória` | Lista memórias estruturadas |
| `lembrar <texto>` | Grava uma memória confirmada |
| `aprender` | Analisa padrões de falhas recorrentes |
| `sandbox` | Verifica disponibilidade do Docker |
| `desenvolva <objetivo>` | Cria uma missão |
| `execute missão <id>` | Executa a missão com o modelo |
| `concluir <id>` | Conclusão manual da missão |
| `notificar <canal> <titulo> <mensagem> [destinatario]` | Envia notificação (local, e-mail, webhook ou telegram) |
| `notificacoes [limite]` | Lista notificações recentes |
| `sair` | Encerra o processo |

### 🔔 Sistema de Notificações

O Lucky dispõe de **quatro canais de notificação**:

| Canal | Descrição | Configuração |
|-------|-----------|--------------|
| **local** | Terminal + arquivo de log (`~/.lucky/notificacoes/notificacoes.log`) | `LUCKY_NOTIFICACAO_LOCAL=true` |
| **e-mail** | Via SendGrid ou modo teste (log) | `LUCKY_EMAIL_API_KEY`, `LUCKY_EMAIL_PROVEDOR`, `LUCKY_EMAIL_REMETENTE` |
| **webhook** | POST JSON para Slack/Discord/Telegram | `LUCKY_WEBHOOK_URL`, `LUCKY_WEBHOOK_TOKEN` |
| **telegram** | Bot API nativo do Telegram | `LUCKY_TELEGRAM_BOT_TOKEN`, `LUCKY_TELEGRAM_CHAT_ID` |

Use `notificar <canal> <titulo> <mensagem> [destinatario]` para enviar e `notificacoes [limite]` para listar o histórico. As notificações também são disparadas automaticamente quando uma evolução supervisionada é aprovada na revisão (prioridade alta) e publicada no projeto original (prioridade crítica).

**Rate limiting:** evita spam de notificações. Configurável via `LUCKY_NOTIFICACAO_RATE_LIMIT_MAX_POR_MINUTO` (padrão 60) e `LUCKY_NOTIFICACAO_RATE_LIMIT_JANELA_MS` (padrão 60000 ms).

**Dashboard web:** o Command Center expõe `GET /api/v1/notificacoes?limite=50` (listar) e `POST /api/v1/notificacoes` (enviar), acessíveis pelo painel web autenticado em `http://127.0.0.1:43128`.

**Token efêmero na publicação:** ao publicar uma evolução supervisionada (`PUBLICAR <hash>`), o Lucky gera um token efêmero de uso único (expira em 10 min) que deve ser informado para confirmar a publicação, adicionando uma camada de segurança inspirada em agente-isabella.

Os segredos nunca ficam hardcoded: configuráveis exclusivamente por variáveis de ambiente (`LUCKY_EMAIL_API_KEY`, `LUCKY_TELEGRAM_BOT_TOKEN`, `LUCKY_WEBHOOK_URL`, etc.).

---

## 🏗️ State Machine de Desenvolvimento (0.4.0)

- `src/development/state-machine.ts`: **CycleManager** com SQLite — cria, atualiza, transiciona, bloqueia, retoma e audita ciclos
- `src/development/cycle-types.ts`: Estados e transições validadas
- `src/development/supervised.ts` / `evolution.ts`: Versões persistentes com retomada e auditoria
- **Publicação atômica**: aplica somente o manifesto exato aprovado (hash SHA-256), restaura original em falha

---

## 🧪 Testes e Qualidade

```bash
npm test          # 232 testes unitários
npm run selftest  # Autoteste pelo executor local
npm run qa        # Portão de qualidade completo
npm run typecheck # Verificação de tipos TypeScript
npm run verify:integrity  # Integridade do release (36 arquivos)
```

### Resultados das Verificações

| Verificação | Status | Detalhes |
|-------------|--------|----------|
| TypeScript | ✅ Passou | 0 erros de tipo |
| Testes Unitários | ✅ 232/232 | Todos passando |
| Quality Gate | ✅ Aprovado | Todas as verificações OK |
| Integridade | ✅ OK | 36 arquivos críticos verificados |
| Extensão PC | ✅ Válida | Manifest V3 correto |

---

## 🔐 Integridade dos Arquivos Críticos

Antes de iniciar o núcleo, o Lucky compara hashes SHA-256 de arquivos críticos com o manifesto incluído na distribuição. Se detectar arquivo ausente, substituído ou alterado, o CLI encerra a inicialização.

```bash
npm run verify:integrity
```

> ⚠️ Esta proteção é **detecção de adulteração**, não DRM nem isolamento inviolável.

---

## 🌐 Extensão para PC (Chrome/Edge)

1. Inicie a ponte local: `npm run bridge`
2. Copie o token de `~/.lucky/bridge.token`
3. Carregue a pasta `pc-extension` no modo desenvolvedor do navegador
4. Use **Enviar página ao Lucky** na página desejada
5. No terminal: `capturas` e `captura <id>`

---

## 🧠 Inteligência Evolutiva

- **Raciocínio simbólico determinístico** com regras e proveniência
- **Planejamento topológico** com detecção de dependências e ciclos
- **Memória estruturada** (episódica, semântica, procedural, projeto, pesquisa, sistema)
- **Learning Engine** identifica falhas recorrentes com evidências

---

## ⚠️ Segurança e Limitações

- `LUCKY_HOME` armazena banco, auditoria, token e backups — mantenha fora do workspace
- Comandos fora da allowlist exigem aprovação explícita
- A ponte escuta somente em `127.0.0.1` — **não exponha em interfaces públicas**
- Este é um MVP funcional, não um produto certificado para produção

---

## 📄 Licença e Repositório

<p align="center">
  <b>Desenvolvido com 💙 para autodesenvolvimento supervisionado</b>
</p>

<p align="center">
  <a href="https://github.com/edrielton/Lucky">
    <img src="https://img.shields.io/badge/GitHub-edrielton/Lucky-blue?style=for-the-badge&logo=github" alt="GitHub Repository"/>
  </a>
</p>

---

<sup>Lucky 0.4.0 — Última atualização: Dezembro 2026</sup>
