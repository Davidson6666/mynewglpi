# Contrato de rotas da API

> Vale para qualquer rota nova. O código que garante isto está em `apps/api/src/autorizacao.ts`; os testes, em `apps/api/test/rotas-limite.test.ts`, `acesso-cliente.isolamento.test.ts` e `agente.isolamento.test.ts`. Se este texto e o código divergirem, vale o código e este texto é corrigido.

## 1. Toda rota declara o seu tipo de acesso

Uma rota sem `config.acesso` faz o servidor **não iniciar** (falha fechada). Os tipos:

| Tipo                      | Quem entra                                                                                                       | Como declarar        | Cliente (usuário do portal)    |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------- | -------------------- | ------------------------------ |
| `publico`                 | Qualquer pessoa, sem sessão (login, recuperação de senha, convite, página de emergência, **registro do agente**) | `publico`            | n/a                            |
| `agente`                  | Um agente de coleta: token de máquina + impressão digital, **nunca sessão** (o cookie é ignorado)                | `agente`             | Não entra                      |
| `autenticado`             | Qualquer sessão da **equipe**                                                                                    | `autenticado`        | 404 (igual a rota inexistente) |
| `autenticado` + `cliente` | Qualquer sessão, cliente incluído (estado do login, sair, downloads)                                             | `autenticadoCliente` | Entra                          |
| `permissao`               | Equipe com ao menos uma das permissões                                                                           | `exigir(...)`        | 404                            |
| `permissao` + `cliente`   | Equipe **ou** cliente com a permissão (portal, anexos, equipe do cliente)                                        | `exigirCliente(...)` | Entra                          |

Abrir uma rota ao cliente é sempre um ato explícito (`exigirCliente`, `autenticadoCliente`), e a lista das que estão abertas é conferida por teste (`acesso-cliente.isolamento.test.ts`).

## 2. Todo pedido entra em exatamente uma categoria de contador

Cada categoria tem **o seu próprio contador por endereço**, com o seu próprio limite por minuto. Assim um tipo de tráfego nunca consome a cota de outro: a cota pequena de um agente de máquina não é gasta pela navegação de uma pessoa no mesmo endereço, e a de uma pessoa não é gasta pelo tráfego de agentes.

| Categoria | Entram                                         | Limite (variável, padrão)         | Pensada para                                                                                                   |
| --------- | ---------------------------------------------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `publico` | Tipo `publico`                                 | `LIMITE_PUBLICO_POR_MIN`, 30      | Quem não provou quem é: o limite é baixo, por causa de adivinhação de senha e de código                        |
| `agente`  | Tipo `agente`                                  | `LIMITE_AGENTE_POR_MIN`, 120      | Máquinas (um batimento a cada 5 minutos cada). Considera várias máquinas de um cliente atrás do mesmo endereço |
| `sessao`  | `autenticado` e `permissao` (equipe e cliente) | `LIMITE_AUTENTICADO_POR_MIN`, 600 | Pessoas usando as telas                                                                                        |

**Como escolher para uma rota nova:**

1. Ela exige sessão de pessoa? Use `autenticado`, `autenticadoCliente`, `exigir` ou `exigirCliente`: cai em `sessao`.
2. Quem chama não tem nada ainda (login, registro, página aberta)? É `publico`, e o limite baixo vale. Se a rota é de adivinhação (código, senha), **acrescente também um limite no banco** (como `tentativas_registro` e `tentativas_login`), porque o contador por minuto não impede uma tentativa lenta.
3. Quem chama é uma máquina com token? É `agente`. Não use `publico` para isto.
4. **Um tipo de acesso novo** não compila até ser ligado a uma categoria em `categoriaDeLimite()` (o `switch` é exaustivo). Se nenhuma categoria serve, crie uma nova **e** acrescente-a à tabela acima, à lista `CATEGORIAS_DE_LIMITE` e ao teste.
5. Os limites vêm do `.env` (`.env.example` mostra os padrões). Atrás de um proxy, `TRUST_PROXY` precisa estar certo, senão todos os pedidos parecem vir do mesmo endereço e dividem uma cota só (lembrete em `docs/go-live.md`).

## 3. Respostas de erro

- Cliente em rota de equipe: 404 com a mesma mensagem de rota inexistente (não revela que a rota existe).
- Sem sessão, ou com sessão vencida: 401. Em rota de agente: 401 `Agente não autorizado.`, **a mesma resposta** para token desconhecido, revogado, máquina desativada ou cópia de disco.
- Falta de permissão: 403. Limite excedido: 429 (`Muitas solicitações em pouco tempo. Aguarde um minuto e tente de novo.`).
- A autorização vem **antes** da validação: ninguém descobre detalhes de uma rota pela mensagem de validação.

## 4. Rotas do agente

Contrato completo, com cabeçalhos, corpos e códigos de resposta: `docs/agente-contrato.md`.

**Rotas da equipe sobre o serial divergente (passo 3):** `GET /api/maquinas/serial-divergente` (permissão `ver_maquinas`; só as máquinas ativas da carteira de quem pergunta, para o cartão do painel) e `POST /api/maquinas/:id/agente/serial-confirmar` (permissão `editar_maquinas`; confirma "o serial digitado está certo"; devolve `confirmado: true` ou `false` quando não há o que confirmar). `GET /api/maquinas/:id/agente` passou a trazer `serialDivergente` e `serialConfirmado`. Usuário de cliente: 404; técnico de outro cliente: 404; nenhuma delas aparece no portal.

**Especificações da máquina (2026-10-26):** `GET /api/maquinas/:id/especificacoes` (permissão `ver_maquinas`, só equipe; cliente do portal: 403; técnico de fora da carteira: 404): hardware, sistema e antivírus do último inventário do agente válido, **sem** programas, serviços nem ID do AnyDesk. Não é leitura sensível, então não entra na auditoria a cada abertura; "Ver inventário" e "Mostrar ID" continuam auditados.

**Ações remotas (passo 8):** duas rotas de agente (`GET /api/agente/acoes`, que espera por trabalho, e `POST /api/agente/acoes/:id/resultado`) e três da equipe: `POST` e `GET /api/maquinas/:id/acoes` (pedir, com a permissão `executar_acoes_remotas`; e o histórico, com `ver_maquinas`) e `PUT /api/clientes/:id/acoes-remotas` (ligar e desligar o recurso do cliente, permissão `cadastrar_clientes`). Contrato em `docs/agente-contrato.md`.

**Renomear computador (2026-10-30, migração 0044):** continua nas mesmas rotas de ações remotas, sem rota nova e sem lote. O `POST /api/maquinas/:id/acoes` aceita somente para `acao: "renomear_computador"` o corpo `{ acao, nomeNovo, reiniciarDepois?, atualizarNomeSistema?, prazoSegundos? }`. `nomeNovo` segue `^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?$`, tem 1 a 15 caracteres e não pode ser só número; `prazoSegundos` só vale quando `reiniciarDepois` é verdadeiro (60 a 1800, padrão 300). O histórico devolve `nomeNovo` e `codigoResultado`, sem mensagem do Windows. O agente recusa computador em domínio com `codigo: "dominio"`.

**Desativar máquinas em lote (2026-10-30):** `POST /api/maquinas/desativar-lote` exige `cadastrar_maquinas` e recebe `{ maquinaIds: uuid[1..100] }`, sem repetidos. Cada máquina é desativada na sua própria transação, com uma linha `maquina_desativada` na auditoria; uma já desativada, inexistente ou fora da carteira só aparece como item recusado no resultado e não interrompe as outras. Esta rota não apaga dados: a máquina pode ser reativada depois pela rota individual. Cliente do portal e técnico sem a permissão recebem a recusa normal de rota de equipe.

**Implantação por código do cliente (passo 7):** uma rota de agente (`POST /api/agente/implantar`, sem sessão, com o mesmo limite por endereço dos códigos errados do registro) e seis da equipe, todas com a permissão `cadastrar_maquinas` e dentro da carteira: `GET` e `POST /api/clientes/:id/implantacao` (listar e gerar; o código aparece uma vez), `DELETE /api/implantacao/:id` (revogar), `GET /api/maquinas-pendentes` (a fila de aprovação) e `POST /api/maquinas/:id/aprovar` e `/recusar`. Cliente (portal) e técnico sem a permissão: 403; técnico de outra carteira: 404.

**Portal do computador (2026-10-28, `docs/acesso-pelo-pc.md`):** uma rota de agente (`POST /api/agente/link-pc`: o agente de uma máquina aprovada pede o link que abre o portal dela; no máximo 30 por hora por máquina; o serviço o renova a cada 4 minutos dentro do atalho) e uma rota pública (`POST /api/pc/entrar`: troca o link, que vale 12 minutos, pela sessão curta do computador; o primeiro navegador que o usa pode reabri-lo enquanto ele vale, qualquer outro recebe a mesma resposta de um link desconhecido ou vencido). A equipe tem três rotas na ficha da máquina: `GET /api/maquinas/:id/acesso-pc` (permissão `ver_maquinas`) e `POST /api/maquinas/:id/acesso-pc/desligar` e `/religar` (permissão `editar_maquinas`, só para clientes que a pessoa vê; qualquer outra pessoa recebe "não encontrado"). O computador é um usuário técnico de cliente preso a uma máquina: nas rotas da equipe recebe a mesma recusa de qualquer usuário de cliente, e não aparece em nenhuma lista de pessoas.

**Atualização automática (passo 6):** três rotas de agente (`GET /api/agente/atualizacao`, `GET /api/agente/atualizacao/arquivo` e `POST /api/agente/atualizacao/resultado`; só a credencial do agente, sem sessão; as duas de leitura não expõem `HEAD`) e duas rotas do **administrador** (`GET` e `PUT /api/agente/distribuicao/:plataforma`, permissão `gerenciar_configuracoes`; técnico, gestor e cliente: 403). Publicar uma versão **não** é uma rota: é a ferramenta `pnpm agente:publicar`, que conecta como dono do banco.

**Retenção do inventário (passo 3):** `GET /api/inventario/retencao` (permissão `ver_auditoria`: o gestor e o administrador veem o prazo, que é provisório, o mínimo de 30 dias e as últimas execuções, só com totais) e `POST /api/inventario/retencao` (permissão `gerenciar_configuracoes`, só o administrador: executa a retenção com o prazo da configuração). A execução agendada não tem rota: é a rotina de cada minuto, que chama a função do banco com o papel `glpi_sistema`.

**Arquivo msinfo32 (.nfo) da máquina (2026-10-30, `docs/superpowers/specs/2026-10-30-inventario-ampliado-e-nfo-design.md`):** uma rota de agente, `POST /api/agente/acoes/:id/nfo` (corpo `application/gzip`, até 64 MB compactado; o servidor confere o gzip contando a expansão em fluxo, no máximo 256 MB, e o início do XML do msinfo32; só para uma ação `gerar_nfo` da própria máquina que ainda esteja aberta; responde 201 `{ id }`, 409 se já foi enviado, 404 se a ação não é dele, 422 se a ação não espera arquivo, 503 se o armazenamento não está configurado) e duas da equipe, só com a permissão `baixar_nfo` e só para clientes que a pessoa vê: `GET /api/maquinas/:id/nfo` (lista, sem a chave do objeto) e `GET /api/maquinas/:id/nfo/:nfoId/arquivo` (devolve o `.nfo` descompactado em fluxo como `attachment`, `nosniff`, `no-store`, com nome saneado; grava `nfo_baixado` na auditoria antes de entregar). Quem não tem a permissão recebe 403, o cliente do portal e quem está fora da carteira recebem "não encontrado". A retenção (`NFO_RETENCAO_DIAS`, 90 dias provisórios) apaga o objeto e depois a linha, todo minuto, pelo papel do sistema.

**msinfo32 em lote e lista central (2026-10-30, `docs/superpowers/specs/2026-10-30-msinfo-em-lote-design.md`):** `POST /api/acoes-remotas/lote` (permissão `executar_acoes_remotas`; corpo `{ acao: 'gerar_nfo', maquinaIds: uuid[1..100] }`, sem repetidos; só o arquivo msinfo32 aceita lote) pede a ação em cada máquina pela mesma função do banco da ação individual, cada uma na sua transação, e responde `{ itens: [{ maquinaId, ok, acaoId? , motivo?, texto? }] }`: uma recusa (offline, ação em andamento, sem permissão) não derruba as outras. `GET /api/clientes/:id/nfo` (permissão `baixar_nfo`) lista os arquivos de todas as máquinas do cliente com `maquinaId` e `maquinaNome` (até 500, sem a chave do objeto); o download segue na rota por máquina, que audita.

**Vários arquivos msinfo32 num zip (2026-10-30):** `GET /api/clientes/:id/nfo/zip?ids=a,b,c` (permissão `baixar_nfo`; de 1 a 50 ids de arquivos do cliente, sem repetidos) devolve um `.zip` montado em fluxo, sem biblioteca (cada arquivo é descompactado do gzip guardado e recompactado com deflate; nome dentro do zip: `maquina_AAAA-MM-DD.nfo`, com `_2`, `_3` se repetir). Um id que não é do cliente, ou que não existe, derruba o pedido inteiro (404) sem entregar nem auditar nada; a soma dos arquivos compactados vai até 2 GiB. Cada arquivo do zip grava `nfo_baixado` na auditoria antes de a entrega começar.

**Publicar uma versão do agente pela tela (2026-11-05):** `POST /api/agente/versoes` (só administrador, `gerenciar_configuracoes`; corpo estrito `{ manifesto, assinatura, arquivoBase64 }`, até 64 MB de programa). O servidor confere a assinatura Ed25519 com as chaves de `AGENTE_CHAVES_PUBLICAS`, o tamanho e o SHA-256 **antes** de guardar, e grava pela função `agente_versao_publicar` (migração 0046), que repete a permissão e o hash e escreve `agente_versao_publicada` na auditoria. Responde 201 `{ id, versao }`, 400 (assinatura, manifesto ou arquivo que não confere), 409 (versão já publicada), 503 (chaves não configuradas). Publicar **não** torna a versão a estável.

**Nota da máquina e orçamento de melhoria (2026-11-05, `docs/superpowers/specs/2026-11-05-nota-e-orcamento-design.md`):** `GET /api/maquinas?clienteId=` passa a trazer `nota` e `faixa` em cada máquina (só para a equipe; uma consulta para a lista toda). `GET /api/maquinas/:id/nota` (equipe, `ver_maquinas`) devolve `{ nota: { nota, faixa, motivos[], semInformacao[] } | null, coletadoEm }`. Orçamentos (permissão `fazer_orcamentos`; RLS por cliente e carteira, migração 0047): `POST /api/orcamentos` `{ clienteId, maquinaIds[1..100], validadeDias? }` cria um rascunho com um item por sugestão da nota (201 `{ id }`; 400 se uma máquina não é do cliente); `GET /api/clientes/:id/orcamentos`; `GET /api/orcamentos/:id`; `PUT /api/orcamentos/:id` `{ itens[0..200], observacoes?, validadeDias? }` só em rascunho (409 fora dele), troca os itens e recalcula o total em centavos; `POST /api/orcamentos/:id/status` `{ status }`; `GET /api/orcamentos/:id/pdf` (anexo, `nosniff`, `no-store`; auditado antes de sair; nunca leva IP, usuário, AnyDesk ou serial). Criar, alterar, mudar status e gerar o PDF vão para a auditoria, sem os preços.
