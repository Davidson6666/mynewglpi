# Retenção de dados

> **RASCUNHO. TODOS OS PRAZOS SÃO PROVISÓRIOS.**
> Dependem de confirmação com o contador ou advogado. Até lá, cada prazo é configurável no sistema, e o valor padrão aparece marcado como provisório na tela de configurações.

## Princípios

- Guardar só o necessário para prestar o serviço de manutenção e cumprir obrigações legais.
- Coletar somente metadados de inventário, nunca conteúdo de arquivos.
- Quando o prazo vencer, o dado é excluído ou anonimizado por rotina automática, que fica registrada na auditoria.
- Pedido de exclusão do titular ou do cliente: o sistema exclui o que não estiver sob obrigação de retenção e informa o que ficou retido e até quando.
- Tabelas de histórico são somente de inserção. Por isso, o vencimento de prazo é a única forma de remoção, e ela é feita pela rotina de retenção com papel de banco próprio, nunca pela aplicação.

## Prazos (todos provisórios)

| Dado | Prazo padrão | Contado a partir de | Status | Observação |
|---|---|---|---|---|
| Chamados, eventos e comentários | 5 anos | fechamento do chamado | Provisório | Referência comum para prescrição de relações de consumo e contratuais. Confirmar. |
| Anexos de chamado | 5 anos | fechamento do chamado | Provisório | Seguem o chamado. Avaliar prazo menor para imagens. |
| Sessões remotas | 5 anos | fim da sessão | Provisório | Prova do atendimento prestado. |
| Auditoria (acessos e exportações) | 5 anos | data do registro | Provisório | |
| Registros de acesso à aplicação (login, IP, data e hora) | 6 meses | data do registro | Provisório | O Marco Civil da Internet (art. 15) exige **no mínimo** 6 meses. Confirmar se convém guardar por mais tempo. |
| Eventos de máquina (inventário) | 1 ano | data do evento | Provisório | Histórico de hardware e software. |
| Cadastro de máquina | Enquanto o contrato estiver ativo, mais 1 ano | encerramento do contrato | Provisório | |
| Usuários de cliente | Enquanto o contrato estiver ativo, mais 1 ano | desativação ou fim do contrato | Provisório | Após o prazo: anonimizar nome, e-mail e telefone e manter o vínculo com o histórico. |
| Usuários da equipe | 5 anos | desligamento | Provisório | Mantidos por causa da autoria no histórico. Anonimizar depois. |
| Exportações LGPD geradas | 7 dias | geração do arquivo | Provisório | Link temporário. O arquivo é apagado depois. |

## Pendências

- [ ] Confirmar todos os prazos com o contador ou advogado.
- [ ] Definir se hospitais e escritórios de advocacia exigem prazos contratuais diferentes.
- [x] Quem aprova pedidos de exclusão: definido em 2026-10-18 (etapa 4, passo 13). A equipe revisa **cada** pedido; só quem tem a permissão `atender_solicitacoes_lgpd` (gestor da loja e admin) pode analisar, recusar, gerar a cópia ou executar a exclusão. Nunca é automática.

## Exclusão a pedido do titular (etapa 4, passo 13)

> **PROVISÓRIO.** O que é guardado, e por quanto tempo, depende de confirmação jurídica (os prazos da tabela acima). O prazo de **15 dias** para responder o pedido também é provisório e aparece assim na tela do cliente.

A exclusão **nunca é automática**. A pessoa faz o pedido em "Meus dados"; a equipe analisa; só então, com uma confirmação explícita, a exclusão é executada por uma função do banco (nenhuma outra rota apaga ou anonimiza). No momento da aprovação a conta é **desativada**, as sessões são encerradas e a pessoa recebe o aviso de desativação (o mesmo e-mail do passo 12, sem dizer quem desativou e sem dado de chamado). O que não pode ser apagado por obrigação de retenção é **anonimizado**: nome, e-mail e telefone saem, e o registro do atendimento fica. A **recusa** só é usada quando há obrigação de retenção, e o motivo fica visível para a pessoa.

| Dado | O que acontece | Motivo |
|---|---|---|
| Conta (`usuarios`): nome, e-mail, hash da senha, segredo do segundo fator, datas de aceite de WhatsApp | **Anonimizado e desativado.** Nome vira "Usuário removido", o e-mail vira um endereço inválido único, a senha e o segundo fator são inutilizados. A linha fica, porque o histórico aponta para o identificador dela. | O histórico (somente de inserção) precisa de um autor; sem nome nem e-mail o identificador não identifica ninguém. As datas de aceite continuam provadas pela auditoria. |
| Chamados (`chamados`): nome do solicitante e telefone para retorno | **Anonimizado:** o nome vira "Usuário removido" e o telefone é apagado. Título, descrição, datas, status e solução ficam. | O chamado é a prova do serviço prestado e está sob o prazo de retenção de chamados (provisório). |
| Comentários (`chamado_comentarios`) e eventos (`chamado_eventos`) | **Mantidos sem alteração.** O autor passa a ser a conta anonimizada. | Tabelas de histórico somente de inserção; fazem parte do registro do atendimento. |
| Texto livre digitado pela pessoa (título, descrição, comentários) e nome de arquivo dos anexos | **Mantido.** Não há remoção automática de dado pessoal escrito no texto. A equipe confere o conteúdo antes de aprovar. | Não é possível separar com segurança um dado pessoal digitado no meio de um relato técnico; remover o texto apagaria a prova do atendimento. |
| Anexos (`chamado_anexos`) | **Mantidos** junto com o chamado. | Seguem o prazo do chamado (provisório). |
| Auditoria (`auditoria`) | **Mantida íntegra, sem nenhuma alteração** (somente inserção), inclusive o IP. Uma linha nova registra a exclusão. | Obrigação de guardar os registros de acesso e de segurança (o Marco Civil exige no mínimo 6 meses de registros de acesso) e prova de quem fez o quê. Sem nome e e-mail, o registro deixa de identificar diretamente. |
| Sessões de login (`sessoes_login`) | **Revogadas e mantidas** (data e IP). | Registro de acesso à aplicação (6 meses, provisório). |
| Notificações (`notificacoes`) | **Mantidas.** Só apontam para um chamado; não têm texto pessoal. | Sem dado pessoal; fazem parte do histórico de envio. |
| Vínculo com o cliente (`usuario_cliente`) | **Mantido.** Só tem identificadores. | Os chamados apontam para ele. |
| Pedido de LGPD (`solicitacoes_lgpd`) | **Mantido** como prova de que o pedido foi atendido; o conteúdo da cópia, se houve, é apagado em 7 dias. | Prestação de contas ao titular e à autoridade. |
| Preferências de aviso, códigos de redefinição de senha, liberação de unidades, convites feitos ao e-mail e tentativas de login com o e-mail | **Apagados.** | Não são necessários para nenhuma obrigação. |

Limites que a equipe deve conhecer antes de aprovar: uma conta ligada a **mais de um cliente** não é excluída por esse caminho (a função recusa, porque anonimizaria também os registros do outro cliente); contas da **equipe da loja** não são tratadas por esse fluxo; e a exclusão não alcança cópias que a própria pessoa tenha baixado.

### Cópia dos dados (a pedido do titular)

Gerada pela equipe a partir de uma função do banco que escolhe o conteúdo, entregue só à pessoa pelo portal (rota autenticada, sem cache) e **apagada depois de 7 dias** pela rotina de cada minuto (o apagamento fica na auditoria). Contém **apenas dados pessoais de quem pediu**: nome, e-mail, telefone informado, chamados que abriu, comentários que escreveu, datas de aceite de WhatsApp e registros de acesso da própria conta (data e ação, sem IP). **Não contém** dados internos da loja, máquinas, IP, ID do AnyDesk, comentários internos, respostas da equipe, nem dado de colegas ou de outro cliente.
