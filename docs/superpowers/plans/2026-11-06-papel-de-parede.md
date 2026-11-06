# Papel de parede das máquinas — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** trocar o papel de parede do usuário logado de várias máquinas de um cliente de uma vez (por unidade, por setor ou marcando) ou de uma só, escolhendo a imagem por arrastar ou clicar, e ver o papel atual de uma máquina (tipo e nome do arquivo).

**Architecture:** duas ações novas no catálogo remoto (`papel_de_parede_aplicar`, `papel_de_parede_ler`), pelo mesmo caminho das outras (API, função do banco, tabela `acoes_remotas`, agente, executor). A imagem é validada e guardada no servidor por cliente, o serviço do agente a baixa e confere, e o executor inicia o próprio `agente.exe` na sessão do usuário logado (com o token dele) para trocar o papel.

**Tech Stack:** Fastify/Drizzle/PostgreSQL (migração 0056), `sharp`, Go 1.27.3 (agente 0.21.0, `golang.org/x/sys/windows`), React/Vite, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-06-papel-de-parede-design.md` (aprovada pelo David em 2026-11-06).

## Global Constraints

- Só imagem JPG ou PNG; limites: **10 MB** enviado, **5 MB** guardado, no máximo **3840x2160**; metadados retirados (`sharp`), scanner de malware como nos anexos.
- Estilos fechados: `preencher` (WallpaperStyle 10, Tile 0), `ajustar` (6, 0), `esticar` (2, 0), `lado_a_lado` (0, 1), `centralizar` (0, 0). A mesma tabela no TypeScript e no Go.
- Nenhum texto do servidor vira comando, caminho ou argumento livre: o executor recebe só `id`, o código da ação, o estilo e o SHA-256 (64 hex); o arquivo é achado pelo `id` na pasta de dados.
- A imagem é **por cliente** (`papeis_de_parede.cliente_id`); a função do banco recusa imagem de outro cliente. Tabela com RLS, somente inserção, conteúdo não selecionável pelo papel da aplicação.
- Só a **sessão ativa** do usuário logado; sem ninguém logado a ação falha com `ninguem_logado`. Nenhum conteúdo de arquivo do usuário sai da máquina: o papel atual vai só como tipo, **nome do arquivo sem a pasta** e estilo.
- Permissão: `executar_acoes_remotas` (já existente); técnico só nos clientes da carteira; nada para o portal do cliente.
- Pasta `C:\ProgramData\Cybertec\Papel`: leitura para os usuários, escrita só SYSTEM e administradores.
- Código e comentários em inglês; interface em português do Brasil; tabelas e colunas em português (CLAUDE.md, seção 4). Migração `0056` versionada com entrada no `meta/_journal.json`. Nenhuma tabela de histórico é alterada.
- Agente **0.21.0**; o resultado da leitura usa a lista `detalhes` já existente (até 30 textos de até 200 caracteres).
- Commits pequenos em inglês (Conventional Commits) terminando com a linha `Co-Authored-By` do Claude, igual à dos outros commits. **Nenhum push sem o "pode" do David.** Rodar `/security-review` antes de dar por concluído (muda a comunicação agente–servidor, o executor e o upload de arquivo). Registrar as exceções no CLAUDE.md.

## Review Focus

1. Imagem de um cliente aplicada a máquina de outro cliente (por id direto ou em lote): recusada. Teste na Task 2 e na 3.
2. Download da imagem pedindo por uma ação de **outra** máquina, ou por uma ação já concluída ou expirada: recusado (404). Teste na Task 2.
3. Arquivo que se diz `.jpg` mas é outra coisa, imagem enorme em pixels, EICAR, imagem com GPS no EXIF: recusados ou limpos. Teste na Task 3.
4. Um usuário comum rodando `agente.exe papel-de-parede aplicar` com arquivo fora da pasta `Papel` ou estilo fora da lista: recusado. Teste na Task 6.
5. Lote com máquinas offline, sem ninguém logado ou com agente antigo: uma recusa não para as outras. Teste na Task 3 e na 8.
6. O papel atual nunca vai com a pasta (nome do usuário do Windows) nem com o conteúdo do arquivo. Teste na Task 4 e na 6.

---

### Task 1: Catálogo, estilos e esquemas (shared)

**Files:**
- Modify: `packages/shared/src/acoes-remotas.ts`
- Test: `packages/shared/src/papel-de-parede.test.ts`

**Interfaces:**
- Produces: `ACOES_REMOTAS` ganha `'papel_de_parede_aplicar'` e `'papel_de_parede_ler'`; `ROTULO_ACAO_REMOTA` e `EXPLICACAO_ACAO_REMOTA` com as frases em português; `ESTILOS_PAPEL = ['preencher','ajustar','esticar','lado_a_lado','centralizar'] as const`, `type EstiloPapel`, `ROTULO_ESTILO_PAPEL`, `VALORES_DO_ESTILO_PAPEL: Record<EstiloPapel, { estilo: string; lado: string }>` (WallpaperStyle e TileWallpaper como texto); `PAPEL_LIMITE_ENVIO_BYTES`, `PAPEL_LIMITE_GUARDADO_BYTES`, `PAPEL_MAX_LARGURA`, `PAPEL_MAX_ALTURA`; `pedirAcaoRemotaSchema` aceita `imagemId` (uuid) e `estilo`, ambos **obrigatórios** para `papel_de_parede_aplicar` e **proibidos** para as demais; `ACOES_EM_LOTE` inclui `papel_de_parede_aplicar`; `pedirAcaoEmLoteSchema` ganha `imagemId` e `estilo` com a mesma regra; `interface PapelDeParede { id; clienteId; sha256; tipo: 'image/jpeg'|'image/png'; tamanho; criadoEm }`; `CODIGOS_PAPEL` (`trocado`, `ninguem_logado`, `imagem_invalida`, `falhou_na_sessao`, `lido`) com `ROTULO_CODIGO_PAPEL`.

- [ ] **Step 1 (testes, vermelhos):** em `papel-de-parede.test.ts`: aplicar sem `imagemId` ou sem `estilo` é recusado em português; `estilo` fora da lista é recusado; `imagemId` em ação que não é a de aplicar é recusado; `papel_de_parede_ler` sem parâmetro passa e com `imagemId` não; o lote aceita `papel_de_parede_aplicar` com os dois campos e recusa sem eles; `ler` **não** entra em `ACOES_EM_LOTE`; a tabela de valores é `preencher→10/0`, `ajustar→6/0`, `esticar→2/0`, `lado_a_lado→0/1`, `centralizar→0/0`.
- [ ] **Step 2:** Run: `pnpm --filter @glpi/shared exec vitest run src/papel-de-parede.test.ts` — Expected: FAIL.
- [ ] **Step 3:** Implementar os itens de Interfaces; frases de `EXPLICACAO_ACAO_REMOTA` dizendo que troca só o papel de quem está logado, que ele pode trocar de volta, e que sem ninguém logado a ação falha.
- [ ] **Step 4:** Run: o teste e `pnpm --filter @glpi/shared exec vitest run` — Expected: PASS, sem teste antigo quebrado.
- [ ] **Step 5:** Commit: `feat: wallpaper actions in the shared catalog`.

---

### Task 2: Banco — tabela das imagens, colunas e funções (migração 0056)

**Files:**
- Create: `apps/api/drizzle/0056_papel_de_parede.sql` (+ entrada no journal), `apps/api/test/papel-de-parede-banco.test.ts`
- Modify: `apps/api/src/db/schema.ts`

**Interfaces:**
- Consumes: catálogo da Task 1.
- Produces (banco): tabela `papeis_de_parede (id, cliente_id, sha256, tipo, tamanho, conteudo bytea, criado_por_id, criado_em)` com `unique (id, cliente_id)`, `unique (cliente_id, sha256)`, restrições de formato e tamanho, RLS de leitura para a equipe com `ver_maquinas` e cliente visível, `GRANT SELECT` em tudo **menos** `conteudo`, sem `INSERT/UPDATE/DELETE` para o papel da aplicação; `papel_de_parede_guardar(p_cliente uuid, p_sha256 text, p_tipo text, p_conteudo bytea) returns uuid` (permissão `executar_acoes_remotas` e cliente visível; mesma imagem do mesmo cliente devolve o id existente; grava auditoria sem o conteúdo); colunas `acoes_remotas.imagem_id uuid` e `estilo text` com chave `(imagem_id, cliente_id)` para a tabela e restrição "aplicar tem os dois, as outras nenhum"; a lista de ações da restrição ganha os dois códigos; `acao_remota_pedir(..., p_imagem uuid DEFAULT NULL, p_estilo text DEFAULT NULL)` (as mesmas regras de hoje mais: aplicar exige imagem do **mesmo cliente** e estilo da lista, as outras recusam os dois; `papel_de_parede_ler` não aceita lote só por ser pedido por máquina); `agente_acoes_pendentes` devolve também `imagemSha256`, `imagemTamanho`, `estilo` quando houver; `agente_acao_imagem(p_token_hash, p_impressao, p_acao uuid) returns table(estado text, conteudo bytea, tipo text)` (só ação de aplicar **da própria máquina**, entregue e não concluída, não expirada); `agente_acao_resultado` e a restrição `acoes_remotas_detalhes` aceitam `detalhes` também para `papel_de_parede_ler`.

- [ ] **Step 1 (testes, vermelhos):** `papel-de-parede-banco.test.ts`: (a) a aplicação não lê `conteudo` nem insere direto; (b) `papel_de_parede_guardar` recusa quem não tem a permissão e cliente fora da carteira, e devolve o mesmo id para a mesma imagem; (c) `acao_remota_pedir` recusa imagem de **outro cliente** (código `imagem_de_outro_cliente`), estilo fora da lista, aplicar sem imagem, e `ler` com imagem; (d) o agente recebe os campos novos no pedido; (e) `agente_acao_imagem` entrega só para a máquina da ação, e devolve `nao_encontrado` para ação de **outra máquina**, concluída ou expirada; (f) `detalhes` é aceito no resultado de `papel_de_parede_ler` e recusado em outras ações (exceto a busca de atualizações); (g) isolamento: usuário de cliente nunca lê a tabela.
- [ ] **Step 2:** Run: `pnpm --filter @glpi/api exec vitest run test/papel-de-parede-banco.test.ts` — Expected: FAIL.
- [ ] **Step 3:** Escrever a migração (copiando `acao_remota_pedir` da `0055` e `agente_acoes_pendentes` da `0051` e acrescentando o novo), o schema Drizzle e o journal. Reaplicar `REVOKE`/`GRANT` das assinaturas novas.
- [ ] **Step 4:** Run: o teste e `pnpm --filter @glpi/api exec vitest run test/acao test/acoes-remotas test/agente-legado-acoes.test.ts test/agente-saude.test.ts` — Expected: PASS.
- [ ] **Step 5:** Commit: `feat: wallpaper images and actions in the database (migration 0056)`.

---

### Task 3: API — envio da imagem, download do agente, pedido e lote

**Files:**
- Create: `apps/api/src/agente/papel-de-parede.ts`, `apps/api/test/papel-de-parede-api.test.ts`
- Modify: `apps/api/src/agente/acoes.ts`, `apps/api/src/app.ts` (registrar as rotas), `apps/api/src/anexos/imagem.ts` (função para o papel, se preciso)

**Interfaces:**
- Consumes: a função `limparImagem` e o `Scanner` dos anexos; a Task 1 e a Task 2.
- Produces: `POST /api/clientes/:id/papeis-de-parede` (multipart, campo `imagem`) → `201 PapelDeParede` ou 400/413/422 com frase em português; `GET /api/agente/acoes/:id/imagem` (credencial do agente) → bytes com `content-type` da imagem, 404 como "não encontrado" para tudo que não for a ação pendente da própria máquina; `POST /api/maquinas/:id/acoes` e `POST /api/acoes-remotas/lote` aceitam `imagemId` e `estilo` e traduzem `imagem_de_outro_cliente` em 409 `Essa imagem não é deste cliente.`.

- [ ] **Step 1 (testes, vermelhos):** envio: JPG e PNG válidos viram `PapelDeParede` com `sha256` do conteúdo **recodificado**; um falso `.jpg` (texto) é recusado; imagem acima de 10 MB recusada; acima de 50 megapixels recusada; EICAR recusado pelo scanner; o EXIF com GPS **não** sobra no que foi guardado; imagem maior que 3840x2160 sai reduzida; só quem tem `executar_acoes_remotas` e vê o cliente (técnico fora da carteira recebe 404); o portal do cliente não alcança a rota. Download: a máquina da ação recebe os bytes e o `sha256` bate; outra máquina, ação concluída, ação expirada ou token sem permissão recebem 404/401. Pedido e lote: aplicar com imagem do mesmo cliente cria a ação com `imagem_id` e `estilo`; imagem de **outro cliente** dá 409 e **nada** é gravado; no lote, uma máquina recusada não para as outras; máquina de agente legado continua recusada.
- [ ] **Step 2:** Run: `pnpm --filter @glpi/api exec vitest run test/papel-de-parede-api.test.ts` — Expected: FAIL.
- [ ] **Step 3:** Implementar as rotas e repassar os campos novos na criação (única e em lote), com a tradução dos códigos do banco em frases. O envio lê o multipart com o limite de 10 MB, confere o tipo **pelo conteúdo**, usa `limparImagem` com redução para `3840x2160` (`fit inside`, sem aumentar), roda o scanner, calcula o SHA-256 do resultado e chama `papel_de_parede_guardar`.
- [ ] **Step 4:** Run: o teste e `pnpm --filter @glpi/api exec vitest run test/anexos test/acoes-remotas test/acao-reparos test/agente-legado-acoes.test.ts` e `pnpm --filter @glpi/api exec tsc --noEmit` — Expected: PASS.
- [ ] **Step 5:** Commit: `feat: wallpaper upload, delivery and request routes`.

---

### Task 4: Agente — regras puras do catálogo (`internal/acoes`)

**Files:**
- Modify: `apps/agente/internal/acoes/acoes.go` (e o arquivo de regras dos reparos, se for lá que ficam os códigos novos)
- Create: `apps/agente/internal/acoes/papel.go`, `apps/agente/internal/acoes/papel_test.go`

**Interfaces:**
- Produces: constantes `PapelDeParedeAplicar = "papel_de_parede_aplicar"` e `PapelDeParedeLer = "papel_de_parede_ler"` em `Catalogo`; `Pedido` ganha `Estilo string`, `ImagemSHA256 string` e `ImagemTamanho int64` (JSON `estilo`, `imagemSha256`, `imagemTamanho`); `Validar` exige, para aplicar, estilo da lista, SHA-256 de 64 hex minúsculos e tamanho de 1 a 5 MB, e **recusa** esses campos em qualquer outra ação; `ValoresDoEstilo(estilo string) (wallpaperStyle, tileWallpaper string, ok bool)`; `FormatoDaImagem(b []byte) (ext string, ok bool)` (JPEG `FF D8 FF`, PNG `89 50 4E 47 0D 0A 1A 0A`); `NomeDoArquivoDeImagem(sha256, ext string) string` = `papel-<8 primeiros>.<ext>`; `Argumentos`/`DeArgumentos` levam `<id> <acao> <estilo> <sha256>` para aplicar; `Sistema` ganha `TrocarPapel(id, estilo, sha256 string) (codigo string, err error)` e `LerPapel() (PapelAtual, error)`; `type PapelAtual struct { Tipo, Arquivo, Estilo string; DaCybertec, NinguemLogado bool }`; `Executar` traduz para `Resultado` (`trocado`, `ninguem_logado`, `imagem_invalida`, `falhou_na_sessao`; a leitura devolve `lido` com `Detalhes` em português: tipo, arquivo, estilo, "É o papel aplicado pela Cybertec" ou "É outro arquivo").

- [ ] **Step 1 (testes, vermelhos):** tabela dos cinco estilos; estilo inválido, SHA-256 curto ou em maiúsculas, tamanho 0 e acima de 5 MB recusados; campos de papel em ação que não é de papel recusados; `FormatoDaImagem` aceita JPEG e PNG reais e recusa texto, GIF, BMP e arquivo vazio; ida e volta de `Argumentos`/`DeArgumentos`; `Executar` com um `Sistema` falso cobre os quatro códigos e a leitura (inclusive **sem pasta no texto do arquivo**: o resultado tem só o nome); a leitura nunca preenche mais de 5 linhas e cada uma com até 200 caracteres sem caractere de controle.
- [ ] **Step 2:** Run: `go test ./internal/acoes -run Papel` (com `GO_BIN` do go1.27.3 e `node scripts/agente.mjs test` para o pacote) — Expected: FAIL.
- [ ] **Step 3:** Implementar. Sem texto do servidor em nenhum argumento além dos quatro validados.
- [ ] **Step 4:** Run: `node scripts/agente.mjs verificar` (gofmt, vet, testes) — Expected: PASS.
- [ ] **Step 5:** Commit: `feat: wallpaper rules in the agent action catalog`.

---

### Task 5: Agente — baixar a imagem (cliente do servidor e núcleo) e versão 0.21.0

**Files:**
- Modify: `apps/agente/internal/servidor/servidor.go`, `apps/agente/internal/nucleo/acoes.go`, `apps/agente/internal/nucleo/nucleo.go` (interface), `apps/agente/internal/versao/versao.go`, `apps/agente/internal/servico/` (função de pasta, sem lógica do Windows ainda)
- Test: `apps/agente/internal/servidor/papel_test.go`, `apps/agente/internal/nucleo/papel_test.go`

**Interfaces:**
- Consumes: `acoes.FormatoDaImagem`, `Pedido` da Task 4.
- Produces: `(*Cliente).ImagemDaAcao(ctx, token, impressao, acaoID string, limite int64, consumir func(io.Reader) error) error` (`GET /api/agente/acoes/:id/imagem`, só HTTPS e o mesmo servidor, resposta limitada a `limite`); no núcleo, `fazerAcao` para `papel_de_parede_aplicar` baixa a imagem **antes** de iniciar o executor, confere **tamanho exato, SHA-256 e formato** e grava em `PastaDePapeis(dados)/<id>.img` por escrita atômica; qualquer divergência dá `Resultado{Recusada, "imagem_invalida"}` e **não** inicia o executor; `ConfigAcoes` ganha `PastaDePapeis`; `versao.Atual = "0.21.0"`.

- [ ] **Step 1 (testes, vermelhos):** cliente: baixa com a credencial e a impressão digital, recusa corpo maior que o limite, trata 404 e 401 como hoje; núcleo: imagem íntegra segue para o executor com os argumentos de 4 palavras; SHA-256 diferente, tamanho diferente, formato falso e queda do download viram `imagem_invalida` sem chamar o executor; o arquivo temporário parcial não fica; a ação de **ler** não baixa nada.
- [ ] **Step 2:** Run: `go test ./internal/servidor ./internal/nucleo -run Papel` — Expected: FAIL.
- [ ] **Step 3:** Implementar, com a mesma disciplina de erro de `RelatarAcao` e `EnviarNfo`.
- [ ] **Step 4:** Run: `node scripts/agente.mjs verificar` — Expected: PASS.
- [ ] **Step 5:** Commit: `feat: the agent downloads and checks the wallpaper image (0.21.0)`.

---

### Task 6: Agente — executor no Windows (pasta, sessão do usuário, troca e leitura)

**Files:**
- Create: `apps/agente/internal/servico/papel_windows.go`, `apps/agente/internal/servico/papel_windows_test.go`, `apps/agente/internal/papel/papel.go` (pura: validação de caminho e estilo do subcomando), `apps/agente/internal/papel/papel_windows.go` (a troca dentro da sessão), testes de cada um
- Modify: `apps/agente/internal/servico/executor_windows.go` (ligar `TrocarPapel` e `LerPapel`), `apps/agente/cmd/agente/main.go` (subcomando)

**Interfaces:**
- Consumes: `acoes.Sistema`, `acoes.ValoresDoEstilo`, `acoes.FormatoDaImagem`.
- Produces: `servico.PastaDoPapel() string` (`%ProgramData%\Cybertec\Papel`, criada pelo executor com leitura para `Users` e escrita só SYSTEM e administradores); `sistemaDoExecutor.TrocarPapel`: confere de novo o arquivo da pasta de dados (SHA-256), copia para `Papel\papel-<8 do sha>.<ext>`, lista as sessões **ativas** (`WTSEnumerateSessions`), e para cada uma pega o token (`WTSQueryUserToken`), monta o ambiente (`CreateEnvironmentBlock`) e inicia com `CreateProcessAsUser` o `agente.exe` instalado com **exatamente** `papel-de-parede aplicar <arquivo> <estilo>`, sem janela, esperando até 30 s; sem sessão ativa devolve `ninguem_logado`; `sistemaDoExecutor.LerPapel`: pega o SID do usuário da sessão ativa e lê só `Control Panel\Desktop` (`Wallpaper`, `WallpaperStyle`, `TileWallpaper`) e o tipo de fundo em `HKEY_USERS\<SID>`, sem abrir o arquivo; `papel.Validar(arquivo, estilo, pastaDoPapel string) error` (arquivo **dentro** da pasta `Papel`, sem `..`, nome `papel-<8 hex>.(jpg|png)`, estilo da lista); `papel.Aplicar(arquivo, estilo)` com `SystemParametersInfo(SPI_SETDESKWALLPAPER, ..., SPIF_UPDATEINIFILE|SPIF_SENDCHANGE)` e os dois valores do estilo no registro do **próprio** usuário.

- [ ] **Step 1 (testes, vermelhos):** `papel.Validar` recusa arquivo fora da pasta, com `..`, com nome fora do padrão, com outra extensão e estilo desconhecido, e aceita o certo; o subcomando recusa argumento a mais ou a menos; `LerPapel` sobre o SID do usuário **atual** (teste de leitura apenas, sem alterar) devolve tipo e só o **nome** do arquivo (nunca a pasta); a leitura reconhece "é da Cybertec" só para nome no padrão da pasta `Papel`; a pasta `Papel` tem a permissão certa (teste de DACL como os de `arvore`); o executor **não** abre o arquivo apontado pelo papel atual (teste de código em `internal/regras`, Task 7). A troca de verdade **não** roda nos testes da máquina do David: fica para a VM (Task 9).
- [ ] **Step 2:** Run: `go test ./internal/papel ./internal/servico -run Papel` — Expected: FAIL.
- [ ] **Step 3:** Implementar. Tudo por funções do Windows (`golang.org/x/sys/windows` e `wtsapi32`/`userenv` carregadas **por nome fixo**), nunca shell, nunca `os/exec`. O subcomando `papel-de-parede aplicar` só existe no `agente.exe`, valida com `papel.Validar` e sai com código de saída fixo por motivo.
- [ ] **Step 4:** Run: `node scripts/agente.mjs verificar` — Expected: PASS (as travas de `internal/regras` são atualizadas na Task 7; se falharem aqui, a Task 7 vem junto).
- [ ] **Step 5:** Commit: `feat: the executor changes and reads the wallpaper of the logged-in user`.

---

### Task 7: Travas do agente e exceções no CLAUDE.md

**Files:**
- Modify: `apps/agente/internal/regras/*_test.go` (as listas de arquivos permitidos), `CLAUDE.md`, `docs/etapa-5.md`, `docs/agente-contrato.md`
- Create: `apps/agente/internal/regras/papel_test.go`

**Interfaces:**
- Produces: testes que travam: (1) só `internal/servico/papel_windows.go` chama `CreateProcessAsUser`/`WTSQueryUserToken`; (2) o executor só lê `HKEY_USERS` por `papel_windows.go`, só os quatro valores fixos, **sem** `GetBinaryValue`/`ReadSubKeyNames` nem abrir o arquivo do papel (`os.Open`, `os.ReadFile` sobre o caminho lido); (3) só `papel_windows.go` e `internal/papel` escrevem na pasta `Papel`; (4) o único programa iniciado nessa sessão é o próprio executável instalado, com a palavra `papel-de-parede`; (5) `Argumentos` não leva texto livre.

- [ ] **Step 1 (testes, vermelhos):** escrever `papel_test.go` e ajustar as listas dos testes existentes (os que hoje dizem "só estes arquivos iniciam programa" e "o executor lê o registro só aqui").
- [ ] **Step 2:** Run: `go test ./internal/regras` — Expected: FAIL até as listas e o código baterem.
- [ ] **Step 3:** Ajustar as listas; registrar no `CLAUDE.md` (seção 3) a exceção do David de 2026-11-06 com as três partes do desenho; documentar o contrato (campos do pedido, rota da imagem, códigos de resultado).
- [ ] **Step 4:** Run: `node scripts/agente.mjs verificar` — Expected: PASS.
- [ ] **Step 5:** Commit: `test: guards for the wallpaper exceptions of the executor`.

---

### Task 8: Telas — marcar por unidade e setor, janela do papel de parede, ficha

**Files:**
- Create: `apps/web/src/components/maquinas/trocar-papel.tsx`, `apps/web/e2e/papel-de-parede.spec.ts`
- Modify: `apps/web/src/components/maquinas/lista-agrupada.tsx`, `apps/web/src/components/maquinas/lote-msinfo.tsx` (a barra), `apps/web/src/components/maquinas/acoes-remotas.tsx`, `apps/web/src/lib/tipos.ts`

**Interfaces:**
- Consumes: as rotas da Task 3 e os tipos da Task 1.
- Produces: caixinha de marcar em cada **unidade** e cada **setor** (marca e desmarca todas as máquinas marcáveis dele; estado intermediário); botão **"Trocar papel de parede"** na barra do lote; `<TrocarPapel maquinas={...} clienteId={...} aoConcluir>`: área de arrastar ou clicar (JPG ou PNG, 10 MB), prévia pelo próprio arquivo escolhido, seletor de estilo, resumo "vai trocar o papel de N máquinas", botão **Aplicar** (envia a imagem, depois o lote) e o resultado por máquina; na aba "Ações" da ficha, o cartão "Trocar papel de parede" (mesma janela, uma máquina) e o botão **"Ver papel de parede atual"** que mostra o resultado com as linhas de `detalhes`.

- [ ] **Step 1 (testes e2e, vermelhos):** `papel-de-parede.spec.ts` (celular e desktop): marcar uma unidade marca as máquinas dela e só dela; marcar um setor idem; escolher a imagem por **arrastar** e por **clicar** mostra a prévia; imagem de tipo errado e acima de 10 MB mostram a frase de erro; aplicar em duas máquinas de agente falso mostra o resultado de cada uma (uma troca, uma "ninguém logado"); na ficha, "Ver papel de parede atual" mostra tipo e nome do arquivo e **não** mostra pasta; sem rolagem horizontal.
- [ ] **Step 2:** Run: `pnpm --filter @glpi/web exec playwright test e2e/papel-de-parede.spec.ts` — Expected: FAIL.
- [ ] **Step 3:** Implementar. Textos em português; dialogo só renderizado quando aberto (regra do projeto); foco e rótulos acessíveis (a área de soltar também é um botão que abre o seletor de arquivo); consultar o `modern-web-guidance` para a área de arrastar.
- [ ] **Step 4:** Run: o e2e, `pnpm --filter @glpi/web exec tsc --noEmit` e os e2e de `acoes-remotas` e `agente-legado` — Expected: PASS.
- [ ] **Step 5:** Commit: `feat: screens to change the wallpaper of many machines or one`.

---

### Task 9: Documentação, revisão de segurança, suíte e entrega

**Files:**
- Modify: `docs/progresso.md`, `docs/rotas.md`, `docs/glossario.md`, `docs/hospedagem-render.md` (migrações até 0056), `README` (skills usadas)

- [ ] **Step 1:** Escrever a documentação (inglês técnico, português de domínio), incluindo "construído e conferido, não provado em máquina" se a prova na VM não for feita.
- [ ] **Step 2:** Rodar `/security-review` (muda a comunicação agente–servidor, o executor e o envio de arquivo). Corrigir cada achado com teste que falha antes.
- [ ] **Step 3:** Run, **lendo o resultado antes de commitar**: `pnpm test` (suíte completa com isolamento), `node scripts/agente.mjs verificar` (se o teste real do Windows Update travar, rodar o pacote com `-skip TestBuscaRealDeAtualizacoesNestaMaquina` e dizer), `AGENTE_MODULO=agente-legado GO_BIN=<go1.20> node scripts/agente.mjs verificar` (o legado não pode mudar), os e2e de papel de parede, ações remotas, agente e relatórios — Expected: tudo verde.
- [ ] **Step 4:** Montar a entrega do agente 0.21.0: `node scripts/agente.mjs build`, kit (`agente-cybertec-0.21.0.zip` e a pasta do kit com a soma nova no `instalar.ps1`) e `atualizacao-0.21.0` assinada (`pnpm agente:assinar`), **sem** marcar como estável. A prova na **VM do Windows 11 com um usuário logado** é um passo do David (ou meu, se ele liberar a VM): trocar na hora, "ninguém logado", leitura do papel atual e o usuário conseguindo trocar de volta.
- [ ] **Step 5:** Commit: `docs: wallpaper actions notes and delivery`. Dizer ao David, sem rodeio, o que foi provado e o que não, e o que ele faz: deploy (API, depois web; migração 0056), publicar a 0.21.0 sem marcar como estável, testar numa máquina de verdade.
