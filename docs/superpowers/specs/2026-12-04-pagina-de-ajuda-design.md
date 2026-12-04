# Página "Ajuda" (2026-12-04)

Estado: **rascunho para aprovação do David.** Abordagem A escolhida por ele: conteúdo escrito num arquivo do código, página feita sob medida.

## Por quê

O sistema ganhou muita coisa em poucas semanas (ajustes do Windows, lotes, ficha do cliente, orçamento, alertas da frota, liberação em etapas) e o chefe do David não acompanhou tudo. Hoje o que existe é técnico (`docs/progresso.md`, 138 KB, em inglês) ou são guias avulsos. Falta um lugar, dentro do sistema, que explique cada menu e o que mudou nele, em português simples.

## Metas, não metas, anti-metas

- **Metas:** uma página `/ajuda` com uma seção por menu da equipe; em cada uma, para que serve, o que tem na tela, o que mudou (com data) e quem pode usar. Um painel "Novidades" no topo com as últimas mudanças. Funciona no celular e no computador, modo escuro, sem rolagem lateral.
- **Não metas:** editar o texto dentro do sistema (isso seria a abordagem C); ajuda para o cliente do portal (o portal já tem os artigos em `/ajuda/:id`); tutorial passo a passo de cada tela; capturas de tela.
- **Anti-metas (falha mesmo que funcione):** texto técnico que o chefe não entende; a Ajuda ficar desatualizada em silêncio; o cliente do portal ver a página da equipe; a Ajuda mostrar um menu que o usuário não tem sem dizer quem pode usar.

## Como é

- Rota `/ajuda` (sem id; `/ajuda/:id` continua sendo o artigo do portal). Item "Ajuda" na barra de menus da equipe, para qualquer usuário da equipe; cliente do portal não vê e recebe a tela de início se tentar entrar.
- **Topo:** título, uma frase de explicação e a busca (filtra as seções pelo texto).
- **Novidades:** as 8 mudanças mais recentes de todas as seções, com data e o nome do menu, cada uma levando à seção.
- **Índice:** no computador, uma coluna fixa à esquerda com os grupos e os menus; no celular, um botão "Ir para um menu" que abre a lista. Grupos: Atendimento, Cadastros, Máquinas e frota, Comercial, Conhecimento e conformidade, Configurações.
- **Seção de um menu** (um cartão): nome do menu e grupo; "Para que serve" (1 a 3 frases); "O que tem na tela" (lista curta); "O que mudou" (lista com data, mais nova primeiro); "Quem pode usar" (perfis e permissão em palavras); botão "Abrir a tela" quando o usuário tem acesso.
- Menus cobertos: Fila, Painel, Clientes (com ficha, máquinas, orçamento, rede e backup), Carteira, Importar, Usuários, Frota, Problemas, Lotes, Versões do agente (liberação em etapas), Preços, Bling, Artigos, Relatórios, Solicitações LGPD, Expediente e prazos, Convidar usuários, Emergência.

## Como o texto é guardado

- `apps/web/src/ajuda/conteudo.ts`: uma lista tipada de seções (`id`, `rotulo`, `grupo`, `caminho`, `permissoes`, `paraQueServe`, `naTela[]`, `mudancas[{data, texto}]`, `quemPode`). A página só desenha esta lista.
- Teste unitário: ids únicos, os quatro blocos preenchidos, datas válidas em ordem, e **todo item do menu da equipe tem uma seção** (para a Ajuda não ficar para trás sem alguém perceber).
- Teste e2e no celular e no computador: abrir pelo menu, buscar, ir pelo índice, ver as Novidades, sem rolagem lateral; cliente do portal não acessa.

## Regra para o futuro (proposta, depende do OK dele)

Acrescentar ao `CLAUDE.md` (seção 10, fluxo de trabalho) uma linha: "Toda função nova ou mudança visível a quem usa o sistema entra em `apps/web/src/ajuda/conteudo.ts` no mesmo commit." O teste já trava o menu novo sem seção, mas não trava mudança dentro de um menu; a regra cobre isso.

## Abordagens consideradas

- **A. Texto num arquivo do código (escolhida).** Visual sob medida, sem biblioteca nova, texto revisado junto com o sistema.
- **B. Markdown mostrado pela página.** Editável sem código, mas pede biblioteca nova e o visual fica menos controlado.
- **C. Texto editável pelo admin no banco.** Muito: tabela, tela de edição, permissão e auditoria.

## O que fica para o construtor decidir

Cores e ícones dos grupos, ordem exata das seções dentro de cada grupo, e o tamanho dos textos (curtos; quem lê é gestor, não técnico).

## O que o David faz

Aprovar este desenho; ler os textos antes de mostrar ao chefe (escrevo a partir do que o sistema faz, mas ele conhece o jeito da loja); deploy só com o OK dele.
