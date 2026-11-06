# Agente legado para Windows 7 e Server 2008 R2 (2026-11-06)

Estado: **rascunho para aprovação do David**. Nada foi construído. Respostas do David em 2026-11-06: há máquinas de **32 e de 64 bits**; **não existe VM nem máquina com Windows 7 para testar** ("vai ter que fazer no escuro").

## Por quê

O agente atual é feito com Go 1.27, que só roda em Windows 10 e Server 2016 ou mais novos. O David tentou instalar num Server 2008 e o instalador quebrou (o PowerShell 2.0 não tem `$PSScriptRoot`); mesmo corrigindo o script, o `agente.exe` não roda lá. Clientes (hospitais, escritórios) ainda têm máquinas com Windows 7 e servidores 2008 R2. O David quer **essas máquinas no inventário**, junto das outras, e tolera que o experimento não dê certo ("se não der certo, não é tanto problema").

## Decisões do David (2026-11-06)

- Um agente **separado**, só para Windows antigos. O agente atual não é tocado.
- **Só inventário.** Sem ações remotas, sem saúde, sem temperatura, sem reparos.
- Piso: **Windows 7 SP1 e Server 2008 R2**. XP, Vista e o 2008 comum ficam de fora ("troca logo essa bomba").
- No sistema, essas máquinas aparecem **na mesma lista**, com um **filtro** para separá-las.
- Se não funcionar, apaga-se a pasta e fica tudo como estava.

## Objetivos, não objetivos, o que seria falha

**Objetivos:** a máquina se cadastra com o mesmo código (`IMPL-…` ou de 16 letras), aparece na lista do cliente, manda inventário e batimento, tem nota (só pelo inventário), ID do AnyDesk, histórico e chamados como as outras, e se atualiza sozinha com atualização assinada.

**Não objetivos:** ações remotas, saúde (SMART, bateria, log de eventos, BitLocker), temperatura, Windows Update, msinfo32, atalho "Abrir chamado" do desktop (decidir no plano se é barato), qualquer coisa em XP/Vista/2008 comum, Linux e macOS.

**Seria falha mesmo que funcionasse:** mexer no agente atual ou no pacote `internal/` dele; uma atualização do agente novo chegar a uma máquina antiga (ou o contrário); enfraquecer a verificação de assinatura ou a de certificado para "dar certo" no Windows 7; o servidor passar a aceitar agente sem credencial.

## Abordagens consideradas

- **A. Pasta própria `apps/agente-legado` (Go 1.20), copiando só o essencial. ESCOLHIDA pelo David.** Isola o risco. Custo: um pouco de código copiado, que pode divergir.
- B. O mesmo código com Go 1.20 em tudo: obriga a baixar o `go.mod` do agente em produção e trocar bibliotecas. Descartada.
- C. Biblioteca comum extraída: refatoração grande no agente que funciona, por um agente que talvez não dê certo. Descartada.
- Agente em PowerShell 2.0: difícil de assinar e proteger, e o projeto proíbe script com texto do servidor. Descartado.

## O agente legado

**Onde:** `apps/agente-legado/`, com `go.mod` próprio (`go 1.20`), `golang.org/x/sys` preso numa versão que compila no Go 1.20, módulo `cybertec/agente-legado`. Sem `slices`, `maps`, `slog`, `min`/`max` embutidos, `errors.Join` e o resto do que veio depois do Go 1.20. Compilado com **Go 1.20.14** (a última do 1.20; baixada do site oficial go.dev, e o David vê nome, origem e soma antes de instalar, como pede o CLAUDE.md).

**Programa único, mesmo desenho de serviços, menos peças:** o serviço principal (conta virtual `NT SERVICE\CybertecAgente`, sem privilégios extras) e o **atualizador** (privilégio de administrador só durante a troca, sem rede, que repete as verificações sozinho). **Não há executor.** Sem executor, nada no agente legado roda programa do Windows.

**O que coleta (a mesma forma do inventário atual, os mesmos campos obrigatórios, os grupos novos e opcionais omitidos):** hostname, fabricante, modelo, serial, processador, núcleos, memória, sistema e build, discos fixos (letra, tamanho, livre, tipo), MAC e IPv4, programas instalados (só nome, versão, editor), serviços (só nome e estado), usuário ativo, AnyDesk (só o ID). Só funções do Windows 7 em diante (registro, `GetAdaptersAddresses`, `GlobalMemoryStatusEx`, `GetLogicalProcessorInformationEx`) e **nenhum WMI**. Tipo de disco (SSD ou HD) e monitores só entram se o Windows 7 der a informação sem WMI; se não der, o campo vai vazio (o inventário já aceita).

**Identidade e segredos:** igual ao atual: token guardado com DPAPI, impressão digital da máquina, nunca senha do AnyDesk, nunca conteúdo de arquivo.

**Instalação:** o `agente-legado.exe` faz tudo (confere, instala, registra). O `INSTALAR.bat` só o chama, porque o PowerShell 2.0 não tem `Get-FileHash`, `Test-NetConnection` nem `$PSScriptRoot`. O código de registro vem do mesmo lugar de hoje (variável de ambiente no modo silencioso, nunca na linha de comando).

**Certificados e TLS (risco principal):** o Go traz o próprio TLS 1.2, mas no Windows lê as autoridades raiz do repositório do sistema. Um Windows 7 sem atualização pode não ter a raiz que a Render usa. Plano: o agente verifica o servidor com o repositório do Windows e, **só se isso falhar por falta de raiz**, com um conjunto pequeno de raízes públicas embutidas (as da cadeia da Render e do Let's Encrypt). Nunca desliga a verificação. A cadeia exata é conferida na VM.

## O servidor

- **Plataformas novas** em `PLATAFORMAS_AGENTE`: `windows-legado-amd64` e `windows-legado-386` (o David tem máquinas das duas). Migração troca as restrições (`agente_versoes_plataforma`, `agente_distribuicao_plataforma`). As rotas de atualização já recebem a plataforma como parâmetro.
- **Coluna nova `agentes.plataforma`**, padrão `windows-amd64`, preenchida no registro e na implantação por um campo opcional `plataforma` que só o agente legado manda. O aviso de atualização do batimento, hoje fixo em `windows-amd64`, passa a usar a plataforma gravada do agente. Assim a atualização do agente novo nunca chega a máquina antiga, e o contrário também não.
- **"Versões do agente" (`/configuracoes/agente`):** um seletor de plataforma; cada uma tem a sua versão oferecida. A publicação continua assinada com as mesmas chaves (o manifesto assinado já leva a plataforma).
- **Lista de máquinas:** filtro **"Windows antigo"** (agente legado). **Ficha:** aviso "Agente legado: só inventário. Ações remotas e saúde não existem nesta máquina" e, no diagnóstico, a regra que já existia (`windows_sem_suporte`: Windows 7 e 8 perdem 30 pontos, sugestão de atualizar para o Windows 11 ou trocar a máquina; não foi preciso criar outra). Ações remotas: o servidor recusa o pedido para máquina de agente legado, com mensagem clara em português, em vez de deixar na fila para sempre.
- **Isolamento e permissões:** nada muda. A coluna é por agente; os testes de isolamento atuais continuam valendo, e entra um teste de que o filtro respeita a carteira do técnico.

## Testes e como saberemos que funciona

- Compilação cruzada com Go 1.20 e testes de unidade do que não depende do Windows (montagem do inventário, contrato, verificação de assinatura, fila).
- Teste de contrato contra a API de teste, igual ao do agente atual.
- Teste de que o pacote do agente legado **não** importa nada de `apps/agente/internal` e de que não tem WMI nem executor (como o `internal/regras` faz hoje).
- **Sem VM (decisão do David: fazer no escuro).** Por isso o desenho troca o critério de "pronto". O agente legado só é dado como **"construído e conferido no que dá, ainda não provado em Windows 7"**. Só vira "pronto" quando rodar de verdade numa máquina com Windows 7, e o sistema mostra isso (a versão publicada fica **sem ser a estável** até alguém confirmar).
- **O que se confere no escuro:** (1) lista de toda função do Windows que o agente chama (carregadas por nome também), cada uma checada na documentação da Microsoft como existente no Windows 7 / Server 2008 R2, num teste que falha se entrar uma função fora da lista; (2) o executável de 32 e de 64 bits compila com Go 1.20 e abre no Windows 11 (`versao`, `executar` contra a API de teste), o que prova a lógica, não o Windows 7; (3) o programa nunca roda comando do Windows e nunca grava fora da própria pasta e do serviço.
- **Primeira prova real, com risco pequeno:** instalar numa **única** máquina que o David alcance (de preferência da própria loja, com AnyDesk), antes de qualquer cliente. O agente só lê e só envia; o pior caso é não iniciar ou não conectar, e o `remover` tira tudo. O resultado (log do agente) volta para eu corrigir.
- **Se ele aparecer um dia:** uma VM Windows 7 SP1 (ISO e licença) permite fechar o teste de ponta a ponta; o Windows 7 não é mais distribuído pela Microsoft, então qualquer ISO de outra fonte passa antes pela aprovação do David (CLAUDE.md, seção 11).

## O que fica para quem constrói

Escolha das versões das bibliotecas que compilam no Go 1.20; como ler tipo de disco sem WMI; quais raízes embutir; nome dos arquivos e das telas; se o atalho do desktop entra.
