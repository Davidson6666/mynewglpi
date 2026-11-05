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

## 2026-10-20 — Stage 5, step 1: server and contract of the collection agent (no Go)

David approved `docs/etapa-5.md` with answers (24-hour code, the field list, manual update first, test machine = a clean virtual machine, certificate to start now, Go version to be checked on the official site). They are written in "Decisões do David" in that document.

- **Correction of my own text:** `docs/etapa-5.md` said the tables `agentes` and `inventario_snapshot` already existed. They did not (only the glossary described them). Migration `0022_agente.sql` creates them, with `codigos_registro`, `tentativas_registro` and the column `maquinas.campos_coletados`.
- **Database:** the application role has no INSERT/UPDATE/DELETE on the agent tables and cannot read the hashes (column grants). The agent's calls go through functions that find the machine from the token (no function takes a machine id from the agent); the team's go through functions that check team, permission and portfolio again. A token with another machine's fingerprint is revoked on the spot (clone).
- **API:** `/api/agente/registrar`, `/batimento`, `/inventario` (machine token, never a session; cookies are ignored; strict schema; 512 KB); team routes on the machine record; per-kind rate-limit counters (the agent's allowance is no longer shared with people's browsing from the same address; found by the browser test).
- **Screen:** "Agente" tab on the machine record (state, version, last contact, generate code shown once, cancel code, revoke, view inventory with an audited read), origin of each value ("Coletado pelo agente" / "Digitado"), explanations in the history. The customer portal shows only Online / Offline.
- **Tests:** 48 new API tests (functional + isolation) driven by a fake agent, 19 shared unit tests, 3 browser tests (both projects). **25 mutations** of the new rules (clone check, single use, expiry, revoked code, attempt limit, readable hashes, portfolio and permission checks in the team functions, open policies, writable tables, strict schemas, session cookie on agent routes, ...): all caught. One survived at first (a session cookie sent along with the token would put the cookie user as the author of the agent's events); a test was added and it is caught now.
- **Totals now:** 64 shared, 89 web unit, 733 API (isolation included), 195 browser (+18 skipped on purpose), `pnpm audit` clean, lint and types clean.
- **Emergency page (David's request):** the delay was measured instead of hidden by a longer wait. Server side, the endpoint answers in 5 ms (median) and 20 ms (worst of 500 in a row); with 50 requests at once the worst was 104 ms. In the browser tests the API answer is 1-14 ms and the page is ready in 280-690 ms (celular and desktop, 360 and 390 px). The test now fails if the API takes more than 2 s or the page more than 5 s, and shows the numbers. **The cause of the one slow moment of this page seen in a full run is still not proven** (the other failure seen then, "Cliente respondeu", had a proven cause in the test); what is proven is that the data of this page is not slow. One more slow moment appeared in a full run: the dev server did not answer `/src/main.tsx` for 30 s once (a login page that never rendered). It did not repeat in the next full run. If it repeats, the browser tests will be moved to a pre-built web app.
- **Not done in this step (on purpose):** any Go code; the rule that deletes old inventories (retention, in `docs/go-live.md`); real tests of the service account (they need the virtual machine from David).

**Waiting for David:** the checks listed in "Decisões que tomei no passo 1" in `docs/etapa-5.md`; the clean virtual machine for the next step; the certificate quotes; the Go version check happens at the start of step 2.

## 2026-10-20 — Stage 5, step 1 approved

- David approved step 1 with all the decisions confirmed (details and the proof of each condition in `docs/etapa-5.md`, "Passo 1: aprovado").
- Three charges, done: (1) the inventory retention routine is now a commitment of step 2 or 3, with a test and a configurable period, written in `docs/etapa-5.md` (D9), `docs/retencao.md` and `docs/go-live.md` (A4); until it exists the one-year period is a promise the system does not keep, and the documents say so. (2) The slow emergency page is registered as an **open risk** with a date in `docs/etapa-4.md` (what was measured, what was not, where to start again). (3) The request counter per kind of route is written in the new `docs/rotas.md`; the code forces the choice (`categoriaDeLimite`, exhaustive `switch`) and `rotas-limite.test.ts` checks it (mutations that merge the counters or move the agent routes to another category are caught).
- Go version checked on the official site: go1.27.3 (2026-10-19) carries security fixes for `crypto/x509`; go1.27.2 had them for `crypto/tls` and `net/http`. The earlier note saying 1.27.2 was the newest was out of date. Checksums are in `docs/etapa-5.md` (D8); the Windows archive was downloaded into a work folder and its SHA-256 recomputed (equal to the published one). The compiler is not installed. The 15-day age rule would pick versions without those fixes, so the exception is proposed for David to confirm.
- Step 2 plan written in `docs/etapa-5.md` for David to check before any Go. It waits for the clean Windows virtual machine.

## 2026-10-22 — Stage 5, step 2: the Go agent (Windows, heartbeat only) — ACCEPTED BY DAVID ON 2026-10-23

- Done by the main model (all code, security tests and review). Go 1.27.3 installed after checking its SHA-256 against go.dev; `golang.org/x/sys` v0.49.0 (16 days old); `govulncheck` v1.8.0: **no vulnerabilities**; `go vet` clean; 98 Go tests pass, 0 fail, 3 skipped on purpose (2 need a second Windows user, 1 is the real-API check, which passes through `pnpm agente:integracao`).
- The agent: Windows service under `NT SERVICE\CybertecAgente` (restricted SID, one privilege), token protected by DPAPI in that account, enrollment with the single-use code (done inside the service), heartbeat every 5 minutes with exponential backoff, full stop on 401 (kept across restarts, never enrolls again by itself), local log without secrets. It opens no port and talks only HTTPS to the configured server, verifying the certificate; there is no way to turn that off. Rule written in `docs/etapa-5.md`.
- Proof against the REAL API (test database): enrollment, heartbeat, code used twice refused, a copy of the token refused and revoked, only the token hash stored, a heartbeat creates no inventory version. The production binary refuses a server whose certificate the system does not trust, and nothing reaches that server.
- 27 mutations of the agent's rules, all caught. 25 server-side mutations from step 1 stay valid. API tests: 742 pass (a heartbeat creates no inventory version and no event).
- **Update 2026-10-23: the virtual machine roteiro WAS run** (steps 0 to 6, with 6 split into 6a and 6b), and the results are in `docs/etapa-5.md`, "Execução do roteiro da VM (2026-10-23)". Tested binary SHA-256 `50434a1ad7ceb870c4ae614458fd274b4a7632815634f7dbc1554810534dfd95` (go1.27.3; the earlier `d70c0f9d…` was replaced after a real bug found only in the VM: the service privilege list failed with "invalid argument"; fixed with `multiSZ` and two new tests, 100 Go tests pass, 3 skipped on purpose). Proven in the VM: DPAPI works in `NT SERVICE\CybertecAgente`; install, enrollment, reboot, network cut, code used twice refused, common user locked out (12 of 12), administrator and other users cannot decrypt the token, the copied token does not open on another machine (6a), and a changed `MachineGuid` gets 401 and the agent is revoked as `clone` (6b). `go vet`, `staticcheck`, `govulncheck` clean. The 6a token file was deleted from the host (checked). **Open:** the check on screen of the "conferir no computador host" lines (I checked the test database), the copy VM could not be checked from inside after the final restore (the ISO came back to its DVD drive), and `agente remover` leaves the program folder. **Step 2 was accepted by David as evidence on 2026-10-23 (see below).**
- Decisions to confirm (details in `docs/etapa-5.md`): enrollment inside the service; roteiro step 6 replaced by 6a/6b (DPAPI makes the copied token unusable); fingerprint = MachineGuid + SMBIOS UUID and serial; the token file stays after a 401; no HTTP exception (test CA instead); minimal installer already exists; `staticcheck` not installed (needs approval).
- Not done on purpose: any inventory (step 3), the serial-divergence alert and the retention routine (server items, still pending), the step 2 sign-off.

## 2026-10-23 — Stage 5, step 2 accepted; step 3 not started

- David accepted step 2 as evidence. Closing record in `docs/etapa-5.md`, "Fechamento do passo 2 (2026-10-23)".
- The machine record was checked through the **test database** with Playwright (desktop only; not on a phone): the team sees "Coletado pelo agente" on OS, internal IP, serial and the AnyDesk ID; a customer user sees only Online on the list and on the record, no programs, MAC, agent version or origin label, and no AnyDesk (the ID and agent routes answer 404); the team sees the ID only behind "Mostrar ID". The development database has no machines and does not have migration `0022_agente`: **do not apply it without David's explicit authorization**.
- `agente-teste-copia` was deleted by Hyper-V (VM only), then the two export folders were removed (checked). `agente-teste-limpa`, the checkpoint `base-limpa-23-10-2026` and `base-limpa-antiga` stay.
- `agente remover` now erases the token and the local secret before exiting and fails with an error if it cannot (it does NOT copy itself to %TEMP%); removing the program folder completely stays a product pending item. 4 new tests and 3 mutations, all caught; 104 Go tests pass, 3 skipped on purpose; `gofmt`, `go vet`, `staticcheck` and `govulncheck` clean. The VM-tested binary is `50434a1a…`; the repository now builds `17993efb…` (only `remover` differs, not run in the VM).
- Approved: interactive logon in step 5; one VM on at a time in 6a; staticcheck v0.8.2 with its module zip hash recorded; binary `50434a1a…`.
- **Block the go-live (not the closing of step 2):** inventory retention (**not fulfilled**, `docs/retencao.md` says so), serial-divergence alert, a longer connection measurement on the real service, phone check, full removal of the program folder, migration `0022_agente` on development and production (only with authorization). `docs/go-live.md`, A4 and A10 to A14.
- **Step 3 (inventory) starts only after David approves the collected fields and the retention routine. No step 3 code was written.**

## 2026-10-23 — Stage 5, step 3 in progress (approved by David; no code of the step touched the development database)

- Done and tested: the Windows collector (`internal/coleta_windows`, `x/sys/windows` only, one package), the fixed field list, "send only when it changed" (16 cycle mutations caught), the divergent serial alert (migration `0023`, `maquina_confirmar_serial` with its own mark in the trigger, 19 migration mutations caught, known equivalent mutation documented with guard tests), and the inventory retention (migration `0024`, `inventario_retencao`, the only way to remove a snapshot).
- Retention rules: keeps the latest snapshot of every machine; audits each run (`retencao_executada`, totals only); the scheduled run is `glpi_sistema` only and at most once every 23 hours (guard in the database, proved with controlled dates); the manual run is for the administrator only; **minimum period 30 days outside a test database, enforced in the function (via `ambiente_do_banco`, a table only the owner writes, because a session setting could be changed by the application) and in the configuration (the API does not start otherwise)**. The minimum exists because of the agent's 8-day late-delivery window. 30 mutations caught.
- The migrations `0023` and `0024` exist only in the TEST database. **The development database still has migrations 0000 to 0021 and nothing else: pending are `0022_agente`, `0023_serial_divergente` and `0024_inventario_retencao`, to be applied only with David's explicit authorization.** Evidence: the applied-migrations hash is unchanged and the schema equals, byte for byte, that of a scratch database built with only 0000 to 0021 (the earlier schema fingerprint was invalid, see `docs/etapa-5.md`).
- Tests: Go 144 + 4 skipped; API 834; web 89; shared 64.
- Still to do: screens (banner, panel card, retention panel, origin of values; item 7), browser tests with the fake agent on desktop and phone (item 8), the collection with the service account in the VM (stops and warns before any privilege change), full suite and documentation (item 9).

## 2026-10-23 — Stage 5, step 3: VM collection done, awaiting David's check (NOT marked concluded)

- The collection ran in the VM with the real service account (`NT SERVICE\CybertecAgente`, restricted SID, only `SeChangeNotifyPrivilege`): **no read was denied, no privilege change was made or is asked for**. Binary 0.3.0, Go 1.27.3, SHA-256 `1b8707db…175ffe`. Details and limits in `docs/etapa-5.md` ("Coleta com a conta do serviço na VM").
- Proofs: Windows connection audit (events 5154–5157) shows only outbound TCP to the configured server, no listening, no inbound, no blocked; an AnyDesk change sends a new inventory at once without leaking the other lines of the file; the host comparison of what the server stored against facts read by CIM passed all 30 checks. Go-live A11 is now "proved in the VM, repeat at go-live".
- Test defects found and fixed along the way (mine, not the agent's): weak connection sampler, "exactly 2 versions" expectation, memory compared with Dynamic Memory instead of the configured memory.
- Full suite run before the commit: shared 64, web 89, API 834 (isolation tests included), Go all packages ok, `govulncheck` clean, typecheck, eslint and prettier clean.
- Not repeated with 0.3.0 in the VM: the common-user part of roteiro step 5 and step 6a (the copy VM `agente-teste-copia` no longer exists, it was deleted on 2026-10-23, and an earlier version of this note wrongly blamed host memory; the `usuario-comum` session was not open). Pending in the go-live list.
- Development database untouched: migrations `0022`, `0023` and `0024` are still pending there and only in the test database.
- Still open for David: check the screens on a real phone (A12), confirm the retention period with the accountant or lawyer, authorize `0022`–`0024` on the development and production databases, full removal of the program folder (A13).

## 2026-10-24 — Stage 5, step 3: isolation proofs repeated with 0.3.0 (still "concluded with caveat")

- Round 3 in the VMs with the 0.3.0 binary: steps 0–4 and 7 passed again with no failure; step 5 (administrator part) and step 6 (401 + revocation of a copied agent) passed; **6a passed** (the copied token cannot be decrypted on another machine); **step 5 as `usuario-comum` passed 12 of 12** (session opened by David at the VM console).
- `agente-teste-copia` was recreated with David's authorization from the checkpoint `base-limpa-23-10-2026` (new folder `C:\Hyper-V Exportacao 3`, new unique ID, no ISO). New `vm.ps1 -Acao CriarCopia` logs every command. After `Finalizar` both VMs are off and neither has the agent, the token or `C:\teste`.
- **Waiting for David:** (1) check the four tabs of the machine record on screen (Resumo, Dados técnicos, Agente, "Ver inventário"); (2) confirm before the copy VM and `C:\Hyper-V Exportacao 3` are deleted; (3) real-phone check; (4) retention period with the accountant or lawyer; (5) a separate decision on applying migrations `0022`–`0024` to the development database (not applied; nothing touched there).

## 2026-10-24 — Stage 5, step 3: screens checked with real VM data; copy VM deleted

- With David's authorization: `agente-teste-copia` and `C:\Hyper-V Exportacao 3` were deleted after a read-only check (new `vm.ps1 -Acao ExcluirCopia`); `agente-teste-limpa` and its two checkpoints are intact, both VMs are off.
- Screenshots of the four tabs (Resumo, Dados técnicos, Agente, "Ver inventário") plus the history, taken with the agent Online on the VM machine (new `-Acao ParaCapturas`), are in `docs/capturas/etapa-5-passo-3-vm/`; the values match what the VM showed. **David still has to look at them and say whether they match.**
- Finding for David's decision: after an agent is revoked, the machine record hides "Inventário coletado" (no "Ver inventário"), so the stored inventories cannot be seen on screen. Not changed.
- Still open: David's check of the screens; real-phone check; retention period with the accountant or lawyer; a separate decision on migrations `0022`–`0024` in the development database (not applied).

## 2026-10-24 — Stage 5, step 3: the inventory is hidden after a revocation (David's decision)

- `GET /api/maquinas/:id/inventario` only reads snapshots of a non-revoked agent of the machine and answers 200 with `{ inventario: null }` when there is none (never 404 for this case). A new agent does not inherit the old agent's inventory. The data stays stored (insert-only history). No migration, no history table touched, development database untouched.
- 3 new API tests (all fail with the old route) and 1 browser test (desktop and phone) with the captures `docs/capturas/etapa-5-passo-3/ficha-agente-revogado-sem-inventario-*.png`. Full suite: shared 64, web 89, API 837.
- **Not applied, waiting for the accountant or lawyer:** letting the latest snapshot of a revoked machine expire at the normal period (the retention keeps the latest snapshot of every machine).

## 2026-10-24 — Stage 5, step 3: status kept OPEN; retention scope written down

- Step 3 stays "concluded with caveat": it closes only when David says "bate" for each of the four screenshots. Nothing else changed in the code.
- Retention: the 365-day period stays provisional and the rule was not changed. Today the system only holds the store's own computers; **no real customer machine or user is registered before an accountant or lawyer confirms the periods** (go-live item 8 and A4). The questions, what is already ready and the references are in `docs/retencao.md`, "Escopo de hoje e o que fica pronto".
- Migrations `0022`–`0024` in the development database: not applied, left for later. Real-phone check: David, later.

## 2026-10-24 — Stage 5, step 3 CLOSED by David

- David checked the four screenshots (Resumo, Dados técnicos, Agente, "Ver inventário"): "bate". Step 3 is closed, with caveats that do not block step 4 and stay in `docs/go-live.md`: real-phone check (A12), retention periods still provisional and mandatory before any real customer (item 8, A4, `docs/retencao.md`), migrations `0022`–`0024` not applied to the development database (A14, a separate decision), `eventos_maquina` retention not fulfilled (A4).
- Next: step 4 (offline queue, D6). Plan to be shown to David before any code.

## 2026-10-24 — Stage 5, step 4 (offline queue) done, waiting for David's check

- New `internal/fila` (AES-256-GCM, key protected by the service account's DPAPI; 20 items, 2 MB, 7 days; oldest dropped first) wired to the inventory cycle: the item is written before the first try, delivered oldest first with the same delivery key, never twice. 401 empties the queue, 400 drops only the refused one, a new enrollment clears it, `agente remover` erases it. The agent now also READS the machine while the network is down (nothing is sent until a heartbeat works), otherwise the queue could not hold anything during a real outage. Agent version 0.4.0, binary `e22d6d65…c77a4a4a`.
- Go: 190 tests pass, 4 skipped; 24/24 mutations of the queue package and 22/22 of the cycle caught; the 4 rule tests of the queue fail when violated. Full suite: shared 64, web 89, API 837; `agente:verificar`, `agente:vuln`, `agente:integracao` clean. No server, database or migration change; development database untouched.
- VM round 4 with 0.4.0: steps 0–4, 5 (administrator and `usuario-comum`, 12/12), 6 and 7 (30/30) passed again; new step 8: two changes during the outage queued, file encrypted with no plaintext, service killed with a full queue and restarted, network back, queue emptied; the host checked in the database: received only after the network came back, in the order collected, no duplicates. 6a not repeated (copy VM deleted).
- Waiting for David: check of the step 4 doc (`docs/etapa-5.md`, "Passo 4: fila offline"); open items in `docs/go-live.md` (A15 and the older ones).

## 2026-10-24 — Stage 5, step 4 accepted by David (A15 open); step 5 plan comes next

- David accepted step 4 with A15 (go-live) open; the copy VM is NOT recreated now (6a with 0.4.0 and a real outage on a real machine stay for the final check before any real customer). Before step 5 he wants the plan with the state of D1 (service account) and D2 (signing certificate).
- Disclosure recorded in `docs/etapa-5.md`: the step 8 server check was adjusted twice after seeing results (not pre-registered), and its raw data were lost when the full test suite recreated the test database. The check is now frozen in a commit and saves the raw table; the step can be repeated with `-Acao Passo8Fila`.

## 2026-10-24 — Stage 5, step 5, part 1: the uninstaller (A13) done, waiting for David's check

- `agente remover` deletes the program folder at once when it can and marks what is in use for the next Windows restart (`MoveFileEx`, files first, then folders deepest first); guard on the folder name, never leaves the folder, never follows links, removes the empty parent `Cybertec` only when it is exactly that and empty; clear Portuguese message without administrator (also for "access denied" from the service manager); a plain-language warning that the folder disappears after the restart.
- VM proof with 0.4.0 (SHA `08ca02cd…4815`): without administrator it refuses and touches nothing; with administrator from the installed folder it removes service, token, queue, key and data; the Windows pending list holds exactly our 3 entries in order; after a REAL restart the program folder is gone; a planted "other program" folder in Program Files and ProgramData stays intact (same SHA-256); second and third runs end without error and the empty parent folders go away; the temporary firewall rule was removed. 35 checks, no failure. The first attempt found one agent defect (unfriendly message) and two defects of my own scripts, all fixed and the run repeated from scratch.
- The direct measure of the VM clock against the host: 0.0 to 0.1 s (the ~3 minutes seen in the step 8 table were transient). Go: 205 tests pass, 5 skipped; mutations 13/14 caught (1 equivalent).
- Still open: David's check of the section "Passo 5, parte 1" in `docs/etapa-5.md`; the installer and the technician's installation guide (part 2); A2 (certificate) quotes are David's; the earlier open items (A12, A14, A15, retention).

## 2026-10-24 — Stage 5, step 5, part 2 (installer): implemented, one finding waits for David

- Built: guided installation (`internal/guiado`), update in place keeping the registration, start over with explicit confirmation, rollback of a failed install, `--perguntar` for tests. VM phase 1 (session of the common user open): 38 checks passed, 2 failed. One real agent defect found and fixed (install-and-register in one go failed because the service was still starting; the same "access denied" message problem as in the uninstaller, fixed for the installer too). Go: 251 tests pass, 5 skipped; 24/24 mutations of the flow, 6/6 of the stop logic.
- **Finding (open, David decides):** the agent running as the service account cannot read the user of the active session (`usuario_sessoes_nao_lidas_259`): "Usuário atual" is never filled. My earlier answer to the question about the empty field was incomplete (it proved the read only on the development machine, as the user, never as the service account); corrected in `docs/etapa-5.md`. The experiment that would prove the cause (change the service SID type in the throwaway VM) was blocked by the permission system as a security weakening and was not attempted again; options A/B/C and my recommendation are in the doc, go-live A16.
- Not done yet: phases 2 and 3 of step 10, a rerun of phase 1 with the fix, the technician's installation guide (with the hash delivered by a separate channel) and the test of it by a store technician.

## 2026-10-24 — "Usuário atual": verdict and experiment (David's conditions)

- Confirmed with the raw return read right after the call (error 6 planted first): the session list call FAILS (return 0, error 259 set by the call, 0 sessions), and asking the console session directly is REFUSED with error 5 (access denied). It is a permission, not an empty list.
- Experiment authorized by David only after that verdict, in his conditions (throwaway VM only, SID back to restricted and checked, nothing in the delivered code): with the SID type unrestricted the result is the same, so the SID type is not the cause and option C is discarded. SID restored (`RESTRITO` in the output), service removed, VM restored; git unchanged by the experiment.
- The field stays empty as a known limitation (go-live A16) until David decides between A (accept, recommended), D (another source, needs his approval of a new registry read) and E (grant the session query right, invasive, not recommended). Phase 1 of step 10 is NOT repeated until he approves the path.

## 2026-10-24 — "Usuário atual" taken out of the collection (David approved option A)

- Removed from the agent (0.5.0: no session query, no diagnostic code, no log noise, contract with 8 groups, out of the cheap check; a new rule test forbids any session code), from the shared contract and from the "Ver inventário" screen. No migration: without the group the database function keeps the value already on the machine. The typed "Usuário atual" of the record (stages 2 to 4) stays; asked David to confirm.
- A16 closed in code and tests; the proof in the VM comes with the repetition of phase 1 of step 10 (no session needed now).

## 2026-10-24 — Installer phase 1 repeated with agent 0.5.0

- First run 38/39: a failed update showed the "administrator" text (access denied of a later step was mapped to it). Fixed (8fb02f9: the mapping only applies at the first contact with the service manager), with a mutation-checked test. Second run in the VM: 33 VM checks + 6 server checks, 0 failed. Phases 2 and 3 and the technician guide wait for the David's review.

## 2026-10-24 — Phase 1 accepted with two conditions (met)

- Full suite after the adapter fix, no commit in between: `pnpm test` (64 + 89 + 837) and e2e (209 passed, 18 skipped by design) green; repeated before this commit with the same result.
- Technician-facing failure messages are now plain Portuguese with a short code (new package `internal/falha`); the technical detail goes to `cybertec-instalador.log` in the temp folder. VM phase 1 again: 39 checks (33 + 6 new about the message and the log), 0 failed.
- Rule recorded: `proxytls` never re-issues the test certificate in silence (keeps `servidor.pem`, stops with code 3 and `AVISO-REEMISSAO.txt`, continues only with `--confirmo-reemitir`; `vm.ps1` does not pass it by itself). Mutation-checked.
- Next: phases 2 and 3 of step 10, then the technician guide (last, with the SHA-256 explained through a separate channel).

## 2026-10-24 — Installer phases 2 and 3 and the technician guide

- Full step 10 (phases 1, 2, 3) in the VM with agent 0.5.0, from the clean checkpoint: 0 failed. One server check was corrected after seeing the result (after "do zero" the new agent has no snapshot of its own when the content is equal: the server records nothing twice); disclosed in `docs/etapa-5.md`, and the whole run was repeated with the corrected rule (commit dafcfff).
- Guide written: `docs/instalacao-agente.md`. Open: blind review by Cowork, test by a store technician, and the David's choice of the channel that carries the SHA-256 (separate from the file).

## 2026-10-24 — Blind review of the technician guide

- Seven points handled (`f7640de`): reboot note, "Online but no inventory" case, installer log cleaned of code/address/computer name/user folder (`guiado.Limpar`, mutation-checked), computer name remark, antivirus line, closed list of codes (checked by `internal/regras/guia_test.go`), who passes the SHA-256. Step 10 repeated in the VM from the clean checkpoint: 0 failed.
- Open: the store technician's test (the David schedules it), the SHA-256 channel decision, signing (A2).

## 2026-10-24 — Second guide review: status phrases and a failed "start from scratch"

- `agente status` text now comes from `estado.Descrever`; the guide quotes the real phrases and a test keeps them in sync.
- Found and fixed a false promise: after a failed "start from scratch" the program said the computer was left as it was. Now it says the old installation may be gone and tells the technician to generate a new code and run the installer again. Measured in the VM (new phase 4): service removed, token still on disk, and installing again with a new code works.
- Step 10 phases 1-4 in the VM: 0 failed. Full suite green.

## 2026-10-24 — Self-update of the agent (stage 5, step 6): built, waiting for the VM proof

- Approved by the David: a second minimal service (`CybertecAtualizador`) does the privileged swap; new server tables (versions, stable/pause, attempts: insert only) and two new machine-history event types (migration 0025, test database only).
- Server: 3 agent routes + 2 administrator routes, 17 API tests and 9 isolation tests. Release tools (keys, sign, publish) run on the David's computer; the server never holds the key.
- Agent: new packages `atualizacao`, `atualizador`; the agent core asks, verifies, downloads and stages; the updater repeats every check with its own keys and swaps with rollback. Key list is empty (fail closed). Mutation checked.
- Pending: the VM proof (step 11), the security review by someone else, production keys, A2 (see go-live A18).

## 2026-10-24 — Self-update proven in the VM (step 11): 140 checks, 0 failed

- A whole run from the clean checkpoint, after the last change: good update, four wrong releases refused by the agent, an older release ignored, a signed non-program swapped and put back, paused distribution, the updater attacked directly (it repeats every check), a link in the staging folder ignored, installer over an install without the updater, uninstall. The tests of the two packages also ran as administrator inside the VM with none skipped.
- Found and fixed: a `config.json` saved with a byte order mark stopped the service from starting (the agent now reads it either way).
- Administrator screen "Versões do agente" done, with browser tests (celular and desktop). Still open: the review by someone else, production keys, A2, the Authenticode check, real machines.

## 2026-10-26 — Deployment by customer code (stage 5, step 7): built and tested, waiting for the VM proof

- Asked by the David: the installer should register the machine by itself. Decisions: the customer code chooses customer (and unit); the machine enters PENDING and the team approves or refuses; the code has a validity (days) and a machine limit; built now, before more store tests.
- Server (migration 0026, test database only): code table with RLS, pending flag protected by a trigger, customers never see a pending machine (read policy), five functions, seven routes. 17 API tests + 12 isolation tests; a mutant (policy without `NOT pendente_aprovacao`) is killed by 2 isolation tests.
- Found and fixed on the way: the active-machines count of the customer list was always 0 (an unqualified column inside a subquery).
- Agent: `IMPL` codes recognised, computer name sent, `pendente` kept in the state, new messages; the installer log scrubbing covers the new code. Screens (customer page, customers list, machine record) with 8 browser tests (celular and desktop).
- Pending: VM proof, the David's store test, authorization of 0026 on the development database (go-live A19).

## 2026-10-26 — Migration 0026 on the development database and the store kit renewed

- The David authorized it: migration 0026 applied to the development database (27 migrations now); the dev API answers the new routes. Production is still pending (go-live A19).
- Store kit (Desktop and D:) rebuilt with agent 0.8.0 (binary 64ec1a70…efec934ef): the installer asks for "Código" (IMPL or 16 characters) and the guide explains both ways. Dry run (`-SoVerificar`) passed. The VM proof (step 12) is still waiting for the home network.

## 2026-10-26 — Full technical data of the machine (agent 0.9.0)

- Asked and approved by the David ("tudo que é técnico do PC"): GPU, antivirus state and names, memory modules (type, speed, maker, part number; never the serial), logical processors and clock, board, BIOS, Windows install day. Read with no WMI/PowerShell (registry, SMBIOS table, Security Center API); the rules tests and the approved-fields test were extended on purpose.
- Server: optional fields (older agents stay valid), no migration; new route `GET /api/maquinas/:id/especificacoes` (team only, no software/services/AnyDesk). A test proves the new fields do not raise a false hardware change.
- Screen: the "Dados técnicos" tab shows it all (browser test on celular and desktop, screenshot checked).
- Pending: proof in the VM and on the store machine; hardware-change events for GPU/memory modules would need a migration (David decides).

## 2026-10-26 — Visual organization (asked by the David)

- Customer page with tabs and the machines grouped by unit and sector with the state of each; customers list with online/waiting columns; machine record in one tab; panel with the machine numbers and the machines silent for the longest time. Plain HTML, no effects (see `docs/design.md`).
- Server: the machine list carries the agent state, last contact, IP and sector; `/api/clientes` counts online and waiting machines; new `GET /api/maquinas/resumo`. 5 API tests; browser tests on celular and desktop (`organizacao-visual.spec.ts`), and the older specs updated for the new tabs.

## 2026-10-26 — Remote actions (stage 5, step 8): built and tested, waiting for the VM proof

- Asked by the David (like the GLPI agent): restart, clean cache, printer commands. Decisions: four groups of actions (printer, restart, network, temporary files), the technician confirms on screen and the person at the machine is warned before a restart, a new permission for the technician of the portfolio. Plan and safety design in `docs/etapa-5.md` "Passo 8".
- Server (migration 0027, test database only): queue table the app cannot write, customer switch (born off, trigger-protected), 4 functions, 5 routes; 17 API tests + 10 isolation tests; two mutants killed.
- Agent: fixed catalog (no command ever comes from the server), executor service (third service, LocalSystem, only the agent can start it), local limit of 10 per hour, switch per machine; the rules tests were widened on purpose and pin what the executor may touch. Cleanup never goes through a link or junction (mutant killed).
- Screens: "Ações" tab (confirmation text says what each action does, restart has the warning time, history follows the action by itself) and the switch on the customer page with a warning to tell the customer first.
- Pending: VM proof, store test, migration 0027 on the development database (David decides), review by someone else (go-live A20).

## 2026-10-26 — Hosting on Render (Virginia), chosen by the David for cost

- Decision: Render, Virginia, everything there (database, private API, public screens); domain on Cloudflare (suporte.cybertecinformatica.com.br). `CLAUDE.md` §3 and `docs/go-live.md` item 5 now say that the production region is not in Brazil, so real customers wait for the accountant or lawyer on the international transfer (LGPD). The AWS package (`deploy/`, `docs/hospedagem.md`) stays as the way out.
- Probed a real Render database: roles can be created, but a role with BYPASSRLS cannot (no superuser). Migration 0029 (David approved the proposal): `glpi_sistema` reads and writes by explicit policies, one per table and command it was already granted, aimed at that role only; `glpi_app` untouched. New roles are created without BYPASSRLS (`docker/postgres/init.sh`, `deploy/postgres-init.sh`). Full suite (937) passes with the role without BYPASSRLS, plus 3 new isolation tests that pin the policies to the grants.
- `render.yaml` + `deploy/render/` (roles script, URL builder, Caddy for Render) + `ALVO` build argument in `deploy/Dockerfile`: the pre-deploy flow ran twice against the real Render database and the stack passed `smoke.sh`. NOT run as a Blueprint on Render yet.
- Open: the client address behind Render's proxies (go-live item 10), own encrypted backups outside Render, plan prices, migration 0029 on the development database (David decides), deleting the test database `glpi-teste`.

## 2026-10-26 — Pilot with real customers authorized by the David

- Explicit exception (recorded in `docs/go-live.md`): retention periods (item 8), data abroad (item 5) and the unsigned agent (A2) no longer block a pilot; they stay open. Priority: Telegram to the team and customer registration working on the real server (https://glpi-web-oy72.onrender.com, no custom domain). Portal user invitations (e-mail) come after.

## 2026-10-27 — Telegram on the real server

- New bot and a team group; the token and the group id were typed by the David in the Render dashboard only. `TELEGRAM_ENVIO_ATIVO='true'` in `render.yaml`. First real message (a test ticket opened by the David) arrived with number, customer, urgency, title and link, no description. It also proves that the scheduled jobs (`glpi_sistema`, without BYPASSRLS, migration 0029) read tickets and deliver notices on the real database. Customer registration and ticket creation worked on the real server.
- Pending: technicians and the manager into the group when the pilot starts.

## 2026-10-27 — Step 9, parts 2 and 3: who uses each computer

- The installer asks "Quem usa este computador?" (name and sector, up to 5); the service sends the list once (agent 0.12.0, `pessoas.json` + `estado.json`). Server: migration 0030 (`maquina_pessoas`, RLS, trigger, function `agente_informar_pessoas`), team routes under `/api/maquinas/:id/pessoas`, audit as `maquina_alterada` without values.
- Team: "Quem usa este computador" on the machine record and inside each machine waiting for approval (link a name to a portal account of the same customer). Portal: "Seu computador" first, the ticket form chooses it and WARNS (never blocks) when another computer is picked; other people's names never reach the portal.
- Tests: 12 API, 11 isolation, 7+4+7 Go, browser (celular and desktop). Pending: migration 0030 on the development database (David decides), VM proof of the service sending the list, new pendrive kit (the pendrive was not plugged in).

## 2026-10-27 — Stage 6: manager dashboard, reports, knowledge base, equipment, QR code, phone

- Decisions D1 to D11 approved by the David (recommendations accepted). Built in the suggested order, each step with the full suite: dashboard and customer health (`/api/painel/gestor`), four reports in CSV with the audit `relatorio_exportado` (migration 0031), knowledge base with versions, from-a-ticket, review every six months and a database check for public articles (0032, new permission `publicar_artigos`), equipment in and out of the store (0033), QR code per machine (0034) and the phone screens.
- 2026-10-27, later: the David authorized both libraries. `pdfkit` 0.20.2 (API; PDF of the four reports, same content, filter, access rule and audit line as the CSV, format `pdf`; migration 0035 only widens the format accepted in the audit detail) and `qrcode-generator` 2.0.4 (web; draws the machine QR from the address only, with a print-only label). Both MIT, exact versions; `pnpm audit` has the same 11 findings as before (`nodemailer`, `fast-uri`), none from them. The drawn QR was checked on screen and by structure tests, but NOT scanned by a real phone yet.
- Waiting for the David: the migrations 0030 to 0035 on the development database; the screenshots at 360 and 390 px (`docs/capturas/etapa-6/`).

## 2026-10-27 — Inventory report and GLPI migration

- GLPI export (85 machines) converted into the import spreadsheets with `scripts/glpi-para-importacao.mjs` (GLPI group = customer; no group = default customer with the tag "Revisar cliente"); rehearsed through the real import screen on the test database: 5 customers, 5 units, 85 machines, 0 errors. Not uploaded anywhere: the David does it on the import screen. See `docs/migracao-glpi.md`.
- Stopgap for invitations without e-mail (`CONVITE_LINK_NA_TELA`) and Amazon SES support in the code (login + mandatory TLS). SES itself still needs the AWS account side (domain verified on HostGator DNS, production access, SMTP credentials typed in Render).
- "Criar acesso ao portal": the installer (agent 0.13.0) also asks each person's optional e-mail; on the machine record the team (who may invite) turns a name into an invitation of that customer's portal user with the machine's unit already released. The installer never creates an account. Migration 0037 only on the test database; the agent 0.13.0 must only be installed after the server is deployed (an older server refuses the new field). Pendrive kit updated to 0.13.0.
- Shortcut "Abrir chamado Cybertec" now has the brand icon (agent 0.13.1, icon embedded in agente.exe and written next to it). Checked with Windows itself; `agente atalho criar` on a machine with the service installed is still to be seen on the next real installation.
- New report "Inventário de máquinas" (screen, CSV, PDF): technical data from the agent per machine of one customer, filters by unit and label, never the AnyDesk ID, programs, services or MAC. Migration 0036 (audit detail accepts the kind `inventario`) is only on the test database; the development database waits for the David's OK.

## 2026-10-28 — Portal of a computer (no accounts, no passwords): step 1, the security base

- David's decision: the COMPUTER is the "user". A person at the PC opens a ticket from the desktop shortcut, picks their name from a list and writes the title and the description; no e-mail and no password. Design, risks and plan in `docs/acesso-pelo-pc.md`.
- Built (step 1): migration 0038 (technical customer user per machine `usuarios.maquina_id`, one-time links `links_pc`, functions `agente_gerar_link_pc` and `pc_consumir_link`, two RLS restrictions: a computer sees only its machine and opens tickets only about it, triggers that switch it off with the machine or its agent), routes `POST /api/agente/link-pc` (agent) and `POST /api/pc/entrar` (public, single use), short session (8 h, 1 h idle), the computer left out of every list of people and out of e-mail notices.
- The mandatory isolation test found a hole before release: a customer's manager could deactivate the computer's user by id; fixed in the same migration.
- Update 2026-10-28 (later): the agent side and the screens are built (agent 0.14.0, migrations 0039 and 0040). A local port in the agent (first idea) was refused by the agent's own rules (no port, no external program, one network package) and replaced: the service rewrites the shortcut file with a link that the server makes every 4 minutes. See `docs/acesso-pelo-pc.md`. The team panel is built too (migration 0041): the machine record shows whether the computer's portal is on and when it was last used, and the team switches it off and on; the ticket tells that the name was told on the computer, not proven. The Windows notification was postponed by the David (for now the confirmation is the banner on the page).
- (Older plan) Next: agent and shortcut (local channel), the PC screens, the team panel (revoke, last use, "pessoa informada"), and the Windows notification for the resolution confirmation. Nothing of this is on the development or production database yet.

- Update 2026-10-28 (first real test of the shortcut, agent 0.14.1): on a real Windows the service could not read the shortcut, so the shortcut never got its link and the diary said nothing. Cause: the service runs as the restricted virtual account `NT SERVICE\CybertecAgente` and the public desktop names only SYSTEM, the Administrators and interactive users. The unit tests ran with ordinary permissions and could not see it. Fix: the installer gives the service read and write over THE SHORTCUT FILE ONLY (`SDDLAtalho`, protected, users keep read and execute; the folder is untouched); the service rewrites the file in place; every problem now has one diary line (`atalho_pc_sem_acesso`, `atalho_pc_nao_gravou`, ...); after a failure it waits 3 minutes so a lasting problem cannot eat the 30 links per hour. Also found: a machine that is uninstalled and installed again is registered again and stays pending until the team approves it (the server answers 409 `atalho_pc_recusado`). Tests: write in place, no temp file on the folder, one line per kind, wait after failure, and the permission applied to a real file on Windows. PROVEN on a real Windows the same day: updated in place to 0.14.1, machine approved, the shortcut got its link and the David opened a ticket from it.
- Update 2026-10-28 (e-mail in production): Amazon SES is out of the sandbox (50,000 a day, 14 a second, region sa-east-1) and the first real messages arrived: the new-device notice and the password recovery, sent from the shop domain. `CONVITE_LINK_NA_TELA` is now `false` in `render.yaml` (invitations go by e-mail; the link on screen stays as a plan B, see `docs/hospedagem-render.md`). `AVISOS_EMAIL_ATIVO` stays `false` until the David approves the notices of ticket status to customers.
- Update 2026-10-28 (customer notices): the David approved the e-mail notice of ticket changes to customers; `AVISOS_EMAIL_ATIVO` is `true` in `render.yaml` (takes effect at the next deploy of the glpi-api). Text: subject "Chamado N: novidade", a fixed sentence, the number and the portal link; no description, no comment, no author. Never sent to a computer user or to a deactivated person; each person can turn the notices off.
- Update 2026-10-29 (network installer): the team tool to install the agent on the Windows machines of a customer LAN (first case: the hospital) was built test-first in `apps/agente/ferramentas/instaladorrede/` (range and limits, selection, batch with concurrency and time limit, secrets only in the child environment, kit check, discovery of the WinRM port, local log). Server side: deployment codes now accept up to 100000 machines (migration 0042) and the installer script has a silent mode (`-Silencioso`, code from `CYBERTEC_CODIGO`). Decisions of the David: one administrator password per batch, 7-day code with no practical machine limit. NOT proven yet: the remote installation end to end (needs two virtual machines, then a real test PC); batch removal does not exist. See `docs/instalador-de-rede.md`.
- Update 2026-10-29 (pendrive without questions): the folder "agente universal teste 1" (a `.bat` that asks for administrator rights itself, reads the deployment code from `codigo.txt` and runs `instalar.ps1 -Silencioso`) was tested by the David on a real machine of the shop: it installed the agent with nothing typed. The code stays as plain text on the pendrive: use a short validity, delete the line after the test and revoke the code. Still to test: the network installer (`instalador-rede.exe`) against another machine.
- Update 2026-10-30 (extended inventory, part 1, agent 0.15.0): the agent now collects the equipment type (SMBIOS chassis), the active monitors (EDID by the registry, presence by the device manager: manufacturer, model, size in inches, resolution and refresh rate of the preferred timing) and the kind of connection of the main interface (virtual adapters count as "outro"); the machine record shows them (group "Monitores", "Tipo de equipamento", "Conexão de rede", "Navegadores instalados") and the report "Inventário de máquinas" has the 16 columns of the Sisnor spreadsheet in its order plus "Taxa de atualização (Hz)": the CSV carries them as numbers, the screen and the PDF show a readable text of the monitors and the memory and disk details (new `destino` of a column). The default browser is NOT collected (the registry key of each user is not readable by the service account); installed browsers are shown by name. Checked on the David's notebook with the real collection test: notebook, 1920x1080 at 144 Hz and 15.5 inches, the same as Windows reports. NOT yet proven: a desktop, an external monitor (plug and unplug), a machine with the service installed, and how the PDF looks on paper (no PDF renderer in the build environment). **Deploy the glpi-api BEFORE installing agent 0.15.0 anywhere: the contract is strict and the old server refuses the new keys with 400.**
- Update 2026-10-30 (msinfo32 file, part 2, agent 0.16.0): the action `gerar_nfo` (button "Gerar arquivo msinfo32 (.nfo)" on the machine record, tab Ações) makes the executor run the msinfo32 of Windows (the ONE external program, David's exception, pinned by `internal/regras/msinfo_test.go`), the agent gzips the file, sends it (3 tries) and always deletes it from the machine. Server: migration 0043 (`maquina_nfo`, insert only, RLS with `baixar_nfo`; admin and gestor only), route `POST /api/agente/acoes/:id/nfo`, list and download for the team with audit (`nfo_baixado`), retention 90 days PROVISIONAL. The file is kept in the object store, NOT scanned by the attachment scanner (it comes from our own executor and is only downloaded). **Production has NO real object store yet: set `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` and `ANEXOS_LINK_SECRET` in the Render dashboard, otherwise the upload answers 503.** Deploy order: glpi-api (migration 0043) BEFORE installing agent 0.16.0. NOT proven yet on a real machine as a service (msinfo32 as LocalSystem, session 0, may give an incomplete file): first proof pending with the David.
- Update 2026-10-30 (msinfo32 file, first real proof on the sales machine, agent 0.16.1): action `gerar_nfo` ended `Concluída` with "arquivo de 4 MB enviado ao sistema" at 15:29. The file was downloaded and the David reported it opened. Errors found and fixed on the way: (1) the server refused the file with 400 because msinfo32 writes UTF-16 LE with BOM and the validator read UTF-8 (fixed in the API, commit 9f71cd7); (2) the S3_BUCKET variable on Render still had the example name `cybertec-anexos-exemplo`, so the upload failed with NoSuchBucket (fixed by the name of the real bucket in sa-east-1); (3) the 8-minute executor limit was too short for SYSTEM (measured 631 s, 33 MB on the notebook), now 12 min (agent 0.16.1, commit a58dd66). Still open: the agent does not write a diary line when the server refuses the file (it only shows as "Não deu certo"); and the size on the sales machine (4 MB) must be checked against a full report.
- Update 2026-10-30 (msinfo32 in a batch): on the page of a customer, the list of machines has a check box per machine (and "Marcar todas"), and a bar asks for the msinfo32 file of ONLY the marked machines (other actions are not in the batch, by the David\x27s decision). Each machine goes through the same checks as a single action and the result names the ones that were refused (offline, already busy). New tab "Arquivos msinfo32" of the customer: a central list with the name of the machine beside each file and the download. API: `POST /api/acoes-remotas/lote` and `GET /api/clientes/:id/nfo` (see `docs/rotas.md`). Tests: API (nfo-lote, with isolation) and browser (desktop and phone). Needs the deploy of glpi-api and glpi-web; no new migration and no new agent.
- Update 2026-10-30 (zip of msinfo32 files): the tab "Arquivos msinfo32" of a customer has a check box per file, "Marcar todos" and the button "Baixar marcados (.zip)" (up to 50 files). The zip is written by hand in a stream (`apps/api/src/agente/zip.ts`, no new dependency); opened with Windows own Expand-Archive on a real 33 MB report and the content is identical (same hash). Every file inside is audited as a download.
- Update 2026-10-30 (machine selection and batch deactivation): the customer machine list has one `Selecionar todas` checkbox, including its partial state, shared by the msinfo32 and machine-management permissions. A team member with `cadastrar_maquinas` can select active approved machines and deactivate them together after a confirmation; this is not a physical deletion, so history remains and every machine can be reactivated. API: `POST /api/maquinas/desativar-lote`, one transaction and one audit row per machine; an inaccessible or already inactive machine does not stop the other selections. Tests: 6 API, plus the list and msinfo32 browser specs on desktop and phone.
- Update 2026-10-30 (rename computer, agent 0.17.0): migration 0044 adds the fixed `renomear_computador` action. The new Windows name is checked in the web UI, API schema, database function and table constraint (1–15 ASCII letters/digits/hyphens, no edge hyphen, not all digits). It never runs in a batch and a domain member is refused with `dominio`. Restart with a warning and synchronizing the name in this system are explicit opt-ins; synchronization happens only after the agent reports `renomeado`. The team screen records the requested name and explains `renomeado`, `renomeado_sem_reinicio`, and `dominio`. API test: 15 passed; browser scenarios passed separately on desktop and mobile with screenshots. Pending: deploy API then web, then a reversible proof on a real non-domain Windows machine.
- Update 2026-11-05 (hospital batch, ~150 PCs, 8 did not enter): cause found in `agente_implantar`: the rule "same fingerprint in this customer = same machine" swallowed computers made from a copied disk image (same `MachineGuid`, often a placeholder BIOS), so ADM-3 never appeared and installing it REVOKED the agent of ADM-1; a computer renamed before reinstalling also kept its old name (the machine was reused and the name never refreshed). Migration 0045 changes the rule: the same fingerprint reuses the machine only when the computer reports the SAME name (case-insensitive; compared with `maquinas.nome_do_agente`, or with `nome` for machines older than the migration); another name is another machine, pending, and the first agent is left alone. A renamed computer enters with its new name and the old record stays for the team to deactivate (the new "Desativar" in the machine list helps). Server only: no new agent. NOT done, on purpose: rewriting the Windows `MachineGuid` in the installer (it changes the identity of the machine and affects other software); the real cure for copies is to generate the image with Sysprep. To recover the 8 that never entered: run the installer again on each one (it now creates them as pending machines). Tests: 9 new (clones, rename, limit, other customer) and the old deployment and isolation tests pass.
- Update 2026-11-05 (self-update made real, agent 0.18.0): the David decided the self-update is mandatory before the next round in the field. Done: two production Ed25519 keys made with `pnpm agente:chaves` (main and backup; the private halves are in the folder `chaves-agente-cybertec` of the David's user profile, outside the repository, and he keeps copies), their PUBLIC halves embedded in `internal/atualizacao/chaves.go` (test: both present, an offer signed by another key is refused); every installation by the kit now turns `atualizacaoAutomatica` ON, fresh or over an older agent (before, `--atualizar` kept it off), while the remote-actions switch stays as it was. With the switch on and no stable version, nothing is offered: the first publication is what starts it. Kit 0.18.0 built (SHA-256 `51d3e202...`), Desktop kit refreshed. Agent suite and integration green. STILL OPEN before the first release reaches the hospital: (1) a way to publish a release in PRODUCTION (the tool writes as the database owner and the Render database accepts no outside connection); (2) a pilot on 3 to 5 real machines that update themselves from 0.18.0 to a 0.18.1; (3) the security review of the updater by someone else; (4) the Windows code-signing certificate (A2) stays optional for the updates themselves (they are protected by the Ed25519 signature), but avoids SmartScreen and antivirus warnings.
- Update 2026-11-05 (publishing a release in production): the Render database accepts no outside connection, so the owner tool could never publish there. By the David's choice, an administrator now publishes from "Versões do agente" (block "Publicar versão": the three files of `pnpm agente:assinar`). The server checks the Ed25519 signature against `AGENTE_CHAVES_PUBLICAS`, the size and the SHA-256 before storing; the new function `agente_versao_publicar` (migration 0046) repeats the permission and the hash, writes `agente_versao_publicada` to the audit, and is the only writer of the release tables (the application role still cannot write them). Every agent checks the signature again with its embedded keys, so a stolen administrator session cannot introduce a program. Publishing never makes a version the stable one. Tests: API 10 new (and the update and isolation suites), browser 4 new (desktop and phone, with a test-only key derived from a fixed seed in `e2e/chave-teste-e2e.ts`). Needs on Render: the variable `AGENTE_CHAVES_PUBLICAS` in the dashboard of `glpi-api` (the value is in `render.yaml`) and the deploy of `glpi-api` (migration 0046) and `glpi-web`.
- Update 2026-11-05 (machine score and upgrade quotes): by the David's decisions, a 0–100 score per machine for the TEAM (triage), computed by the server from the latest inventory of the valid agent with the approved rule (HD on the Windows disk, free space, memory, Windows 7/8/10, antivirus, BIOS age; missing data never costs points), shown as a badge in the customer's machine list, in a block "Máquinas que mais precisam de atenção" and on the machine record with each reason and suggestion. Upgrade quotes (scope widened by the David, recorded in CLAUDE.md): permission `fazer_orcamentos` (admin, gestor and technician, the technician only for the carteira by RLS); tables `orcamentos` and `orcamento_itens` (migration 0047) with RLS, numbering per customer, editing only as a draft (trigger), no deletion of a quote; a draft is born from the score suggestions of the marked machines, the team edits items and prices in reais (kept in cents), moves the status (enviado, aprovado, recusado, back to rascunho) and downloads a PDF for the customer that never carries IP, user, AnyDesk ID or serial. Creating, editing, changing status and generating the PDF are audited (never the prices). Tests: shared rule (one per row), API score (6), quote isolation (6) and routes with PDF (10), browser on desktop and phone. Deploy: glpi-api (migration 0047) then glpi-web. Left for later: the price table that fills the values, the new agent data (disk health, failures, Windows Update, TPM and Secure Boot) and the SFC/DISM repairs (need a new exception).
