# Etapa 4: Portal do cliente, anexos e privacidade do cliente

Leia o `CLAUDE.md`, o `docs/etapa-1.md`, o `docs/etapa-2.md`, o `docs/etapa-3.md` e o `docs/glossario.md` antes de começar. As etapas 1 a 3 estão concluídas. Alterações nelas exigem registro no documento da etapa correspondente.

## Situação atual: prevalece sobre o texto da especificação abaixo

O texto da especificação (de "Objetivo" até "Quando parar") é o que o David colou em 2026-10-16, mantido como foi. Onde ele diverge da tabela abaixo, vale a tabela. A última coluna diz o que já existe e onde está provado por teste; "Parcial" significa que a regra existe no banco ou na equipe, e a parte do cliente chega no passo indicado. As decisões completas estão em "Decisões (registradas durante a etapa)".

| Tema | O que a especificação diz | O que vale agora | Estado e onde está provado |
|---|---|---|---|
| Download de anexo | "Link temporário com validade de 5 minutos" | O link de 5 minutos é só um pedido assinado, ligado ao usuário e à sessão de login. O download passa pela API, que confere a sessão, o cliente, a unidade e o chamado a cada pedido, e que o arquivo está `aprovado`. Não há link assinado do S3 e o pacote `@aws-sdk/s3-request-presigner` não é instalado. Link vencido, link copiado para outra sessão ou outra pessoa e acesso negado respondem o mesmo "não encontrado" (critério 11). | **Pronto.** `anexos-api.test.ts` (link vencido; link válido copiado para outra sessão, outro colega, outro cliente e gestor da loja; token adulterado; sem login; token fora dos logs), `anexos-api.isolamento.test.ts` (resposta idêntica à de anexo inexistente), `anexos-config.test.ts` (pacotes não instalados). |
| Reabertura ("O problema continua") | "Volta para `em_atendimento` com o mesmo técnico se estiver dentro de 7 dias do fechamento" | Chamado `resolvido` (ainda não fechado): volta para `em_atendimento` com o mesmo técnico, sem prazo. Chamado `fechado` há menos de 7 dias corridos: volta para `aberto` com o mesmo técnico (exceção explícita no gatilho). Depois de 7 dias: chamado novo vinculado ao anterior. `fechado` para `em_atendimento` segue proibido (critério 3 da etapa 3). Vale para os critérios 16 e 17. | **Parcial.** Regra no banco e na rota da equipe: `chamados-db.test.ts` (as duas voltas e a recusa de `fechado` → `em_atendimento`), `chamados-api.test.ts`. A rota do cliente ("O problema continua") foi feita no passo 9 (linhas abaixo). |
| Aviso de pedido de LGPD | "Aviso para o admin" | Gestor da loja (perfil `gestor`) e admins ativos. Nunca técnicos nem o gestor do cliente (critério 20). | **Parcial.** `destinatariosSolicitacaoLgpd` e `lgpd.test.ts`. A criação do pedido e o envio do aviso vêm no passo 13. |
| Visibilidade dentro do cliente | "Proposta, a confirmar" | Aprovada. Usuário comum vê só os chamados que abriu; gestor do cliente vê os das unidades liberadas; chamado sem unidade só para quem o abriu. | **Parcial.** Regra no banco: `portal-db.isolamento.test.ts` (usuário comum, gestor, unidade não liberada, chamado sem unidade) e anexos pela API em `anexos-api.isolamento.test.ts`. Listas e telas do portal vêm no passo 7. |
| Limites | "Propostos, a confirmar" | Aprovados: 10 MB por arquivo, 25 MB e 5 arquivos por chamado, 20 chamados por hora por usuário (conferidos no banco). | **Parcial.** Anexos pela API (`anexos-api.test.ts`) e no banco (`portal-db.isolamento.test.ts`); 20 chamados por hora no banco. A rota de abertura pelo cliente vem no passo 8. |
| Aceite de WhatsApp | Coluna `consentimento_whatsapp_em` | Duas colunas: `consentimento_whatsapp_em` (data do aceite, nunca apagada pela retirada) e `consentimento_whatsapp_retirado_em` (data da retirada). Aceitar grava a data; retirar preenche a segunda coluna **sem apagar** a primeira; os dois vão para a auditoria; um novo aceite depois de uma retirada começa um consentimento novo (data nova, retirada limpa), com todo o histórico na auditoria. **Nenhuma mensagem é enviada**: o sistema não tem envio de WhatsApp. | **Pronto.** `portal-empresa.test.ts` ("WhatsApp consent": aceite grava a data, aceitar de novo mantém a data e não duplica a auditoria, retirar preenche a retirada sem apagar o aceite, retirar sem aceite ativo é recusado, só a própria linha, nenhuma notificação nem e-mail, equipe 403 e anônimo 401), `portal-empresa.isolamento.test.ts` (a sessão decide de quem é o aceite), `portal-db.isolamento.test.ts` (regra no banco), `portal-empresa.spec.ts` (tela: aceitar, retirar com confirmação, as duas datas). |
| Permissões novas | `gerenciar_equipe_cliente` | Também `atender_solicitacoes_lgpd` (só gestor e admin). `gerenciar_equipe_cliente` vem só do vínculo de gestor do cliente. | **Pronto.** `portal-db.isolamento.test.ts` (só pelo vínculo), `packages/shared/src/permissoes.test.ts`. |
| Scanner e envio de anexos | "Só fica pronta com o scanner falso" | Começa só com o scanner falso. O envio de anexos fica **desligado** (`ANEXOS_ENVIO_ATIVO=false`) em todos os ambientes, inclusive produção, até existir o scanner real. A rota existe e responde 503 enquanto isso. | **Pronto.** `anexos.test.ts` (configuração recusa envio sem scanner e scanner falso em produção), `anexos-api.test.ts` (503 com envio desligado), `anexos-config.test.ts` (`.env.example`). |
| Armazenamento no desenvolvimento | "MinIO no Docker" | SeaweedFS 4.48 (Apache-2.0), fixado no `docker-compose.yml`, porta presa a `127.0.0.1`. Credenciais só no `.env`. | **Pronto.** `anexos-config.test.ts` (portas em `127.0.0.1`, versão fixada, chaves só no `.env`); a suíte de anexos roda contra o SeaweedFS. |
| PDF | (verificação de metadados) | Sem `pdf-lib` (sem manutenção desde 2022). Verificação de estrutura própria, que recusa PDF criptografado, com JavaScript, ação automática, arquivo embutido, formulário ou conteúdo que não dê para inspecionar. | **Pronto.** `anexos.test.ts` (cada motivo de recusa, metadados apagados sem mudar o tamanho), `anexos-api.test.ts` (motivo na auditoria). |
| Arquivos de teste de bloqueio | "Arquivos de teste de aprovação e bloqueio" | O arquivo EICAR é montado em tempo de execução nos testes; nenhum arquivo versionado contém a assinatura. | **Pronto.** `anexos-config.test.ts` varre todos os arquivos versionados atrás da assinatura. |
| Dependências | Lista de dependências aprovadas | Instaladas: `@fastify/multipart` 10.1.2, `@aws-sdk/client-s3` 3.1146.0 e `sharp` 0.35.5. Não instaladas: `@aws-sdk/s3-request-presigner` e `pdf-lib`. | **Pronto.** `anexos-config.test.ts` (versões exatas; presigner, `pdf-lib` e MinIO ausentes). |
| Equipe do cliente (passo 6) | "O gestor do cliente convida colegas com perfil de cliente e desativa colegas" | O perfil do convidado é sempre `cliente`, decidido pelo servidor (o corpo não tem campo de perfil e chave desconhecida é recusada). Só unidades liberadas ao gestor. A resposta do convite é idêntica quando o e-mail já tem conta em qualquer lugar. Desativar passa pela função do banco `gestor_desativar_usuario`, que recusa a si mesmo, outro gestor, a equipe da loja, outro cliente e conta compartilhada com outro cliente. Quem marca alguém como gestor do cliente é o admin (`gerenciar_usuarios`). Limites de convite: 20 por hora e 50 por dia, por gestor. | **Pronto.** `equipe-cliente.isolamento.test.ts` (perfis de equipe, unidades, desativações, e-mail existente, quem promove, tetos de 20 por hora e 50 por dia) e `portal-db.isolamento.test.ts` (as mesmas regras no banco). |
| Tradução dos status (passo 7) | "O cliente nunca vê os nomes técnicos" | A API entrega o texto já traduzido (`statusTexto`); o nome interno do status não existe em nenhuma chave nem valor das respostas do portal. | **Pronto.** `portal-api.test.ts` (os sete status, por lista, início e detalhe), `portal-api.isolamento.test.ts` (nenhum nome interno em chaves ou valores), `apps/web/e2e/portal.spec.ts` (tela). |
| Nome do técnico (passo 7) | "Sendo atendido por [nome do técnico]" | Só o primeiro nome ("Sendo atendido por Carlos"), em qualquer resposta e tela. Regra de privacidade da equipe. | **Pronto.** `portal-api.test.ts` (o resto do nome não aparece em início, lista nem detalhe, nem nos comentários), `portal.spec.ts` (tela). |
| Quem vê na lista e no detalhe (passo 7) | Usuário comum vê os próprios chamados; gestor do cliente vê os das unidades liberadas | Mesma regra do passo 4, aplicada duas vezes (banco e aplicação). Unidade não liberada, chamado de colega (usuário comum), de outro cliente ou inexistente: o mesmo 404; tentativa em chamado que existe é auditada. | **Pronto.** `portal-api.isolamento.test.ts` (usuário comum, gestor, gestor de outro cliente, chamado sem unidade, por ID, auditoria), `portal-db.isolamento.test.ts` (banco). |
| Comentário interno e dados internos (passo 7) | "Comentário interno nunca aparece na API do cliente" | Nem na lista, nem no início, nem no detalhe. Também não saem os dados dos eventos internos, ID do AnyDesk, sessão remota, urgência confirmada, prazos de SLA nem o ID do técnico. A linha do tempo só tem eventos da lista permitida, com texto próprio. | **Pronto.** `portal-api.isolamento.test.ts` (comentário, eventos, campos proibidos, chaves permitidas), `portal.spec.ts` (o texto do comentário interno não aparece na tela). |
| Rotas da equipe para o cliente (passo 7, fechado antes do passo 8) | (Critério 18 da etapa 3 testava a rota antiga de chamados para o cliente) | O cliente é bloqueado por padrão em **toda** rota. Só as 24 rotas que declaram aceitar cliente passam (sessão, sair, portal, máquinas, empresa, WhatsApp, anexos, "Minha equipe"). Nas demais a resposta é a mesma de uma rota que não existe (404, mesmo corpo), sem citar perfil nem regra. Antes, `/api/chamados` devolvia o nome completo do técnico, o status interno e a urgência confirmada, e `/api/maquinas*` e `/api/busca` podiam devolver IP, série e patrimônio. | **Pronto.** `acesso-cliente.isolamento.test.ts` percorre TODAS as rotas registradas como cliente e como gestor do cliente, compara com uma rota inexistente, confere a lista exata de rotas abertas ao cliente e que a equipe mantém o acesso; `chamados-api.isolamento.test.ts` e `portal-api.isolamento.test.ts` (critério 18 pela rota do portal). |
| Ações do cliente (passo 7) | Botão "Abrir chamado"; "Confirmar" e "O problema continua"; comentar e anexar | **Não existem no passo 7.** A tela só mostra o estado. "Abrir chamado" chega no passo 8; comentar, confirmar, reabrir e anexar, no passo 9. | **Pronto (como ausência).** `portal.spec.ts` confere que não há botão "Confirmar", "O problema continua" nem "Abrir chamado". |
| Telas em celular (passo 7) | Critério 24 (manual, capturas em 360 px e 390 px) | Início, lista e detalhe sem rolagem horizontal. | **Parcial.** Só as três telas do passo 7. Capturas em `docs/capturas/etapa-4-passo-7/` (4 telas x 2 larguras) e `portal.spec.ts` (rolagem, celular e desktop). As demais telas do portal vêm nos passos seguintes. |
| Busca e sino para o cliente | CLAUDE.md §9: "Busca global sempre visível" | **Busca:** a barra superior é da equipe; o portal tem busca própria (`/api/portal/busca`): só chamados do próprio usuário (ou das unidades liberadas, para o gestor do cliente) e máquinas das unidades liberadas, por título, número, nome ou setor. Não pesquisa comentário interno, AnyDesk, IP, série, patrimônio nem sessão. Um resultado de outro cliente é idêntico a "nada encontrado". **Sino:** o portal terá um sino só com as notificações do próprio cliente; ele nasce no passo 11, junto com a origem dos avisos. A equipe não tem sino no portal. | **Busca: pronta.** `portal-abrir.isolamento.test.ts` (busca: escopo, outro cliente, unidade não liberada, campos técnicos, curingas), `portal-abrir.spec.ts` (tela). **Sino: passo 11.** |
| Abrir chamado: validação na API (passo 8) | "Validação de todos os campos na API, não só na tela" | Toda a entrada é validada na API com mensagens em português: urgência fora da lista, título acima de 80 caracteres, descrição curta ou longa, categoria desconhecida, contato com caracteres estranhos, máquina de outra unidade ou de outro cliente, unidade não liberada. Campos internos ou desconhecidos (status, responsável, urgência confirmada, cliente, solicitante) são recusados em vez de ignorados. O banco repete os limites de texto. | **Pronto.** `portal-abrir.test.ts` ("validation in the API"), `portal-abrir.isolamento.test.ts` (máquina, unidade e categoria de outros: mesma resposta de um recurso inexistente). |
| Limite de 20 chamados por hora (passo 8, critério 19) | "Limite de 20 chamados por hora por usuário" | Conferido no banco (gatilho com trava por usuário), não só na API. O 21º é recusado com mensagem clara; outro usuário do mesmo cliente não é afetado; chamados com mais de uma hora não contam; 24 pedidos simultâneos resultam em exatamente 20 abertos. | **Pronto.** `portal-db.isolamento.test.ts` (banco), `portal-abrir.test.ts` (pela API, inclusive concorrência). |
| Prazo de primeiro atendimento na confirmação (passo 8, critério 18) | "A tela de confirmação mostra o prazo do site da loja: 1h, 4h, 8h ou 24h" | O texto vem na resposta da API (`prazoPrimeiroAtendimento`), da mesma constante do site da loja; a tela não calcula. O prazo gravado no chamado é de 1h, 4h, 8h e 24h em tempo corrido, respeitando a exceção de SLA do próprio cliente e nunca a de outro. | **Pronto.** `portal-abrir.test.ts` (as quatro urgências, prazo gravado, exceção de SLA), `portal-abrir.spec.ts` (tela de confirmação). |
| Aviso de chamado crítico no Telegram (passo 8, critério 15) | "Chamado crítico gera aviso imediato no Telegram, sem a descrição" | O aviso entra na fila do grupo da equipe e sai na rotina de cada minuto; a mensagem leva número, cliente, urgência, título e link, nunca a descrição. | **Pronto.** `portal-abrir.test.ts` ("Telegram notice", com o cliente falso). Envio real continua desligado (`TELEGRAM_ENVIO_ATIVO=false`). |
| Chamado em um só bloco da tela inicial (passo 8) | (decisão do David, 2026-10-17) | Cada chamado aparece em um único bloco: "Precisa da sua ação" primeiro, depois "Em andamento". Chamado novo sem técnico entra em "Em andamento" com o texto da tabela de status ("Recebido, aguardando atendimento"). | **Pronto.** `portal-abrir.test.ts` ("each ticket is in ONE block"). |
| Cálculo do prazo para o cliente (passo 8) | (não previsto) | O cliente não lê a política de SLA, o expediente nem os feriados (só a equipe lê). O portal calcula o prazo por três funções estreitas do banco (`app_politica_sla`, `app_horarios_expediente`, `app_feriados`) que devolvem só o necessário; a da política só responde para um cliente que o usuário pode ver. Nenhuma política de RLS foi aberta. | **Pronto.** `portal-abrir.test.ts` (o cliente não lê as tabelas; usa a exceção do próprio cliente, não a de outro). |
| Rascunho do formulário (passo 8, critério 25) | "Salvo no aparelho; apagado ao enviar, ao sair e após 24 horas" | Guardado no `localStorage` com a chave do usuário, só os sete campos de texto, nunca arquivos. As 24 horas contam a partir do **primeiro** salvamento (editar não estende). Apagado ao enviar e ao sair (inclusive um salvamento que estava para acontecer). Um usuário nunca vê o rascunho de outro. Funciona sem `localStorage`. | **Automatizado: pronto.** `rascunho.test.ts` (17 testes: 24 h, expiração, janela, usuário, JSON corrompido, armazenamento que falha, saída), `portal-abrir.spec.ts` (volta após recarregar, some ao enviar e ao sair, 24 h, e sair logo depois de digitar, com relógio congelado). **Manual pendente:** teste com conexão lenta (critério 25), com o David. |
| Abrir chamado: tela, contato e anexos (passo 8) | Formulário com os campos na ordem da especificação | Máquina (pré-selecionada se houver só uma), unidade (só se houver mais de uma), urgência com exemplo e prazo, título com contador, categoria, descrição, anexos e contato para retorno (guardado em `chamados.contato_retorno`). Anexos: o formulário só oferece envio quando o servidor o liga; desligado, mostra o aviso de que ainda não está disponível. Botão "Abrir chamado" fixo embaixo no celular. | **Pronto, com uma ressalva.** `portal-abrir.spec.ts` (caminho feliz, campos vazios, anexos PNG e PDF com o scanner falso, tipo recusado, botão fixo que não cobre o último chamado, rolagem). **Sem teste de navegador:** o aviso "envio indisponível" (o servidor de teste liga o envio) e a linha "Contato para retorno" na tela da equipe; o primeiro está coberto na API (`portal-abrir.test.ts`, envio desligado por padrão). |
| Telas em celular (passo 8) | Critério 24 (manual, capturas em 360 px e 390 px) | Início com o botão fixo, formulário vazio e preenchido, confirmação e busca, sem rolagem horizontal. | **Parcial (as telas do passo 8).** Capturas em `docs/capturas/etapa-4-passo-8/` (5 telas x 2 larguras) e `portal-abrir.spec.ts` (rolagem). As telas dos passos seguintes ainda não existem. |
| Quem confirma, reabre e comenta (passo 9) | (regra escrita antes de implementar) | O usuário que abriu o chamado e o gestor do cliente, com a unidade liberada. Colega, unidade não liberada, outro cliente, chamado sem unidade de um colega e chamado inexistente: o mesmo 404, sem efeito colateral (nenhum status, comentário, evento, aviso ou auditoria muda); a tentativa em chamado que existe é auditada. Equipe da loja: 403; sem login: 401; usuário desativado: 401. | **Pronto.** `portal-acoes.isolamento.test.ts` (24 combinações ação × alvo, mais as regras de acesso) e `acesso-cliente.isolamento.test.ts` (as rotas antigas continuam fechadas ao cliente). |
| Confirmar a solução (passo 9, critério 17) | "Ao confirmar, o chamado fecha com registro" | Só chamado `resolvido`. Fecha com evento `confirmado` e auditoria. Aceita até o último minuto do prazo; depois do fechamento automático responde 409, sem mudar nada. Duas confirmações ao mesmo tempo: uma fecha, a outra é recusada. | **Pronto.** `portal-acoes.test.ts` ("confirm the solution"), `portal-acoes.spec.ts` (tela). |
| "O problema continua" (passo 9, critério 16) | "Resolvido volta para em_atendimento; fechado com menos de 7 dias volta para aberto com o mesmo técnico; depois de 7 dias, chamado novo vinculado" | Os três caminhos, com a descrição breve obrigatória (10 letras ou mais; campos extras recusados). A descrição também entra na conversa como mensagem pública. O limite de 7 dias é o mesmo na API e no banco (testado com 1 minuto para cada lado, e o banco recusa o caminho direto). O chamado novo nasce em nome de quem clicou (o banco exige), na mesma unidade, máquina e urgência declarada, e fica visível também ao solicitante original de todo o encadeamento (linha "Chamado novo depois de 7 dias" abaixo); o antigo fica fechado com o registro `reaberto_como_novo`, e os dois mostram o vínculo. O prazo de resolução recomeça na reabertura. | **Pronto.** `portal-acoes.test.ts` ("O problema continua"), `portal-acoes.spec.ts` (resolvido, fechado há 2 dias e fechado há 10 dias, na tela). |
| Comentários do cliente (passo 9) | "Texto escapado; sem edição; limite de envio conferido no banco" | De 1 a 2.000 caracteres, sempre públicos, só em chamado não encerrado. 60 por hora por usuário, contados pelo banco (inclusive em paralelo). Sem rota e sem permissão de edição ou exclusão, nem na API nem no banco. O texto é guardado como veio e devolvido só como dado JSON; na tela é exibido como texto puro (um teste posta tags HTML e script e confere que nada executa nem é injetado). | **Pronto.** `portal-acoes.test.ts` ("comments"), `portal-acoes.spec.ts` (XSS na tela). |
| Avisos do passo 9 e Telegram | "Nenhum evento do passo 9 envia Telegram" (decisão de 2026-10-17), **corrigida pelo David em 2026-10-18** | Comentário do cliente, confirmação e reabertura de chamado **existente** não vão ao grupo (só ao painel do responsável, ou dos gestores da loja se não houver). O chamado **novo** criado pela reabertura depois de 7 dias é um chamado novo: dispara o aviso do grupo como qualquer chamado (crítico gera o aviso de crítico), com o mesmo conteúdo permitido (número, cliente, urgência, título e link; nunca a descrição). | **Pronto.** `portal-acoes.test.ts` ("Telegram in step 9": nada no grupo para comentário, confirmação e as duas reaberturas de chamado existente, só o canal do painel; chamado novo entra na fila uma vez e sai com o conteúdo permitido; novo crítico sai como "Chamado crítico" sem a descrição). |
| Dias úteis restantes para confirmar (passo 9) | "Contagem de dias úteis restantes" | Calculado no servidor com o mesmo calendário de expediente e feriados da etapa 3 (1 dia útil = 8 horas), e a tela só mostra a frase. Domingo e feriado fechado não gastam tempo. | **Pronto.** `calendario.test.ts` (minutos de expediente entre dois instantes, sexta à tarde, feriado de 07/09/2026) e `portal-acoes.test.ts` ("business days left to confirm", pela API com relógio fixo), `portal-acoes.spec.ts` (frase na tela). |
| Ações permitidas decididas pelo servidor (passo 9) | (não previsto) | A resposta do detalhe traz `acoes` (comentar, confirmar, reabrir "mesmo" ou "novo"); a tela só desenha os botões. | **Pronto.** `portal-acoes.test.ts` ("what the screen may do"). |
| Telas em celular (passo 9) | Critério 24 (manual, capturas em 360 px e 390 px) | Detalhe em atendimento com o campo de mensagem, resolvido com os botões e a frase do prazo, a janela "O problema continua" e o chamado encerrado há mais de 7 dias, sem rolagem horizontal. | **Parcial (as telas do passo 9).** Capturas em `docs/capturas/etapa-4-passo-9/` e `portal-acoes.spec.ts` (rolagem, com a janela aberta). |
| "Cliente respondeu" (passo 10, decisão do David de 2026-10-18) | Responder a um chamado em "Precisamos de uma resposta sua" não muda o status | O status **não muda**, a pausa **não termina** e o SLA **não é alterado** pela resposta do cliente. A fila da equipe e a tela do chamado mostram o marcador "Cliente respondeu" (com texto, não só cor) enquanto o último comentário público do cliente for mais novo do que a última ação da equipe (resposta pública, mudança de status, assumir ou atribuir; nota interna não conta). O marcador é calculado, não gravado, e nunca aparece na API do portal. | **Pronto.** `chamados-cliente-respondeu.test.ts` (8 testes: marcador sem mudar status, pausa aberta, prazos, responsável e política; várias respostas não encerram a pausa; resposta pública, mudança de status e atribuição apagam; nota interna não apaga; nada no portal; chamado resolvido), `portal-empresa.spec.ts` (selo na fila da equipe). |
| Chamado novo depois de 7 dias: quem enxerga (passo 10, decisão do David de 2026-10-18) | "Nasce em nome de quem clicou" | Visível a quem clicou, ao gestor do cliente **e ao solicitante original de todo o encadeamento** (migração `0017`, função `app_solicitantes_da_cadeia`, política `chamados_ler` e a regra de confirmação). A unidade continua precisando estar liberada. Colega sem relação e outro cliente: o mesmo 404. Quem enxerga também pode comentar e confirmar. | **Pronto.** `portal-continuacao.isolamento.test.ts` (as duas visões, lista, início, detalhe e vínculo com o antigo; comentar e confirmar pelo solicitante original; colega e outro cliente com 404 idêntico em todas as ações; cadeia com dois gestores; unidade retirada; o banco concorda sem a API). |
| Minhas máquinas (passo 10) | Lista e ficha sem dado técnico | Rota própria do portal. Mostra só nome, setor, unidade, status "Não informado" (até a etapa 5) e o último chamado que o usuário pode ver; a ficha traz os chamados daquela máquina que ele pode ver (usuário comum só os seus; gestor, os das unidades liberadas). Nunca IP, série, patrimônio, usuário atual, ID do AnyDesk, sessões nem histórico. Máquina de unidade não liberada, de outro cliente, inativa ou inexistente: o mesmo 404; existente é auditada. | **Pronto.** `portal-empresa.test.ts` ("my machines": campos e valores, chaves permitidas, segredos ausentes), `portal-empresa.isolamento.test.ts` (404 idêntico, auditoria, nada de outra unidade na resposta, o banco esconde as máquinas, equipe 403 e anônimo 401), `portal-empresa.spec.ts` (tela, rolagem, segredos fora do texto). |
| Minha unidade e contatos (passo 10) | Empresa, unidades, setores e pessoas | Empresa, unidades liberadas ao usuário com os setores, e as pessoas ativas que abrem chamados nessas unidades, com o perfil. **Decisão do agente:** o e-mail só aparece para o gestor do cliente. Nunca CNPJ, observações internas, pessoa desativada, pessoa de unidade não liberada nem a equipe da loja. Quem altera unidades é a equipe da loja; quem altera contatos é o gestor do cliente pela tela "Minha equipe". | **Pronto.** `portal-empresa.test.ts` ("my company"), `portal-empresa.isolamento.test.ts` (outro cliente e unidade não liberada nem pelo nome, pessoa só da outra unidade invisível), `portal-empresa.spec.ts` (tela). |
| Tela "Minha equipe" (passo 10) | O gestor do cliente convida e desativa colegas | A tela **não existia** (no passo 6 só a API foi feita e testada). Agora: convidar (e-mail e ao menos uma unidade; a mensagem é sempre a mesma da API), lista de pessoas, convites pendentes e desativar com confirmação. Só aparece para quem tem `gerenciar_equipe_cliente`; a API continua decidindo. | **Pronto.** `portal-empresa.spec.ts` (usuário comum não vê o item de menu e é redirecionado; gestor convida e vê o convite pendente com a mesma mensagem da API; desativa uma pessoa de teste depois da confirmação), `equipe-cliente.isolamento.test.ts` (as regras da API). |
| Telas em celular (passo 10) | Critério 24 (manual, capturas em 360 px e 390 px) | Minhas máquinas, ficha da máquina, minha empresa (com o bloco de WhatsApp) e minha equipe, sem rolagem horizontal; menu do portal com quatro itens que quebra linha em 360 px. | **Parcial (as telas do passo 10).** Capturas em `docs/capturas/etapa-4-passo-10/` (4 telas x 2 larguras, mais a fila da equipe com o selo) e `portal-empresa.spec.ts` (rolagem nas telas novas, celular e desktop). |
| Avisos ao cliente: o que gera e quem recebe (passo 11) | "O cliente recebe notificação quando o chamado muda de status ou quando a equipe responde" | Só dois fatos geram aviso, ambos causados pela equipe ou pelo sistema: mudança de status (inclusive o fechamento automático) e resposta **pública** da equipe. Nota interna, urgência, atribuição, sessão remota e as ações do próprio cliente não geram. Recebem o solicitante e os solicitantes originais do encadeamento, se ativos, com a unidade liberada e com `ver_chamados`; colega e gestor do cliente não recebem. Nasce no banco (gatilho em `chamado_eventos`), então nenhum caminho escapa. Nada disso vai ao Telegram. | **Pronto.** `portal-avisos.test.ts` ("what notifies the customer" e "who is told": os sete status, resposta pública x nota interna, urgência e atribuição, ações do cliente, fechamento automático, Telegram, colega e gestor, desativado, unidade retirada, sem permissão, encadeamento), `portal-avisos.spec.ts` (o sino mostra os avisos na tela). |
| Sino do portal (passo 11) | "Avisos dentro do portal" | O sino mostra só avisos do próprio usuário, em português, com "Novo" nos não lidos (texto, não só cor). Abrir o painel não marca nada como lido; clicar no aviso ou "Marcar todos como lidos" marca. A contagem de não lidos sai da mesma lista e só conta chamado que o usuário ainda enxerga. Aviso de outro cliente: o mesmo 404 de um aviso inexistente, sem efeito. O aplicativo só pode atualizar `lida_em` (permissão por coluna no banco). | **Pronto.** `portal-avisos.isolamento.test.ts` (dois clientes na mesma execução: lista e contador, marcar todos, aviso alheio, chamado que deixou de ser visível, avisos da equipe fora do sino, rotas fechadas à equipe e ao anônimo, RLS e permissão por coluna no banco), `portal-avisos.spec.ts` (sino com 3 avisos, abrir um, marcar todos, recarregar; outra empresa vê só o seu). |
| E-mail de aviso: conteúdo (passo 11) | "O e-mail não traz a descrição do problema, somente um resumo curto e o link" | Só o número do chamado, uma frase fixa e o link. Nunca descrição, comentário, nome de anexo, nome do técnico nem o título (decisão do agente). Entregue pela rotina de cada minuto, com repetição; falha registrada só por código. Antes de enviar, a rotina confere de novo: pessoa desativada ou aviso desligado vira `cancelada`. Com `AVISOS_EMAIL_ATIVO=false` (padrão) nada sai: registra `simulado`. | **Pronto (sem tela: o e-mail não tem tela; o link é testado no navegador, linha abaixo).** `portal-avisos.test.ts` ("the e-mail": um por aviso e só para o solicitante, nenhum dado fictício do chamado, número + frase + link, modo simulado, falha e repetição sem o endereço). |
| Link do e-mail (passo 11) | "Link para o portal" | Leva ao **login** (`/entrar?volta=...`), sem token nem sessão. Quem não está logado entra e só então vê o chamado, com a mesma autorização do portal: colega ou outro cliente recebe o mesmo 404. Quem já está logado vai direto ao chamado. `volta` só aceita caminho interno (nada de `//`, `\`, endereço externo ou caractere de controle). | **Pronto.** `portal-avisos.test.ts` ("the link only leads to the login"), `volta.test.ts` (o filtro), `portal-avisos.spec.ts` (sem sessão pede login e leva ao chamado; outra empresa cai na tela de não encontrado; já logado vai direto; `volta` perigoso cai no início; o logout rápido continua passando). |
| Preferências de aviso (passo 11) | "A pessoa escolhe quais avisos recebe por e-mail" | Dois interruptores por e-mail, ligados por padrão: mudança de status e resposta da equipe. O sino não se desliga. Convite, recuperação de senha e novo dispositivo **não consultam** as preferências e não podem ser desligados. Cada pessoa lê e muda só a própria linha (RLS). | **Pronto, com uma ressalva.** `portal-avisos.test.ts` ("e-mail preferences": padrão, só as duas chaves, status desligado, resposta desligada, desligar depois de gerado, desativado, equipe 403 e anônimo 401), `portal-avisos.isolamento.test.ts` (linha de cada um, no banco e pela API), `portal-avisos.spec.ts` (desliga, salva, recarrega). **Ressalva:** se duas trocas rápidas acontecerem e a primeira falhar, a tela pode mostrar o estado errado até recarregar (sem efeito no que o servidor guardou). |
| Convite, recuperação de senha e novo dispositivo continuam iguais (passo 11) | (condição do David) | O texto de cada um é o da etapa 1, sem nada novo; não dependem das preferências nem do interruptor dos avisos. Não existe e-mail de desativação de conta (não foi criado). | **Pronto (sem tela nova).** `emails-acesso.test.ts` (texto exato dos quatro modelos; recuperação e convite chegam com tudo desligado; o código de login, usuários e do envio não lê as preferências). |
| Sem envio de WhatsApp (passo 10, resposta do David) | "Antes disso, nenhum envio de WhatsApp pode existir no código" | O consentimento é só guardado. Um teste varre o código da API e os pacotes atrás de cliente, endereço ou canal de WhatsApp. | **Pronto (sem tela: é uma proibição).** `whatsapp-sem-envio.test.ts`. |
| Telas em celular (passo 11) | Critério 24 (manual, capturas em 360 px e 390 px) | Sino aberto e o bloco "Avisos por e-mail", sem rolagem horizontal (o painel do sino cabe em 360 px). | **Parcial (as telas do passo 11).** Capturas em `docs/capturas/etapa-4-passo-11/` e `portal-avisos.spec.ts` (rolagem com o sino aberto, celular e desktop). |

## Objetivo

Permitir que o cliente acesse o portal com a própria conta, abra chamados, acompanhe o andamento, envie anexos, confirme ou reabra a solução e veja as próprias máquinas, sempre limitado aos dados da sua empresa e das unidades que a equipe liberou. Ao final, um cliente faz tudo o que precisa sem ligar para a loja, e nenhum dado de outro cliente, nem de outra unidade não liberada, aparece em nenhuma tela, API ou arquivo.

## Escopo

### Incluído
- Portal do cliente com as telas de início, meus chamados, detalhe do chamado, minhas máquinas, unidade e contatos, notificações e página de contato de emergência.
- Abertura de chamado pelo cliente, com urgência escolhida por ele.
- Acompanhamento com linguagem de cliente (tradução dos status internos).
- Comentários do cliente nos chamados.
- Confirmação da solução e "O problema continua", com reabertura pelo cliente.
- Anexos (imagens e PDF) com remoção de metadados, verificação de malware e links temporários.
- Gestão de contatos do próprio cliente pelo gestor do cliente: convidar e desativar colegas.
- Notificações por e-mail e avisos dentro do portal.
- Portal instalável como aplicativo (PWA), sem notificações push nesta etapa.
- Solicitação de cópia e de exclusão de dados (LGPD), com registro.
- Painel "Acessos" do cliente, com as ações dos próprios usuários.

### Fora de escopo
- Abertura de chamado por e-mail (entrada por resposta de e-mail). Depende de decisão de provedor, veja as pendências.
- Envio de WhatsApp. Nesta etapa, só o consentimento é guardado, para a etapa seguinte.
- Notificações push no celular. Dependem de decisão e de chaves próprias, veja as pendências.
- Pesquisa de satisfação, base de conhecimento e painel do gestor da loja (etapa 6).
- Pagamentos, cobrança e saldo de horas.

## Decisões desta etapa

- **Quem vê o quê dentro do cliente.** Proposta, a confirmar pelo David:
  - Usuário comum vê somente os chamados que ele abriu.
  - Gestor do cliente vê todos os chamados das unidades que ele pode ver.
  - Ver chamados de colegas não é padrão, para não expor a rotina de outros setores, principalmente em escritórios de advocacia e hospitais.
- **Gestor do cliente.** É um vínculo em `usuario_cliente` (`e_gestor_do_cliente = true`), não um perfil novo. Ele ganha a permissão `gerenciar_equipe_cliente`, que vale somente para o próprio cliente. Ele convida e desativa colegas do próprio cliente, mas não cria perfis de equipe, não altera unidades e não vê dados de outro cliente.
- **Unidades.** O cliente só vê chamados, máquinas e anexos das unidades liberadas pela equipe em `usuario_cliente_unidades`. Chamado de uma unidade não liberada não aparece, mesmo para o gestor do cliente.
- **Urgência escolhida pelo cliente.** O formulário explica cada nível com um exemplo curto. Crítico avisa o gestor e o técnico pelo Telegram na hora. A escolha inicial é mantida como declarada; quem confirma é a equipe.
- **Prazo de primeiro atendimento visível ao cliente.** A tela de confirmação mostra o prazo do site da loja: 1h, 4h, 8h ou 24h, conforme a urgência escolhida.
- **Abertura de chamado e formulário.** O cliente não escolhe a máquina obrigatoriamente. Se o usuário tiver uma única máquina liberada, ela vem preenchida.
- **Rascunho do formulário.** Fica salvo no próprio aparelho do cliente, para não perder texto se a conexão cair. O rascunho é apagado ao enviar o chamado, ao sair da conta e após 24 horas.
- **Anexos.** Limites propostos, a confirmar: 10 MB por arquivo e 25 MB por chamado, com no máximo 5 arquivos por chamado.
- **Solicitações de LGPD.** O cliente não exclui dados sozinho. O portal registra a solicitação, que é atendida pela equipe com registro. A exclusão respeita os prazos de retenção de `docs/retencao.md`.
- **Consentimento de WhatsApp.** O cliente pode marcar o aceite na tela de contato. Nesta etapa, o aceite é guardado com data, sem enviar nenhuma mensagem.

## Requisitos detalhados

### Acesso e contas
- Acesso só por convite, conforme a etapa 1. O cliente não cria conta sozinho.
- O gestor do cliente convida colegas pela tela "Minha equipe", com perfil de cliente e vínculo às unidades liberadas. Ele não pode convidar com perfil de equipe da loja.
- Desativar um colega revoga as sessões dele no mesmo instante, conforme a etapa 1.
- Login com e-mail e senha, com autenticação em dois fatores opcional para o cliente.
- Sessão de cliente: 2 horas de inatividade e 7 dias de duração máxima, conforme a etapa 1.

### Banco de dados
- Crie as tabelas: `solicitacoes_lgpd` (`id`, `cliente_id`, `usuario_id`, `tipo` com `copia` ou `exclusao`, `status`, `criada_em`, `concluida_em`, `observacoes_internas`).
- Acrescente em `usuarios`, para contas de cliente: `consentimento_whatsapp_em` (nulo quando não há aceite).
- Acrescente em `chamado_anexos`: `status_verificacao` com `pendente`, `aprovado` ou `bloqueado`, e `motivo_bloqueio`.
- Permissão nova: `gerenciar_equipe_cliente`, vinculada somente ao vínculo de gestor do cliente.
- Políticas de RLS atualizadas para que o usuário de cliente só enxergue linhas do próprio `cliente_id` e das unidades liberadas.
- `solicitacoes_lgpd` e as ações de auditoria novas são somente de inserção para o papel da aplicação, exceto o status da solicitação, que é atualizado pela equipe com registro.
- Comentários internos continuam filtrados no banco, conforme a etapa 3.

### Tela inicial
- Três blocos, nesta ordem:
  - **Precisa da sua ação:** chamados resolvidos aguardando confirmação e chamados aguardando resposta do cliente.
  - **Em andamento:** chamados com técnico atribuído, mostrando o nome do técnico.
  - **Botão "Abrir chamado"** fixo na parte inferior da tela no celular.
- Sem chamados, a tela mostra "Nenhum chamado em aberto", e não uma tela vazia.

### Status para o cliente
Os status internos são traduzidos. O cliente nunca vê os nomes técnicos.

| Interno | O que o cliente vê |
|---|---|
| `aberto` | Recebido, aguardando atendimento |
| `em_atendimento` | Sendo atendido por [nome do técnico] |
| `aguardando_cliente` | Precisamos de uma resposta sua (em destaque) |
| `aguardando_peca` | Aguardando peça |
| `visita_agendada` | Visita marcada para [data e hora] |
| `resolvido` | Resolvido. Confirme se está funcionando |
| `fechado` | Encerrado |

### Abertura de chamado pelo cliente
- Campos, nesta ordem:
  1. **Máquina** (opcional, com busca entre as máquinas liberadas). Preenchida se houver só uma.
  2. **Urgência**, com as quatro opções e um exemplo em cada uma:
     - Crítico: a operação parou, por exemplo a rede ou o servidor está fora do ar e ninguém consegue trabalhar.
     - Alto: um setor parado ou com problema grave e sem alternativa.
     - Normal: rotina do dia a dia, como lentidão, impressora ou configuração.
     - Baixo: sem urgência, como instalação de programa, dúvida ou ajuste simples.
  3. **Título curto**, com limite de 80 caracteres. Exemplo: "Sem internet no financeiro".
  4. **Categoria**, opcional: internet, impressora, computador lento, sistema, e-mail, outros.
  5. **Descrição**, com campo livre e incentivo a dizer quando começou e o que já tentou.
  6. **Anexos**, opcionais.
  7. **Contato para retorno**, preenchido com os dados da conta, com opção de outro telefone ou ramal.
- Ao enviar, o cliente recebe a confirmação com o número do chamado e o prazo de primeiro atendimento da urgência escolhida.
- Chamado crítico gera aviso imediato no Telegram, com o conteúdo permitido pela etapa 3.
- Limite de 20 chamados por hora por usuário, para evitar envio em excesso por erro ou abuso.
- Validação de todos os campos na API, não só na tela.

### Detalhe do chamado
- Linha do tempo com cada mudança de status, em linguagem de cliente, com data e hora.
- Descrição original e anexos enviados.
- Conversa: campo para comentar. Cada comentário do cliente gera um comentário visível para a equipe.
- Comentários internos da equipe nunca aparecem.
- Quando estiver resolvido: resumo da solução e dois botões, "Confirmar" e "O problema continua".
- Ao confirmar, o chamado fecha com registro.
- Ao clicar em "O problema continua", o chamado volta para `em_atendimento` com o mesmo técnico, se estiver dentro de 7 dias corridos do fechamento. Depois disso, o chamado é reaberto como novo e vinculado ao anterior. Em todos os casos, a reabertura pede uma breve descrição do que continua acontecendo.
- O prazo para confirmar aparece na tela, com a contagem de dias úteis restantes.

### Anexos
- Tipos permitidos: JPEG, PNG, WEBP e PDF. O tipo é verificado pelo conteúdo do arquivo, e não só pela extensão.
- Limites: 10 MB por arquivo, 25 MB por chamado e 5 arquivos por chamado.
- Remoção de metadados antes de salvar:
  - Imagens: remover EXIF, incluindo localização GPS, data de captura, modelo do aparelho e miniaturas embutidas.
  - PDF: remover metadados de autor, programa de criação e campos de formulário que não forem necessários.
- Verificação de malware antes de liberar o arquivo. Enquanto o arquivo estiver `pendente`, ele não pode ser baixado por ninguém, nem pelo cliente que enviou.
- Arquivo `bloqueado` fica indisponível para o cliente e aparece para a equipe com o motivo.
- Armazenamento em serviço compatível com S3, com nome do objeto gerado aleatoriamente (UUID), nunca com o nome original do arquivo.
- Download por link temporário, com validade de 5 minutos. Cada requisição de download confere a sessão, o `cliente_id`, a unidade e o chamado. Um link copiado para outra pessoa não funciona depois de expirar.
- Respostas de download com `Content-Disposition: attachment` e `X-Content-Type-Options: nosniff`.
- Nome original do arquivo é mostrado apenas na interface, sem interferir no armazenamento.

### Comentários e notificações
- O cliente recebe notificação por e-mail quando o chamado muda de status ou quando a equipe responde. O e-mail não traz a descrição do problema, somente um resumo curto e o link para o portal.
- Avisos dentro do portal, ao entrar, com as mudanças desde o último acesso.
- Para mensagens enviadas pelo e-mail, o texto é em português claro, sem códigos técnicos.
- Notificação por WhatsApp não é enviada nesta etapa, mesmo que o cliente tenha dado o aceite.

### Minhas máquinas
- Lista das máquinas liberadas ao usuário, com nome, setor, status simples (online ou offline) e data do último chamado.
- Ficha com dados básicos e histórico de chamados daquela máquina.
- Não mostra dados técnicos detalhados, ID do AnyDesk, sessões remotas, nem máquinas de outras unidades não liberadas.
- O status "online ou offline" só aparece quando o agente existir (etapa 5). Até lá, aparece "não informado".

### Minha unidade e contatos
- Dados da empresa, unidades liberadas e setores.
- Lista de pessoas autorizadas a abrir chamados, com o perfil de cada uma.
- Aceite de WhatsApp com a data em que foi dado e a opção de retirar o aceite a qualquer momento.

### Contato de emergência
- Página pública, sem login, com o telefone e o WhatsApp da loja e o horário de atendimento.
- Orientação para usar essa página quando a internet da empresa estiver fora, com a sugestão de usar os dados móveis do celular para abrir o chamado pelo portal, se possível.
- Não exibe nenhum dado de cliente.

### Solicitações de cópia e exclusão (LGPD)
- Tela "Meus dados" com duas opções: solicitar cópia dos dados e solicitar exclusão.
- Cada solicitação gera registro em `solicitacoes_lgpd` e aviso para o admin.
- A equipe atende a solicitação manualmente nesta etapa, com registro do que foi entregue ou excluído.
- Exclusão respeita os prazos de retenção e registra o motivo quando algum dado precisar ser mantido.
- A cópia de dados é um arquivo gerado a partir dos dados do próprio cliente, com chamados, máquinas e contatos, sem dados de outros clientes e sem informações internas da loja.

### Painel "Acessos"
- Visível somente para o gestor do cliente.
- Lista as ações dos usuários do próprio cliente: login, login em dispositivo novo, abertura de chamado, comentário, confirmação, reabertura e download de anexo.
- Não mostra ações internas da equipe da loja.

### Visões e permissões
- Usuário de cliente acessa somente o portal do próprio cliente.
- Gestor do cliente acessa o portal, a tela "Minha equipe" e o painel "Acessos".
- Nenhum usuário de cliente vê ID do AnyDesk, sessões remotas, histórico interno de máquina ou comentário interno.

### Interface e acessibilidade
- Contraste adequado, fonte legível em telas pequenas, botões com área de toque generosa.
- Mensagens de erro em português claro, por exemplo "Não foi possível enviar. Verifique sua conexão e tente de novo".
- Formulário que funciona com conexão lenta: carregamento leve, com indicação de envio em andamento e rascunho salvo.
- Todas as telas funcionam em celular, sem rolagem horizontal.
- Portal instalável como aplicativo (PWA), com ícone e tela inicial. Sem notificações push nesta etapa.
- Estados de carregamento, vazio e erro em todas as telas.
- Modo claro e escuro, com os tokens de `docs/design.md`.

## Critérios de aceite

Todos precisam passar por teste automatizado, exceto os itens marcados como manual.

1. Um usuário de cliente não lista, acessa nem baixa chamados, anexos ou máquinas de outro cliente, nem pelo ID, nem pela URL, nem pelo link de download.
2. Um usuário de cliente não vê chamados, máquinas ou anexos de unidade não liberada, mesmo sendo do mesmo cliente.
3. Um usuário comum vê somente os chamados que abriu. O gestor do cliente vê os chamados das unidades liberadas a ele.
4. Comentário interno nunca aparece na API do cliente, nem na resposta de detalhe do chamado.
5. Nenhum campo com ID do AnyDesk, sessão remota ou histórico interno de máquina aparece na API do cliente.
6. Um arquivo enviado com GPS no EXIF é salvo sem a localização, verificado pela leitura do arquivo armazenado.
7. Um arquivo com extensão de imagem mas conteúdo de outro tipo é recusado.
8. Um arquivo acima de 10 MB é recusado, e um chamado acima de 25 MB é recusado.
9. Um arquivo `pendente` não pode ser baixado por ninguém. Após aprovação pelo scanner, pode ser baixado pelo usuário autorizado.
10. Um arquivo que o scanner bloqueia fica indisponível para o cliente, com o motivo visível para a equipe. O teste usa um scanner falso com um arquivo de teste de bloqueio conhecido.
11. Um link de download expira em 5 minutos, e um link copiado por outro usuário não funciona.
12. O nome original do arquivo não aparece no caminho de armazenamento.
13. O gestor do cliente convida um colega com perfil de cliente, e não consegue convidar com perfil de equipe da loja.
14. Desativar um colega revoga as sessões dele imediatamente, mesmo com token válido.
15. Chamado aberto por cliente com urgência crítica gera aviso no Telegram sem a descrição, testado com o cliente falso.
16. "O problema continua" dentro de 7 dias reabre com o mesmo técnico. Após 7 dias, cria chamado novo vinculado ao anterior.
17. Confirmação da solução fecha o chamado com registro.
18. A tela de confirmação mostra o prazo de primeiro atendimento correspondente à urgência escolhida.
19. Um usuário de cliente com 20 chamados na última hora não consegue abrir o vigésimo primeiro.
20. Uma solicitação de exclusão gera registro e aviso para o admin, sem excluir nada automaticamente.
21. A cópia de dados gerada não contém dados de outros clientes nem informações internas da loja.
22. A página de contato de emergência funciona sem login e não exibe nenhum dado de cliente.
23. O aceite de WhatsApp é guardado com data, e pode ser retirado. Nenhuma mensagem de WhatsApp é enviada nesta etapa.
24. Todas as telas funcionam em celular, sem rolagem horizontal. (manual, com capturas de tela em 360 px e 390 px)
25. O formulário de abertura mantém o rascunho após queda de conexão, e apaga o rascunho ao enviar, ao sair da conta e após 24 horas. (manual, com teste de conexão lenta)
26. Nenhum arquivo versionado, log ou resposta de erro contém dado de cliente de teste além dos fictícios. (manual, verificação do repositório e dos logs)

## Entregáveis

- Migrações das tabelas e colunas novas, com RLS atualizada.
- Testes de isolamento para anexos, chamados, máquinas e solicitações de LGPD, no banco e na API.
- Scanner falso para os testes, com arquivos de teste de aprovação e bloqueio.
- Testes de remoção de metadados, de tipo de arquivo e de limite de tamanho.
- Modelos de e-mail em português, sem descrição de chamado.
- Portal instalável (PWA), com manifesto e ícones.
- `docs/etapa-4.md` com decisões tomadas, limites aprovados e pendências.
- Glossário atualizado com `solicitacoes_lgpd`, o consentimento de WhatsApp, o status de verificação de anexos e a permissão `gerenciar_equipe_cliente`.
- README atualizado com a configuração do armazenamento e do scanner, sem valores reais.

## Ordem sugerida

1. Ajuste do glossário, das permissões e das políticas de RLS para o usuário de cliente.
2. Migrações de `solicitacoes_lgpd`, `consentimento_whatsapp_em` e campos de anexo, com testes de isolamento.
3. Testes de isolamento de anexos e de unidades antes de qualquer tela.
4. Pipeline de anexos com remoção de metadados, verificação de tipo e scanner falso, com testes.
5. Armazenamento e links temporários, com testes de expiração e de uso indevido.
6. Gestão de equipe pelo gestor do cliente, com testes de limite de perfil.
7. Tela inicial, lista de chamados e detalhe, com tradução de status.
8. Abertura de chamado, com validação na API, limite de envio e rascunho.
9. Comentários do cliente, confirmação e "O problema continua".
10. Minhas máquinas, unidade e contatos, e aceite de WhatsApp.
11. Notificações por e-mail e avisos no portal.
12. Página de contato de emergência e PWA.
13. Solicitações de LGPD e painel "Acessos".
14. Suíte completa, critérios de aceite e documentação.

## Pendências

- **Scanner de malware (aberta):** escolher a ferramenta real (por exemplo, ClamAV rodando no próprio servidor) e onde ela roda. Decidido em 2026-10-16: a etapa fecha com o scanner falso e o envio de anexos desligado em todos os ambientes até o scanner real existir.
- **Armazenamento de anexos em produção (aberta):** confirmar o provedor do serviço compatível com S3 e a região em São Paulo, conforme o `CLAUDE.md`. No desenvolvimento, SeaweedFS 4.48 (decidido em 2026-10-17; o MinIO foi descartado).
- **Provedor de e-mail real:** em desenvolvimento, Mailpit. Os avisos ao cliente só saem pelo SMTP com `AVISOS_EMAIL_ATIVO=true` (padrão `false`). A escolha do provedor para produção depende de onde os e-mails ficam armazenados e **precisa da aprovação do David** antes de qualquer envio real.
- **Abertura de chamado por e-mail:** precisa de um provedor com recebimento de e-mail e de uma decisão sobre como responder aos remetentes. Não bloqueia a etapa.
- **Notificações push:** dependem de chaves próprias e de uma decisão sobre instalar o portal e pedir permissão de notificação. Fica para a etapa 6, a não ser que o David decida antes.
- **Visibilidade de chamados dentro do cliente (resolvida em 2026-10-16):** proposta aprovada.
- **Limites de anexo e de envio (resolvida em 2026-10-16):** 10 MB por arquivo, 25 MB por chamado, 5 arquivos e 20 chamados por hora, aprovados.
- **Passo 9: "dias úteis restantes"** para confirmar a solução. No passo 7 o detalhe mostra só a data limite ("Confirme até"); a contagem de dias úteis chega junto com os botões de confirmar e reabrir, o comentário do cliente e o anexo em comentário.
- **Teste no celular real com internet ruim (critério 25): pendente, com o David ou alguém da loja. Sem o registro abaixo a etapa 4 não fecha.** O agente não tem celular nem a internet da loja; o que existe é a versão emulada no Chromium (`portal-abrir.spec.ts`, "criterion 25, emulated"), que só cobre a conexão que cai **antes** de o pedido chegar ao servidor. Roteiro curto:
  1. No celular, entrar no portal (ambiente de homologação) e começar um chamado novo, preenchendo título e descrição. Se o envio de anexos estiver ligado no ambiente de teste, anexar uma imagem pequena; se estiver desligado (é o padrão), anotar "anexo não testado".
  2. Colocar o celular em rede lenta (por exemplo, sinal fraco ou modo de economia de dados) e tocar em "Enviar chamado".
  3. No meio do envio, desligar o Wi-Fi e os dados móveis. Conferir que a tela mostra a mensagem em português, que o texto digitado continua na tela e que o rascunho continua guardado.
  4. Religar a conexão e enviar de novo. Conferir que o chamado chegou **uma única vez** (olhar a lista de chamados, inclusive pela equipe), com o texto completo e, se houve anexo, com o anexo.
  5. Sair da conta e entrar de novo: o rascunho não pode reaparecer.
  - **Aviso honesto sobre o passo 4:** hoje o sistema não tem proteção contra envio duplicado quando a resposta do servidor se perde depois de o chamado já ter sido criado; nesse caso o reenvio cria um segundo chamado. É um risco real do roteiro e está registrado como pergunta ao David (chave de envio única por tentativa).
  - **Registro (preencher):** data: ____ · aparelho e navegador: ____ · quem testou: ____ · rede: ____ · resultado de cada passo: ____ · duplicou? ____ · anexo testado? ____.
- **Feriados 12/10, 02/11, 15/11 e 20/11 (aberta, com regra de saída):** perguntar ao dono ou ao gestor da loja se ela fecha em algum desses dias e cadastrar pela tela o que for fechado. **Se não houver resposta até o fim da etapa 4, a loja segue abrindo nesses dias** (o comportamento atual; a carga inicial de feriados não muda). Registrar aqui quem respondeu e quando.
- **Duas ressalvas do passo 8, a fechar no passo 14 (antes do fim da etapa 4):** (a) teste de navegador do aviso "O envio de arquivos ainda não está disponível" (hoje o servidor de teste do navegador liga o envio; o passo 14 acrescenta uma execução com o envio desligado); (b) teste de navegador da linha "Contato para retorno" na tela da equipe.
- **Pergunta ao David: chave de envio única contra chamado duplicado.** Hoje, se a resposta do servidor se perder depois de o chamado ser criado, o reenvio cria um segundo chamado (o passo 4 do roteiro do celular real pode falhar por isso). Proposta: o formulário gera uma chave por tentativa e o banco recusa duas aberturas com a mesma chave do mesmo usuário, devolvendo o chamado já criado. Muda uma coluna de `chamados` (não é tabela de histórico). Aguardando decisão.
- **E-mail de desativação de conta:** o David listou esse e-mail entre os que não podem ser desligados, mas ele não existe (a pessoa desativada só perde o acesso). Não foi criado. Decidir se deve existir.
- **Texto "Aguardando atendimento":** o David escreveu assim; o sistema mostra "Recebido, aguardando atendimento", como na tabela de status. Confirmar.
- **Passo 10: "Minhas máquinas" pelo portal (resolvida em 2026-10-18).** Rota própria, ficha, resultados clicáveis na busca e teste de visibilidade por unidade pela API. Ver a tabela "Situação atual".
- **Sino do portal (passo 11): resolvida em 2026-10-18.** Ver a tabela "Situação atual".
- **Resposta de LGPD (parcialmente resolvida):** prazo de 15 dias corridos e destinatários (gestor da loja e admins) definidos em 2026-10-16. **Aberta:** confirmar com advogado ou contador o prazo para exclusão antes de entrar em contrato (valor provisório).

## Quando parar

Pare e pergunte ao David se encontrar:
- (Resolvido em 2026-10-16: quem vê os chamados dentro de um cliente.)
- Escolha de scanner, armazenamento, provedor de e-mail ou push.
- Qualquer dado de cliente real em ambiente de teste, ou qualquer envio real de e-mail ou WhatsApp.
- Necessidade de alterar tabelas de histórico já criadas.
- Mudança nos limites de anexo ou de envio.
- Qualquer decisão sobre retenção, exclusão de dados ou aceite de WhatsApp.

## Decisões (registradas durante a etapa)

### 2026-10-16: respostas do David
- **Visibilidade dentro do cliente:** aprovada a proposta. Usuário comum vê só os chamados que abriu; o gestor do cliente vê todos os chamados das unidades liberadas a ele.
- **Limites:** aprovados 10 MB por arquivo, 25 MB por chamado, 5 arquivos por chamado e 20 chamados por hora por usuário.
- **Scanner:** começar só com o scanner falso. Enquanto o scanner real não existir, o envio de anexos fica **desligado por configuração em todos os ambientes, inclusive produção**, para o sistema não aceitar arquivos que nunca seriam liberados. O scanner falso nunca é aceito em produção.
- **Armazenamento:** servidor compatível com S3 no Docker para o desenvolvimento; provedor de produção (região de São Paulo) decidido depois. A aplicação fala só a API S3.
- **Aviso de solicitação de LGPD:** vai para o **gestor da loja (perfil `gestor`) e para os admins**. Nunca para técnicos nem para o gestor do cliente. O gestor responde pela empresa perante os clientes; o admin executa a exportação ou a exclusão.
- **Prazo de LGPD:** 15 dias corridos, configurável. Para a cópia, é o prazo da LGPD para a declaração completa. Para a exclusão, a lei não fixa prazo: o mesmo valor fica como **provisório**, a confirmar com advogado ou contador antes de entrar em contrato.
- **Aceite de WhatsApp:** a data do aceite nunca é apagada. A retirada fica em coluna separada (`consentimento_whatsapp_retirado_em`), para provar quando o cliente aceitou e quando retirou. A auditoria também registra as duas ações.
- **Dependências aprovadas,** com versão fixa e `pnpm audit` limpo: `@fastify/multipart`, `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner` e `sharp`. (Depois, em 2026-10-16/17, o `@aws-sdk/s3-request-presigner` foi descartado, ver achados: não é instalado.) Verificação de tipo e PWA escritos sem pacote novo.
- **`pdf-lib`:** aprovação condicionada à manutenção do projeto (ver achados).
- **Imagem do MinIO:** conferir publicação e licença antes de fixar; se indisponível, usar outro servidor compatível com S3 sem mudar o código (ver achados).

### 2026-10-16: achados durante a implementação
- **`pdf-lib` sem manutenção:** a última versão (1.17.1) é de novembro de 2021 e o pacote não recebe publicação desde 2022. Não será instalado. Os PDFs passam por uma verificação de estrutura escrita no projeto: são recusados, com o motivo registrado, PDFs criptografados, com JavaScript, ações automáticas, arquivos embutidos, formulários ou conteúdo que não dê para inspecionar.
- **MinIO:** o projeto parou de publicar a imagem comunitária em outubro de 2025, entrou em modo de manutenção em dezembro de 2025, teve o repositório arquivado em abril de 2026 e as imagens `minio/minio` saíram do Docker Hub em setembro de 2026. As versões antigas que restam estão congeladas, sem correções de segurança. A licença continua AGPLv3. Será usado outro servidor compatível com S3 no desenvolvimento.
- **Link de download:** para que um link copiado não funcione para outra pessoa (critério 11), o download passa pela API, que confere a sessão a cada pedido, em vez de entregar um link assinado do S3, que funcionaria para qualquer um durante a validade. Com isso, `@aws-sdk/s3-request-presigner` não é necessário e não será instalado.

### 2026-10-17: respostas do David
- **Reabertura ("O problema continua"):** chamado `resolvido` (ainda não fechado) volta para `em_atendimento` com o mesmo técnico. Chamado `fechado` volta para `aberto`, com o mesmo técnico, e só se `fechado_em` tiver menos de 7 dias corridos; depois disso, chamado novo vinculado ao anterior. **O critério 3 da etapa 3 não muda:** `fechado` → `em_atendimento` continua recusado pelo banco. A volta de `fechado` para `aberto` é uma exceção explícita no gatilho `chamados_validar_status` (migração `0012_reabertura.sql`). Detalhe de implementação: um chamado resolvido sem técnico (raro) volta para `aberto`; o banco recusa `em_atendimento` sem técnico e `aberto` com técnico.
- **SeaweedFS aprovado para o desenvolvimento**, com versão fixa, licença conferida e a suíte de anexos rodando contra ele (ver achados).
- **Decisões tomadas pelo agente, aprovadas:** permissão `atender_solicitacoes_lgpd` só para gestor e admin; o gestor do cliente não vê pedidos de LGPD dos colegas; chamado sem unidade só é visível para quem o abriu.
- **Aviso de LGPD:** confirmado no código (`destinatariosSolicitacaoLgpd`) e em teste (`lgpd.test.ts`): gestor da loja e admins ativos, nunca técnicos nem o gestor do cliente.
- **PDF e download:** confirmados a verificação de estrutura do PDF (sem `pdf-lib`) e o download pela API (sem `@aws-sdk/s3-request-presigner`).

### 2026-10-17: achados durante a implementação
- **SeaweedFS 4.48** (`chrislusf/seaweedfs:4.48`, publicada em 28/09/2026). Licença Apache 2.0 conferida no arquivo `LICENSE` do repositório oficial `github.com/seaweedfs/seaweedfs`. Só para desenvolvimento e testes, com a porta presa a `127.0.0.1`.
- **Operações S3 usadas pela aplicação:** `PutObject` e `GetObject` (e `HeadBucket`/`CreateBucket` só no desenvolvimento e nos testes). Todas funcionaram no SeaweedFS sem ajuste na aplicação. O único ajuste foi no Docker: o servidor precisa escutar em todas as interfaces dentro do contêiner (`-ip.bind=0.0.0.0`) para receber a porta publicada.
- **Versões das dependências:** fixadas em versões com pelo menos 15 dias de publicação, por segurança da cadeia de fornecimento: `@fastify/multipart` 10.1.2, `@aws-sdk/client-s3` 3.1146.0 e `sharp` 0.35.5. `pnpm audit` sem vulnerabilidades.
- **Arquivo de teste de vírus:** o scanner falso bloqueia a assinatura de teste EICAR (padrão do setor, inofensiva). Ela é montada em tempo de execução nos testes, para nenhum arquivo versionado conter a assinatura (o antivírus local colocaria o arquivo em quarentena).
- **Verificação depois da limpeza:** o scanner analisa o arquivo já sem metadados, que é exatamente o que será baixado.
- **Envio de anexos desligado:** `ANEXOS_ENVIO_ATIVO=false` é o padrão. A configuração recusa ligar o envio sem scanner, e recusa o scanner falso em produção.

### 2026-10-17: passo 5 (rotas de anexos)
- **Rotas:** `POST /api/chamados/:id/anexos` (um arquivo por pedido), `GET /api/chamados/:id/anexos`, `POST /api/anexos/:id/link` e `GET /api/anexos/baixar/:token`.
- **Link:** assinado com HMAC (`ANEXOS_LINK_SECRET`), vale 5 minutos e carrega o anexo, o usuário e a sessão de login. A sessão do pedido de download precisa ser a mesma. Cada pedido de download confere de novo, no banco (RLS), o cliente, a unidade e o chamado, e que o arquivo está `aprovado`.
- **Erro sem vazamento:** anexo inexistente, de outro cliente, de unidade não liberada, de chamado de colega, pendente, bloqueado, com link vencido, adulterado ou de outra sessão: sempre o mesmo 404. Tentativa em anexo que existe é auditada como `acesso_negado` (`recurso: chamado_anexos`). Sem login: 401.
- **Auditoria nova:** `anexo_recusado` (com o código do motivo, nunca o conteúdo), `anexo_enviado`, `anexo_baixado`.
- **Cliente x equipe:** o cliente vê só "verificando", "disponível" ou "indisponível". O motivo do bloqueio só aparece para a equipe.
- **Logs:** o token do link aparece como `[link]` nos logs de requisição.
- **Compose:** as chaves do S3 são lidas do ambiente do contêiner (`$$` no compose), então não aparecem no comando do contêiner. Todas as portas publicadas estão em `127.0.0.1` (teste automático).
- **Envio desligado:** o passo 5 não liga o envio. `ANEXOS_ENVIO_ATIVO=false` em `.env` e `.env.example`.

### 2026-10-17: passo 6 (equipe do cliente)
- **Rotas:** `GET /api/equipe-cliente` ("Minha equipe"), `POST /api/equipe-cliente/convites`, `POST /api/equipe-cliente/usuarios/:id/desativar`, todas com a permissão `gerenciar_equipe_cliente`; e `PUT /api/usuarios/:id/gestor-do-cliente` para o admin.
- **Sem escalada de perfil:** o corpo do convite não tem campo de perfil. O servidor grava sempre `cliente`. Qualquer chave a mais (como `perfil: "admin"`) é recusada com 400. O banco recusa de novo, de forma independente, convite de gestor do cliente com perfil de equipe (política de RLS), testado para técnico, gestor, admin e técnico com acesso amplo.
- **Unidades:** só as liberadas ao gestor. Unidade não liberada ao gestor, de outro cliente ou inexistente recebe a mesma mensagem. Cliente que o gestor não gerencia recebe o mesmo 404 de cliente inexistente.
- **E-mail que já existe (qualquer lugar: equipe, este cliente, outro cliente):** resposta idêntica (202, mesmo texto) e o mesmo trabalho interno (uma linha de convite, um registro de auditoria, um e-mail). A lista de pendentes não denuncia a diferença. A única diferença é o e-mail, que vai só ao dono do endereço: sem link e sem nome de cliente quando a conta já existe. A conta existente nunca é vinculada ao cliente do gestor, e o convite "morto" não pode ser aceito (o token nunca é entregue).
- **Limite novo, decidido pelo agente:** 20 convites por gestor por hora, para o portal não virar canal de envio de e-mail. O David pode mudar.
- **Desativar:** a função do banco passa a recusar também conta ligada a outro cliente (a desativação é global e um gestor não pode cortar o acesso de outro cliente) e qualquer conta de gestor do cliente. Sessões caem na hora (testado com o cookie ainda válido). Tentativa em usuário que existe é auditada como `acesso_negado` (`recurso: usuarios`); a resposta é sempre o mesmo 404.
- **Lacuna encontrada e fechada:** nada na API marcava alguém como gestor do cliente. Criei `PUT /api/usuarios/:id/gestor-do-cliente`, só com `gerenciar_usuarios` (admin): é a permissão mais restrita que já existe e não exige mudança de política. A permissão `gerenciar_equipe_cliente` continua sem poder ser concedida por perfil nem por concessão individual (testado). **Decisão para o David:** se o gestor da loja também puder designar, é preciso ampliar para `gerenciar_carteira` com uma política nova.
- **Verificação dos testes:** foram quebradas de propósito duas proteções (a resposta que revela e-mail existente e a regra de conta compartilhada) e os testes falharam, como deveriam. Um teste que varre os arquivos versionados atrás da assinatura EICAR estava com a assinatura errada (barra invertida perdida); corrigido e confirmado com um arquivo de controle que o faz falhar.

### 2026-10-17: respostas do David (passo 6 e condições do passo 7)
- **Quem designa o gestor do cliente:** continua só o admin (`gerenciar_usuarios`). É a decisão mais sensível do portal (quem enxerga os dados de um hospital ou escritório de advocacia). Ampliar para `gerenciar_carteira` fica para depois, se a loja sentir falta, com política e testes próprios.
- **Convites:** aprovado o limite de 20 por hora por gestor. Acrescentado um teto de 50 por dia (24 horas corridas) por gestor, testado.
- **Condições do passo 7:** texto de status traduzido pela API e testado com os sete status; só o primeiro nome do técnico; mesma autorização do passo 4, testada separadamente para usuário comum, gestor do cliente e chamado de unidade não liberada por ID; comentário interno em nenhuma resposta (teste obrigatório); sem botões de confirmar e reabrir; capturas em 360 px e 390 px; linhas da tabela só com teste que as prove.

### 2026-10-17: passo 7 (tela inicial, lista e detalhe)
- **Rotas do portal (somente leitura):** `GET /api/portal/inicio`, `GET /api/portal/chamados?encerrados=` e `GET /api/portal/chamados/:id`. Só para usuário de cliente (equipe recebe 403). Telas: `/meus-chamados` (início), `/meus-chamados/todos` (lista) e `/meus-chamados/:id` (detalhe).
- **Sem ações no passo 7, de propósito:** não há "Abrir chamado" (passo 8), nem comentar, anexar, "Confirmar" e "O problema continua" (passo 9). Quem for implementar os próximos passos não deve antecipar nada disso aqui.
- **Resposta já traduzida:** o cliente recebe `statusTexto`; a chave `status` não existe. "Visita marcada para" usa a última visita agendada, no horário de Brasília. O texto "Sendo atendido por Carlos" só vale em atendimento; nos outros status o nome aparece no campo `tecnico`.
- **Privacidade da equipe:** só o primeiro nome do técnico, também nos comentários ("Carlos", com o selo "Equipe"). Comentários do próprio usuário aparecem como "Você".
- **Urgência:** o cliente vê a que ele escolheu (Crítico, Alto, Normal, Baixo). A urgência confirmada pela equipe e os prazos de SLA nunca saem.
- **Linha do tempo:** só os eventos da lista permitida (aberto, mudança de status, resolvido, confirmado, encerrado automaticamente, reaberto, reaberto como novo), com texto próprio. Os dados dos eventos nunca saem como estão.
- **Tela inicial:** "Precisa da sua ação" (resolvidos e aguardando resposta do cliente) e "Em andamento". **Decisão do agente:** "Em andamento" mostra todo chamado aberto que não precisa de ação, com ou sem técnico (a especificação só cita os com técnico, mas sem isso um chamado recém-aberto sumiria da tela). Sem chamados abertos: "Nenhum chamado em aberto".
- **Autorização aplicada duas vezes:** o banco (RLS) e a aplicação (quem abriu, ou gestor do cliente). Chamado sem unidade só para quem abriu.
- **Vazamento achado e fechado:** a rota antiga `/api/chamados/:id`, que o cliente ainda alcançava, devolvia o nome completo do técnico, o status interno e a urgência confirmada. Passou a responder 403 ao cliente (`/api/chamados` também); depois, no fechamento de segurança do passo 8, o cliente passou a receber o mesmo 404 de uma rota inexistente em todas as rotas da equipe. Registrado também em `docs/etapa-3.md`.
- **Busca e sino escondidos do cliente:** a busca global leva a telas da equipe e o sino é da equipe. Isso contraria o texto do CLAUDE.md §9 ("busca global sempre visível"), que foi escrito para a equipe. **Decisão para o David:** o cliente deve ter uma busca própria no portal? Se sim, será uma busca do portal (só chamados dele), numa etapa futura.
- **Telas feitas com o modelo leve (Haiku), revisadas pelo modelo principal:** o código das telas, o teste de navegador e os dados de teste. A autorização das rotas e os testes de isolamento foram escritos e revisados pelo modelo principal, inclusive com mutações (quebrar de propósito o primeiro nome e o texto do status; os testes falharam como deveriam).
- **Dados de teste do navegador:** `apps/web/e2e/seed-portal.ts` (técnico "Carlos Eduardo Silva" e um comentário interno de teste, tudo fictício).

### 2026-10-17: respostas do David (busca, "Em andamento" e fechamento de segurança)
- **Busca e sino do cliente:** o cliente tem busca própria no portal, e o CLAUDE.md §9 ganhou a linha: a busca da barra superior é da equipe. A busca do portal procura só em chamados e máquinas das unidades liberadas, sem comentário interno, AnyDesk nem sessão, e um resultado de outro cliente é idêntico a um inexistente. O sino do portal mostra só as notificações do próprio cliente (por exemplo, mudança de status); a equipe não tem sino no portal. **Decisão do agente:** o sino é implementado no passo 11, junto com a origem dos avisos; um sino sem avisos para mostrar não teria o que testar.
- **"Em andamento":** aprovado, com a regra de que cada chamado aparece em um único bloco, "Precisa da sua ação" primeiro. Chamado novo sem técnico fica em "Em andamento". O David escreveu o texto como "Aguardando atendimento"; mantive o da tabela de status da especificação, "Recebido, aguardando atendimento", que contém o mesmo sentido. **Se o David preferir o texto curto, é uma troca de uma linha em `statusParaCliente`.**
- **Fechamento de segurança antes do passo 8:** o cliente é bloqueado por padrão em toda rota (veja a tabela), e a resposta de bloqueio é igual à de uma rota inexistente (404), para o cliente não descobrir como o lado da equipe é organizado. A verificação roda antes da validação. Testes: percorrem todas as rotas como cliente e como gestor do cliente, e a lista de rotas abertas ao cliente é conferida exatamente (abrir uma rota ao cliente exige alterar o teste, que é a revisão obrigatória).
- **Expediente no portal:** a tela do passo 8 não precisa de rota de expediente. O prazo mostrado (1h, 4h, 8h, 24h) é fixo, do site da loja, e vem na resposta da abertura. O horário de atendimento fica para a página pública de emergência (passo 12), com rota pública própria.
- **Testes lentos:** o CLAUDE.md ganhou a linha de que nunca se desliga nem se pula teste para acelerar; no dia a dia usa-se `pnpm test:rapido` (tudo, menos o teste que percorre todas as rotas), e a suíte completa roda antes de cada commit.

### 2026-10-17: passo 8 (abrir chamado)
- **Rotas:** `GET /api/portal/formulario-chamado` (unidades, máquinas só com nome e setor, categorias, conta e a situação dos anexos), `POST /api/portal/chamados` e `GET /api/portal/busca`.
- **Unidade e máquina:** a máquina implica a unidade e o setor; sem máquina, vale a unidade escolhida, ou a única liberada. O cliente nunca informa cliente, solicitante, status, responsável nem urgência confirmada (campos desconhecidos são recusados). O chamado nasce no nome do usuário.
- **Dado novo em `chamados`:** `contato_retorno` (texto de até 60 caracteres: telefone ou ramal). Não é tabela de histórico. O cliente só o define na abertura; o gatilho o congela na confirmação e na reabertura.
- **Funções do banco novas:** `app_politica_sla`, `app_horarios_expediente` e `app_feriados` (leitura estreita, para o prazo). Sem mudança em políticas de RLS.
- **Categorias:** seis categorias globais (Internet, Impressora, Computador lento, Sistema, E-mail, Outros), cadastradas pela rotina de referências.
- **Limites de texto do cliente:** título 80, descrição 5.000, contato 60, repetidos pelo banco. O gatilho do cliente também ganhou a recusa de qualquer campo interno na abertura.
- **Rascunho:** veja a tabela. Decisão sobre a regra das 24 horas: conta do primeiro salvamento e não é prorrogada por edições. Se o rascunho expirou e o usuário continua digitando, o texto novo abre uma janela nova (ele está na tela, não é texto antigo esquecido no aparelho).
- **Anexos na abertura:** o formulário envia um arquivo por pedido depois de criar o chamado; um arquivo que falha não desfaz o chamado e o cliente é avisado. O envio continua **desligado** no servidor real; só o servidor de teste do navegador o liga (com o scanner falso). A tela de detalhe lista os anexos ("Em verificação", "Disponível" ou "Indisponível") e só oferece "Baixar" quando disponível; nunca mostra o motivo de bloqueio.
- **Busca de máquinas:** o resultado mostra nome, unidade e setor, sem link até o passo 10 ("Minhas máquinas").
- **Feito com o modelo leve (Haiku), revisado pelo modelo principal:** as telas, o rascunho e os testes de navegador. Na revisão achei e corrigi: (1) as 24 horas do rascunho reiniciavam a cada salvamento, e havia um teste que garantia esse comportamento errado; (2) o rascunho podia ser recriado depois do "Sair" se o cliente digitasse e saísse em menos de 500 ms; (3) o redirecionamento "como se a sessão tivesse expirado" durante o logout; (4) um teste do botão fixo dependia da velocidade da máquina. A API, os testes de isolamento e a migração são do modelo principal, com mutações (campos extras, limite de título, bloqueio por padrão).

### 2026-10-17: respostas do David (fim do passo 8) e regras do passo 9, escritas antes de implementar
- **Texto "Aguardando atendimento":** mantido "Recebido, aguardando atendimento", o da especificação. Se a loja quiser outro, muda-se uma linha de `statusParaCliente` e a alteração é registrada neste documento.
- **Teste manual do rascunho com conexão lenta (critério 25):** o David pediu que fosse feito pelo agente com celular e internet ruim. **Correção (passo 9):** o agente não tem celular real; ficou a versão emulada, automatizada, e a experiência real pendente para uma pessoa. Veja "Pendências".
- **Sino do portal:** passo 11.
- **Duas linhas com ressalva do passo 8:** não bloqueiam o passo 9, mas **devem ser fechadas antes do fim da etapa 4**: o teste de navegador do aviso "envio indisponível" (hoje o servidor de teste liga o envio) e o da linha "Contato para retorno" na tela da equipe. Entram no **passo 14** (suíte completa e critérios de aceite), com o servidor de teste do navegador em dois modos (envio ligado e desligado). Veja "Pendências".

**Regras do passo 9 (decididas antes de implementar, porque confirmar um chamado altera o registro de uma unidade):**
1. **Quem confirma, reabre e comenta:** o usuário que abriu o chamado e o gestor do cliente, desde que a unidade do chamado esteja liberada a ele. É a mesma regra de visibilidade do passo 4: quem não vê o chamado não age nele. Chamado sem unidade: só quem o abriu. Usuário comum não age no chamado de colega.
2. **Confirmar:** só chamado `resolvido`. Fecha com registro (evento `confirmado`, auditoria `chamado_confirmado`). Enquanto o chamado estiver `resolvido` a confirmação é aceita, inclusive no último minuto do prazo (a rotina de cada minuto fecha logo depois). Depois do fechamento automático, confirmar é recusado (409), não 404, porque o chamado é do usuário.
3. **"O problema continua"** (descrição breve obrigatória, mínimo 10 letras): `resolvido` volta para `em_atendimento` com o mesmo técnico (sem técnico, para `aberto`); `fechado` há menos de 7 dias corridos volta para `aberto` com o mesmo técnico; `fechado` há 7 dias ou mais gera um **chamado novo vinculado ao anterior**, aberto em nome de quem clicou, na mesma unidade, máquina e urgência declarada. A regra dos 7 dias é do banco; os três caminhos têm teste na API.
4. **Comentários do cliente:** texto de 1 a 2.000 caracteres, sempre públicos, sem edição e sem exclusão (como os da equipe), só em chamado que não esteja `fechado`. Limite de **60 por hora por usuário**, conferido no banco. O texto é guardado como veio e **escapado na exibição**; um teste de navegador posta tags HTML e um script e confere que nada é executado.
5. **Notificações:** comentário do cliente e reabertura geram aviso **no painel** do responsável (ou dos gestores da loja, se não houver responsável), como na etapa 3. **Nenhum evento do passo 9 envia Telegram**, inclusive o chamado novo criado por reabertura depois de 7 dias; há teste explícito. Confirmar não gera aviso.
6. **Prazo de confirmação na tela:** os dias úteis restantes são calculados **no servidor**, pelo mesmo calendário de expediente e feriados da etapa 3 (1 dia útil = 8 horas de expediente), e a tela só mostra o resultado. Testado com um chamado resolvido numa sexta à tarde e outro perto de um feriado fechado.
7. **Isolamento:** confirmar, reabrir ou comentar em chamado de colega, de outra unidade, de outro cliente ou inexistente responde o mesmo 404.
8. **Pergunta para o David (não implementada):** hoje, se o cliente responde a um chamado em "Precisamos de uma resposta sua" (`aguardando_cliente`), o status **não muda sozinho**: a pausa do SLA continua até a equipe reagir ao aviso do painel. Mudar sozinho para `em_atendimento` seria mais natural para o cliente, mas altera o comportamento do SLA e do status, então não faço sem a sua decisão.

### 2026-10-17: passo 9 (comentar, confirmar e "O problema continua")
- **Regras:** as escritas antes de implementar (seção anterior) foram seguidas sem mudança.
- **Rotas:** `POST /api/portal/chamados/:id/comentarios`, `/confirmar` e `/reabrir`, todas só para usuário de cliente (equipe recebe 403). O detalhe do chamado passou a trazer `acoes`, `diasUteisRestantes`, `prazoConfirmacaoTexto`, `origem` e `continuacoes`.
- **Banco (migração `0016`):** gatilho que confere os comentários do cliente (1 a 2.000 caracteres, nunca em chamado fechado, 60 por hora, com trava por usuário para não haver corrida) e o gatilho do cliente no chamado, que agora também congela `prazo_primeiro_atendimento`. A tabela de comentários continua somente de inserção; nada mudou na estrutura dela.
- **Reabertura e prazo:** o relógio de resolução recomeça na reabertura (as pausas anteriores não contam), então o cliente consegue recalcular o prazo com as funções estreitas de leitura (política, expediente e feriados), sem ler pausas, que só a equipe lê.
- **A descrição de "O problema continua"** vai para o evento de reabertura (para a equipe) e também como mensagem pública na conversa ("O problema continua: ..."), para quem atende ler no lugar de sempre.
- **Chamado novo depois de 7 dias:** abre em nome de quem clicou. Se o gestor do cliente reabrir um chamado de um colega, o chamado novo será visível para o gestor, não para o colega (que não vê chamados de outros). Chamado antigo sem unidade não pode ser continuado pelo portal (mensagem pede para abrir um novo). Reabertura por esse caminho também respeita o limite de 20 chamados por hora.
- **Telegram:** como decidido, nada do passo 9 vai ao grupo. Consequência a ter em mente: um chamado novo criado por reabertura, mesmo de urgência crítica, não alerta o grupo (aparece no painel e na fila).
- **Comentário em chamado resolvido:** permitido (não reabre nem muda status). Em chamado fechado: recusado, com a orientação de usar "O problema continua".
- **Pergunta ao David (não implementada):** responder a um chamado em "Precisamos de uma resposta sua" não muda o status, e a pausa do SLA continua até a equipe reagir. Decidir se responder deve voltar o chamado para atendimento sozinho.
- **Observação ao David (não alterada): feriados nacionais.** A carga inicial da etapa 3 (decisão do David) tem 6 feriados. Ficam de fora 12/10 (Nossa Senhora Aparecida), 02/11 (Finados), 15/11 (Proclamação da República) e 20/11 (Dia da Consciência Negra, feriado nacional desde a Lei 14.759/2023). Isso afeta todos os prazos em outubro e novembro. A equipe pode cadastrá-los pela tela (`gerenciar_configuracoes`), ou o David autoriza ampliar a carga inicial.
- **Revisão do trabalho do modelo leve (Haiku) neste passo:** o código da tela e dos testes de navegador. O agente foi interrompido por um erro de autenticação da sessão dele; terminei a verificação. Nenhum ponto de injeção de HTML na tela (`dangerouslySetInnerHTML`, `innerHTML` e markdown: zero). Os testes de navegador de cada projeto (celular e desktop) usam chamados próprios, para não dependerem da ordem.
- **Mutações feitas pelo modelo principal nas regras de maior risco:** confirmar sem checar o status, reabrir sempre para `aberto` e aviso do comentário saindo como "chamado novo" (que iria ao Telegram). Os testes falharam em cada uma, como deveriam. (Na primeira rodada a segunda não foi aplicada por diferença de formatação do texto; foi refeita e detectada.)
- **Portões de revisão que acusaram, como esperado:** a lista de rotas abertas ao cliente (3 rotas novas) e a lista de chaves permitidas nas respostas do portal (campos novos do detalhe). Os dois foram atualizados depois de revisar cada item.

### 2026-10-18: respostas do David (fim do passo 9) e regras do passo 10, escritas antes de implementar
1. **Resposta do cliente em "Precisamos de uma resposta sua" (`aguardando_cliente`):** o status **não muda sozinho**. Se a resposta tirasse o chamado da pausa, o cliente passaria a controlar o relógio do SLA. Em vez disso, a fila da equipe e a tela do chamado mostram o marcador **"Cliente respondeu"**, e a pausa só termina quando alguém da equipe age. O marcador **não é gravado no chamado**: é calculado, e vale enquanto o último comentário público de um usuário de cliente for mais novo do que a última ação da equipe no chamado (resposta pública, mudança de status, assumir ou atribuir; nota interna não conta). Teste: a resposta do cliente gera o marcador, não muda o status, não fecha a pausa e não altera o prazo do SLA; uma ação da equipe apaga o marcador.
2. **Feriados nacionais:** a carga inicial **não é ampliada** (decisão da etapa 3: a loja fecha só em seis feriados). Se a loja fechar em 12/10, 02/11, 15/11 ou 20/11, cadastra-se pela tela; se abrir nesses dias, nada muda. **Pergunta ao David:** a loja fecha em algum desses dias?
3. **Chamado novo depois de 7 dias (muda a regra do passo 9):**
   - Nasce em nome de quem clicou (o banco exige que o solicitante seja o próprio usuário) e fica visível **também para o solicitante original** de todo o encadeamento, além do gestor do cliente. Se o gestor reabrir o chamado de um colega, o colega acompanha o problema dele. Testadas as duas visões, e um colega sem relação continua sem ver nada (404). Quem enxerga o chamado novo também pode comentar e confirmar nele, pela mesma regra de visibilidade.
   - **Telegram:** o chamado novo é um chamado novo. Ele dispara o aviso no grupo como qualquer chamado (crítico gera o aviso de crítico), com o mesmo conteúdo permitido (número, cliente, urgência, título e link; nunca a descrição). A regra "nada vai ao Telegram" continua valendo para **comentários e reaberturas de chamado existente** (ruído). A regra 5 do passo 9 fica assim corrigida.
4. **Regras do passo 10:**
   - **Minhas máquinas:** rota própria do portal. Mostra nome, setor, unidade, data do último chamado e o status "Não informado" até a etapa 5. **Nunca** mostra IP, série, patrimônio, usuário atual nem ID do AnyDesk. Máquina de unidade não liberada, de outro cliente ou inexistente responde o mesmo 404. A ficha mostra os chamados daquela máquina que o usuário pode ver.
   - **Unidade e contatos:** o cliente vê os dados da empresa, as unidades liberadas a ele e os setores delas, e as pessoas que abrem chamados nessas unidades com o perfil de cada uma. Decisão do agente sobre privacidade: o **e-mail** dessas pessoas só aparece para o gestor do cliente; usuário comum vê nome e perfil. Quem altera unidades é a equipe da loja; quem altera contatos é o gestor do cliente, pela tela "Minha equipe".
   - **Correção sobre a tela "Minha equipe":** no passo 6 foi feita e testada só a **API**; a **tela não existia**. Ela é criada no passo 10 (convidar, lista, convites pendentes e desativar), usando a API já testada.
   - **Aceite de WhatsApp:** guarda a data do aceite; a retirada preenche `consentimento_whatsapp_retirado_em` sem apagar a data do aceite; os dois vão para a auditoria; **nenhuma mensagem é enviada** (não existe envio de WhatsApp no sistema).
   - **Pendência fora do agente:** a experiência real no celular com a internet ruim da loja é do David ou de alguém da loja e precisa estar feita antes do fim da etapa 4.

### 2026-10-18: passo 10 (máquinas, empresa, WhatsApp, marcador e visibilidade da continuação)
- **Regras:** as escritas antes de implementar (seção anterior) foram seguidas. As linhas novas da tabela "Situação atual" citam o teste que prova cada uma.
- **Banco (migração `0017`):** `app_solicitantes_da_cadeia` (recursiva) e `app_chamado_visivel_cliente` com o solicitante original da cadeia; as políticas `chamados_ler` e `chamados_cliente_confirmar` foram recriadas. Nenhuma tabela de histórico mudou.
- **Rotas novas do portal (todas só para cliente):** `GET /api/portal/maquinas`, `GET /api/portal/maquinas/:id`, `GET /api/portal/empresa`, `GET /api/portal/whatsapp`, `POST /api/portal/whatsapp/aceitar` e `/retirar`. A lista exata de rotas abertas ao cliente foi revista e atualizada (24 rotas).
- **Aceite de WhatsApp, decisão a registrar:** aceitar de novo depois de uma retirada começa um consentimento novo (data nova e retirada limpa), como já estava no glossário. A retirada em si nunca apaga a data do aceite, e a auditoria guarda cada passo (`consentimento_whatsapp_dado` e `consentimento_whatsapp_retirado`), então o histórico completo existe. Se o David preferir guardar cada consentimento em uma tabela própria, é uma mudança de modelo de dados (a decidir).
- **Mutações feitas pelo modelo principal:** e-mail para todos, retirada que apaga o aceite, aceite que sobrescreve a data, retirada sem auditoria, marcador que ignora mudança de status ou resposta pública da equipe, chamado novo fora do Telegram, crítico enviado como normal e visibilidade da cadeia removida: todas detectadas pelos testes. Duas sobreviveram, e as duas são equivalentes, não falhas: (1) tirar o filtro "comentário público" do marcador, porque o banco só deixa o cliente escrever comentário público; (2) tirar o filtro de chamados do escopo da aplicação na ficha da máquina, porque o RLS já limita ao solicitante ou ao gestor (a aplicação é a segunda camada e o teste do banco prova a primeira).
- **Revisão do trabalho do modelo leve (Haiku):** telas, menu do portal, selo "Cliente respondeu", dados de teste e testes de navegador. Conferido: nenhuma injeção de HTML (`dangerouslySetInnerHTML` e `innerHTML`: zero); as telas só mostram campos devolvidos pela API (os testes procuram os segredos de teste no texto das telas); o convite mostra sempre a mesma mensagem. Dois ajustes meus em testes e um comentário do código (tipos e regra de reaceite).
- **Resultado da verificação:** lint e tipos limpos; 45 testes compartilhados, 17 da web, 519 da API (inclui isolamento) e 111 de navegador (11 só sob demanda), todos passando.

### 2026-10-18: respostas do David (fim do passo 10) e regras do passo 11, escritas antes de implementar
**Respostas do passo 10 (aprovado):**
1. **Aceite de WhatsApp depois de retirar: fica como está, sem tabela própria.** A regra: o campo do cadastro mostra só a situação atual (o que o sistema precisa para decidir se pode contatar) e a **auditoria guarda o histórico completo** de aceites e retiradas, com data e quem fez. A decisão de criar uma tabela por consentimento (mais correta juridicamente) fica para a etapa em que o WhatsApp começar a enviar. **Antes disso, nenhum envio de WhatsApp pode existir no código.** Um teste varre o código da API atrás de clientes de WhatsApp (endereços, pacotes e canal) e falha se aparecer um.
2. **Feriados 12/10, 02/11, 15/11 e 20/11:** perguntar ao dono ou ao gestor da loja; cadastrar pela tela o que for fechado; sem resposta até o fim da etapa 4, a loja segue abrindo. Registrado nas pendências.
3. **Celular real com internet ruim:** continua com o David ou alguém da loja; roteiro e quadro de registro nas pendências. Sem o registro, a etapa não fecha.
4. **E-mail das pessoas só para o gestor do cliente:** confirmado (e-mail de colega é dado pessoal de terceiro).
5. **Mutações que sobreviveram:** aceitas como equivalentes, e o motivo fica no documento (seção do passo 10).
6. **Regra de conclusão, a partir do passo 11:** nenhuma função é marcada como concluída enquanto não tiver **tela e teste de navegador** (a regra que a tela "Minha equipe" mostrou que faltava). Na tabela "Situação atual", uma linha só vira "Pronto" com os dois; só a API é "Parcial".

**Regras do passo 11 (condições do David + decisões do agente), escritas antes de implementar:**
- **O que gera aviso ao cliente (só dois fatos, feitos pela equipe):** (a) mudança de status do chamado, inclusive o fechamento automático; (b) resposta **pública** da equipe. **Não geram aviso:** nota interna, mudança de urgência, atribuição, sessão remota, visita registrada sem mudança de status e qualquer ação do próprio cliente (comentar, confirmar, reabrir).
- **Quem recebe (decisão do agente):** o solicitante do chamado e, no chamado criado por "O problema continua" depois de 7 dias, também os solicitantes originais do encadeamento (os mesmos que o enxergam). Só usuário de cliente ativo e com a unidade ainda liberada (chamado sem unidade: só quem abriu). **O gestor do cliente não recebe aviso de chamado de colega** (ele vê no portal; evita ruído). O David pode mudar.
- **Onde nasce (decisão do agente):** no banco, por gatilho em `chamado_eventos`, para que nenhum caminho escape (rotas da equipe e a rotina de fechamento automático). O gatilho cria o aviso do sino e, se a preferência permitir, o aviso de e-mail. A tabela de eventos continua somente de inserção.
- **Sino do portal:** canal `painel`, só avisos do próprio usuário (RLS e API). A contagem de não lidos sai da mesma lista e só conta chamado que o usuário ainda enxerga. Teste com dois clientes.
- **E-mail:** canal `email`, entregue pela rotina de cada minuto (não na requisição), com repetição como o Telegram. O texto tem **só o número do chamado, uma frase fixa sobre o que mudou e o link**. **Nunca** a descrição, comentário, anexo, nome de anexo, nome do técnico nem o título do chamado (decisão do agente: o título também é texto livre do cliente e e-mail é um meio menos seguro). Teste com um chamado cheio de dados fictícios: nenhum aparece.
- **Link do e-mail:** `/entrar?volta=/meus-chamados/<id>`. Não carrega token nem sessão. Quem não está logado entra e só então vê o chamado, com a mesma regra de autorização do portal (outro cliente ou colega recebe o mesmo 404). A tela de login só aceita `volta` que seja caminho interno.
- **Preferências:** dois interruptores por e-mail, ligados por padrão: "Mudança de status" e "Resposta da equipe". O sino não se desliga. **Convite, recuperação de senha, aviso de novo dispositivo e desativação de conta são e-mails de acesso e segurança: não passam pelas preferências e não podem ser desligados** (teste com tudo desligado). Observação: hoje **não existe** e-mail de desativação de conta (a pessoa perde o acesso na hora); não foi criado um novo.
- **Convite e recuperação de senha (etapa 1):** um teste com o texto atual de cada um (convite, convite para quem já tem conta, recuperação, novo dispositivo) prova que continuam iguais e que não expõem nada novo.
- **Envio real:** continua no Mailpit em desenvolvimento. Os avisos só saem pelo SMTP quando `AVISOS_EMAIL_ATIVO=true` (padrão `false`; desligado, a rotina "simula" e registra `simulado`). Nenhum e-mail real sai sem aprovação do David (CLAUDE.md §11).
- **Modelos:** o modelo leve faz os textos e as telas; a regra de quem recebe e a autorização do link ficam com o modelo principal, com revisão.

### 2026-10-18: passo 11 (avisos ao cliente: sino, e-mail e preferências)
- **Regras:** as escritas antes de implementar (seção anterior) foram seguidas. A tabela "Situação atual" tem uma linha por regra, com o teste de API e o teste de navegador que a provam (a regra de conclusão do David); onde não há tela (o e-mail, os modelos de acesso, a proibição de WhatsApp), a linha diz isso.
- **Banco (migração `0018`):** tabela `preferencias_aviso` (RLS: cada pessoa a própria linha), coluna `notificacoes.detalhe` (código do novo status), valor `cancelada` em `status_notificacao`, permissão por coluna (o aplicativo só atualiza `lida_em` em `notificacoes`) e o gatilho `chamado_avisar_cliente` em `chamado_eventos`. A tabela de eventos continua somente de inserção.
- **Rotas novas do portal:** `GET /api/portal/avisos`, `POST /api/portal/avisos/lidas`, `POST /api/portal/avisos/:id/lida`, `GET` e `PUT /api/portal/preferencias-aviso`. A lista de rotas abertas ao cliente foi revista (29 rotas).
- **Um teste antigo mudou, com motivo:** em `portal-acoes.test.ts` ("Telegram in step 9") a conferência dos canais agora aceita `painel` e `email`, porque os dados do teste mudam o status pelo banco (como o sistema), o que avisa o cliente. O que o teste prova (nada para o grupo do Telegram) continua igual.
- **Mutações feitas pelo modelo principal:** 12 no gatilho, na permissão por coluna, no RLS das preferências e na rotina (cliente que se avisa, nota interna que avisa, todos da empresa avisados, encadeamento removido, preferência ignorada, unidade sem conferir, desativado avisado, qualquer coluna atualizável, preferências legíveis por todos, preferência sem conferir no envio, link direto ao chamado, modo simulado que envia): **todas detectadas**. **Duas sobreviveram e são equivalentes, não falhas:** tirar do código da API o filtro "aviso do próprio usuário" e a conferência de escopo do chamado no sino, porque o RLS do banco já faz as duas coisas (a aplicação é a segunda camada; os testes de banco provam a primeira).
- **Revisão do trabalho do modelo leve (Haiku):** sino, bloco de preferências, redirecionamento do login e testes de navegador. Conferido: o filtro `caminhoInternoSeguro` (barra invertida, `//`, endereço externo, controle), o redirecionamento do login que não age durante o logout, o sino em botão (não `details`), o painel dentro da tela de 360 px. Limites conhecidos: marcar um aviso como lido ao clicar é "dispara e esquece" (se falhar, continua não lido, sem mensagem); a tela de login consulta a sessão a cada visita.
- **Resultado da verificação:** lint e tipos limpos; 45 testes compartilhados, 33 da web, 562 da API (inclui isolamento) e 123 de navegador (13 só sob demanda), todos passando; `pnpm audit` limpo.
