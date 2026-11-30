# Autocorreção supervisionada

O comando interativo `autocorrigir` chama `runSupervisedCorrection` e segue este fluxo:

1. Confirma que a raiz é um projeto `lucky` e cria uma cópia temporária, sem `.git`, `node_modules`, arquivos `.env*` ou links simbólicos.
2. Executa a suíte de testes existente. Se ela já passar, encerra sem solicitar ou aplicar mudanças.
3. Se houver falhas, envia ao modelo configurado um contexto limitado das fontes e do relatório de falhas, e aceita somente uma proposta JSON de tamanho limitado.
4. Exibe o resumo, os caminhos e o conteúdo da proposta. Só aplica a proposta na cópia depois da confirmação `EXECUTAR <12 primeiros caracteres do SHA-256>`, vinculada ao conteúdo exato revisado.
5. Executa novamente a suíte de testes, limitado a três tentativas.
6. Se os testes passarem, recalcula o manifesto acumulado de todas as propostas e solicita `APROVAR <12 primeiros caracteres do SHA-256 do estado final>`. Mudanças no candidato durante a revisão invalidam a aprovação. Esta decisão não copia arquivos para o projeto original e não publica nada.

## Evolução supervisionada

`evoluir <objetivo>` usa um ciclo separado para melhorar uma baseline que já passa:

1. Exige Docker e imagem local, preserva baseline e executa a suíte antes de solicitar qualquer proposta.
2. Usa a análise read-only e o objetivo explícito para gerar uma proposta; `EXECUTAR <hash-da-proposta>` autoriza cada experimento.
3. Exige testes e quality gate com `isolation: "docker"`; TypeScript e `node --check` apenas analisam arquivos no host.
4. Apresenta o diff acumulado completo e exige `APROVAR <hash-final>`.
5. Exige `PUBLICAR <hash-final>` em uma decisão separada para modificar o original. A promoção recalcula hashes, bloqueia mudanças concorrentes e symlinks, mantém backup externo e restaura os arquivos em falhas.
6. Propostas, autorizações, testes, qualidade, revisão, publicação e exceções geram eventos de auditoria. Nenhuma etapa executa commit, push ou publicação remota.

## Segurança e limitações

- O modelo não é obrigatório para o funcionamento normal do Lucky. Para gerar propostas de reparo é necessário configurar um provedor; a configuração recomendada sem API remota é um modelo local, por exemplo Ollama ou LM Studio.
- Cada etapa exibe e verifica o hash SHA-256 da proposta; qualquer divergência entre conteúdo apresentado e conteúdo executado cancela o ciclo.
- O fluxo automático não pode alterar testes, kernel de segurança, executor de testes, quality gate, metadados de dependências ou arquivos críticos de permissões da extensão; também não cria arquivos novos.
- A aprovação para executar uma proposta é separada da revisão final. Uma proposta recusada não é aplicada nem testada.
- Caminhos absolutos, traversal, links simbólicos, arquivos `.env*`, diretórios `.git`/`node_modules`, duplicatas e alterações em testes existentes são bloqueados. Há limites de quantidade e tamanho das mudanças e do contexto enviado ao modelo.
- A cópia temporária **não** constitui isolamento de sistema operacional. Por isso o fluxo de produção exige Docker após `EXECUTAR`; executores host existem apenas em testes unitários controlados e não devem ser usados com código experimental não confiável.
- A cópia fica no diretório temporário para inspeção manual. Não há promoção, commit nem publicação automática.
