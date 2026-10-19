# Progress log

## 2026-10-16 — Project bootstrap

**Done**
- Created `CLAUDE.md` with the project rules.
- Created `README.md` with the skills/plugins inventory (CLAUDE.md §1).
- Checked local tooling: Node 24.20, npm 11.19, pnpm 12.14, git 2.55, Docker 29.7. Go and psql not installed (Go needed only from stage 5; PostgreSQL can run in Docker).

**Decisions**
- Six stages approved by David:
  1. Base: monorepo, auth, profiles/permissions, RLS, isolation tests (per `docs/etapa-1.md`).
  2. Records: clientes, unidades, setores, máquinas, carteira, ficha da máquina with "Conectar".
  3. Chamados: status, urgency, SLA with pauses, auto-close, history, remote sessions, Telegram notifications.
  4. Customer portal and attachments: portal, invitations, metadata stripping, malware scan.
  5. Go agent: Windows first, then macOS and Linux.
  6. Knowledge base, manager dashboard, reports, LGPD export, mobile/QR code.
- Stage documents are written when each stage starts.
- Git initialized (`main`) with `.gitignore` covering node_modules, .env and build output.
- Drafts created: `docs/retencao.md` (all periods provisional), `docs/design.md` (token proposal), `docs/glossario.md` (terms only).

**Waiting for David**
- Light/negative logo (SVG preferred) for dark mode.

**Design approved (2026-10-16):** charcoal primary actions, brand red (`#AE3335`) for identity only, Inter + JetBrains Mono, 14px tables. See `docs/design.md`.

**Known pending items** (from CLAUDE.md §12)
- Retention periods: waiting for accountant/lawyer confirmation; keep configurable.
- AnyDesk commercial plan: check before mass integration.
- Move hosting to a Brazilian region before the first real customer.

## 2026-10-16 — Stage 1 (authentication, profiles and permissions): done

**Done**
- Monorepo (pnpm): `apps/api` (Fastify, Drizzle), `apps/web` (React, Vite, Tailwind), `packages/shared`.
- Database: auth tables, `clientes`/`unidades` (no UI), RLS policies driven by `app.usuario_id`, `glpi_app` role with insert-only `auditoria`, versioned seed of permissions and profiles.
- API: login with Argon2id and opaque session cookie, mandatory TOTP for the team, lockout, password recovery, invitations, new-device warning, user management, authorization middleware that fails closed.
- Web: login/MFA/enrolment, invitation, recovery and reset screens; app shell with global search, view switch and appearance menu; user management screens; home view per profile.
- Tests: 19 shared, 92 API (20 mandatory isolation), 28 browser (phone and desktop). All passing. `pnpm audit` clean.
- End-of-stage security review: 4 findings fixed (see docs/etapa-1.md).

**Decisions:** recorded in `docs/etapa-1.md` ("Decisões" and "Parâmetros de segurança adotados").

**Pending:** listed in `docs/etapa-1.md` ("Pendências"). Next: write `docs/etapa-2.md` (records: clientes, unidades, setores, máquinas, carteira, ficha da máquina).

## 2026-10-16 — Stage 2 (records and machine record): done, except XLSX

**Done**
- Customers (with `codigo_cliente`), units, sectors, contracts, machines, tags; logical deletion only.
- Composite keys per customer, per-customer uniqueness, trigram search indexes, RLS on every new table.
- Database triggers: operational vs management machine fields, machine events, no deactivation of units/sectors with active machines.
- Portfolio and customer-user unit links (`gerenciar_carteira`); global search with the AnyDesk "dado sensível" rule.
- Machine record with tabs and history; CSV import with preview and confirmation.
- Tests: 22 shared, 153 API (38 isolation), 42 browser. `pnpm audit` clean.

**Waiting for David:** XLSX library choice; which read accesses to audit. Full list in `docs/etapa-2.md` ("Pendências").

## 2026-10-16 — Stage 3 (tickets, SLA, remote sessions, notifications): done, except the first real Telegram send

**Done**
- Tickets with per-customer numbering without gaps, transitions enforced by the database, events and pauses written by triggers, urgency with reason, comments (internal never reach customers), visits, resolution, confirmation, auto-close and reopening.
- SLA: first response in calendar time; resolution in business hours (lunch break and holidays) with pauses; alerts at 80%, escalation, overdue. Business hours, holidays and default policies editable on screen.
- Remote sessions only inside an open ticket, single close; AnyDesk ID revealed on demand. Sensitive reads and denied access audited.
- Telegram with fake client in tests, retries, simulated by default; `scripts/telegram-chat-id.mjs`.
- XLSX import (stage 2 pending item) with zip-bomb protection.
- Tests: 39 shared, 215 API (48 isolation), 50 browser. `pnpm audit` clean. Criterion 26 checked: no token anywhere versioned, in history or logs.

**Waiting for David:** `TELEGRAM_CHAT_ID` and approval of the first real message to the test group. Full list in `docs/etapa-3.md` ("Pendências").

## 2026-10-18 — Stage 4 (customer portal, attachments, privacy): COMPLETED WITH A CAVEAT (all 14 steps done; not closed; approved by David as such after the final review)

**Done**
- Glossary, permissions and RLS for customer users; customer manager link (`gerenciar_equipe_cliente`, only designated by the admin); attachments and LGPD request tables with database limits; WhatsApp consent with separate withdrawal date.
- Attachment pipeline: type by content, image metadata removal, in-house PDF structure check (no `pdf-lib`), S3 storage (SeaweedFS in development), fake scanner, verification job, download only through the API with a 5-minute link bound to the user and the session. **Upload stays OFF until a real scanner exists.**
- Customer manager: invite and deactivate colleagues (profile always `cliente`, same answer whether or not the e-mail exists, 20 invitations per hour and 50 per day).
- Portal API and screens: home, list, detail, own search, open a ticket (validation in the API, 20 per hour in the database, first-response time in the confirmation, draft kept on the device for at most 24 h from the first save).
- Customer actions on a ticket: comment (60 per hour, counted by the database), confirm the solution, and "O problema continua" with its three paths (same ticket with the same technician, or a new linked ticket after 7 days). Business days left to confirm come from the SLA calendar. Nothing of this reaches Telegram.
- Security closure: customer users are denied by default on every route; team routes answer them like an unknown route. A test walks every registered route (24 routes are open to customers).
- Step 10: "Minhas máquinas" (name, sector, unit, status "Não informado", latest ticket; never IP, serial, asset tag, current user or AnyDesk ID; an unreleased machine answers like an unknown one), "Minha empresa" (units, sectors, people; e-mail only for the customer manager), the WhatsApp consent (accept stores the date, withdrawal fills a separate date without erasing it, both audited, no message ever sent) and the "Minha equipe" screen (it did not exist before: step 6 had only the API).
- Step 11: notices to the customer. A database trigger writes them (only two facts: a status change by the team or the system, and a public team reply; recipients are the requester and the original requesters of a continuation chain, never colleagues or the customer manager). Portal bell with unread counter that never leaks between customers; e-mail with only the ticket number, one fixed sentence and a login link (never title, description, comments, attachments or technician); two e-mail switches per person (invitation, password recovery and new-device e-mails cannot be switched off and are unchanged); `AVISOS_EMAIL_ATIVO=false` by default, Mailpit in development.
- Step 12: public emergency page (`/emergencia`: no login, phone, WhatsApp link with only the number, hours, next closed holidays, 30 requests per minute per IP, no customer data) and the installable portal: a hand-written service worker with a closed list of what it may keep (the build files and the public emergency data, fetched without cookies), never any other `/api` answer, nothing left after logout, the old cache removed on a new version; install banner only after login, dismissed for a month. From David's step 11 answers: a unique send key per attempt to open a ticket (a re-send returns the same ticket), an account-deactivated e-mail that cannot be switched off, and the optional "avisos dos chamados da minha equipe" switch of the customer manager (off by default).
- Step 13: LGPD requests and the customer manager's "Acessos" panel. "Meus dados": a person asks for a copy or the deletion of their own data (nobody else sees it, not even the customer manager), states Recebido / Em análise / Concluído / Recusado (with a reason), the 15-day deadline shown as provisional. The team (store manager and admins) handles each request by hand: the copy holds only that person's own personal data and expires after 7 days (the file is then deleted); the deletion is never automatic, deactivates the account at the approval (with the deactivation e-mail), anonymizes what must be kept for retention (tickets lose name and phone; audit, comments and events are untouched) and deletes the rest, with the list in `docs/retencao.md`. No request ever goes to Telegram. "Acessos" shows logins, accepted invitations, deactivations, tickets, comments, confirmations, reopenings and downloads of the manager's own customer, without IP and without any store-team action. The 409 on opening a ticket no longer changes the send key by itself (it warns and asks the person to check "Meus chamados").
- Step 14 (closing): the customer manager's read policy on the audit table is removed (no IP by construction; a test lists the table's policies); the front's security headers (CSP with `worker-src`, HSTS and the others) are written once, generated at build and tested in a browser under the real policy (it found an inlined font, zod's eval probe and the inline theme script, all fixed); the two step 8 caveats now have browser tests; a test keeps made-up data only in versioned files, logs and error answers; the 26 criteria were checked one by one (`docs/etapa-4.md`).
- David's step 9 answers: a customer reply to a ticket waiting for them shows a computed "Cliente respondeu" marker for the team and changes nothing in status, pause or SLA; a new ticket opened after 7 days is visible to the original requester too (migration 0017) and fires Telegram like any new ticket (critical included), never with the description.
- Tests: 45 shared, 89 web unit, 685 API (209 isolation), 179 browser (+18 on-demand or phone-only skipped); clean-room run on commit 2e5862a: install, prettier, lint, types, tests, audit, web build and browser all exit 0. `pnpm audit` clean.

**Next:** step 14 (full suite and documentation).

**Waiting for David / the store (to close stage 4):** the real-phone test of the draft on a bad connection (script and record table in `docs/etapa-4.md`; the stage does not close without the record), whether the store closes on 12/10, 02/11, 15/11 or 20/11 (ask the owner or manager; without an answer by the end of stage 4 the store keeps opening), the real phone and WhatsApp numbers of the store (`CONTATO_TELEFONE`, `CONTATO_WHATSAPP`), confirmation of the one `/api` answer the service worker keeps (the public emergency data), approval of any real e-mail provider. Stage 4 may close with attachment upload OFF as its final state (written in the document). Security headers of the front: step 14 and the production hosting. Full list in `docs/etapa-4.md` ("Pendências").

## 2026-10-18 — After the final review of stage 4

- Criteria 8 and 19 (attachment size and the 20-tickets-an-hour message) now have browser tests (`limites-na-tela.spec.ts`, 10 runs, 3 mutations caught). Only criteria 24 and 25 stay open, because they need a real phone.
- Six rows of "Situação atual" were drawn at random and the cited tests were opened and read against the claim (all held); the script check only proves files and names exist.
- `docs/go-live.md` is the go-live checklist (real-phone test, security headers on the real server, real scanner, real numbers, region, e-mail provider, Telegram, retention, holidays).
- Stage 5 (Go agent): `docs/etapa-5.md` holds the decisions (service account, code signing, enrollment, collected data, AnyDesk ID, offline queue, self-update, Go version and dependencies, order). **No agent code until David approves it.** Measured on this Windows machine: almost every inventory source works without administrator rights; BitLocker does not; the AnyDesk ID is readable with `--get-id` as a normal user.
- Two intermittent browser failures seen only in full runs were investigated. One had a real cause in the tests: after "Enviar mensagem", three specs checked that the text was visible, but the typed text is mirrored into the textarea, so the check passed 9 ms after the click (trace) and the test left the page while the request was still in flight (the trace shows it aborted); the badge "Cliente respondeu" then did not exist yet. The specs (`portal-empresa`, `portal-capturas`, `portal-acoes`) now wait for the field to empty (the server answered) and for the message as an item of the conversation. The other (`emergencia.spec.ts`, 5 s wait for data from `/api/publico/emergencia` right after navigation) has no proven cause; the wait is now 15 s. The application had no bug in either case. After the fixes, two full browser runs in a row: 189 passed, 18 skipped, 0 failed (commit 7af03ca).
