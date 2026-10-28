# Ferramentas de IA no projeto

Registro das ferramentas instaladas a pedido do David, conforme `CLAUDE.md` §1 (o que faz, de onde vem, por que foi aprovada).

| Ferramenta | Origem | Versão | Para que serve | Onde fica | Aprovada em |
| --- | --- | --- | --- | --- | --- |
| superpowers | obra/superpowers (Jesse Vincent, MIT) | 7.0.1 | Disciplina de trabalho: planejar, TDD, depurar, verificar antes de afirmar | Plugin do Claude Code (usuário) | 2026-10-28 |
| OmniRoute | cheaper-inference/OmniRoute (Diego Souza, MIT) | 3.8.52 | Gateway local para vários provedores de modelo | npm global, no computador do David, **sem** modo MITM e **sem** chaves cadastradas | 2026-10-28 |
| caveman | JuliusBrussee/caveman (Apache-2.0) | 4.0.1 | Respostas mais curtas no Claude Code | Plugin do Claude Code (usuário); **liga por padrão em cada sessão** | 2026-10-28 |
| claude-code-security-review | anthropics/claude-code-security-review (Anthropic, MIT) | commit `0c6a49f` | Revisão de segurança de cada pull request, em `.github/workflows/security-review.yml` | GitHub Actions; precisa do segredo `CLAUDE_API_KEY` | 2026-10-28 |

## Cuidados por ferramenta

- **caveman:** a telemetria só vale para o CLI `@caveman-ai/cli`, que não foi instalado; por isso nada é enviado por ele. O roteamento para a nuvem e a compressão de arquivos (`/caveman-compress`, que reescreve `CLAUDE.md`) não foram usados. Para desligar as respostas curtas numa sessão: `/caveman off`. Para não ligar sozinho: definir `"defaultMode": "manual"` em `~/.config/caveman/config.json`.
- **OmniRoute:** não é usado nas sessões de trabalho. Antes de cadastrar qualquer chave de provedor ou ligar o modo MITM, pedir aprovação de novo. Desinstalar: `npm uninstall -g omniroute`.
- **security-review (Action):** o código dos pull requests é enviado à API da Anthropic. Em repositório com dado de cliente, isso precisa ser reavaliado. Ativar no GitHub a opção de aprovar workflows de contribuidores externos.
