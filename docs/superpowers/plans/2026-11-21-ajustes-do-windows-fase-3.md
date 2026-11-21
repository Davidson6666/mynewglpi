# Ajustes do Windows, fase 3 (parte 1: só registro)

**Spec:** `docs/superpowers/specs/2026-11-19-ajustes-do-windows-design.md` (fase 3, "remover e bloquear e energia"). Pedido do David em 2026-11-21 ("segue com a fase 3").

## Por que em duas partes

A fase 3 do desenho junta dois tipos de coisa:

1. **Só registro** (políticas do Windows, do Edge e do Brave; chaves de cada perfil). Cabe nas operações que já existem, sem mudar o que o executor pode fazer. **Feito aqui (agente 0.28.0).**
2. **Inicia programa ou remove pacote** (pacotes Appx, remoção do Edge e do OneDrive, recursos opcionais pelo DISM, armazenamento reservado, plano de energia, bloqueio por arquivo `hosts`). Cada um muda a lista do que o executor pode fazer e alguns **não têm desfazer**. **Não foi feito: espera a decisão do David** (perguntas abaixo).

## Parte 1: sete ajustes, todos da classe avançada

`ia_do_windows_remover` (políticas do Copilot e do Recall; nada é desinstalado), `edge_limpar` (11 políticas do Edge; nada de SmartScreen nem extensão do Defender), `brave_limpar` (4 políticas do Brave), `notificacoes_desligar`, `storage_sense_desligar`, `inicio_galeria_remover` (cada perfil carregado) e `relogio_utc` (pede reinício; só para quem usa Linux junto).

- Valores e nomes conferidos nas referências de política da Microsoft, do Edge e do Brave. Chaves novas na lista fixa: `SOFTWARE\Policies\Microsoft\Edge`, `SOFTWARE\Policies\BraveSoftware\Brave` (máquina) e, por perfil, `PushNotifications`, `StorageSense\Parameters\StoragePolicy` e as duas classes `{e88865ea…}` (Galeria) e `{f874310e…}` (Início).
- Migração 0067: sete linhas no catálogo.
- Travas: `internal/regras/ajustes_test.go` (`TestOCatalogoSoCitaOEdgeComoPolitica`: o catálogo nunca cita dado de navegador); as duas travas gerais que varrem palavras (`coleta_test.go`, `regras_test.go`) ganharam uma exceção **só para `internal/ajustes/catalogo.go`**: o nome "Edge" (chave de política) e o nome de política `ShowMicrosoftRewards`, que contém as letras "wmic" por acaso.

## Ficou de fora de propósito (por isso a parte 2 pergunta)

- **Menu de contexto clássico:** o truque exige **apagar uma chave** do registro para desfazer (`InprocServer32`). Nossas operações só gravam e removem valores; apagar chave é uma operação nova.
- **Divisão do svchost:** o valor depende da memória da máquina (não é constante do catálogo).
- **Efeitos visuais, autodescoberta do Explorador, recomendações do Iniciar:** gravam valor binário ou apagam chaves de pasta. Não tratamos.
- **Bloqueio de servidores da Adobe por `hosts`:** bloqueia a verificação de licença da Adobe, o que quebra Adobe legítimo e serve de contorno de licença. **Recomendo não fazer.** Razer e Logitech por `hosts`: baixo valor.
- **Plano de energia (Desempenho Máximo):** possível pela API de energia do Windows, sem iniciar programa. Fica para a parte 2.

## Parte 2: construída (decisões do David, 2026-11-21)

O David respondeu: (1) **"pode abrir a exceção pro agente"** (PowerShell para os pacotes); (2) **OneDrive entra, Edge não**; (3) DISM **liberado**; (4) plano de energia **junto com os outros**. Construído no agente 0.28.0, migração 0068:

- **26 ajustes novos** (todos avançados): 16 grupos de apps da Loja (sem desfazer), `onedrive_remover` (sem desfazer), 6 recursos do Windows (`dotnet`, `hyperv`, `midia_antiga`, `nfs`, `wsl`, `sandbox`; pedem reinício, têm desfazer), `armazenamento_reservado_desligar`, `backup_registro_diario_ativar` (registro) e `energia_desempenho_maximo`.
- **Mecanismo, e por que ele é estreito** (travado em `internal/regras/ajustes_programas_test.go`): o PowerShell só roda **constantes** do arquivo, com o nome do pacote por variável de ambiente (não no texto), ambiente montado do zero, lista curta de cmdlets. A lista de pacotes removíveis é fechada (27 nomes) e nenhum componente protegido (Loja, Fotos, Calculadora, Bloco de Notas, Terminal, Segurança do Windows, runtimes, instalador do winget `Microsoft.DesktopAppInstaller`) pode entrar. Recursos: lista fechada de 11 nomes.
- **O que o David decidiu sem eu perguntar de novo (decisão de projeto minha, marcada para ele conferir):** o DISM **não é usado**: os recursos e o armazenamento reservado vão pelo mesmo PowerShell (`Enable-WindowsOptionalFeature`, `Set-WindowsReservedStorageState`), porque o texto de saída do `dism.exe` muda com o idioma do Windows e os estados do PowerShell não. Assim a exceção é uma só.
- **OneDrive:** recusa (nada removido) se a Área de Trabalho, os Documentos ou as Imagens de algum perfil carregado estão dentro da pasta do OneDrive. A explicação na tela diz que arquivos que só existem na nuvem deixam de abrir aqui. Só os perfis carregados são conferidos.
- **Sem desfazer:** `Ajuste.SemDesfazer` no agente (recusa o Desfazer antes de tocar em qualquer coisa, e não guarda valor anterior), lista `AJUSTES_SEM_DESFAZER` no contrato, a tela bloqueia o botão Desfazer e avisa "Não tem volta" na confirmação.
- **Plano de energia:** cria uma cópia do plano "Ultimate Performance" com nome próprio, ativa, e o desfazer reativa o plano anterior e apaga **só** o que tem o nome do ajuste. Recusa em notebook (bateria).
- **Tempo:** remover pacotes e ligar recursos pode levar minutos (o .NET 3.5 baixa do Windows Update). Aplicar e desfazer: executor 28 min, agente espera 30, o banco mantém a máquina ocupada 35 (migração 0068), a tela espera até 35 por ajuste. A leitura: 5 min.
- **Fora, por escrito:** remover o Edge (a pedido do David), o bloqueio da Adobe, o menu de contexto clássico (precisa apagar chave), a divisão do svchost (valor depende da memória), `f8_antigo` (precisa do `bcdedit`).
- **Provado:** suíte Go inteira; scripts passam no **analisador de sintaxe do PowerShell** de verdade; leituras reais do registro (armazenamento reservado, OneDrive); `Get-Command` confirma que todos os cmdlets existem. **Não provado numa máquina real** (precisa de administrador): remover um pacote, ligar um recurso, desinstalar o OneDrive e o ciclo do plano de energia (esta máquina de desenvolvimento é notebook, o teste do plano foi pulado).

## (Histórico) Perguntas que levaram a essas decisões

1. Pacotes **Appx** (remover aplicativos da Loja, como Xbox e Notícias): o jeito é o PowerShell (`Remove-AppxPackage`), hoje proibido no agente, ou o `dism.exe` com a lista fixa (já permitido com argumentos fixos; remove o pacote "provisionado", que vale para contas novas, e não o já instalado). Qual?
2. **Edge e OneDrive** (sem desfazer): o OneDrive tem desinstalador próprio (`OneDriveSetup.exe /uninstall`, um programa novo para o executor). Remover o Edge não é suportado pela Microsoft e pode quebrar o WebView2 de outros programas. Fazer, e como?
3. **Recursos do Windows (DISM)** e **armazenamento reservado**: usam o `dism.exe` (já permitido) com nomes fixos. Liberar?
