# CLAUDE.md: Sistema de Chamados e Inventário da Loja

## 1. Skills e plugins

- Antes de começar qualquer tarefa, verifique as skills e plugins disponíveis no ambiente e use todos os que forem relevantes para o trabalho.
- Se uma skill importante para o projeto não estiver disponível, ou se você perceber que alguma ferramenta agregaria valor (testes, segurança, design, documentação, acessibilidade, etc.), você pode pesquisar e propor a instalação.
- Ao pesquisar, use apenas fontes oficiais ou amplamente confiáveis (repositórios oficiais do Anthropic, do framework ou da ferramenta). Nunca instale código de fonte desconhecida sem antes mostrar ao David o nome, a origem e o que ele faz, e aguardar aprovação.
- Registre no README quais skills e plugins foram usados e por quê.
- **Plugin superpowers (obra/superpowers, instalado na versão 7.0.1, a mais recente no marketplace em 2026-10-28):** a pedido do David, use-o em toda ação do projeto. No início de cada sessão e antes de qualquer resposta ou ação, invoque `superpowers:using-superpowers`, e depois a skill que se encaixa: `brainstorming` antes de criar funcionalidade, `writing-plans` para trabalho em várias etapas, `test-driven-development` antes de implementar, `systematic-debugging` para bugs, `verification-before-completion` antes de afirmar que algo funciona ou foi commitado. Atualizar o plugin ou instalar outro de fonte não oficial exige o aviso e a aprovação da seção 11, como qualquer outra ferramenta.
- **Caveman (JuliusBrussee/caveman, instalado na versão 4.0.1, decisão do David em 2026-10-28):** fica ligado por padrão em cada sessão do Claude Code, com respostas curtas. Para desligar numa sessão, use `/caveman off`. Ele não reescreve arquivos do projeto (nunca usar `/caveman-compress` no `CLAUDE.md` ou em documentação).
- **Revisão de segurança (`/security-review`, da Anthropic):** use antes de dar por concluída uma mudança que toque autenticação, permissões, isolamento entre clientes, upload, criptografia, configuração do agente ou a comunicação com o servidor. Não substitui os testes de isolamento obrigatórios da seção 8. A Action no GitHub roda sozinha em cada pull request depois que o segredo `CLAUDE_API_KEY` existir.
- **OmniRoute:** instalado, mas **não é acionado automaticamente**. Nenhuma sessão ou tarefa passa por ele sem a decisão explícita do David (seção 11).

## 2. Contexto do projeto

Sistema próprio para substituir o GLPI de uma loja de informática. Centraliza cadastro de clientes, unidades, setores e máquinas, além de chamados de manutenção, acesso remoto e base de conhecimento.

- **Usuários da equipe:** 4 técnicos, 1 gestor e o David, que faz desenvolvimento e atendimento.
- **Clientes:** empresas de vários portes, incluindo hospitais e escritórios de advocacia. Dados de clientes são sensíveis e tratados com rigor de LGPD.
- **Sistemas operacionais das máquinas:** Windows, Linux e macOS.
- **Atendimento:** local e remoto. Acesso remoto via AnyDesk, já instalado na maioria das máquinas.
- **Escopo:** apenas chamados de manutenção. Não há prontuário, dado de saúde ou dado financeiro de cliente.
  - **Ampliação (decisão do David, 2026-11-05):** orçamento de melhoria das máquinas (itens e preços da loja), guardado no sistema e impresso em PDF para o cliente, com a permissão `fazer_orcamentos` (admin, gestor e técnico; o técnico só nos clientes da carteira). Continua sem dado financeiro do cliente (pagamentos, cobrança, dados bancários). Desenho em `docs/superpowers/specs/2026-11-05-nota-e-orcamento-design.md`.
  - **Ampliação (decisão do David, 2026-11-07):** **ficha do cliente** (dados gerais, contatos-chave, ativos de rede e infraestrutura, campos extras livres, com senhas cifradas; exportar em planilha e PDF; importar a planilha para revisão), só da equipe, com as permissões `editar_ficha_cliente` (admin, gestor e técnicos) e `ver_senhas_da_ficha` (admin e gestor). E o **conector do Bling**, **só leitura** e **desligado por padrão** (`BLING_ATIVO`): busca o cadastro do cliente pelo CNPJ (razão social, fantasia, IE, endereço, telefone, e-mail) como proposta; nunca grava no Bling e nunca traz pedido, nota fiscal ou valor, então continua sem dado financeiro do cliente. Os tokens do Bling ficam cifrados com a mesma chave. Guia: `docs/ligar-o-bling.md`.

## 3. Stack

- **Frontend:** React com TypeScript, Vite, Tailwind CSS e shadcn/ui.
- **Backend:** Node.js com Fastify e TypeScript.
- **Acesso ao banco:** Drizzle ORM.
- **Banco:** PostgreSQL com Row Level Security (RLS) ativada nas tabelas de negócio.
- **Agente de coleta:** Go, um executável por sistema operacional (a partir da etapa 5).
  - **Agente legado (decisão do David, 2026-11-06):** um segundo agente, **separado e só de inventário**, em `apps/agente-legado`, para Windows 7 SP1 e Server 2008 R2 (32 e 64 bits), compilado com **Go 1.20.14** (a última linha que roda nesses sistemas; sem correções de segurança do Go, por isso não tem executor, não roda programa do Windows, não usa WMI e não tem ações remotas, saúde nem atalho; nunca importa o agente comum; travado em `internal/regras/legado_test.go` e `api_win7_test.go`). Exceção à regra de certificados do agente: uma reserva de **quatro raízes públicas embutidas**, usada **uma vez** e só quando o Windows diz "autoridade desconhecida" (nunca desliga a verificação; travada por testes). **Construído e conferido no Windows 11, não provado num Windows 7 de verdade** (não há máquina para isso): só vira "pronto" depois de rodar numa máquina real, e a versão publicada não pode ser marcada como estável antes. Desenho: `docs/superpowers/specs/2026-11-06-agente-legado-design.md`; guia: `docs/instalacao-agente-legado.md`.
  - **Exceção (decisão do David, 2026-10-30):** o agente pode iniciar o `msinfo32.exe` do próprio Windows (pasta System32, argumentos fixos `/nfo` e o caminho), só pela ação remota `gerar_nfo`, e enviar o arquivo gerado ao sistema (permissão `baixar_nfo`, só admin e gestor; retenção de 90 dias provisória). Travado por teste em `internal/regras/msinfo_test.go`.
  - **Exceção ampliada (decisão do David, 2026-11-05):** pelas ações remotas de reparo e de desinstalação, o executor pode iniciar `sfc.exe`, `dism.exe`, `chkdsk.exe`, `netsh.exe` (só `winsock reset` e `int ip reset`), `UsoClient.exe` (só `StartScan`), `cleanmgr.exe` e `msiexec.exe` (só `/x {código do produto} /qn /norestart`), todos de System32 e com argumentos fixos; e a desinstalação silenciosa que o próprio programa declara (`QuietUninstallString`), procurada na máquina pelo nome do programa, nunca recebida do servidor. Nenhum texto do servidor vira comando; nenhum shell ou script. Também (2026-11-05): o executor pode ler a temperatura do processador pelo WMI (`MSAcpi_ThermalZoneTemperature`), só pela ação `medir_temperatura`; o coletor do agente continua sem WMI. Também (2026-11-05, escolha do David): uma vez por dia o agente liga o executor com o código **local** `ler_saude` (fora do catálogo: o servidor não pode pedir), que só lê, sem acesso de leitura ou escrita ao disco, e grava números em `saude.json`: previsão de falha e log de saúde NVMe dos discos, bateria, contagens do log de eventos de 30 dias, data da última atualização do Windows, BitLocker (propriedade do shell) e, desde o agente 0.22.0 (decisão do David, 2026-11-14, "fase 2 do backup"), o **instante do último backup bem-sucedido e se o mais novo falhou**, lidos do log do Backup do Windows (`Microsoft-Windows-Backup`, só data e sinal, nunca texto de evento nem caminho; desenho em `docs/superpowers/specs/2026-11-14-status-de-backup-design.md`). Também (decisão do David, 2026-11-15, "pode começar" no desenho do diagnóstico): desde o agente 0.23.0 ele manda ao servidor, por um endpoint próprio (`POST /api/agente/eventos`), **códigos fixos de problema com o instante** (nunca texto, caminho, nome de usuário ou serviço), tirados do próprio log do agente, guardados em `eventos.json` e enviados depois de um batimento que funcionou; travado em `internal/regras/eventos_test.go`. Desenho: `docs/superpowers/specs/2026-11-15-diagnostico-e-logs-design.md`. Também (decisão do David, 2026-11-15, "aprovo tudo" no relatório da máquina): desde o agente 0.24.0 o coletor lê, dos mesmos lugares de antes, só metadados de hardware: da tabela SMBIOS, os slots de memória (quantos, livres, se é soldada, o máximo) e o rótulo do soquete do processador; do EDID do monitor, o código do produto (nunca o serial) e se a entrada é digital ou analógica; do registro da placa de vídeo, a data do driver (`DriverDate`). Travado em `internal/inventario` (lista de campos aprovados) e `internal/regras/coleta_test.go`. O `cleanmgr.exe` não é usado. Também (2026-11-06, decisão do David, "mostra o resultado completo e de verdade"): a busca de atualizações (`windows_update_buscar`) passa a usar a API do Windows Update (objetos `Microsoft.Update.Session` e `Microsoft.Update.SystemInfo`, por IDispatch) só para **buscar** o que está pendente: nunca baixa, instala, oculta nem agenda nada; o `UsoClient.exe` deixou de ser usado. Pela primeira vez o resultado de uma ação leva uma lista curta de textos (os títulos das atualizações): até 30 de até 200 caracteres, sem caractere de controle, só dessa ação, conferida na API, na função do banco e numa restrição da tabela (migração 0052). Travado em `internal/regras/programas_test.go` (`TestABuscaDeAtualizacoesSoBusca`, `TestSoDoisArquivosCriamObjetosCom`). Desenho: `docs/superpowers/specs/2026-11-05-saude-e-reparos-design.md`; travado em `internal/regras` (`programas_test.go`, `TestALeituraDeSaudeDoExecutorSoLe`).
  - **Exceção do papel de parede (decisão do David, 2026-11-06, "pode abrir a exceção", opção A):** o agente 0.21.0 troca o papel de parede de quem está logado e lê qual é o papel atual. Três partes, cada uma presa a um arquivo por teste (`internal/regras/papel_test.go`): (1) o **executor** (SYSTEM) pede ao Windows as **sessões ativas** (`WTSEnumerateSessions`, `WTSQueryUserToken`) e inicia, com `CreateProcessAsUser` e o token do usuário logado, o **`agente.exe` instalado** (conferido: a pasta do programa) com palavras fixas `papel-de-parede aplicar <arquivo> <estilo>`, sem shell nem script e com permissão só do usuário; o subcomando só aceita arquivo com o nome que o sistema faz dentro de `C:\ProgramData\Cybertec\Papel` e um dos cinco estilos, e chama `SystemParametersInfo` uma vez; (2) o executor **lê**, em `HKEY_USERS\<SID do usuário logado>`, só quatro valores fixos (`Wallpaper`, `WallpaperStyle`, `TileWallpaper`, `BackgroundType`) e **nunca abre o arquivo** do papel; devolve só o tipo, o **nome do arquivo sem a pasta** e o estilo; (3) o serviço **baixa** do servidor a imagem de uma ação (`GET /api/agente/acoes/:id/imagem`, só da ação pendente da própria máquina) e confere tamanho, SHA-256 e formato antes de o executor começar; o executor confere de novo e copia para a pasta `Papel` (leitura para os usuários, escrita só SYSTEM e administradores). **Atenção:** isto relaxa, só para o executor e só para essa ação, a regra de 2026-10-24 de que o agente não consulta sessões do Windows: o executor usa só o id da sessão e o token para achar a chave do registro e iniciar o programa, **nunca** pede nem guarda nem envia o **nome** do usuário (travado por teste). **Exceção ao "upload desligado até existir antivírus" (decisão do David, 2026-11-07, "pode abrir uma exceção só pro papel de parede"):** o envio da imagem do papel de parede tem interruptor próprio, `PAPEL_DE_PAREDE_ENVIO_ATIVO` (padrão desligado; ligado no `render.yaml`), que não depende de `ANEXOS_ENVIO_ATIVO`, do armazenamento nem do antivírus. Só vale para essa imagem (JPG ou PNG, até 10 MB, só quem pode pedir ações remotas e vê o cliente): ela nunca é guardada como veio (é decodificada e refeita a partir dos pixels, sem metadados) e fica no banco, não no armazenamento de anexos. Anexos em geral continuam desligados. Desenho: `docs/superpowers/specs/2026-11-06-papel-de-parede-design.md`.
  - **Troca de servidor (decisão do David, 2026-11-18, "sim"):** o sistema passou da Render para um servidor na loja (`chamados.cybertecinformatica.com.br`, Cloudflare Tunnel). Desde o agente 0.25.0, no início do serviço, se o `config.json` ainda tem o endereço da Render, o agente troca **uma vez** para o novo, só se o novo responder a `GET /api/saude` (sem credencial, certificado conferido, sem seguir redirecionamento). Os dois endereços são constantes em `internal/config/migrar.go`: nenhum servidor consegue mandar o agente para outro lugar. Travado em `internal/regras/migracao_test.go`, `internal/config/migrar_test.go` e `internal/servidor/saude_test.go`. O agente legado (Windows 7) não tem essa troca.
  - **Ajustes do Windows (decisão do David, 2026-11-19, "tudo está aprovado"; agente 0.26.0 em diante):** o executor (SYSTEM) pode aplicar, desfazer e ler **ajustes do Windows de um catálogo fixo** (privacidade, desempenho, interface, remoção de componentes, rede, recursos do Windows; cada um com desfazer), baseados na lista de funções do Windows Utility do Chris Titus (só a lista de referência: nenhum código dele é copiado ou executado, e nunca `irm | iex`). Substitui a linha de 2026-11-05 que deixava de fora "ajustes de privacidade e de registro". O servidor manda **só o id** do ajuste, conferido na API, na função do banco (`ajustes_catalogo`) e no agente; o que cada ajuste faz é uma lista **tipada** de operações em `internal/ajustes` (valor de registro em chaves de uma lista fixa de HKLM, tipo de início de serviço fora dos protegidos, hibernação pela função de energia do Windows, e nas fases seguintes Appx, recursos DISM e hosts); nenhuma recebe texto livre, shell ou script. O valor anterior de cada item fica em `ajustes.json` (pasta protegida do agente) e o desfazer o restaura. **Ficam de fora:** desativar BitLocker, aviso de RDP não assinado, O&O ShutUp10++, desativar todas as atualizações, login automático, servidor OpenSSH e o envio de amostras do Defender. Permissões `aplicar_ajustes` e `gerenciar_programas`: admin e gestor (o técnico só lê o estado). Travado em `internal/regras/ajustes_test.go` e `internal/ajustes`. Desenho: `docs/superpowers/specs/2026-11-19-ajustes-do-windows-design.md`; guia: `docs/ajustes-do-windows.md`. **Fase 2 (decisão do David, 2026-11-21, "pode seguir com a fase 2"; agente 0.27.0):** nova operação tipada que grava valor DWORD ou texto em `HKEY_USERS\<SID>` dos perfis **já carregados** (pessoas com a sessão aberta), só em chaves de uma lista fixa (`ajustes.ChavesDoUsuario`; nunca chave de inicialização de programas), em `internal/servico/ajustes_usuarios_windows.go`. **Atenção:** o executor passa a listar as subchaves de `HKEY_USERS` (SIDs `S-1-5-21-…` e `S-1-12-1-…`) e a gravar nelas; nunca pede sessões nem **nomes** de usuário, nunca carrega ou descarrega hive e nunca cria a chave de um perfil não carregado. O valor anterior fica guardado por perfil. Travado em `internal/regras/ajustes_test.go` e `internal/servico/ajustes_usuarios_windows_test.go`. Plano: `docs/superpowers/plans/2026-11-21-ajustes-do-windows-fase-2.md`. **Fase 3, parte 2 (decisão do David, 2026-11-21: "pode abrir a exceção pro agente" para os pacotes da Loja, "pelo menos o OneDrive tem que entrar" e o Edge fica de fora, DISM "libera", plano de energia junto com os outros):** o executor (SYSTEM) passa a poder iniciar (1) o **`powershell.exe`** da pasta System32, **só** em `internal/servico/ajustes_programas_windows.go`, com os quatro switches fixos `-NoLogo -NoProfile -NonInteractive -Command` e **um script tirado de uma lista de constantes escritas no arquivo** (nunca texto do servidor, nunca montado em tempo de execução); só o **nome** de um pacote ou recurso, vindo do catálogo fixo e conferido por formato, chega ao script, **por variável de ambiente** (`CYBERTEC_ALVO`), nunca dentro do texto; o ambiente do processo é montado do zero; os scripts só usam cmdlets de uma lista curta (Appx, recursos opcionais do Windows, estado do armazenamento reservado, parar o processo do OneDrive); e (2) o **`OneDriveSetup.exe`** de SysWOW64 ou System32 com o único argumento `/uninstall`, só **depois de conferir** que a Área de Trabalho, os Documentos e as Imagens dos perfis carregados não estão dentro do OneDrive (se estiverem, recusa e nada é removido). O plano de energia "desempenho máximo" usa só as funções de energia do Windows (`powrprof.dll`), em `internal/servico/ajustes_energia_windows.go`, sem iniciar programa, e só apaga um plano que leva o nome que o próprio ajuste deu. Remover pacotes da Loja e o OneDrive **não tem desfazer** (a tela avisa, bloqueia o Desfazer desses itens e o agente recusa). Ficam de fora: remover o Edge, os apps protegidos (Loja, Fotos, Calculadora, Bloco de Notas, Terminal, Segurança do Windows, runtimes, instalador do winget) e o bloqueio dos servidores da Adobe. Travado em `internal/regras/ajustes_programas_test.go`. Plano: `docs/superpowers/plans/2026-11-21-ajustes-do-windows-fase-3.md`.
- **Notificações da equipe:** bot oficial do Telegram.
- **Armazenamento de anexos:** serviço de objetos compatível com S3.
- **Hospedagem:** Render (região Virginia, EUA), decisão do David em 2026-10-26, por custo. A Render não tem região no Brasil; por isso a produção com cliente real fica **condicionada ao aval do contador ou advogado sobre transferência internacional de dados (LGPD)**, registrado em `docs/go-live.md` (item 5). Não use recursos proprietários do Render no código de aplicação, para que a migração para uma região do Brasil (AWS sa-east-1, GCP southamerica-east1 ou Azure Brazil South) continue simples. O pacote `deploy/` (AWS, um servidor) é a alternativa já pronta.

## 4. Idioma e nomes

- Código, comentários e documentação técnica: **inglês**.
- Interface do usuário e mensagens para o usuário: **português do Brasil**.
- Nomes de entidades de negócio na interface e na documentação de domínio: português (cliente, unidade, setor, máquina, chamado, artigo).
- Nomes de tabelas e colunas no banco: **português**, em snake_case, conforme o glossário em `docs/glossario.md`.
- Mantenha um glossário único. Não invente sinônimos.

## 5. Princípios não negociáveis

### Isolamento entre clientes
- Toda tabela de negócio tem `cliente_id`. Toda consulta de cliente é filtrada no banco por RLS, e também na aplicação.
- Um usuário de cliente nunca enxerga dados de outro cliente, mesmo acessando diretamente por ID ou URL. Essa regra é testada automaticamente.
- Um técnico só vê clientes da sua carteira, exceto perfis com acesso amplo, gestor e admin.

### Dados sensíveis
- Senhas com hash forte (Argon2id ou bcrypt com custo adequado). Nunca em texto puro, nunca em log.
- Tokens de agente armazenados apenas como hash.
- Senhas de acesso remoto (AnyDesk) não são armazenadas. Apenas o ID, com acesso restrito. **Exceção (decisão do David, 2026-11-07, "tudo o que tiver na ficha, senha, tudo"):** a **ficha do cliente** guarda as senhas dos equipamentos de rede (roteador, Wi-Fi, servidor/NAS) e campos extras marcados como secretos. Ficam **criptografadas** (AES-256-GCM, chave `SEGREDOS_CHAVE` no ambiente), a aplicação não tem acesso de leitura à coluna cifrada (só funções do banco, que conferem a permissão), a tela só mostra "guardada" até alguém pedir "Mostrar" (cada uso fica na auditoria, sem o valor), e só **admin e gestor** têm a permissão `ver_senhas_da_ficha` (técnico edita a ficha sem ver nem gravar senha). A exportação da ficha sai sem senha, a menos que quem tem a permissão marque para incluí-las (o arquivo sai em texto aberto, com aviso). Desenho: `docs/superpowers/specs/2026-11-07-ficha-do-cliente-design.md`.
- Anexos passam por remoção de metadados (inclusive GPS) e verificação de malware antes de ficarem disponíveis.
- Comentários internos nunca aparecem na API do portal do cliente.

### Histórico e auditoria
- Tabelas de histórico (eventos de chamado, sessões remotas, eventos de máquina, auditoria) são somente de inserção. A aplicação não tem permissão de `UPDATE` ou `DELETE` nelas.
- Correções são feitas com novo registro, explicando o motivo.
- Acessos a dados de cliente e exportações são registrados na auditoria.

### LGPD e retenção
- Coletar somente metadados de inventário, nunca conteúdo de arquivos.
- Retenção conforme `docs/retencao.md`. Enquanto o prazo não estiver confirmado com o contador ou advogado, deixe-o configurável, com valor padrão marcado como provisório.
- O sistema deve permitir exportação e exclusão de dados sob pedido, respeitando as obrigações de retenção.

### Segurança geral
- HTTPS obrigatório.
- Limitação de tentativas de login.
- Validação de todas as entradas na borda da API (schema validation).
- Dependências com versões fixadas e verificação de vulnerabilidades antes de cada etapa.
- Nenhum segredo no código. Use variáveis de ambiente e um arquivo `.env.example` sem valores reais.

## 6. Perfis e permissões

Perfis iniciais, com permissões individuais ajustáveis pelo admin:

- **Admin:** tudo, incluindo usuários e configurações. Uso restrito a manutenção.
- **Gestor:** todos os clientes, chamados, relatórios e histórico de sessões. Sem gerenciamento de usuários e configurações.
- **Técnico:** chamados, máquinas e clientes da carteira. Sem relatórios gerais e sem gestão de usuários.
- **Técnico com acesso amplo:** igual ao técnico, mas com visão de todos os clientes.
- **Cliente:** abrir chamados, acompanhar os próprios chamados e ver as máquinas vinculadas à sua conta, nas unidades permitidas.

Um usuário pode ter mais de um perfil. A tela inicial depende das permissões ativas: quem atende cai na fila, quem tem visão de gestão cai no painel, e quem tem os dois alterna por um botão no topo.

## 7. Regras de negócio resumidas

- **Chamado:** título curto, descrição, urgência declarada pelo cliente (crítica, alta, média, baixa), categoria opcional e status (aberto, em atendimento, aguardando cliente, aguardando peça, visita agendada, resolvido, fechado).
- **Urgência:** o cliente escolhe. O técnico pode confirmar ou alterar, com motivo registrado.
- **Pausas:** o tempo em "aguardando" não conta no SLA.
- **Resolução:** o cliente tem prazo para confirmar. Sem resposta, o chamado fecha automaticamente, com registro. "O problema continua" reabre o chamado com o mesmo técnico.
- **SLA:** prazos por urgência, configuráveis por cliente, com alertas antes do estouro.
- **Sessão remota:** registrada com técnico, cliente, máquina, chamado, modo (com ou sem confirmação), horário e resultado.
- **Notificações:** o Telegram recebe apenas número, cliente, urgência e título, com link para o sistema. Nunca a descrição do problema.

## 8. Convenções de código

- TypeScript em modo estrito. Sem `any` sem justificativa em comentário.
- Testes: unitários para regras de negócio, de integração para a API e testes específicos de isolamento entre clientes. Os testes de isolamento são obrigatórios antes de cada etapa ser considerada concluída.
- Nunca desligue nem pule testes para acelerar o trabalho. No dia a dia use `pnpm test:rapido`; a suíte completa (`pnpm test`, que inclui os testes de isolamento) roda antes de cada commit.
- Commits pequenos, com mensagens em inglês no formato Conventional Commits.
- Migrações de banco versionadas, nunca alterações manuais.
- Componentes de interface seguem o design system definido em `docs/design.md`.
- Nenhuma tela de operação pode depender de rolagem horizontal no celular.

## 9. Design e interface

- Visual limpo e sóbrio, com uma cor de destaque para ações principais.
- Status com cores padronizadas em todo o sistema (aberto, em atendimento, atrasado, resolvido).
- Modo escuro disponível.
- Tipografia legível em tabelas densas.
- Linguagem de tarefa nos botões ("Abrir chamado", "Assumir", "Conectar"), sem termos técnicos do banco.
- Mensagens de erro em português claro, sem códigos.
- Busca global sempre visível, como caminho principal de navegação. A busca global da barra superior é da equipe; o portal do cliente tem busca própria, só com chamados e máquinas das unidades liberadas ao usuário.

## 10. Fluxo de trabalho

1. Leia o `CLAUDE.md` e o documento da etapa atual antes de escrever código.
2. Planeje a etapa em uma lista curta e mostre ao David antes de implementar, se houver decisão em aberto.
3. Implemente em pequenos passos, rodando os testes a cada um.
4. Ao final da etapa, rode a suíte completa, incluindo os testes de isolamento.
5. Só considere a etapa concluída quando todos os critérios de aceite estiverem atendidos.
6. Registre no `docs/progresso.md` o que foi feito, decisões tomadas e pendências.
7. Toda função nova ou mudança visível a quem usa o sistema entra em `apps/web/src/ajuda/conteudo.ts` (a página "Ajuda", em português simples, para quem não acompanha o desenvolvimento) no mesmo commit.

## 11. Quando parar e perguntar

Pare e pergunte ao David antes de:
- Mudar o modelo de dados de forma que afete tabelas de histórico.
- Instalar dependência ou skill de fonte não oficial.
- Alterar regras de retenção, permissões ou isolamento entre clientes.
- Qualquer decisão que afete a segurança ou os dados de clientes.
- Qualquer ação que envolva enviar mensagens reais, publicar algo ou apagar dados.

## 12. Pendências conhecidas

- Prazos de retenção: aguardando confirmação com contador ou advogado. Manter configurável.
- Plano comercial do AnyDesk: verificar antes da integração em massa.
- Migração de hospedagem para região do Brasil: antes do primeiro cliente real.
