# Lote de ajustes e pacotes (2026-12-04)

Estado: **rascunho para aprovação do David.** Detalha a frente 4 do desenho `2026-11-28-operacao-da-frota-design.md`, aprovado por ele. Decisão desta conversa (2026-12-04): fila orquestrada por uma tarefa do servidor (abordagem A), e **bloqueio por máquina** (uma máquina só pode estar em um lote ativo por vez).

## Por quê

Aplicar um pacote de ajustes do Windows numa máquina é um clique por máquina. Num cliente com 80 máquinas são 80 cliques, e a aba fechada para tudo. O lote leva a lista de máquinas ao servidor e avança sozinho.

## Metas, não metas, anti-metas

- **Metas:** escolher até 100 máquinas e um pacote (ou ajustes soltos) e aplicar ou desfazer em todas, com andamento e motivo de cada pulo; cancelar o que ainda está na fila; refazer só as puladas e as que falharam.
- **Não metas:** lote que muda o agente (nada aqui exige versão nova); agendamento de lote (já existe `agendamentos`, fica para depois); lote entre clientes diferentes numa só ação de confirmação sem o cliente aparecer na tela.
- **Anti-metas (falha mesmo que funcione):** máquina de outro cliente entrar no lote; técnico sem carteira usar lote; um ajuste sem desfazer ser aplicado sem a frase de confirmação; um lote apagar ou alterar o histórico de `acoes_remotas` ou de `ajustes_da_maquina`.

## Quem pode

- Criar e editar pacotes, e lançar lotes: `aplicar_ajustes` (admin e gestor, como hoje). Técnico não lança lote; vê o andamento se tiver `ver_maquinas`.
- Isolamento: a função do banco confere a permissão de novo e a carteira. Teste de isolamento obrigatório (cliente A nunca entra no lote de B).

## Pacote

- `pacotes_de_ajustes`: `id`, `cliente_id` (nulo = geral, serve a todos), `nome` (até 80), `criado_por_id`, `criado_em`, `alterado_em`.
- `pacote_ajustes_itens`: `pacote_id`, `ajuste_id` (só ids do catálogo `AJUSTES`), `posicao`. Ordem por `posicao`, sem repetir ajuste.
- Pacote não é apagado com lote que o usou: o lote guarda a lista de ajustes na hora do lançamento.

## Lote

- `lotes_de_ajustes`: `id`, `cliente_id` (quando todas as máquinas são do mesmo cliente; senão nulo), `acao` (`aplicar` ou `desfazer`), `ajustes` (lista ordenada, copiada do pacote ou escolhida à mão), `estado` (`na_fila`, `em_andamento`, `concluido`, `cancelado`), `criado_por_id`, `criado_em`, `encerrado_em`.
- `lote_ajustes_maquinas`: `lote_id`, `maquina_id`, `cliente_id`, `estado` (`na_fila`, `em_andamento`, `concluida`, `falhou`, `pulada`, `cancelada`), `motivo_pulo` (lista fixa de códigos), `ajuste_atual`, `acao_atual_id` (ligação com `acoes_remotas`), `posicao_atual`, `atualizado_em`.
- **Bloqueio por máquina:** índice único parcial em `lote_ajustes_maquinas (maquina_id)` onde `estado in ('na_fila', 'em_andamento')`. Uma máquina só pode estar num lote ativo. Lançar lote com máquina já ocupada pula essa máquina com o motivo `ja_em_lote`.
- Limites: 1 a 100 máquinas por lote; 1 a 30 ajustes.
- Motivos de pulo (lista fixa, texto em português na tela): `offline`, `acoes_desligadas` (cliente com ações remotas desligadas), `agente_legado`, `desativada_ou_aguardando`, `ja_em_lote`, `limite_de_acoes` (20 por hora), `ajuste_fora_do_catalogo` (não deveria acontecer; fica como salvaguarda).
- Pulo não é falha: a máquina sai da fila com o motivo, e "Refazer puladas" a coloca de novo num lote novo.

## Fila (a tarefa)

- Dentro de `executarTarefas`, a cada minuto, como o vigia e a liberação. Não é processo novo.
- Cada tick, para cada lote `em_andamento`, e para cada máquina dele: se não há `acao_atual_id`, pede o próximo ajuste pela mesma função de `acao_remota_pedir` que o botão único usa; se há, confere o resultado da ação.
- **Uma ação por máquina por vez, na ordem.** Ação `concluida` avança para o próximo ajuste; ação com falha (`falhou`) marca a máquina `falhou` e para ela (as demais continuam).
- O tick tem limite de máquinas por execução (padrão 100), para não estourar o minuto.
- Cancelar: lote `cancelado` e máquinas ainda `na_fila` viram `cancelada`; ação já pedida ao agente não é cancelada aqui (a ação segue o seu prazo).
- Limite de 20 ações por hora: o lote conta **uma vez por máquina**, na primeira ação, via o parâmetro do lote em `acao_remota_pedir`. As seguintes ações do mesmo lote não contam de novo.

## Confirmação

- Lote com ajuste avançado (`CLASSE_AJUSTE`) ou sem desfazer (`AJUSTES_SEM_DESFAZER`) exige digitar `sim quero aplicar em N máquinas` (N = máquinas que vão entrar; a frase vem de `FRASE_CONFIRMACAO_AJUSTE`).
- A tela mostra antes: quantas máquinas entram, quantas serão puladas e por quê, e a lista de ajustes.

## Tela "Lotes"

- Lista de lotes com andamento: concluídas, em andamento, puladas, com falha, na fila.
- Por máquina: estado, ajuste atual e motivo.
- Botões: "Cancelar lote", "Refazer puladas e com falha".
- Mensagens em português claro, sem códigos, sem rolagem horizontal no celular, modo escuro (`docs/design.md`).

## Abordagens consideradas

- **A. Tarefa no `executarTarefas` (escolhida).** Usa o mesmo mecanismo do vigia e da liberação. Sem processo novo.
- **B. Worker separado.** Mais código e um processo a mais para vigiar; sem ganho para até 100 máquinas.
- **C. Lote orquestrado pelo navegador.** Recusada: fecha a aba e para tudo.
- **D. Lote orquestrado pelo agente (pacote inteiro numa ação).** Recusada por ora: muda o contrato do agente e exigiria atualizar a frota.

## Testes obrigatórios (antes de concluir)

- Banco: lote só com máquinas da carteira ou do cliente; máquina já em lote ativo vira `ja_em_lote`; índice único impede dois lotes ativos na mesma máquina; cancelar não mexe em ação já pedida.
- Fila: uma ação por máquina por vez; ordem dos ajustes; falha para só a máquina que falhou; pulos com o motivo certo; lote conta uma vez no limite de 20 por hora.
- Isolamento: técnico e cliente não lançam lote; máquina de outro cliente não entra; `lotes_de_ajustes` e `lote_ajustes_maquinas` com RLS de leitura só para a equipe com `aplicar_ajustes` ou `ver_maquinas`, conforme o caso.
- Confirmação: sem a frase exata, lote com ajuste avançado não é lançado.
- Tela: teste ponta a ponta no celular e no computador (lançar, ver andamento, cancelar, refazer puladas).

## Migração

Uma migração nova, `0072`, com as tabelas, os índices, as funções de pacote, lançar, cancelar e refazer, e o código novo na tarefa. Nenhuma tabela de histórico muda (`acoes_remotas` e `ajustes_da_maquina` continuam só de inserção, como já são).

## O que fica para o construtor decidir

Textos e cores exatos das telas; nomes exatos das colunas; ordem da lista de máquinas na tela.

## O que o David faz

Aprovar este desenho. Depois, deploy só com o OK dele, como na 0071.
