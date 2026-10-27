# Etapa 6: Painel do gestor, relatórios, base de conhecimento e campo

**Status: decisões D1 a D11 aprovadas pelo David em 2026-10-27 (veja "Registro das decisões" no fim). Construída; faltam só a conferência do David e a publicação no Render. As duas bibliotecas novas (`pdfkit` e `qrcode-generator`) foram autorizadas pelo David em 2026-10-27.**

Leia o `CLAUDE.md`, o `docs/etapa-4.md` (portal e LGPD), o `docs/etapa-5.md` (agente e passo 3), o `docs/retencao.md`, o `docs/go-live.md` e o `docs/glossario.md` antes de começar.

**Pré-requisito:** a etapa 5 (passo 3) precisa estar conferida pelo David, com as capturas da ficha. A etapa 6 não depende do agente novo para existir, mas o painel e os indicadores de máquina usam os dados do inventário.

## Objetivo

Dar ao gestor uma visão única da operação (fila, carga da equipe, saúde de cada cliente, pausas e atividade), gerar relatórios que a loja pode mostrar aos clientes, manter uma base de conhecimento que cresce com o trabalho real, e permitir que o técnico use o celular no campo com um QR code por máquina. Ao final, o gestor resolve a operação sem precisar abrir telas de cadastro, e o cliente recebe um relatório mensal que mostra o valor do serviço.

## Escopo

### Incluído

- Painel do gestor, com indicadores, fila geral e carga por técnico.
- Saúde por cliente: volume, tempo médio de resolução, reaberturas e urgências declaradas.
- Relatórios: mensal por cliente, por técnico, de SLA e de reaberturas, com exportação em CSV e PDF.
- Base de conhecimento: artigos internos e públicos, criação a partir do chamado, revisão periódica e versionamento.
- Busca de artigos públicos no portal, durante a abertura de chamado.
- QR code por máquina, com acesso à ficha dentro do sistema, após login.
- Versão mobile das telas de operação da equipe (técnico e gestor).
- Registro de entrada e saída de equipamentos emprestados ou em conserto (`equipamentos_emprestimo`).

### Fora de escopo

- Envio automático de relatório por e-mail ao cliente. Depende do provedor de e-mail real e de aprovação separada (pendência de go-live).
- Notificações push no celular (pendência já registrada no `docs/etapa-4.md`).
- Pesquisa de satisfação do cliente. Fica para a etapa seguinte, com decisão própria.
- Cobrança, saldo de horas de contrato e faturamento.
- Estoque de peças. Fica para depois, com decisão própria.
- Alerta de garantia e de licença de software. Veja a decisão D6.

## Decisões desta etapa

Todas estão em proposta. As marcadas com **[aprovar]** precisam da sua aprovação antes de qualquer código.

- **D1. Painel do gestor como tela inicial.** O gestor entra no painel, não na fila. O técnico continua entrando na fila, como hoje. **[aprovar]**
- **D2. Indicadores do topo.** Quatro números: chamados abertos, sem responsável, atrasados no SLA e resolvidos no mês. Os números são calculados no servidor, sem consulta pesada na tela.
- **D3. Relatórios com exportação.** CSV é gerado sem dependência nova. PDF exige uma biblioteca nova, o que precisa da sua aprovação, com o mesmo critério das dependências anteriores (fonte oficial, versão fixada, `pnpm audit` limpo). **[aprovar]**
- **D4. Exportação é auditada.** Cada relatório exportado gera registro em `auditoria`, com a ação `relatorio_exportado` e o tipo e o período do relatório, sem valores. A ação nova precisa de aprovação, porque `auditoria` é tabela de histórico. **[aprovar]**
- **D5. Base de conhecimento com visibilidade em dois níveis.** Artigo interno é só da equipe. Artigo público é a versão simplificada, que o cliente lê no portal. Artigo público não pode conter nome de cliente, endereço, IP, ID do AnyDesk ou senha, e a equipe revisa antes de publicar. **[aprovar]**
- **D6. Alerta de garantia e de licença: fora desta etapa.** A garantia já é cadastrada na etapa 2 e pode ser consultada nos relatórios. Um alerta ativo exige regra de envio, e já mexe no canal de avisos. Fica para a etapa seguinte, a não ser que você decida o contrário. **[aprovar]**
- **D7. QR code sem dados.** O QR code aponta só para a URL de login com o identificador da máquina. Ao escanear, a pessoa precisa entrar. O QR code impresso não contém nome de cliente, IP, serial nem qualquer dado da máquina, porque ele fica visível para quem passa perto do equipamento. **[aprovar]**
- **D8. Entrada e saída de equipamento.** Usa a tabela `equipamentos_emprestimo` que já está no glossário, ligada ao chamado. Cada entrada e saída registra quem recebeu e quem entregou, com data. A tabela já existe no glossário, mas a criação dela precisa de migração, que segue a regra de só aplicar no banco de testes até sua autorização. **[aprovar]**
- **D9. Versão mobile.** Não é um aplicativo novo. É a mesma aplicação, com as telas de operação otimizadas para celular, e o portal do cliente já é instalável (PWA). Nenhuma tela de operação pode depender de rolagem horizontal. Sem pacote novo.
- **D10. Pergunta aberta: o técnico vê o relatório de produtividade de colegas?** Recomendo que cada técnico veja apenas os próprios números, e que o gestor veja todos. O relatório de produtividade é uma avaliação de pessoa, e isso pede cuidado. **[decidir]**
- **D11. Pergunta aberta: reaberturas entram na produtividade do técnico?** Recomendo que as reaberturas apareçam no relatório, mas separadas do tempo de atendimento, para não punir quem atende um problema difícil. **[decidir]**

## Painel do gestor

### Topo (quatro números)

- Chamados abertos (com status diferente de fechado).
- Sem responsável.
- Atrasados no primeiro atendimento ou na resolução, conforme o status.
- Resolvidos no mês corrente.

### Fila geral

- Ordenada por risco: crítico sem responsável no topo, com o tempo sem atendimento em destaque.
- Clique abre o chamado, com as ações de reatribuição e de mudança de urgência já existentes.

### Carga por técnico

- Chamados em aberto, atrasados e resolvidos na semana, por técnico da equipe.
- Serve para redistribuir trabalho sem conversa informal.

### Saúde por cliente

- Chamados do mês, tempo médio de resolução (somente horas de expediente, como no SLA), taxa de reabertura e urgências declaradas.
- Um cliente que marca quase tudo como crítico aparece destacado, com a contagem.

### Pausas

- Chamados em `aguardando_cliente`, `aguardando_peca` e `visita_agendada`, com o tempo parado.
- Pausa acima de um prazo configurável aparece com alerta.

### Atividade recente

- Últimas ações do sistema na última hora, sem valores sensíveis.

## Relatórios

### Mensal por cliente

- Chamados atendidos, tempo médio de resolução, máquinas com atendimento, reaberturas e recomendações escritas pela equipe.
- Gerado pela equipe, para exportação ou para publicação no portal do cliente. **Não é enviado por e-mail nesta etapa** (D fora de escopo).

### Por técnico

- Chamados atendidos, tempo médio, avaliação recebida e reaberturas, conforme D10 e D11.

### SLA

- Percentual de cumprimento do primeiro atendimento e da resolução, por urgência e por cliente.

### Reaberturas

- Chamados que voltaram, com o motivo informado, por cliente e por técnico.

### Regras dos relatórios

- Cada relatório respeita as permissões de quem gera. Um gestor vê todos os clientes; um técnico vê só a carteira, e não vê relatórios gerais.
- O relatório de cliente nunca inclui comentário interno, nota técnica interna, ID do AnyDesk, sessão remota de outro técnico nem dado de outro cliente.
- Exportação em CSV e PDF, com filtro de período e de cliente.
- Cada exportação passa pela auditoria (D4).

## Base de conhecimento

### Artigos

- Campos: título, categoria, visibilidade (`interno` ou `publico`), cliente (nulo para genérico), modelo de equipamento (opcional), responsável, data da última revisão, chamado de origem (opcional).
- Versões: cada edição guarda a versão anterior em `artigo_versoes`. Nenhuma versão é apagada pela aplicação.

### Criação a partir do chamado

- Ao resolver um chamado, o técnico pode transformar o resumo da solução em artigo com um clique.
- O artigo nasce como rascunho interno. Só vira público depois de revisão da equipe (D5).
- O artigo mantém o vínculo com o chamado de origem.

### Busca no portal

- Durante a abertura de chamado, o portal sugere artigos públicos com base no título digitado.
- Se o cliente resolver sozinho, o chamado não precisa ser criado. Ele continua podendo abrir o chamado mesmo depois de ler o artigo.
- A busca só retorna artigos públicos e nunca mostra artigo interno.

### Revisão periódica

- Artigo sem revisão há mais de seis meses ganha um aviso para o responsável.
- O aviso aparece no painel do gestor e na lista de artigos da equipe.

## QR code por máquina

- Gerado na ficha da máquina, para impressão e colagem no equipamento.
- Conteúdo: somente a URL de acesso, com o identificador da máquina (D7).
- Ao escanear, o usuário cai na tela de login. Depois de entrar, cai na ficha, se tiver permissão sobre a máquina. Se não tiver, recebe a mesma resposta de "não encontrado" usada em toda a aplicação.
- Não existe QR code que abre a ficha sem login.
- O QR code pode ser regerado pela equipe. A versão antiga deixa de funcionar a partir de então, com registro em `auditoria`.

## Mobile

- Telas de operação (fila, painel do gestor, ficha da máquina, detalhe do chamado e registro de visita ou entrada de equipamento) funcionam em celular, sem rolagem horizontal.
- Ações principais em poucos toques: assumir, mudar status, registrar uma ação e abrir o acesso remoto.
- Não há aplicativo nativo. A mesma aplicação roda no navegador, com a opção de instalação (PWA) para a equipe, da mesma forma que já existe para o portal.
- O service worker não guarda nenhuma resposta da API da equipe. Mesmo regra da etapa 4 (passo 12).

## Entrada e saída de equipamento

- Ao receber um equipamento do cliente (para conserto ou empréstimo), o técnico registra quem entregou, a data e o chamado.
- Ao devolver, registra quem recebeu, a data e o motivo.
- Um equipamento com entrada e sem saída aparece no painel como "em posse da loja", com o tempo decorrido.
- Nenhum equipamento sai da loja sem registro de saída.

## Critérios de aceite

Todos precisam de teste automatizado, exceto os marcados como manual.

1. O painel do gestor mostra os quatro números corretos, comparados com um conjunto de chamados de teste conhecido.
2. A fila geral ordena crítico sem responsável no topo, testado com chamados de urgências e tempos diferentes.
3. A carga por técnico conta só os chamados atribuídos a cada técnico.
4. A saúde por cliente calcula o tempo médio com horas de expediente, testado com um chamado que cruza um fim de semana.
5. Um técnico não acessa o relatório geral nem o de produtividade de colegas (D10). Teste na API.
6. Um relatório de cliente não contém comentário interno, ID do AnyDesk, sessão remota de outro técnico nem dado de outro cliente. Teste de conteúdo com dados fictícios plantados.
7. Cada exportação gera registro em `auditoria` com a ação `relatorio_exportado`, sem valores.
8. Um artigo interno não aparece na busca do portal, nem por título exato.
9. Um artigo público não contém os campos proibidos (D5), testado com dados fictícios.
10. Um artigo criado a partir de chamado mantém o vínculo com o chamado de origem.
11. Uma versão anterior de artigo não pode ser apagada pela aplicação.
12. O QR code não contém nenhum dado da máquina além do identificador. Teste de conteúdo.
13. Escanear o QR code sem login leva à tela de login, e nunca à ficha. Teste na API e no navegador.
14. Regerar o QR code invalida o anterior, com registro.
15. Entrada de equipamento sem saída aparece como "em posse da loja". Saída sem entrada prévia é recusada.
16. As telas de operação funcionam em celular sem rolagem horizontal. (manual, com capturas em 360 e 390 px)
17. O service worker não guarda resposta da API da equipe. Teste explícito, como na etapa 4.

## Testes

- Testes unitários de cálculo de indicadores e de tempo de expediente.
- Testes de API para permissões dos relatórios, da base de conhecimento e do QR code.
- Testes de conteúdo para relatórios, artigos públicos e QR code, com dados fictícios plantados de propósito.
- Testes de navegador com dados de teste, nos projetos de desktop e celular.
- Verificação de que o banco de desenvolvimento não recebe escrita.

## Entregáveis

- Painel do gestor, com indicadores, fila geral, carga e saúde por cliente.
- Relatórios com exportação em CSV e PDF (PDF depende de D3).
- Base de conhecimento com versões, busca no portal e revisão periódica.
- QR code por máquina, com regeneração.
- Telas de operação otimizadas para celular.
- Registro de entrada e saída de equipamento.
- Migrações necessárias (`artigos`, `artigo_versoes`, `equipamentos_emprestimo` e a ação `relatorio_exportado`), **aplicadas somente no banco de testes**, até a sua autorização.
- `docs/etapa-6.md` com o registro das decisões tomadas, e o `docs/glossario.md` atualizado.

## Pendências

Estas não bloqueiam o fechamento da etapa, mas bloqueiam o go-live:

- **Aplicação das migrações da etapa 6** no banco de desenvolvimento, só com sua autorização.
- **Envio de relatório mensal por e-mail** ao cliente: depende do provedor de e-mail real e de aprovação separada.
- **Notificações push**, já registradas na etapa 4.
- **Conferência no celular real** das telas de operação e do QR code (escanear o código impresso com a câmera de um aparelho de verdade).
- **Pesquisa de satisfação** e **alerta de garantia**: ficam para a etapa seguinte, com decisão própria.

## Ordem sugerida

1. Ajuste do glossário e das permissões de relatórios, com testes de cada perfil.
2. Indicadores do painel do gestor e fila geral, com testes de cálculo.
3. Saúde por cliente e carga por técnico.
4. Relatórios com exportação em CSV, com auditoria e testes de conteúdo.
5. Exportação em PDF, se D3 for aprovada.
6. Base de conhecimento: artigos, versões, criação a partir do chamado e revisão periódica.
7. Busca de artigos públicos no portal, com testes de visibilidade.
8. Entrada e saída de equipamento.
9. QR code por máquina, com regeneração e testes de login.
10. Telas de operação em celular, com capturas.
11. Testes de navegador nos dois projetos, e suíte completa.
12. Documentação e conferência linha por linha da tabela "Situação atual".

## Quando parar

Pare e pergunte ao David se encontrar:

- qualquer decisão marcada como **[decidir]** ou **[aprovar]** sem resposta;
- qualquer migração no banco de desenvolvimento ou de produção;
- qualquer envio real de e-mail ou de mensagem;
- qualquer alteração na lista de ações de `auditoria` ou em tabelas de histórico;
- qualquer dado real de cliente em ambiente de teste;
- qualquer pedido de relatório que mostre dado de avaliação de pessoa fora da regra de D10.

## Registro das decisões (2026-10-27)

O David aprovou as recomendações de cada decisão:

- **D1** aprovada. O gestor entra no Painel (a visão inicial já segue a ordem `usuarios`, `painel`, `fila`; o gestor não tem `gerenciar_usuarios`, então cai no painel). O técnico continua na fila.
- **D2** (sem aprovação pendente): os quatro números vêm do servidor.
- **D3** aprovada: CSV sem dependência nova; **PDF com uma biblioteca nova, mas o nome, a origem, a versão fixada e o `pnpm audit` serão mostrados ao David antes de instalar** (regra do `CLAUDE.md`, seção 1).
- **D4** aprovada: nova ação de auditoria `relatorio_exportado` (tipo e período, sem valores).
- **D5** aprovada: artigo interno e público; o público é revisado pela equipe antes de publicar e nunca leva nome de cliente, endereço, IP, ID do AnyDesk ou senha.
- **D6** aprovada: alerta de garantia e licença **fora** desta etapa.
- **D7** aprovada: o QR code leva só a URL de login com o identificador da máquina.
- **D8** aprovada: tabela `equipamentos_emprestimo`; a migração só vai ao banco de testes até o David autorizar o de desenvolvimento.
- **D9** (sem aprovação pendente): mesma aplicação, telas de operação otimizadas para celular, sem pacote novo.
- **D10** aprovada: cada técnico vê **só os próprios números** de produtividade; o gestor (com `ver_relatorios`) vê todos.
- **D11** aprovada: as reaberturas aparecem no relatório **separadas** do tempo de atendimento.

Escolhas de implementação feitas sem decisão nova (cabem na etapa e podem ser mudadas):

- "Chamados abertos" conta todo chamado com status diferente de `fechado` (como no texto), "sem responsável" e "atrasados" contam só os não resolvidos e não fechados. "Resolvidos no mês" conta os com `resolvido_em` dentro do mês corrente (fuso de Brasília).
- Um cliente é destacado por "quase tudo crítico" quando, no mês, ao menos 5 chamados foram declarados e 60% ou mais como críticos (constantes em `packages/shared/src/painel.ts`).
- O tempo de resolução é medido em minutos de expediente entre a abertura e a resolução, **menos** os minutos de expediente em que o chamado esteve em pausa.

## Situação atual (2026-10-27)

| #       | Item                                                                                           | Estado                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1       | Glossário e permissões dos relatórios                                                          | Feito: `ver_relatorios` (admin e gestor) abre os relatórios gerais; o técnico só abre a própria produtividade (D10).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 2       | Indicadores do painel e fila geral                                                             | **Feito** (`GET /api/painel/gestor`, tela Painel). Critérios 1 e 2 cobertos por `painel-gestor.test.ts`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 3       | Saúde por cliente e carga por técnico                                                          | **Feito**. Critérios 3 e 4 (o tempo médio é em minutos de expediente, sem as pausas; `packages/shared/src/painel.test.ts` tem o caso do fim de semana).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 4       | Relatórios com exportação em CSV, auditoria e testes de conteúdo                               | **Feito** (mensal por cliente, produtividade, SLA, reaberturas). Migração `0031` (`relatorio_exportado`, só no banco de testes). Critérios 5, 6 e 7 cobertos por `relatorios.test.ts` e `relatorios.isolamento.test.ts`. O CSV neutraliza fórmula de planilha.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 5 | PDF | **Construído.** Biblioteca `pdfkit` 0.20.2 (MIT, fonte oficial no npm, versão fixa; o `pnpm audit` não ganhou nenhum aviso com ela: os 11 avisos que existem já eram de `nodemailer` e `fast-uri`, antes da biblioteca). Botão "Baixar PDF" ao lado do CSV, mesmo conteúdo, mesmo filtro, mesma regra de acesso e a mesma linha na auditoria, agora com formato `pdf` (migração `0035`, que só alarga o valor aceito no detalhe da auditoria). Fonte embutida do PDF (Helvetica): acentos do português saem certos; caractere que ela não desenha vira "?". Sem link, sem script, sem anexo. Coberto por `relatorios.test.ts`, `relatorios.isolamento.test.ts` e `relatorios.spec.ts`. |
| 6       | Base de conhecimento: artigos, versões, criação a partir do chamado, revisão a cada seis meses | **Feito.** Migração `0032` (`artigos`, `artigo_versoes`, permissão nova `publicar_artigos` para admin e gestor). Critérios 9, 10 e 11 em `artigos.test.ts` e `artigos.isolamento.test.ts`. O texto é texto simples (sem HTML).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 7       | Busca de artigos públicos no portal                                                            | **Feito**: `GET /api/portal/artigos` e `/:id`; as sugestões aparecem enquanto o cliente digita o título do chamado, sem impedir o chamado. Critério 8 coberto, inclusive "nem pelo título exato". As duas rotas entraram na lista revisada de rotas abertas ao cliente.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 8       | Entrada e saída de equipamento                                                                 | **Feito.** Migração `0033` (`equipamentos_emprestimo`). Critério 15 em `equipamentos.test.ts` e `equipamentos.isolamento.test.ts`: uma linha por equipamento, a saída é o único `UPDATE`, nada se apaga, "saída sem entrada" não existe. O painel mostra "em posse da loja" com o tempo.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 9 | QR code por máquina, com regeneração | **Construído.** Migração `0034` (`maquina_qr`), rotas `POST/GET /api/maquinas/:id/qr` e `GET /api/qr/:token`, tela `/m/:token`. O código é só `<endereço do sistema>/m/<22 letras aleatórias>` (nada da máquina, do cliente, do IP ou do serial); abrir sem login manda para o login; sem permissão sobre a máquina dá o mesmo "não encontrado" de um código inexistente; um código novo derruba o antigo e vai para a auditoria como `maquina_alterada` (sem o código). Critérios 12, 13 e 14 cobertos por `qr.test.ts`, `qr.isolamento.test.ts` e `qr.spec.ts`. O desenho é feito no navegador com `qrcode-generator` 2.0.4 (MIT, sem dependências, versão fixa), a partir só do endereço acima, com correção de erro M (aguenta etiqueta riscada) e margem de silêncio; botão "Imprimir etiqueta" imprime só o QR em 6 cm. Coberto por `qr-svg.test.ts` (cantos, margem, determinismo, nada injetável) e `qr.spec.ts`. **Ainda não foi lido por um celular de verdade** (o navegador de teste não tem leitor de QR): David, escaneie a etiqueta uma vez com a câmera. |
| 10      | Telas de operação no celular                                                                   | **Feito.** Fila, chamado, ficha da máquina, artigos, relatórios, painel e o registro de entrada de equipamento sem rolagem horizontal em 360 e 390 px (`campo-celular.spec.ts`); as ações do chamado (Assumir, Atribuir, Urgência, Pausar, Agendar visita, Resolver, Conectar) têm 44 px de altura e a primeira está na primeira tela. Capturas em `docs/capturas/etapa-6/` (critério 16, para o David conferir). O service worker não guarda nenhuma resposta das rotas novas (critério 17, `sw.test.ts`).                                                                                                                                                                                                                                                             |
| 11 e 12 | Testes finais e documentação                                                                   | Suíte completa verde a cada passo; conferência linha por linha na tabela de critérios abaixo.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

**Como a regra de D5 foi feita:** o banco (e não só a tela) recusa um artigo público que tenha o nome ou o código de um cliente, o endereço de um cliente ou de uma unidade, um IP (v4 ou v6), um ID do AnyDesk (os cadastrados nas máquinas e o padrão "AnyDesk 123 456 789") ou uma senha ("senha: x", "password=x", "senha é x"). A mensagem diz só o **tipo** do problema, nunca o trecho. Um artigo público é sempre geral (sem cliente) e foi revisado por quem tem `publicar_artigos`. Quem não tem a permissão não publica, não altera nem tira um artigo público do portal.

**O que ficou de fora de propósito:** publicar o relatório mensal no portal do cliente (o texto da etapa fala em "exportação ou publicação"; só a exportação foi pedida nos critérios; publicar precisa de tabela e tela novas e fica para o David decidir). As recomendações da equipe vão só no arquivo e não ficam guardadas. A "avaliação recebida" do técnico não existe porque a pesquisa de satisfação está fora da etapa.

## Critérios de aceite, um a um (2026-10-27)

| #   | Critério                                                                                     | Onde está provado                                                                                          |
| --- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| 1   | Os quatro números do painel                                                                  | `apps/api/test/painel-gestor.test.ts` ("os quatro números do topo")                                        |
| 2   | Fila geral por risco                                                                         | `painel-gestor.test.ts` ("a fila geral por risco")                                                         |
| 3   | Carga por técnico                                                                            | `painel-gestor.test.ts` ("a carga por técnico")                                                            |
| 4   | Tempo médio em horas de expediente (fim de semana)                                           | `packages/shared/src/painel.test.ts` e `painel-gestor.test.ts` ("a saúde por cliente")                     |
| 5   | Técnico não acessa relatório geral nem de colegas                                            | `relatorios.test.ts` ("quem pode abrir", "a produtividade por técnico")                                    |
| 6   | Relatório de cliente sem comentário interno, AnyDesk, sessão remota ou dado de outro cliente | `relatorios.test.ts` ("nunca leva comentário interno...")                                                  |
| 7   | Exportação gera `relatorio_exportado`, sem valores                                           | `relatorios.test.ts` e `relatorios.isolamento.test.ts` (o banco recusa qualquer outro formato)             |
| 8   | Artigo interno não aparece na busca do portal                                                | `artigos.test.ts` ("o portal sugere só artigos públicos"), `artigos.isolamento.test.ts`, `artigos.spec.ts` |
| 9   | Artigo público sem campos proibidos                                                          | `artigos.test.ts` ("o que um artigo público não pode ter")                                                 |
| 10  | Artigo a partir do chamado mantém o vínculo                                                  | `artigos.test.ts` ("criar a partir de um chamado")                                                         |
| 11  | Versão anterior não é apagada                                                                | `artigos.isolamento.test.ts` ("ninguém apaga...")                                                          |
| 12  | QR code sem dado da máquina                                                                  | `qr.test.ts` ("o que o QR code carrega")                                                                   |
| 13  | Escanear sem login leva ao login                                                             | `qr.test.ts`, `qr.isolamento.test.ts`, `qr.spec.ts`                                                        |
| 14  | Regerar invalida o anterior, com registro                                                    | `qr.test.ts` ("fazer um código novo")                                                                      |
| 15  | Entrada sem saída é "em posse da loja"; saída sem entrada é recusada                         | `equipamentos.test.ts`, `equipamentos.isolamento.test.ts`, `equipamentos.spec.ts`                          |
| 16  | Celular sem rolagem horizontal (manual, com capturas)                                        | `campo-celular.spec.ts` + capturas em `docs/capturas/etapa-6/`                                             |
| 17  | Service worker não guarda a API da equipe                                                    | `apps/web/src/sw/sw.test.ts` ("stage 6: no answer of the team API...")                                     |

**Migrações da etapa 6** (todas só no banco de testes, até o David autorizar o de desenvolvimento): `0031_relatorio_exportado`, `0032_base_de_conhecimento`, `0033_equipamentos_emprestimo`, `0034_qr_da_maquina`, `0035_relatorio_em_pdf` (e a `0030` do passo 9 do agente). Bibliotecas aprovadas pelo David: `pdfkit` 0.20.2 (PDF, D3) e `qrcode-generator` 2.0.4 (desenho do QR).

## Inventário de máquinas (pedido do David em 2026-10-27)

Relatório novo, o quinto, em **Relatórios > Inventário de máquinas**: uma linha por máquina de **um cliente**, com os dados técnicos que o agente coletou ao lado do cadastro, em tela, **CSV e PDF**.

- **Filtros:** cliente (obrigatório), unidade e etiqueta (opcionais). Só máquinas ativas e já aprovadas. Não tem período: é a posição de hoje.
- **Colunas:** máquina, unidade/setor, usuário, sistema, modelo, série, processador (núcleos e threads), memória (total e pentes), discos (SSD ou HDD, tamanho e espaço livre), placa de vídeo, antivírus, IP e estado do agente. Máquina sem agente mostra só o cadastro (a exportação do GLPI não trouxe hardware; o agente completa depois).
- **Nunca sai no arquivo:** ID do AnyDesk, lista de programas, serviços, MAC e serial dos discos (continuam atrás de "Ver inventário" e "Mostrar ID", que são auditados). Teste planta esses valores e confere tela, CSV e PDF.
- **Quem baixa:** a mesma regra dos outros relatórios gerais (gestor e admin; técnico recebe 403; cliente do portal não recebe nada). Todo arquivo vai para a auditoria (`relatorio_exportado`, tipo `inventario`, sem valores). Migração `0036` (só amplia o tipo aceito no detalhe da auditoria).
- **PDF:** A4 deitado, larguras por peso de coluna, letra menor com muitas colunas, cabeçalho repetido a cada página. Conferido renderizado (páginas 1 e última).
- **Testes:** `relatorios-inventario.test.ts` (11) e `relatorios.spec.ts` (celular e desktop).

