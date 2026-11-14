# Agendar e repetir ações (design)

Data: 2026-11-14. Pedido do David: "hoje as ações são fixas e uma de cada vez; falta agendar (fazer a limpeza às 22h, por exemplo) e repetir (todo mês)". Aprovado por ele: se o PC estiver desligado na hora, **tentar durante uma janela** e registrar o que não rodou.

## Intenção

A equipe quer deixar a limpeza, o reparo ou a leitura marcados para a madrugada (ou para todo mês) em todas as máquinas de um cliente, sem estar na frente do sistema. O servidor pede as ações sozinho, pelas mesmas regras que a equipe usa na tela, e mostra o que rodou, o que pulou e o que falhou.

## Decisões (David ou minhas, marcadas)

- **Janela** (David): cada agendamento tem hora de início e uma janela (padrão 8 horas, de 1 a 12). Dentro dela, cada máquina é tentada assim que aparece online. Fora, a máquina é registrada como "pulada: estava desligada" e tenta na próxima repetição.
- **Uma vez por ocorrência** (David): se a máquina rodou às 23h, não roda de novo às 3h da mesma janela.
- **Só leitura e reparo** (David): `gerar_nfo`, `correcao_rapida`, `correcao_profunda`, `windows_update_buscar` e `medir_temperatura` (as cinco que já vão em lote; como construído, `limpar_temporarios` e `rede_limpar_dns` ficaram de fora). **Nunca** reiniciar, renomear, desinstalar, parar serviço nem trocar papel de parede.
- **Quem pode** (David): quem tem `executar_acoes_remotas`, só nos clientes que enxerga. O pedido sai em nome de quem criou o agendamento (fica no histórico da máquina como ação dele).
- **Repetição** (minha): uma vez, todo dia, toda semana (dia da semana) ou todo mês (dia 1 a 28). Horário de Brasília (`America/Sao_Paulo`).
- **Alvo** (minha): "todas as máquinas ativas do cliente" (as novas entram sozinhas) ou "as máquinas marcadas" (lista fixa). Máquina desativada, pendente de aprovação ou de agente legado nunca entra.
- **Ritmo** (minha): no máximo 5 máquinas novas por minuto e por agendamento, para não sobrecarregar a rede do cliente. A ação de cada máquina segue as travas de sempre (uma por vez, 20 por hora, cliente com ações ligadas).
- **Registro** (minha): tabelas de **só inserção** para o histórico: a ocorrência (a janela que abriu), uma linha por máquina (`pedida`, `recusada` ou `pulada`), ligada à ação real, de modo que o resultado final vem da própria ação, e o fechamento da janela (`agendamento_fechamentos`). Pausar e apagar o agendamento (o histórico fica). Como construído, **não há edição**: apaga e cria de novo. No máximo 30 agendamentos por cliente.
- Sem mudança no agente e sem permissão nova.

## Não objetivos

- Reiniciar ou instalar de madrugada (item próprio, com desenho próprio).
- Agendar para a máquina ligar sozinha (Wake-on-LAN).
- Escolher horário diferente por máquina.

## Desenho

- Banco (migração 0061): `agendamentos` (cliente, ação, alvo, repetição, hora, janela, dia, próxima ocorrência, ativo, criado por), `agendamento_maquinas` (lista fixa), `agendamento_ocorrencias` e `agendamento_execucoes` (só inserção). Funções de banco para a rotina (papel do sistema): abrir as ocorrências que venceram, pedir a ação de uma máquina e fechar a janela marcando as que pularam.
- Rotina de cada minuto (já existe): abre ocorrências, pede para até 5 máquinas online que ainda não rodaram, fecha as janelas vencidas.
- API (equipe): criar, listar, pausar, retomar e apagar agendamentos; `GET` da ocorrência com o resultado por máquina.
- Tela: em "Implantação" do cliente (onde ficam as ações do cliente), a seção "Ações agendadas": criar, ver a próxima ocorrência e o resultado da última.
