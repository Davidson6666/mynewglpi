# Glossário do banco de dados

Nomes de tabelas e colunas em português, snake_case. Este arquivo é a referência única de nomenclatura. Não crie sinônimos.

Convenções gerais, presentes em todas as tabelas:
- `id`: UUID, chave primária.
- `cliente_id`: presente em toda tabela de negócio, usado pelo RLS.
- Datas em `timestamptz`, em UTC.
- Tabelas marcadas como (histórico) são somente de inserção.

## Cadastros

**clientes**: `id`, `razao_social`, `nome_fantasia`, `cnpj`, `endereco`, `contrato_id`, `observacoes_internas`, `ativo`.

**unidades**: `id`, `cliente_id`, `nome`, `endereco`, `responsavel_local`.

**setores**: `id`, `cliente_id`, `unidade_id`, `nome`.

**maquinas**: `id`, `cliente_id`, `unidade_id`, `setor_id`, `nome`, `patrimonio`, `serial`, `usuario_atual`, `sistema_operacional`, `ip_interno`, `anydesk_id`, `status_agente`, `ultimo_contato_em`, `garantia_ate`, `nota_fiscal`, `ativo`.

**tags**: `id`, `cliente_id`, `nome`.

**maquina_tags**: `maquina_id`, `tag_id`.

**contratos**: `id`, `cliente_id`, `tipo`, `horas_incluidas`, `inicio`, `fim`.

## Usuários e acesso

**usuarios**: `id`, `nome`, `email`, `senha_hash`, `tipo`, `ativo`, `mfa_ativo`, `ultimo_login_em`.

**perfis**: `id`, `nome`.

**permissoes**: `id`, `codigo`. Lista fixa definida no código.

**perfil_permissoes**: `perfil_id`, `permissao_id`.

**usuario_permissoes**: `usuario_id`, `permissao_id`, `concedida`.

**usuario_carteira**: `usuario_id`, `cliente_id`.

**usuario_cliente**: `usuario_id`, `cliente_id`, `e_gestor_do_cliente`.

**usuario_cliente_unidades**: `usuario_id`, `cliente_id`, `unidade_id`. Vínculo explícito de unidades permitidas. Populado a partir da etapa 2.

**convites**: `id`, `email`, `cliente_id`, `token_hash`, `expira_em`, `usado_em`.

**sessoes_login**: `id`, `usuario_id`, `dispositivo`, `ip`, `criada_em`, `expira_em`, `revogada_em`.

## Máquinas e agente

**agentes**: `id`, `maquina_id`, `token_hash`, `versao`, `registrado_em`, `revogado_em`.

**eventos_maquina** (histórico): `id`, `maquina_id`, `tipo`, `dados_anteriores`, `dados_novos`, `ocorrido_em`.

**inventario_snapshot**: `id`, `maquina_id`, `dados`, `coletado_em`.

## Chamados

**chamados**: `id`, `numero`, `cliente_id`, `unidade_id`, `maquina_id`, `solicitante_id`, `titulo`, `descricao`, `urgencia_declarada`, `urgencia_confirmada`, `categoria_id`, `status`, `responsavel_id`, `aberto_em`, `resolvido_em`, `fechado_em`, `resumo_solucao`, `motivo_pausa`, `reaberturas`.

**categorias**: `id`, `cliente_id`, `nome`. `cliente_id` nulo para categorias globais.

**chamado_eventos** (histórico): `id`, `chamado_id`, `tipo`, `autor_id`, `dados`, `criado_em`.

**chamado_comentarios**: `id`, `chamado_id`, `autor_id`, `texto`, `interno`.

**chamado_anexos**: `id`, `chamado_id`, `arquivo_storage_key`, `tipo_mime`, `tamanho`, `verificado_em`, `metadados_removidos_em`.

**sessoes_remotas** (histórico): `id`, `chamado_id`, `maquina_id`, `tecnico_id`, `cliente_id`, `modo`, `pessoa_aceitou_id`, `iniciada_em`, `encerrada_em`, `resultado`, `confirmada_pelo_agente`.

**visitas**: `id`, `chamado_id`, `tecnico_id`, `saida_em`, `chegada_em`, `retorno_em`, `observacoes`.

**pausas**: `id`, `chamado_id`, `motivo`, `inicio`, `fim`.

**pesquisas_satisfacao**: `id`, `chamado_id`, `nota`, `comentario`, `criada_em`.

## SLA e notificações

**politicas_sla**: `id`, `cliente_id`, `urgencia`, `prazo_resposta_min`, `prazo_resolucao_min`, `alerta_em_min`, `escalar_em_min`. `cliente_id` nulo para a política padrão.

**notificacoes**: `id`, `destinatario_id`, `canal`, `tipo`, `referencia_id`, `enviada_em`, `lida_em`, `tentativas`.

## Base de conhecimento

**artigos**: `id`, `cliente_id`, `titulo`, `categoria_id`, `visibilidade`, `modelo_equipamento`, `responsavel_id`, `revisado_em`, `chamado_origem_id`.

**artigo_versoes** (histórico): `id`, `artigo_id`, `conteudo`, `autor_id`, `criada_em`.

## Equipamentos

**equipamentos_emprestimo**: `id`, `cliente_id`, `chamado_id`, `recebido_por`, `entregue_por`, `entrada_em`, `saida_em`.

## Auditoria

**auditoria** (histórico): `id`, `usuario_id`, `acao`, `entidade`, `entidade_id`, `cliente_id`, `ip`, `ocorrido_em`.

## Valores controlados

Valores aceitos pelas colunas de tipo enumerado. Devem virar enums no código e no banco.

- `usuarios.tipo`: `equipe`, `cliente`
- `contratos.tipo`: `avulso`, `mensal`, `por_horas`
- `chamados.urgencia_declarada` e `urgencia_confirmada`: `critica`, `alta`, `media`, `baixa`
- `chamados.status`: `aberto`, `em_atendimento`, `aguardando_cliente`, `aguardando_peca`, `visita_agendada`, `resolvido`, `fechado`
- `pausas.motivo`: `aguardando_cliente`, `aguardando_peca`, `visita_agendada`
- `sessoes_remotas.modo`: `com_confirmacao`, `nao_atendido`
- `sessoes_remotas.resultado`: `tentativa`, `concluida`, `cancelada`, `nao_conectou`
- `artigos.visibilidade`: `interno`, `publico`
- `notificacoes.canal`: `painel`, `telegram`, `email`, `push`, `whatsapp`
