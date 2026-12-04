# Página "Ajuda": plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Uma página `/ajuda` dentro do sistema, só para a equipe, com uma seção por menu (para que serve, o que tem na tela, o que mudou com data, quem pode usar), um painel de Novidades, busca e índice, boa no celular e no computador.

**Architecture:** Todo o texto fica numa lista tipada em `apps/web/src/ajuda/conteudo.ts`; a página só desenha essa lista (sem API, sem banco, sem biblioteca nova). A lista do menu da equipe passa a ser uma constante exportada, usada pela barra de menus e por um teste que exige uma seção para cada item.

**Tech Stack:** React + TypeScript + Tailwind, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-04-pagina-de-ajuda-design.md` (aprovado pelo David em 2026-12-04).

## Global Constraints

- Código e comentários em inglês; todo texto da página em português do Brasil, simples, para um gestor que não acompanha o desenvolvimento: sem sigla sem explicar, sem nome de tabela, sem código de erro.
- Nenhuma dependência nova, nenhuma migração, nenhuma rota de API.
- Só a equipe vê a página; cliente do portal que abrir `/ajuda` volta para `/` (como as outras telas da equipe). `/ajuda/:id` (artigo do portal) não muda.
- Cada "mudança" escrita no conteúdo tem de existir em `docs/progresso.md`, `docs/glossario.md` ou nas specs de `docs/superpowers/specs/`, com a data de lá. Nada inventado: se não há fonte, a seção fica sem item em "O que mudou".
- Sem rolagem horizontal no celular; modo escuro; segue `docs/design.md`; botões em linguagem de tarefa.
- Sem push e sem deploy sem o OK do David.

## Review Focus

1. Item novo no menu da equipe sem seção na Ajuda: o teste falha (não passa em silêncio).
2. Cliente do portal abre `/ajuda`: volta para `/`, nunca vê o texto.
3. Busca sem resultado: mensagem clara ("Nada encontrado para …"), a tela não fica vazia sem explicação.
4. Texto longo ou palavra comprida no celular (360 px): quebra de linha, sem rolagem lateral.
5. Quem não tem a permissão de um menu vê a seção (é ajuda para todos), mas sem o botão "Abrir a tela"; o texto de "Quem pode usar" diz quem tem acesso.

---

### Task 1: Conteúdo, tipos e menu da equipe como constante

**Files:**
- Create: `apps/web/src/ajuda/conteudo.ts`, `apps/web/src/ajuda/conteudo.test.ts`, `apps/web/src/lib/menu-equipe.ts`
- Modify: `apps/web/src/components/layout/casca.tsx` (a lista `secoes` de `Navegacao` passa a vir de `MENU_EQUIPE`, mais o item "Ajuda"), `CLAUDE.md` (já alterado: item 7 da seção 10)

**Interfaces:**
- Consumes: `Permissao` de `@glpi/shared`; `tem` de `lib/sessao.ts`.
- Produces:
  - `lib/menu-equipe.ts`: `interface ItemDoMenu { para: string; rotulo: string; permissoes: Permissao[] }` (lista vazia = toda a equipe) e `MENU_EQUIPE: ItemDoMenu[]` com os 10 itens de hoje (Clientes, Carteira, Artigos, Relatórios, Frota, Preços, Problemas, Lotes, Importar, Solicitações LGPD, na mesma ordem e com as mesmas permissões) mais `{ para: '/ajuda', rotulo: 'Ajuda', permissoes: [] }` no fim. A barra usa `mostrar: item.permissoes.length === 0 || tem(usuario, ...item.permissoes)`.
  - `ajuda/conteudo.ts`: `GRUPOS_DE_AJUDA = ['Atendimento','Cadastros','Máquinas e frota','Comercial','Conhecimento e conformidade','Configurações'] as const`; `interface MudancaDeAjuda { data: string /* AAAA-MM-DD */; texto: string }`; `interface SecaoDeAjuda { id: string; rotulo: string; grupo: GrupoDeAjuda; caminho: string | null; permissoes: Permissao[]; paraQueServe: string; naTela: string[]; mudancas: MudancaDeAjuda[]; quemPode: string }`; `SECOES_DE_AJUDA: SecaoDeAjuda[]`; `novidades(secoes, n): { secao: SecaoDeAjuda; mudanca: MudancaDeAjuda }[]` (as n mais recentes de todas as seções, mais nova primeiro, empate pela ordem da lista); `buscar(secoes, termo): SecaoDeAjuda[]` (sem acento e sem diferença de maiúscula, procura em rótulo, para que serve, itens da tela, mudanças e quem pode; termo vazio devolve tudo).

- [ ] **Step 1: Escrever o teste que falha** (`conteudo.test.ts`): ids únicos; os quatro blocos de cada seção preenchidos (`paraQueServe` e `quemPode` com mais de 20 letras, `naTela` com pelo menos 1 item); `mudancas` com data válida e em ordem da mais nova para a mais velha; `novidades(SECOES_DE_AJUDA, 8)` tem no máximo 8 itens e está em ordem decrescente de data; `buscar(..., 'lotes')` acha a seção Lotes, `buscar(..., 'ARQUIVOS DE ESTADO NAO EXISTE')` devolve lista vazia, `buscar(..., 'orcamento')` acha por texto com acento ("orçamento"), termo vazio devolve todas; **cobertura do menu**: para cada item de `MENU_EQUIPE` (menos `/ajuda`) existe seção com `caminho` igual; e para `['/fila','/painel','/usuarios','/configuracoes/expediente','/configuracoes/agente','/configuracoes/bling','/convites','/emergencia']` também (lista escrita no teste, com comentário de que são os itens fora de `MENU_EQUIPE`: visões, menu da conta e emergência); e existe uma seção `maquina` com `caminho: null` (a tela de uma máquina não está no menu). Os `permissoes` de cada seção com caminho conferem com os de `MENU_EQUIPE` quando o caminho está lá.
- [ ] **Step 2:** `pnpm --filter @glpi/web exec vitest run src/ajuda`. Esperado: FALHA (módulos não existem).
- [ ] **Step 3:** Criar `menu-equipe.ts` e ligar `casca.tsx` a ele (o item Ajuda aparece, ainda sem rota). Criar `conteudo.ts` com os tipos, `novidades`, `buscar` e as **19 seções**, escritas a partir das fontes (`docs/progresso.md`, `docs/glossario.md`, `docs/ajustes-do-windows.md`, `docs/vigias-e-alertas.md`, specs): Atendimento: `fila`, `painel`, `emergencia`; Cadastros: `clientes` (ficha do cliente 2026-11-07, orçamento 2026-11-05, rede e backup 2026-11-14, Bling), `carteira`, `importar`, `usuarios`; Máquinas e frota: `maquina` (ajustes do Windows 2026-11-19 a 2026-11-21, ações remotas e reparos, papel de parede 2026-11-06, ações agendadas 2026-11-14, relatório da máquina 2026-11-15, saúde e backup), `frota` (painel 2026-11-28, alertas 2026-12-03), `problemas` (diagnóstico 2026-11-15), `lotes` (2026-12-04), `versoes-do-agente` (liberação em etapas 2026-12-03); Comercial: `precos`, `bling`; Conhecimento e conformidade: `artigos`, `relatorios`, `lgpd`; Configurações: `expediente`, `convites`. Cada texto em português simples; "quemPode" nomeia os perfis (admin, gestor, técnico, técnico com acesso amplo) e a permissão em palavras.
- [ ] **Step 4:** mesmo comando mais `pnpm --filter @glpi/web exec tsc --noEmit`. Esperado: PASSA.
- [ ] **Step 5: Commit** `feat: content of the Help page and the team menu as a constant` (inclui o `CLAUDE.md`).

### Task 2: A página

**Files:**
- Create: `apps/web/src/paginas/ajuda.tsx`, `apps/web/src/components/ajuda/secao-de-ajuda.tsx`, `apps/web/src/components/ajuda/novidades.tsx`, `apps/web/src/components/ajuda/indice.tsx`
- Modify: `apps/web/src/rotas.tsx` (rota `/ajuda`, só equipe)

**Interfaces:**
- Consumes: Task 1; `useSessao`, `tem`; `Vazio` de `components/ui/estados`; padrões visuais de `paginas/lotes.tsx` (cartões, contadores) e `docs/design.md`.
- Produces: `<Ajuda />` com título "Ajuda", frase de explicação, campo "Buscar na ajuda" (`type="search"`), painel "Novidades" (as 8 mais recentes: data, nome do menu, texto; cada uma é link `#id-da-secao`), índice (computador: coluna fixa à esquerda com os grupos e os menus; celular: botão "Ir para um menu" que abre a lista, fecha ao escolher), e uma seção por menu agrupada por grupo (`<section id=... aria-labelledby>` com os quatro blocos e, quando o usuário tem `permissoes` da seção e há `caminho`, o botão-link "Abrir a tela"). Busca sem resultado: `Vazio` com "Nada encontrado para “…”". Rota `/ajuda`: se `data.tipo !== 'equipe'` volta para `/` (novo guard `ExigeEquipe` ao lado de `ExigePermissao`).

- [ ] **Step 1: Escrever o teste e2e que falha** (`apps/web/e2e/ajuda.spec.ts`, os dois projetos): admin abre "Ajuda" pelo menu e vê o título e as Novidades (no máximo 8 itens, a primeira é a mais recente); a seção Lotes existe com os quatro blocos e o botão "Abrir a tela" leva a `/lotes`; buscar `lotes` deixa a seção Lotes e esconde a de Preços; buscar `zzzz` mostra "Nada encontrado"; limpar a busca traz tudo de volta; clicar numa Novidade leva à seção (a seção fica visível); no celular o botão "Ir para um menu" abre a lista e escolher um menu mostra a seção, no computador o índice está sempre visível; técnico vê a seção Lotes **sem** "Abrir a tela" quando não tem a permissão (use um menu que o técnico não abre, por exemplo Usuários) e vê o texto de quem pode usar; cliente do portal (`entrarComo(page, 'cliente')`) abrindo `/ajuda` cai fora da página; `semRolagemHorizontal` em cada etapa, inclusive com o índice aberto no celular.
- [ ] **Step 2:** `pnpm --filter @glpi/web exec playwright test e2e/ajuda.spec.ts --project=celular --project=desktop`. Esperado: FALHA.
- [ ] **Step 3:** Implementar a página, os três componentes, o guard e a rota; textos em português, modo escuro, foco visível, `scroll-margin-top` nas seções para o título não ficar atrás da barra.
- [ ] **Step 4:** mesmo comando; `pnpm --filter @glpi/web exec tsc --noEmit`; capturas da página no celular e no computador, claro e escuro, vistas por você (organização, quebra de texto, índice). Esperado: PASSA e visual conferido.
- [ ] **Step 5: Commit** `feat: Help page with a section per menu`.

### Task 3: Fechamento

**Files:** Modify `docs/progresso.md`, `docs/glossario.md` (um termo: **Ajuda (página)**), `README.md` (se listar as telas).

- [ ] **Step 1:** `pnpm --filter @glpi/web test` e `pnpm --filter @glpi/web exec playwright test e2e/ajuda.spec.ts e2e/lote-de-ajustes.spec.ts e2e/responsivo.spec.ts --project=celular --project=desktop`. Esperado: tudo verde (a barra de menus mudou, então `responsivo` e `lote-de-ajustes` entram).
- [ ] **Step 2:** `pnpm test` (suíte completa, em segundo plano com a saída num arquivo; leva mais de 10 minutos). Esperado: tudo verde.
- [ ] **Step 3:** Registrar em `docs/progresso.md` (o que foi feito, a regra nova do `CLAUDE.md`, decisões) e o termo em `docs/glossario.md`.
- [ ] **Step 4: Commit** `docs: record the Help page`. **Não** fazer push nem deploy sem o David.

---

## Revisão do plano contra o desenho

- Cobertura: seção por menu com os quatro blocos (Task 1); Novidades, busca, índice no computador e no celular (Task 2); cliente do portal fora (Task 2); teste que exige seção para cada menu (Task 1); regra no `CLAUDE.md` (Task 1); teste no celular e no computador (Task 2).
- **Acréscimo ao desenho (decisão do construtor, o David confere):** uma seção `maquina` ("Tela de uma máquina", sem caminho no menu), porque a maior parte do que mudou nas últimas semanas (ajustes do Windows, ações remotas, papel de parede, relatório) está dentro da tela da máquina e não num menu próprio. O desenho cobria 18 menus; com esta são 19 seções.
- Nomes consistentes entre as tasks: `MENU_EQUIPE`, `SECOES_DE_AJUDA`, `novidades`, `buscar`, `ExigeEquipe`.
