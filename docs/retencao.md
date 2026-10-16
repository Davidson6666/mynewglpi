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
- [ ] Definir quem aprova pedidos de exclusão (gestor ou admin).
