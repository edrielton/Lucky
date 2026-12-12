# Lucky - Dockerfile para produção
# Multi-stage: build → runtime

# =====================================================================
# STAGE 1: Build
# =====================================================================
# Cache bust: 2026-12-12-2
FROM node:22.18-alpine AS builder

WORKDIR /app

# Dependências de build
RUN apk add --no-cache python3 make g++ linux-headers

# Cache de dependências (apenas production)
COPY package*.json ./
RUN npm ci --omit=dev

# Código fonte
COPY src ./src
COPY test ./test
COPY tsconfig.json ./
COPY sea-config.json ./

# Build do executável SEA
RUN npm run build:executable

# =====================================================================
# STAGE 2: Runtime
# =====================================================================
# Cache bust: 2026-12-12-5
ARG CACHE_BUST=5
FROM node:22.18-alpine AS runtime

# Metadados
LABEL maintainer="Lucky Team"
LABEL description="Lucky - Núcleo local de autodesenvolvimento supervisionado"
LABEL version="0.3.0"

# Instala shadow para addgroup/adduser (não vem no node:alpine base)
RUN apk add --no-cache shadow

# Cache bust: 2026-12-12-6
RUN echo "cache bust 2026-12-12-6"

# Usuário não-root (UID/GID 1001 para evitar conflito com usuário 'node' da imagem base)
RUN addgroup -g 1001 -S lucky && adduser -u 1001 -S -D -G lucky lucky

# Diretórios de trabalho
WORKDIR /app

# Copia executável SEA + assets necessários
COPY --from=builder /app/dist/lucky-sea.cjs /app/lucky
COPY --from=builder /app/dist/sea-prep.blob /app/sea-prep.blob
COPY --from=builder /app/dist/release/Lucky/pc-extension /app/pc-extension

# Permissões
RUN chown -R lucky:lucky /app

# Usuário não-root
USER lucky

# Variáveis de ambiente padrão
ENV LUCKY_PROVIDER=ollama \
    LUCKY_MODEL=qwen2.5:7b \
    LUCKY_BASE_URL=http://ollama:11434 \
    LUCKY_WORKSPACE=/workspace \
    LUCKY_HOME=/home/lucky/.lucky \
    LUCKY_MODE=ask \
    NODE_ENV=production

# Healthcheck leve (apenas verifica integridade e versão)
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD /app/lucky --healthcheck || exit 1

# Entry point
ENTRYPOINT ["/app/lucky"]

# Comando padrão: CLI interativa
CMD []