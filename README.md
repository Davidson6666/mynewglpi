# Cybertec Chamados

In-house replacement for the store's GLPI: customers, sites (unidades), departments (setores), machines, maintenance tickets (chamados), remote access and knowledge base.

Project rules: [CLAUDE.md](CLAUDE.md). Status: [docs/progresso.md](docs/progresso.md). Stages: [docs/etapa-1.md](docs/etapa-1.md), [docs/etapa-2.md](docs/etapa-2.md).

## Layout

| Path | What |
|---|---|
| `apps/api` | Fastify + Drizzle API. Migrations in `apps/api/drizzle`, schema in `src/db/schema.ts`. |
| `apps/web` | React + Vite + Tailwind web app. Browser tests in `apps/web/e2e`. |
| `packages/shared` | Permissions, profiles, home-view rules and API contracts shared by both. |
| `docs/` | Glossary, retention, design system, stage specs and progress log. |

## Running locally

Requirements: Node 24+, pnpm 12, Docker Desktop.

```sh
cp .env.example .env          # then fill the secrets (command to generate them is in the file)
pnpm install
pnpm db:up                    # PostgreSQL 18 (port 5433) + Mailpit (SMTP 1025, UI http://localhost:8025)
pnpm db:migrate               # migrations + versioned seed of permissions and profiles
pnpm db:seed -- voce@empresa.com.br "Seu Nome"   # first admin; prints a one-time link to set the password
pnpm dev                      # API on :3000, web on http://localhost:5173
```

The first admin opens the printed link, sets a password, then signs in and enrols an authenticator app (mandatory for the team). E-mails in development go to Mailpit, nothing is really sent.

## Tests

```sh
pnpm test                # unit + integration (API against the glpi_test database)
pnpm test:isolamento     # MANDATORY customer isolation tests (database and API)
pnpm --filter @glpi/web test:e2e   # browser tests (Playwright); needs `pnpm db:up`
pnpm lint && pnpm typecheck
pnpm audit               # dependency vulnerabilities, before closing each stage
```

The isolation suite (`*.isolamento.test.ts`) must pass before any stage is considered done (CLAUDE.md §8). Browser tests run their own API (port 3100) and web server (port 5174) against the test database. First time only: `pnpm --filter @glpi/web exec playwright install chromium`.

## Spreadsheet import

Templates live in [docs/modelos-importacao](docs/modelos-importacao) and are also downloadable on the import screen. Customers are referenced by `codigo_cliente`; units and sectors by name. CSV only for now (`;` or `,`, UTF-8 or Windows-1252); up to 5,000 rows and 5 MB. After changing the template columns in `apps/api/src/importacao/modelos.ts`, run `pnpm --filter @glpi/api modelos:gerar` (a test fails if the files drift).

## Database roles

| Role | Used by | Notes |
|---|---|---|
| `glpi_owner` | migrations and seed | owns the schema; bypasses RLS as owner |
| `glpi_app` | the running API | not owner, no BYPASSRLS: RLS always applies; only SELECT/INSERT on history tables (`auditoria`, `eventos_maquina`); no DELETE on records (logical deletion) |

Each authenticated request runs in a transaction with `app.usuario_id` set; RLS policies derive what the user can see from that id alone. See `apps/api/drizzle/0001_seguranca.sql` and `0005_seguranca_cadastros.sql` (machine triggers: operational vs management fields, machine events, no deactivation with active machines).

## Authorization middleware

Every route declares `config.acesso` (`publico`, `autenticado` or `exigir(...permissions)`, see `apps/api/src/autorizacao.ts`). A route without it stops the server at startup. Handlers query through `req.comoUsuario(...)`, so RLS applies on top of the permission check.

## Deployment notes

- Behind a proxy (Render, load balancer) set `TRUST_PROXY=true` and `API_HOST=0.0.0.0`.
- Serve the web build and the API under the same origin (cookies are `SameSite=Strict`).
- Production must run in a Brazilian region (CLAUDE.md §3).

## Claude Code skills and plugins

| Skill / plugin | Used for | Why |
|---|---|---|
| `modern-web-guidance` | Stage 1 and 2 web screens | Guides applied: `autofill-sign-in-form` (autocomplete, `current-password`/`new-password`, show-password toggle), `dark-mode-toggle` (`<meta name="color-scheme">` + `light-dark()`, three-state choice in the user menu), `platform-controls-dismiss-dialog` (native `<dialog>` with `showModal()`). |
| `security-review` | End of each stage | Data is sensitive (hospitals, law firms, LGPD). In stage 1 everything was already committed on `main`, so the skill had no pending diff; a manual review was done instead and its findings fixed (commit `fix(security): ...`). |
| `code-review` | Before each commit batch | Correctness review of the diff. |
| `simplify` | After implementing a step | Keeps code small and readable. |
| `web-design-guidelines` | UI stages | Accessibility and UX audit against the Web Interface Guidelines. |
| `vercel-react-best-practices` | Frontend work | React performance guidance (the React-only parts; no Next.js or Vercel here). |
| `vercel-composition-patterns` | Component library | Composition patterns for the shadcn/ui-style components. |
| `minimalist-ui` | Design system (`docs/design.md`) | Matches the "clean and sober" visual direction. |
| `claude-mem` | Across sessions | Recalls earlier decisions (it was unavailable in the first session). |
| `run` | Verifying changes | Launches the app to confirm behavior beyond tests. |

Not used: game, pixel-art, Vercel deploy and marketing-site skills (out of scope; hosting is Render, then a Brazilian region).

No third-party skill has been installed. Any proposal follows CLAUDE.md §1 (official source, shown to David, approval first).

### Third-party packages with install scripts

pnpm blocks install scripts by default; only these are allowed (`pnpm-workspace.yaml`): `argon2` (native Argon2id binding) and `esbuild` (platform binary used by Vite, tsx and drizzle-kit).
