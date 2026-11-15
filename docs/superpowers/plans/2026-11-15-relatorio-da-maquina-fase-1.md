# Relatório da máquina, fase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (inline). Steps use checkbox syntax.

**Goal:** from the inventory the system already has, say for each machine whether to keep it, upgrade a part, upgrade with a new board, or replace it; list the recommendations in order, with the confidence, what is missing and what to check on site; show approximate prices from a table the team fills (and that the Mercado Livre routine will fill later).

**Architecture:** pure shared module `upgrade.ts` (processor profile, memory kind, verdict, recommendations) with reference tables in code; migration 0064 with `precos_de_referencia` (manual now, automatic later) and `maquina_memoria_manual` (the technician corrects the memory kind); API `GET /api/maquinas/:id/upgrade`, prices and manual memory routes; tab "Upgrade" in the machine page and a page "Preços" for the team. No agent change in this phase (slots, socket, EDID come with agent 0.24.0).

**Spec:** `docs/superpowers/specs/2026-11-14-relatorio-da-maquina-design.md` (approved by David 2026-11-14, "aprovo tudo"; price research by Mercado Livre API and stores, terms checked first; 2026-11-15: "deixa tudo pronto e depois eu só preencho").

## Global Constraints

- The verdict never invents: a part the inventory does not carry is "dado que falta", not a guess. Unknown processor models get confidence "baixa".
- Notebook with soldered processor (U, Y, H... suffix) is "provavelmente soldado", never "sim" without the socket reading.
- Prices come only from `precos_de_referencia` (manual or, later, the routine); no price means "preço ainda não cadastrado". Money in integer cents. The report shows the date of the price.
- Team only, inside the portfolio; prices are edited with `fazer_orcamentos`; the memory kind with `editar_maquinas`. No new permission.
- Mercado Livre credentials only in environment variables (`MERCADOLIVRE_CLIENT_ID`, `MERCADOLIVRE_CLIENT_SECRET`), never in the repository or in the chat; the price routine stays OFF (`PRECOS_AUTOMATICOS_ATIVO=false`) until David fills them and the rate limit is confirmed.

## Review Focus

- A machine whose processor is not recognized: confidence "baixa", never a firm "trocar".
- A notebook never gets "upgrade_com_placa" (the board is the machine): it is upgrade or replace.
- Memory kind: reading beats deduction beats nothing; the technician correction beats all.
- Another customer's machine: 404.

### Task 1: shared analysis
**Files:** Create `packages/shared/src/upgrade.ts`, `upgrade.test.ts`; export from `index.ts`.
- [ ] failing tests (profile, memory kind, verdict, recommendations, prices); implement; commit.

### Task 2: database
**Files:** `apps/api/drizzle/0064_precos_e_memoria.sql`, journal, schema; Test `apps/api/test/upgrade-banco.test.ts`.
- [ ] prices table (read: team; write by function with `fazer_orcamentos`), manual memory table; commit.

### Task 3: API
**Files:** `apps/api/src/upgrade/rotas.ts`; Test `apps/api/test/upgrade-api.test.ts`.
- [ ] `GET /api/maquinas/:id/upgrade`, `GET /api/precos`, `PUT /api/precos/:chave`, `PUT /api/maquinas/:id/memoria`; isolation; commit.

### Task 4: screens
**Files:** tab "Upgrade" in the machine page, page "Preços", e2e.
- [ ] build; e2e both projects; screenshot; commit.

### Task 5: Mercado Livre placeholders and docs
- [ ] config variables (off), guide `docs/ligar-os-precos.md`, docs, suites, commit. Push only on David's "pode".
