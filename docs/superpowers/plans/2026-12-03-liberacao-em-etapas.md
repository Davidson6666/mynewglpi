# Liberação em etapas do agente (piloto e pausa automática) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Oferecer uma versão publicada do agente só a clientes e máquinas escolhidos (piloto), com pausa automática quando as máquinas que atualizaram somem, e promoção a estável com um clique.

**Architecture:** Duas tabelas novas (`agente_pilotos`, `agente_piloto_alvos`) mexidas só por funções `SECURITY DEFINER`. As três funções do banco que hoje leem a versão estável passam a chamar um ajudante comum, `agente_versao_para`, que decide pelo piloto, depois pela estável. Uma função do banco (`agente_liberacao_conferir`) faz a pausa e uma tarefa da API, a cada minuto, chama a função e avisa o Telegram. A tela "Versões do agente" ganha a seção "Liberação em etapas".

**Tech Stack:** TypeScript estrito, Fastify, Drizzle, PostgreSQL com RLS e funções SQL, React, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-03-liberacao-em-etapas-design.md` (aprovado pelo David em 2026-12-03). Base: seção 1 de `docs/superpowers/specs/2026-11-28-operacao-da-frota-design.md`.

## Global Constraints

- Permissão de tudo: **`gerenciar_configuracoes`** (admin), a mesma de `agente_distribuicao_definir`. Nenhuma permissão é criada ou alterada.
- Um piloto `ativo` ou `pausado` por plataforma; 1 a **200** alvos; cada alvo é um cliente inteiro (`maquinaId` nulo) ou uma máquina.
- Pausa: **2 ou mais** e **30% ou mais** das máquinas que atualizaram nos últimos **60 minutos** (e depois de `medir_desde`) ficam **20 minutos ou mais** sem batimento. Constantes nomeadas dentro da função.
- Piloto `pausado` não oferece **nada** aos alvos. A pausa nunca desfaz, remove, rebaixa nem apaga a versão estável.
- O agente recusa versão que não é maior (`versao_nao_maior`): as funções de oferta devolvem "nenhuma" quando a versão a oferecer **não é maior** que `agentes.versao`.
- Aviso no Telegram: só plataforma, versão, contagens e link. Nunca nome de máquina nem de cliente.
- Nada exige versão nova do agente. Tabelas novas sem escrita direta da aplicação, RLS ligada. Código em inglês, textos da interface em português do Brasil, botões em linguagem de tarefa, sem rolagem horizontal no celular.

## Review Focus

- Cliente-alvo inteiro **e** uma máquina desse mesmo cliente na lista: a máquina recebe a oferta uma vez, sem erro nem duplicata.
- Piloto pausado ou encerrado e a máquina já está numa versão **maior** que a estável: resposta "nenhuma", sem gravar evento `recusada`.
- Segundo piloto na mesma plataforma enquanto há um `ativo` ou `pausado`: recusado com mensagem clara em português, nada criado.
- Máquina sem agente, com agente revogado ou sem nenhum batimento (`ultimo_contato_em` nulo): nunca conta como "atualizou" nem como "sem sinal" por engano.
- Estável pausada automaticamente enquanto há piloto ativo na mesma plataforma: os dois são independentes; o alvo do piloto continua recebendo o piloto.

## File Structure

- Create: `packages/shared/src/agente-piloto.ts` e `agente-piloto.test.ts`; Modify: `packages/shared/src/index.ts`, `packages/shared/src/auditoria.ts` (valores novos de auditoria).
- Create: `apps/api/drizzle/0071_liberacao_em_etapas.sql` (+ entrada em `drizzle/meta/_journal.json`); Modify: `apps/api/src/db/schema.ts`.
- Create: `apps/api/src/agente/pilotos.ts` (rotas) e `apps/api/src/agente/liberacao-vigia.ts` (tarefa); Modify: `apps/api/src/app.ts`, `apps/api/src/chamados/tarefas.ts`.
- Create: testes `apps/api/test/agente-piloto-banco.test.ts`, `agente-piloto-oferta.test.ts`, `agente-liberacao-conferir.test.ts`, `agente-piloto-api.test.ts`, `agente-piloto.isolamento.test.ts`, `agente-liberacao-vigia.test.ts`.
- Create: `apps/web/src/components/agente/liberacao-em-etapas.tsx`; Modify: `apps/web/src/paginas/agente-versoes.tsx`; Create: `apps/web/e2e/agente-piloto.spec.ts`.
- Modify: `docs/progresso.md`, `docs/glossario.md` (termo "piloto").

## Interfaces

```ts
// packages/shared/src/agente-piloto.ts
export const ESTADOS_PILOTO = ['ativo', 'pausado', 'encerrado', 'promovido'] as const;
export type EstadoPiloto = (typeof ESTADOS_PILOTO)[number];
export const MAX_ALVOS_PILOTO = 200;
export const alvoPilotoSchema;      // { clienteId: uuid, maquinaId: uuid | null }, strict
export const criarPilotoSchema;     // { plataforma, versaoId: uuid, alvos: alvo[1..200], motivo: 3..300 }, strict
export const motivoPilotoSchema;    // { motivo: 3..300 }, strict
export interface PilotoDoAgente {
  id: string; plataforma: PlataformaAgente; versaoId: string; versao: string; estado: EstadoPiloto;
  motivo: string | null; criadoEm: string; medirDesde: string;
  alvos: { clienteId: string; clienteNome: string; maquinaId: string | null; maquinaNome: string | null }[];
  andamento: { maquinas: number; atualizaram: number; online: number; semSinal: number };
}
export function textoDaPausa(p: { tipo: 'piloto' | 'estavel'; plataforma: string; versao: string; atualizaram: number; semSinal: number }, appUrl: string): string;
```

```sql
-- migração 0071
agente_versao_maior(p_a text, p_b text) RETURNS boolean            -- IMMUTABLE, semver a > b
agente_versao_para(a agentes) RETURNS agente_versoes                -- piloto -> estável; linha nula = nada a oferecer
agente_piloto_criar(p_plataforma text, p_versao_id uuid, p_alvos jsonb, p_motivo text) RETURNS uuid
agente_piloto_retomar(p_id uuid, p_motivo text) RETURNS void
agente_piloto_promover(p_id uuid, p_motivo text) RETURNS void
agente_piloto_encerrar(p_id uuid, p_motivo text) RETURNS void
agente_liberacao_conferir() RETURNS TABLE (tipo text, referencia_id uuid, plataforma text, versao text, atualizaram integer, sem_sinal integer)
```

## Tasks

### Task 1: Tipos, esquemas e texto (shared)

**Files:** Create `packages/shared/src/agente-piloto.ts`, `agente-piloto.test.ts`; Modify `index.ts`, `auditoria.ts`.

**Interfaces:** Produces tudo da seção "packages/shared" acima, mais os valores de auditoria `agente_piloto_criado`, `agente_piloto_pausado`, `agente_piloto_retomado`, `agente_piloto_promovido`, `agente_piloto_encerrado` em `ACOES_AUDITORIA`.

- [ ] **Step 1: Testes que falham** em `agente-piloto.test.ts`: `criarPilotoSchema` recusa 0 alvos, 201 alvos, motivo de 2 letras, campo extra, `versaoId` que não é uuid; aceita 200 alvos com `maquinaId: null`. `textoDaPausa({ tipo: 'piloto', plataforma: 'windows-amd64', versao: '0.29.0', atualizaram: 5, semSinal: 3 }, 'https://x.test')` é exatamente `Liberação do agente pausada: piloto 0.29.0 (windows-amd64): 3 de 5 máquinas que atualizaram ficaram sem sinal.\nhttps://x.test/agente/versoes` (e `estável` no lugar de `piloto` para `tipo: 'estavel'`; confirmar o caminho real da página em `apps/web/src/rotas.tsx` antes de fixar o texto).
- [ ] **Step 2:** `pnpm --filter @glpi/shared test -- agente-piloto`. Expected: FAIL (módulo não existe).
- [ ] **Step 3:** Implementar o módulo com os nomes da seção Interfaces, no estilo de `definirEstavelSchema` em `agente-atualizacao.ts`; exportar no `index.ts`; acrescentar os cinco valores de auditoria.
- [ ] **Step 4:** mesmo comando. Expected: PASS; depois `pnpm --filter @glpi/shared exec tsc --noEmit`.
- [ ] **Step 5: Commit** `feat: shared types, schemas and text of the pilot release`.

### Task 2: Migração 0071, tabelas e funções de escrita

**Files:** Create `apps/api/drizzle/0071_liberacao_em_etapas.sql`; Modify `drizzle/meta/_journal.json` (idx 71, `when` maior que o de 0070), `apps/api/src/db/schema.ts`; Test `apps/api/test/agente-piloto-banco.test.ts`.

**Interfaces:** Consumes: Task 1 (valores de auditoria). Produces: as tabelas, a coluna `agente_distribuicao.pausa_automatica_em`, `agente_versao_maior`, as quatro funções `agente_piloto_*`.

- [ ] **Step 1: Testes que falham** (`agente-piloto-banco.test.ts`, como admin via `comoApp`, com versões gravadas por `gravarVersao` como em `agente-atualizacao.test.ts`):
  - criar com 2 alvos (1 cliente, 1 máquina) retorna uuid, estado `ativo`, `medir_desde` agora e uma linha em `auditoria` (`agente_piloto_criado`) sem texto de cliente;
  - recusa: segundo piloto na plataforma (`ativo` ou `pausado`); versão de outra plataforma; versão **não maior** que a estável quando há estável; 0 e 201 alvos; alvo com máquina de outro cliente (chave composta); usuário sem `gerenciar_configuracoes` (técnico e gestor) → `sem_permissao`;
  - `retomar` só de `pausado` (volta a `ativo`, `medir_desde = now()`); `encerrar` de `ativo` ou `pausado`; `promover` só de `ativo`: a estável da plataforma passa a ser a versão do piloto (e limpa `pausa_automatica_em`) e o piloto fica `promovido`; cada ação audita;
  - `agente_versao_maior('0.10.0', '0.9.9')` é verdadeiro, `('0.9.9','0.9.9')` falso.
- [ ] **Step 2:** `pnpm --filter @glpi/api test -- agente-piloto-banco`. Expected: FAIL.
- [ ] **Step 3:** Escrever a migração: tabelas conforme o desenho (índice único parcial de piloto vivo por plataforma; únicos de alvo; chave composta `(maquina_id, cliente_id)`), RLS ligada com leitura só para equipe com `app_tem_permissao('gerenciar_configuracoes')`, sem `GRANT` de escrita; `ALTER TYPE acao_auditoria ADD VALUE` para os cinco valores; coluna `pausa_automatica_em`; as funções, todas `SECURITY DEFINER SET search_path = public, pg_temp`, com `REVOKE ALL ... FROM PUBLIC` e `GRANT EXECUTE ... TO glpi_app`. Espelhar as tabelas em `schema.ts`. Seguir o padrão de `agente_distribuicao_definir` (0025) e de `0070_alertas_da_frota.sql`.
- [ ] **Step 4:** mesmo comando. Expected: PASS.
- [ ] **Step 5: Commit** `feat: tables and write functions of the pilot release`.

### Task 3: As três funções de oferta seguem o piloto

**Files:** Modify `apps/api/drizzle/0071_liberacao_em_etapas.sql` (acrescentar ao fim); Test `apps/api/test/agente-piloto-oferta.test.ts`.

**Interfaces:** Consumes: Task 2. Produces: `agente_versao_para(a agentes)` e as três funções reescritas (mesmas assinaturas de `agente_atualizacao_oferta`, `agente_atualizacao_arquivo`, `agente_dica_de_atualizacao` em `0054_agente_legado.sql`).

- [ ] **Step 1: Testes que falham** (com `AgenteFalso` e o padrão de `agente-atualizacao.test.ts`; estável 0.6.0, piloto 0.7.0; máquina A é alvo, máquina B não):
  - oferta, arquivo e dica da máquina A entregam 0.7.0; as da máquina B entregam 0.6.0; o arquivo de 0.7.0 pedido por B é `nao_encontrado`;
  - cliente-alvo inteiro vale para máquina criada **depois** do piloto; cliente-alvo e a máquina dele na lista ao mesmo tempo: uma oferta só;
  - piloto `pausado`: A recebe `nenhuma` (e dica nula); `encerrado` e `promovido`: A volta a receber a estável;
  - máquina cujo `agentes.versao` já é 0.7.0 e a estável é 0.6.0: `nenhuma`, **sem** linha nova em `agente_atualizacoes`;
  - estável com `pausa_automatica_em` preenchida: `nenhuma` para quem não é alvo; alvo de piloto ativo ainda recebe o piloto;
  - agente de outra plataforma não vê o piloto de `windows-amd64`.
- [ ] **Step 2:** `pnpm --filter @glpi/api test -- agente-piloto-oferta`. Expected: FAIL.
- [ ] **Step 3:** Implementar `agente_versao_para` conforme as regras acima e reescrever as três funções para usá-lo (`CREATE OR REPLACE`, mesmas assinaturas e mesmos `GRANT`). O comportamento para quem não é alvo não pode mudar: rodar também `agente-atualizacao.test.ts`, `agente-dica-atualizacao.test.ts` e `agente-legado-plataforma.test.ts`.
- [ ] **Step 4:** os quatro arquivos de teste. Expected: PASS.
- [ ] **Step 5: Commit** `feat: update offer, file and hint follow the pilot of the machine`.

### Task 4: Pausa automática (função do banco)

**Files:** Modify `0071_liberacao_em_etapas.sql` (acrescentar; ajustar as restrições de `alertas_da_frota` para `tipo IN ('geral','cliente','liberacao')` e `chave` aceitar `liberacao:<uuid>`); Test `apps/api/test/agente-liberacao-conferir.test.ts`.

**Interfaces:** Consumes: Task 2-3. Produces: `agente_liberacao_conferir()` (só `glpi_sistema`), devolve **uma linha por pausa nova**.

- [ ] **Step 1: Testes que falham** (cria máquinas com agente, linhas em `agente_atualizacoes` com `ocorrida_em` e `ultimo_contato_em` controlados; chama a função como `sistema`):
  - 5 atualizaram, 2 sem sinal há 25 min (40%): pausa o piloto e devolve `('piloto', id, plataforma, '0.7.0', 5, 2)`; segunda chamada devolve vazio;
  - 10 atualizaram, 2 sem sinal (20%): não pausa; 2 atualizaram, 1 sem sinal (50%, mas só 1): não pausa; 3 de 10 (30%, 3 máquinas): pausa;
  - atualização de 61 minutos atrás, ou anterior a `medir_desde`, não entra na conta; `ultimo_contato_em` nulo conta como sem sinal; máquina com agente revogado não conta;
  - mesma regra para a estável recém-oferecida: preenche `pausa_automatica_em`, **mantém** `versao_estavel_id`, devolve tipo `estavel`; estável já pausada não repete;
  - piloto e estável da mesma plataforma pausam de forma independente;
  - audita `agente_piloto_pausado` (para a estável, usar a ação existente `agente_distribuicao_alterada`) com `usuario_id` nulo e só contagens;
  - `glpi_app` e usuários não podem chamar a função (`permission denied`).
- [ ] **Step 2:** `pnpm --filter @glpi/api test -- agente-liberacao-conferir`. Expected: FAIL.
- [ ] **Step 3:** Implementar a função com as constantes nomeadas (`v_janela`, `v_silencio`, `v_min_maquinas`, `v_min_percentual`), concedida a `glpi_sistema`. "Sem sinal" é `ultimo_contato_em IS NULL OR ultimo_contato_em < now() - v_silencio`.
- [ ] **Step 4:** mesmo comando. Expected: PASS.
- [ ] **Step 5: Commit** `feat: automatic pause of the release when updated machines go silent`.

### Task 5: Tarefa que confere e avisa

**Files:** Create `apps/api/src/agente/liberacao-vigia.ts`; Modify `apps/api/src/chamados/tarefas.ts`; Test `apps/api/test/agente-liberacao-vigia.test.ts`.

**Interfaces:** Consumes: Task 4 e `textoDaPausa` (Task 1), `Telegram` (`apps/api/src/chamados/telegram.ts`), `frota_alerta_registrar` (0070). Produces: `conferirLiberacao(d: { db: Db; telegram: Telegram; appUrl: string }): Promise<void>`.

- [ ] **Step 1: Testes que falham** (`TelegramFalso`): uma pausa gera **uma** mensagem exatamente igual a `textoDaPausa`, sem nome de cliente nem de máquina, e uma linha em `alertas_da_frota` (`tipo: 'liberacao'`, `chave: 'liberacao:<id>'`, `modo: 'enviado'`); a chamada seguinte não envia de novo; Telegram falhando grava `modo: 'falhou'` com código curto e **não** reverte a pausa; `executarTarefas` chama a conferência **mesmo com `frotaVigiaAtivo` desligado** (a pausa é proteção).
- [ ] **Step 2:** `pnpm --filter @glpi/api test -- agente-liberacao-vigia`. Expected: FAIL.
- [ ] **Step 3:** Implementar `conferirLiberacao` e chamá-la em `executarTarefas`, antes do vigia de queda e depois das retenções; falha dela é relatada pelo registrador de erros e nunca para as tarefas anteriores.
- [ ] **Step 4:** mesmo comando mais `pnpm --filter @glpi/api exec tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: scheduled check that pauses the release and tells the Telegram`.

### Task 6: API do piloto

**Files:** Create `apps/api/src/agente/pilotos.ts`; Modify `apps/api/src/app.ts` (registrar ao lado de `rotasDistribuicaoAgente`); Test `apps/api/test/agente-piloto-api.test.ts`, `apps/api/test/agente-piloto.isolamento.test.ts`.

**Interfaces:** Consumes: Tasks 1-2. Produces: `GET /api/agente/pilotos` (lista os pilotos `ativo` e `pausado` com `PilotoDoAgente`, mais o último encerrado ou promovido de cada plataforma), `POST /api/agente/pilotos` (`criarPilotoSchema`), `POST /api/agente/pilotos/:id/retomar|promover|encerrar` (`motivoPilotoSchema`); todas com `exigir('gerenciar_configuracoes')`, mensagens de erro em português claro (404 "Esse piloto não existe.", 409 "Já existe um piloto nesta plataforma.", 422 "A versão do piloto precisa ser mais nova que a estável.").

- [ ] **Step 1: Testes que falham:** admin cria, lista, pausa por SQL de teste, retoma, promove e encerra; `andamento` bate com as máquinas montadas (alvos, atualizaram, online, semSinal); técnico e gestor recebem 403 em todas as rotas; corpo com campo extra é 400; sem login é 401. **Isolamento** (arquivo `.isolamento.test.ts`): usuário de cliente nunca lê as tabelas nem as rotas; máquina de outro cliente nunca entra como alvo; `GET` não devolve alvo de cliente nenhum além do que o admin vê (admin vê todos).
- [ ] **Step 2:** `pnpm --filter @glpi/api test -- agente-piloto-api agente-piloto.isolamento`. Expected: FAIL.
- [ ] **Step 3:** Implementar as rotas no estilo de `distribuicao.ts` (chamar as funções do banco por `req.comoUsuario`, traduzir os erros conhecidos para `ErroHttp`).
- [ ] **Step 4:** mesmo comando. Expected: PASS.
- [ ] **Step 5: Commit** `feat: pilot release API for administrators`.

### Task 7: Tela "Liberação em etapas"

**Files:** Create `apps/web/src/components/agente/liberacao-em-etapas.tsx`; Modify `apps/web/src/paginas/agente-versoes.tsx`; Test `apps/web/e2e/agente-piloto.spec.ts` (seguir `agente-versoes.spec.ts` e `frota.spec.ts`).

**Interfaces:** Consumes: Task 6 e `PilotoDoAgente`. Produces: componente `<LiberacaoEmEtapas plataforma={...} versoes={...} />` dentro da página.

- [ ] **Step 1: Teste e2e que falha** (celular e computador): sem piloto aparece "Nenhum piloto agora" e o botão "Oferecer em piloto…"; o diálogo lista só versões **publicadas e mais novas que a estável**, deixa buscar cliente e máquina, mostra quantos alvos foram escolhidos e só habilita "Oferecer" com ao menos um alvo e motivo; depois de criar, o cartão mostra versão, estado, alvos e o andamento (atualizaram, online, sem sinal); em piloto pausado aparece o motivo e "Retomar"; "Promover para estável" e "Encerrar piloto" pedem confirmação; técnico não vê a página (já é só admin); nenhuma rolagem horizontal em 360 px.
- [ ] **Step 2:** `pnpm --filter @glpi/web exec playwright test e2e/agente-piloto.spec.ts`. Expected: FAIL.
- [ ] **Step 3:** Implementar o componente seguindo `docs/design.md` e o padrão de carregamento de `agente-versoes.tsx`; botões "Oferecer em piloto…", "Retomar", "Promover para estável", "Encerrar piloto"; mensagens de erro em português, sem códigos; modo escuro.
- [ ] **Step 4:** mesmo comando; depois `pnpm --filter @glpi/web exec tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: pilot release section in the agent versions page`.

### Task 8: Fechamento

**Files:** Modify `docs/progresso.md`, `docs/glossario.md`.

- [ ] **Step 1:** `pnpm test` (suíte completa, com isolamento) e o e2e de agente e frota. Expected: tudo verde, nenhum teste pulado.
- [ ] **Step 2:** `/security-review` no diff (CLAUDE.md seção 1: toca o que o agente recebe e a comunicação com o servidor). Corrigir o que aparecer; relatório em português.
- [ ] **Step 3:** Registrar em `docs/progresso.md` (o que foi feito, decisões, pendências) e o termo **piloto** em `docs/glossario.md`.
- [ ] **Step 4: Commit** `docs: record the pilot release`. **Não** fazer push nem deploy sem o David: a migração 0071 mexe em funções que o agente usa em produção.

---

## Decisões em aberto (David decide antes da Task 2)

1. **Versão do piloto precisa ser maior que a estável.** O desenho não diz; é a minha escolha (um piloto mais velho que a estável não serve para nada e só geraria recusas). Posso tirar a regra se você quiser poder testar uma versão igual.
2. **Aviso da pausa reaproveita `alertas_da_frota`** (a migração 0071 muda duas restrições dessa tabela). A alternativa é uma tabela só para isso.
3. **Deploy:** a migração reescreve `agente_atualizacao_oferta`, `agente_atualizacao_arquivo` e `agente_dica_de_atualizacao`, que as 154+ máquinas chamam. Só vou mandar para o servidor com o seu OK explícito, e depois confiro uma máquina real pedindo a oferta.

## Revisão do plano contra o desenho

- Cobertura: piloto de máquinas e clientes (Tasks 2, 3, 6, 7); três funções (Task 3); pausa para piloto e estável (Task 4); aviso no Telegram (Task 5); tela e confirmações (Task 7); testes obrigatórios do desenho, incluindo isolamento (Tasks 2-6).
- Nomes conferidos entre tarefas: `agente_versao_para`, `agente_liberacao_conferir`, `conferirLiberacao`, `textoDaPausa`, `PilotoDoAgente`, `criarPilotoSchema`.
- Proporção: sem corpo de código; os pontos de decisão estão nos testes e nas assinaturas.

## Execução

Plano pronto. Recomendo a forma **Native** (eu implemento aqui e faço uma revisão final), porque as tarefas 2 a 4 dependem do mesmo arquivo de migração e das mesmas funções.
