# Saúde da máquina, reparos, laudo, serviços e desinstalação (2026-11-05)

## Por quê

O David quer no sistema, no mínimo, o que mostram dois vídeos: o **Naven Diagnóstico** (laudo com nota de 0 a 100, saúde, falhas e sugestões em ordem de importância) e o **Fixyfier** (reparos de um clique e uma caixa de ferramentas do Windows). Pediu também duas ações novas: **parar um serviço**, como no gerenciador de tarefas, e **desinstalar um programa**. A nota e o orçamento já existem (`2026-11-05-nota-e-orcamento-design.md`); este desenho dá dados novos à nota e ações novas à equipe. Como o agente se atualiza sozinho desde a 0.18.0, tudo chega às máquinas sem nova rodada no campo.

## Decisões do David

- **Tudo** dos dois vídeos, mais o que for útil (2026-11-05).
- **Exceção ampliada:** o agente pode rodar, além do `msinfo32.exe`, `sfc.exe`, `dism.exe`, `chkdsk.exe`, `netsh.exe` (só os dois resets), `UsoClient.exe` (só a busca) e `cleanmgr.exe`, sempre de System32, com argumentos fixos, nunca com texto vindo do servidor como comando, nunca shell nem script.
- **Novas ações:** parar, iniciar e reiniciar um serviço; desinstalar um programa.

## O que fica de fora, de propósito

Ajustes de privacidade e de registro, "otimizadores", desligar o Defender, instalar drivers, encerrar processos por nome (só serviços), e qualquer comando livre.

## Bloco 1: Saúde (coleta nova, só leitura, sem programa externo)

O agente lê pelas funções do Windows (WMI e IOCTL) e manda no inventário, em campos novos e opcionais (o contrato continua aceitando agentes antigos):

| Grupo | O que | De onde |
|---|---|---|
| Disco | falha prevista (SMART), temperatura, horas ligado, desgaste do SSD/NVMe, erros de leitura | `MSFT_StorageReliabilityCounter`, `MSStorageDriver_FailurePredictStatus` |
| Bateria | capacidade de projeto e atual (% de desgaste), ciclos | `BatteryStaticData`/`BatteryFullChargedCapacity` |
| Falhas (30 dias) | telas azuis, desligamentos inesperados, erros de disco, travamentos de programa | Log de eventos (System e Application, IDs fixos) |
| Windows | data da última atualização instalada, reinício pendente, ativação, firewall, BitLocker | WMI e registro (chaves fixas) |
| Windows 11 | TPM 2.0, Secure Boot, UEFI | `Win32_Tpm`, registro de Secure Boot |
| Uso | dias desde o último reinício, programas que iniciam com o Windows, memória e disco em uso | APIs do Windows e chaves Run fixas |

**Na nota (regra nova, além da aprovada):** disco com falha prevista −40 ("Trocar o disco com urgência e fazer backup"); desgaste do SSD acima de 90% −20; mais de 3 telas azuis em 30 dias −15; desligamentos inesperados −5; bateria com mais de 50% de desgaste −5 (só notebook); sem atualização há mais de 60 dias −10; não compatível com Windows 11 entra como sugestão, sem tirar ponto. O que não vier (agente antigo, máquina sem bateria) não tira ponto.

**Na ficha:** grupo "Saúde" com cada item, em linguagem simples, e o histórico de falhas por dia.

## Bloco 2: Reparos (catálogo fixo, executor)

Novas ações no catálogo, com confirmação, histórico e lote, iguais às de hoje:

- `correcao_rapida`: temporários, DNS, lixeira de todos os perfis, cache de download do Windows Update.
- `correcao_profunda`: a rápida, mais `DISM /Online /Cleanup-Image /RestoreHealth`, `sfc /scannow` e `chkdsk C: /scan` (só leitura, online). Leva até 1 hora: prazo próprio.
- `rede_redefinir`: `netsh winsock reset` e `netsh int ip reset` (pede reinício; avisa).
- `windows_update_buscar`: `UsoClient StartScan`.
- `servico_parar`, `servico_iniciar`, `servico_reiniciar` (ver bloco 4).
- `programa_desinstalar` (ver bloco 5).

O resultado volta em código e números (arquivos, bytes, "SFC encontrou e corrigiu"), nunca o texto da saída do programa.

## Bloco 3: Laudo da máquina (PDF)

Na ficha, "Baixar laudo": nota e faixa, resumo da máquina (modelo, processador, memória, disco, Windows), saúde, falhas, sugestões em ordem de importância e a data. Mesmas regras do PDF de orçamento: nada de IP, usuário, AnyDesk ou serial. Gerar o laudo vai para a auditoria.

## Bloco 4: Serviços

Na aba Agente, na lista de serviços do inventário, os botões **Parar**, **Iniciar** e **Reiniciar** (permissão `executar_acoes_remotas`). O servidor manda só o **nome do serviço**, validado (`^[A-Za-z0-9_.-]{1,80}$`) e conferido na lista do último inventário da máquina; o executor confere de novo e usa o gerenciador de serviços do Windows (sem programa externo). **Lista protegida, nunca mexível:** os serviços do próprio agente e os essenciais do Windows (RpcSs, DcomLaunch, LSM, Winlogon, EventLog, Schedule, Dhcp, Dnscache, WinDefend, mpssvc, wuauserv só reiniciar, entre outros, fixos no código). Encerrar processos por nome fica de fora.

## Bloco 5: Desinstalar programa

Na lista de programas do inventário, o botão **Desinstalar**, com confirmação que pede para digitar o nome do programa. O servidor manda só o **nome exibido** (até 200 caracteres, texto simples), conferido na lista do último inventário; o executor procura esse nome nas chaves de desinstalação da máquina (o mesmo lugar de onde ele foi lido) e **nunca executa texto vindo do servidor**:
- programa **MSI** (chave com o código do produto): `msiexec.exe /x {código} /qn /norestart`, de System32.
- **outros**: só se o programa declara uma desinstalação silenciosa (`QuietUninstallString`); senão, a ação recusa com "este programa não tem desinstalação sem tela".

Nunca desinstala o próprio agente, o AnyDesk (é o acesso da equipe) nem o antivírus.

## Bloco 6: Alertas

Quando o inventário trouxer disco com falha prevista ou desgaste acima de 90%, a equipe recebe um aviso no **sino** do sistema, uma vez por máquina e problema. O Telegram fica para depois (a regra de hoje só leva chamados).

## Ordem de construção

1. Saúde (agente, contrato, ficha, nota). 2. Reparos e serviços (agente, catálogo, telas). 3. Desinstalação. 4. Laudo. 5. Alertas. Cada parte sai numa versão do agente, pela atualização automática.

## Decisões do David sobre as pendências (2026-11-05)

Aprovado: desinstalar também programas que não são MSI, **só** pela desinstalação silenciosa que o próprio programa declara (`QuietUninstallString`), nunca pela forma com tela. A lista de serviços protegidos fica como proposta.

### Texto original das pendências

- **Desinstalar programas que não são MSI** com a desinstalação silenciosa que o próprio programa declara: isso roda o desinstalador do fabricante (fora de System32). Proposta: **sim**, só quando o programa declara a forma silenciosa; nunca a forma com tela.
- A lista de serviços protegidos (proposta acima).

## Acréscimo (decisão do David, 2026-11-05): BitLocker e temperatura do processador

- **BitLocker** entra na coleta normal, lido pela propriedade do volume que o Explorador de Arquivos usa (`System.Volume.BitLockerProtection` do disco C:, pela API do shell), sem WMI e sem privilégio.
- **Temperatura do processador**: exceção aberta pelo David para o WMI (`MSAcpi_ThermalZoneTemperature`, namespace `rootWMI`), só no **executor** (que tem privilégio), pela ação `medir_temperatura`, a pedido da equipe. Muitos desktops não informam: o resultado é "sem informação". O coletor do agente continua sem WMI.


## Acréscimo (decisão do David, 2026-11-05): leitura privilegiada da saúde pelo executor, uma vez por dia

O coletor roda pela conta limitada `NT SERVICE\CybertecAgente`, que não lê o SMART, o log do NVMe, o log de eventos nem a bateria. A saúde fica em duas metades:

- **Coletor (sem privilégio):** dias ligado, memória em uso, TPM, UEFI, Secure Boot, ativação, firewall, reinício pendente e nomes dos programas que iniciam com o Windows.
- **Executor (`CybertecExecutor`, LocalSystem):** uma vez por dia, antes do inventário, o agente o liga com a leitura fixa `ler_saude`. Ele só lê (falha prevista e NVMe dos discos, bateria, contagem de eventos de 30 dias, data da última atualização, BitLocker), grava números num arquivo da pasta protegida do agente e para. Nada é apagado, alterado ou executado. Fica travado por teste de regras. É a primeira vez que o executor roda sem um pedido da equipe.

## Acréscimo (decisão do David, 2026-11-06): antivírus de terceiros podem ser desinstalados; a confirmação é uma frase

- **Antivírus:** "o AnyDesk pode continuar não sendo desinstalável, mas os antivírus sim: às vezes eles usam um Avast da vida e não serve de nada além de ocupar espaço". Saem da lista de programas protegidos: Avast, AVG, Kaspersky, ESET, Bitdefender, McAfee, Norton, Avira, Sophos, Malwarebytes, Trend Micro, Symantec, Panda e F-Secure. Continuam protegidos: o agente, o AnyDesk, a proteção que faz parte do Windows (Defender, Segurança do Windows) e a proteção corporativa que o time de segurança do cliente gerencia (CrowdStrike, SentinelOne, Cortex XDR), que mantive protegida por prudência em hospitais. Sem um antivírus de terceiros, o Windows Defender volta a proteger a máquina sozinho.
- **Confirmação:** em vez de digitar o nome do programa, o técnico digita **"sim quero desinstalar"** (maiúsculas e espaços a mais não importam). Continua sendo um ato deliberado, e é a mesma frase para qualquer programa.
