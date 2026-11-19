# Cybertec Chamados

In-house replacement for the store's GLPI: customers, sites (unidades), departments (setores), machines, maintenance tickets (chamados), remote access and knowledge base.

Project rules: [CLAUDE.md](CLAUDE.md). Status: [docs/progresso.md](docs/progresso.md). Stages: [docs/etapa-1.md](docs/etapa-1.md), [docs/etapa-2.md](docs/etapa-2.md), [docs/etapa-3.md](docs/etapa-3.md).

## Layout

| Path              | What                                                                                                                  |
| ----------------- | --------------------------------------------------------------------------------------------------------------------- |
| `apps/api`        | Fastify + Drizzle API. Migrations in `apps/api/drizzle`, schema in `src/db/schema.ts`.                                |
| `apps/web`        | React + Vite + Tailwind web app. Browser tests in `apps/web/e2e`.                                                     |
| `packages/shared` | Permissions, profiles, home-view rules, ticket transitions, business-hours calendar and API contracts shared by both. |
| `scripts/`        | Setup helpers (`telegram-chat-id.mjs`).                                                                               |
| `docs/`           | Glossary, retention, design system, stage specs and progress log.                                                     |

## Running locally

Requirements: Node 24+, pnpm 12, Docker Desktop.

```sh
cp .env.example .env          # then fill the secrets (command to generate them is in the file)
pnpm install
pnpm db:up                    # PostgreSQL 18 (5433), Mailpit (SMTP 1025, UI :8025), SeaweedFS S3 (8333)
pnpm db:migrate               # migrations + versioned seed of permissions and profiles
pnpm db:seed -- voce@empresa.com.br "Seu Nome"   # first admin; prints a one-time link to set the password
pnpm dev                      # API on :3000, web on http://localhost:5173
```

The first admin opens the printed link, sets a password, then signs in and enrols an authenticator app (mandatory for the team). E-mails in development go to Mailpit, nothing is really sent.

## Tests

```sh
pnpm test                # unit + integration (API against the glpi_test database)
pnpm test:isolamento     # MANDATORY customer isolation tests (database and API)
pnpm test:rapido          # day-to-day run: everything except the slow all-routes customer test; the full `pnpm test` runs before every commit
pnpm --filter @glpi/web test:e2e   # browser tests (Playwright); needs `pnpm db:up`
pnpm lint && pnpm typecheck
pnpm audit               # dependency vulnerabilities, before closing each stage
```

The isolation suite (`*.isolamento.test.ts`) must pass before any stage is considered done (CLAUDE.md §8). Browser tests run their own API (port 3100) and web server (port 5174) against the test database. First time only: `pnpm --filter @glpi/web exec playwright install chromium`.

## Attachments: storage and malware scanner

Attachments (stage 4) go through: size check, type detection by content, metadata removal (images re-encoded with `sharp`; PDFs checked and cleaned by an in-house structure reader, see `apps/api/src/anexos/pdf.ts`), storage under a random UUID key, then a malware scan by the minute job before anyone can download them.

- **Upload is OFF** (`ANEXOS_ENVIO_ATIVO=false`) in every environment until a real scanner is chosen. The configuration refuses `ANEXOS_ENVIO_ATIVO=true` without a scanner, and refuses `ANEXOS_SCANNER=falso` (test double) in production.
- **Storage** is any S3-compatible service (`S3_*` variables in `.env.example`). The application uses only `PutObject` and `GetObject`. Development and tests use SeaweedFS 4.48 (Apache-2.0) from `docker-compose.yml`, on buckets `S3_BUCKET` and `TEST_S3_BUCKET` (created automatically in dev/test). Production: a provider in São Paulo, still to be chosen.
- **Downloads** go through the API (session checked on every request, 5-minute link bound to the user), never a presigned S3 URL.
- The tests need `pnpm db:up` running (attachment tests store and read real objects).

## Collection agent (stage 5)

The agent is a Go program that runs on customer machines and only **pushes** inventory data to the server (it never receives commands). Decisions: [docs/etapa-5.md](docs/etapa-5.md). Server-agent contract: [docs/agente-contrato.md](docs/agente-contrato.md).

- **Step 1 (done, no Go yet):** the server side. Installation code (24 h, single use, shown once, only its hash is stored), machine token (only its hash is stored), heartbeat, strict inventory schema, revocation and clone detection, the "Agente" tab on the machine record. The application role cannot write the agent tables nor read the hashes; the agent routes (`/api/agente/*`) accept only a machine token (never a session) and every write goes through a database function that finds the machine from the token. A fake agent drives the tests (`apps/api/test/helpers/agente-falso.ts`).
- **Step 2 (Windows, heartbeat only, no inventory):** `apps/agente/`, a Go module with the standard library and `golang.org/x/sys` only. A Windows service under the virtual account `NT SERVICE\CybertecAgente`, the machine token protected with DPAPI in that account, a heartbeat every 5 minutes, and a full stop on a 401. The agent opens **no port**, talks **only HTTPS** to the one configured server, verifies its certificate like a browser (no option to turn that off), and follows no redirect. See "Regra de rede do agente" in [docs/etapa-5.md](docs/etapa-5.md). Commands:

  ```bash
  pnpm agente:verificar      # gofmt + go vet + go mod verify + go test
  pnpm agente:build          # dist/agente.exe (static, reproducible) and its SHA-256
  pnpm agente:vuln           # govulncheck
  pnpm agente:integracao     # the Go client against the REAL API on the test database
  ```

  The VM test kit (scripts and instructions) is in `apps/agente/teste-vm/`.

- **Go toolchain (pinned):** go1.27.3, installed from the official zip after its SHA-256 was checked against go.dev (details and checksums in docs/etapa-5.md, D8). **Install path on David's development computer:** `C:\Users\david\ferramentas\go1.27.3\go\bin\go.exe` (not in the PATH; set `GO_BIN` to it, or add that folder to the PATH). `govulncheck` v1.8.0 is in `C:\Users\david\ferramentas\go-tools\govulncheck.exe` (set `GOVULNCHECK_BIN`), and `staticcheck` 2026.2.2 (v0.8.2, a development tool outside the module and outside the binary) in the same folder (set `STATICCHECK_BIN`; `pnpm agente:verificar` runs it when set). Both live outside the repository. The agent always builds with `GOTOOLCHAIN=local`, `CGO_ENABLED=0`, `-trimpath` and read-only modules.

## Spreadsheet import

Templates live in [docs/modelos-importacao](docs/modelos-importacao) and are also downloadable on the import screen. Customers are referenced by `codigo_cliente`; units and sectors by name. CSV (`;` or `,`, UTF-8 or Windows-1252) or Excel `.xlsx`; up to 5,000 rows and 5 MB (XLSX also limited to 50 MB uncompressed, checked before opening). After changing the template columns in `apps/api/src/importacao/modelos.ts`, run `pnpm --filter @glpi/api modelos:gerar` (a test fails if the files drift).

## Database roles

| Role           | Used by             | Notes                                                                                                                                                                                                                                                                                |
| -------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `glpi_owner`   | migrations and seed | owns the schema; bypasses RLS as owner                                                                                                                                                                                                                                               |
| `glpi_sistema` | scheduled jobs only | no BYPASSRLS: explicit policies (migration 0029) and minimal grants: reads tickets/SLA/calendar, writes ticket status (auto-close), events and notifications; no access to machines, AnyDesk IDs or comments                                                                                                               |
| `glpi_app`     | the running API     | not owner, no BYPASSRLS: RLS always applies; only SELECT/INSERT on history tables (`auditoria`, `eventos_maquina`, `chamado_eventos`, `chamado_comentarios`, `notificacao_envios`; `sessoes_remotas` allows only its single closing update); no DELETE on records (logical deletion) |

Each authenticated request runs in a transaction with `app.usuario_id` set; RLS policies derive what the user can see from that id alone. See `apps/api/drizzle/0001_seguranca.sql` and `0005_seguranca_cadastros.sql` (machine triggers: operational vs management fields, machine events, no deactivation with active machines).

## Tickets, SLA and scheduled jobs

Status transitions are defined once in `packages/shared/src/chamados.ts` and enforced again by a database trigger. Deadlines use the business-hours calendar (Mon-Fri 08:30-12:00 and 13:30-18:00, Sat 08:30-12:30, holidays) editable on screen at **Expediente e prazos**. Every minute the API runs the scheduled jobs (SLA alerts, escalation, auto-close, notification delivery) as `glpi_sistema`, guarded by a Postgres advisory lock so only one instance runs them. Without `DATABASE_SISTEMA_URL` the jobs are disabled.

## Telegram notifications

Messages carry only ticket number, customer, urgency, title and link, never the description. Configuration lives only in `.env` (never in code, logs, database or chat):

| Variable                               | Meaning                                                                                                                                                                                                                                                                                           |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TELEGRAM_BOT_TOKEN`                   | Token from @BotFather. Secret.                                                                                                                                                                                                                                                                    |
| `TELEGRAM_CHAT_ID`                     | ID of the group that receives the messages.                                                                                                                                                                                                                                                       |
| `TELEGRAM_ENVIO_ATIVO`                 | `false` (default): deliveries are recorded as simulated and nothing leaves the server. `true` only after David approves real sending.                                                                                                                                                             |
| `AVISOS_EMAIL_ATIVO`                   | `false` (default): customer e-mail notices (status change, team reply) are recorded as simulated and nothing is sent. `true` sends through `SMTP_HOST` (Mailpit in development). Invitation, password recovery and new-device e-mails ignore this switch. A real provider needs David's approval. |
| `CONTATO_TELEFONE`, `CONTATO_WHATSAPP` | How to reach the store, shown on the public emergency page (`/emergencia`). Empty = the page says "Ainda não informado". WhatsApp: digits only with country and area code; the page builds the chat link from the number and nothing else. Real numbers come from the store.                      |

To find the group ID: add the bot to the group, send a command there (e.g. `/teste@<bot_username>`), then run

```sh
node scripts/telegram-chat-id.mjs
```

It prints only chat IDs and names, never the token (tested). Failed deliveries are retried with growing delay (1, 2, 4, 8 minutes, up to `NOTIFICACAO_MAX_TENTATIVAS`); a definitive failure shows in the managers notification bell. A test (`apps/api/test/segredos.test.ts`) fails if any versioned file contains a bot-token pattern.

## Authorization middleware

Every route declares `config.acesso` (`publico`, `autenticado` or `exigir(...permissions)`, see `apps/api/src/autorizacao.ts`). A route without it stops the server at startup. Handlers query through `req.comoUsuario(...)`, so RLS applies on top of the permission check.

## Deployment notes

- Behind a proxy (Render, load balancer) set `TRUST_PROXY=true` and `API_HOST=0.0.0.0`.
- Serve the web build and the API under the same origin (cookies are `SameSite=Strict`).
- Production must run in a Brazilian region (CLAUDE.md §3).

## Claude Code skills and plugins

| Skill / plugin                | Used for                         | Why                                                                                                                                                                                                                                                                                                  |
| ----------------------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `modern-web-guidance`         | Stage 1-3 web screens            | Guides applied: `autofill-sign-in-form` (autocomplete, `current-password`/`new-password`, show-password toggle), `dark-mode-toggle` (`<meta name="color-scheme">` + `light-dark()`, three-state choice in the user menu), `platform-controls-dismiss-dialog` (native `<dialog>` with `showModal()`). |
| `security-review`             | End of each stage                | Data is sensitive (hospitals, law firms, LGPD). In stage 1 everything was already committed on `main`, so the skill had no pending diff; a manual review was done instead and its findings fixed (commit `fix(security): ...`).                                                                      |
| `code-review`                 | Before each commit batch         | Correctness review of the diff.                                                                                                                                                                                                                                                                      |
| `simplify`                    | After implementing a step        | Keeps code small and readable.                                                                                                                                                                                                                                                                       |
| `web-design-guidelines`       | UI stages                        | Accessibility and UX audit against the Web Interface Guidelines.                                                                                                                                                                                                                                     |
| `vercel-react-best-practices` | Frontend work                    | React performance guidance (the React-only parts; no Next.js or Vercel here).                                                                                                                                                                                                                        |
| `vercel-composition-patterns` | Component library                | Composition patterns for the shadcn/ui-style components.                                                                                                                                                                                                                                             |
| `minimalist-ui`               | Design system (`docs/design.md`) | Matches the "clean and sober" visual direction.                                                                                                                                                                                                                                                      |
| `claude-mem`                  | Across sessions                  | Recalls earlier decisions (it was unavailable in the first session).                                                                                                                                                                                                                                 |
| `claude-council`              | Important decisions, on request  | Added 2026-11-19 by the David, from a zip in his Downloads (author unknown; one text-only SKILL.md, no scripts, no network). Five independent advisers, a blind review and one verdict. Only when he says "consulte o conselho"; it costs about 11 steps per use. |
| `run`                         | Verifying changes                | Launches the app to confirm behavior beyond tests.                                                                                                                                                                                                                                                   |

The machine report (2026-11-15) also used `superpowers` (brainstorming, writing-plans, executing-plans, test-driven-development). The diagnosis and logs (2026-11-15) also used `superpowers` (brainstorming, writing-plans, executing-plans, test-driven-development) and `/security-review` before closing. The backup status (2026-11-14) also used `superpowers` (brainstorming, writing-plans, executing-plans, test-driven-development). The scheduled actions (2026-11-14) also used `superpowers` (brainstorming, writing-plans, test-driven-development: every step started as a failing test) and `/security-review` before closing. The network map (2026-11-14) also used `superpowers` (brainstorming, test-driven-development: every step started as a failing test). The customer sheet and the Bling connector (2026-11-07) also used `superpowers` (brainstorming, writing-plans, executing-plans, test-driven-development: every step started as a failing test) and `security-review`. The wallpaper actions (2026-11-06) also used `superpowers` (brainstorming, writing-plans, test-driven-development: every step started as a failing test) and `security-review`. The legacy agent (Windows 7, 2026-11-06) also used: `superpowers` (brainstorming, writing-plans, executing-plans, test-driven-development: every step was written as a failing test first), `caveman` (short replies), and `security-review` before it is called done (it changes the agent-server communication and certificate handling).

Not used: game, pixel-art, Vercel deploy and marketing-site skills (out of scope; hosting is Render, then a Brazilian region).

**Project agent.** `.claude/agents/tarefas-leves.md` is a light helper (Haiku) for simple chores: re-reading docs, searching, summarizing long output, formatting and trivial lint fixes. It must stop and report (`PARE: segurança/isolamento`) when a chore touches security or customer isolation. RLS, triggers, migrations, permissions, authentication, attachments, status/SLA rules and the final review of acceptance criteria stay with the main model.

No third-party skill has been installed. Any proposal follows CLAUDE.md §1 (official source, shown to David, approval first).

### Third-party packages with install scripts

pnpm blocks install scripts by default; only these are allowed (`pnpm-workspace.yaml`): `argon2` (native Argon2id binding) and `esbuild` (platform binary used by Vite, tsx and drizzle-kit). `sharp` (stage 4) ships prebuilt libvips binaries as optional packages and needs no install script.
