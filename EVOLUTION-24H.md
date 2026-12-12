# Lucky — Evolução Contínua 24h

Guia para rodar o Lucky em modo de evolução supervisionada contínua num servidor próprio.

---

## 🎯 Visão Geral

### Modo Supervisionado (Padrão)
O Lucky **não roda 100% autônomo** — cada ciclo de evolução exige **3 aprovações humanas** por design de segurança:

```
┌─────────────────────────────────────────────────────────────────┐
│ CICLO DE EVOLUÇÃO (SUPERVISIONADO)                              │
├─────────────────────────────────────────────────────────────────┤
│ 1. MODELO PROPÕE patch JSON (máx 50 arquivos, 1MB cada)        │
│ 2. HUMANO: EXECUTAR <hash>  → roda testes no Docker isolado    │
│ 3. HUMANO: APROVAR <hash>   → valida testes + quality gate     │
│ 4. HUMANO: PUBLICAR <hash>  → copia para original c/ backup    │
└─────────────────────────────────────────────────────────────────┘
```

### Modo Autônomo (Fase 1 — `LUCKY_AUTO_EVOLVE=true`)
**NOVO:** Execução e revisão automáticas quando testes e quality gate passam. Publicação **SEMPRE** exige sua autorização.

```
┌─────────────────────────────────────────────────────────────────┐
│ CICLO DE EVOLUÇÃO (AUTÔNOMO - LUCKY_AUTO_EVOLVE=true)          │
├─────────────────────────────────────────────────────────────────┤
│ 1. MODELO PROPÕE patch JSON                                     │
│ 2. AUTO: EXECUTAR       → roda testes no Docker isolado        │
│ 3. AUTO: APROVAR        → se testes PASS + quality PASS        │
│ 4. HUMANO: PUBLICAR     → copia para original c/ backup        │
└─────────────────────────────────────────────────────────────────┘
```

O script `evolve-continuous.ts` **usa modo autônomo por padrão** (auto-aprova execução e revisão). Só para no gate de **PUBLICAR** onde você digita o hash.

---

## 🖥️ Pré-requisitos no Servidor

| Componente | Versão Mínima | Instalação |
|------------|---------------|------------|
| Docker | 24+ | `apt-get install docker.io` |
| Docker Compose | 2.20+ | `apt-get install docker-compose-plugin` |
| Node.js | 22.18+ | (já na imagem Docker) |
| Ollama | latest | `curl -fsSL https://ollama.ai/install.sh \| sh` |
| Modelo LLM | qwen2.5:7b | `ollama pull qwen2.5:7b` |

**Hardware recomendado:**
- CPU: 4+ cores (2 para Lucky + 2 para Ollama)
- RAM: 16GB+ (8GB para modelo 7B)
- Disco: 50GB+ (modelos + logs + sandboxes)
- ARM64 ou x86_64

---

## 🚀 Início Rápido

```bash
# 1. Clone o projeto
git clone <seu-repo> lucky
cd lucky

# 2. Configure variáveis
cp .env.example .env
# Edite .env se needed (geralmente defaults funcionam)

# 3. Suba tudo (build + Ollama + pull modelo + sandbox)
./scripts/start-evolution.sh --build

# 4. Acompanhe logs (em outro terminal)
tail -f logs/evolution/evolution-*.log
```

---

## 📁 Estrutura de Arquivos

```
lucky/
├── docker-compose.yml          # Orquestração: lucky + ollama + watchtower
├── Dockerfile                  # Imagem Lucky (SEA executable)
├── .env.example                # Template de variáveis
├── .env                        # Suas variáveis (não comitar)
├── evolution-objectives.json   # Lista de objetivos priorizados
├── scripts/
│   ├── evolve-continuous.ts    # Orquestrador principal
│   └── start-evolution.sh      # Wrapper de inicialização
├── logs/
│   └── evolution/              # Logs por ciclo + master.log
├── workspace/                  # Workspace do agente (missões, arquivos)
└── .lucky/                     # Home do Lucky (SQLite, backups, research)
    ├── lucky.db
    ├── backups/
    ├── research/
    └── inbox/
```

---

## ⚙️ Configuração (.env)

```bash
# Obrigatórios para evolução
LUCKY_PROVIDER=ollama
LUCKY_MODEL=qwen2.5:7b
LUCKY_BASE_URL=http://ollama:11434

# Diretórios (ajuste se needed)
LUCKY_WORKSPACE=/workspace
LUCKY_HOME=/home/lucky/.lucky

# Modo: ask = pede aprovação (recomendado)
LUCKY_MODE=ask

# Evolução Autônoma (Fase 1)
# true = execução e revisão automáticas; false = supervisionado (padrão)
# PUBLICAÇÃO SEMPRE exige sua autorização
LUCKY_AUTO_EVOLVE=true
```

---

## 🎯 Objetivos de Evolução (evolution-objectives.json)

```json
{
  "objectives": [
    {
      "id": "perf-reasoning-cache",
      "objective": "Adicionar cache no motor de inferência simbólica...",
      "priority": 100,
      "tags": ["performance", "reasoning"],
      "researchEvidenceId": "uuid-opcional"
    }
  ],
  "settings": {
    "maxAttemptsPerCycle": 3,
    "timeoutMs": 300000,
    "delayBetweenCyclesMs": 30000,
    "stopOnFailure": false
  }
}
```

- **priority**: maior = executa primeiro
- **researchEvidenceId**: opcional, anexa relatório Kaggle como evidência não-confiável
- **settings**: aplicam-se a todos os ciclos

---

## 🔄 Comandos Principais

### Iniciar (foreground)
```bash
./scripts/start-evolution.sh
```

### Iniciar (background/detached)
```bash
./scripts/start-evolution.sh --detached
# Logs em: logs/evolution/evolution-YYYYMMDD-HHMMSS.log
# PID em: logs/evolution/evolution.pid
```

### Retomar onde parou
```bash
./scripts/start-evolution.sh --resume
```

### Limitar ciclos
```bash
./scripts/start-evolution.sh --max-cycles 5 --delay 60000
```

### Com auto-update de imagens
```bash
./scripts/start-evolution.sh --auto-update
```

### Parar (se detached)
```bash
kill $(cat logs/evolution/evolution.pid)
docker compose down
```

---

## 📊 Monitoramento

### Logs por ciclo
```bash
ls logs/evolution/
# cycle-0001-perf-reasoning-cache.json
# cycle-0002-planning-memoization.json
# evolution-master.log
```

### Master log (resumo)
```bash
tail -f logs/evolution/evolution-master.log
# CYCLE 1 START objective=perf-reasoning-cache
# CYCLE 1 EVENT type=proposal attempt=1 approved=true
# CYCLE 1 EXECUTAR authorized=true hash=abc123...
# CYCLE 1 APROVAR authorized=true hash=def456...
# CYCLE 1 PUBLICAR authorized=true hash=def456...
# CYCLE 1 END status=completed attempts=1 finalHash=def456...
```

### Status do container
```bash
docker compose ps
docker compose logs -f lucky
docker compose logs -f ollama
```

### Métricas Docker
```bash
docker stats lucky-core lucky-ollama
```

---

## 🛡️ Segurança & Isolamento

| Camada | Implementação |
|--------|---------------|
| **Sandbox execução** | Docker `--network none --read-only --cpus=1 --memory=512m --pids-limit=64 --user=1000:1000` |
| **Workspace** | Bind mount read-write apenas em `/workspace` |
| **Credenciais** | Nunca em env/args/logs; filtradas no subprocesso |
| **Auditoria** | Cadeia SHA-256 append-only em SQLite |
| **Integridade** | Verificação de hashes de release na inicialização |
| **Autoalteração** | Arquivos protegidos: kernel, security, testing, kaggle module |

---

## ⚠️ Limitações Conhecidas

1. **Requer presença humana** nos 3 gates por ciclo
2. **Docker-in-Docker** necessário (monta `/var/run/docker.sock`)
3. **Modelo 7B precisa ~8GB RAM** disponível para Ollama
4. **Sem rede no sandbox** — não baixa dependências durante testes
5. **ARM64 validado**; x86_64 deve funcionar mas não testado
6. **Não faz commit/push** — publicação é só local com backup

---

## 🔧 Troubleshooting

### "Sandbox indisponível"
```bash
docker pull node:22.18-alpine
# Verifica se Docker daemon roda
docker ps
```

### "Ollama não responde"
```bash
docker compose logs ollama
# Aguarda healthcheck (pode levar 30s na primeira vez)
```

### "Modelo não encontrado"
```bash
docker compose exec ollama ollama pull qwen2.5:7b
```

### "LUCKY_HOME dentro do workspace"
```bash
# No .env, garanta paths diferentes:
LUCKY_WORKSPACE=/workspace
LUCKY_HOME=/home/lucky/.lucky  # FORA do workspace
```

### Permissão negada em Docker socket
```bash
# No host, ajuste grupo docker:
sudo usermod -aG docker $USER
# Re-login necessário
```

### Evolução travada em gate
- Verifique se está digitando o hash **exato** mostrado (12 primeiros chars)
- `EXECUTAR abc123def456` — copia/cola do terminal
- Timeout: não há; aguarda input indefinidamente

---

## 📈 Exemplo de Sessão 24h

```bash
# Terminal 1: Inicia
./scripts/start-evolution.sh --build --detached

# Terminal 2: Monitora
watch -n 5 'docker compose ps; echo "---"; tail -20 logs/evolution/evolution-master.log'

# Terminal 3: Quando parar em gate (a cada ~10-15 min)
# Você vê no log:
#   Para executar exatamente esta proposta, digite EXECUTAR abc123def456:
# Digita no terminal onde o evolve-continuous.ts roda (ou no docker exec -it)
```

---

## 🤝 Próximos Passos (Roadmap)

- [ ] Modo `--dry-run` que só gera propostas e salva (sem executar)
- [ ] Webhook/notify para alertar quando precisa de aprovação
- [ ] Dashboard web simples para ver status ciclos
- [ ] Suporte a múltiplos modelos (fallback)
- [ ] Métricas Prometheus/Grafana

---

## 📞 Suporte

- Issues: GitHub do projeto
- Logs: `logs/evolution/evolution-master.log` + `docker compose logs lucky`
- Debug: `docker compose exec lucky node --experimental-strip-types scripts/evolve-continuous.ts --help`