# Papel de parede das máquinas, em lote e uma a uma (2026-11-06)

Estado: **rascunho para aprovação do David**. Nada foi construído.

## Por quê

O David quer trocar o papel de parede das máquinas dos clientes sem ir até elas: escolher as máquinas por grupo (ou uma só), arrastar ou clicar para escolher a imagem e apertar "Aplicar". Também quer, na ficha de cada máquina, **ver qual é o papel de parede atual**.

## Decisões do David (2026-11-06)

- O usuário da máquina **pode trocar o papel depois** (nada de política travada): é o papel de parede **do usuário**, não uma regra da máquina.
- **Exceção ao executor aberta por ele** ("pode abrir a exceção") e **opção A** do como fazer: o executor inicia o `agente.exe` na sessão do usuário logado.
- "Papel de parede atual": só em cada máquina, uma por vez; mostra **só o tipo e o nome do arquivo, não a imagem** (recomendação aceita; a miniatura seria outra exceção e não foi pedida).

## Objetivos, não objetivos, o que seria falha

**Objetivos:** aplicar uma imagem como papel de parede de quem está logado na máquina, em várias máquinas de um cliente de uma vez ou numa só; ver o resultado por máquina; ver o papel atual de uma máquina.

**Não objetivos (v1):** travar o papel (política), tela de bloqueio, apresentação de slides, agendar, aplicar a quem não está logado ou guardar para o próximo login, lista de imagens usadas antes, miniatura do papel atual, Linux e macOS, o agente legado (ele não tem ações).

**Seria falha mesmo funcionando:** a imagem de um cliente chegar a máquina de outro; qualquer texto do servidor virar comando, caminho ou argumento livre; o agente enviar o **conteúdo** de um arquivo do usuário (o papel atual é lido só como nome e tipo); rodar código com mais permissão que a do usuário logado dentro da sessão dele; trocar o papel de quem não está logado ou de outra sessão sem ser a ativa.

## Abordagens consideradas

- **A. ESCOLHIDA: o executor inicia o `agente.exe` na sessão do usuário logado** (permissão do usuário, argumentos fixos, só o nosso programa). Troca imediata, resultado por máquina.
- B. Gravar o registro do usuário: ele só vê depois de sair e entrar. Descartada.
- C. Tarefa agendada que roda como o usuário: mais peças, deixa tarefa na máquina. Descartada.
- D. Ajudante sempre rodando em cada sessão: superfície permanente para uma ação rara. Descartada.

## Telas

- **Lista de máquinas do cliente:** cada **unidade** e cada **setor** ganha uma caixinha que marca todas as máquinas dele (hoje só existe "Selecionar todas" da lista inteira). A barra de ações em lote ganha **"Trocar papel de parede"**.
- **Janela "Trocar papel de parede":** área para **arrastar ou clicar** e escolher a imagem (JPG ou PNG), prévia da imagem escolhida, "como ocupa a tela" (Preencher, Ajustar, Esticar, Lado a lado, Centralizar), o resumo "vai trocar o papel de N máquinas" e o botão **Aplicar**. Resultado por máquina, como nos outros lotes (trocado, ninguém logado, recusada, falhou), cada uma com a sua frase.
- **Ficha da máquina, aba "Ações":** a ação "Trocar papel de parede" (mesma janela, uma máquina) e o botão **"Ver papel de parede atual"**, que mostra o resultado na hora.
- Sem rolagem horizontal no celular; textos em português; linguagem de tarefa.

## Servidor

- **Imagem:** `POST /api/clientes/:id/papeis-de-parede` (multipart, permissão `executar_acoes_remotas`, só nos clientes que a pessoa enxerga). Confere o tipo pelo conteúdo (JPEG ou PNG), passa pelo **mesmo caminho dos anexos**: decodifica e recodifica com `sharp` (tira EXIF e outros metadados), limite de pixels, e **scanner de malware**; reduz para no máximo 3840x2160. Limite do arquivo enviado: 10 MB; o guardado fica com no máximo 5 MB. Guarda em tabela nova `papeis_de_parede` (`id`, `cliente_id`, `sha256`, `tamanho`, `tipo`, `conteudo`, `criado_por_id`, `criado_em`), **por cliente, com RLS**, somente inserção; a imagem **nunca** é de um cliente e usada em outro (a função do banco confere).
- **Ações novas no catálogo:** `papel_de_parede_aplicar` (com `imagemId` e `estilo`; aceita lote) e `papel_de_parede_ler` (sem parâmetro; só uma máquina). Mesmo caminho das outras: função do banco `acao_remota_pedir` (confere permissão, cliente visível, máquina online, ação em andamento, a imagem ser do mesmo cliente e o estilo da lista), tabela `acoes_remotas` (colunas novas `imagem_id` e `estilo`, com restrição), evento e auditoria (com o id da imagem, sem texto livre).
- **Entrega ao agente:** o pedido que o agente recebe leva `imagemId`, `sha256`, `tamanho` e `estilo`. A imagem sai por `GET /api/agente/acoes/:id/imagem`, com a credencial do agente, **só** da ação pendente ou entregue da **própria** máquina dele, nunca por id de imagem solto.
- **Resultado:** códigos novos fechados (`trocado`, `ninguem_logado`, `imagem_invalida`, `falhou_na_sessao`, e para a leitura `lido`). O resultado da leitura reaproveita a lista de textos curtos que a busca de atualizações já usa (`detalhes`: tipo, nome do arquivo, estilo, se é o da Cybertec); a restrição da tabela passa a valer também para `papel_de_parede_ler`.

## Agente (versão 0.21.0)

- **Baixar:** o serviço do agente (pouca permissão) baixa a imagem da ação, confere **tamanho, SHA-256 e a assinatura do formato** (JPEG ou PNG) e grava na sua pasta de dados; o executor confere de novo e copia para `C:\ProgramData\Cybertec\Papel\papel-<8 primeiros do sha256>.<ext>`, pasta que o executor cria com **leitura para os usuários e escrita só para SYSTEM e administradores**.
- **Trocar:** o executor acha a sessão **ativa** do console (e as sessões remotas ativas), pega o token do usuário (`WTSQueryUserToken`) e inicia, com `CreateProcessAsUser`, o **mesmo `agente.exe` instalado** com argumentos fixos `papel-de-parede aplicar <arquivo> <estilo>`, sem janela, esperando o código de saída. Esse subcomando só aceita arquivo dentro da pasta `Papel` e estilo da lista, e faz uma coisa: `SystemParametersInfo(SPI_SETDESKWALLPAPER)` mais os valores `WallpaperStyle` e `TileWallpaper` do **próprio** usuário. Sem ninguém logado: resultado `ninguem_logado` (decisão minha, ver abaixo).
- **Ler:** o executor lê, em `HKEY_USERS\<SID do usuário logado>`, só os valores fixos do papel (`Control Panel\Desktop\Wallpaper`, `WallpaperStyle`, `TileWallpaper` e o tipo de fundo). Devolve o **tipo** (imagem, cor sólida, apresentação, outro), o **nome do arquivo sem a pasta** (a pasta tem o nome do usuário), o estilo e "é o papel aplicado pela Cybertec" quando o arquivo está na pasta `Papel` com o nome que o sistema conhece. **Nunca abre nem calcula nada sobre o conteúdo do arquivo.**
- **Exceções a registrar no CLAUDE.md** (a primeira o David já abriu, as outras seguem dela): (1) o executor inicia o próprio `agente.exe` na sessão do usuário logado, com o token desse usuário e argumentos fixos; (2) o executor lê valores fixos do registro do usuário logado e escreve só na pasta `Papel`; (3) o serviço baixa do servidor um arquivo ligado a uma ação. Cada uma travada em `internal/regras`.

## Testes e como saberemos que funciona

- **Go:** regras puras (estilo para valores do Windows, validação do caminho e do nome do arquivo, assinatura JPEG/PNG, argumentos do subcomando, resultado), testes de `internal/regras` que travam as exceções (onde o executor pode iniciar processo, ler o registro de usuário, escrever em `Papel`).
- **API:** envio (tipo errado, grande demais, falso `.jpg`, EICAR, EXIF retirado, só quem tem a permissão, só cliente visível), isolamento (imagem do cliente A recusada para máquina do cliente B; técnico fora da carteira; download da imagem só pela máquina da ação), lote (uma recusa não para as outras), leitura.
- **Navegador (`e2e`):** marcar por unidade e por setor, arrastar e escolher a imagem, prévia, aplicar com agente falso, ficha com "ver papel atual"; celular sem rolagem horizontal.
- **Máquina de verdade:** só se prova na **VM do Windows 11** (`agente-teste-limpa`) com um usuário logado de verdade: troca na hora, "ninguém logado", leitura do papel atual, e o papel voltando a ser trocável pelo usuário. Sem isso a ação fica "construída e conferida, não provada em máquina".

## O que fica para quem constrói

Tamanho da pasta `Papel` (limpar os mais antigos que 30 dias e que não são o atual); nomes dos arquivos e das telas; como achar as sessões remotas ativas; se o subcomando usa `GetStdHandle` ou `-H windowsgui`.

## Decisões minhas (para o David conferir)

1. **Sem ninguém logado a ação falha** com "ninguém logado" (o David não respondeu a escolha entre isso e guardar para o próximo login).
2. A imagem fica **por cliente** (cada lote é dentro de um cliente, que é onde a lista está).
3. Limites: 10 MB enviado, 5 MB guardado, até 3840x2160; só JPG e PNG.
4. O papel atual mostra **o nome do arquivo sem a pasta**, para não expor o nome do usuário do Windows.
5. Versão **0.21.0** do agente; máquina com agente mais antigo recusa a ação (como nas ações anteriores).
