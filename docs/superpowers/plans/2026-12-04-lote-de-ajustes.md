# Lote de ajustes e pacotes: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lançar um pacote (ou ajustes soltos) do Windows em até 100 máquinas de um cliente, com fila no servidor que avança uma ação por máquina por vez.

**Architecture:** Tabelas novas (`pacotes_de_ajustes`, `pacote_ajustes_itens`, `lotes_de_ajustes`, `lote_ajustes_maquinas`) mudadas só por funções `SECURITY DEFINER`. Uma função só para `glpi_sistema` (`lote_ajustes_avancar`) assume a identidade de quem lançou o lote e chama a mesma `acao_remota_pedir` do botão único, então permissão, carteira, offline e limite são conferidos pelo código que já existe. Uma tarefa do `executarTarefas` chama essa função a cada minuto.

**Tech Stack:** PostgreSQL (migração `0072`), Fastify + Drizzle, Vitest, React + Tailwind, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-04-lote-de-ajustes-design.md` (aprovado pelo David em 2026-12-04). Desenho geral: `docs/superpowers/specs/2026-11-28-operacao-da-frota-design.md`, seção 4.

## Global Constraints

- Código e comentários em inglês; textos da interface em português do Brasil, sem códigos de erro; nomes de tabelas e colunas em português, snake_case.
- Uma migração só, `apps/api/drizzle/0072_lote_de_ajustes.sql`, criada na Task 2 e **acrescentada** nas Tasks 3 e 4 (ainda não foi para produção). Entrada no `drizzle/meta/_journal.json` (idx 72). Separador `--> statement-breakpoint`.
- Nenhuma permissão nova. Lançar, cancelar, refazer e editar pacote: `aplicar_ajustes` (admin e gestor). Ver: `ver_maquinas`. Técnico só enxerga clientes da carteira (`app_clientes_visiveis()`).
- Lote: 1 a 100 máquinas, todas do **mesmo cliente** (decisão do construtor, ver abaixo); 1 a 30 ajustes, sem repetir, todos do catálogo `AJUSTES`.
- Ação do lote: uma por máquina por vez, na ordem; falha para só aquela máquina. Limite de 20 ações por hora por máquina: o lote conta **uma vez por máquina** (primeira ação).
- Frase de confirmação (quando há ajuste avançado ou sem desfazer): `sim quero aplicar em N máquinas`, comparada sem acento, sem diferença de maiúscula e com espaços normalizados.
- Histórico só de inserção: `acoes_remotas` e `ajustes_da_maquina` não mudam de regra. O lote guarda a lista de ajustes copiada na hora do lançamento.
- Bloqueio por máquina: índice único parcial impede duas linhas ativas da mesma máquina.
- Nenhuma tela de operação com rolagem horizontal no celular; modo escuro; segue `docs/design.md`.
- A auditoria só aceita chaves fixas (`motivo`, `recurso`, ...): contagens vão dentro de `recurso`.
- **Desvio do desenho aprovado (decisão do construtor, o David confere):** `lotes_de_ajustes.cliente_id` é `NOT NULL` (um lote, um cliente). O desenho dizia "nulo quando as máquinas são de clientes diferentes", mas a tela só monta lote de um cliente e isso deixa o isolamento por RLS simples.
- Sem push e sem deploy sem o OK do David: a `0072` troca a assinatura de `acao_remota_pedir`, que o agente em produção usa pelas rotas de ação.

## Review Focus

1. Máquina que já está num lote ativo entra em outro lote: pulada com `ja_em_lote`, nunca duas linhas ativas (índice único), e nenhum erro 500.
2. Quem lançou o lote perde `aplicar_ajustes` (ou a carteira) no meio: a próxima ação da máquina falha com motivo `sem_permissao`, não passa.
3. O agente nunca responde à ação pedida (máquina desligou): a ação expira e a máquina fica `falhou` com `sem_resposta`, o lote não fica eterno em andamento.
4. Pacote editado ou apagado depois do lançamento: o lote em andamento continua com a lista copiada.
5. Lote vazio, 101 máquinas, ajuste repetido, ajuste fora do catálogo, máquina de outro cliente: recusados na borda com mensagem em português.

---

### Task 1: Tipos, textos e regras compartilhadas

**Files:**
- Create: `packages/shared/src/lote-ajustes.ts`, `packages/shared/src/lote-ajustes.test.ts`
- Modify: `packages/shared/src/index.ts`, `packages/shared/src/auditoria.ts` (quatro ações novas: `lote_ajustes_lancado`, `lote_ajustes_cancelado`, `pacote_ajustes_salvo`, `pacote_ajustes_apagado`)

**Interfaces:**
- Produces:
  - `MAX_MAQUINAS_LOTE = 100`, `MAX_AJUSTES_LOTE = 30`
  - `ESTADOS_LOTE = ['na_fila','em_andamento','concluido','cancelado']`, `ESTADOS_MAQUINA_LOTE = ['na_fila','em_andamento','concluida','falhou','pulada','cancelada']`
  - `MOTIVOS_PULO = ['offline','acoes_desligadas','agente_legado','desativada_ou_aguardando','ja_em_lote','limite_de_acoes','sem_permissao']` e `ROTULO_MOTIVO_PULO: Record<MotivoPulo, string>` (texto em português)
  - `criarPacoteSchema` (`{ nome: 1..80, clienteId: uuid|null, ajustes: IdDeAjuste[] 1..30 sem repetir }`, strict), `criarLoteSchema` (`{ clienteId, maquinaIds: uuid[] 1..100 sem repetir, acao: 'aplicar'|'desfazer', pacoteId?: uuid, ajustes?: IdDeAjuste[], frase?: string }`, strict; exige `pacoteId` **ou** `ajustes`, nunca os dois)
  - `fraseDoLote(n: number): string` e `fraseDoLoteConfere(digitado: string, n: number): boolean`
  - `loteExigeFrase(ajustes: readonly IdDeAjuste[], acao: 'aplicar'|'desfazer'): boolean` (verdadeiro se algum ajuste é de classe avançada em `CLASSE_AJUSTE` ou está em `AJUSTES_SEM_DESFAZER`)
  - interfaces `PacoteDeAjustes`, `LoteDeAjustes` (com contagens por estado) e `MaquinaDoLote`

- [ ] **Step 1: Teste que falha** em `lote-ajustes.test.ts`: `fraseDoLote(3)` é `sim quero aplicar em 3 máquinas`; `fraseDoLoteConfere('  SIM quero aplicar em 3 maquinas ', 3)` é verdadeiro e com `4` é falso; `loteExigeFrase` é verdadeiro para um ajuste de `AJUSTES_SEM_DESFAZER` e falso para um simples reversível; `criarLoteSchema` recusa 0 e 101 máquinas, ajuste repetido, `pacoteId` junto de `ajustes`, nenhum dos dois, e campo extra; `criarPacoteSchema` recusa nome vazio e id fora do catálogo.
- [ ] **Step 2:** `pnpm --filter @glpi/shared test -- lote-ajustes`. Esperado: FALHA (módulo não existe).
- [ ] **Step 3:** Implementar o módulo como acima (zod com `.strict()`; mensagens de erro em português, como em `agente-piloto.ts`); exportar em `index.ts`; acrescentar as quatro ações em `auditoria.ts`.
- [ ] **Step 4:** mesmo comando. Esperado: PASSA. `pnpm --filter @glpi/shared exec tsc --noEmit` limpo.
- [ ] **Step 5: Commit** `feat: shared types, texts and rules of the tweak batch`.

### Task 2: Banco, parte 1: pacotes

**Files:**
- Create: `apps/api/drizzle/0072_lote_de_ajustes.sql`; `apps/api/test/pacote-ajustes-banco.test.ts`
- Modify: `apps/api/drizzle/meta/_journal.json`, `apps/api/src/db/schema.ts`

**Interfaces:**
- Consumes: `ajustes_catalogo`, `app_eh_equipe()`, `app_tem_permissao(text)`, `app_clientes_visiveis()`, `app_usuario_id()`.
- Produces: tabelas `pacotes_de_ajustes` (`id`, `cliente_id` nulo = geral, `nome`, `criado_por_id`, `criado_em`, `alterado_em`) e `pacote_ajustes_itens` (`pacote_id`, `ajuste_id`, `posicao`; único `(pacote_id, ajuste_id)` e `(pacote_id, posicao)`); funções `pacote_ajustes_salvar(p_id uuid, p_cliente uuid, p_nome text, p_ajustes jsonb) returns uuid` (cria quando `p_id` é nulo; troca a lista inteira ao editar) e `pacote_ajustes_apagar(p_id uuid) returns void`, ambas `SECURITY DEFINER`, `SET search_path = public, pg_temp`, `REVOKE ... FROM PUBLIC`, `GRANT EXECUTE ... TO glpi_app`; erros `sem_permissao`, `pacote_invalido`, `ajuste_fora_do_catalogo`, `pacote_inexistente`. RLS de leitura: `app_eh_equipe() AND app_tem_permissao('ver_maquinas') AND (cliente_id IS NULL OR cliente_id IN (SELECT app_clientes_visiveis()))`; só `GRANT SELECT` para `glpi_app`.

- [ ] **Step 1: Teste que falha** (`pacote-ajustes-banco.test.ts`, no estilo de `agente-piloto-banco.test.ts`): gestor cria pacote com 3 ajustes e lê a ordem certa; editar troca a lista inteira; técnico sem `aplicar_ajustes` recebe `sem_permissao` em salvar e apagar; id fora do catálogo dá `ajuste_fora_do_catalogo`; ajuste repetido e lista vazia dão `pacote_invalido`; técnico com carteira só lê o pacote do cliente da carteira e os gerais, nunca o do cliente B; a aplicação não escreve nas tabelas direto (`insert` direto falha por falta de privilégio); cada salvar e apagar grava uma linha de auditoria (`pacote_ajustes_salvo`, `pacote_ajustes_apagado`) com o nome do pacote em `recurso`.
- [ ] **Step 2:** `pnpm --filter @glpi/api test -- pacote-ajustes-banco`. Esperado: FALHA.
- [ ] **Step 3:** Escrever a primeira parte da `0072`: as quatro ações novas em `acao_auditoria` (`ALTER TYPE ... ADD VALUE`, como no começo da `0071`), as duas tabelas, RLS, grants, as duas funções; refletir tabelas em `schema.ts`; entrada no journal.
- [ ] **Step 4:** mesmo comando. Esperado: PASSA.
- [ ] **Step 5: Commit** `feat: tables and functions of the tweak packages`.

### Task 3: Banco, parte 2: lote, lançamento, cancelamento e limite

**Files:**
- Modify: `apps/api/drizzle/0072_lote_de_ajustes.sql`, `apps/api/src/db/schema.ts`
- Create: `apps/api/test/lote-ajustes-banco.test.ts`, `apps/api/test/helpers/lote.ts`

**Interfaces:**
- Consumes: Task 2; `acoes_remotas`; `acao_remota_pedir` atual (assinatura de 9 parâmetros da `0068`).
- Produces:
  - `acoes_remotas.lote_id uuid` (nulo, sem FK obrigatória para a fila; `FOREIGN KEY` para `lotes_de_ajustes(id)`) e `GRANT SELECT (lote_id)` para `glpi_app`.
  - `lotes_de_ajustes` (`id`, `cliente_id NOT NULL`, `acao` `aplicar|desfazer`, `ajustes text[]` copiada, `estado`, `criado_por_id`, `criado_em`, `encerrado_em`) e `lote_ajustes_maquinas` (`lote_id`, `maquina_id`, `cliente_id`, `estado`, `motivo_pulo`, `motivo_falha text` (código `^[a-z_]{1,30}$`), `ajuste_atual text`, `posicao_atual int`, `acao_atual_id uuid`, `atualizado_em`; chave `(lote_id, maquina_id)`; FK composta `(maquina_id, cliente_id)` para `maquinas`). **Índice único parcial** em `lote_ajustes_maquinas (maquina_id)` onde `estado IN ('na_fila','em_andamento')`. RLS de leitura igual à do pacote, por `cliente_id IN (SELECT app_clientes_visiveis())`.
  - `lote_ajustes_lancar(p_cliente uuid, p_acao text, p_ajustes text[], p_maquinas uuid[]) returns uuid` (permissão `aplicar_ajustes`; máquinas fora do cliente ou invisíveis dão `sem_permissao`; decide **no lançamento** os pulos `acoes_desligadas`, `agente_legado`, `desativada_ou_aguardando`, `offline` e `ja_em_lote`; as demais entram `na_fila`; sem máquina válida o lote já nasce `concluido`) e `lote_ajustes_cancelar(p_lote uuid) returns void` e `lote_ajustes_refazer(p_lote uuid) returns uuid` (novo lote com as máquinas `pulada` e `falhou` do antigo, mesma lista de ajustes e ação).
  - `acao_remota_pedir` **troca de assinatura**: ganha `p_lote uuid DEFAULT NULL` como 10º parâmetro (`DROP FUNCTION` da de 9 e `CREATE` da de 10, com os mesmos `REVOKE`/`GRANT` de antes; `CREATE OR REPLACE` criaria uma sobrecarga ambígua). Com `p_lote`, grava `acoes_remotas.lote_id`; o teste do limite passa a contar `count(*) FILTER (WHERE lote_id IS NULL) + count(DISTINCT lote_id)` na última hora, e **não** recusa por `muitas_acoes` a ação de um lote que já tem outra ação nessa máquina.
  - Helper de teste `maquinaPronta(cliente, extra?)` em `test/helpers/lote.ts`: cria máquina com agente ativo, `status_agente = 'com_agente'`, contato de agora, e liga `clientes.acoes_remotas_ativas` (copiar o que `maquinaAtualizada` de `helpers/piloto.ts` faz com `agentes`).

- [ ] **Step 1: Teste que falha** (`lote-ajustes-banco.test.ts`): lançar com 3 máquinas, uma offline, uma de agente legado e uma pronta cria 3 linhas com os estados `pulada/offline`, `pulada/agente_legado` e `na_fila`; segunda máquina do mesmo cliente já em lote ativo vira `pulada/ja_em_lote` no segundo lote; tentar inserir à mão duas linhas ativas da mesma máquina viola o índice único; sem `aplicar_ajustes` dá `sem_permissao`; máquina do cliente B no lote do A dá `sem_permissao`; cancelar marca o lote `cancelado` e as máquinas `na_fila` como `cancelada` mas **não** mexe em ação já pedida; refazer pega só `pulada` e `falhou`; `acao_remota_pedir` com `p_lote` conta uma vez no limite (simular 19 ações soltas na hora e pedir três ajustes do mesmo lote: os três passam; sem lote a 21ª é recusada com `muitas_acoes`); as chamadas antigas de 9 parâmetros em `acoes.ts` continuam funcionando (rodar `acoes-remotas.test.ts`).
- [ ] **Step 2:** `pnpm --filter @glpi/api test -- lote-ajustes-banco`. Esperado: FALHA.
- [ ] **Step 3:** Acrescentar à `0072` as tabelas, o índice, a RLS, as funções acima e a troca de `acao_remota_pedir` (copiar o corpo da `0068` e acrescentar só o `p_lote`, o `lote_id` no `INSERT` e o ajuste da contagem); refletir em `schema.ts`.
- [ ] **Step 4:** `pnpm --filter @glpi/api test -- lote-ajustes-banco acoes-remotas ajustes-banco acao-atualizacoes`. Esperado: tudo PASSA (as três últimas provam que a troca de assinatura não quebrou nada).
- [ ] **Step 5: Commit** `feat: tweak batch tables, launch and cancel, limit counts a batch once`.

### Task 4: A fila: função do banco e tarefa

**Files:**
- Modify: `apps/api/drizzle/0072_lote_de_ajustes.sql`, `apps/api/src/chamados/tarefas.ts`
- Create: `apps/api/src/agente/lote-ajustes.ts`, `apps/api/test/lote-ajustes-fila.test.ts`

**Interfaces:**
- Consumes: Tasks 2 e 3; `executarTarefas(d: DependenciasTarefas)` e o padrão de `apps/api/src/agente/liberacao-vigia.ts`.
- Produces:
  - `lote_ajustes_avancar() returns integer` (quantas máquinas andaram), `SECURITY DEFINER`, `GRANT EXECUTE` **só** para `glpi_sistema`, `REVOKE ... FROM PUBLIC`. Para cada linha `na_fila` ou `em_andamento` de lote não cancelado, em ordem de `atualizado_em`, até 100 por chamada: dentro de um bloco com tratamento de erro **por máquina** (uma recusa nunca derruba as outras), `set_config('app.usuario_id', <criado_por_id do lote>, true)` e: (a) sem ação atual, pede o primeiro ajuste com `acao_remota_pedir(..., p_lote := lote)`; uma recusa nessa primeira vez vira `pulada` com o motivo mapeado (`maquina_offline` → `offline`, `acoes_desligadas`, `agente_legado`, `maquina_indisponivel` → `desativada_ou_aguardando`, `muitas_acoes` → `limite_de_acoes`, `sem_permissao` → `sem_permissao`, `acao_em_andamento` → `ja_em_lote`); (b) com ação atual pendente (`concluida_em IS NULL` e `entregue_em IS NOT NULL` ou `expira_em > now()`), não faz nada, **exceto** pendente há mais de 35 minutos, que vira `falhou` com `sem_resposta`; ação nunca entregue e vencida também vira `falhou/sem_resposta`; (c) ação `concluida` pede o próximo ajuste (recusa daqui em diante vira `falhou` com o código da recusa, nunca `pulada`) ou, se acabou a lista, marca a máquina `concluida`; (d) ação `falhou` ou `recusada` marca a máquina `falhou` com o `codigo_resultado` da ação. Depois fecha lotes sem máquina `na_fila` ou `em_andamento` como `concluido` (com `encerrado_em`) e põe `em_andamento` o lote que tem trabalho.
  - `avancarLotes(d: { db: Db }): Promise<number>` em `apps/api/src/agente/lote-ajustes.ts`, que só chama `select lote_ajustes_avancar()`; ligado em `executarTarefas` depois de `conferirLiberacao`, sem depender de `frotaVigiaAtivo`.

- [ ] **Step 1: Teste que falha** (`lote-ajustes-fila.test.ts`, usando `sistema` de `helpers/db.ts` e o `AgenteFalso` de `helpers/agente-falso.ts` para entregar e concluir ações): lote de 2 máquinas e 3 ajustes: um tick pede só o 1º ajuste de cada máquina; sem resposta do agente, o tick seguinte **não** pede o 2º; depois de `concluida` o tick pede o 2º, na ordem do lote; ação `falhou` numa máquina marca só ela `falhou` e a outra segue; todos os ajustes concluídos marcam `concluida` e o lote `concluido`; máquina que ficou offline antes da 1ª ação vira `pulada/offline`; recusa depois da 1ª ação vira `falhou`, não `pulada`; criador sem `aplicar_ajustes` no meio (revogar o perfil) faz a próxima ação virar `falhou/sem_permissao`; ação entregue e sem resposta há 40 minutos (ajustar `entregue_em` com `owner`) vira `falhou/sem_resposta`; lote `cancelado` não avança; `glpi_app` não consegue executar `lote_ajustes_avancar` (erro de privilégio); `avancarLotes` roda dentro de `executarTarefas` sem derrubar as outras tarefas quando a função falha.
- [ ] **Step 2:** `pnpm --filter @glpi/api test -- lote-ajustes-fila`. Esperado: FALHA.
- [ ] **Step 3:** Acrescentar `lote_ajustes_avancar` à `0072`; criar `avancarLotes` e ligá-lo em `tarefas.ts` (mesmo padrão do `conferirLiberacao`: erro registrado em log, nunca propagado).
- [ ] **Step 4:** mesmo comando mais `pnpm --filter @glpi/api test -- tarefas`. Esperado: PASSA.
- [ ] **Step 5: Commit** `feat: scheduled queue that advances the tweak batches one action per machine`.

### Task 5: API

**Files:**
- Create: `apps/api/src/agente/lotes.ts`, `apps/api/test/lote-ajustes-api.test.ts`, `apps/api/test/lote-ajustes.isolamento.test.ts`
- Modify: `apps/api/src/app.ts` (registrar `rotasLotes(app)` ao lado de `rotasPilotos(app)`)

**Interfaces:**
- Consumes: Tasks 1 a 4; padrão de `apps/api/src/agente/pilotos.ts` (`exigir`, `req.comoUsuario`, `ErroHttp`, tradução de erro do banco por texto, `void reply.status(201)`).
- Produces (todas sob `/api`):
  - `GET /pacotes-ajustes`, `POST /pacotes-ajustes`, `PUT /pacotes-ajustes/:id`, `DELETE /pacotes-ajustes/:id` (corpo de `criarPacoteSchema`; escrita exige `aplicar_ajustes`, leitura `ver_maquinas`).
  - `GET /lotes-ajustes` (mais novos primeiro, com contagens por estado), `GET /lotes-ajustes/:id` (com as máquinas, estado, ajuste atual e `ROTULO_MOTIVO_PULO`), `POST /lotes-ajustes` (corpo `criarLoteSchema`; quando `pacoteId`, lê a lista do pacote; confere `loteExigeFrase` e `fraseDoLoteConfere(frase, N)` onde N = máquinas que **vão entrar**, ou seja, sem contar as que o banco pula; sem a frase certa: 422 "Digite a frase de confirmação exatamente como aparece."), `POST /lotes-ajustes/:id/cancelar`, `POST /lotes-ajustes/:id/refazer` (mesma regra da frase).
  - Respostas de erro em português: `sem_permissao` em recurso de outro cliente devolve 404 (como as demais rotas), `pacote_inexistente` 404, `pacote_invalido` e `ajuste_fora_do_catalogo` 422.

- [ ] **Step 1: Testes que falham.** API: gestor cria pacote, lança lote com `pacoteId` e vê o andamento; a lista copiada no lote não muda quando o pacote é editado ou apagado depois (Review Focus 4); lote com ajuste sem desfazer sem a frase recebe 422 e com a frase passa; 0, 101 máquinas, ajuste repetido, ajuste fora do catálogo, `pacoteId` junto de `ajustes`: 400 do schema; cancelar e refazer devolvem o estado novo; máquina já em lote aparece `pulada/ja_em_lote`. Isolamento: cliente (portal) recebe 404 e técnico sem `aplicar_ajustes` recebe 403 em toda rota de escrita; técnico com carteira lista só lotes do cliente da carteira e não lança lote em máquina de fora; sem login 401; máquina do cliente B no lote do A é recusada.
- [ ] **Step 2:** `pnpm --filter @glpi/api test -- lote-ajustes-api lote-ajustes.isolamento`. Esperado: FALHA (404).
- [ ] **Step 3:** Implementar `rotasLotes(app: FastifyInstance): void` e registrar; `pnpm --filter @glpi/api exec tsc --noEmit` limpo.
- [ ] **Step 4:** mesmo comando. Esperado: PASSA.
- [ ] **Step 5: Commit** `feat: tweak batch API for administrators and managers`.

### Task 6: Tela "Lotes"

**Files:**
- Create: `apps/web/src/paginas/lotes.tsx`, `apps/web/src/components/lotes/novo-lote.tsx`, `apps/web/src/components/lotes/pacotes.tsx`, `apps/web/e2e/lote-de-ajustes.spec.ts`
- Modify: `apps/web/src/rotas.tsx` (rota `/lotes`, `ExigePermissao permissoes={['ver_maquinas']}`), `apps/web/src/components/layout/casca.tsx:75` (item "Lotes" para quem tem `ver_maquinas`), `apps/web/e2e/seed-portal.ts` (um cliente com 3 máquinas prontas por projeto, `Empresa Lotes celular|desktop (fictícia)`) e `apps/web/e2e/apoio.ts`/`dados-lotes.ts` (dados do seed, no padrão de `dados-agente.ts`)

**Interfaces:**
- Consumes: Task 5 e `ROTULO_AJUSTE`/`CLASSE_AJUSTE` de `@glpi/shared`; padrões visuais de `liberacao-em-etapas.tsx`, `components/maquinas/ajustes.tsx` (lista de ajustes com classes) e `lote-msinfo.tsx` (seleção de máquinas); hooks `useEnvio`, `api`, `mensagemDeErro`.
- Produces: página `<Lotes />` com a lista de lotes (andamento: concluídas, em andamento, na fila, puladas, com falha; atualiza sozinha a cada poucos segundos enquanto houver lote ativo), detalhe por máquina (estado, ajuste atual, `ROTULO_MOTIVO_PULO`), botões "Cancelar lote" e "Refazer puladas e com falha" (só com `aplicar_ajustes`), diálogo "Novo lote" (cliente, máquinas com "marcar todas", pacote ou ajustes soltos, aplicar ou desfazer, resumo "N máquinas entram, M serão puladas" e campo da frase quando exigida) e seção "Pacotes" (criar, editar, apagar).

- [ ] **Step 1: Teste e2e que falha** (celular e computador): sem lote aparece "Nenhum lote ainda."; criar pacote com dois ajustes simples; "Novo lote" com as três máquinas do seed e o pacote: o botão "Lançar lote" só habilita com ao menos uma máquina; com um ajuste de `AJUSTES_SEM_DESFAZER` aparece o campo da frase e o botão fica fechado até digitar `sim quero aplicar em 3 máquinas`; depois de lançar, o cartão mostra os contadores e, por máquina, o estado; "Cancelar lote" pede confirmação e leva as máquinas na fila a "Cancelada"; técnico sem `aplicar_ajustes` vê a lista mas não os botões de escrita; nenhuma rolagem horizontal em 360 px (`semRolagemHorizontal`). O e2e **não** espera as máquinas aplicarem de verdade (o agente real não existe no e2e): confere só o que a fila e o banco mostram logo após o lançamento.
- [ ] **Step 2:** `pnpm --filter @glpi/web exec playwright test e2e/lote-de-ajustes.spec.ts --project=celular --project=desktop`. Esperado: FALHA.
- [ ] **Step 3:** Implementar a página e os componentes; linguagem de tarefa nos botões ("Novo lote", "Lançar lote", "Cancelar lote", "Refazer puladas e com falha"); erros em português; modo escuro.
- [ ] **Step 4:** mesmo comando; `pnpm --filter @glpi/web exec tsc --noEmit`; conferir uma captura da tela no celular e no computador. Esperado: PASSA e visual conferido.
- [ ] **Step 5: Commit** `feat: Lotes screen with packages and the batch queue`.

### Task 7: Fechamento

**Files:** Modify `docs/progresso.md`, `docs/glossario.md`, `docs/ajustes-do-windows.md` (um parágrafo sobre lote e pacote).

- [ ] **Step 1:** `pnpm test` (suíte completa, com isolamento) e `pnpm --filter @glpi/web exec playwright test e2e/lote-de-ajustes.spec.ts e2e/ajustes.spec.ts e2e/ajustes-em-lote.spec.ts --project=celular --project=desktop`. Esperado: tudo verde, nenhum teste pulado.
- [ ] **Step 2:** `/security-review` no diff (CLAUDE.md seção 1: a função do sistema assume a identidade de um usuário e a `0072` troca a assinatura de `acao_remota_pedir`). Corrigir o que aparecer; relatório em português.
- [ ] **Step 3:** Registrar em `docs/progresso.md` (o que foi feito, o desvio do `cliente_id`, decisões, pendências) e os termos **pacote (de ajustes)** e **lote (de ajustes)** em `docs/glossario.md`.
- [ ] **Step 4: Commit** `docs: record the tweak batch`. **Não** fazer push nem deploy sem o David.

---

## Revisão do plano contra o desenho

- Cobertura: pacote ordenado e só do catálogo (Tasks 1, 2); lote de até 100 máquinas com fila no servidor, uma ação por vez e parada na primeira falha (Tasks 3, 4); pulos com motivo e "refazer" (Tasks 3, 4, 5); limite de 20 por hora contando o lote uma vez (Task 3); confirmação por frase (Tasks 1, 5, 6); tela com andamento e cancelar (Task 6); bloqueio por máquina (Task 3); isolamento (Tasks 2, 3, 5).
- Nomes conferidos entre tarefas: `lote_ajustes_lancar`, `lote_ajustes_cancelar`, `lote_ajustes_refazer`, `lote_ajustes_avancar`, `pacote_ajustes_salvar`, `pacote_ajustes_apagar`, `avancarLotes`, `rotasLotes`, `criarLoteSchema`, `criarPacoteSchema`, `fraseDoLote`, `loteExigeFrase`, `ROTULO_MOTIVO_PULO`.
- Proporção: sem corpo de código; os pontos de decisão estão nas assinaturas e nos testes.

## Execução

Recomendo a forma **Native** (eu implemento aqui e faço a revisão final): as Tasks 2 a 4 escrevem a mesma migração e as mesmas funções, e a Task 4 depende dos nomes exatos das Tasks 2 e 3.
