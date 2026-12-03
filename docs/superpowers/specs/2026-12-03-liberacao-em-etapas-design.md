# Liberação em etapas do agente: piloto e pausa automática (2026-12-03)

Estado: **rascunho para aprovação do David.** Detalha a seção "1. Liberação em etapas" do desenho `2026-11-28-operacao-da-frota-design.md`, aprovado por ele. Decisões desta conversa (2026-12-03): o piloto aceita **máquinas soltas e clientes inteiros**; a construção segue a **abordagem A** (tabelas próprias de piloto, as funções do banco olham o piloto primeiro).

## Por quê

Hoje uma versão do agente vira "estável" e é oferecida a **todas** as máquinas de uma vez (154 só no hospital). Se a versão tiver defeito, o estrago é a frota inteira. Queremos oferecer antes a poucas máquinas, ver se atualizam e continuam dando sinal, e só então liberar a todas. Se algo der errado no meio, a oferta pausa sozinha.

## Metas, não metas, anti-metas

- **Metas:** oferecer uma versão publicada só a máquinas e/ou clientes escolhidos; ver o andamento; promover a estável ou encerrar com um clique; pausar sozinho quando as máquinas que atualizaram somem; avisar a equipe no Telegram quando pausar.
- **Não metas:** promoção automática; sorteio ou porcentagem da frota; desfazer ou rebaixar máquinas que já atualizaram (o agente não rebaixa, e a pausa **só pausa**); agendar para a madrugada; **qualquer mudança no agente** (nada aqui exige versão nova dele).
- **Anti-metas (seria falha mesmo que funcione):** uma máquina fora dos alvos receber a versão do piloto; um cliente ver ou entrar no piloto de outro; o servidor mandar para uma máquina um arquivo que não é o da versão assinada oferecida; uma pausa que apague ou troque a versão estável.

## Como o piloto funciona

- **Um piloto por plataforma** (`windows-amd64`, `windows-legado-amd64`, `windows-legado-386`), enquanto estiver ativo ou pausado. A estável continua como está para quem não é alvo.
- **Estados:** `ativo`, `pausado`, `encerrado`, `promovido`. Só `ativo` oferece. `pausado` não oferece **nada** aos alvos (nem a estável). Quem já atualizou fica na versão do piloto.
- **Alvos:** uma lista de linhas, cada uma é **um cliente inteiro** (vale também para as máquinas que o cliente ganhar depois) ou **uma máquina**. De 1 a 200 linhas.
- **Quem pode:** a mesma permissão que hoje define a estável, `gerenciar_configuracoes` (admin). **Nenhuma permissão nova** é criada ou alterada. Tudo vai para a auditoria, sem texto livre além do motivo curto.
- **Ações:** "Oferecer em piloto…" (escolhe a versão já publicada e os alvos), "Retomar" (de pausado para ativo), "Promover para estável" (só de ativo; vira a estável da plataforma e o piloto fica `promovido`), "Encerrar piloto" (volta a valer só a estável).
- **Retomar reinicia a medição:** a pausa automática só olha atualizações feitas **depois** da última criação ou retomada (`medir_desde`), senão ela pausaria de novo na hora.

## Pausa automática

Uma tarefa que roda a cada minuto dentro das tarefas da API (a mesma do vigia de queda), chamando uma função do banco.

- **Quem entra na conta:** as máquinas que **atualizaram para a versão oferecida** (resultado `aplicada` em `agente_atualizacoes`) nos últimos **60 minutos** e depois de `medir_desde`.
- **Quando pausa:** se, dessas, **2 ou mais** e **30% ou mais** estiverem **sem batimento há 20 minutos ou mais**. Os números ficam como constantes nomeadas na função.
- **Vale para o piloto e para a estável** que acabou de ser oferecida. A estável pausada guarda a marca `pausa_automatica_em` na linha de `agente_distribuicao`; **a versão estável não é apagada**. Quem tem `gerenciar_configuracoes` retoma com a ação que já existe de definir a estável.
- **Só pausa:** nunca desfaz, remove ou rebaixa nada.
- **Aviso no Telegram** (mesmo grupo da equipe): só contagem, plataforma, versão e link, uma vez por pausa. Reaproveita a tabela `alertas_da_frota` (a migração ajusta as restrições de tipo e de chave para aceitar `liberacao`).
- **Risco conhecido:** PC desligado logo depois de atualizar parece "sem sinal". Num piloto de 3 máquinas, 2 desligadas pausam. O custo é um alarme falso que se libera com "Retomar".

## O que muda no banco (migração 0071)

- **`agente_pilotos`:** `id`, `plataforma`, `versao_id` (versão publicada daquela plataforma), `estado`, `motivo` (curto), `medir_desde`, `criado_por_id`, `criado_em`, `encerrado_em`. Índice único parcial: um piloto em `ativo` ou `pausado` por plataforma.
- **`agente_piloto_alvos`:** `id`, `piloto_id`, `cliente_id`, `maquina_id` (nulo = o cliente inteiro). Chave composta `(maquina_id, cliente_id)` para a máquina ser sempre do cliente. Únicos: um cliente inteiro e uma máquina uma vez por piloto.
- **`agente_distribuicao`:** coluna `pausa_automatica_em timestamptz` (nula por padrão).
- **Acesso:** RLS ligada nas duas tabelas novas, leitura só da equipe com `gerenciar_configuracoes`, **sem escrita direta**: só funções `SECURITY DEFINER` (`agente_piloto_criar`, `_retomar`, `_promover`, `_encerrar`, `agente_liberacao_conferir`). Valores novos de auditoria: `agente_piloto_criado`, `_pausado`, `_retomado`, `_promovido`, `_encerrado`.
- **As três funções que leem a estável** passam a perguntar antes "esta máquina é alvo de um piloto ativo?": `agente_atualizacao_oferta`, `agente_atualizacao_arquivo` e `agente_dica_de_atualizacao` (a dica do batimento). Mudar só a oferta faria o agente receber o manifesto e levar "não encontrado" ao baixar o arquivo.
- **Sem rebaixar:** se a versão que seria oferecida **não é maior** que a que a máquina já tem (`agentes.versao`), as funções respondem "nenhuma". Isso evita que quem já pegou o piloto receba a estável mais velha e gere até 20 eventos `recusada` por dia.
- Nenhuma tabela de histórico muda. O histórico das atualizações continua em `agente_atualizacoes` (só inserção).

## API e tela

- `GET /api/agente/pilotos`: o piloto de cada plataforma com o andamento (alvos, atualizaram, online, sem sinal, estado e motivo). `POST /api/agente/pilotos` (criar), `POST /api/agente/pilotos/:id/retomar`, `/promover`, `/encerrar`. Todas exigem `gerenciar_configuracoes` e validam a entrada por schema.
- **Tela "Versões do agente"** ganha a seção "Liberação em etapas": cartão do piloto com os botões acima e um diálogo para escolher a versão e os alvos (busca por cliente e por máquina). Botões em linguagem de tarefa, mensagens em português claro, sem rolagem horizontal no celular, modo escuro. Segue `docs/design.md`.

## Abordagens consideradas

- **A. Tabelas próprias de piloto (escolhida pelo David).** Objeto único com começo e fim; cobre máquinas e clientes; cliente novo de um cliente-alvo entra sozinho.
- **B. Canal marcado em cada máquina.** Recusada: "cliente inteiro" viraria marcar máquina por máquina e máquina nova ficaria de fora.
- **C. Segunda estável por cliente.** Recusada: não cobre máquinas soltas e muda a regra da estável.

## Testes obrigatórios (antes de concluir)

- Banco: oferta, arquivo e dica seguem o piloto só para alvos; máquina de fora recebe a estável; cliente-alvo inteiro vale para máquina nova; piloto pausado não oferece nada ao alvo; "nenhuma" quando a oferta não é maior que a versão da máquina.
- Isolamento: quem não tem `gerenciar_configuracoes` não lê as tabelas nem chama as funções; máquina de outro cliente nunca entra como alvo de um cliente (chave composta).
- Pausa: 2 de 5 (40%) pausa; 1 de 2 não; 2 de 10 (20%) não; atualização de mais de 60 minutos ou anterior a `medir_desde` não conta; pausar a estável guarda a versão; retomar reinicia a medição; o aviso sai uma vez.
- Tela: teste de ponta a ponta no celular e no computador (criar, pausar, retomar, promover, encerrar).

## O que fica para o construtor decidir

Textos e cores exatos das telas; nomes de colunas; formato do texto do aviso; ordem da lista de alvos; como exibir a busca de máquinas.

## O que o David faz

Aprovar este desenho; depois do deploy, publicar uma versão nova do agente (o piloto só serve para uma versão **publicada e ainda não estável**) e escolher as primeiras máquinas, as da própria loja.
