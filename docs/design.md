# Design system

> **Status: PROPOSAL, waiting for David's approval.** Nothing here is implemented until approved. Tokens map to shadcn/ui CSS variables and Tailwind theme.

## Principles

- Clean and sober. Neutral surfaces; **one** accent color, reserved for primary actions ("Abrir chamado", "Assumir", "Conectar").
- Status is never conveyed by color alone: every status badge has a label and an icon.
- Dense tables stay legible: tabular numbers, 14px text, clear row separation.
- No operational screen requires horizontal scroll on mobile. On small screens, tables become stacked cards.
- Global search is always visible in the top bar.
- UI copy in pt-BR, task language, plain error messages without codes.

## Brand

Logo: [assets/logo-cybertec.png](assets/logo-cybertec.png) (CYBERTEC, Soluções em Informática).

| Token | Value | Source |
|---|---|---|
| `--brand-red` | `#AE3335` | Logo arc and "CYBER" (contrast about 6:1 on white) |
| `--brand-charcoal` | `#363435` | "TEC" and tagline |

**Open decision:** red already means "atrasado" and destructive actions in this system. Options:

- **A (recommended):** primary buttons use charcoal (`#363435`; dark mode: light gray button with dark text). Brand red only for identity: logo, active menu item, top bar detail. Red keeps a single meaning (alert) inside the app.
- **B:** primary buttons use brand red. "Atrasado" and destructive move to other treatments (e.g. orange badge, outline-only delete button). Stronger brand presence, but "Abrir chamado" and "Excluir" become visually close.

If A or B is approved, the teal proposal below is dropped.

## Color tokens

### Base

| Token | Light | Dark | Use |
|---|---|---|---|
| `--background` | `#FFFFFF` | `#0B1120` | Page |
| `--surface` | `#F8FAFC` | `#111827` | Cards, sidebar, table header |
| `--border` | `#E2E8F0` | `#1F2937` | Dividers, inputs |
| `--foreground` | `#0F172A` | `#E5E7EB` | Main text |
| `--muted-foreground` | `#475569` | `#9CA3AF` | Secondary text, labels |
| `--accent` (shadcn `--primary`) | `#0F766E` | `#2DD4BF` | Primary buttons, focus ring, links |
| `--accent-hover` | `#115E59` | `#5EEAD4` | Hover on primary |
| `--accent-foreground` | `#FFFFFF` | `#042F2E` | Text on accent |
| `--destructive` | `#B91C1C` | `#F87171` | Destructive actions |

Accent proposal: **teal (petrol)**. It stands apart from the status palette (blue, violet, amber, red, green) and reads as "technical" without being the generic default blue. Contrast of `#0F766E` on white is about 5.4:1 (AA).

### Ticket status (badge background / text)

| Status | Group | Light | Dark | Icon |
|---|---|---|---|---|
| Aberto | aberto | `#DBEAFE` / `#1E40AF` | `#172554` / `#93C5FD` | circle |
| Em atendimento | em atendimento | `#EDE9FE` / `#5B21B6` | `#2E1065` / `#C4B5FD` | play |
| Aguardando cliente, Aguardando peça, Visita agendada | aguardando (SLA paused) | `#FEF3C7` / `#92400E` | `#451A03` / `#FCD34D` | pause |
| Atrasado (derived: SLA breached) | atrasado | `#FEE2E2` / `#991B1B` | `#450A0A` / `#FCA5A5` | alert |
| Resolvido | resolvido | `#DCFCE7` / `#166534` | `#052E16` / `#86EFAC` | check |
| Fechado | fechado | `#F1F5F9` / `#475569` | `#1F2937` / `#9CA3AF` | lock |

"Atrasado" overrides the badge color of any active status and keeps the status name as text (e.g. red badge "Em atendimento · atrasado").

### Urgency

Shown as a text label plus a 1–4 bar icon, not as a colored badge, so it does not compete with status. Only "Crítica" uses color (`--destructive`).

## Typography

- **UI:** Inter (variable), self-hosted via `@fontsource-variable/inter`. No third-party font CDN, so no visitor IP is sent to an external service.
- **Monospace:** JetBrains Mono for IDs (ticket number, AnyDesk ID, serial numbers, IP/MAC).
- `font-variant-numeric: tabular-nums` in tables and timers.

| Token | Size / line height | Weight | Use |
|---|---|---|---|
| `text-xs` | 12 / 16 | 500 | Badges, table meta |
| `text-sm` | 14 / 20 | 400 | Body, tables (default) |
| `text-base` | 16 / 24 | 400 | Inputs on mobile (prevents iOS zoom), long text |
| `text-lg` | 18 / 28 | 600 | Card and section titles |
| `text-xl` | 20 / 28 | 600 | Page titles |
| `text-2xl` | 24 / 32 | 600 | Dashboard numbers |

## Spacing, shape, density

- 4px spacing scale (Tailwind default).
- Radius: `6px` controls, `8px` cards.
- Table row height: 36px desktop; touch targets at least 44px on mobile.
- Shadows: none on cards (border only); small shadow only on popovers and dialogs.

## Dark mode

Follows the system by default, with a manual toggle (system / light / dark) saved per user.

## Open questions for approval

1. Accent: teal `#0F766E` OK, or would you prefer another color (e.g. the store's brand color)?
2. Inter + JetBrains Mono OK?
3. Default text size 14px in tables OK for the team?
