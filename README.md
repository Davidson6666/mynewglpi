# Service Desk & Inventory

In-house replacement for the store's GLPI: customers, sites (unidades), departments (setores), machines, maintenance tickets (chamados), remote access and knowledge base.

See [CLAUDE.md](CLAUDE.md) for project rules and [docs/progresso.md](docs/progresso.md) for status.

## Claude Code skills and plugins

Skills available in the environment and how they are used in this project.

| Skill / plugin | Used for | Why |
|---|---|---|
| `security-review` | End of every stage | Data is sensitive (hospitals, law firms, LGPD); catches auth, isolation and injection issues before a stage closes. |
| `code-review` | Before each commit batch | Correctness review of the diff. |
| `simplify` | After implementing a step | Keeps code small and readable. |
| `web-design-guidelines` | UI stages | Accessibility and UX audit against the Web Interface Guidelines. |
| `modern-web-guidance` | Frontend work | Current HTML/CSS/JS practices (forms, dialogs, responsive layout). |
| `vercel-react-best-practices` | Frontend work | React performance guidance (the React-only parts; we do not use Next.js or Vercel). |
| `vercel-composition-patterns` | Component library | Composition patterns for shadcn/ui-based components. |
| `minimalist-ui` | Design system (`docs/design.md`) | Matches the "clean and sober" visual direction. |
| `claude-mem` | Across sessions | Recalls earlier decisions and work. |
| `run` | Verifying changes | Launches the app to confirm behavior beyond tests. |

Not used: game, pixel-art, Vercel deploy and marketing-site skills (out of scope; hosting is Render, then a Brazilian region).

No third-party skill has been installed. Any proposal follows CLAUDE.md §1 (official source, shown to David, approval first).
