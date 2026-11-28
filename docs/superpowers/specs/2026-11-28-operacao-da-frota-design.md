# Operação da frota: painel, alertas, liberação em etapas e lote de ajustes (2026-11-28)

Estado: **rascunho para aprovação do David.** Pedido dele em 2026-11-28 ("vamos fazer a 1, 2, 3 e 4"); alertas no **mesmo grupo do Telegram da equipe** (decisão dele).

## Por quê

Em novembro três problemas custaram caro: (a) ninguém via **quantas máquinas estavam em cada versão** nem que **128 máquinas continuaram no servidor antigo**; (b) o servidor é **um só, na loja**, e se cair, ou se o backup falhar, ninguém é avisado; (c) uma versão nova do agente vai para **todas as máquinas de uma vez**, e ajustes do Windows só se aplicam **uma máquina por vez**, com 154 só no hospital.

## Metas, não metas

- Metas: ver a frota num lugar só; ser avisado antes de o cliente reclamar; poder testar uma versão em poucas máquinas, com parada automática se der problema; aplicar ajustes e pacotes em várias máquinas com acompanhamento.
- Não metas: instalar programas (fase 5 dos ajustes); agendar para a madrugada (fica para depois); mudar o agente (**nada aqui exige versão nova do agente**).
- Anti-meta: nada disto pode mandar a descrição de um chamado ou dado de cliente para o Telegram. Os avisos levam só contagem, nome do cliente e um link.

## Ordem de construção (cada uma sai sozinha, na ordem do risco)

3 (painel) → 2 (alertas) → 1 (liberação em etapas) → 4 (lote e pacotes).

## 3. Painel "Frota" (só leitura)

- Página **Frota** no menu, permissão `ver_relatorios` (admin e gestor), respeitando a carteira como o resto do sistema.
- **Resumo:** máquinas ativas, com agente, online, offline, nunca falaram. **Por versão:** quantas máquinas em cada versão do agente, com percentual. **Por cliente:** máquinas, online, offline há mais de 1 dia e há mais de 7 dias, e a dispersão de versões.
- **Lista "sem contato":** cliente, máquina, versão, último contato, filtrável por cliente, versão e tempo parado. Mostra "nunca falou" separado de "parou de falar".
- API `GET /api/frota/resumo`; a conta fica numa função pura em `packages/shared` (`resumoDaFrota`), testada sem banco. Sem tabela nova, sem migração.

## 2. Alertas no Telegram (mesmo grupo da equipe)

Três vigias, cada um no lugar onde pode enxergar o problema:

- **Dentro da API** (a tarefa que já roda a cada minuto, com o controle de não repetir): **queda em massa**: ≥ 10 máquinas e ≥ 20% das que estavam online param de responder em 15 minutos; ou, **num cliente**, ≥ 5 máquinas e ≥ 80% dele. Avisa de novo só depois de 1 hora. Também avisa quando a **liberação em etapas pausar sozinha** (frente 1).
- **No servidor** (`deploy/scripts/vigia.sh`, a cada 5 minutos por cron): contêiner parado, API local sem responder, **disco ≥ 85%**, **último backup com mais de 26 horas** ou ausente. Fala direto com o Telegram usando `TELEGRAM_BOT_TOKEN` e `TELEGRAM_CHAT_ID` do `.env` do servidor (nunca imprime o valor), avisa **uma vez** por problema e avisa quando **voltou ao normal**.
- **De fora** (o servidor não avisa que morreu): monitor **UptimeRobot** (grátis, a cada 5 min) em `/api/saude`, ligado ao Telegram. Conta e configuração são do David; o passo a passo vai em `docs/vigias-e-alertas.md`.
- Pré-requisito a conferir: `TELEGRAM_ENVIO_ATIVO=true` no `.env` do servidor (o padrão é desligado).

## 1. Liberação em etapas

Hoje: uma versão "estável" global, oferecida a todas, ou "pausar". Passa a existir um **piloto**:

- **Piloto:** uma versão oferecida só a **clientes** e/ou **máquinas** escolhidos, enquanto a estável continua como está. No máximo um piloto ativo por plataforma. A função do banco que decide a oferta (`agente_atualizacao_oferta`) passa a olhar primeiro o piloto da máquina. Tabelas novas: `agente_pilotos` e `agente_piloto_alvos` (RLS, `cliente_id`, só a função de sistema escreve o estado).
- **Pausa automática** (vale para o piloto e para a estável que acabou de ser oferecida): das máquinas que **passaram para a versão nova nos últimos 60 minutos**, se **≥ 2** e **≥ 30%** ficarem **sem batimento por 20 minutos**, a oferta é **pausada** e o Telegram avisa. Só pausa: nunca desfaz nem remove nada.
- **Tela** (Versões do agente): "Oferecer em piloto…" (escolhe clientes e máquinas), andamento do piloto (atualizaram, online, pausado e por quê), "Promover para estável" e "Encerrar piloto". Tudo vai para a auditoria, sem texto livre.

## 4. Lote de ajustes e pacotes

- **Pacote:** lista **ordenada** de ajustes com um nome (ex.: "Padrão hospital"), em `pacotes_de_ajustes`, criado e editado por quem tem `aplicar_ajustes` (admin e gestor). Só aceita ids do catálogo.
- **Lote:** escolhe-se **máquinas** (até 100, na lista de máquinas ou do cliente) e **um pacote ou ajustes soltos**, e a ação (aplicar ou desfazer). O **servidor mantém a fila** (o navegador pode fechar): tabelas `lotes_de_ajustes` e `lote_ajustes_maquinas`, uma tarefa avança cada máquina **uma ação por vez**, na ordem, **parando na primeira falha daquela máquina**.
- **Pulos explícitos, sem fila eterna:** máquina offline, cliente com as ações remotas desligadas ou máquina de agente legado ficam como **"pulada" com o motivo**, e dá para refazer só as puladas e as que falharam.
- **Limite de 20 ações por hora por máquina:** o lote conta como **uma** (a função que pede a ação ganha o parâmetro do lote).
- **Confirmação:** mostra quantas máquinas e a lista de ajustes. Se houver ajuste avançado ou **sem desfazer**, exige digitar `sim quero aplicar em N máquinas`.
- **Tela "Lotes":** andamento (concluídas, em andamento, puladas, com falha) e, por máquina, o estado, o ajuste atual e o motivo. Dá para **cancelar** o que ainda está na fila.
- **Isolamento:** o técnico só vê e usa máquinas da carteira; teste de isolamento obrigatório (cliente A nunca entra no lote de B).

## Abordagens consideradas

- **Lote orquestrado pelo navegador:** recusada (fecha a aba, para tudo; mil pedidos de uma pessoa).
- **Lote orquestrado pelo agente** (mandar o pacote inteiro e o agente roda em sequência): recusada por ora, porque muda o contrato do agente e exigiria atualizar a frota.
- **Fila no servidor (escolhida).**

## O que fica para o construtor decidir

Cores e textos exatos das telas (seguindo `docs/design.md`); nomes de colunas; a lista exata de motivos de pulo; o formato do texto de cada alerta (curto, sem dado de cliente).

## O que o David faz

Criar o monitor no UptimeRobot (guia em `docs/vigias-e-alertas.md`); rodar uma vez o comando que instala o vigia no cron do servidor; conferir `TELEGRAM_ENVIO_ATIVO=true` no `.env` do servidor.
