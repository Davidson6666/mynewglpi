# Diagnóstico e logs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (inline). Steps use checkbox syntax.

**Goal:** the team sees, per machine and for the portfolio, which problem the agent reported and the cause plus step-by-step fix; an installer failure code typed in the system gives the same recipe.

**Architecture:** the catalog of recipes lives in the shared package (code, single source); the agent sends only a fixed code and a date to its own endpoint; a database function records it (insert-only, 30 days); the API joins the code with the recipe; the web shows it in the Agent tab, a "Problemas" page and a "Diagnosticar" box.

**Spec:** `docs/superpowers/specs/2026-11-15-diagnostico-e-logs-design.md` (approved by David, 2026-11-15: "pode começar").

## Global Constraints

- Codes only: no free text, path, user name or service name from the agent.
- The agent sends `codigo` and `ocorridoEm` only (level comes from the catalog; the agent version is already known by the agent record).
- Retention 30 days, configurable; insert-only history; cleanup by a system-role function that audits the count.
- Team only, inside the portfolio; reading events of a customer is audited; the portal gets 404.
- The catalog is code, not a table (deviation from the design: one source of truth, no duplicated seed); the installation codes reuse the installer's existing step codes (`internal/falha`, e.g. `gravar_endereco-5`).
- Recipes not tested on a real or VM machine are shown as "não validada".

## Review Focus

- Unknown code in a batch: rejected and counted, never stored.
- Event dated far in the future or more than 30 days ago: refused.
- Machine of another customer / agent of another machine: never writes to the wrong machine.
- Batch of more than 100: 400.
- A customer user or a technician outside the portfolio never reads events.

### Task 1: shared catalog and schemas
**Files:** Create `packages/shared/src/diagnostico.ts`, `diagnostico.test.ts`; export from `index.ts`.
- [ ] failing tests (every code has a recipe; installer code parsing; batch schema); implement; commit.

### Task 2: database
**Files:** `apps/api/drizzle/0063_diagnostico.sql`, journal, `schema.ts`, audit actions in shared; Test `apps/api/test/diagnostico-banco.test.ts`.
- [ ] failing tests; implement `agente_eventos` (insert-only), `agente_eventos_registrar`, `agente_eventos_limpar`; hook the cleanup in `tarefas.ts`; commit.

### Task 3: API
**Files:** `apps/api/src/diagnostico/rotas.ts`; Test `apps/api/test/diagnostico-api.test.ts`.
- [ ] routes: `POST /api/agente/eventos`, `GET /api/maquinas/:id/diagnostico`, `GET /api/diagnostico/eventos`, `GET /api/diagnostico/codigos/:codigo`, `POST /api/diagnostico/codigo-de-instalacao`; isolation tests; commit.

### Task 4: screens
**Files:** web components (Agent tab section, "Problemas" page, "Diagnosticar"), e2e.
- [ ] build, e2e on both projects, screenshot check; commit.

### Task 5: agent 0.23.0
**Files:** Go (event queue, send with the heartbeat, event points), approved-fields test, contract doc.
- [ ] failing Go tests; implement; build, sign locally; commit.

### Task 6: docs and checks
- [ ] docs, security review, lint, full suites; commit. Push only on David's "pode".
