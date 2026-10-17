# Etapa 3: Chamados, SLA, sessões remotas e notificações

Leia o `CLAUDE.md`, o `docs/etapa-1.md`, o `docs/etapa-2.md` e o `docs/glossario.md` antes de começar. As etapas 1 e 2 estão concluídas. Alterações nelas exigem registro no documento da etapa correspondente.

Este documento substitui todas as versões anteriores da etapa 3.

## Objetivo

Permitir que a equipe atenda chamados do início ao fim, com status, urgência, SLA e histórico, e que cada acesso remoto fique registrado dentro do chamado. Ao final, um chamado pode ser aberto, atendido, pausado, resolvido, confirmado ou reaberto, e cada ação fica registrada. A equipe é avisada pelo Telegram quando algo precisa de atenção.

## Escopo

### Incluído
- Abertura de chamado pela equipe, em nome de um cliente. A abertura pelo portal do cliente entra na etapa 4.
- Ciclo completo de status, com pausas e fechamento automático.
- Urgência declarada pelo cliente e confirmada pelo técnico, com motivo.
- SLA de primeiro atendimento e de resolução, com horário de expediente e feriados.
- Histórico do chamado (somente inserção) e comentários, internos ou não.
- Sessões remotas registradas e ligadas ao chamado, com o botão "Conectar" na ficha da máquina.
- Notificações no Telegram, sem dados sensíveis.
- Visões do chamado para técnico, gestor e admin.
- Auditoria de leituras sensíveis (ID do AnyDesk, histórico da máquina, sessões de outros técnicos) e de tentativas negadas de acesso a dados de cliente.
- Configuração do Telegram, com token e ID do grupo fora do código, e um script de apoio para descobrir o ID do grupo.

### Fora de escopo
- Portal do cliente e abertura de chamado pelo cliente (etapa 4).
- Anexos (etapa 4).
- Confirmação real da sessão remota pelo agente. O campo `confirmada_pelo_agente` existe, mas fica sempre falso nesta etapa.
- Pesquisa de satisfação, base de conhecimento e painel do gestor (etapa 6).
- Envio real ao grupo da equipe. Só o grupo de teste recebe mensagem real, e só depois de aprovação do David.

## Decisões desta etapa

- **Sem conexão sem chamado.** Toda sessão remota exige um chamado aberto. O botão "Conectar" só funciona dentro de um chamado, e a ficha da máquina oferece "abrir chamado" quando não há um em andamento.
- **Modo de acesso padrão por máquina.** Coluna `modo_acesso_padrao` em `maquinas`, com valores `com_confirmacao` ou `nao_atendido`. É campo operacional, editável pelo técnico. Trocar o modo na hora da conexão gera registro.
- **Sessão remota é tentativa até o agente confirmar.** O resultado inicial é `tentativa`. Sem o agente, a sessão não vira `concluida` automaticamente. Quem encerra informa o resultado, e o sistema marca o horário de fim como "informado pelo técnico".
- **Quem vê sessões.** O técnico vê as sessões dos chamados que atendeu. Admin e gestor, com `ver_sessoes_remotas_todas`, veem todas.
- **Nomes na interface.** O banco usa `critica`, `alta`, `media` e `baixa`. A interface usa os nomes do site da loja: Crítico, Alto, Normal e Baixo. Os valores do banco não mudam; só o texto exibido.

## Horário de atendimento

- **Expediente:** segunda a sexta, 08:30 às 18:00. Sábado, 08:30 às 12:30. Domingo, sem expediente.
- **Horário configurável:** fica em configuração, não fixo no código.
- **Dia útil para cálculo:** para fins de resolução e de fechamento automático, 1 dia útil equivale a 8 horas de expediente. Esta é uma proposta a confirmar com o David.

### Feriados

- **Tabela `feriados`:** `id`, `data`, `descricao`, `tipo` (`fechado` ou `horario_reduzido`), `horario_inicio`, `horario_fim`. Os dois últimos só são preenchidos para `horario_reduzido`.
- **Carga inicial, todos com `tipo = fechado`:**
  - 01/01, Confraternização Universal
  - Sexta-feira Santa, calculada pela data da Páscoa (em 2026, 03/04)
  - 21/04, Tiradentes
  - 01/05, Dia do Trabalho
  - 07/09, Independência
  - 25/12, Natal
- **Feriados municipais de Campo Mourão:** ficam fora da carga inicial até confirmação pelo decreto oficial de 2026. Fontes encontradas até agora divergem sobre a data do aniversário da cidade e do dia do padroeiro. A equipe cadastra pela tela quando confirmar, sem mudança de código.
- **Gestão:** quem tem `gerenciar_configuracoes` inclui ou remove feriados. Cada alteração gera registro em `auditoria`.
- **Efeito:** dia `fechado` não conta como expediente. Dia `horario_reduzido` conta somente o intervalo informado.

## Requisitos detalhados

### Banco de dados
- Crie as tabelas: `chamados`, `chamado_eventos`, `chamado_comentarios`, `visitas`, `pausas`, `politicas_sla`, `sessoes_remotas`, `notificacoes`, `feriados`.
- Acrescente `modo_acesso_padrao` em `maquinas`.
- `chamados` e `chamado_eventos` com chave composta por cliente: um chamado só referencia máquina, unidade, setor e solicitante do mesmo `cliente_id`. Isso é garantido pelo banco.
- `chamado_eventos`, `sessoes_remotas` e o registro de envio em `notificacoes` são somente de inserção para o papel da aplicação. Correções entram como novo evento.
- Número do chamado sequencial por cliente, gerado no banco, sem lacunas causadas por falha de transação.
- RLS em todas as tabelas, com a mesma regra das etapas anteriores.
- Comentário interno (`interno = true`) é filtrado no banco para usuários de cliente. A API do cliente nunca retorna esse campo.

### Status e transições
- Status: `aberto`, `em_atendimento`, `aguardando_cliente`, `aguardando_peca`, `visita_agendada`, `resolvido`, `fechado`.
- As transições válidas ficam em um único lugar no código, e o banco recusa transições inválidas por gatilho.
- Toda mudança de status gera um evento com autor, data, status anterior e novo.
- Pausa (`aguardando_cliente`, `aguardando_peca`, `visita_agendada`) abre um registro em `pausas`. Ao sair da pausa, o registro é fechado. Nenhum registro é apagado.

### Urgência
- O cliente escolhe a urgência ao abrir o chamado (na etapa 4). Nesta etapa, a equipe registra o que o cliente informou.
- O técnico pode confirmar ou alterar. Alteração exige motivo e gera evento com o valor anterior e o novo.
- A fila é ordenada pela urgência confirmada, e a declarada aparece como referência.

### SLA

#### Primeiro atendimento (compromisso público, conforme o site da loja)

| Urgência | Interface | Prazo | Contagem |
|---|---|---|---|
| `critica` | Crítico | 1 hora | Tempo corrido, 7 dias por semana |
| `alta` | Alto | 4 horas | Tempo corrido, 7 dias por semana |
| `media` | Normal | 8 horas | Tempo corrido, 7 dias por semana |
| `baixa` | Baixo | 24 horas | Tempo corrido, 7 dias por semana |

- Contado a partir da abertura do chamado.
- Feriados e fins de semana não alteram este prazo.
- O primeiro atendimento é o primeiro registro de ação de um técnico no chamado, como assumir o chamado ou enviar uma resposta ao cliente. Mudança automática de status não conta.
- Alerta ao técnico em 80% do prazo. Se ninguém agir, escala ao gestor.

#### Resolução (proposta, a confirmar)

| Urgência | Prazo proposto | Contagem proposta |
|---|---|---|
| `critica` | 4 horas | Tempo corrido |
| `alta` | 1 dia útil (8 horas de expediente) | Horas de expediente |
| `media` | 3 dias úteis (24 horas de expediente) | Horas de expediente |
| `baixa` | 5 dias úteis (40 horas de expediente) | Horas de expediente |

- Os prazos ficam em `politicas_sla`, com `cliente_id` nulo para o padrão e `cliente_id` preenchido para exceções.
- Alerta ao técnico em 80% do prazo, e escalonamento ao gestor no estouro.

#### Pausas
- O tempo em `aguardando_cliente`, `aguardando_peca` e `visita_agendada` não conta para a resolução, em qualquer urgência.
- Pausas não afetam o primeiro atendimento, que é medido antes de qualquer pausa.

#### Escalonamento sem responsável
- Chamado crítico sem responsável por 10 minutos: escala ao gestor.
- Chamado das demais urgências sem responsável ao atingir 80% do primeiro atendimento: escala ao gestor.

### Fechamento automático e reabertura
- Chamado resolvido sem confirmação fecha após 24 horas de expediente (3 dias úteis), com registro.
- "O problema continua" reabre o chamado com o mesmo técnico, se ocorrer até 7 dias corridos depois do fechamento. Depois disso, o chamado é reaberto como novo e vinculado ao anterior.
- Nesta etapa, a reabertura pelo cliente ainda não existe. A equipe registra a reabertura manualmente, com motivo.

### Sessões remotas
- Botão "Conectar" na ficha da máquina, disponível para quem tem `conectar_remoto` e somente dentro de um chamado aberto.
- Ao clicar, o sistema pede o modo (com ou sem confirmação, com o padrão já marcado), registra a tentativa em `sessoes_remotas` e abre o AnyDesk pelo link `anydesk://ID`.
- A sessão registra técnico, cliente, máquina, chamado, modo, horário de início e, quando informada, a pessoa que aceitou a conexão.
- Ao encerrar, o técnico informa o resultado: `concluida`, `cancelada` ou `nao_conectou`.
- Sessão iniciada não pode ser editada nem apagada. Correções entram como evento no chamado.
- Usuários de cliente nunca veem sessões remotas nem o ID do AnyDesk.
- Nesta etapa, o botão de conexão não aparece fora de um chamado.

### Comentários
- Comentário interno (só equipe) e comentário visível ao cliente, marcados por `interno`.
- Edição não é permitida. Erro se corrige com novo comentário.
- Comentário gera notificação no painel para o responsável.

### Resolução e confirmação
- Ao marcar como resolvido, o técnico escreve o resumo da solução, obrigatório.
- O chamado entra em `resolvido` com prazo de confirmação. Nesta etapa, o aviso ao cliente aparece somente no painel da equipe, porque o portal é da etapa 4.
- Confirmação ou fechamento automático muda o status para `fechado`.

### Visitas
- Registro de saída, chegada e retorno, com observações.
- Marcar visita muda o status para `visita_agendada`. Iniciá-la volta o chamado para `em_atendimento`.

### Auditoria de leituras sensíveis
Registrar em `auditoria` com `detalhes` sem valores, apenas o campo e o identificador:
- Revelar o ID do AnyDesk, para copiar ou conectar: `dado_sensivel_visualizado` com `{campo: "anydesk_id", maquina_id}`.
- Abrir o histórico de eventos de uma máquina: `dado_sensivel_visualizado` com `{campo: "historico_maquina", maquina_id}`.
- Abrir sessões remotas de outro técnico: `dado_sensivel_visualizado` com `{campo: "sessoes_remotas", chamado_id}`.
- Tentativa negada de acesso a dados de cliente fora da carteira: `acesso_negado` com o recurso e o identificador.
- Não registrar navegação comum nem leituras de chamados que o usuário já pode ver.

### Notificações no Telegram

#### Eventos e conteúdo
- Eventos que notificam: chamado novo, chamado crítico, alerta de SLA, escalonamento por falta de responsável, estouro de prazo.
- Conteúdo: número, cliente, urgência, título e link para o sistema. Nunca a descrição.

#### Configuração
- Variáveis de ambiente: `TELEGRAM_BOT_TOKEN` e `TELEGRAM_CHAT_ID`, no `.env` local.
- O `.env` já está no `.gitignore`. Nenhum commit pode conter o token, mesmo em testes, documentação ou exemplos.
- O `.env.example` mostra apenas os nomes das variáveis, sem valores.
- O token nunca aparece em log, mensagem de erro, código, banco, arquivo versionado ou chat.
- O ID do grupo é guardado como variável de ambiente, não no banco.

#### Ambiente de teste e primeiro envio real
- Os testes automatizados usam um cliente falso do Telegram. Nenhum teste automatizado envia mensagem real.
- Bot de teste criado pelo David: nome de exibição "Chamados Loja Teste". Já está no grupo de teste chamado "chamados".
- Grupo de teste: só o David e o bot. O grupo da equipe não é usado nesta etapa.
- O primeiro envio real é uma mensagem fictícia no grupo de teste, aprovada explicitamente pelo David antes de rodar.
- Envio ao grupo da equipe só acontece depois de nova aprovação explícita do David, conforme a seção 11 do `CLAUDE.md`.

#### Script de apoio para descobrir o ID do grupo
- Arquivo `scripts/telegram-chat-id.mjs`, rodado no terminal com `node scripts/telegram-chat-id.mjs`.
- Lê o `TELEGRAM_BOT_TOKEN` do `.env`, chama a API do Telegram e mostra somente o ID e o nome de cada chat encontrado.
- Nunca imprime o token, nem na saída nem em erro. Erros da API são impressos sem a URL da requisição.
- Pré-requisito: alguém envia um comando no grupo de teste, como `/teste@chamados_loja_teste_bot`. Sem isso, o script informa que nenhum chat foi encontrado.
- O script pode ser mantido como ferramenta de configuração ou removido depois, por decisão do David.

#### Falhas e reenvio
- Falha no envio é registrada em `notificacoes` com tentativas.
- O sistema reenvia com intervalo crescente, até um limite configurável.
- Falha definitiva fica visível no painel da equipe.

### Visões e permissões
- Técnico vê os chamados da carteira e os que atendeu.
- Gestor e admin veem todos.
- Técnico com acesso amplo vê todos.
- Atribuição: o técnico assume o próprio chamado. Gestor e admin podem atribuir a qualquer técnico, com evento registrado.
- Usuário de cliente não aparece nesta etapa.

### Interface
- Fila do técnico: ordenada por urgência confirmada e tempo de espera, com contagem regressiva do primeiro atendimento ou da resolução, conforme o status. Filtros "minha carteira", "sem responsável" e "atrasados".
- Ação "Assumir" em um toque.
- Detalhe do chamado, com cabeçalho fixo (urgência, status e prazo), descrição, linha do tempo, comentários, sessões remotas, visitas e pausas.
- Ficha da máquina com a aba "Chamados" preenchida e o botão "Conectar" dentro de um chamado.
- Todas as telas funcionam em celular, sem rolagem horizontal.
- Estados de carregamento, vazio e erro em todas as telas.

## Critérios de aceite

Todos precisam passar por teste automatizado, exceto o item 26, que é verificado manualmente.

1. Um técnico fora da carteira não vê o chamado de um cliente, nem pelo ID, nem pela busca.
2. Um chamado não pode referenciar máquina ou unidade de outro cliente, rejeitado pelo banco.
3. Uma transição de status inválida (por exemplo, de `fechado` para `em_atendimento`) é recusada pelo banco, mesmo chamando a API diretamente.
4. Cada mudança de status gera evento com autor, data, valor anterior e novo.
5. O primeiro atendimento vence em 1h, 4h, 8h e 24h para crítica, alta, média e baixa, em tempo corrido, testado com chamados abertos fora do expediente e no fim de semana.
6. A resolução de alta, média e baixa conta somente horas de expediente. Testes de borda obrigatórios:
   - Alta aberta sexta às 17:30, com resolução de 8 horas de expediente, vence segunda às 12:00. Conta 30 minutos na sexta, 4 horas no sábado e 3h30 na segunda.
   - Alta aberta segunda 20/04/2026 às 17:30, com 21/04 fechado. Vence quarta 22/04 às 16:00. Conta 30 minutos na segunda e 7h30 na quarta.
   - Resolução de baixa com pausa em `aguardando_cliente` cruzando um fim de semana. O tempo da pausa não conta.
7. Crítica aberta terça 21/04/2026 às 10:00 tem primeiro atendimento até 11:00, mesmo com o feriado fechado.
8. Fechamento automático: chamado resolvido sexta às 17:00, sem confirmação, fecha terça às 18:00, após 24 horas de expediente.
9. O tempo em pausa não conta para a resolução, testado com pausa que cruza o início e o fim.
10. Um chamado crítico sem responsável por 10 minutos gera escalonamento para o gestor.
11. Alteração de urgência confirmada sem motivo é rejeitada.
12. Sessão remota só pode ser criada dentro de um chamado aberto. Tentativa sem chamado é recusada.
13. Sessão remota iniciada não pode ser alterada nem apagada com o papel da aplicação.
14. `confirmada_pelo_agente` é sempre falso nesta etapa.
15. Um técnico vê somente as sessões dos chamados que atendeu. Gestor e admin veem todas.
16. Revelar o ID do AnyDesk gera registro em `auditoria` com `{campo, maquina_id}` e sem o valor.
17. Abrir o histórico de uma máquina gera registro de leitura sensível.
18. Comentário interno nunca aparece na API do cliente, mesmo com o ID do comentário.
19. A mensagem do Telegram contém somente número, cliente, urgência, título e link. Teste com descrição fictícia contendo dados de teste, verificando que nenhum deles aparece.
20. Falha no envio ao Telegram é registrada e reenviada, sem perder o alerta.
21. O número do chamado é sequencial por cliente, sem lacunas quando uma transação falha.
22. Um chamado reaberto dentro de 7 dias mantém o mesmo técnico. Após 7 dias, é criado vinculado ao anterior.
23. Feriado cadastrado como `horario_reduzido` conta somente o intervalo informado.
24. Todas as telas desta etapa funcionam em celular, sem rolagem horizontal.
25. O script `scripts/telegram-chat-id.mjs` não imprime o token em nenhum cenário, testado com erro de rede, token inválido e token ausente.
26. Verificação manual antes de fechar a etapa: nenhum arquivo versionado, commit, log ou documento contém o token do bot. Procurar pelo padrão de token na árvore do projeto e no histórico do git.

## Entregáveis

- Migrações, gatilhos de transição de status, gatilhos de SLA e índices.
- Testes de isolamento e de transição para cada tabela nova, no banco e na API.
- Cliente falso do Telegram para os testes, com teste de conteúdo das mensagens.
- Testes de expediente e feriados, incluindo os casos de borda acima.
- Script `scripts/telegram-chat-id.mjs` e sua documentação no README.
- `.env.example` com `TELEGRAM_BOT_TOKEN` e `TELEGRAM_CHAT_ID` sem valores.
- `docs/etapa-3.md` com decisões tomadas, valores de SLA aprovados e pendências.
- Glossário atualizado com `modo_acesso_padrao`, a tabela `feriados`, os status, os valores de `sessoes_remotas` e as novas ações de auditoria.
- README atualizado com a configuração do Telegram, sem nenhum valor real.

## Ordem sugerida

1. Ajuste do glossário e das permissões, com `ver_sessoes_remotas_todas` e as ações de auditoria novas.
2. Migrações de chamados, eventos, comentários, pausas, visitas, políticas de SLA e feriados, com chaves compostas e RLS.
3. Calendário de expediente e feriados, com testes de borda.
4. Gatilho de transição de status, com testes.
5. Testes de isolamento e de transição antes de qualquer tela.
6. Abertura de chamado pela equipe, numeração sequencial e urgência.
7. Status, pausas, atribuição e comentários.
8. Cálculo de primeiro atendimento e de resolução, com os testes de borda.
9. Resolução, confirmação, fechamento automático e reabertura.
10. Sessões remotas e botão "Conectar" na ficha, com auditoria de leituras sensíveis.
11. Notificações no Telegram com cliente falso e teste de conteúdo.
12. Script de ID do grupo, testado sem rede e sem token.
13. Fila do técnico, detalhe do chamado e visitas.
14. Suíte completa, incluindo os critérios de aceite, e documentação.
15. Primeiro envio real, somente após aprovação do David, para o grupo de teste.

## Pendências

- Confirmar a definição de 1 dia útil como 8 horas de expediente, usada na resolução e no fechamento automático.
- Confirmar os prazos de resolução propostos, porque o site só publica o primeiro atendimento.
- Feriados municipais de Campo Mourão, a confirmar com o decreto oficial de 2026.
- Confirmar a revogação do token exposto no chat e a configuração do token novo somente no `.env` local, antes de qualquer teste com o Telegram.
- Aprovação explícita do David antes do primeiro envio real ao grupo de teste.
- Aprovação explícita do David antes de qualquer envio ao grupo da equipe.

## Quando parar

Pare e pergunte ao David se encontrar:
- Dúvida sobre os prazos de resolução ou sobre a definição de dia útil.
- Necessidade de alterar tabelas de histórico já criadas.
- Qualquer envio real ao Telegram, que exige aprovação explícita.
- Qualquer necessidade de colocar o token em arquivo, log, banco ou chat.
- Mudança nas regras de sessão remota, como permitir conexão sem chamado.
- Dúvida sobre feriados municipais antes da confirmação pelo decreto.

---

## Decisões (registradas durante a etapa)

### 2026-10-16: respostas do David
- **Expediente com pausa para almoço:** segunda a sexta, 08:30–12:00 e 13:30–18:00 (8 horas). Sábado, 08:30–12:30, sem pausa. Domingo fechado. Com isso, **1 dia útil = 8 horas de expediente** fica confirmado, e os prazos de resolução propostos ficam aprovados.
- **Critérios recalculados por causa da pausa:**
  - Critério 6, 2º caso: alta aberta segunda 20/04/2026 às 17:30, com 21/04 fechado, vence **quarta 22/04 às 17:30** (30 min na segunda; 3h30 + 4h na quarta).
  - Critério 8: resolvido sexta às 17:00 fecha automaticamente **quarta às 11:30** (1h sexta, 4h sábado, 8h segunda, 8h terça, 3h quarta).
  - Critério 6, 1º caso: sem mudança (segunda às 12:00).
- **Encerramento de sessão remota:** uma única atualização permitida, de `tentativa` para o resultado final, preenchendo `encerrada_em` uma só vez. Todo o resto é imutável e não há `DELETE`, garantido por gatilho.
- **Notificações:** `notificacoes` funciona como fila (status, tentativas, próxima tentativa). Cada tentativa de envio fica em `notificacao_envios`, somente de inserção.
- **Permissões novas:** `gerenciar_expediente` (horários, feriados e políticas de SLA) e `atribuir_chamados` (atribuir a outro técnico), para gestor e admin.
- **Modelo:** `chamados` ganha `setor_id`, `solicitante_nome`, `primeiro_atendimento_em`, `prazo_primeiro_atendimento`, `prazo_resolucao`, `prazo_confirmacao` e `chamado_origem_id`; `solicitante_id` fica opcional; `motivo_pausa` sai (a fonte é `pausas.motivo`). `cliente_id` em eventos, comentários, pausas e visitas. `notificacoes.destinatario_id` opcional (o grupo do Telegram não é usuário).
- **"Chamados que atendeu":** inclui chamados de que o técnico foi responsável, mesmo fora da carteira.
- **XLSX (pendência da etapa 2):** usar `read-excel-file`.

### 2026-10-16: detalhes de implementação (decididos pelo agente)
- **Reabertura de chamado fechado vai para `aberto`**, mantendo o técnico, porque o critério 3 proíbe `fechado` → `em_atendimento`. O banco só aceita `fechado` → `aberto` até 7 dias corridos depois do fechamento.
  - **Alterado na etapa 4 (2026-10-17, aprovado pelo David):** chamado `resolvido` (ainda não fechado) passa a voltar para `em_atendimento` com o mesmo técnico. `fechado` continua voltando só para `aberto`, até 7 dias; o critério 3 não muda. Detalhes em `docs/etapa-4.md`.
- **Rotinas automáticas** (alertas de SLA, escalonamento, fechamento automático, reenvio de notificações) rodam a cada minuto dentro da API, com trava no Postgres para não rodarem em duplicidade. Usam um papel de banco próprio, `glpi_sistema`, com permissões mínimas e sem passar pelo RLS de usuário, porque não agem em nome de ninguém. O autor dos eventos que elas geram é "Sistema".
- **Fuso:** os cálculos usam o horário de Brasília (UTC−3, sem horário de verão desde 2019).
- **Número exibido do chamado:** código do cliente e número sequencial, por exemplo `HOSP-EX-12`.
- **Pessoa que aceitou a conexão:** guardada como nome em texto (`pessoa_aceitou_nome`), porque normalmente é um funcionário do cliente sem conta no sistema.
- **Escalonamento:** aviso no painel para os usuários com perfil gestor e mensagem no grupo do Telegram (sem envio real até a aprovação do David).

### 2026-10-16: achados durante a implementação
- **Políticas de SLA apagadas nos testes:** `TRUNCATE clientes CASCADE` também esvazia `politicas_sla` (que referencia clientes). A limpeza dos testes recarrega as políticas padrão. Em produção não há `TRUNCATE`.
- **Leitura logo após inserir (RLS):** a sessão remota recém-criada não aparecia para a política de leitura no mesmo comando. Correção na migração `0009_sessoes_proprias.sql`: o técnico sempre vê as próprias sessões.
- **Log das rotinas automáticas:** erros de banco passam a ser registrados só com código, como já era na API.
- **Ficha da máquina:** o ID do AnyDesk deixou de vir junto com a ficha; agora é revelado sob demanda ("Mostrar ID"), com registro na auditoria.
- **Busca global:** passou a incluir chamados (por número `HOSP-EX-12` ou título), respeitando a carteira.
- **XLSX (pendência da etapa 2):** resolvido com `read-excel-file` 9.3.12. Limites: 5 MB, 5.000 linhas e 50 MB descompactados, verificados no diretório do ZIP antes de abrir o arquivo. Avisos conferidos (`fflate` corrigido na versão usada) e `pnpm audit` limpo.

## Critérios de aceite e onde são testados

| # | Critério | Teste |
|---|---|---|
| 1 | Técnico fora da carteira não vê o chamado (ID e busca) | `chamados-db.isolamento.test.ts`, `chamados-api.isolamento.test.ts` |
| 2 | Máquina ou unidade de outro cliente recusada pelo banco | `chamados-db.test.ts` |
| 3 | Transição inválida recusada pelo banco, mesmo pela API | `chamados-db.test.ts` (todos os pares), `chamados-api.test.ts` |
| 4 | Evento com autor, data, anterior e novo | `chamados-db.test.ts` |
| 5 | Primeiro atendimento 1h/4h/8h/24h em tempo corrido | `packages/shared/src/calendario.test.ts` |
| 6 | Resolução em horas de expediente (casos de borda) | `calendario.test.ts` (valores recalculados com a pausa do almoço) |
| 7 | Crítica no feriado de 21/04: 10:00 → 11:00 | `calendario.test.ts` |
| 8 | Fechamento automático: sexta 17:00 → quarta 11:30 | `calendario.test.ts`, `tarefas.test.ts` |
| 9 | Pausa não conta (cruzando início e fim) | `calendario.test.ts`, `chamados-api.test.ts`, `tarefas.test.ts` |
| 10 | Crítico sem responsável por 10 min escala ao gestor | `tarefas.test.ts` |
| 11 | Mudança de urgência sem motivo recusada | `chamados-api.test.ts` |
| 12 | Sessão só dentro de chamado aberto | `chamados-db.test.ts`, `chamados-api.test.ts`, `apps/web/e2e/chamados.spec.ts` |
| 13 | Sessão iniciada não pode ser alterada nem apagada | `chamados-db.test.ts` |
| 14 | `confirmada_pelo_agente` sempre falso | `chamados-db.test.ts` (restrição no banco) |
| 15 | Técnico vê só sessões dos chamados que atendeu | `chamados-db.isolamento.test.ts`, `chamados-api.isolamento.test.ts` |
| 16 | Revelar o AnyDesk gera auditoria sem o valor | `chamados-api.test.ts` |
| 17 | Abrir histórico da máquina é leitura sensível | `chamados-api.test.ts` |
| 18 | Comentário interno nunca na API do cliente | `chamados-db.isolamento.test.ts`, `chamados-api.isolamento.test.ts` (alterado na etapa 4, passo 7: o cliente passou a usar `/api/portal/chamados/:id`; `/api/chamados` é só da equipe e responde 403 ao cliente, veja `docs/etapa-4.md`) |
| 19 | Telegram só com número, cliente, urgência, título e link | `tarefas.test.ts` |
| 20 | Falha no Telegram registrada e reenviada | `tarefas.test.ts` |
| 21 | Número sequencial por cliente, sem lacunas | `chamados-db.test.ts` (inclusive concorrência) |
| 22 | Reabertura: mesmo técnico até 7 dias; depois, chamado novo vinculado | `chamados-api.test.ts` |
| 23 | Feriado com horário reduzido | `calendario.test.ts` |
| 24 | Telas sem rolagem horizontal no celular | `apps/web/e2e/chamados.spec.ts` |
| 25 | Script do ID do grupo não imprime o token | `telegram-script.test.ts` (sem token, rede, token inválido, erro da API) |
| 26 | Verificação manual: nenhum token em arquivo, commit, log ou documento | Feita em 2026-10-16: zero ocorrências na árvore, no histórico completo do git e nos logs de teste e do servidor. Há também o teste `segredos.test.ts`, que varre os arquivos versionados a cada execução |

Resultado final: 39 testes no pacote compartilhado, 215 na API (48 de isolamento), 50 no navegador (celular e desktop). `pnpm audit` sem vulnerabilidades.

## Pendências

- **Primeiro envio real ao grupo de teste:** feito em 2026-10-16, com aprovação do David, por `scripts/telegram-teste.mjs --confirmo` (uma mensagem fictícia, entregue). O envio automático do sistema continua desligado (`TELEGRAM_ENVIO_ATIVO=false`) até o David pedir para ligar no grupo de teste.
- **Grupo da equipe:** só com nova aprovação explícita.
- **Feriados municipais de Campo Mourão:** cadastrar pela tela quando o decreto de 2026 confirmar as datas.
- **Link `anydesk://ID`:** conferir manualmente numa máquina com AnyDesk instalado (o formato foi o pedido na etapa; o navegador de teste não abre aplicativos externos).
- **Exceções de SLA por cliente:** o banco e a API de leitura suportam; a tela de edição mostra só a política padrão (edição das exceções fica para depois).
- **Categorias de chamado:** tabela criada, sem tela de cadastro.
- **Painel do gestor:** etapa 6. Hoje o gestor vê falhas de envio no sino de notificações.
- **Tamanho do pacote do front:** 598 KB (176 KB comprimido). Dividir as páginas em pedaços carregados sob demanda numa próxima etapa.
