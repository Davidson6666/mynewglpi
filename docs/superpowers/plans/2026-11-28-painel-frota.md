# Painel "Frota" (frente 3 da operação da frota) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (inline). Steps use checkbox (`- [ ]`) syntax.

**Goal:** uma página **Frota** que mostra, num lugar só, quantas máquinas estão em cada versão do agente, quais clientes têm máquinas paradas e quais máquinas estão sem contato (separando "nunca falou" de "parou de falar").

**Architecture:** uma função pura em `packages/shared` (`resumoDaFrota`) faz toda a conta e é testada sem banco; a API só lê as máquinas (com o agente ativo), pelo RLS, e chama a função; a página só desenha. Sem tabela nova e sem migração.

**Tech Stack:** TypeScript, Fastify + Drizzle (API), React + Tailwind (web), vitest e Playwright.

**Spec:** `docs/superpowers/specs/2026-11-28-operacao-da-frota-design.md` (seção 3).

## Global Constraints

- Permissão `ver_relatorios` (admin e gestor), a mesma de Relatórios; técnico e cliente recebem 403.
- Só máquinas `ativo` e não `pendente_aprovacao`. "Com agente" = `statusAgente === 'com_agente'`. "Online" = `estadoDoAgente(...) === 'online'` (15 minutos, `MINUTOS_SEM_CONTATO_OFFLINE`).
- Nenhuma tela de operação com rolagem horizontal no celular (`CLAUDE.md` seção 8). Português do Brasil na interface; código e comentários em inglês.
- O painel não mostra dado de chamado nem de pessoa; só nome da máquina, cliente, versão e contatos.

## Review Focus

- Máquina `com_agente` com `ultimoContatoEm` nulo é "nunca falou", e não "parou de falar" (e nunca vira "dias parada" negativo).
- Versão ausente ou fora do formato aparece como "desconhecida", sem quebrar a ordenação.
- Cliente sem máquina com agente não aparece na tabela por cliente com percentual `NaN`.
- Gestor sem nenhum cliente (banco vazio) recebe tudo zerado e listas vazias, não erro.
- Cliente do portal e técnico não acessam (403), e o gestor vê clientes de todas as carteiras.

---

### Task 1: `resumoDaFrota` (função pura)

**Files:**
- Create: `packages/shared/src/frota.ts`, `packages/shared/src/frota.test.ts`
- Modify: `packages/shared/src/index.ts` (exportar `./frota.js`)

**Interfaces:**
- Produces:
  - `interface MaquinaDaFrota { id: string; nome: string; clienteId: string; clienteNome: string; statusAgente: string; ultimoContatoEm: string | null; versao: string | null }`
  - `interface ResumoDaFrota { geradoEm: string; totais: { maquinas: number; semAgente: number; comAgente: number; online: number; offline: number; nuncaFalaram: number }; porVersao: { versao: string; maquinas: number; online: number; percentual: number }[]; porCliente: { clienteId: string; clienteNome: string; maquinas: number; comAgente: number; online: number; offline: number; offlineMais1Dia: number; offlineMais7Dias: number; versoes: string[] }[]; semContato: { maquinaId: string; nome: string; clienteId: string; clienteNome: string; versao: string; ultimoContatoEm: string | null; situacao: 'nunca_falou' | 'parou_de_falar'; diasParada: number | null }[] }`
  - `function resumoDaFrota(maquinas: MaquinaDaFrota[], agora?: Date): ResumoDaFrota`

- [ ] **Step 1: Write the failing tests** (`frota.test.ts`) with a small known fleet (6 machines, 2 clients, 3 versions, one with no agent, one that never spoke, one stopped 8 days ago, one stopped 2 days ago). Assertions: `totais` exact; `porVersao` ordered from the newest version, `percentual` over the machines WITH agent (1 decimal), version `null` becomes `"desconhecida"` and goes last; `porCliente` ordered by `offlineMais1Dia` desc then name, with `versoes` sorted newest first; `semContato` has only machines with agent that are offline, `parou_de_falar` oldest first (`diasParada` = whole days), then `nunca_falou` with `diasParada: null`; empty input gives zeros and empty lists; no `NaN` anywhere.
- [ ] **Step 2: Run** `pnpm --filter @glpi/shared exec vitest run src/frota.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `resumoDaFrota` in `frota.ts`, reusing `estadoDoAgente` from `agente.ts`. Version order: split on `.`, compare numbers; anything not `^\d+(\.\d+){0,3}$` is "desconhecida".
- [ ] **Step 4: Run the test.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: pure summary of the fleet (versions, clients, machines without contact)`.

### Task 2: API `GET /api/frota/resumo`

**Files:**
- Create: `apps/api/src/frota/rotas.ts`, `apps/api/test/frota.test.ts`
- Modify: `apps/api/src/app.ts` (register `rotasFrota(app)`), `docs/rotas.md`

**Interfaces:**
- Consumes: `resumoDaFrota`, `MaquinaDaFrota`, `ResumoDaFrota` (Task 1).
- Produces: `GET /api/frota/resumo` → `ResumoDaFrota`, config `exigir('ver_relatorios')`.

- [ ] **Step 1: Write the failing API test** (`frota.test.ts`, pattern of `painel-gestor.test.ts`): known fleet created with `criarCliente`, `criarMaquina` (+ `owner.db` for `statusAgente`, `ultimoContatoEm`, and an active row in `agentes` with the version) across TWO clients. Assert: manager sees both clients and the exact numbers; a machine `ativo = false` and one `pendente_aprovacao` are not counted; a revoked agent does not give its version; technician (`['tecnico']`) and a portal user get 403; no cookie gets 401; empty database gives zeros.
- [ ] **Step 2: Run** `pnpm --filter @glpi/api exec vitest run test/frota.test.ts`. Expected: FAIL (404).
- [ ] **Step 3: Implement** the route: `req.comoUsuario` selects machines (`ativo`, not `pendenteAprovacao`) with the client name and a left join of the active agent (`revogadoEm is null`) for `versao`; map to `MaquinaDaFrota`; return `resumoDaFrota(linhas)`. Register in `app.ts`; add the row to `docs/rotas.md`.
- [ ] **Step 4: Run the test.** Expected: PASS; also `pnpm --filter @glpi/api exec tsc --noEmit`.
- [ ] **Step 5: Commit** `feat: GET /api/frota/resumo (fleet summary for managers)`.

### Task 3: Página Frota

**Files:**
- Create: `apps/web/src/paginas/frota.tsx`, `apps/web/src/paginas/frota-filtro.ts`, `apps/web/src/paginas/frota-filtro.test.ts`, `apps/web/e2e/frota.spec.ts`
- Modify: `apps/web/src/rotas.tsx` (route `/frota`, `ExigePermissao permissoes={['ver_relatorios']}`), `apps/web/src/components/layout/casca.tsx` (menu "Frota", only with `ver_relatorios`)

**Interfaces:**
- Consumes: `ResumoDaFrota` (Task 1), `GET /api/frota/resumo` (Task 2).
- Produces: `filtrarSemContato(lista, { clienteId: string; minimo: 'todos' | 'mais_1_dia' | 'mais_7_dias'; busca: string }): ResumoDaFrota['semContato']`.

- [ ] **Step 1: Write the failing unit test** for `filtrarSemContato` (client filter, minimum days, accent-insensitive search by machine name, "nunca falou" kept under "todos" and removed by the day filters).
- [ ] **Step 2: Run** `pnpm --filter @glpi/web exec vitest run src/paginas/frota-filtro.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the filter, then the page: cards of totals; "Por versão" with a bar per version; "Por cliente" as a list (not a wide table) with the counters; "Sem contato" with the filters and rows that wrap on the phone (name, client, version, last contact, "parou há N dias" or "nunca falou"). Loading and error states like the other pages.
- [ ] **Step 4: Write the e2e** (`frota.spec.ts`, phone and desktop): manager opens "Frota" from the menu, sees the totals and a version of the seeded fleet, filters the list by a client, no horizontal scroll; a technician does not see the menu item and is sent away from `/frota`.
- [ ] **Step 5: Run** unit, `tsc --noEmit`, and `pnpm --filter @glpi/web exec playwright test e2e/frota.spec.ts`. Expected: PASS.
- [ ] **Step 6: Commit** `feat: Frota page (versions, clients, machines without contact)`.

### Task 4: Docs e fechamento

- [ ] Update `docs/progresso.md` (what exists, what was proven) and add the "Frota" screen to `docs/glossario.md` if a new term appears; run the full API isolation test (`test/acesso-cliente.isolamento.test.ts`) and the quick suites; commit.
