# Estado atual do projeto (para retomar em nova sessão)

Leia nesta ordem antes de qualquer ação:
1. CLAUDE.md (regras gerais, isolamento, LGPD, regras de parada)
2. docs/etapa-5.md (decisões D1 a D9, passos 1 a 3 do agente, registros de cada rodada na VM)
3. docs/go-live.md (pendências que bloqueiam o cliente real)
4. docs/progresso.md (histórico de commits e estado)

## Onde estamos
- Etapas 1 a 4: concluídas com ressalva (teste no celular real pendente).
- Etapa 5 (agente Windows), passo 3 (inventário e retenção): concluído com ressalva. Pendências: conferência das telas da ficha (capturas) e repetição do passo 5 e do 6a com o binário 0.3.0.
- Commit de referência do passo 3: f9e9541 (e 345f3a1 para a correção do registro).

## Ambiente
- Banco de testes (glpi_test) tem as migrações 0022, 0023 e 0024 aplicadas.
- Banco de desenvolvimento (glpi) tem 0022, 0023 e 0024 PENDENTES. Não aplicar sem autorização explícita do David.
- VMs no Hyper-V: agente-teste-limpa (checkpoint base-limpa-23-10-2026, ou base-limpa-antiga). agente-teste-copia foi excluída e precisa ser recriada a partir do checkpoint base-limpa-23-10-2026, sob autorização.
- Memória do host: 4 GB livres, então uma VM ligada por vez.
- Rede da VM: 192.168.18.9. Servidor de teste: 192.168.18.4:8443 (computador principal, switch externo).

## Regras que não podem ser quebradas
- Nenhuma senha, token ou ID de AnyDesk em documento, log, commit ou chat. Os valores ficam só no .env local.
- Nada de mudança em firewall, switch ou Default Switch sem confirmação.
- Nenhuma migração no banco de desenvolvimento ou de produção sem autorização.
- Nenhuma tabela de histórico alterada sem aprovação (eventos_maquina, auditoria, tabelas de histórico em geral).
- Nunca desativar validação de certificado.
- Parar e perguntar antes de qualquer envio real (Telegram, WhatsApp, e-mail).
- Conta do serviço NT SERVICE\CybertecAgente: se não usar DPAPI, parar.

## Como o David trabalha
- Prefere passo a passo, com captura de tela para conferir.
- Decide sobre mudanças de segurança, permissões e histórico. Não delegue essas decisões.
- Aprova diffs antes de aplicar em banco.
- Pode perguntar coisas simples do dia a dia; responda de forma direta, sem jargão.

## Próximo passo
Aguardar: (1) capturas das quatro abas da ficha de máquina (Resumo, Dados técnicos, Agente, Ver inventário); (2) autorização para recriar a agente-teste-copia e rodar o passo 5 e o 6a com o 0.3.0.