# Design system

> **Status: APPROVED by David on 2026-10-16** (option A, Inter + JetBrains Mono, 14px tables). Tokens map to shadcn/ui CSS variables and Tailwind theme.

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

**Decision (option A):** primary actions use charcoal. Brand red is identity only: logo, active menu item indicator, a thin top bar detail. Inside the app, red keeps a single meaning: alert ("atrasado", destructive actions, "Crítica").

- Brand red is never used on buttons, badges or text that is not an alert.
- Links are charcoal (dark mode: light gray) and always underlined, since their color is close to body text.
- Dark mode needs a light version of the logo ("TEC" and tagline in white). **Pending:** ask for a negative/SVG version of the logo; until then, show the PNG on a light badge.

## Color tokens

### Base

| Token | Light | Dark | Use |
|---|---|---|---|
| `--background` | `#FFFFFF` | `#111111` | Page |
| `--surface` | `#FAFAFA` | `#1A1A1A` | Cards, sidebar, table header |
| `--border` | `#E4E4E7` | `#2A2A2A` | Dividers, inputs |
| `--foreground` | `#18181B` | `#E4E4E7` | Main text |
| `--muted-foreground` | `#52525B` | `#A1A1AA` | Secondary text, labels |
| `--accent` (shadcn `--primary`) | `#363435` | `#E4E4E7` | Primary buttons, focus ring, links |
| `--accent-hover` | `#1F1E1E` | `#FFFFFF` | Hover on primary |
| `--accent-foreground` | `#FFFFFF` | `#18181B` | Text on accent |
| `--brand` | `#AE3335` | `#D2484A` | Logo, active nav indicator, top bar detail (identity only) |
| `--destructive` | `#B91C1C` | `#F87171` | Destructive actions |

Neutrals are warm-neutral grays (no blue tint) to sit with the charcoal of the logo. Charcoal `#363435` on white has a contrast of about 12:1.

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

## Decisions

- 2026-10-16: option A (charcoal primary, brand red for identity only), Inter + JetBrains Mono, 14px table text. Approved by David.

## Pending

- Light/negative version of the logo (SVG preferred) for dark mode.

## Machine lists and the customer page (2026-10-26)

Asked by the David: more organized, no effects that weigh on the screen. Plain HTML only (`details`, tables as grids, no animation).

- **Customer page:** tabs (Máquinas, Unidades e setores, Implantação, Contratos, Pessoas), the machines first. The machines are grouped by unit (a `details` that opens and closes by itself, with "N máquinas · N online") and, inside it, by sector. A machine row shows name (and current user), system, IP and state with the time of the last contact. Machines that wait for approval have their own block above (with Aprovar and Recusar), not repeated in the table. A filter by name, IP, system or user appears when there are more than 6 machines.
- **Machine state badge** (`components/maquinas/estado.tsx`): label plus icon, never color alone. Online = resolved colors, Offline = waiting colors (needs attention), Sem agente = closed colors, Aguardando aprovação = open colors. The 15-minute rule is the one of `estadoDoAgente`.
- **Customers list:** columns Cliente, Código, Máquinas ("N máquinas · N online") and a badge when machines wait for approval.
- **Machine record:** one tab "Visão geral" (Identificação, Situação e rede, Cadastro e acesso, and for the team the technical specifications), then Chamados, Agente, Histórico. The header shows the state badge.
- **Panel:** numbers at the top (Total ativas, Online, Offline, Sem agente, Aguardando aprovação), the waiting machines, the machines silent for the longest time, then the older cards.
