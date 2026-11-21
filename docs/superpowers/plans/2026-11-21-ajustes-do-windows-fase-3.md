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

## Parte 2: decisões do David

1. Pacotes **Appx** (remover aplicativos da Loja, como Xbox e Notícias): o jeito é o PowerShell (`Remove-AppxPackage`), hoje proibido no agente, ou o `dism.exe` com a lista fixa (já permitido com argumentos fixos; remove o pacote "provisionado", que vale para contas novas, e não o já instalado). Qual?
2. **Edge e OneDrive** (sem desfazer): o OneDrive tem desinstalador próprio (`OneDriveSetup.exe /uninstall`, um programa novo para o executor). Remover o Edge não é suportado pela Microsoft e pode quebrar o WebView2 de outros programas. Fazer, e como?
3. **Recursos do Windows (DISM)** e **armazenamento reservado**: usam o `dism.exe` (já permitido) com nomes fixos. Liberar?
