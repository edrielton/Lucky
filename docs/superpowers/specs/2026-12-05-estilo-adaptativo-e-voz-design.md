# Estilo adaptativo e voz local — design

Data: 2026-12-05

## Intenção

Tornar a interação com o Lucky mais pessoal: humor, ritmo e informalidade próximos do usuário, incluindo palavrões comuns somente quando couber no contexto, além de respostas faladas por um sintetizador local opcional.

## Objetivos

1. Manter um perfil de estilo persistente no banco local, sem guardar mensagens brutas.
2. Aprender sinais agregados de informalidade, humor, palavrões e expressões comuns a partir das mensagens conversacionais.
3. Aplicar o perfil ao prompt do modelo em conversas e missões, sem alterar relatórios técnicos, auditoria, hashes ou aprovações.
4. Oferecer `conversar <mensagem>` para conversa sem ferramentas e `estilo` para inspecionar/configurar o comportamento.
5. Oferecer `voz`, `voz ligar`, `voz desligar` e `voz testar`, com preferência persistente e síntese local sem rede.
6. Detectar `espeak-ng`, `espeak` ou `spd-say` no Linux, `say` no macOS e `System.Speech` via PowerShell no Windows; executar sem shell e limitar o texto falado.
7. Falhar de maneira explícita e não destrutiva quando não houver modelo ou sintetizador.

## Não objetivos e antiobjetivos

- Não imitar identidade, sotaque ou voz de uma pessoa real.
- Não adicionar reconhecimento de fala nem captura de microfone.
- Não enviar mensagens a APIs de voz ou instalar sintetizadores automaticamente.
- Não usar ódio, insultos discriminatórios ou ataques gratuitos; palavrão não é obrigatório em toda resposta.
- Não falar comandos de aprovação, hashes, logs ou saídas de ferramentas automaticamente.
- Não afirmar que áudio real foi validado em um ambiente sem sintetizador.

## Abordagens consideradas

### A. Somente texto fixo no prompt

Pequeno, mas não aprenderia com o uso nem daria controle ao usuário. Rejeitado.

### B. Perfil agregado persistente e prompt derivado

Mantém apenas métricas e uma lista curta de expressões conhecidas; oferece personalização, inspeção e limites determinísticos. Escolhido.

### C. Serviço remoto de voz ou nova dependência pesada

Poderia produzir voz mais natural, mas exigiria rede, credenciais/modelos e instalação. Rejeitado neste incremento em favor dos mecanismos locais já existentes no sistema.

## Componentes

- `src/personality/style.ts`: tipos, normalização, observação e geração do prompt de estilo; persistência por configuração JSON no `Store`.
- `src/voice/speech.ts`: detecção do sintetizador, preparação do texto e execução local injetável para testes.
- `src/store.ts`: configurações genéricas persistentes, usadas por estilo e voz.
- `src/agent/loop.ts`: prompt de estilo opcional e conversa sem ferramentas.
- `src/cli.ts`: comandos `conversar`, `estilo` e `voz`; fala somente das respostas finais quando ativada.
- `README.md`: uso, privacidade, dependências de voz e limitações.
- Manifesto de integridade: incluir os dois novos módulos e atualizar os arquivos alterados somente após o código final.

## Comportamento

O perfil começa com humor leve, informalidade intermediária e palavrões em contexto. `estilo humor desligado|leve|solto` controla o humor; `estilo palavroes nunca|contexto` controla palavrões; `estilo reiniciar` restaura os padrões. A observação usa médias limitadas e expressões de uma lista conhecida, nunca o texto integral da mensagem.

A voz começa desligada para não emitir áudio inesperado. `voz ligar` só ativa a preferência; cada fala verifica o mecanismo e retorna erro legível sem interromper a resposta textual. A conversa usa zero ferramentas. Uma resposta de missão continua sujeita às políticas existentes.

## Validação e limites

- RED→GREEN para aprendizado, preferências, prompt, execução do sintetizador e falhas.
- Testes com runner de voz injetado; nenhum teste finge validar áudio.
- Teste do CLI real para os novos comandos, sem modelo e sem voz ativa.
- Suíte completa, typecheck, integridade e quality gate ao final.
- Neste ambiente não há sintetizador nem provedor de linguagem; áudio e respostas naturais reais ficam pendentes de validação em ambiente equipado.
