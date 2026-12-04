# Glossário do banco de dados

Nomes de tabelas e colunas em português, snake_case. Este arquivo é a referência única de nomenclatura. Não crie sinônimos.

Convenções gerais, presentes em todas as tabelas:

- `id`: UUID, chave primária.
- `cliente_id`: presente em toda tabela de negócio, usado pelo RLS.
- Datas em `timestamptz`, em UTC.
- Tabelas marcadas como (histórico) são somente de inserção.

## Cadastros

**clientes**: `id`, `codigo_cliente`, `razao_social`, `nome_fantasia`, `cnpj`, `endereco`, `observacoes_internas`, `ativo`. `codigo_cliente` é definido pela loja, único, e é a chave usada nas planilhas de importação (letras maiúsculas, números, `-` e `_`, até 20 caracteres). `cnpj` é opcional, único e validado pelo dígito verificador. Não há `contrato_id`: a relação é `contratos.cliente_id` (etapa 2).

**unidades**: `id`, `cliente_id`, `nome`, `endereco`, `responsavel_local`, `ativo`. Não pode ser desativada com máquinas ativas.

**setores**: `id`, `cliente_id`, `unidade_id`, `nome`, `ativo`. Pertence a uma unidade do mesmo cliente. Não pode ser desativado com máquinas ativas.

**maquinas**: `id`, `cliente_id`, `unidade_id`, `setor_id`, `nome`, `patrimonio`, `serial`, `usuario_atual`, `sistema_operacional`, `ip_interno`, `anydesk_id`, `status_agente`, `ultimo_contato_em`, `campos_coletados`, `serial_coletado`, `serial_confirmado_digitado`, `serial_confirmado_coletado`, `serial_confirmado_em`, `serial_confirmado_por_id`, `garantia_ate`, `nota_fiscal`, `modo_acesso_padrao`, `ativo`. Unidade e setor do mesmo cliente (e o setor da mesma unidade), garantido por chave estrangeira composta. `patrimonio` e `serial` são únicos dentro do cliente. Campos operacionais (editáveis com `editar_maquinas`): `usuario_atual`, `anydesk_id`, `sistema_operacional`, `ip_interno`, `setor_id`, `modo_acesso_padrao` e tags. Os demais exigem `cadastrar_maquinas`. `status_agente`, `ultimo_contato_em` e `campos_coletados` são somente leitura para a aplicação: só as funções do agente os escrevem (etapa 5). `campos_coletados` lista os campos cujo valor atual veio do agente (`serial`, `usuario_atual`, `sistema_operacional`, `ip_interno`, `anydesk_id`); uma edição manual de um deles o tira da lista. `anydesk_id` nunca é exibido para usuários de cliente. **Serial divergente (etapa 5, passo 3):** `serial_coletado` é o último serial que o agente informou (nunca substitui o digitado); `serial_confirmado_*` guardam o par (digitado, coletado) que a equipe confirmou com "o serial digitado está certo", quando e por quem. Há divergência quando os dois seriais diferem (sem contar maiúsculas nem espaços nas pontas; serial vazio nunca diverge) e o par não foi confirmado; a regra é a função `serial_divergente` (IMMUTABLE). Os campos `serial_coletado` e `serial_confirmado_*` são somente leitura para a aplicação; a confirmação só entra pela função `maquina_confirmar_serial` (com a marca própria dela), e nenhum usuário de cliente os vê.

**tags**: `id`, `cliente_id`, `nome`, `ativo`. Nome único por cliente, sem diferenciar maiúsculas.

**maquina_tags**: `maquina_id`, `tag_id`, `cliente_id`. Tag e máquina do mesmo cliente, garantido por chave estrangeira composta.

**maquina_pessoas**: `id`, `cliente_id`, `maquina_id`, `nome`, `setor`, `usuario_id`, `informado_por` (`instalador` ou `equipe`), `criado_em`, `ligado_por_id`, `ligado_em`. Quem usa cada computador (etapa 5, passo 9): o instalador informa até 5 nomes enquanto a máquina aguarda aprovação; a equipe acrescenta, liga um nome a uma conta do portal (`usuario_id`) e remove. Máquina e cliente do mesmo cliente por chave estrangeira composta; a conta ligada tem de ser de um usuário **ativo do mesmo cliente** (gatilho), no máximo 10 nomes por máquina, e a mesma conta só uma vez por máquina. **Não é tabela de histórico** (a equipe corrige e remove). Um usuário de cliente lê **só as linhas ligadas à própria conta**, nunca os nomes dos outros; só a equipe com `cadastrar_maquinas` escreve (o instalador, só pela função `agente_informar_pessoas`).

**contratos**: `id`, `cliente_id`, `tipo`, `horas_incluidas`, `inicio`, `fim`, `ativo`. Só cadastro na etapa 2.

## Usuários e acesso

**usuarios**: `id`, `nome`, `email`, `senha_hash`, `tipo`, `ativo`, `mfa_ativo`, `mfa_segredo`, `ultimo_login_em`, `criado_em`, `consentimento_whatsapp_em`, `consentimento_whatsapp_retirado_em`. `email` é único e guardado em minúsculas. `mfa_segredo` é criptografado (AES-256-GCM, chave em variável de ambiente). As colunas de consentimento existem só para contas de cliente (etapa 4): `consentimento_whatsapp_em` é a data do último aceite e nunca é apagada; `consentimento_whatsapp_retirado_em` é preenchida quando o aceite é retirado (nula enquanto o aceite vale). Um novo aceite atualiza a data do aceite e limpa a retirada; o histórico completo fica na auditoria. Nenhuma mensagem de WhatsApp é enviada na etapa 4.

**perfis**: `id`, `codigo`, `nome`. `codigo` é a chave estável usada no código; `nome` é o texto exibido.

**permissoes**: `id`, `codigo`. Lista fixa definida no código.

**perfil_permissoes**: `perfil_id`, `permissao_id`.

**usuario_perfis**: `usuario_id`, `perfil_id`. Um usuário pode ter vários perfis.

**usuario_permissoes**: `usuario_id`, `permissao_id`, `concedida`. `concedida = true` soma à permissão do perfil; `concedida = false` remove e vence a do perfil.

**usuario_carteira**: `usuario_id`, `cliente_id`.

**usuario_cliente**: `usuario_id`, `cliente_id`, `e_gestor_do_cliente`. `e_gestor_do_cliente = true` dá a permissão `gerenciar_equipe_cliente`, válida só para esse cliente (etapa 4). Não é perfil: só o admin da loja marca ou desmarca (`PUT /api/usuarios/:id/gestor-do-cliente`, permissão `gerenciar_usuarios`), com registro na auditoria (`permissoes_alteradas`). O gestor do cliente não pode desativar outro gestor, a si mesmo nem uma conta ligada a outro cliente.

**usuario_cliente_unidades**: `usuario_id`, `cliente_id`, `unidade_id`. Vínculo explícito de unidades permitidas. Populado a partir da etapa 2.

**convites**: `id`, `email`, `cliente_id`, `perfil_id`, `criado_por_id`, `token_hash`, `criado_em`, `expira_em`, `usado_em`, `unidade_ids`. `cliente_id` nulo para convites da equipe. `unidade_ids` (lista de UUIDs, etapa 4): unidades liberadas ao convidado, copiadas para `usuario_cliente_unidades` quando o convite é aceito. Convite feito pelo gestor do cliente só pode usar o perfil `cliente` e unidades liberadas ao próprio gestor.

**sessoes_login**: `id`, `usuario_id`, `token_hash`, `dispositivo`, `ip`, `criada_em`, `ultima_atividade_em`, `expira_em`, `revogada_em`. `dispositivo` é o hash do identificador do dispositivo (cookie próprio), usado para detectar dispositivo novo.

**redefinicoes_senha**: `id`, `usuario_id`, `token_hash`, `criada_em`, `expira_em`, `usado_em`. Link de uso único.

**tentativas_login**: `id`, `email`, `ip`, `ocorrida_em`. Só falhas. Registros com mais de 30 dias são apagados por rotina.

## Máquinas e agente

**agentes** (etapa 5, passo 1): `id`, `maquina_id`, `cliente_id`, `token_hash`, `impressao_hash`, `versao`, `registrado_em`, `revogado_em`, `motivo_revogacao` (`equipe`, `clone` ou `substituido`), `revogado_por_id`. Um agente ativo por máquina. A aplicação só lê, e **nunca** `token_hash` nem `impressao_hash` (permissão por coluna). Quem escreve são as funções `agente_registrar`, `agente_revogar` e a que identifica o token. Invisível para usuários de cliente.

**codigos_registro** (etapa 5, passo 1): `id`, `maquina_id`, `cliente_id`, `codigo_hash`, `gerado_por_id`, `criado_em`, `expira_em` (24 horas depois de gerado), `usado_em`, `revogado_em`. Um código aberto por máquina (um novo revoga o anterior). O código aparece uma única vez, na tela; só o hash é guardado e a aplicação não lê nem o hash.

**tentativas_registro** (etapa 5, passo 1): `id`, `ip`, `ocorrida_em`. Só códigos errados, para limitar adivinhação (5 por endereço em 15 minutos). Apagadas depois de 1 dia pela própria função de registro. Sem nenhuma permissão para a aplicação.

**eventos_maquina** (histórico): `id`, `maquina_id`, `cliente_id`, `autor_id`, `tipo`, `dados_anteriores`, `dados_novos`, `ocorrido_em`. Gerado por gatilho no banco. Invisível para usuários de cliente. Os valores de ID do AnyDesk guardados aqui nunca saem em exportação, relatório ou log.

**Arquivos do agente no Windows** (etapa 5, passo 2): em `C:\ProgramData\Cybertec\Agente\`, com permissão só para SYSTEM, administradores e o serviço: `config.json` (só o endereço `https://` do servidor), `token.dpapi` (o token protegido com DPAPI na conta do serviço; nunca em texto puro), `estado.json` (situação do agente, último batimento, resultado do último registro e a marca de parada depois de um 401; nada secreto) e `agente.log` (códigos de evento, sem segredos; gira em 1 MiB). O programa fica em `C:\Program Files\Cybertec\Agente\agente.exe` (só administradores gravam). Situações em `estado.json`: `aguardando_registro`, `ativo`, `parado`, `token_ilegivel`.

**ambiente_do_banco** (etapa 5, passo 3): uma linha (`chave = ambiente`, `valor` = `producao` ou `teste`). Diz de que ambiente é o banco; só o dono escreve, e `glpi_app` e `glpi_sistema` não têm nenhum privilégio nela. Padrão `producao`; o preparo dos testes a marca como `teste`. Lida por `inventario_retencao` para recusar prazo de retenção menor que 30 dias fora de um banco de teste; sem a linha o banco conta como produção.

**inventario_snapshot** (histórico, etapa 5, passo 1): `id`, `maquina_id`, `cliente_id`, `agente_id`, `chave_envio`, `dados` (JSON no formato de `docs/agente-contrato.md`, até 512 KB, só as chaves aprovadas), `dados_hash` (da parte estável), `coletado_em`, `recebido_em`. Somente inserção; **a única forma de remover uma linha é a função `inventario_retencao`** (ver `docs/retencao.md`), que mantém o snapshot mais recente de cada máquina; `(agente_id, chave_envio)` é único, então reenviar não duplica. Um inventário idêntico ao último não é guardado de novo. Invisível para usuários de cliente. Contém dado pessoal do funcionário do cliente (a conta do usuário atual): ver `docs/retencao.md`.

## Chamados

**chamados**: `id`, `numero`, `cliente_id`, `unidade_id`, `setor_id`, `maquina_id`, `solicitante_id`, `solicitante_nome`, `titulo`, `descricao`, `urgencia_declarada`, `urgencia_confirmada`, `categoria_id`, `status`, `responsavel_id`, `aberto_em`, `primeiro_atendimento_em`, `prazo_primeiro_atendimento`, `prazo_resolucao`, `resolvido_em`, `prazo_confirmacao`, `fechado_em`, `resumo_solucao`, `reaberturas`, `chamado_origem_id`, `contato_retorno`, `chave_envio`. `chave_envio` (uuid, opcional, etapa 4, passo 12): uma chave por tentativa de abrir o chamado pelo portal, gerada pelo formulário quando a pessoa começa a preencher; índice único parcial por cliente, solicitante e chave; reenviar com a mesma chave devolve o chamado já criado, e o cliente não consegue mudá-la depois. `numero` é sequencial por cliente, gerado no banco, sem lacunas. Unidade, setor, máquina, solicitante e chamado de origem são do mesmo cliente (chave composta). `solicitante_id` é opcional (quem pediu pode não ter conta); `solicitante_nome` guarda o nome informado. `prazo_resolucao` é nulo enquanto o chamado está em pausa. Número exibido: `codigo_cliente-numero`.

**categorias**: `id`, `cliente_id`, `nome`. `cliente_id` nulo para categorias globais.

**chamado_eventos** (histórico): `id`, `chamado_id`, `cliente_id`, `tipo`, `autor_id`, `dados`, `criado_em`. `autor_id` nulo quando a ação é do sistema (rotinas automáticas).

**chamado_comentarios**: `id`, `chamado_id`, `cliente_id`, `autor_id`, `texto`, `interno`, `criado_em`. Sem edição. Comentário interno nunca é visível para usuário de cliente (RLS).

**chamado_anexos**: `id`, `chamado_id`, `cliente_id`, `enviado_por_id`, `nome_original`, `arquivo_storage_key`, `tipo_mime`, `tamanho`, `status_verificacao`, `motivo_bloqueio`, `metadados_removidos_em`, `verificado_em`, `criado_em`. (Etapa 4.) `arquivo_storage_key` é um UUID gerado pelo sistema, nunca o nome original. `nome_original` só aparece na interface. `tipo_mime` vem do conteúdo do arquivo, não da extensão. Nasce `pendente`; só a rotina de verificação muda para `aprovado` ou `bloqueado` (a aplicação não altera nem apaga anexos). `motivo_bloqueio` só é preenchido quando bloqueado e nunca é mostrado ao cliente. Limites por chamado (quantidade e tamanho total) garantidos pelo banco.

**sessoes_remotas** (histórico): `id`, `chamado_id`, `maquina_id`, `tecnico_id`, `cliente_id`, `modo`, `pessoa_aceitou_nome`, `iniciada_em`, `encerrada_em`, `resultado`, `confirmada_pelo_agente`. Somente inserção, com uma única exceção garantida por gatilho: o encerramento, que muda `resultado` de `tentativa` para o valor final e preenche `encerrada_em` uma vez. `confirmada_pelo_agente` é sempre falso até a etapa 5. Invisível para usuários de cliente.

**visitas**: `id`, `chamado_id`, `cliente_id`, `tecnico_id`, `agendada_para`, `saida_em`, `chegada_em`, `retorno_em`, `observacoes`.

**pausas**: `id`, `chamado_id`, `cliente_id`, `motivo`, `inicio`, `fim`. Abertas e fechadas por gatilho na mudança de status. Nunca apagadas.

**pesquisas_satisfacao**: `id`, `chamado_id`, `nota`, `comentario`, `criada_em`. (Etapa 6.)

**Cliente respondeu** (marcador, não é coluna): calculado, nunca gravado. Vale enquanto o último comentário público de um usuário de cliente for mais novo do que a última ação da equipe no chamado (resposta pública, mudança de status, assumir ou atribuir; nota interna não conta). Aparece só para a equipe (fila e tela do chamado) e não muda status, pausa nem SLA (etapa 4).

## SLA e notificações

**politicas_sla**: `id`, `cliente_id`, `urgencia`, `prazo_resposta_min`, `prazo_resolucao_min`, `resolucao_contagem`, `alerta_percentual`, `escalar_sem_responsavel_min`. `cliente_id` nulo para a política padrão. Primeiro atendimento sempre em tempo corrido; resolução em `corrido` ou `expediente`. `escalar_sem_responsavel_min` nulo significa escalar ao atingir `alerta_percentual` do primeiro atendimento.

**horarios_expediente**: `id`, `dia_semana`, `inicio`, `fim`, `pausa_inicio`, `pausa_fim`. `dia_semana` de 0 (domingo) a 6 (sábado); sem linha = sem expediente. Horário de Brasília.

**feriados**: `id`, `data`, `descricao`, `tipo`, `horario_inicio`, `horario_fim`. Os horários só são preenchidos para `horario_reduzido`.

**notificacoes**: `id`, `destinatario_id`, `cliente_id`, `canal`, `tipo`, `referencia_id`, `status`, `tentativas`, `proxima_tentativa_em`, `criada_em`, `enviada_em`, `lida_em`, `detalhe`. Fila: `destinatario_id` nulo para o grupo do Telegram. O conteúdo enviado é montado na hora do envio (número, cliente, urgência, título e link), nunca guardado com a descrição. **Avisos ao cliente (etapa 4, passo 11):** um gatilho do banco em `chamado_eventos` grava, para o solicitante (e os solicitantes originais do encadeamento), um aviso `painel` (o sino do portal) e, se a preferência permitir, um aviso `email` pendente. `detalhe` guarda só o código do novo status (`status_alterado`); o texto em português é montado na hora. O aplicativo só pode atualizar `lida_em` (permissão por coluna). Só dois fatos geram aviso ao cliente: mudança de status feita pela equipe ou pelo sistema, e resposta pública da equipe.

**preferencias_aviso** (etapa 4, passos 11 e 12): `usuario_id` (chave), `email_status`, `email_resposta`, `avisos_equipe`, `atualizado_em`. `avisos_equipe` (padrão falso): o gestor do cliente também recebe os avisos dos chamados de colegas das unidades que gerencia; sem efeito para quem não é gestor. Quais avisos por e-mail o usuário de cliente quer (mudança de status; resposta da equipe). Sem linha, tudo ligado. Cada usuário lê e altera só a própria linha (RLS). O sino não tem interruptor. E-mails de convite, de recuperação de senha, de novo dispositivo e de conta desativada **não consultam** esta tabela e não podem ser desligados.

**notificacao_envios** (histórico): `id`, `notificacao_id`, `tentativa`, `sucesso`, `erro`, `ocorrido_em`. Uma linha por tentativa. `erro` guarda só um código (nunca URL, token ou resposta completa).

## Base de conhecimento

**artigos**: `id`, `cliente_id`, `titulo`, `categoria_id`, `visibilidade`, `modelo_equipamento`, `responsavel_id`, `revisado_em`, `chamado_origem_id`.

**artigo_versoes** (histórico): `id`, `artigo_id`, `conteudo`, `autor_id`, `criada_em`.

## Privacidade (LGPD)

**solicitacoes_lgpd**: `id`, `cliente_id`, `usuario_id`, `tipo`, `status`, `criada_em`, `concluida_em`, `observacoes_internas`, `motivo_recusa`, `copia_conteudo`, `copia_gerada_em`, `copia_expira_em`. (Etapa 4, passos 2 e 13.) Criada pelo usuário de cliente, sobre os próprios dados; só a própria pessoa vê os seus pedidos (nem o gestor do cliente vê os de colegas). Estados: `aberta` ("Recebido"), `em_andamento` ("Em análise"), `concluida` ("Concluído") e `recusada` ("Recusado", com `motivo_recusa`, que a pessoa lê; só vale quando há obrigação de retenção). `concluida_em` marca o fim, concluído ou recusado. Um pedido aberto (`aberta` ou `em_andamento`) por pessoa e tipo. A aplicação não apaga linhas e só altera `status`, `observacoes_internas`, `motivo_recusa` e `concluida_em` (a equipe com `atender_solicitacoes_lgpd`); "concluída" só se alcança pelas funções do banco `lgpd_gerar_copia` e `lgpd_executar_exclusao`, e cada alteração vai para a auditoria. `copia_conteudo` guarda a cópia dos dados pessoais da pessoa (só escrita pela função), disponível até `copia_expira_em` (7 dias depois de `copia_gerada_em`) e apagada pela rotina depois disso; as datas ficam como registro. `observacoes_internas` nunca aparece para o cliente. O prazo de resposta é calculado a partir de `criada_em` (15 dias corridos, **provisório**).

## Equipamentos

**equipamentos_emprestimo**: `id`, `cliente_id`, `chamado_id`, `maquina_id` (opcional), `descricao`, `identificacao` (série ou patrimônio, opcional), `entregue_por` (nome da pessoa do cliente que entregou), `recebido_por_id` (quem da equipe recebeu), `entrada_em`, e a saída, **tudo ou nada**: `saida_em`, `devolvido_a` (nome de quem recebeu de volta), `devolvido_por_id` (quem da equipe devolveu), `motivo_da_saida`. Etapa 6, D8: um equipamento de cliente que entra na loja e sai, ligado a um chamado. **Uma linha por equipamento**: a entrada é um `INSERT` (nasce sem saída, e o chamado não pode estar fechado); a saída é o **único `UPDATE`** permitido, uma vez, com a hora do próprio banco; nada mais muda e nada é apagado (nem pelo dono das tabelas). "Saída sem entrada" não existe (não há linha para fechar). Só a equipe lê e escreve (clientes da carteira); o usuário de cliente não tem acesso. Sem saída = "em posse da loja" no painel do gestor.

**artigos**: `id`, `titulo`, `corpo` (texto simples, até 20.000 letras), `categoria_id`, `cliente_id` (nulo = geral), `modelo_equipamento`, `visibilidade` (`interno` ou `publico`), `responsavel_id`, `chamado_origem_id`, `criado_em`, `atualizado_em`, `revisado_em`, `revisado_por_id`, `publicado_em`, `arquivado`. Etapa 6, D5 (base de conhecimento). **Interno** só a equipe lê (os gerais e os dos clientes da carteira); **público** o cliente lê no portal. Um artigo público é sempre **geral**, foi **revisado** por quem tem `publicar_artigos` e **não pode ter** (conferido pelo banco, no título e no texto) nome ou código de cliente, endereço de cliente ou unidade, IP, ID do AnyDesk nem senha; o erro diz só o tipo. Nada é apagado (arquiva-se). Sem revisão há mais de seis meses = "para revisar" (aviso na lista e no painel do gestor).

**artigo_versoes**: `id`, `artigo_id`, `versao`, `titulo`, `corpo`, `autor_id`, `criado_em`. O texto que o artigo tinha **antes** de cada edição; escrita por um gatilho, e **ninguém** altera nem apaga uma versão (somente de inserção). A aplicação só lê.

**maquina_qr**: `maquina_id`, `cliente_id`, `token`, `versao`, `gerado_em`, `gerado_por_id`. O QR code de uma máquina (etapa 6, D7): uma linha por máquina. O `token` (22 letras aleatórias) é o que vai impresso, dentro de `<endereço do sistema>/m/<token>`; **não** é o id da máquina e não leva dado dela. Gerar um código novo troca o `token` (e soma 1 em `versao`): o antigo deixa de achar a máquina. A equipe que edita máquinas gera e troca; quem lê só vê o código de uma máquina que pode ver (carteira da equipe, unidades liberadas do cliente). Cada geração vai à auditoria como `maquina_alterada`, sem o código.

## Auditoria

**auditoria** (histórico): `id`, `usuario_id`, `acao`, `entidade`, `entidade_id`, `cliente_id`, `ip`, `detalhes`, `ocorrido_em`. `detalhes` (jsonb) aceita só as chaves listadas em "Valores controlados"; nunca senha, token ou dado de cliente. **Leitura (etapa 4, passo 14, decisão do David):** só a equipe com `ver_auditoria` lê esta tabela. **Nenhum usuário de cliente a lê, nem o gestor do cliente** (a política `auditoria_gestor_ler` foi removida pela migração `0021`): a regra "o gestor do cliente não vê IP" vale por construção. Quem precisa de dados de auditoria do próprio cliente (o painel "Acessos") passa pela função `portal_acessos()`, que devolve só data, usuário e ação das espécies permitidas, sem IP, sem ações da equipe e sem pedidos de LGPD. Um teste lista as políticas da tabela para que ela não volte por engano.

## Valores controlados

Valores aceitos pelas colunas de tipo enumerado. Devem virar enums no código e no banco.

- `usuarios.tipo`: `equipe`, `cliente`
- `perfis.codigo`: `admin`, `gestor`, `tecnico`, `tecnico_amplo`, `cliente`
- `permissoes.codigo`: `ver_chamados`, `atender_chamados`, `abrir_chamados`, `ver_clientes_carteira`, `ver_todos_clientes`, `ver_maquinas`, `conectar_remoto`, `ver_sessoes_remotas`, `ver_sessoes_remotas_todas`, `ver_relatorios`, `gerenciar_usuarios`, `convidar_usuarios`, `gerenciar_configuracoes`, `ver_auditoria`, `cadastrar_clientes`, `editar_maquinas`, `cadastrar_maquinas`, `importar_cadastros`, `gerenciar_carteira`, `gerenciar_expediente`, `atribuir_chamados`, `gerenciar_equipe_cliente` (só pelo vínculo de gestor do cliente, nunca por perfil ou concessão individual), `atender_solicitacoes_lgpd`
- `auditoria.acao`: `login_sucesso`, `login_falha`, `login_bloqueado`, `logout`, `mfa_ativado`, `convite_criado`, `convite_aceito`, `usuario_desativado`, `usuario_reativado`, `perfis_alterados`, `permissoes_alteradas`, `acesso_redefinido`, `senha_redefinida`, `cliente_criado`, `cliente_alterado`, `cliente_desativado`, `cliente_reativado`, `unidade_criada`, `unidade_alterada`, `unidade_desativada`, `unidade_reativada`, `setor_criado`, `setor_alterado`, `setor_desativado`, `setor_reativado`, `maquina_criada`, `maquina_alterada`, `maquina_desativada`, `maquina_reativada`, `contrato_criado`, `contrato_alterado`, `contrato_desativado`, `contrato_reativado`, `carteira_alterada`, `unidades_usuario_alteradas`, `importacao_realizada`, `dado_sensivel_visualizado`, `acesso_negado`, `feriado_criado`, `feriado_removido`, `expediente_alterado`, `politica_sla_alterada`, `chamado_aberto`, `chamado_comentado`, `chamado_confirmado`, `chamado_reaberto`, `anexo_enviado`, `anexo_baixado`, `solicitacao_lgpd_criada`, `solicitacao_lgpd_atualizada`, `consentimento_whatsapp_dado`, `consentimento_whatsapp_retirado`, `anexo_recusado`, `lgpd_copia_gerada`, `lgpd_copia_baixada`, `lgpd_copia_apagada`, `lgpd_exclusao_executada`, `agente_codigo_gerado`, `agente_codigo_revogado`, `agente_registrado`, `agente_revogado`, `agente_clone_detectado`
- `auditoria.detalhes` (chaves permitidas): `motivo` (login: `credenciais_invalidas`, `usuario_inativo`, `mfa_invalido`, `bloqueio_email`, `bloqueio_ip`; anexo recusado: `anexo_grande_demais`, `anexo_vazio`, `tipo_nao_permitido`, `imagem_invalida`, `pdf_criptografado`, `pdf_javascript`, `pdf_acao_automatica`, `pdf_arquivo_embutido`, `pdf_formulario`, `pdf_nao_inspecionavel`, `pdf_metadados`), `perfis_antes`, `perfis_depois`, `permissoes_antes`, `permissoes_depois`, `dispositivo_novo`, `alteracoes` (lista de `{campo, antes, depois}`; para `anydesk_id` e `observacoes_internas` só `{campo, alterado: true}`), `importacao` (`{tipo, arquivo, linhas_importadas, linhas_com_erro}`), `campo` (dado sensível lido: `anydesk_id`, `historico_maquina`, `sessoes_remotas` ou `inventario_maquina`), `maquina_id`, `chamado_id`, `recurso` (`clientes`, `maquinas`, `chamados`, `chamado_anexos` ou `usuarios`) e `recurso_id` (acesso negado)
- `maquinas.status_agente`: `sem_agente`, `com_agente`. **Online e offline não são gravados:** calculam-se do `ultimo_contato_em` (online até 15 minutos; depois, offline). O portal do cliente mostra "Online", "Offline" ou "Não informado".
- `eventos_maquina.tipo`: `maquina_criada`, `maquina_desativada`, `maquina_reativada`, `troca_usuario`, `troca_anydesk`, `troca_sistema`, `troca_ip`, `troca_hardware`, `instalacao_agente`, `revogacao_agente`, `serial_divergente` (`troca_hardware`, `instalacao_agente`, `revogacao_agente` e `serial_divergente` são escritos pelas funções do agente, sem autor, ou com a pessoa da equipe que revogou; `revogacao_agente` traz o motivo: `equipe`, `clone` ou `substituido`; `serial_divergente` traz os dois seriais e é gravado **uma vez por par de seriais distintos**, nunca a cada coleta)
- `contratos.tipo`: `avulso`, `mensal`, `por_horas`
- `chamados.urgencia_declarada` e `urgencia_confirmada`: `critica`, `alta`, `media`, `baixa`
- `chamados.status`: `aberto`, `em_atendimento`, `aguardando_cliente`, `aguardando_peca`, `visita_agendada`, `resolvido`, `fechado`. Transições: definidas em `packages/shared/src/chamados.ts` e recusadas pelo banco quando inválidas. Reabertura (etapa 4): `resolvido` → `em_atendimento` com o mesmo técnico (ou `aberto` se não houver técnico); `fechado` → `aberto` com o mesmo técnico, só com `fechado_em` de menos de 7 dias corridos (exceção explícita no gatilho). `fechado` → `em_atendimento` é sempre recusado
- `chamado_eventos.tipo`: `aberto`, `status_alterado`, `assumido`, `atribuido`, `urgencia_confirmada`, `urgencia_alterada`, `primeiro_atendimento`, `comentario`, `visita_registrada`, `sessao_iniciada`, `sessao_encerrada`, `modo_acesso_alterado`, `resolvido`, `confirmado`, `fechado_automaticamente`, `reaberto`, `reaberto_como_novo`, `sla_alerta`, `sla_estourado`, `escalonado`, `correcao`
- Nomes na interface para urgência: `critica` = Crítico, `alta` = Alto, `media` = Normal, `baixa` = Baixo
- `pausas.motivo`: `aguardando_cliente`, `aguardando_peca`, `visita_agendada`
- `sessoes_remotas.modo` e `maquinas.modo_acesso_padrao`: `com_confirmacao`, `nao_atendido`
- `sessoes_remotas.resultado`: `tentativa`, `concluida`, `cancelada`, `nao_conectou`
- `artigos.visibilidade`: `interno`, `publico`
- `notificacoes.canal`: `painel`, `telegram`, `email`, `push`, `whatsapp`
- `notificacoes.tipo`: `chamado_novo`, `chamado_critico`, `sla_alerta`, `sla_estourado`, `escalonamento`, `comentario`, `atribuido`, `envio_falhou`, `status_alterado`, `reaberto`, `solicitacao_lgpd`
- `notificacoes.status`: `pendente`, `enviada`, `falhou`, `cancelada` (aviso de e-mail que não saiu porque a pessoa desligou o aviso ou foi desativada antes do envio)
- `politicas_sla.resolucao_contagem`: `corrido`, `expediente`
- `feriados.tipo`: `fechado`, `horario_reduzido`
- `chamado_anexos.status_verificacao`: `pendente`, `aprovado`, `bloqueado`
- `chamado_anexos.tipo_mime`: `image/jpeg`, `image/png`, `image/webp`, `application/pdf`
- `solicitacoes_lgpd.tipo`: `copia`, `exclusao`
- `solicitacoes_lgpd.status`: `aberta`, `em_andamento`, `concluida`, `recusada`

**agente legado** (2026-11-06): o agente separado, só de inventário, para Windows 7 SP1 e Server 2008 R2 (`apps/agente-legado`). Na tela aparece como "Windows antigo" (filtro "Só Windows antigo" na lista de máquinas do cliente e aviso na ficha). Não tem ações remotas, saúde, temperatura nem atalho. **plataforma do agente** (`agentes.plataforma`): `windows-amd64` (agente comum), `windows-legado-amd64` ou `windows-legado-386` (agente legado, 64 ou 32 bits); decide qual atualização o agente recebe.

**papeis_de_parede** (2026-11-06, migração 0056): `id`, `cliente_id`, `sha256`, `tipo` (`image/jpeg` ou `image/png`), `tamanho` (até 5 MB), `conteudo` (a imagem já limpa e reduzida), `criado_por_id`, `criado_em`. Uma imagem por cliente e por soma. A aplicação não escreve (a função `papel_de_parede_guardar` escreve) e não lê o `conteudo`. **acoes_remotas.imagem_id** e **estilo** (só `papel_de_parede_aplicar`; `estilo` é `preencher`, `ajustar`, `esticar`, `lado_a_lado` ou `centralizar`). **papel de parede**: o fundo da área de trabalho de quem está logado; o usuário pode trocar de volta quando quiser.

**ficha do cliente** (2026-11-07, migração 0057): a ficha de papel dentro do sistema, só da equipe. Quatro tabelas, todas com `cliente_id` e isolamento por cliente: **ficha_cliente** (uma por cliente: `inscricao_estadual`, `telefone_principal`, `horario_funcionamento`, `data_cadastro`, `tecnico_responsavel`, `atualizado_em`, `atualizado_por_id`), **ficha_contatos** (`funcao`, `nome`, `email`, `telefone`, `posicao`), **ficha_ativos** (`tipo`: roteador, link de internet, switch, access point, servidor/NAS, nobreak ou outro; `nome`, `marca_modelo`, `ip_acesso`, `usuario`, `senha_cifrada` que a aplicação não lê, `tem_senha`, `observacoes`, `posicao`) e **ficha_campos_extras** (campo livre `rotulo`/`valor`, de um contato, de um ativo ou da ficha toda; `secreto` guarda `valor_cifrado` em vez de `valor`). **ativo de rede**: equipamento da seção 3 da ficha. **campo extra**: campo que a equipe cria. Permissões: `editar_ficha_cliente` e `ver_senhas_da_ficha`.

**bling_conexao** (2026-11-07, migração 0058): uma linha com os tokens do Bling cifrados (`access_cifrado`, `refresh_cifrado`, `expira_em`); sem acesso direto da aplicação, só por funções do banco.

**ficha_ativos.unidade_id** e **setor_id** (2026-11-14, migração 0060): onde o equipamento de rede está, opcionais, sempre do mesmo cliente; o setor exige a unidade. Sem eles o equipamento aparece em "sem local definido" na aba Rede. **mapa de rede**: a aba "Rede" do cliente, uma lista por unidade e setor com as máquinas e os equipamentos de rede e os avisos de IP.

**agendamentos**, **agendamento_maquinas**, **agendamento_ocorrencias**, **agendamento_execucoes**, **agendamento_fechamentos** (2026-11-14, migração 0061): as ações agendadas e repetidas. **agendamento**: uma ação de leitura ou reparo marcada para um horário (uma vez, todo dia, toda semana ou todo mês) nas máquinas de um cliente. **ocorrência**: a rodada que abriu no horário marcado, com uma **janela** (de 1 a 12 horas, padrão 8) em que cada máquina ligada é pedida uma vez. **execução**: o que aconteceu com uma máquina na ocorrência (`pedida`, `recusada` pelas regras ou `pulada` por não ligar na janela). As três últimas tabelas são só de inserção.

**backup_esperado** (2026-11-14, migração 0062): o backup que a equipe espera de um cliente (padrão) ou de uma máquina (vale mais): o do Windows, um programa da lista fixa (Veeam, Acronis, Macrium Reflect, Iperius Backup, EaseUS Todo Backup, Backblaze, Duplicati) ou "sem backup nesta máquina", com o prazo em dias (1 a 30, padrão 3). **estado do backup**: em dia, atrasado, parado, não encontrado, sem informação, sem backup ou não definido, calculado pelo servidor a partir do último inventário.

**agente_eventos** (2026-11-15, migração 0063): os problemas que o agente reportou (máquina, código fixo, instante), só inserção, guardados por 30 dias (`EVENTOS_RETENCAO_DIAS`). **código de evento**: o nome fixo de um problema (`COLETA_FALHOU`, `SERVIDOR_INACESSIVEL`...). **receita**: a causa em português e o passo a passo de um código, no pacote compartilhado (`diagnostico.ts`); **validada** quer dizer testada numa máquina. **código do instalador**: o que o instalador mostra quando falha (o passo, e o número do Windows depois do traço, como `gravar_endereco-5`). **Problemas**: a página da equipe com os eventos da carteira e a caixa para o código do instalador.

**precos_de_referencia** (2026-11-15, migração 0064): a tabela de preços aproximados de peças e de máquinas novas (mínimo, mediano e máximo em centavos, número de lojas, quem preencheu: `manual` ou a rotina, e quando); sem dado de cliente. **maquina_memoria_manual**: o tipo de memória (DDR3, DDR4 ou DDR5) que o técnico informou para uma máquina quando o Windows não disse. **veredito de upgrade**: `vale_a_pena_manter`, `upgrade_simples`, `upgrade_com_placa`, `trocar_maquina` ou `conferir_no_local`. **Upgrade** é a aba da máquina com a análise, e **Preços** é a página onde a equipe preenche a tabela.

- **ajuste (do Windows):** mudança de configuração do Windows de uma lista fixa (ex.: `indexacao_desligar`), aplicada e desfeita pelo agente a pedido da equipe. Tabelas `ajustes_catalogo` (a lista) e `ajustes_da_maquina` (o estado de cada máquina). Permissão `aplicar_ajustes`.

- **piloto (do agente):** versão publicada do agente, ainda não estável, oferecida só a clientes inteiros e/ou máquinas escolhidos (de 1 a 200 alvos), um por plataforma. Tabelas `agente_pilotos` e `agente_piloto_alvos`; estados `ativo`, `pausado`, `encerrado`, `promovido`. Pausa sozinho quando as máquinas que atualizaram ficam sem sinal; quem tem `gerenciar_configuracoes` retoma, promove para estável ou encerra (tela "Liberação em etapas", em "Versões do agente").

## Lotes de ajustes

- **Pacote (de ajustes):** lista com nome e ordem de 1 a 30 ajustes do catálogo, geral ou de um cliente. Tabelas `pacotes_de_ajustes` e `pacote_ajustes_itens`. Um lote guarda uma cópia da lista na hora de lançar: mudar ou apagar o pacote depois não mexe em lote que já saiu.
- **Lote (de ajustes):** pedido de aplicar ou desfazer uma lista de ajustes em até 100 máquinas de um cliente. Tabelas `lotes_de_ajustes` e `lote_ajustes_maquinas`. Estados do lote: na fila, em andamento, concluído, cancelado. Estados da máquina no lote: na fila, em andamento, concluída, falhou, pulada, cancelada. Uma máquina só fica em um lote ativo por vez.
- **Pulada:** máquina que ficou fora do lote, com um motivo fixo (offline, ações remotas desligadas, agente legado, desativada ou aguardando aprovação, já em outro lote, limite de ações por hora, sem permissão). Não é falha.

## Ajuda

- **Ajuda (página):** tela `/ajuda`, só da equipe, que explica cada menu do sistema em português simples: para que serve, o que tem na tela, o que mudou (com data) e quem pode usar. O texto fica em `apps/web/src/ajuda/conteudo.ts`. Toda função nova entra lá no mesmo commit (regra do `CLAUDE.md`, seção 10).
- **Novidades:** painel no topo da Ajuda com as 8 mudanças mais recentes do sistema, cada uma levando à seção do menu.
