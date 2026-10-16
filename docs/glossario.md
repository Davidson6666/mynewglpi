# Glossário

> **RASCUNHO, INCOMPLETO.** Os termos vêm do `CLAUDE.md`. Os nomes de tabelas são provisórios e **ainda não foram conferidos com o modelo de dados fechado**. As colunas entram quando o modelo for anexado. Este é o glossário único do projeto: não use sinônimos fora dele.

Convenções: tabelas e colunas em português, snake_case, plural nas tabelas. Toda tabela de negócio tem `cliente_id`.

## Termos de negócio

| Termo (interface) | Tabela (provisória) | Definição | Evitar |
|---|---|---|---|
| Cliente | `clientes` | Empresa atendida pela loja. Unidade de isolamento dos dados. | empresa, conta, tenant |
| Unidade | `unidades` | Endereço físico de um cliente (matriz, filial). | filial, site, local |
| Setor | `setores` | Divisão dentro de uma unidade (recepção, financeiro). | departamento, área |
| Máquina | `maquinas` | Computador ou equipamento inventariado, ligado a uma unidade e, opcionalmente, a um setor. | ativo, equipamento, computador, dispositivo |
| Ficha da máquina | — (tela) | Tela com dados, histórico e o botão "Conectar". | |
| Chamado | `chamados` | Pedido de manutenção aberto por um cliente ou pela equipe. | ticket, OS, solicitação |
| Urgência | coluna em `chamados` | Crítica, alta, média ou baixa. Declarada pelo cliente e confirmada ou alterada pelo técnico, com motivo. | prioridade, severidade |
| Status | coluna em `chamados` | Aberto, em atendimento, aguardando cliente, aguardando peça, visita agendada, resolvido, fechado. | situação, estado |
| Evento do chamado | `eventos_chamado` | Registro imutável de cada mudança e de cada comentário do chamado. Somente inserção. | log, histórico |
| Comentário interno | evento em `eventos_chamado` | Comentário visível só para a equipe. Nunca sai na API do portal. | nota privada |
| Categoria | `categorias` | Classificação opcional do chamado. | tipo, assunto |
| SLA | `slas` (por cliente) | Prazos por urgência. O tempo em "aguardando" não conta. | prazo de atendimento |
| Sessão remota | `sessoes_remotas` | Registro de acesso remoto: técnico, cliente, máquina, chamado, modo, horário, resultado. Somente inserção. | conexão, acesso |
| Evento da máquina | `eventos_maquina` | Mudança de inventário detectada. Somente inserção. | |
| Agente | `agentes` | Executável em Go que coleta inventário. O token fica guardado só como hash. | coletor, cliente (proibido) |
| Anexo | `anexos` | Arquivo enviado ao chamado. Só fica disponível depois da remoção de metadados e da verificação de malware. | arquivo, upload |
| Artigo | `artigos` | Item da base de conhecimento. | KB, documento, tutorial |
| Usuário | `usuarios` | Pessoa que faz login (equipe ou cliente). | conta, login |
| Perfil | `perfis`, `usuario_perfis` | Admin, gestor, técnico, técnico com acesso amplo, cliente. Um usuário pode ter vários. | papel, role, grupo |
| Permissão | `permissoes` | Direito individual, ajustável pelo admin. | |
| Carteira | `carteiras` | Clientes atribuídos a um técnico. | portfólio, clientes do técnico |
| Auditoria | `auditoria` | Registro de acessos a dados de cliente e de exportações. Somente inserção. | log |
| Convite | `convites` | Link para um usuário de cliente criar acesso ao portal. | |

## Pendente

- [ ] Conferir os nomes das tabelas com o modelo de dados fechado.
- [ ] Incluir as colunas de cada tabela.
