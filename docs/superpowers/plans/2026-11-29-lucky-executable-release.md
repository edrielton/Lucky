# Lucky executável e release Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Distribuir o Lucky em uma nova branch com launcher versionado e pacote Linux ARM64 autônomo publicado em GitHub Release.

**Architecture:** Um launcher shell inicia a CLI TypeScript existente com Node >=22.18. Para a distribuição autônoma, um entrypoint SEA chama a mesma `main(entryPath)` e um build com esbuild + Node SEA + postject embute a aplicação no runtime; o pacote contém também os arquivos exigidos pela verificação de integridade.

**Tech Stack:** Node.js 22.18, TypeScript, shell POSIX, esbuild 0.25.0, Node Single Executable Applications, postject 1.0.0-alpha.6, Git/GitHub CLI.

**Spec:** `docs/superpowers/specs/2026-11-29-lucky-executable-release-design.md`

## Global Constraints

- Binário autônomo somente para Linux ARM64; outros ambientes usam `bin/lucky` ou `npm start`.
- Não versionar o binário de aproximadamente 115 MB nem artefatos de `dist/`; publicar pacote `.tar.gz` e SHA-256 como anexos da Release.
- O pacote extraído deve executar sem Node ou TypeScript instalados, mantendo os arquivos-fonte necessários à integridade junto do binário.
- Não executar código experimental fora do Docker e não declarar validação real de Docker/modelo com daemon ausente.
- Não publicar segredos, bancos temporários, workspaces, caches ou runtimes separados.
- Criar `feat/supervised-development-release`; não alterar nem publicar `main`.
- Finalizar as validações e a revisão da branch antes de push/Release.

## Review Focus

- Launcher chamado fora do checkout: resolver a raiz pelo próprio caminho — Task 1, teste com `cwd` temporário diferente.
- Node ausente/antigo: falhar com mensagem explícita, sem stack trace — Task 1, testes com `NODE_BIN` controlado.
- Entrypoint empacotado: `import.meta.url` de CommonJS não pode impedir `main(process.execPath)` — Task 2, smoke do binário real.
- Pacote sem runtime externo: integridade e `analisar` devem funcionar com `PATH` sem Node/npm — Task 2, smoke no diretório extraído.
- Publicação incompleta ou artefato divergente: checksum e conteúdo da Release devem corresponder ao build validado — Task 3, conferência por download/SHA-256.

---

### Task 1: Baseline revisada e launcher

**Files:**
- Modify: todos os arquivos já alterados do autodesenvolvimento supervisionado e seus testes/docs
- Create: `bin/lucky`
- Create: `test/executable.test.ts`
- Modify: `.gitignore`
- Modify: `package.json`

**Interfaces:**
- Produces: `bin/lucky` executável que aceita `NODE_BIN`, usa `node` por padrão e executa `src/cli.ts` a partir de qualquer `cwd`.
- Produces: script npm `build:executable`, preenchido na Task 2.

- [ ] Criar a branch `feat/supervised-development-release` no worktree atual, adicionar explicitamente o trabalho revisado, a spec e este plano; registrar `feat: add supervised self-development` com a atribuição exigida, sem incluir `.superpowers`, caches ou `/tmp`.
- [ ] Escrever `test/executable.test.ts` com spawn real do launcher a partir de outro `cwd`, stdin `sair\n`, `LUCKY_HOME`/`LUCKY_WORKSPACE` temporários e asserção de saída `Lucky 0.3.0`; testar `NODE_BIN` inexistente e `/bin/false` com erro de versão/executável compreensível.
- [ ] Executar `node --experimental-strip-types --test --no-warnings test/executable.test.ts`; esperado RED por `bin/lucky` ausente.
- [ ] Implementar `bin/lucky` POSIX com `set -eu`, raiz resolvida por `dirname "$0"`, verificação de Node >=22.18 e `exec` sem shell intermédio; marcar modo `100755`.
- [ ] Repetir o teste do launcher e `npm test`; esperado launcher PASS e suíte completa 94/94.
- [ ] Adicionar `dist/` ao `.gitignore`, atualizar `package.json`/lock se necessário e registrar `feat: add portable Lucky launcher`.

### Task 2: Build SEA e pacote autônomo

**Files:**
- Modify: `src/cli.ts`
- Create: `src/sea.ts`
- Create: `scripts/build-executable.ts`
- Create: `sea-config.json`
- Modify: `package.json`
- Modify: `package-lock.json`
- Modify: `test/executable.test.ts`
- Modify: `src/security/release-manifest.ts`

**Interfaces:**
- Produces: `main(entryPath = fileURLToPath(import.meta.url))` exportada por `src/cli.ts`; todos os caminhos internos da aplicação derivam de `entryPath`.
- Produces: `src/sea.ts` chamando `main(process.execPath)` com erro explícito e exit code 1.
- Produces: `npm run build:executable` gerando `dist/release/Lucky/dist/lucky`, `dist/lucky-0.3.0-linux-arm64.tar.gz` e `.sha256`.

- [ ] Fixar `esbuild@0.25.0` e `postject@1.0.0-alpha.6` como devDependencies e registrar os scripts `build:executable` e `smoke:executable` no manifesto.
- [ ] Extrair/exportar `main(entryPath)` sem alterar a invocação normal de `src/cli.ts`; o entrypoint SEA usa `process.execPath` e o bundle define um `import.meta.url` neutro somente para a detecção CommonJS.
- [ ] Implementar o build com esbuild (`platform=node`, `target=node22`, `format=cjs`, bundle de `src/sea.ts`), `node --experimental-sea-config sea-config.json` e postject com `NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2`; recusar build fora de Linux ARM64 ou Node diferente de 22.18.x.
- [ ] Montar `dist/release/Lucky/` com `package.json`, `README.md`, `src/`, `test/`, `pc-extension/` e o binário em `dist/lucky`; não copiar `node_modules`, `.git`, `.superpowers`, bancos ou workspaces.
- [ ] Gerar tar.gz e checksum; adicionar teste/script smoke que extrai o pacote, esconde Node/npm do `PATH`, fornece `LUCKY_HOME`/`LUCKY_WORKSPACE` temporários e dirige `analisar`, `evoluir`, `autocorrigir` e `sair` no binário real.
- [ ] Executar `npm run build:executable && npm run smoke:executable`; esperado integridade OK, análise real, falha fechada sem Docker e exit 0.
- [ ] Executar `npm test`, `npm run typecheck` e atualizar somente os hashes protegidos alterados; esperado 95/95 e integridade 22 arquivos PASS.
- [ ] Registrar `feat: add standalone Linux ARM64 build`.

### Task 3: Documentação, revisão e publicação

**Files:**
- Modify: `README.md`
- Modify: `src/development/README.md` somente se o fluxo de execução mudar
- Create: artefatos ignorados de Release em `dist/`

**Interfaces:**
- Consumes: launcher da Task 1 e pacote/checksum da Task 2.
- Produces: branch pública e Release `v0.3.0-supervised.1` com pacote e SHA-256.

- [ ] Documentar launcher, requisitos, plataforma do binário, extração, execução, checksum, build e limitação Docker/modelo.
- [ ] Executar `npm test`, `npm run selftest`, `npm run typecheck`, `npm run verify:integrity`, `npm run qa`, `npm run build:executable`, `npm run smoke:executable` e `git diff --check`; esperado todos PASS, 95/95.
- [ ] Gerar pacote de revisão de toda a branch e solicitar revisão independente somente leitura; corrigir Critical/Important com regressões antes de publicar e registrar Minor deferido.
- [ ] Verificar `git status --short` limpo, branch correta e `gh auth status`; não publicar se houver artefato não registrado, falha de autenticação ou validação pendente.
- [ ] Fazer push de `feat/supervised-development-release` para `origin`, criar Release `v0.3.0-supervised.1` direcionada à branch com o pacote e `.sha256`, e incluir notas com validações e limitação Docker/modelo.
- [ ] Baixar os anexos publicados para um diretório temporário novo, conferir SHA-256 e repetir o smoke no pacote baixado; esperado correspondência exata e smoke PASS.
