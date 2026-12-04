# Ajustes do Windows: guia do técnico (fases 1 e 2)

Na ficha da máquina, aba **Ajustes**. Os ajustes ficam em três colunas (**Essential Tweaks**, **Advanced Tweaks – CAUTION**, **Customize Preferences**). Cada um mostra o que faz e o estado (**Aplicado**, **Não aplicado**, **Parcial** ou **Sem leitura**). Admin e gestor marcam as caixinhas e usam **Run Tweaks** (aplicar) ou **Undo Selected Tweaks** (desfazer): a tela lista tudo o que foi marcado antes de enviar, manda um pedido por vez e para no primeiro que falhar. O técnico vê o estado, mas não aplica.

- O computador guarda como estava **antes** de aplicar; **Desfazer** volta exatamente a isso. Aplicar duas vezes não perde o "antes".
- **Ler estado agora** pede à máquina uma leitura (não muda nada). A máquina precisa estar online e as ações remotas ligadas no cliente.
- Um ajuste que pede reinício avisa na tela. Nada reinicia o computador sozinho.
- Se parte do ajuste não existe naquele Windows (ex.: um serviço de outra edição), ele diz "não se aplica" para aquela parte e aplica o resto.

Fase 1 (alcance máquina): histórico de atividades, hibernação, localização, sugestões da Loja, entrega P2P de atualizações, programas do fabricante no boot, apps ao conectar aparelhos e indexação da pesquisa. Ficam **de fora** (decisão do David): desativar BitLocker, aviso de RDP, O&O ShutUp10++, desativar todas as atualizações, login automático, servidor OpenSSH e o envio de amostras do Defender. As próximas fases (remoção de componentes, rede, recursos do Windows, programas) seguem `docs/superpowers/specs/2026-11-19-ajustes-do-windows-design.md`.

## Fase 3, parte 2: remover apps, OneDrive, recursos do Windows e plano de energia

Todos são avançados e pedem a frase de confirmação.

- **Remover apps (coluna "Remove Apps — NO UNDO")** e **Remover o OneDrive não têm desfazer.** A tela avisa "Não tem volta" ao confirmar e bloqueia o botão Desfazer enquanto um desses estiver marcado. Para voltar, é preciso reinstalar (Loja da Microsoft ou site do OneDrive). Só entram apps de uma lista fechada; a Loja, Fotos, Calculadora, Bloco de Notas, Terminal, Segurança do Windows e o instalador do winget nunca são tocados. O Edge **não** é removido.
- **OneDrive:** o computador **recusa** e não remove nada se a Área de Trabalho, os Documentos ou as Imagens de alguém estiverem dentro da pasta do OneDrive. Arquivos que só existem na nuvem (ícone de nuvem) deixam de abrir neste computador: combine com o cliente antes. Os que já estão no disco ficam.
- **Recursos do Windows (.NET 3.5, Hyper-V, mídia antiga, NFS, WSL, Sandbox):** pedem reiniciar o computador (nada reinicia sozinho) e têm desfazer. Em edição do Windows que não tem o recurso (Hyper-V e Sandbox no Home), ele é pulado. O .NET 3.5 pode baixar do Windows Update e levar vários minutos.
- **Armazenamento reservado** e **backup diário do registro:** têm desfazer.
- **Plano de energia "desempenho máximo":** só em computador de mesa (recusa em notebook). O Desfazer volta ao plano que estava e apaga o criado.
- **Demora:** remover apps e ligar recursos pode levar muitos minutos. A tela espera até 35 minutos por ajuste, um de cada vez, e para no primeiro que falhar mostrando o motivo.

## Fase 3, parte 1: ajustes avançados só de registro

Todos ficam na coluna **Advanced Tweaks – CAUTION** e pedem a frase de confirmação: Copilot e Recall (por política; nada é desinstalado), limpeza do Edge e do Brave (por política; só valem onde o programa está instalado e na próxima vez que ele abrir), notificações, Storage Sense, "Início" e "Galeria" do Explorador e relógio em UTC (pede reinício; use só em computador que também roda Linux). Remoção de aplicativos, do Edge e do OneDrive, recursos do Windows e plano de energia ainda não existem: dependem de decisão (`docs/superpowers/plans/2026-11-21-ajustes-do-windows-fase-3.md`).

## Fase 2: preferências de cada pessoa e mais ajustes da máquina

Os ajustes da coluna **Customize Preferences** (tema escuro, mostrar extensões e arquivos ocultos, alinhamento da barra, caixa de pesquisa, visão de tarefas, Bing na pesquisa, "Encerrar tarefa", teclas de aderência, aceleração do mouse e barras de rolagem) e o de apps em segundo plano mudam **a conta de cada pessoa**, não a máquina.

- **Só vale para quem está com a sessão aberta no computador no momento.** Quem não estava logado não é alterado, e nada é criado para essa pessoa. Quem entrar depois continua com as próprias preferências.
- O computador guarda o valor que **cada pessoa** tinha; **Desfazer** devolve a cada uma o que era dela. Se alguém entrar depois de aplicado, o Desfazer não mexe na conta dessa pessoa.
- O estado fica **Parcial** quando há pessoas com a sessão aberta que têm o ajuste e outras que não têm.
- Sem ninguém com a sessão aberta, o ajuste responde "não se aplica". Alguns efeitos só aparecem depois de a pessoa sair e entrar de novo (aceleração do mouse) ou de reabrir o Explorador de Arquivos.
- Mais ajustes da máquina: telemetria e relatórios de erro (sem mexer no envio de amostras do antivírus), widgets, detalhes na tela azul, mensagens detalhadas ao ligar, desfoque e tela de bloqueio, caminhos de arquivo longos.

## Pacotes e lotes (2026-12-04)

Na tela **Lotes** (admin e gestor escrevem; quem tem `ver_maquinas` só vê) dá para guardar uma lista de ajustes com nome (**pacote**) e aplicar ou desfazer essa lista em até 100 máquinas de um cliente de uma vez (**lote**). O servidor cuida da fila: uma máquina por vez recebe um ajuste, na ordem, e você pode fechar a tela. Se uma máquina falhar, só ela para; as outras seguem. Máquinas offline, com ações remotas desligadas, com agente legado ou já em outro lote são puladas com o motivo, e "Refazer puladas e com falha" faz um lote novo só com elas. Cancelar o lote tira da fila o que ainda não terminou; o que uma máquina já recebeu continua aplicado. Ajuste avançado ou sem desfazer pede a frase `sim quero aplicar em N máquinas`. Desenho: `docs/superpowers/specs/2026-12-04-lote-de-ajustes-design.md`.
