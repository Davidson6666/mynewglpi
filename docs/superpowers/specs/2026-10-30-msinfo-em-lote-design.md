# msinfo32 em lote (2026-10-30)

Decisão do David: com 45 máquinas num cliente, gerar o msinfo32 de várias de uma vez, sem ir uma por uma.

- **Lote só de `gerar_nfo`.** Reiniciar, limpar fila e limpar temporários ficam fora do lote (decisão do David). Só as máquinas marcadas entram.
- **API:** `POST /api/acoes-remotas/lote` com `{ acao: 'gerar_nfo', maquinaIds: uuid[1..100] }`. Cada máquina passa pelas mesmas travas da ação individual (`acao_remota_pedir`: permissão, cliente com ações ligadas, máquina online e aprovada, uma ação por vez, limite por hora), cada uma na sua transação. A resposta é uma lista por máquina: `ok` + `acaoId`, ou `ok: false` + o motivo em código e em português. Uma recusa não derruba as outras.
- **Lista central:** `GET /api/clientes/:id/nfo` (permissão `baixar_nfo`) devolve todos os arquivos do cliente com o **nome da máquina** (data, quem pediu, tamanho). Nenhuma tabela nova: usa `maquina_nfo` com a regra de linha (RLS) de sempre. O download continua na rota por máquina, que audita.
- **Tela:** na lista de máquinas do cliente, caixas de seleção por máquina e "marcar todas"; uma barra com a contagem e o botão "Gerar arquivo msinfo32"; confirmação com a contagem e o aviso "leva de 3 a 12 minutos em cada máquina"; resultado por máquina. Na página do cliente, uma aba "Arquivos msinfo32" com a lista central.
- **Agente:** só a 0.16.x entende `gerar_nfo`; uma máquina com agente antigo recusa a ação e aparece como "Recusada pelo agente".
- **Segurança:** o lote só existe para `gerar_nfo`; a lista central exige `baixar_nfo` e respeita a carteira (o técnico só vê clientes dela; o portal nunca vê). Testes de isolamento cobrem a lista por cliente.
