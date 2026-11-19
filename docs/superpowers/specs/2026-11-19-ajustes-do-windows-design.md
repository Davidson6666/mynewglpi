# Ajustes do Windows e programas da loja (2026-11-19)

Estado: **aprovado pelo David em 2026-11-19.** Nada disto foi construído ainda; a ordem de construção está no plano `docs/superpowers/plans/2026-11-19-ajustes-do-windows-fase-1.md`.

## Por quê

O David quer, dentro do gerenciador, o que o Windows Utility do Chris Titus oferece: aplicar e desfazer **ajustes** do Windows (privacidade, desempenho, interface, remoção de componentes, rede, recursos opcionais) e **instalar, atualizar, desinstalar e reinstalar programas**, nas máquinas, remotamente. A ferramenta dele é só a **lista de referência** do que existe ("engenharia reversa" das funções): **nenhum código dele é copiado nem executado**, e nunca se roda `irm | iex`. Tudo é escrito por nós, em um catálogo fixo.

Fontes da lista: [documentação](https://christitus.com/windows-tool/) e [tweaks.json](https://raw.githubusercontent.com/ChrisTitusTech/winutil/main/config/tweaks.json) do projeto dele (leitura). Na hora de construir cada ajuste, a chave do registro e o valor são conferidos um a um (fonte da Microsoft quando houver), nunca assumidos.

## Decisões do David (2026-11-19, "tudo está aprovado")

- Entram **todos os ajustes**, os essenciais e os **avançados**, cada um com **desfazer**.
- Entram **instalar, desinstalar, atualizar e reinstalar programas** (lista completa de apps, salva em `docs/`).
- Ficam **de fora** os itens que reduzem proteção ou executam código de fora (classe `excluido`, abaixo).
- **Mudança de regra:** o desenho de 2026-11-05 excluía "ajustes de privacidade e de registro, otimizadores". Esta decisão substitui essa linha. O resto daquele desenho continua valendo.

## Ideia central: um catálogo fixo, não uma ação por ajuste

O catálogo de ações remotas de hoje tem um código por ação (`servico_parar`, ...) e cada código passa por TypeScript, banco, migração e Go. Com mais de 70 ajustes isso explode. Em vez disso, **poucas ações novas levam um alvo**, como `servico_parar` já leva o nome do serviço:

| Ação | Alvo (do catálogo fixo) | O que faz |
|---|---|---|
| `ajuste_aplicar` | id de um ajuste | aplica |
| `ajuste_desfazer` | id de um ajuste | volta ao estado anterior |
| `ajuste_ler` | lista de ids (ou todos) | lê o estado atual, não altera nada |
| `programa_instalar` | id de um programa do catálogo | instala |
| `programa_atualizar` | id ou "todos" | atualiza |
| `programa_remover_catalogo` | id de um programa do catálogo | desinstala (os programas fora do catálogo continuam pela ação que já existe) |

Reinstalar = desinstalar e instalar na mesma ação (`programa_reinstalar`, um código a mais).

**O servidor só manda o id.** O id é conferido em três lugares (schema da API, função do banco e agente), como já é com o nome de serviço. Id desconhecido é recusado. O servidor nunca manda comando, caminho, chave de registro nem texto para executar.

## O catálogo de ajustes

Cada ajuste é uma entrada em código (as mesmas ids em `packages/shared` e em `apps/agente/internal/ajustes`), com:

- `id` (nosso, em português, ex.: `telemetria_desligar`), nome e explicação em português simples;
- `classe`: `essencial` ou `avancado` (avançado pede a frase de confirmação "sim quero aplicar", como o "sim quero desinstalar");
- `alcance`: `maquina` (vale para todos) ou `usuario` (cada perfil);
- `versoes`: Windows 10, 11, Home/Pro (fora delas a ação é recusada com motivo claro);
- `reinicia`: se pede reinício;
- `operacoes`: lista **tipada** do que faz, e a lista inversa para desfazer.

**Operações permitidas (e só estas):** gravar valor de registro em chave de uma lista fixa; mudar o tipo de início de um serviço (fora dos protegidos); desativar/ativar tarefa agendada por caminho fixo; remover pacote Appx por nome fixo; ativar/desativar recurso opcional do Windows (DISM, nome fixo); linha no arquivo `hosts` (bloco marcado); plano de energia (`powercfg`, argumentos fixos); apagar pasta/arquivo de uma lista fixa (limpeza). Nenhuma operação executa texto livre, shell ou script.

**Desfazer de verdade:** antes de aplicar, o agente guarda o **valor anterior** de cada item (`ajustes.json`, pasta protegida do agente) e o desfazer restaura exatamente isso. Sem registro anterior (máquina nova), usa o padrão do Windows que está no catálogo. Remoções (Edge, OneDrive, Appx) **não têm desfazer** e o painel diz isso antes.

**Estado:** `ajuste_ler` devolve, por ajuste, `aplicado`, `nao_aplicado`, `parcial` ou `desconhecido`. A tela mostra isso e atualiza depois de cada aplicação.

### Tabela de referência (nosso id, o que faz, origem, classe)

Origem = chave do `tweaks.json` do Chris (só para conferir). ⚠ = avançado no original.

| Id nosso | O que faz | Origem | Classe |
|---|---|---|---|
| `atividades_desligar` | para o envio de atividades do usuário, mantém o histórico da área de transferência | WPFTweaksActivity | essencial |
| `hibernacao_desligar` | desativa a hibernação | WPFTweaksHiber | essencial |
| `widgets_remover` | tira widgets da barra | WPFTweaksWidget | essencial |
| `busca_loja_ocultar` | oculta recomendações da Loja na busca do Iniciar | WPFTweaksDisableStoreSearch | essencial |
| `localizacao_desligar` | desliga rastreamento de localização | WPFTweaksLocation | essencial |
| `servicos_ajustar` | coloca serviços não essenciais em manual/desativado (lista fixa nossa) | WPFTweaksServices | essencial |
| `sugestoes_loja_reduzir` | reduz promoções e sugestões de apps | WPFTweaksConsumerFeatures | essencial |
| `telemetria_desligar` | desliga telemetria e relatórios de erro. **Não** mexe no envio de amostras do Defender | WPFTweaksTelemetry | essencial |
| `entrega_p2p_desligar` | impede subir atualizações para outros PCs | WPFTweaksDeliveryOptimization | essencial |
| `ponto_de_restauracao` | cria ponto de restauração | WPFTweaksRestorePoint | essencial |
| `encerrar_tarefa_barra` | "encerrar tarefa" no clique direito da barra | WPFTweaksEndTaskOnTaskbar | essencial |
| `wpbt_desligar` | desativa programas do fabricante no boot | WPFTweaksWPBT | essencial |
| `metadados_dispositivo_rede_bloquear` | impede apps ao conectar dispositivos | WPFTweaksPreventDeviceMetadataFromNetwork | essencial |
| `limpeza_de_disco` | limpeza e atualizações antigas | WPFTweaksDiskCleanup | essencial |
| `temporarios_apagar` | apaga temporários | WPFTweaksDeleteTempFiles | essencial |
| `bsod_detalhado`, `bateria_percentual`, `tema_escuro`, `extensoes_mostrar`, `ocultos_mostrar`, `logon_detalhado`, `barras_rolagem`, `mouse_aceleracao`, `numlock_ligado`, `encaixe_janelas`, `standby_rede`, `sleep_s3`, `bing_busca`, `logon_desfoque`, `tela_bloqueio_pular`, `teclas_aderencia`, `barra_alinhamento`, `barra_busca`, `barra_exibicao_tarefas`, `modo_jogo`, `caminhos_longos`, `outlook_novo`, `configuracoes_inicio`, `mpo` | alternâncias de interface e comportamento (ligar/desligar, cada uma com os dois sentidos) | WPFToggle\* e WPFMultiplaneOverlay | essencial, alcance `usuario` na maioria |
| `iniciar_antigo` | restaura o Menu Iniciar antigo (só versões em que existe) | WPFTweaksRevertStartMenu | avançado |
| `svchost_divisao_desligar` | desativa a divisão de processos svchost | WPFTweaksSvcHostSplitting | avançado |
| `brave_limpar` | desliga Rewards, Wallet, VPN e IA do Brave | WPFTweaksBraveDebloat | avançado |
| `edge_limpar` | telemetria e pop-ups do Edge. **Sem** bloquear a extensão do Defender | WPFTweaksEdgeDebloat | avançado |
| `edge_remover` | remove o Edge (sem desfazer) | WPFTweaksRemoveEdge | avançado |
| `onedrive_remover` | remove o OneDrive (sem desfazer) | WPFTweaksRemoveOneDrive | avançado |
| `inicio_galeria_remover` | tira Início e Galeria do Explorer | WPFTweaksRemoveHomeAndGallery | avançado |
| `efeitos_visuais_desempenho` | efeitos visuais para desempenho | WPFTweaksDisplay | avançado |
| `armazenamento_reservado_desligar` | desativa armazenamento reservado | WPFTweaksReservedStorage | avançado |
| `storage_sense_desligar` | desativa o Storage Sense | WPFTweaksStorage | avançado |
| `ia_do_windows_remover` | remove Copilot e Recall | WPFTweaksWindowsAI | avançado |
| `razer_bloquear`, `logi_bloquear`, `adobe_hosts_bloquear` | bloqueia instalação/servidores | WPFTweaksRazerBlock, LogiBlock, BlockAdobeNet | avançado |
| `notificacoes_desligar` | desliga todas as notificações | WPFTweaksDisableNotifications | avançado |
| `menu_contexto_classico` | menu de contexto antigo | WPFTweaksRightClickMenu | avançado |
| `ipv4_preferir`, `ipv6_desligar`, `teredo_desligar` | rede | WPFTweaksIPv46, DisableIPv6, Teredo | avançado |
| `indexacao_desligar` | desativa indexação de busca | WPFTweaksDisableSearchIndexing | avançado |
| `apps_segundo_plano_desligar` | desativa apps da Loja em segundo plano | WPFTweaksDisableBGapps | avançado |
| `explorer_autodescoberta_desligar` | desativa detecção automática de tipo de pasta | WPFTweaksDisableExplorerAutoDiscovery | avançado |
| `recomendacoes_iniciar_desligar` | recomendações do Iniciar | WPFToggleStartMenuRecommendations | avançado |
| `relogio_utc` | relógio do hardware em UTC (dual boot) | WPFTweaksUTC | avançado |
| `energia_desempenho_maximo_ligar` / `_desligar` | plano Ultimate Performance (recusado em notebook) | WPFAddUltPerf, WPFRemoveUltPerf | avançado |
| `dns_trocar` | define o DNS (Google, Cloudflare, OpenDNS, Quad9, AdGuard, padrão). O servidor manda a **opção da lista**, não o endereço | WPFchangedns | avançado |
| `dotnet_ativar`, `hyperv_ativar`, `midia_antiga_ativar`, `nfs_ativar`, `wsl_ativar`, `sandbox_ativar`, `f8_antigo_ativar`, `backup_registro_diario_ativar` | recursos opcionais do Windows (DISM). Pedem reinício | Config > Features | avançado |
| `windows_update_resetar`, `rede_resetar`, `sfc_dism`, `winget_reinstalar` | correções (as duas primeiras já existem como `rede_redefinir` e `correcao_profunda`: reaproveitar) | Config > Fixes | essencial |
| `windows_update_padrao`, `windows_update_so_seguranca` | política do Windows Update: padrão ou "adiar atualizações de recursos" | Updates | avançado |

## Fica de fora, de propósito (classe `excluido`)

Cada um reduz proteção ou executa código de fora. Entram só se o David decidir caso a caso, por escrito.

- **Desativar o BitLocker** (descriptografa o disco do cliente; LGPD).
- **Desligar o aviso de arquivos RDP não assinados.**
- **O&O ShutUp10++** (baixa e roda programa de terceiro a cada clique).
- **Desativar todas as atualizações do Windows.**
- **Login automático** (grava a senha do usuário em texto no registro).
- **Servidor OpenSSH** (abre uma porta de entrada na máquina do cliente).
- **Win11 Creator** (cria ISO: não é de máquinas em uso).
- Dentro de `telemetria_desligar` e `edge_limpar`: a parte que desliga o envio de amostras do Defender e bloqueia a extensão do Defender.

## Programas (instalar, atualizar, desinstalar, reinstalar)

- **Catálogo fixo** de programas (id nosso, nome, id do winget, categoria). A lista completa vem do projeto de referência e fica em `docs/catalogo-de-programas.md`; só entra o que tem id estável no winget.
- **Como instala:** `winget.exe` com argumentos fixos (`install --id <id do catálogo> --exact --silent --scope machine --accept-package-agreements --accept-source-agreements`). O id vem do **nosso catálogo**, nunca do servidor como texto. O servidor manda só o id nosso.
- **Ponto técnico a provar antes de prometer:** o winget nem sempre roda como SYSTEM (o executor) e não existe em alguns Windows Server. O desenho prevê: achar o `winget.exe` do pacote App Installer em `C:\Program Files\WindowsApps\Microsoft.DesktopAppInstaller_*`, e, se não houver, a ação responde "esta máquina não tem winget" (e `winget_reinstalar` o instala a partir do pacote oficial da Microsoft conferido por SHA-256). **Isto é testado numa VM antes de a primeira versão sair.**
- **Desinstalar um programa do catálogo** usa `winget uninstall`. Os que não estão no catálogo continuam pela ação `programa_desinstalar` de hoje (desinstalação silenciosa declarada pelo programa), com as mesmas travas (nunca o agente, o AnyDesk, o Defender/Segurança do Windows nem a proteção corporativa).
- **Listar:** o inventário já lista os programas instalados; "atualizar todos" vem do `winget upgrade`.

## Permissões, auditoria e limites

- Permissão **nova** `aplicar_ajustes` (aplicar e desfazer ajustes) e `gerenciar_programas` (instalar, atualizar, remover do catálogo). **Proposta:** admin e gestor; o técnico só **lê** o estado dos ajustes. O David decide.
- Cada aplicar/desfazer/instalar vai para a **auditoria** e para o **histórico da máquina** (quem, qual id, resultado), sem texto livre. As tabelas de histórico não mudam; só se acrescenta uma tabela de **estado atual** (`ajustes_da_maquina`: máquina, ajuste, estado, última mudança, por quem), por função do banco, com RLS e `cliente_id`, como as demais.
- **Lote:** aplicar um ajuste em várias máquinas, e **pacotes** (conjunto de ids, ex.: "Essenciais da loja") contam como **uma** ação para o limite de 20 ações por hora por máquina.
- A ação **avisa** quem está na máquina quando reinicia ou remove algo (lista `ACOES_QUE_AVISAM`, ampliada).
- **Nenhum** ajuste mexe nos serviços protegidos (lista atual), no agente nem no AnyDesk.

## Tela

- Aba **Ajustes** na máquina: ajustes agrupados (Privacidade, Desempenho, Interface, Remover e bloquear, Rede, Recursos do Windows, Correções, Atualizações), cada um com estado, **Aplicar** e **Desfazer**, explicação em português, e aviso de reinício quando houver.
- Aba **Programas**: busca no catálogo, botões **Instalar**, **Atualizar**, **Desinstalar**, **Reinstalar**.
- Em lote, na lista do cliente: marcar máquinas, escolher ajuste ou pacote.
- Mesmo padrão visual e de linguagem de tarefa das ações de hoje. Nada de rolagem horizontal no celular.

## Abordagens consideradas

1. **Rodar o script do Chris nas máquinas.** Recusada: executa código de fora, muda com o tempo sem ninguém ver e sem desfazer uniforme.
2. **Uma ação remota por ajuste** (mais de 70 códigos). Recusada: explode migração, banco, tela e testes.
3. **Catálogo fixo com ações que levam o id (a escolhida).** Poucas ações, o catálogo é dado em código, cada ajuste tem teste, desfazer e estado.

## Ordem de construção (cada fase sai numa versão do agente, pela atualização automática)

1. **Motor e primeiro lote:** catálogo, operações tipadas (registro e serviço), estado, desfazer, auditoria, permissões, aba Ajustes, ajustes de **alcance máquina** (privacidade, desempenho essencial).
2. **Alternâncias de interface** (alcance `usuario`, por perfil).
3. **Remover e bloquear** (Appx, Edge, OneDrive, hosts) e **energia**.
4. **Rede** (IPv6, DNS por lista) e **recursos do Windows** (DISM) e **Windows Update** (política).
5. **Programas** (winget): catálogo, instalar, atualizar, remover, reinstalar; antes, a prova do winget como SYSTEM numa VM.
6. **Pacotes e lote** (conjuntos de ajustes e programas).

## Como se prova que funciona

- Testes de unidade em Go com um **registro e serviços de mentira** (cada ajuste: aplicar, ler, desfazer, idempotente, valor anterior restaurado, versão errada recusada).
- Testes de **regras** em `internal/regras` que travam: só as operações permitidas existem; nenhuma recebe texto do servidor; nenhum ajuste toca serviço protegido; nenhum item `excluido` está no catálogo; o catálogo do TypeScript e o do Go têm os mesmos ids.
- Testes de API e do banco (id inválido recusado em três camadas, permissão, RLS e isolamento entre clientes).
- **Prova numa máquina virtual do Windows** (a bancada `apps/agente/teste-vm` já existe) antes de publicar cada versão, e depois numa máquina real da loja. Nada é "pronto" sem a prova na máquina.

## Decisões do David sobre as pendências (2026-11-19)

1. **Permissões:** `aplicar_ajustes` e `gerenciar_programas` só para admin e gestor; o técnico só lê o estado. **Sim.**
2. **Itens `excluido`:** ficam de fora, inclusive login automático e OpenSSH. **Sim.** (A tela do original mostra BitLocker, aviso de RDP não assinado e O&O ShutUp10++; os três ficam de fora por esta decisão.)
3. **winget:** sem winget na máquina, a instalação responde "sem winget" e `winget_reinstalar` resolve. **Sim.**
4. **Fase 1:** começa pelo motor e pelos ajustes de alcance máquina. **Sim.**
5. **Cobertura:** "contanto que tenha todos os tweaks que estão mostrando" (telas do original, 2026-11-19). O catálogo cobre todos, menos os três acima.

## Cobertura da tela do original (conferida em 2026-11-19)

A tela do Windows Utility tem estes itens. O catálogo precisa ter um id para cada um, e um teste confere isso contra esta lista (para o catálogo nunca ficar para trás).

- **Essential Tweaks:** Activity History, BitLocker (EXCLUÍDO), ConsumerFeatures, Delivery Optimization, Disk Cleanup, End Task With Right Click, File Explorer Automatic Folder Discovery, Hibernation, Location Tracking, Microsoft Store Recommended Search Results, Prevent Device Companion Apps, Restore Point, Services Set to Manual, Start Menu Previous Layout, Telemetry, Temporary Files, Widgets, WPBT.
- **Advanced Tweaks:** Adobe URL Block List, Background Apps, Brave Debloat, Date & Time UTC, Disable Reserved Storage, File Explorer Home and Gallery, IPv6 Disable, IPv6 Set IPv4 as Preferred, Logitech Download Assistant, Edge Debloat, Edge Remove, OneDrive Remove, Razer Auto-Install, RDP Unsigned File Warnings (EXCLUÍDO), Right-Click Menu Previous Layout, Storage Sense, svchost.exe Splitting, System Tray Notifications & Calendar, Teredo, Visual Effects Best Performance, Windows AI Disable And Remove, Windows Search Indexing, O&O ShutUp10++ (EXCLUÍDO), DNS Set to.
- **Customize Preferences:** BSoD Verbose, Dark Theme, Long Paths, File Explorer Extensions, Hidden Files, Game Mode, Lock Screen Disable, Logon Acrylic Blur, Logon Verbose, Outlook New Version, Mouse Acceleration, Num Lock on Startup, S0 Sleep Network Connectivity, S3 Sleep, Scrollbars Always Visible, Settings Home Page, Start Menu Bing Search, Start Menu Recommendations, Sticky Keys, System Tray Battery Percentage, Taskbar Centered Icons, Taskbar Search Icon, Taskbar Task View Icon, Window Snapping, Multiplane Overlay.
- **Performance Plans:** Ultimate Performance Profile Enable e Disable.
- **Botões:** Run Tweaks (aplicar os marcados), Undo Selected Tweaks (desfazer os marcados), que viram **aplicar e desfazer em lote** na nossa tela.

Na tela original, *Start Menu Previous Layout* e *File Explorer Automatic Folder Discovery* aparecem em "Essential"; o catálogo segue a classe da tela (essencial), não a do `tweaks.json`.
