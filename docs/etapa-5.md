# Etapa 5: Agente de coleta (Go) — documento de decisões

> **ESTADO (2026-10-20): DECISÕES APROVADAS PELO DAVID, com as respostas registradas na seção "Decisões do David" no fim. Passo 1 (servidor e contrato, sem Go) **aprovado pelo David em 2026-10-20**, com as decisões confirmadas e três cobranças (seção "Passo 1: aprovado"). **Passo 2 (agente em Go, Windows, só o batimento) escrito e testado no computador de desenvolvimento em 2026-10-22; o roteiro da máquina virtual NÃO foi executado, e o passo 2 NÃO está concluído** (seção "Passo 2: o agente em Go"). Regra do David, que continua valendo: o agente roda na máquina do cliente com privilégio alto e é o ponto de maior risco do projeto até aqui, então as decisões abaixo são aprovadas **antes** de qualquer linha de código. Cada decisão tem a recomendação, as alternativas, o que já foi verificado e o que ainda precisa de teste em máquina real.
>
> **Quem faz o quê nesta etapa (regra do David):** o modelo principal escreve o código do agente e faz a revisão de segurança, sem exceção. O modelo leve pode ajudar com testes de formatação, leitura de saídas longas e a documentação de instalação. Nada que toque em conta do serviço, assinatura, token, criptografia da fila, atualização ou leitura do AnyDesk vai para o modelo leve.

## 0. O que já existe e o que esta etapa NÃO muda

Do que as etapas 1 a 4 deixaram pronto (ver `docs/glossario.md`):

- **Correção (2026-10-20):** a versão anterior deste texto dizia que as tabelas `agentes` e `inventario_snapshot` já existiam. **Não existiam**: só estavam descritas em `docs/glossario.md`. A migração `0022_agente.sql` (passo 1) as cria, junto com `codigos_registro` e `tentativas_registro`.
- Já existiam: as colunas `maquinas.status_agente` (só `sem_agente`) e `ultimo_contato_em` (somente leitura para a aplicação) e os tipos de evento de máquina `instalacao_agente`, `revogacao_agente`, `troca_usuario`, `troca_anydesk`, `troca_sistema`, `troca_ip`, `troca_hardware`. Os valores de ID do AnyDesk nunca saem em exportação, relatório ou log.
- Regras que valem para o agente como para todo o sistema (`CLAUDE.md` §5): token de agente só como hash; senha de acesso remoto não é armazenada (só o ID do AnyDesk); coletar só metadados de inventário, nunca conteúdo de arquivos; isolamento entre clientes por RLS; tabelas de histórico somente de inserção; nada de segredo no código.
- O portal do cliente mostra "Não informado" no status da máquina até esta etapa; depois mostrará "Online" ou "Offline" (função `statusMaquinaParaCliente` já prevê).
- A ficha da máquina deve indicar a **origem** de cada valor (manual ou coletado), pendência registrada na etapa 2.

**Princípios do agente (valem para todas as decisões):**

1. **Só empurra dados para fora, nunca aceita ordens.** O agente não abre porta, não escuta conexão e **não tem nenhum canal para executar comando** que venha do servidor. O acesso remoto continua sendo do AnyDesk, fora do agente. Um servidor comprometido não consegue mandar o agente fazer nada.
2. **Privilégio mínimo que funcionar**, medido em máquina real, não suposto.
3. **A máquina nunca decide a quem os dados pertencem:** o servidor descobre a máquina pelo token, nunca por um campo que o agente envie. Um agente comprometido só consegue mentir sobre a **própria** máquina.
4. **Falhou a verificação, recusa e mantém o que funciona.** Em nenhum ponto "na dúvida, instala" ou "na dúvida, aceita".

## Ameaças consideradas

| Ameaça                                                           | Resposta                                                                                                                                                                                                 |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Alguém copia o token do disco de uma máquina                     | Token guardado cifrado com chave ligada à conta do serviço (D1, D3), revogável pelo servidor; token preso à impressão digital da máquina: o mesmo token vindo de outra máquina é bloqueado e avisa (D3). |
| Imagem de disco clonada para várias máquinas (comum em lojas)    | A impressão digital muda: o servidor recusa o token clonado, a equipe vê o aviso e gera um código novo (D3).                                                                                             |
| Código de registro vazado                                        | Uso único, expira em 24 horas, preso a uma máquina cadastrada, revogável pela equipe, só o hash fica no servidor, tentativas erradas limitadas por endereço (D3).                                        |
| Atualização maliciosa (servidor ou rede comprometidos)           | Assinatura própria (Ed25519, chave pública dentro do binário) **mais** assinatura do Windows; versão só sobe; falhou, recusa e mantém (D7).                                                              |
| Escalada de privilégio local (arquivo trocado em pasta gravável) | Binário em pasta só de administrador; dados em pasta com permissão só do serviço; quem instala atualização é um componente mínimo separado (D7).                                                         |
| Agente enviando dado a mais (ou dado que não devia)              | Lista fechada de campos (D4), validada por esquema estrito no servidor, que recusa chave desconhecida.                                                                                                   |
| Servidor falso (alguém se passando por ele)                      | Só HTTPS, validando o certificado do servidor com as raízes do sistema; nenhum redirecionamento para outro domínio aceito.                                                                               |
| Dado de um cliente aparecendo em outro                           | Rotas do agente só escrevem na máquina do token; testes de isolamento obrigatórios antes de o passo ser considerado pronto.                                                                              |

**Regra de rede do agente:** o texto completo, com os testes que a garantem, está em "Passo 2: o agente em Go" (seção "Regra de rede do agente"). Em uma linha: **não escuta em nenhuma porta; a única conexão de saída é HTTPS para o servidor configurado, com o certificado verificado, sem proxy e sem seguir redirecionamento; não existe como desligar isso.**

---

## D1. Conta do serviço no Windows

**Recomendação: conta virtual de serviço dedicada (`NT SERVICE\CybertecAgente`), sem privilégios extras.** Nunca SYSTEM, a menos que um teste em máquina real prove que algo indispensável não funciona sem isso, e então a exceção é aprovada pelo David e limitada ao componente mínimo.

**Alternativas:**

| Opção                                                       | Prós                                                                                                                                          | Contras                                                                                                                                              |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| **SYSTEM** (LocalSystem)                                    | Lê tudo, nada falha por permissão.                                                                                                            | É a conta mais poderosa da máquina: qualquer falha do agente vira controle total da máquina do cliente (hospital, advocacia). Rejeitada como padrão. |
| **LocalService**                                            | Privilégio baixo, conhecida.                                                                                                                  | Compartilhada com outros serviços do sistema (uma falha em outro serviço herda); credenciais de rede anônimas.                                       |
| **Conta virtual `NT SERVICE\CybertecAgente`** (recomendada) | Identidade própria, sem senha para gerenciar, criada junto do serviço, permissões de arquivo só para ela, sem privilégio de login interativo. | Pouco conhecida; precisa testar cada fonte de dado com ela.                                                                                          |
| Conta local ou de domínio dedicada                          | Controle total pelo administrador.                                                                                                            | Senha para guardar e girar; lojas pequenas costumam não ter domínio; mais coisa para dar errado.                                                     |

**O que já foi medido, nesta máquina de desenvolvimento (Windows 11 Pro, build 26300, usuário NÃO elevado, ou seja, a aproximação mais próxima de uma conta de pouco privilégio que pude testar sem criar serviço):**

| Fonte de dado                                                                      | Resultado sem privilégio                         |
| ---------------------------------------------------------------------------------- | ------------------------------------------------ |
| Modelo, fabricante e memória (`Win32_ComputerSystem`)                              | funciona                                         |
| Número de série da BIOS (`Win32_BIOS`)                                             | funciona                                         |
| Processador, sistema operacional, discos locais, placas de rede com IP (`Win32_*`) | funciona                                         |
| Programas instalados (chaves `Uninstall` do `HKLM`)                                | funciona (165 itens)                             |
| Serviços (nome e estado) e o caminho do executável de cada um                      | funciona (313 serviços)                          |
| Usuário da sessão atual (`quser`)                                                  | funciona                                         |
| Estado do antivírus (`SecurityCenter2`)                                            | funciona                                         |
| Atualizações instaladas (`Get-HotFix`)                                             | funciona                                         |
| **Estado do BitLocker**                                                            | **ACESSO NEGADO sem administrador**              |
| ID do AnyDesk (`AnyDesk.exe --get-id`)                                             | funciona (código 0, 9 dígitos)                   |
| `%ProgramData%\AnyDesk\system.conf` (onde está o ID)                               | legível por `BUILTIN\Users` (leitura e execução) |

**Consequência:** quase todo o inventário vem **sem** privilégio. O que exige administrador (BitLocker) **fica fora da primeira versão** (D4), em vez de justificar uma conta mais poderosa.

**O que ainda precisa de teste em máquina real, com a conta virtual de verdade (precisa de administrador para criar o serviço, por isso não foi feito aqui):** (1) `NT SERVICE\CybertecAgente` consegue consultar a sessão do usuário atual por `WTSEnumerateSessions`/`WTSQuerySessionInformation` (uma conta de serviço pode ser tratada diferente da conta de um usuário); (2) WMI e registro continuam funcionando com ela; (3) `AnyDesk.exe --get-id` funciona quando chamado por ela (o AnyDesk fala com o próprio serviço); (4) a pasta de dados do agente fica protegida (só ela e os administradores). **Protocolo:** máquina de teste ou máquina virtual, com a escolha do David de qual; criar o serviço, rodar cada coletor, anotar passou/falhou por fonte. **Critério:** se (1) ou (3) falharem, o fallback é pedir o dado por outro caminho com a mesma conta (por exemplo, o arquivo de configuração, D5); só se nenhum caminho funcionar a exceção para SYSTEM entra, aprovada pelo David e restrita a um componente que só lê aquele dado.

**Endurecimento do serviço (sempre):** sem privilégios adicionais (`RequiredPrivileges` vazio), tipo de SID restrito, reinício automático em falha, **nenhuma porta aberta**, dados em `C:\ProgramData\Cybertec\Agente\` com permissão só para o serviço e os administradores, binário em `C:\Program Files\Cybertec\Agente\` gravável só por administradores.

**Decisão do David:** aprovar a conta virtual como padrão, o critério de fallback e qual máquina faz o teste.

---

## D2. Assinatura do binário (certificado de code signing)

**O problema (confirmado pelo David):** sem assinatura, o Windows alerta na instalação (SmartScreen) e algumas proteções tratam o arquivo como suspeito; e, sozinha, a assinatura do Windows é a única prova de origem **que o sistema operacional entende**.

**O que pesquisei (fontes de fornecedores de certificados e do mercado, não de documento oficial do Windows; a conferir antes de comprar):**

- Desde **1º de junho de 2023** o fórum das autoridades certificadoras exige que a chave privada de um certificado de assinatura de código fique em **hardware** (token USB entregue pela autoridade ou HSM na nuvem). **Não existe mais arquivo `.pfx` baixável.** Isso afeta a automação: assinar num servidor de build exige HSM na nuvem ou token físico.
- Desde 2024 o certificado **EV deixou de ter o atalho automático** da reputação do SmartScreen: a reputação se constrói por volume de downloads do mesmo arquivo e do mesmo editor, com EV ou OV. EV continua sendo exigido para assinar **drivers** e em alguns processos de compra; o agente não é driver.
- Um fornecedor informa que, **a partir de 1º de março de 2026**, a validade máxima de um certificado de assinatura passou a ser de **460 dias** (não confirmei no documento do fórum): contar com **renovação anual** e com a assinatura funcionando no processo de build.
- Existe também o serviço de assinatura gerenciado da Microsoft (Azure, "Trusted Signing"/"Artifact Signing"); a **disponibilidade por país** muda, e não confirmei se atende empresas no Brasil. **A conferir.**
- Certificados de assinatura de código da cadeia **ICP-Brasil** não são, que eu saiba, confiados pelo Windows para esse fim; **a conferir** antes de descartar ou aceitar qualquer emissor nacional.

**Opções:**

| Opção                                                                                                             | Custo e prazo                                                                                                                                                                        | Observação                                                                                    |
| ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| **A. OV de uma autoridade conhecida (DigiCert, Sectigo, SSL.com, Certum), com assinatura na nuvem** (recomendada) | Cotação a fazer com 3 emissores (**não tenho preço verificado**). Validação da empresa (CNPJ e verificação de endereço e telefone) costuma levar de dias a semanas. Renovação anual. | Assina no processo de build sem token físico; reputação do SmartScreen se constrói com o uso. |
| B. Serviço de assinatura gerenciado da Microsoft                                                                  | Custo mensal baixo, **se** atender empresas no Brasil.                                                                                                                               | A conferir; seria a opção mais simples se disponível.                                         |
| C. Não assinar                                                                                                    | Zero.                                                                                                                                                                                | **Só para máquinas de teste**, com atualização automática desligada. Nunca em cliente real.   |

**macOS:** conta de desenvolvedor da Apple e **notarização** (obrigatória para o Mac aceitar o programa sem alerta). **Linux:** pacote com assinatura (chave GPG própria) e hash publicado.

**Importante: a prova de que o arquivo é nosso não depende só do certificado.** A atualização do agente verifica **também** uma assinatura própria (Ed25519, D7), que funciona mesmo antes de existir certificado. O certificado do Windows serve para o sistema operacional e o SmartScreen aceitarem o instalador e para a verificação do editor; não é a única barreira.

**Decisão do David:** comprar ou não o certificado, de qual emissor (com as cotações) e quando. Prazo realista: **começar a validação da empresa já**, porque é o item mais lento e não bloqueia o início do trabalho do servidor.

---

## D3. Registro (enrollment): código de uso único, token da máquina

Concordo com a forma que o David descreveu. Detalhes propostos:

1. **Quem gera:** técnico ou gestor com a permissão de editar máquinas, na **ficha de uma máquina já cadastrada** ("Gerar código de instalação"). O código fica preso àquela máquina e àquele cliente.
2. **O código:** 16 caracteres (alfabeto sem letras confundíveis), mostrado **uma vez** na tela, com cópia. Vale **24 horas** (decisão do David, 2026-10-20) e **um uso**; a equipe pode revogá-lo, e se vencer sem uso gera outro. Um código novo substitui o anterior. No servidor guarda-se **só o hash** (como as senhas e os tokens). Máximo de 5 tentativas erradas **por endereço IP** em 15 minutos (o código errado não aponta para nenhum registro, então não há como contar "por código"); código inexistente, vencido, usado ou revogado respondem exatamente igual.
3. **O registro:** o agente envia o código e a **impressão digital da máquina** (hash de `MachineGuid` combinado com o **UUID e o número de série do SMBIOS**; nunca o valor puro). _Desvio registrado em 2026-10-22, aprovado pelo David: o texto original dizia `MachineGuid` + série da BIOS; o UUID foi acrescentado porque a série vem vazia em muitas máquinas e em VMs._ O servidor, se o código vale: marca o código como usado, cria a linha em `agentes` e devolve o **token da máquina** (256 bits aleatórios), **uma vez**. O servidor guarda **só o hash do token**. Evento `instalacao_agente` na ficha e na auditoria.
4. **O token no disco:** cifrado com chave ligada à conta do serviço (no Windows, DPAPI no contexto dessa conta), em pasta com permissão só do serviço. Nunca em log.
5. **Cada chamada do agente:** `Authorization: Bearer <token>` por HTTPS; comparação em tempo constante; o servidor recalcula o hash, acha o agente, confere que não está revogado e que a impressão digital bate. **Impressão digital diferente com o mesmo token = clone:** o servidor recusa, avisa a equipe e o token é revogado ("`revogacao_agente`"), pedindo código novo.
6. **Revogar:** botão na ficha ("Revogar agente"); efeito imediato; o agente que recebe 401 para de enviar e fica em espera (não tenta registrar sozinho).
7. **Limites das rotas do agente:** limite de chamadas por token e por IP; tamanho máximo do corpo; esquema estrito.

**Modelo de dados do passo 1 (aprovado pelo David em 2026-10-20):** tabelas novas `agentes` (com a impressão digital), `codigos_registro`, `tentativas_registro` e `inventario_snapshot` (histórico, só inserção), a coluna `maquinas.campos_coletados` (origem de cada valor) e o valor `com_agente` em `status_agente`. Nenhuma tabela de histórico existente foi alterada.

---

## D4. Lista exata de dados coletados

**Regra:** só o que está nesta tabela. O servidor valida o envio com um esquema **estrito** e **recusa** qualquer chave que não esteja aqui. A lista só cresce por uma nova rodada de aprovação do David.

**Lista aprovada pelo David em 2026-10-20** (ela substituiu a proposta anterior; o contrato exato, com tipos e limites, está em `packages/shared/src/agente.ts` e em `docs/agente-contrato.md`):

| Grupo    | Campo                                                                         | De onde (Windows)           | Observação                                                                                                                                                            |
| -------- | ----------------------------------------------------------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Máquina  | Nome da máquina (hostname)                                                    | API do sistema              |                                                                                                                                                                       |
| Hardware | Fabricante e modelo                                                           | WMI `Win32_ComputerSystem`  |                                                                                                                                                                       |
| Hardware | Número de série da máquina                                                    | WMI `Win32_BIOS`            | Alimenta `maquinas.serial` **só se estiver vazio** e se nenhuma outra máquina do mesmo cliente tiver o mesmo serial.                                                  |
| Hardware | Processador (modelo e núcleos)                                                | WMI `Win32_Processor`       |                                                                                                                                                                       |
| Hardware | Memória total                                                                 | WMI                         |                                                                                                                                                                       |
| Hardware | Discos: nome (letra), tipo, tamanho, espaço livre e **número de série**       | WMI                         | O cadastro da etapa 2 usa o serial. Sem nomes de arquivo nem pastas.                                                                                                  |
| Sistema  | Nome, versão, build e arquitetura                                             | WMI `Win32_OperatingSystem` | Alimenta `sistema_operacional`.                                                                                                                                       |
| Sistema  | **Data da última atualização instalada**                                      | `Get-HotFix` equivalente    | Só a data (dia).                                                                                                                                                      |
| Rede     | **Endereço MAC só da interface principal**                                    | WMI                         | Ajuda a achar máquina duplicada. As outras interfaces não entram.                                                                                                     |
| Rede     | Endereços IPv4 internos das placas ativas (o da interface principal primeiro) | WMI                         | Alimenta `ip_interno`.                                                                                                                                                |
| Software | Nome, versão e **editor** de cada programa                                    | Registro `Uninstall`        | Sem caminho de instalação, sem comando de desinstalação, sem data de instalação por usuário.                                                                          |
| Serviços | **Só nome e estado** (rodando ou parado)                                      | Gerenciador de serviços     | Sem nome de exibição, sem tipo de início, sem caminho nem linha de comando (carregam caminhos e nomes de usuário).                                                    |
| Usuário  | Nome de conta (login) do usuário da sessão ativa, **somente ele**             | WTS                         | Nada de lista de contas. Alimenta `usuario_atual`. É dado pessoal do funcionário do cliente: segue as regras de retenção e de pedido do titular (`docs/retencao.md`). |
| AnyDesk  | ID do AnyDesk (8 a 12 dígitos), **sem senha**                                 | D5                          | Alimenta `anydesk_id`; nunca em log nem em exportação; na tela da equipe só aparece por "Mostrar ID" (com registro).                                                  |
| Agente   | Versão do agente e tempo desde o início do serviço                            | O próprio agente            |                                                                                                                                                                       |

**Saíram da proposta anterior, por não estarem na lista do David** (voltam só se ele aprovar): estado do antivírus, quantidade de atualizações instaladas, hora do último boot, fuso horário, nome de exibição e tipo de início dos serviços.

**Fora da primeira versão por exigir administrador:** estado do BitLocker (medido: acesso negado sem privilégio).

**Nunca coletado (proibido por regra, com teste que varre o código atrás de chamadas a essas fontes):** conteúdo de arquivo; nome de arquivo ou pasta de usuário; histórico, favoritos, cookies, senhas ou extensões de navegador; e-mail; lista de usuários além do atual; processos em execução e suas linhas de comando; variáveis de ambiente; redes Wi-Fi e senhas salvas; conexões de rede abertas; documentos recentes; qualquer senha, hash, chave ou token (inclusive os do AnyDesk); captura de tela, teclado ou câmera.

**Como e quando envia:** batimento a cada 5 minutos (só "estou vivo" e versão: o servidor atualiza `ultimo_contato_em`); inventário completo a cada 24 horas e na hora em que o agente inicia, e **quando muda** o usuário atual, o IP ou o ID do AnyDesk (os campos que geram `troca_*`). **Online ou offline não é gravado:** é calculado na hora de mostrar (online se o último contato tem até 15 minutos), porque um valor gravado ficaria errado no instante em que o agente parasse. Tamanho máximo do inventário: **512 KB** (corpo da requisição e restrição no banco).

**Como o servidor trata:** o inventário vai para `inventario_snapshot` (histórico) e atualiza os campos operacionais da máquina marcando a origem como "coletado"; cada mudança gera o evento `troca_*` certo (já existem). Regra de conflito entre valor digitado à mão e valor coletado (implementada no passo 1): o coletado vence nos campos de inventário e o valor manual anterior fica no evento `troca_*`; **exceções:** o serial digitado nunca é trocado (só se preenche quando está vazio), e um valor vazio nunca apaga o que existe (usuário, IP, sistema e AnyDesk só são trocados por valor presente). A ficha mostra a origem de cada valor ("Coletado pelo agente" ou "Digitado"); uma edição manual de um campo coletado o devolve para "Digitado". Inventário idêntico ao último (comparando só a parte estável: sem tempo ligado e sem espaço livre) não é guardado de novo. **A confirmar pelo David:** as duas exceções.

---

## D5. Leitura do ID do AnyDesk

**Windows (verificado nesta máquina real):**

- **Método principal:** executar `C:\Program Files (x86)\AnyDesk\AnyDesk.exe --get-id` e **capturar a saída** (a documentação oficial do AnyDesk diz que o comando "não imprime direto no console; deve ser capturado por um script"). Aqui: executado por usuário não elevado, código de saída 0, saída com 9 dígitos. A documentação não diz se precisa de administrador ou do serviço rodando: **testar com a conta do serviço (D1)**.
- **Fallback:** a pasta `%ProgramData%\AnyDesk\` tem `system.conf` (legível por `BUILTIN\Users`), e nele existe a linha `ad.anynet.id=<dígitos>` (conferido nesta máquina, **sem imprimir o conteúdo**). O fallback lê esse arquivo **linha a linha, retém só a linha da chave `ad.anynet.id` e descarta todas as outras na hora, sem registrar nenhuma em log**.
- **O que o agente nunca faz:** nunca abre `service.conf` (é onde ficam os dados de senha de acesso não atendido); nunca lê outra chave de `system.conf`; **nunca chama** `--set-password`, `--remove-password`, `--with-password`, `--add-profile`, `--set-auth` nem qualquer opção de senha; nunca grava nada nos arquivos do AnyDesk. Teste automatizado varre o código atrás desses nomes de opção e desses nomes de arquivo.
- **Validação:** só aceita o valor se for composto apenas de dígitos (8 a 12); senão envia "não encontrado". Se o AnyDesk não está instalado, ou está em modo portátil, o campo fica vazio: o agente **não adivinha**.
- Existe também `%APPDATA%\AnyDesk\system.conf` por usuário; **não é usado** (pertence à sessão do usuário, não ao serviço).

**macOS e Linux (NÃO verificado; precisa de máquina real de cada um):**

- Linux: a documentação oficial lista `anydesk --get-id`. A conferir: caminho do executável, se funciona como a conta do serviço, e onde fica o arquivo de configuração (a conferir; há indício de `/etc/anydesk/`, e `service.conf` guarda hash de senha, portanto nunca é lido).
- macOS: **não achei** a interface de linha de comando documentada para macOS. A conferir: se `AnyDesk --get-id` existe dentro do pacote do aplicativo e onde fica `system.conf` no Mac (em `Library/Application Support` ou `~/.anydesk`, **sem confirmação**).
- Até haver confirmação em máquina real, **o agente de macOS e Linux não lê o ID** (campo vazio); ninguém inventa caminho.

**Registro da conferência:** cada sistema ganha, neste documento, uma linha "data, máquina, método que funcionou, conta que rodou" depois do teste real.

---

## D6. Fila offline

- **O que fica guardado quando não há rede:** só o **inventário mais recente** e os **eventos de mudança** (usuário, IP, ID do AnyDesk) que ainda não foram entregues. Batimentos **não** entram na fila (um batimento velho não vale nada).
- **Limites:** no máximo **20 itens**, **2 MB** no total e **7 dias**; passou de qualquer limite, descarta o **mais antigo** primeiro (nunca para de coletar, nunca cresce sem fim, nunca enche o disco do cliente).
- **Criptografia em disco:** AES-256-GCM (biblioteca padrão do Go), com chave protegida pela conta do serviço (Windows: DPAPI; macOS: chaveiro do sistema; Linux: arquivo `0600` do usuário do serviço). Arquivo em pasta só do serviço. A fila **não guarda o token**; o token fica em arquivo separado.
- **Entrega:** ao voltar a rede, envia do mais antigo ao mais novo; cada item leva uma **chave de envio única** (a mesma ideia da abertura de chamado), de modo que reenvio depois de uma resposta perdida não duplica registro no servidor.
- **Arquivo corrompido ou que não decifra:** o agente **apaga e segue** (trata como fila vazia), registra só o código do problema e **nunca entra em laço de falha**.
- **Desinstalar** apaga fila, token e pasta de dados.

---

## D7. Atualização do próprio agente

**Regra do David:** verificação de assinatura antes de instalar; falhou, recusa e mantém a versão atual.

**Desenho proposto:**

1. O agente pergunta ao servidor, a cada 6 horas (com atraso aleatório), qual a versão estável. A resposta é um **manifesto**: versão, endereço do arquivo, tamanho, SHA-256 e **assinatura Ed25519** do manifesto.
2. Baixa para uma pasta de preparo e verifica, **nesta ordem, e qualquer falha recusa**: (a) tamanho e SHA-256 do arquivo conferem com o manifesto; (b) a assinatura Ed25519 confere com a **chave pública que está dentro do binário** (duas chaves embutidas, para poder trocar de chave sem perder as máquinas); (c) **no Windows**, a assinatura Authenticode do arquivo é válida e o editor é o nosso (depois que existir certificado, D2); (d) a versão é **maior** que a atual (sem volta para versão antiga) e não menor que o mínimo aceito.
3. **Falhou qualquer verificação:** **recusa, mantém a versão atual**, apaga o arquivo baixado, registra só o motivo por código e avisa o servidor (evento de falha de atualização). Não tenta a mesma versão de novo por 24 horas.
4. **Passou:** o componente de instalação troca o programa, sobe o serviço novo e confere que ele fala com o servidor; **se não falar em 5 minutos, volta sozinho para a versão anterior**, que fica guardada.
5. **Chave de emergência:** o servidor pode pausar a distribuição (versão estável "nenhuma") a qualquer momento.

**O ponto delicado (privilégio):** o serviço roda com pouco privilégio (D1) e o programa fica em pasta que só administrador grava; portanto o serviço **não consegue trocar o próprio arquivo**, e é bom que não consiga (se conseguisse, uma falha dele permitiria plantar código que roda a cada boot). **Proposta:** um segundo componente mínimo, **o instalador de atualização**, que roda com privilégio de administrador **só durante a troca** (tarefa agendada de uma execução), **não faz nenhuma chamada de rede**, e **repete sozinho as verificações (a) a (d)** sobre o arquivo preparado, sem confiar no que o agente já verificou. É pouco código e é o que mais precisa de revisão.

**Alternativa e recomendação de ordem:** na **primeira versão a atualização é manual** (o técnico instala o novo instalador assinado), e a atualização automática entra num passo próprio, **depois** do certificado (D2) e da revisão do instalador de atualização. Isso põe o agente em campo sem a parte de maior risco, e a atualização automática só liga quando houver teste de falha de verificação para cada ponto (a)-(d). **Decisão do David:** aceitar essa ordem ou exigir atualização automática já na primeira versão.

---

## D8. Versão do Go e dependências

**Conferência no site oficial, feita em 2026-10-20** (`https://go.dev/dl/?mode=json` e `https://go.dev/doc/devel/release`). A afirmação anterior deste documento ("a mais nova é go1.27.2") **estava desatualizada**: a go1.27.2 saiu em 2026-10-08 e a **go1.27.3 saiu em 2026-10-19**.

| Versão       | Saída      | Estável       | O que as notas de versão dizem                                                              |
| ------------ | ---------- | ------------- | ------------------------------------------------------------------------------------------- |
| **go1.27.3** | 2026-10-19 | sim           | "security fixes to the `crypto/x509` package"                                               |
| go1.27.2     | 2026-10-08 | (substituída) | segurança em `go` command, `crypto/tls`, `html/template`, `net/http`, `net/textproto`, `os` |
| go1.26.10    | 2026-10-19 | sim           | "security fixes to the `crypto/x509` package"                                               |
| go1.26.9     | 2026-10-08 | (substituída) | segurança nos mesmos pacotes da 1.27.2                                                      |

**Suporte:** a política oficial é que cada versão maior é suportada até saírem duas versões maiores mais novas; com a 1.27 como a mais nova, a 1.26 e a 1.27 recebem correções de segurança (isto é inferência minha da regra escrita, a página não lista as suportadas). A 1.25 não.

**Recomendação: go1.27.3**, com uma **exceção declarada à regra dos 15 dias** (que vale para bibliotecas de terceiros, não para o compilador): a regra escolheria versões **sem** as correções de segurança de `crypto/tls`, `net/http` e `crypto/x509`, justamente os pacotes com que o agente valida o certificado do servidor e fala HTTPS. O risco de uma versão com um dia de vida (uma regressão) é menor que o de ficar sem essas correções, e a go1.26.10 é a alternativa se a 1.27.3 se mostrar instável. **O David deve confirmar esta exceção.** No dia em que o passo 2 começar, o agente confere de novo o site e usa a versão mais nova da linha 1.27 que existir.

**Checksums (SHA-256) do site oficial, conferidos com o arquivo baixado:** a soma do `go1.27.3.windows-amd64.zip` foi **recalculada sobre o arquivo baixado** (79.010.309 bytes) e é igual à publicada. O compilador **ainda não foi instalado** (só baixado numa pasta de trabalho para a conferência).

| Arquivo (go1.27.3)                                                       | Tamanho (bytes) | SHA-256                                                            |
| ------------------------------------------------------------------------ | --------------- | ------------------------------------------------------------------ |
| `go1.27.3.windows-amd64.zip` (**usado no desenvolvimento**; recalculado) | 79010309        | `f26081f438319757f8a1b46d7d0b2c5ec7583d4038e485e0aa725cfde7885fff` |
| `go1.27.3.windows-amd64.msi`                                             | 66146304        | `89ec8325f667c674fe1b94a5a88e26932aa12323589881927ff54da99d4b7faa` |
| `go1.27.3.linux-amd64.tar.gz`                                            | 70588678        | `65efbc80fdc1fa2cd2631cad5b481777a68e8725f34e89f50fc6ac714e379b40` |
| `go1.27.3.darwin-arm64.tar.gz`                                           | 68196737        | `dd3908cf20959d798c1e06ebe5b72213f0505ce01373b40ce3110975a6cd99c2` |
| `go1.27.3.darwin-amd64.tar.gz`                                           | 71697771        | `b6f8e931e4ab497fcde6da8ae4499a58f9d258e55c8a80824a516eae5950a750` |
| (alternativa) `go1.26.10.windows-amd64.zip`                              | 75004774        | `7ecd2d7260e82c59bcbd7f1077a07cee2dea607295b858df67195a1e4e09629b` |

**Versão fixada no passo 2 (registrada em 2026-10-22, ANTES de instalar):**

- Conferido em 2026-10-22 no site oficial: **go1.27.3 continua a mais nova da linha 1.27** (o índice oficial lista só ela como estável nessa linha). O David confirmou a exceção à regra dos 15 dias na ordem do passo 2 ("a go1.27.3 é a exceção declarada na D8"). **Versão fixada: go1.27.3.**
- Fontes (todas oficiais, nenhum espelho): `https://go.dev/dl/` (página HTML) e `https://go.dev/dl/?mode=json` (o mesmo índice em JSON), ambas lidas em 2026-10-22. O arquivo vem de `https://go.dev/dl/go1.27.3.windows-amd64.zip`.
- SHA-256 do `go1.27.3.windows-amd64.zip` na página HTML **e** no JSON: `f26081f438319757f8a1b46d7d0b2c5ec7583d4038e485e0aa725cfde7885fff` (iguais entre si e iguais ao registrado em 2026-10-20). A soma do arquivo baixado é conferida **antes** de extrair; se divergir, nada é instalado.
- Caminho de instalação no computador de desenvolvimento do David: ver o `README.md` ("Collection agent").

**Instalado em 2026-10-22:** o `go1.27.3.windows-amd64.zip` baixado de `https://go.dev/dl/` teve o SHA-256 recalculado (`f26081f4...5fff`, igual ao da página e ao do JSON) **antes** de ser extraído em `C:\Users\david\ferramentas\go1.27.3\go` (pasta do usuário, sem administrador, fora do repositório; `go version` = `go1.27.3 windows/amd64`). **Dependência:** `golang.org/x/sys` **v0.49.0**, publicada em 2026-10-06 (16 dias em 2026-10-22: cumpre os 15 dias), com `go.sum` no repositório e `go mod verify` ok. **Ferramenta de desenvolvimento** (fora do binário): `govulncheck` v1.8.0 (publicado em 2026-09-08), instalado em `C:\Users\david\ferramentas\go-tools`. O `staticcheck` foi **aprovado pelo David em 2026-10-22** como ferramenta de desenvolvimento (fora do binário e do `go.mod`): instalado o 2026.2.2 (v0.8.2, de 2026-10-12, 10 dias; a v0.8.1 não lê o Go 1.27), em `C:\Users\david\ferramentas\go-tools`. Desvio dos 15 dias a confirmar.

- **Como fixar:** `go.mod` com `go 1.27.3` e `toolchain go1.27.3`; compilador instalado do arquivo oficial **com a conferência acima**; compilação com `GOTOOLCHAIN=local`, `GOFLAGS=-mod=readonly`, `-trimpath`, `CGO_ENABLED=0` (binário estático); `go.sum` versionado; **sem** `replace`; `go mod verify` e **`govulncheck`** (ferramenta oficial do projeto Go) na verificação de cada passo, como o `pnpm audit` do portal. O caminho de instalação será registrado no README quando o compilador for instalado.
- **Dependências, regra:** primeiro a **biblioteca padrão** (criptografia, HTTP, JSON, Ed25519, AES-GCM, SHA-256 já estão nela). Cada dependência de fora precisa de aprovação do David com nome, origem e para que serve, versão **exata**, **pelo menos 15 dias** de publicada, mantida, e `govulncheck` limpo. **`golang.org/x/sys` está aprovado** (subprojeto oficial do Go: serviço do Windows, registro, serviços, WTS e DPAPI), com `go.sum` no repositório. Para o WMI (hardware) há duas saídas: uma biblioteca de terceiros para COM/WMI (a avaliar, com a mesma regra) **ou** chamar as APIs do Windows diretamente com `x/sys` (mais código, nenhuma dependência de terceiros). **Recomendação: sem biblioteca de terceiros se a quantidade de código ficar razoável.**
- **Não usar:** chamada a PowerShell ou a programas externos para coletar (cada um é um desvio fácil de abusar), exceto o `AnyDesk.exe --get-id` (D5), que é o método oficial.
- **Onde vive o código:** `apps/agente/` no repositório, módulo Go próprio, com testes (`go test`, `go vet`, `staticcheck`, formatação). O `pnpm` não conhece Go: scripts de raiz chamam os comandos do Go.

---

## D9. Ordem e passos

**Ordem do David (concordo): Windows primeiro, depois macOS e depois Linux.**

Passos propostos, cada um com portão: testes automatizados, testes de isolamento (os do servidor) e revisão de segurança do modelo principal antes de passar ao seguinte.

1. **Servidor e contrato do agente, sem Go.** (Foco da primeira conferência com o David.) Tabelas novas aprovadas (D3), rotas de registro, batimento e inventário, esquema estrito dos dados (D4), token só como hash, impressão digital e revogação, limites, auditoria e eventos (`instalacao_agente`, `revogacao_agente`, `troca_*`), tela da ficha ("Gerar código", "Revogar", origem do valor, online/offline). Testado com um **cliente de agente falso** nos testes (o padrão do Telegram falso). Testes de isolamento: um token só escreve na própria máquina; nunca lê nada; outro cliente nunca é tocado; código expirado, reaproveitado e adivinhado.
2. **Esqueleto do agente em Go** (mais, do lado do servidor, o **alerta de serial divergente** e a **rotina de retenção do inventário**, abaixo): configuração, registro, batimento, armazenamento seguro do token, serviço do Windows com a conta virtual, **sem coletar nada ainda**; teste em máquina real da conta (D1).
3. **Coletores do Windows** (D4), um por vez, cada um com teste (saída fixa de exemplo) e teste em máquina real; leitura do AnyDesk (D5) confirmada.
4. **Fila offline** (D6).
5. **Instalador e desinstalador** (com a criação do serviço e da pasta de dados com as permissões certas); documentação de instalação para o técnico (o modelo leve ajuda aqui).
6. **Atualização automática** (D7), só depois do certificado e da revisão do instalador de atualização.
7. **macOS** e 8. **Linux:** repetir 2 a 5, depois de confirmar o AnyDesk em máquina real de cada um (D5).

**Acrescentado em 2026-10-20, por cobrança do David:**

- **Alerta de serial divergente (passo 2).** O serial digitado nunca é trocado pelo coletado (pode ser o patrimônio ou o número da nota). Quando o serial coletado for **diferente** do digitado, a ficha mostra um alerta para a equipe decidir (aceitar o coletado, manter o digitado). A decisão fica registrada no histórico da máquina. Com teste de API e de navegador.
- **Rotina de retenção do inventário (passo 2 ou 3, nunca fica sem dono).** Apaga os `inventario_snapshot` mais velhos que o prazo, que fica **configurável** (padrão: 1 ano, marcado como provisório), mantendo sempre o mais recente de cada máquina. Roda como `glpi_sistema` (só com o direito de apagar naquela tabela, e a aplicação continua sem nenhum). Com teste: o que passou do prazo some, o mais recente de cada máquina fica, o que está dentro do prazo fica, e mudar o prazo muda o resultado. Registrada na auditoria (quantidade apagada, nunca o conteúdo). Sem essa rotina, o prazo de 1 ano em `docs/retencao.md` é uma promessa que o sistema não cumpre, e assim está escrito lá até ela existir.

**Portal:** quando o passo 1 estiver pronto, "Minhas máquinas" passa de "Não informado" para "Online" ou "Offline" (função e testes já previstos).

---

## Decisões do David (2026-10-20)

1. **Máquina de teste da conta do serviço (D1):** máquina Windows **dedicada ao teste**, de preferência uma **máquina virtual limpa com snapshot**. Nunca máquina de cliente nem a máquina de trabalho principal. Testar primeiro a conta dedicada de mínimo privilégio; **SYSTEM só entra se o mínimo não coletar o inventário, e o motivo fica registrado nesta seção**. _Pendente: providenciar a máquina virtual (o passo 2 depende dela)._
2. **Certificado de assinatura (D2):** não é necessário para o passo 1 nem para o desenvolvimento; é necessário **antes de a atualização automática chegar a qualquer cliente real**. Recomendação do David: **começar a contratação agora, em paralelo** (a validação da empresa costuma ser o gargalo), pedir orçamento de **pelo menos dois emissores** e confirmar se é **OV ou EV** (a reputação que o Windows dá a cada um é diferente). A chave privada fica em **hardware** (token ou HSM na nuvem), **fora do repositório e fora de qualquer máquina que rode o agente de cliente**. _Pendente com o David e a loja (está em `docs/go-live.md`)._
3. **Código de cadastro e campos (D3, D4):** código com validade de **24 horas**, uso único, vinculado ao cliente (e à máquina), revogável pela equipe, mostrado uma única vez; o servidor guarda só o hash; vencido sem uso, a equipe gera outro. Campos: a tabela da D4 acima (MAC só da interface principal; serviços só com nome e estado; software com nome, versão e editor; discos com número de série; data da última atualização do sistema).
4. **Atualização (D7):** **manual no início**, aprovado. A automática só entra com assinatura real, e **depois de testada em máquina de teste com uma versão falsa que deve ser recusada: testar a recusa é tão importante quanto testar a instalação.**
5. **Versões (D8):** Go: **não fixar 1.27.2 sem conferir**. Antes de fixar, o agente confere no site oficial do Go qual é a versão estável atual e se ainda tem suporte de segurança, e fixa a versão confirmada **com o checksum do binário oficial**. `golang.org/x/sys`: aprovado (`go.sum` com checksum entra no repositório). **Compilador:** pode instalar, versão fixada e checksum verificado, **caminho de instalação registrado no README**.
6. **Página de emergência (etapa 4):** o endurecimento do teste foi aceito **com a ressalva** de que 5 segundos para o dado chegar é problema de produto. A medição está registrada em `docs/progresso.md` (a API responde em 5 ms, mediana, e 104 ms no pior caso com 50 pedidos simultâneos; o teste agora mede e falha se a API passar de 2 s).

## Passo 1: servidor e contrato do agente (feito em 2026-10-20, sem Go)

**Banco** (`apps/api/drizzle/0022_agente.sql`): tabelas `agentes`, `codigos_registro`, `tentativas_registro` e `inventario_snapshot` (histórico), coluna `maquinas.campos_coletados`, valor `com_agente`. A aplicação **não tem nenhum INSERT, UPDATE nem DELETE** nessas tabelas e **não consegue ler os hashes** (permissão por coluna). Tudo passa por funções do banco: o agente chama `agente_registrar`, `agente_batimento` e `agente_inventario`, e **nenhuma recebe "uma máquina"**: a máquina é descoberta pelo token (e a impressão digital). A equipe usa `agente_gerar_codigo`, `agente_revogar_codigo` e `agente_revogar`, que conferem de novo equipe, permissão `editar_maquinas` e carteira. Clone (mesmo token, outra impressão digital) é revogado na hora, com evento e auditoria.

**Rotas do agente** (`/api/agente/*`, sem sessão: o cookie é ignorado): `POST /registrar`, `POST /batimento`, `POST /inventario`. Credencial: `Authorization: Bearer cba_<43 caracteres>` e o cabeçalho `X-Agente-Impressao: <64 hex>`. Esquema estrito (chave desconhecida é recusada, na API e no banco), corpo até 512 KB, limite por endereço (`LIMITE_AGENTE_POR_MIN`, 120 por minuto por padrão). Detalhes e exemplos em `docs/agente-contrato.md`.

**Rotas da equipe** (ficha da máquina): `GET /api/maquinas/:id/agente`, `GET /api/maquinas/:id/inventario` (leitura sensível, auditada sem o conteúdo), `POST /api/maquinas/:id/agente/codigo`, `DELETE /api/maquinas/:id/agente/codigo`, `POST /api/maquinas/:id/agente/revogar`. Cliente nunca alcança nenhuma (404 igual ao de rota inexistente; as tabelas também estão fechadas para ele no banco).

**Tela:** aba "Agente" na ficha (situação, versão, último contato, "Gerar código de instalação", "Cancelar código", "Revogar agente", "Ver inventário"), origem de cada valor ("Coletado pelo agente" ou "Digitado") e explicações no histórico. O portal do cliente passou a mostrar "Online" ou "Offline" (nada além disso).

**Decisões que tomei no passo 1 e que o David deve confirmar:**

1. Online/offline **calculado**, não gravado (motivo na D4).
2. Tentativas erradas de código contadas **por endereço**, não por código (motivo na D3).
3. A impressão digital vai num **cabeçalho**, não no corpo, para o corpo ter só dados de inventário.
4. Inventário **idêntico ao último** não é guardado de novo (o histórico não cresce à toa); mudar só o espaço livre ou o tempo ligado não conta.
5. Uma instalação nova na mesma máquina **substitui** a anterior (a antiga é revogada com o motivo "substituído").
6. As exceções da regra "o coletado vence" (serial digitado e valor vazio), na D4.
7. A permissão para gerar código e revogar é `editar_maquinas` (técnico, técnico amplo, gestor e admin), como diz a D3.

## Passo 1: aprovado (2026-10-20)

**Decisões confirmadas pelo David**, com as condições dele e como cada uma está provada:

| Decisão                                                 | Condição do David                                                                           | Prova                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Online/offline calculado (até 15 min)                   | Não gravar o status; calcular na leitura, sem job para marcar offline                       | `estadoDoAgente()` e `agente.test.ts` ("online turns offline after 15 minutes", derivado e não gravado); não há job                                                                                                                                                              |
| Tentativas de código por endereço                       | (o motivo é o correto: contar por código deixaria trocar de código e continuar)             | `agente.test.ts` ("five wrong codes block the address..."); mutações "limite removido" e "tentativa não registrada" pegas                                                                                                                                                        |
| Impressão digital no cabeçalho                          | —                                                                                           | `agente-contrato.md`                                                                                                                                                                                                                                                             |
| Inventário idêntico não é guardado de novo              | **Testar explicitamente que espaço livre e tempo ligado não criam nova versão**             | `agente.test.ts` ("the same send key is not stored twice, and an identical content is not stored again (only the stable part counts)"): muda `segundosAtivo` e `livreBytes` e confere que continua 1 linha; mutação "conteúdo idêntico guardado de novo" pega                    |
| Reinstalação substitui a anterior                       | **Revogar a antiga no mesmo instante, evento no histórico, token antigo para de funcionar** | `agente.test.ts` ("a new enrollment on the same machine replaces the old agent, whose token stops working"): o token antigo dá 401 e o evento `revogacao_agente` com motivo `substituido` está na máquina; a revogação e a criação acontecem na mesma função, na mesma transação |
| Coletado vence o digitado, com as duas exceções         | **Serial digitado nunca trocado, mas a divergência vira alerta para a equipe**              | A exceção está provada (mutação "serial digitado sobrescrito" pega). **O alerta é do passo 2** (ver D9)                                                                                                                                                                          |
| Permissão `editar_maquinas` para gerar código e revogar | **Testar que o técnico com a permissão consegue e que o cliente não**                       | Técnico com a permissão: gera, cancela e revoga em `agente.test.ts`. Sem a permissão: 403 ("needs the permission to edit machines"). Cliente: 404 nas cinco rotas da equipe e função do banco recusa ("customers never see the agent", "the application role in the database")   |
| Coleta reduzida                                         | Antivírus, atualizações, boot e fuso voltam para aprovação se forem necessários             | O esquema é estrito: a chave extra é recusada (teste "refuses anything that is not on the approved list")                                                                                                                                                                        |

**Três cobranças do David e onde estão resolvidas:**

1. **Retenção do inventário:** a rotina é compromisso do passo 2 ou 3, com teste e prazo configurável (D9 acima). Não é mais uma pendência sem dono.
2. **Página de emergência:** registrada como **risco aberto** em `docs/etapa-4.md` (2026-10-20), com o que foi medido, o que **não** foi medido e por onde recomeçar. A medição prova que a API é rápida, não que a página é.
3. **Contador por tipo de rota:** escrito em `docs/rotas.md` (contrato de rotas), com a regra de como escolher a categoria; o código obriga a escolha (`categoriaDeLimite`, `switch` exaustivo) e `rotas-limite.test.ts` confere que cada rota está em uma categoria, que as rotas do agente são exatamente as esperadas e que os contadores são separados.

## Plano do passo 2 (para o David conferir antes da primeira linha de Go)

**(Texto do plano, mantido como foi aprovado.)** O passo 2 foi iniciado em 2026-10-22 por ordem do David, com a versão do Go conferida de novo (D8) e a exceção dos 15 dias confirmada por ele. O resultado está na seção seguinte.

**Escopo (Windows apenas; nada de coleta ainda):**

1. `apps/agente/`: módulo Go (`go 1.27.3`), `cmd/agente`, pacotes internos `config`, `servidor` (cliente HTTP do contrato), `segredo` (token cifrado), `servico`. Só biblioteca padrão e `golang.org/x/sys`.
2. **Configuração:** endereço do servidor (só HTTPS, com validação do certificado pelas raízes do sistema, sem redirecionamento para outro domínio) e pastas. Nada de segredo em arquivo de configuração.
3. **Registro:** `agente registrar --codigo XXXX-XXXX-XXXX-XXXX` calcula a impressão digital (hash de `MachineGuid` + serial da BIOS, nunca o valor puro), chama `/api/agente/registrar` e guarda o token **cifrado com DPAPI no contexto da conta do serviço**, em pasta só do serviço e dos administradores. Nunca em log.
4. **Batimento:** a cada 5 minutos, com atraso aleatório e recuo exponencial em 429 e falha de rede. **401 → para e fica em espera** (não tenta se registrar sozinho).
5. **Serviço do Windows** com a conta virtual `NT SERVICE\CybertecAgente`, sem privilégios extras, reinício em falha, nenhuma porta aberta. Instalar e remover (`agente instalar`, `agente remover`) — o instalador completo é o passo 5.
6. **Sem coleta.** O inventário só chega no passo 3. O batimento já faz a máquina aparecer **Online** na ficha.

**Testes:**

- Go: `go test`, `go vet`, `staticcheck`, formatação; teste que **varre o código atrás de listas proibidas** (processos, navegador, arquivos do AnyDesk além da chave permitida, `--set-password` e afins), como previsto na D4 e na D5; teste do cliente HTTP contra um servidor de teste que imita o contrato (401, 429, 5xx, corpo malformado); teste de que o token nunca vai para o log.
- **Máquina virtual (D1):** criar o serviço com a conta virtual, registrar com um código gerado na ficha, ver **Online**, reiniciar a máquina e ver o serviço voltar e continuar online, tentar ler a pasta de dados com um usuário comum (deve falhar), e copiar o token para outra máquina (deve ser revogado como cópia). Cada resultado anotado aqui com data.
- Servidor (itens acrescentados): alerta de serial divergente e a rotina de retenção, com os testes descritos na D9.

**Revisão de segurança (modelo principal, sem exceção):** antes de fechar o passo, leitura do código de token, DPAPI, serviço e cliente HTTP contra a tabela de ameaças deste documento.

**Fora do passo 2:** coletores (passo 3), fila offline (4), instalador (5), atualização automática (6), macOS e Linux (7 e 8).

## Passo 2: o agente em Go, Windows, só o batimento (2026-10-22) — AGUARDA A CONFERÊNCIA DO DAVID

> **Estado honesto: o código e os testes automatizados estão prontos e passando; o roteiro da máquina virtual (os 6 passos) NÃO foi executado.** O ambiente em que o código foi escrito não tem acesso à VM (sem administrador, sem permissão de Hyper-V, a VM não responde na rede e não há credenciais). Por isso **nada que dependa da VM está demonstrado**: a conta virtual `NT SERVICE\CybertecAgente` com DPAPI, o reinício da VM, a queda de rede no serviço real, o usuário comum sem acesso à pasta, o teste de DPAPI com dois usuários e a cópia do token. Os scripts para executá-los existem (`apps/agente/teste-vm/`) mas **nunca rodaram**. **O passo 2 não está concluído.** Modelo usado: o principal, em todo o código, nos testes de segurança e na revisão (o modelo leve não foi usado).

### Regra de rede do agente (escrita a pedido do David)

1. **O agente não escuta em nenhuma porta**, TCP nem UDP, em nenhuma interface. Não há código para abrir um soquete de escuta, e três testes garantem isto: um lê o código-fonte e proíbe qualquer chamada de escuta (`Listen`, `ListenAndServe`, `http.Serve`, `windows.Bind`...), outro **sobe o programa de verdade e confere no `netstat` que o processo não tem nenhum soquete** (com um teste de controle que prova que o detector enxerga uma porta aberta), e o roteiro da VM repete isso no serviço real.
2. **A única conexão de saída é HTTPS para o servidor configurado** (`host:porta` de `config.json`, que só administradores escrevem). O cliente tem um discador que **recusa qualquer outro endereço antes de abrir a conexão**; não usa proxy; **nunca segue redirecionamento** (devolve o erro); e um teste do código-fonte garante que **só um arquivo** (`internal/servidor/servidor.go`) importa os pacotes de rede, então nenhum outro caminho pode abrir uma conexão.
3. **O certificado do servidor é verificado como em qualquer navegador**: raízes do sistema, nome do servidor, TLS 1.2 ou mais. **Não existe opção, variável de ambiente, parâmetro de linha de comando nem parâmetro de compilação que desligue a verificação ou acrescente uma raiz.** O programa também não lê nenhuma variável de ambiente. O endereço de `config.json` precisa começar com `https://`; um `http://` é recusado ao salvar e ao carregar.
4. **Sem exceção de teste para HTTP.** O teste na VM usa HTTPS de verdade: `apps/agente/ferramentas/proxytls` é uma ferramenta **separada** (não faz parte do agente, e um teste garante que o agente não a importa) que põe HTTPS na frente da API de desenvolvimento com uma autoridade de certificação **de teste**, que só a VM de teste passa a confiar. O binário testado na VM é, portanto, **o mesmo binário de produção**.
5. Em todos os casos o agente **só empurra dados**: nenhuma resposta do servidor é interpretada como comando.

### O que foi feito

| Peça                 | Onde                                                                            | O que faz                                                                                                                                                                                                                                                                                              |
| -------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Módulo Go            | `apps/agente/` (`go 1.27.3`, só biblioteca padrão e `golang.org/x/sys` v0.49.0) | `go.sum` no repositório; nenhuma outra dependência (um teste confere o `go.mod`)                                                                                                                                                                                                                       |
| Registro             | `internal/nucleo`, `cmd/agente`                                                 | `agente registrar` entrega o código ao **serviço**, que faz o registro e guarda o token na **sua** conta (ver decisões abaixo). Uma única requisição por tentativa, sem repetição. O código é conferido localmente (16 caracteres do alfabeto) antes de sair da máquina                                |
| Impressão digital    | `internal/impressao`                                                            | SHA-256 de `MachineGuid` + UUID e série do SMBIOS, nunca o valor puro; enviada no cabeçalho `X-Agente-Impressao`; recalculada a cada batimento                                                                                                                                                         |
| Token                | `internal/segredo`                                                              | DPAPI no contexto da conta que roda o código, **nunca** o escopo da máquina; arquivo `token.dpapi` gravado de forma atômica; nunca em texto puro, nunca no log                                                                                                                                         |
| Batimento            | `internal/nucleo`, `internal/servidor`                                          | a cada 5 minutos (±10%), primeiro com atraso aleatório de até 30 s; corpo = só a versão; recuo exponencial (30 s, 60 s, 120 s, 240 s, até 5 min) em falha de rede, 429 e 5xx                                                                                                                           |
| 401                  | `internal/nucleo`                                                               | para de enviar, grava a marca de parada em `estado.json` (vale também depois de reiniciar), registra `batimento_401_parado` no log local e **não se registra de novo sozinho**; só um código novo, dado por uma pessoa, limpa a parada                                                                 |
| Serviço              | `internal/servico`                                                              | conta virtual `NT SERVICE\CybertecAgente`, **SID restrito**, **só** o privilégio `SeChangeNotifyPrivilege`, início automático com atraso, reinício em falha (60 s, 60 s, 5 min), pasta de dados só para SYSTEM, administradores e o próprio serviço; pasta do programa só gravável por administradores |
| Log local            | `internal/diario`                                                               | `agente.log` na pasta de dados, códigos de evento fixos, **depuração de segredos** (qualquer token ou código que o programa tenha manuseado é trocado por `[segredo]` mesmo que alguém o coloque numa mensagem), rotação em 1 MiB                                                                      |
| Instalador mínimo    | `agente instalar` / `agente remover`                                            | copia o programa para `Program Files`, cria o serviço e a pasta com as permissões, remove tudo. **Nunca foi executado** (exige administrador): é coberto só pelos testes de permissão em pasta real e pelo roteiro da VM                                                                               |
| Ferramentas de teste | `ferramentas/proxytls`, `teste-integracao/`, `teste-vm/`                        | HTTPS de teste, verificação contra a **API real** (banco de testes) e o kit da VM                                                                                                                                                                                                                      |

### Testes (todos os pedidos pelo David)

Resultado da última execução completa (2026-10-22, go1.27.3, Windows 11 Pro build 26300): **98 testes passaram, 0 falharam, 3 ignorados**; `gofmt` sem diferenças; `go vet` sem achados; `go mod verify` ok; `govulncheck`: **nenhuma vulnerabilidade**. Os 3 ignorados dependem de montagens que o teste automático não faz sozinho: os 2 de DPAPI com dois usuários (precisam de um segundo usuário do Windows) e o de integração (rodado à parte por `pnpm agente:integracao`, que sobe a API real, e **passou**).

| Teste pedido                                           | Onde                                                                                                             | Estado                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unitários do registro, do token, do batimento e do 401 | `nucleo_test.go`, `servidor_test.go`, `segredo_test.go`, `dpapi_windows_test.go`                                 | **Passam**                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| DPAPI: outro usuário do Windows não decifra            | `TestDPAPIOutroUsuarioNaoDecifra` (e `TestDPAPIGerarParaOutroUsuario`)                                           | **NÃO EXECUTADO** (precisa da VM e de dois usuários). O teste é sensível: executado com o **mesmo** usuário ele **falha** ("OUTRO USUÁRIO DECIFROU O TOKEN"), como deve. **A proteção não está demonstrada até esse teste passar na VM.** Passam no computador do desenvolvimento: ida e volta, blob adulterado ou truncado não abre, outra entropia não abre, escopo da máquina proibido. A permissão da pasta (sem acesso para "Users") foi conferida numa pasta real |
| Batimento sem mudança não gera nova versão             | `TestHeartbeatNaoEnviaInventario`, `servidor_test` (corpo = só a versão), API `agente.test.ts`, `integracao.mjs` | **Passam**: o batimento só leva a versão, não há chamada de inventário no agente, e no servidor 3 batimentos não criaram nenhuma linha em `inventario_snapshot` nem evento                                                                                                                                                                                                                                                                                              |
| Não escuta em nenhuma porta                            | `internal/regras`                                                                                                | **Passam** (código-fonte + processo real no `netstat` + controle positivo)                                                                                                                                                                                                                                                                                                                                                                                              |
| Única conexão de saída vai para o endereço configurado | `servidor_test.go`, `internal/regras`                                                                            | **Passam** (discador restrito, sem proxy, sem redirecionamento, uma só porta de rede no código). No serviço real: roteiro da VM, **não executado**                                                                                                                                                                                                                                                                                                                      |
| Código de registro usado duas vezes é recusado         | `nucleo_test.go` (servidor falso que segue o contrato), `integracao_test.go` (**API real**)                      | **Passam**: a segunda tentativa é recusada, o token existente fica intacto, não há nova tentativa sozinha                                                                                                                                                                                                                                                                                                                                                               |
| Cliente HTTP não desativa a verificação do certificado | `servidor_test.go`, `internal/regras` e o **programa de produção** contra um certificado não confiável           | **Passam**: certificado não confiável, nome diferente e TLS 1.1 são recusados **antes** de qualquer dado sair; o binário real recusou ("certificate signed by unknown authority") e **0 requisições chegaram ao servidor**                                                                                                                                                                                                                                              |
| Varredura do código (listas proibidas do passo 3)      | `internal/regras`                                                                                                | **Passam**: nenhuma coleta, nenhum programa externo, nenhuma variável de ambiente, nenhum `http://`, só a dependência aprovada                                                                                                                                                                                                                                                                                                                                          |

**Mutações** (regras quebradas de propósito para ver se algum teste falha): 27 mutações válidas (redirecionamento seguido, qualquer destino permitido, verificação de certificado desligada, TLS 1.0, proxy do ambiente, 401 não reconhecido, corpo do batimento com mais campos, marca de parada não gravada ou ignorada ou nunca limpa, agente que continua enviando depois do 401, código sem validar, sem recuo, queda de rede que para o agente, código e token no log, token gravado antes do aceite do servidor, token em texto puro, DPAPI no escopo da máquina, impressão sem SMBIOS ou igual ao GUID puro, `http` aceito, usuário e senha no endereço, serviço como SYSTEM, pasta de dados aberta a "Users", serviço com escrita no próprio programa, log sem depuração). **Todas foram pegas.** No começo duas sobreviveram (código e token no log: faltava o teste do próprio registro, escrito em seguida), uma era sem efeito (descartada) e três não compilavam (reescritas); depois disso todas foram pegas.

**Conferência de ponta a ponta com a API real** (`pnpm agente:integracao`, banco de testes, API subida na hora, HTTPS de teste na frente): registro, batimento, código usado duas vezes (400), mesmo token com outra impressão (401, cópia), agente original revogado (401), token desconhecido (401); e no banco: eventos `instalacao_agente` e `revogacao_agente` (motivo `clone`) sem autor, auditoria, máquina de volta a "sem agente", segunda máquina `com_agente` com último contato recente (**Online**), **só o hash do token no banco**, versão `0.2.0`, **nenhuma versão de inventário criada por batimento**.

### Roteiro da máquina virtual (agente-teste-limpa)

Checkpoint `base-limpa-22-10-2026`: **não restaurado** (sem acesso). Windows da VM: 11 Pro 26H2, build 26300.9711 (informado pelo David; **não conferido por mim**).

| #   | Passo                                                                                              | Resultado                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Registrar com código gerado na ficha; ver Online                                                   | **NÃO EXECUTADO**                                                                                                                                                                                                                                                                                                                                                                                                           |
| 2   | Reiniciar a VM; o serviço volta sozinho e a máquina volta a Online                                 | **NÃO EXECUTADO**                                                                                                                                                                                                                                                                                                                                                                                                           |
| 3   | Derrubar a rede durante um batimento; o agente não perde o token nem trava; volta a enviar         | **NÃO EXECUTADO** (o comportamento é coberto por teste unitário com servidor falso: recuo, token intacto, volta ao ritmo normal)                                                                                                                                                                                                                                                                                            |
| 4   | Registrar de novo com o código já usado; a segunda tentativa é recusada                            | **NÃO EXECUTADO** na VM (coberto contra a API real no computador de desenvolvimento)                                                                                                                                                                                                                                                                                                                                        |
| 5   | Usuário comum não lê a pasta de dados                                                              | **NÃO EXECUTADO**                                                                                                                                                                                                                                                                                                                                                                                                           |
| 6   | Copiar o token para `agente-teste-copia` e usá-lo; servidor recusa com 401 e a original é revogada | **NÃO EXECUTADO**. **O passo, como escrito, não é possível**: o token é protegido por DPAPI e o arquivo copiado **nem abre** em outra máquina (nem em outra conta). A reação do servidor a um token vindo de outra máquina é provada de outro jeito: no roteiro, o passo 6b muda o `MachineGuid` da VM (o que acontece com um disco clonado) e o serviço passa a se apresentar com outra impressão. **Decisão a confirmar** |

Hash SHA-256 do binário que será testado (`agente.exe`, reprodutível: duas compilações dão a mesma soma): `d70c0f9db8685818cf544e49b91b6b8c6a29b1cf00934758df2752d55ce432bb`. Versão do Go: **go1.27.3**. O relatório da VM deve citar esta soma e a do `SHA256.txt` do kit.

### Revisão de segurança (modelo principal)

Lido o código de token e DPAPI, serviço e conta virtual, cliente HTTP e validação de certificado, e os caminhos e permissões das pastas, contra a tabela de ameaças deste documento. **Achados e como ficaram:**

1. **(teste que faltava, corrigido)** O registro já entregava o código e o token ao depurador de segredos do log, mas nenhum teste cobria isso (a mutação "tirar essa chamada" sobrevivia). Hoje há um teste do próprio registro.
2. **(corrigido)** Um arquivo de token com cabeçalho válido e conteúdo vazio era aceito pelo cofre de teste como "token vazio"; agora um token vazio é sempre `ErrArquivoInvalido`.
3. **(aceito, documentado)** O código de instalação passa pela linha de comando de `agente registrar` (visível por um instante na lista de processos de quem já é administrador) e não é gravado em arquivo. O programa também lê o código da entrada padrão se `--codigo` não for dado. O código vale 24 horas e uma vez.
4. **(risco aberto, depende da VM)** DPAPI na conta virtual de serviço: o desenho supõe que o perfil dessa conta permite as chaves de usuário do DPAPI. Funciona para serviços com contas virtuais na documentação da Microsoft, mas **não foi verificado aqui**. Se o passo 1 da VM falhar ao gravar o token, é um achado da D1 e **não** se troca para SYSTEM sem a aprovação do David.
5. **(risco aberto, depende da VM)** SID restrito (`SERVICE_SID_TYPE_RESTRICTED`) com a pasta de dados: o processo só escreve onde há permissão explícita para o SID do serviço (a pasta de dados tem). Se algum acesso for negado na VM, o registro de eventos do Windows e o `agente.log` dirão.
6. **(limite conhecido)** Um administrador local pode parar o serviço, trocar `config.json` por outro servidor `https://` ou apagar a pasta. É inerente: administrador é confiável. O que ele **não** consegue é decifrar o token (só a conta do serviço) nem fazer o agente falar sem HTTPS verificado.
7. **(limite conhecido)** A impressão digital usa o `MachineGuid` e o SMBIOS. Trocar a placa-mãe ou reinstalar o Windows muda a impressão: o servidor revoga como cópia e a equipe gera um código novo. É o comportamento decidido (D3).
8. **(fora do escopo)** Atualização automática, fila offline, coleta e instalador completo são os passos 3 a 6.

Saída do `go vet ./...`: nenhum achado. Saída do `govulncheck -show verbose ./...` (v1.8.0, banco atualizado em 2026-10-21): "Govulncheck scanned the following 2 modules and the go1.27.3 standard library: cybertec/agente, golang.org/x/sys@v0.49.0. **No vulnerabilities found.**" O arquivo completo está em `docs/etapa-5.md` apenas neste resumo; reproduza com `pnpm agente:vuln`.

### Roteiro da VM: autorização, decisões aprovadas, bloqueios e registro de comandos (2026-10-22)

**Autorização do David (2026-10-22), condições:** (1) a conta `david` foi adicionada ao grupo "Administradores do Hyper-V" só para este passo; nenhum outro grupo é criado, alterado ou removido (o grupo `CodexSandboxUsers` não é meu). (2) Só as VMs `agente-teste-limpa` e `agente-teste-copia`; nada de outras VMs nem de mudar configuração do Hyper-V, do firewall ou da rede além das regras temporárias combinadas (ping, e a porta do servidor de teste só para o IP 172.24.159.79). (3) Conta `usuario-comum` para os testes de leitura e conta `teste` (administrador) só para administrar a VM; **os valores ficam só no `.env` local** (que está no `.gitignore`), nunca em documento, log, commit ou resposta. (4) Restaurar `base-limpa-22-10-2026` antes do roteiro e de novo ao terminar. (5) Cada comando do host e da VM entra neste documento, com data e hora. (6) Decisões aprovadas (abaixo). (7) Se a conta `NT SERVICE\CybertecAgente` não conseguir usar DPAPI, **parar e avisar antes de qualquer mudança de segurança**. (8) Executar na ordem do kit, preferindo os scripts revisados a comandos livres. (9) Não marcar o passo 2 como concluído antes da conferência do David.

**Decisões aprovadas pelo David em 2026-10-22** (as que estavam "a confirmar"):

1. **Passo 6 reformulado** em 6a (o arquivo copiado não abre em outra máquina) e 6b (mudar o `MachineGuid` na VM original simula o disco clonado; o servidor responde 401 e revoga). O 6b é feito na VM original.
2. **O código de registro como argumento de início do serviço**, só por ser o código de **uso único** (24 horas). **Aviso (a pedido do David): enquanto o serviço processa o registro, o código fica visível para administradores da máquina na configuração do serviço** (o Gerenciador de Serviços do Windows guarda os argumentos de início do serviço em execução). Não é gravado em arquivo pelo agente nem aparece no log. Um código já usado ou vencido não vale nada; o token, que vale, nunca passa por argumento nem por arquivo em texto puro. _A conferir na VM: se e como o argumento aparece para um administrador._
3. **Impressão digital = hash de `MachineGuid` + UUID e série do SMBIOS** (a D3 dizia `MachineGuid` + série da BIOS). **Desvio da D3 registrado**: o texto da D3 (item 3) vale com esta correção. O UUID entra porque identifica o hardware (virtual ou físico) melhor que a série, que vem vazia em muitas máquinas e em VMs.
4. **O arquivo do token permanece em disco depois de um 401**, com a marca de parada que impede qualquer envio, inclusive depois de reiniciar. Só um registro novo limpa a marca.
5. **`agente instalar` e `agente remover` serão executados na VM** (passo 1 instala; a limpeza final é o `remover`, dentro do roteiro de fim, antes de restaurar o checkpoint).
6. **`staticcheck` aprovado** como ferramenta de desenvolvimento, **versão fixada e fora do binário**. Instalado: `staticcheck` 2026.2.2 (v0.8.2, de 2026-10-12), em `C:\Users\david\ferramentas\go-tools`, fora do módulo, do `go.mod` e do binário. **Desvio da regra dos 15 dias, a confirmar:** a v0.8.2 tem 10 dias; a anterior (v0.8.1, de 2026-08-21) **não consegue ler o Go 1.27** ("export data version 5 is greater than maximum supported version 4"), então não serve. Resultado: 3 achados reais (uso do `Director` descontinuado do proxy de teste, duas vezes, e `runtime.GOROOT` descontinuado num teste), todos corrigidos; hoje `staticcheck ./...` não tem achados.

**Bloqueios encontrados em 2026-10-22 (ABERTOS no momento desta nota; o roteiro ainda não começou):**

1. **O token do meu processo não tinha o grupo "Administradores do Hyper-V".** A conta `david` está no grupo (`net localgroup` mostra), mas o processo em que trabalho nasceu da sessão de logon das 06:57, antes da inclusão; a associação a um grupo só entra num logon novo. `Get-VM` e `Get-VMCheckpoint` dão "você não tem a permissão necessária". Não tentei contornar (nada de elevar à força). **Pedi ao David** encerrar e reabrir a sessão do Windows (ou da ferramenta) para o token novo valer.
2. **Faltavam as credenciais no `.env`** (`VM_ADMIN_USUARIO`, `VM_ADMIN_SENHA`, `VM_COMUM_USUARIO`, `VM_COMUM_SENHA`). Os nomes das chaves estão em `.env.example`, sem valores.
3. **A VM não respondia** ao ping nem a nenhuma porta (5985, 5986, 3389, 445, 22) em 16:10; a regra de entrada "Permitir ping VM (temporaria)" já existia no host. Sem permissão de Hyper-V eu não podia nem ligar a VM.
4. **A regra do firewall do host para a porta do servidor de teste (8443, só para 172.24.159.79) não existia**, e criá-la exige um processo elevado, que não tenho. **Pedi ao David** criá-la (comando no `LEIA-ME.md`).

**Como o roteiro será conduzido** (para não haver comando livre): `apps/agente/teste-vm/vm.ps1`, a partir do host, por **PowerShell Direct** (sem rede e sem abrir porta na VM): `Verificar` (só leitura), `Restaurar` (checkpoint + liga), `Preparar` (kit, API de teste na porta 3300 com o **banco de testes**, HTTPS de teste, arquivos na VM, passo 0), `Roteiro` (passos 1 a 6 em sequência; o código de uso único fica só na memória), `Finalizar` (resultados, `remover`, restaura o checkpoint, para API e HTTPS de teste). O script só aceita as duas VMs de teste, lê as senhas só do `.env` e grava cada comando em `apps/agente/dist/registro-comandos.md` (as senhas nunca entram). **Decisão a confirmar:** o código de instalação é gerado direto no banco de testes (mesma tabela e mesmo hash que o botão da ficha usa), em vez de pela tela, porque o botão da ficha já é provado por teste de navegador e a VM fala com uma API de teste isolada do banco de desenvolvimento.

**Registro de comandos executados em 2026-10-22 (host).** Nenhum comando foi executado dentro de nenhuma VM até aqui.

| Data e hora   | Onde | Comando                                                                                                                                 | Resultado                                                                                          |
| ------------- | ---- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 16:10:00      | host | `whoami`, `whoami /groups` (procura Hyper-V)                                                                                            | token sem o grupo do Hyper-V; grupo Administradores só "para negar" (token filtrado, sem elevação) |
| 16:10:00      | host | `Get-VM`                                                                                                                                | **negado** ("você não tem a permissão necessária")                                                 |
| 16:10:00      | host | `git check-ignore -v .env`                                                                                                              | `.env` está em `.gitignore` (linha 6)                                                              |
| 16:10:00      | host | `Select-String .env` (só nomes das chaves com VM, TESTE, HYPERV, WINRM)                                                                 | nenhuma chave de VM no `.env`                                                                      |
| 16:10:32      | host | `Test-Connection 172.24.159.79` e `Test-NetConnection` nas portas 5985, 5986, 3389, 445 e 22                                            | sem resposta                                                                                       |
| 16:10:32      | host | `Get-NetFirewallRule` (só leitura) e `Get-NetIPAddress` (adaptador Default Switch)                                                      | regra "Permitir ping VM (temporaria)" existe; host em 172.24.144.1; sem regra para a porta 8443    |
| 16:12:46      | host | `net localgroup "Administradores do Hyper-V"` e `Get-Process -Id $PID`                                                                  | `david` é membro; processo iniciado às 16:12, sessão de logon das 06:57                            |
| 16:13 a 16:2x | host | `go install honnef.co/go/tools/cmd/staticcheck@v0.8.1`, depois `@v0.8.2` (pasta temporária), cópia para `go-tools`, `staticcheck ./...` | v0.8.1 não lê o Go 1.27; v0.8.2 sim, 3 achados, corrigidos; sem achados depois                     |
| 16:2x         | host | `node apps/agente/teste-vm/host.mjs api-subir`, `preparar`, `estado`, `novo-codigo`, `api-parar` (teste local, banco de testes)         | funcionam; o código nunca foi impresso                                                             |
| 16:3x         | host | `powershell vm.ps1 -Acao Verificar` (3 vezes, só leitura; as 2 últimas depois de correções do script)                                   | Get-VM e Get-VMCheckpoint negados; chaves `VM_*` ausentes; regra de ping existe; token sem o grupo |

### Decisões novas que tomei no passo 2 (as marcadas "aprovada" foram confirmadas pelo David em 2026-10-22; as outras seguem a confirmar)

1. **(aprovada, com o aviso sobre o código visível a administradores)** **O registro acontece dentro do serviço.** O DPAPI protege na conta de quem chama; se um administrador gravasse o token, só ele (e não o serviço) o abriria. Então `agente registrar` entrega o código ao serviço como **argumento de início** (não vai para arquivo), o serviço se registra e guarda o token na própria conta, e o comando espera a resposta em `estado.json`. Consequência: o serviço precisa estar instalado antes (`agente instalar`).
2. **(aprovada)** **O passo 6 do roteiro foi trocado** por 6a (o arquivo copiado não abre em outra máquina) e 6b (mudar o `MachineGuid` simula o disco clonado e o servidor responde 401 e revoga), pelo motivo acima.
3. **(aprovada; desvio da D3 registrado)** **A impressão digital usa `MachineGuid` + UUID + série do SMBIOS** (a D3 dizia `MachineGuid` + série da BIOS). Isto lê três identificadores só para fazer o hash; **não é coleta de inventário** e nada disso sai da máquina em texto. Se o SMBIOS não puder ser lido, usa só o `MachineGuid` (mais fraco contra clonagem em outro hardware).
4. **(aprovada)** **Depois de um 401 o arquivo do token fica** (inútil, revogado); a marca de parada impede qualquer envio, inclusive depois de reiniciar. Só um registro novo limpa.
5. **(a confirmar)** **Sem exceção HTTP para teste:** HTTPS de teste com autoridade de teste, no lugar da exceção que a ordem permitia.
6. **(aprovada: instalar e remover serão executados na VM)** **O instalador mínimo (`agente instalar`/`remover`) já existe** (copia o programa para `Program Files`, cria o serviço e a pasta com permissões); o instalador completo e a documentação de instalação continuam sendo o passo 5.
7. **(resolvida: staticcheck aprovado; v0.8.2, desvio dos 15 dias a confirmar)** **Sem `staticcheck`** (texto anterior; hoje instalado fora do binário). A D8 cita `staticcheck` (ferramenta de terceiros, `honnef.co/go/tools`) entre as verificações; **não instalei**, porque a ordem do passo 2 pede `go vet` e `govulncheck` e "outra dependência: parar e perguntar". Pergunta: aprova o `staticcheck` como ferramenta de desenvolvimento (fora do binário)?
8. **Não fiz** o alerta de serial divergente nem a rotina de retenção do inventário (itens do servidor, D9 "passo 2 ou 3"); não estavam no escopo escrito desta ordem. Seguem pendentes e com dono.

### O que falta para o passo 2 poder ser concluído

1. Executar o roteiro da VM (`apps/agente/teste-vm/LEIA-ME.md`) e anotar aqui, com data, os resultados de cada passo, o hash do binário, a versão do Windows e o build. Se o David der acesso (administrador de Hyper-V e credenciais da VM no `.env` local), eu executo.
2. Passar o teste de DPAPI com dois usuários.
3. A conferência do David.

## Perguntas originais (respondidas acima)

| #   | Decisão                                                                                                                                                                           | Minha recomendação                                                                                                                                                            |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Conta do serviço e máquina do teste real                                                                                                                                          | Conta virtual dedicada; SYSTEM só se o teste provar necessidade. Qual máquina ou máquina virtual para o teste (precisa de administrador)?                                     |
| D2  | Certificado de assinatura: comprar? emissor? quando?                                                                                                                              | OV com assinatura na nuvem; cotar 3 emissores; **começar a validação da empresa já** (é o item mais lento). Conferir a opção gerenciada da Microsoft para empresas no Brasil. |
| D3  | Código de uso único: 60 minutos, 16 caracteres, 5 tentativas; token preso à impressão digital; tabela nova e coluna nova                                                          | Aprovar; migração só com a sua aprovação no passo 1.                                                                                                                          |
| D4  | Lista de dados: **MAC** fora da primeira versão; **todos os serviços** ou só uma lista; software completo; inventário a cada 24 h e batimento a cada 5 min; coletado vence manual | Aprovar a tabela; decidir MAC e serviços.                                                                                                                                     |
| D5  | Leitura do AnyDesk: `--get-id` com fallback de uma única chave; macOS e Linux só depois de confirmar                                                                              | Aprovar; quando houver um Mac e um Linux reais, fazer a conferência.                                                                                                          |
| D6  | Fila: 20 itens, 2 MB, 7 dias, cifrada                                                                                                                                             | Aprovar.                                                                                                                                                                      |
| D7  | Atualização: primeira versão manual e automática depois do certificado; ou automática já na primeira                                                                              | Primeira versão manual.                                                                                                                                                       |
| D8  | Go 1.27.2 (se tiver 15 dias de publicada); `x/sys`; instalar o compilador                                                                                                         | Aprovar `x/sys`; WMI sem terceiros se couber. Aprovar a instalação do compilador.                                                                                             |
| D9  | Ordem e passos; passo 1 sem Go                                                                                                                                                    | Aprovar.                                                                                                                                                                      |

**Quando este documento estiver aprovado, o passo 1 é o servidor e o contrato do agente, e a conferência dele é com o David.**
