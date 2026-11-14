# Status de backup, fase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (inline). Steps use checkbox syntax.

**Goal:** the team chooses which backup each machine must have (Windows, a program of a fixed list, or none) and sees the state of each machine, computed on the server from the latest inventory. No agent change.

**Architecture:** a pure shared function `estadoDoBackup` joins the expectation (machine overrides customer), the latest inventory (programs and services) and the deadline; a table `backup_esperado` written only through a database function; one read route per customer and two write routes; a "Backup" tab in the customer and a card in the machine.

**Tech Stack:** TypeScript (shared, Fastify, Drizzle, PostgreSQL RLS), React.

**Spec:** `docs/superpowers/specs/2026-11-14-status-de-backup-design.md` (approved by David, 2026-11-14: "sim").

## Global Constraints

- Only metadata: program name, service state, dates. No path, file or content.
- Permission to choose: `cadastrar_maquinas` (no new permission). Reading: whoever sees the machines (team only; portal gets 404).
- Default deadline 3 days (1 to 30). Programs list (guesses to confirm on a real machine): Veeam, Acronis, Macrium Reflect, Iperius Backup, EaseUS Todo Backup, Backblaze, Duplicati.
- States: `em_dia`, `atrasado`, `parado`, `nao_encontrado`, `sem_informacao`, `sem_backup`, `nao_definido`. No recent inventory (older than 3 days) is never "em dia".
- Third parties in phase 1: "em dia" means installed and service running; the screen says the date is not read yet.
- Writes only through `backup_esperado_definir`; audit action `backup_esperado_alterado`, no machine data.

## Review Focus

- A machine override beats the customer default; removing the override goes back to the customer default.
- Machine of another customer, or a customer outside the portfolio: refused (404).
- Programs installed but the service name not seen: "sem informação", never "em dia".
- Stopped service of the expected program: "parado".
- Machine with no agent / no inventory: "sem informação".

### Task 1: shared rules
**Files:** Create `packages/shared/src/backup.ts`, `backup.test.ts`; export from `index.ts`.
**Produces:** `PROGRAMAS_DE_BACKUP`, `OPCOES_DE_BACKUP`, `ROTULO_ESTADO_BACKUP`, `definirBackupSchema`, `estadoDoBackup(...)`, response types.
- [ ] failing tests for each state; implement; commit.

### Task 2: database
**Files:** Create `apps/api/drizzle/0062_backup_esperado.sql`, journal entry, schema.ts table, audit enum value in shared; Test `apps/api/test/backup-banco.test.ts`.
- [ ] failing tests (permission, portfolio, composite key, override/removal, audit, RLS); implement; commit.

### Task 3: API
**Files:** Create `apps/api/src/backup/rotas.ts`; register in `app.ts`; Test `apps/api/test/backup-api.test.ts`.
**Routes:** `GET /api/clientes/:id/backup`, `PUT /api/clientes/:id/backup`, `PUT /api/maquinas/:id/backup`.
- [ ] failing tests incl. isolation; implement; commit.

### Task 4: screens
**Files:** Create `apps/web/src/components/backup/backup-do-cliente.tsx`; edit `paginas/cliente.tsx` (tab "Backup") and the machine file (card); e2e `apps/web/e2e/backup.spec.ts`.
- [ ] build; e2e on celular and desktop; commit.

### Task 5: docs and checks
- [ ] docs (progresso, rotas, glossario, README, CLAUDE.md untouched: no permission change); lint, typecheck, full suite; commit.

Alerts in the bell and phases 2 and 3 (agent) are separate steps after this one.
