# Lucky — executável e release

## Intenção

Publicar o autodesenvolvimento supervisionado em uma nova branch Git, oferecendo tanto um comando leve versionado quanto um binário autônomo para Linux ARM64.

## Objetivos

- Criar `bin/lucky`, executável no Unix, que localiza Node.js >=22.18 e inicia a CLI real sem alterar o comportamento atual.
- Gerar um binário Linux ARM64 com o runtime Node.js e a aplicação embutidos, sem exigir Node ou TypeScript instalados na máquina de destino.
- Validar launcher, binário, suíte completa, typecheck, integridade, quality gate e falha fechada sem Docker antes da publicação.
- Criar uma branch nova, registrar o código e os scripts de build nela, publicar a branch e anexar o binário autônomo a uma GitHub Release.

## Restrições e não objetivos

- O binário autônomo desta release será somente Linux ARM64; outros sistemas/arquiteturas continuam usando `bin/lucky` ou `npm start`.
- O binário de aproximadamente 115 MB não será versionado como arquivo comum na branch, pois excede o limite de 100 MB do GitHub; será anexo da Release.
- Não haverá fallback para executar código experimental fora do Docker.
- A release não afirmará validação ponta a ponta de Docker/modelo enquanto o daemon e o provedor real estiverem indisponíveis.
- Não publicar segredos, bancos temporários, workspaces, caches nem o runtime baixado separadamente.

## Abordagens consideradas

1. **Launcher + GitHub Release — escolhida pelo proprietário.** `bin/lucky` fica na branch e o binário autônomo é anexado à Release. Equilibra uso imediato, tamanho do repositório e distribuição sem Node.
2. **Somente launcher.** Mais simples, mas não atende à execução sem Node instalado.
3. **Binário autônomo compactado na branch.** Evita Release, mas exige extração manual e aumenta permanentemente o histórico Git.

## Implementação proposta

- Adicionar um launcher shell pequeno com verificação explícita de versão e caminhos resolvidos a partir do próprio diretório.
- Adicionar build reproduzível baseado em bundling da CLI e no mecanismo Single Executable Applications do Node.js 22.18, com as dependências de build fixadas no manifesto.
- Manter artefatos pesados em `dist/`, ignorados pelo Git; calcular SHA-256 do binário e publicar esse checksum junto da Release.
- Criar a branch `feat/supervised-development-release` a partir do worktree atual, preservando todas as alterações.
- Executar o binário real para `analisar` e para a falha fechada de `evoluir`/`autocorrigir` sem Docker, além das validações existentes.
- Publicar branch e Release somente após todos os testes passarem. Documentar plataforma, requisitos, comandos e limitações no README.
