# Nota da máquina e orçamento de melhoria: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a team-only 0–100 score per machine, with upgrade suggestions, and a stored upgrade quote that the team edits and prints as a PDF for the customer.

**Architecture:** the score is a pure function in `packages/shared`, computed by the API from the latest valid inventory snapshot of each machine (nothing stored). Quotes live in two new customer-scoped tables with RLS; the API edits them and renders the PDF with pdfkit, like the reports. The web shows the score in the machine list, the machine record and a "needs attention" view, and adds a quote editor.

**Tech Stack:** TypeScript, Zod, Fastify, Drizzle, PostgreSQL (RLS), pdfkit, React, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-05-nota-e-orcamento-design.md`

## Global Constraints

- Score rule exactly as the spec table; missing data never costs points; a machine without agent or inventory has no score.
- Bands: 80–100 `bom` "Bom", 50–79 `atencao` "Atenção", 0–49 `cuidado` "Precisa de cuidado".
- New permission `fazer_orcamentos`, default for admin, gestor and tecnico (tecnico limited by the carteira through RLS); the customer portal never reaches quotes or scores.
- Quote PDF never carries IP, current user, AnyDesk ID or serial. Generating it, creating a quote and changing its status go to the audit.
- Quote tables have `cliente_id`, RLS, and isolation tests. Money as integer cents.
- UI in pt-BR, no horizontal scroll on the phone, task-language buttons.
- Migrations by `drizzle-kit generate` plus hand SQL; next number is 0047.

## Review Focus

1. A machine whose latest inventory is from an old agent without some field (no `tipo` on a disk, no BIOS date): score computed, field shown as "sem informação", no crash.
2. A technician opening a quote id of a customer outside the carteira, directly by URL or API: not found, nothing leaks in the PDF route either.
3. A quote with many machines and long item descriptions: the PDF paginates and nothing overflows the page.
4. Editing a quote that is no longer a draft: refused with a plain message.
5. The machine list of a customer with ~200 machines: the score adds one query, not one per machine.

---

### Task 1: The score and the quote contract (shared)

**Files:** Create `packages/shared/src/nota.ts`, `packages/shared/src/nota.test.ts`, `packages/shared/src/orcamentos.ts`, `packages/shared/src/orcamentos.test.ts`; Modify `packages/shared/src/index.ts`, `packages/shared/src/permissoes.ts`, `packages/shared/src/auditoria.ts`.

**Produces:**
- `notaDaMaquina(inv: Inventario | null): NotaDaMaquina | null` with `NotaDaMaquina = { nota: number; faixa: 'bom' | 'atencao' | 'cuidado'; motivos: MotivoDaNota[]; semInformacao: string[] }` and `MotivoDaNota = { codigo: string; pontos: number; texto: string; sugestao: string }`; `ROTULO_FAIXA_NOTA`.
- Quote: `STATUS_ORCAMENTO = ['rascunho','enviado','aprovado','recusado']`, `criarOrcamentoSchema` `{ clienteId, maquinaIds: uuid[1..100], validadeDias?: 1..90 (default 15) }`, `alterarOrcamentoSchema` `{ observacoes?, validadeDias?, itens: { maquinaId?: uuid|null, descricao 1..300, quantidade int 1..999, valorUnitarioCentavos int 0..100_000_000 }[0..200] }`, `mudarStatusOrcamentoSchema` `{ status }`, types `Orcamento`, `ItemDoOrcamento`, `OrcamentoResumo`.
- Permission `fazer_orcamentos` in `PERMISSOES` and in the defaults of admin, gestor and tecnico; audit actions `orcamento_criado`, `orcamento_alterado`, `orcamento_status_alterado`, `orcamento_pdf_gerado`.

- [ ] Step 1: tests — one per row of the spec table (HD on C:, free space <10% and 10–20%, memory <4/=4/≤8 GB, Windows 7/8/8.1/10/11 by `sistema.nome`, antivirus `nao_monitorado`/`atencao`/`desconhecido`, BIOS older than 8 years and unreadable date), floor at 0, bands at 49/50/79/80, `null` for no inventory, every motivo carries texto and sugestao in pt-BR. Quote schema tests (bounds, strict).
- [ ] Step 2: run `pnpm --filter @glpi/shared exec vitest run`, expect FAIL.
- [ ] Step 3: implement; run again, expect PASS; `npx tsc --noEmit` in shared, api and web.
- [ ] Step 4: commit `feat(shared): machine score rule and the upgrade quote contract`.

### Task 2: The score in the API

**Files:** Modify `apps/api/src/cadastros/maquinas.ts` (list), `apps/api/src/agente/equipe.ts` (`GET /api/maquinas/:id/nota`); Test `apps/api/test/nota-maquina.test.ts`.

**Produces:** `GET /api/maquinas?clienteId=` items gain `nota: number | null` and `faixa: FaixaNota | null`, read from the latest valid snapshot of every listed machine in ONE query (`DISTINCT ON (maquina_id)`); `GET /api/maquinas/:id/nota` → `{ nota: NotaDaMaquina | null, coletadoEm: string | null }` (team only, `ver_maquinas`).

- [ ] Step 1: tests — list carries score and band; a machine without inventory has `null`; detail route returns motivos; portal user and a technician outside the carteira get not found; one query regardless of machine count (count queries with a spy or assert via a 50-machine fixture timing-free check of the SQL).
- [ ] Step 2: run, expect FAIL. Step 3: implement. Step 4: run with `test/nota-maquina.test.ts test/cadastros*.test.ts`, expect PASS.
- [ ] Step 5: commit `feat(api): machine score in the list and on the record`.

### Task 3: Quote tables (migration 0047)

**Files:** Modify `apps/api/src/db/schema.ts`; Create `apps/api/drizzle/0047_orcamentos.sql` (generated + hand SQL); Test `apps/api/test/orcamentos-db.test.ts`, `apps/api/test/orcamentos.isolamento.test.ts`.

**Produces:** `orcamentos` (id, cliente_id, numero int, status, validade_ate date, observacoes, total_centavos bigint, criado_por_id, criado_em, alterado_em) unique (cliente_id, numero); `orcamento_itens` (id, orcamento_id, cliente_id, maquina_id null, posicao, descricao, quantidade, valor_unitario_centavos). RLS: team with `fazer_orcamentos` and the customer visible (`app_clientes_visiveis()`); portal never. Grants to `glpi_app`: select/insert/update on both, delete only on `orcamento_itens`. Number per customer via `orcamento_proximo_numero(cliente_id)` (security definer, locks the customer row). Audit enum values added.

- [ ] Steps: tests first (RLS per profile, numbering 1,2,3 per customer and independent between customers, item of another customer's machine refused by a constraint/trigger), migration, PASS, commit `feat(api): quote tables with customer isolation (migration 0047)`.

### Task 4: Quote routes and PDF

**Files:** Create `apps/api/src/orcamentos/rotas.ts`, `apps/api/src/orcamentos/pdf.ts`; Modify `apps/api/src/app.ts`, `docs/rotas.md`; Test `apps/api/test/orcamentos-api.test.ts`.

**Produces:** `POST /api/orcamentos` (creates a draft with one item per score suggestion of each machine; machines must belong to the customer), `GET /api/clientes/:id/orcamentos`, `GET /api/orcamentos/:id`, `PUT /api/orcamentos/:id` (draft only; replaces items; recomputes total), `POST /api/orcamentos/:id/status`, `GET /api/orcamentos/:id/pdf` (attachment, nosniff, no-store; audited). All with `fazer_orcamentos`.

- [ ] Steps: tests first (draft from suggestions; edit refused after `enviado`; totals in cents; PDF is `%PDF` and does not contain IP/user/AnyDesk/serial of the machines; audit rows; another customer's quote not found), implement, PASS, commit `feat(api): upgrade quotes with PDF`.

### Task 5: Screens

**Files:** Modify `apps/web/src/components/maquinas/lista-agrupada.tsx` (column "Nota", sort), `apps/web/src/paginas/maquina.tsx` (block "Nota da máquina"), `apps/web/src/components/maquinas/lote-msinfo.tsx` (button "Fazer orçamento" in the bar), `apps/web/src/paginas/cliente.tsx` (tab "Orçamentos", view "Máquinas que mais precisam de atenção"); Create `apps/web/src/paginas/orcamento.tsx`, `apps/web/src/components/orcamentos/*`; Test `apps/web/e2e/nota-e-orcamento.spec.ts`.

- [ ] Steps: e2e first (score badge and sort; record shows motivos; mark two machines → "Fazer orçamento" → editor with suggested items → edit price → total → mark "Enviado ao cliente" → editing locked → "Baixar PDF" returns a PDF; technician without permission sees no button; no horizontal scroll on the phone), implement, PASS on desktop and phone, commit `feat(web): machine score and upgrade quotes`.

### Task 6: Close

- [ ] Full API suite (`npx vitest run` in apps/api, alone), web type check, the e2e specs touched, `/security-review`, `docs/progresso.md`, `docs/hospedagem-render.md` (migration 0047). Commit `docs: machine score and upgrade quotes`.
