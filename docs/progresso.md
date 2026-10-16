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

**Blocked / waiting for David**
- `docs/etapa-1.md`: the stage 1 prompt text was not available in this session; needs to be pasted.
- Closed data model: not available in this session; glossary table names are provisional and columns are missing.
- Light/negative logo (SVG preferred) for dark mode.

**Design approved (2026-10-16):** charcoal primary actions, brand red (`#AE3335`) for identity only, Inter + JetBrains Mono, 14px tables. See `docs/design.md`.

**Known pending items** (from CLAUDE.md §12)
- Retention periods: waiting for accountant/lawyer confirmation; keep configurable.
- AnyDesk commercial plan: check before mass integration.
- Move hosting to a Brazilian region before the first real customer.
