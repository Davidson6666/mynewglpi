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

**maquinas**: `id`, `cliente_id`, `unidade_id`, `setor_id`, `nome`, `patrimonio`, `serial`, `usuario_atual`, `sistema_operacional`, `ip_interno`, `anydesk_id`, `status_agente`, `ultimo_contato_em`, `garantia_ate`, `nota_fiscal`, `modo_acesso_padrao`, `ativo`. Unidade e setor do mesmo cliente (e o setor da mesma unidade), garantido por chave estrangeira composta. `patrimonio` e `serial` são únicos dentro do cliente. Campos operacionais (editáveis com `editar_maquinas`): `usuario_atual`, `anydesk_id`, `sistema_operacional`, `ip_interno`, `setor_id`, `modo_acesso_padrao` e tags. Os demais exigem `cadastrar_maquinas`. `status_agente` e `ultimo_contato_em` são somente leitura até a etapa 5. `anydesk_id` nunca é exibido para usuários de cliente.

**tags**: `id`, `cliente_id`, `nome`, `ativo`. Nome único por cliente, sem diferenciar maiúsculas.

**maquina_tags**: `maquina_id`, `tag_id`, `cliente_id`. Tag e máquina do mesmo cliente, garantido por chave estrangeira composta.

**contratos**: `id`, `cliente_id`, `tipo`, `horas_incluidas`, `inicio`, `fim`, `ativo`. Só cadastro na etapa 2.

## Usuários e acesso

**usuarios**: `id`, `nome`, `email`, `senha_hash`, `tipo`, `ativo`, `mfa_ativo`, `mfa_segredo`, `ultimo_login_em`, `criado_em`. `email` é único e guardado em minúsculas. `mfa_segredo` é criptografado (AES-256-GCM, chave em variável de ambiente).

**perfis**: `id`, `codigo`, `nome`. `codigo` é a chave estável usada no código; `nome` é o texto exibido.

**permissoes**: `id`, `codigo`. Lista fixa definida no código.

**perfil_permissoes**: `perfil_id`, `permissao_id`.

**usuario_perfis**: `usuario_id`, `perfil_id`. Um usuário pode ter vários perfis.

**usuario_permissoes**: `usuario_id`, `permissao_id`, `concedida`. `concedida = true` soma à permissão do perfil; `concedida = false` remove e vence a do perfil.

**usuario_carteira**: `usuario_id`, `cliente_id`.

**usuario_cliente**: `usuario_id`, `cliente_id`, `e_gestor_do_cliente`.

**usuario_cliente_unidades**: `usuario_id`, `cliente_id`, `unidade_id`. Vínculo explícito de unidades permitidas. Populado a partir da etapa 2.

**convites**: `id`, `email`, `cliente_id`, `perfil_id`, `criado_por_id`, `token_hash`, `criado_em`, `expira_em`, `usado_em`. `cliente_id` nulo para convites da equipe.

**sessoes_login**: `id`, `usuario_id`, `token_hash`, `dispositivo`, `ip`, `criada_em`, `ultima_atividade_em`, `expira_em`, `revogada_em`. `dispositivo` é o hash do identificador do dispositivo (cookie próprio), usado para detectar dispositivo novo.

**redefinicoes_senha**: `id`, `usuario_id`, `token_hash`, `criada_em`, `expira_em`, `usado_em`. Link de uso único.

**tentativas_login**: `id`, `email`, `ip`, `ocorrida_em`. Só falhas. Registros com mais de 30 dias são apagados por rotina.

## Máquinas e agente

**agentes**: `id`, `maquina_id`, `token_hash`, `versao`, `registrado_em`, `revogado_em`.

**eventos_maquina** (histórico): `id`, `maquina_id`, `cliente_id`, `autor_id`, `tipo`, `dados_anteriores`, `dados_novos`, `ocorrido_em`. Gerado por gatilho no banco. Invisível para usuários de cliente. Os valores de ID do AnyDesk guardados aqui nunca saem em exportação, relatório ou log.

**inventario_snapshot**: `id`, `maquina_id`, `dados`, `coletado_em`.

## Chamados

**chamados**: `id`, `numero`, `cliente_id`, `unidade_id`, `setor_id`, `maquina_id`, `solicitante_id`, `solicitante_nome`, `titulo`, `descricao`, `urgencia_declarada`, `urgencia_confirmada`, `categoria_id`, `status`, `responsavel_id`, `aberto_em`, `primeiro_atendimento_em`, `prazo_primeiro_atendimento`, `prazo_resolucao`, `resolvido_em`, `prazo_confirmacao`, `fechado_em`, `resumo_solucao`, `reaberturas`, `chamado_origem_id`. `numero` é sequencial por cliente, gerado no banco, sem lacunas. Unidade, setor, máquina, solicitante e chamado de origem são do mesmo cliente (chave composta). `solicitante_id` é opcional (quem pediu pode não ter conta); `solicitante_nome` guarda o nome informado. `prazo_resolucao` é nulo enquanto o chamado está em pausa. Número exibido: `codigo_cliente-numero`.

**categorias**: `id`, `cliente_id`, `nome`. `cliente_id` nulo para categorias globais.

**chamado_eventos** (histórico): `id`, `chamado_id`, `cliente_id`, `tipo`, `autor_id`, `dados`, `criado_em`. `autor_id` nulo quando a ação é do sistema (rotinas automáticas).

**chamado_comentarios**: `id`, `chamado_id`, `cliente_id`, `autor_id`, `texto`, `interno`, `criado_em`. Sem edição. Comentário interno nunca é visível para usuário de cliente (RLS).

**chamado_anexos**: `id`, `chamado_id`, `arquivo_storage_key`, `tipo_mime`, `tamanho`, `verificado_em`, `metadados_removidos_em`. (Etapa 4.)

**sessoes_remotas** (histórico): `id`, `chamado_id`, `maquina_id`, `tecnico_id`, `cliente_id`, `modo`, `pessoa_aceitou_nome`, `iniciada_em`, `encerrada_em`, `resultado`, `confirmada_pelo_agente`. Somente inserção, com uma única exceção garantida por gatilho: o encerramento, que muda `resultado` de `tentativa` para o valor final e preenche `encerrada_em` uma vez. `confirmada_pelo_agente` é sempre falso até a etapa 5. Invisível para usuários de cliente.

**visitas**: `id`, `chamado_id`, `cliente_id`, `tecnico_id`, `agendada_para`, `saida_em`, `chegada_em`, `retorno_em`, `observacoes`.

**pausas**: `id`, `chamado_id`, `cliente_id`, `motivo`, `inicio`, `fim`. Abertas e fechadas por gatilho na mudança de status. Nunca apagadas.

**pesquisas_satisfacao**: `id`, `chamado_id`, `nota`, `comentario`, `criada_em`. (Etapa 6.)

## SLA e notificações

**politicas_sla**: `id`, `cliente_id`, `urgencia`, `prazo_resposta_min`, `prazo_resolucao_min`, `resolucao_contagem`, `alerta_percentual`, `escalar_sem_responsavel_min`. `cliente_id` nulo para a política padrão. Primeiro atendimento sempre em tempo corrido; resolução em `corrido` ou `expediente`. `escalar_sem_responsavel_min` nulo significa escalar ao atingir `alerta_percentual` do primeiro atendimento.

**horarios_expediente**: `id`, `dia_semana`, `inicio`, `fim`, `pausa_inicio`, `pausa_fim`. `dia_semana` de 0 (domingo) a 6 (sábado); sem linha = sem expediente. Horário de Brasília.

**feriados**: `id`, `data`, `descricao`, `tipo`, `horario_inicio`, `horario_fim`. Os horários só são preenchidos para `horario_reduzido`.

**notificacoes**: `id`, `destinatario_id`, `cliente_id`, `canal`, `tipo`, `referencia_id`, `status`, `tentativas`, `proxima_tentativa_em`, `criada_em`, `enviada_em`, `lida_em`. Fila: `destinatario_id` nulo para o grupo do Telegram. O conteúdo enviado é montado na hora do envio (número, cliente, urgência, título e link), nunca guardado com a descrição.

**notificacao_envios** (histórico): `id`, `notificacao_id`, `tentativa`, `sucesso`, `erro`, `ocorrido_em`. Uma linha por tentativa. `erro` guarda só um código (nunca URL, token ou resposta completa).

## Base de conhecimento

**artigos**: `id`, `cliente_id`, `titulo`, `categoria_id`, `visibilidade`, `modelo_equipamento`, `responsavel_id`, `revisado_em`, `chamado_origem_id`.

**artigo_versoes** (histórico): `id`, `artigo_id`, `conteudo`, `autor_id`, `criada_em`.

## Equipamentos

**equipamentos_emprestimo**: `id`, `cliente_id`, `chamado_id`, `recebido_por`, `entregue_por`, `entrada_em`, `saida_em`.

## Auditoria

**auditoria** (histórico): `id`, `usuario_id`, `acao`, `entidade`, `entidade_id`, `cliente_id`, `ip`, `detalhes`, `ocorrido_em`. `detalhes` (jsonb) aceita só as chaves listadas em "Valores controlados"; nunca senha, token ou dado de cliente.

## Valores controlados

Valores aceitos pelas colunas de tipo enumerado. Devem virar enums no código e no banco.

- `usuarios.tipo`: `equipe`, `cliente`
- `perfis.codigo`: `admin`, `gestor`, `tecnico`, `tecnico_amplo`, `cliente`
- `permissoes.codigo`: `ver_chamados`, `atender_chamados`, `abrir_chamados`, `ver_clientes_carteira`, `ver_todos_clientes`, `ver_maquinas`, `conectar_remoto`, `ver_sessoes_remotas`, `ver_sessoes_remotas_todas`, `ver_relatorios`, `gerenciar_usuarios`, `convidar_usuarios`, `gerenciar_configuracoes`, `ver_auditoria`, `cadastrar_clientes`, `editar_maquinas`, `cadastrar_maquinas`, `importar_cadastros`, `gerenciar_carteira`, `gerenciar_expediente`, `atribuir_chamados`
- `auditoria.acao`: `login_sucesso`, `login_falha`, `login_bloqueado`, `logout`, `mfa_ativado`, `convite_criado`, `convite_aceito`, `usuario_desativado`, `usuario_reativado`, `perfis_alterados`, `permissoes_alteradas`, `acesso_redefinido`, `senha_redefinida`, `cliente_criado`, `cliente_alterado`, `cliente_desativado`, `cliente_reativado`, `unidade_criada`, `unidade_alterada`, `unidade_desativada`, `unidade_reativada`, `setor_criado`, `setor_alterado`, `setor_desativado`, `setor_reativado`, `maquina_criada`, `maquina_alterada`, `maquina_desativada`, `maquina_reativada`, `contrato_criado`, `contrato_alterado`, `contrato_desativado`, `contrato_reativado`, `carteira_alterada`, `unidades_usuario_alteradas`, `importacao_realizada`, `dado_sensivel_visualizado`, `acesso_negado`, `feriado_criado`, `feriado_removido`, `expediente_alterado`, `politica_sla_alterada`
- `auditoria.detalhes` (chaves permitidas): `motivo`, `perfis_antes`, `perfis_depois`, `permissoes_antes`, `permissoes_depois`, `dispositivo_novo`, `alteracoes` (lista de `{campo, antes, depois}`; para `anydesk_id` e `observacoes_internas` só `{campo, alterado: true}`), `importacao` (`{tipo, arquivo, linhas_importadas, linhas_com_erro}`), `campo` (dado sensível lido: `anydesk_id`, `historico_maquina` ou `sessoes_remotas`), `maquina_id`, `chamado_id`, `recurso` e `recurso_id` (acesso negado)
- `maquinas.status_agente`: `sem_agente` (demais valores na etapa 5)
- `eventos_maquina.tipo`: `maquina_criada`, `maquina_desativada`, `maquina_reativada`, `troca_usuario`, `troca_anydesk`, `troca_sistema`, `troca_ip`, `troca_hardware`, `instalacao_agente`, `revogacao_agente` (os quatro últimos usados a partir da etapa 5)
- `contratos.tipo`: `avulso`, `mensal`, `por_horas`
- `chamados.urgencia_declarada` e `urgencia_confirmada`: `critica`, `alta`, `media`, `baixa`
- `chamados.status`: `aberto`, `em_atendimento`, `aguardando_cliente`, `aguardando_peca`, `visita_agendada`, `resolvido`, `fechado`. Transições: definidas em `packages/shared/src/chamados.ts` e recusadas pelo banco quando inválidas
- `chamado_eventos.tipo`: `aberto`, `status_alterado`, `assumido`, `atribuido`, `urgencia_confirmada`, `urgencia_alterada`, `primeiro_atendimento`, `comentario`, `visita_registrada`, `sessao_iniciada`, `sessao_encerrada`, `modo_acesso_alterado`, `resolvido`, `confirmado`, `fechado_automaticamente`, `reaberto`, `reaberto_como_novo`, `sla_alerta`, `sla_estourado`, `escalonado`, `correcao`
- Nomes na interface para urgência: `critica` = Crítico, `alta` = Alto, `media` = Normal, `baixa` = Baixo
- `pausas.motivo`: `aguardando_cliente`, `aguardando_peca`, `visita_agendada`
- `sessoes_remotas.modo` e `maquinas.modo_acesso_padrao`: `com_confirmacao`, `nao_atendido`
- `sessoes_remotas.resultado`: `tentativa`, `concluida`, `cancelada`, `nao_conectou`
- `artigos.visibilidade`: `interno`, `publico`
- `notificacoes.canal`: `painel`, `telegram`, `email`, `push`, `whatsapp`
- `notificacoes.tipo`: `chamado_novo`, `chamado_critico`, `sla_alerta`, `sla_estourado`, `escalonamento`, `comentario`, `atribuido`, `envio_falhou`
- `notificacoes.status`: `pendente`, `enviada`, `falhou`
- `politicas_sla.resolucao_contagem`: `corrido`, `expediente`
- `feriados.tipo`: `fechado`, `horario_reduzido`
