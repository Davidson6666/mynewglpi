# Agente legado (Windows 7 / Server 2008 R2) — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** um agente separado, só de inventário, que roda em Windows 7 SP1 e Server 2008 R2 (32 e 64 bits), se cadastra e se atualiza pelo mesmo servidor, e aparece na mesma lista de máquinas com um filtro "Windows antigo".

**Architecture:** pasta nova `apps/agente-legado` (módulo Go próprio, Go 1.20), nascida de uma cópia enxuta de `apps/agente` e nunca importando-o. O servidor ganha duas plataformas (`windows-legado-amd64`, `windows-legado-386`) e uma coluna `agentes.plataforma`, e passa a decidir tudo (aviso e arquivo de atualização, recusa de ação remota) pela plataforma gravada do agente. A tela ganha filtro, aviso e uma regra de diagnóstico.

**Tech Stack:** Go 1.20.14 (`golang.org/x/sys` preso), Fastify/Drizzle/PostgreSQL (migração 0054), React/Vite, Playwright, Node (`scripts/agente.mjs`).

**Spec:** `docs/superpowers/specs/2026-11-06-agente-legado-design.md` (aprovado pelo David em 2026-11-06). Não há VM nem máquina com Windows 7: o agente só é "construído e conferido", nunca "pronto", até rodar numa máquina real.

## Global Constraints

- Agente legado em `apps/agente-legado`, módulo `cybertec/agente-legado`, `go 1.20` no `go.mod`, compilado com **Go 1.20.14** (`GOTOOLCHAIN=local`, `CGO_ENABLED=0`, `-trimpath`). Plataformas: `windows-legado-amd64` e `windows-legado-386`.
- **Nunca** importa `cybertec/agente/...`; **não** toca em `apps/agente`. Só inventário, batimento, instalação, remoção e atualização assinada.
- **Sem** `os/exec`, sem WMI (`Win32_`, `SWbemLocator`, `IDispatch`), sem executor, sem ações remotas, saúde, temperatura, `msinfo32`, atalho do desktop e "quem usa este computador".
- Só funções do Windows 7 SP1 / Server 2008 R2 em diante. Sem `slices`, `maps`, `log/slog`, `min`/`max` embutidos, `errors.Join`, nem outra API do Go posterior à 1.20.
- A verificação do certificado do servidor **nunca** é desligada (`InsecureSkipVerify` proibido). A assinatura Ed25519 das atualizações continua obrigatória, com as mesmas chaves.
- Código e comentários em inglês; interface e mensagens ao usuário em português do Brasil; nomes de banco em português (CLAUDE.md, seção 4).
- Migração `0054` versionada (com entrada no `meta/_journal.json`); nenhuma tabela de histórico é alterada. Os testes de isolamento atuais continuam passando.
- Commits pequenos, Conventional Commits em inglês, terminando com a linha `Co-Authored-By` do Claude, igual à dos outros commits. **Nenhum push sem o "pode" do David.**
- Instalar o Go 1.20.14, e qualquer ISO de Windows 7, exige mostrar nome, origem e soma ao David e esperar aprovação (CLAUDE.md, seção 1 e 11). A mudança toca a comunicação agente–servidor: rodar `/security-review` antes de dar por concluída (Task 12).
- A versão do agente legado é publicada **sem ser a estável**; o admin só a marca como estável depois de uma máquina real confirmar.

## Review Focus

1. Agente legado pedindo ou recebendo o arquivo de uma plataforma que não é a dele (e o amd64 comum recebendo o legado): deve ser recusado, não "dar certo" por engano. Teste na Task 2.
2. Agente atual (que não manda `plataforma`) continua registrando, batendo e se atualizando exatamente como hoje (padrão `windows-amd64`). Teste na Task 2.
3. Pedido de ação remota para máquina de agente legado: recusa clara em português, não fila eterna. Teste na Task 3.
4. Técnico só vê, no filtro "Windows antigo", máquinas dos clientes da sua carteira. Teste na Task 4.
5. Uma função do Windows 8 ou mais novo entrando no agente legado sem ninguém notar (por exemplo `GetCurrentProcessToken`). Teste na Task 7.
6. Raiz embutida aceitando certificado que não é de quem deveria. Teste na Task 8.
7. Windows de 32 bits: pasta do programa, `386` na plataforma e na atualização. Teste na Task 9.

---

### Task 1: Obter o Go 1.20.14 (com aprovação do David)

**Files:**
- Create: `docs/etapa-5.md` (nova seção "D8-legado: Go 1.20.14" com versão, origem, soma e data)

**Interfaces:**
- Produces: a variável `GO_BIN_LEGADO` apontando para o `go.exe` 1.20.14, usada nas Tasks 5 a 11.

- [ ] **Step 1:** Em `https://go.dev/dl/`, ler o nome do arquivo e a soma SHA-256 oficiais de `go1.20.14.windows-amd64.zip`.
- [ ] **Step 2:** Mostrar ao David: nome, origem (`go.dev/dl`), soma e o que é; **esperar o "pode"**.
- [ ] **Step 3:** Baixar para uma pasta nova e vazia fora do repositório (`C:\Users\david\ferramentas\go1.20.14\`), conferir a soma e extrair. Não rodar nada de dentro da pasta baixada.
- [ ] **Step 4:** Run: `C:\Users\david\ferramentas\go1.20.14\go\bin\go.exe version` — Expected: `go version go1.20.14 windows/amd64`.
- [ ] **Step 5:** Registrar versão, origem e soma em `docs/etapa-5.md`. Commit: `docs: pin Go 1.20.14 for the legacy agent`.

---

### Task 2: Plataformas e coluna `agentes.plataforma` no servidor

**Files:**
- Modify: `packages/shared/src/agente-atualizacao.ts` (enum), `apps/api/src/db/schema.ts` (`agentes`, checks de `agente_versoes` e `agente_distribuicao`), `apps/api/src/agente/rotas.ts`, `packages/shared/src/agente.ts` (corpo de registrar e implantar)
- Create: `apps/api/drizzle/0054_agente_legado.sql` (+ entrada no journal), `apps/api/test/agente-legado-plataforma.test.ts`

**Interfaces:**
- Produces (shared): `PLATAFORMAS_AGENTE = ['windows-amd64','windows-legado-amd64','windows-legado-386'] as const`; `export function ehPlataformaLegada(p: PlataformaAgente): boolean`; `PLATAFORMA_PADRAO = 'windows-amd64'`. Corpos de `registrar` e `implantar` ganham `plataforma` **opcional** (padrão `PLATAFORMA_PADRAO`).
- Produces (banco): `agentes.plataforma text not null default 'windows-amd64'` com check na lista; `agente_registrar` e `agente_implantar` recebem `p_plataforma text default 'windows-amd64'` por último; `agente_dica_de_atualizacao(p_token_hash, p_impressao, p_versao_do_agente)` usa a plataforma **gravada**; `agente_atualizacao_oferta` e `agente_atualizacao_arquivo` **recusam** (mesma resposta de "sem oferta"/não encontrado) quando a plataforma pedida não é a gravada.

- [ ] **Step 1 (testes, vermelhos):** em `agente-legado-plataforma.test.ts`: (a) registro sem `plataforma` grava `windows-amd64`; (b) registro com `windows-legado-386` grava e devolve igual; (c) valor fora da lista dá 400; (d) com estável diferente por plataforma, o batimento do agente legado só recebe o aviso da versão **dele**, e o amd64 só a dele; (e) `GET /api/agente/atualizacao?plataforma=windows-amd64` com a credencial de um agente legado não devolve oferta, e o arquivo da outra plataforma dá 404; (f) agente amd64 antigo (sem o campo) segue igual.
- [ ] **Step 2:** Run: `pnpm --filter @glpi/api exec vitest run test/agente-legado-plataforma.test.ts` — Expected: FAIL (plataforma desconhecida).
- [ ] **Step 3:** Escrever a migração 0054 (colunas, checks, as quatro funções acima, mantendo permissões e `SECURITY DEFINER` como nas atuais), o schema Drizzle, o enum e `ehPlataformaLegada`, e fazer as rotas repassarem `plataforma`; o batimento deixa de passar a constante `PLATAFORMA_DO_AGENTE`.
- [ ] **Step 4:** Run: o teste do Step 2 e `pnpm --filter @glpi/api exec vitest run test/agente` — Expected: PASS, nenhum teste antigo de agente muda.
- [ ] **Step 5:** Commit: `feat: agents have a platform and updates follow it (migration 0054)`.

---

### Task 3: Servidor recusa ação remota para agente legado

**Files:**
- Modify: `apps/api/src/agente/acoes.ts`
- Test: `apps/api/test/agente-legado-acoes.test.ts`

**Interfaces:**
- Consumes: `agentes.plataforma` e `ehPlataformaLegada` (Task 2).
- Produces: criar ação remota (e lote) para máquina cujo agente ativo é legado responde **409** com `{ erro: 'Esta máquina usa o agente legado, que só faz inventário. Ações remotas não existem nela.' }` e não grava nada.

- [ ] **Step 1 (teste, vermelho):** máquina com agente legado: pedir `limpar_temporarios` e uma ação em lote → 409 com a mensagem acima, e `acoes_remotas` sem linha nova; máquina com agente comum segue aceitando.
- [ ] **Step 2:** Run: `pnpm --filter @glpi/api exec vitest run test/agente-legado-acoes.test.ts` — Expected: FAIL.
- [ ] **Step 3:** Implementar a checagem na criação (antes de gravar), cobrindo o lote (a máquina legada entra na lista de "puladas" com o motivo, se o lote já tem esse retorno; senão 409 da máquina).
- [ ] **Step 4:** Run: o teste e `vitest run test/acoes-remotas test/acao-reparos` — Expected: PASS.
- [ ] **Step 5:** Commit: `feat: remote actions are refused for legacy-agent machines`.

---

### Task 4: Tela — versões por plataforma, filtro, aviso e diagnóstico

**Files:**
- Modify: página/rotas de "Versões do agente" (`apps/web/src/paginas/` e `apps/api/src/agente/distribuicao.ts`), lista de máquinas (rota em `apps/api/src/maquinas/` e página), ficha da máquina, `packages/shared/src/nota-diagnostico.ts`
- Test: `apps/api/test/maquinas-agente-legado.test.ts`, `packages/shared/src/nota-diagnostico.test.ts`, `apps/web/e2e/agente-legado.spec.ts`

**Interfaces:**
- Consumes: `agentes.plataforma`, `ehPlataformaLegada`.
- Produces: resumo de máquina e ficha com `agenteLegado: boolean`; a lista de máquinas aceita `agenteLegado=true` como filtro; `GET/PUT /api/agente/distribuicao/:plataforma` já aceita as plataformas novas; regra de diagnóstico `windows_sem_suporte` (perde 20, `orcavel: true`, sugestão "Windows sem suporte da Microsoft: migrar para Windows 10 ou 11.") quando o inventário diz Windows anterior ao 10 (Windows 7 e Server 2008 R2, pelo número de versão/build que o inventário já traz em `sistema`). A nota 20 é decisão minha, marcada para o David conferir.

- [ ] **Step 1 (testes, vermelhos):** API: o filtro devolve só máquinas de agente legado; técnico fora da carteira do cliente não vê nenhuma (isolamento); a ficha traz `agenteLegado`. Shared: Windows 7 → motivo `windows_sem_suporte` com 20 pontos e `orcavel: true`; Windows 10/11 e inventário sem build → sem o motivo. e2e: gestor vê o filtro "Windows antigo" e o aviso "Agente legado: só inventário…" na ficha; "Versões do agente" mostra o seletor de plataforma; nada de rolagem horizontal no celular.
- [ ] **Step 2:** Run os três; Expected: FAIL.
- [ ] **Step 3:** Implementar. Textos em português: filtro "Windows antigo"; aviso "Agente legado: só inventário. Ações remotas e saúde não existem nesta máquina." Esconder os botões de ação remota quando `agenteLegado`. A nota na lista, na ficha, no laudo e no orçamento continua vindo da mesma função (`notasDasMaquinas` lê o mesmo dado; conferir o teste de consistência existente).
- [ ] **Step 4:** Run: `pnpm --filter @glpi/shared exec vitest run`, `pnpm --filter @glpi/api exec vitest run test/maquinas-agente-legado.test.ts test/nota-maquina.test.ts test/orcamentos`, e o e2e novo — Expected: PASS.
- [ ] **Step 5:** Commit: `feat: legacy agents have a filter, a notice and an unsupported-Windows suggestion`.

---

### Task 5: Nascer a pasta `apps/agente-legado` (cópia enxuta + travas)

**Files:**
- Create: `apps/agente-legado/` (copiada de `apps/agente`: `cmd/agente`, `internal/{config,diario,estado,segredo,impressao,fila,versao,atualizacao,atualizador,inventario,coleta_windows,servidor,nucleo,servico,guiado}`, `go.mod`, `go.sum`), `apps/agente-legado/internal/regras/legado_test.go`

**Interfaces:**
- Produces: módulo `cybertec/agente-legado` com `cmd/agente` (binário `agente-legado`), `versao.Atual = "1.0.0"`, `atualizacao.PlataformaLegada` (definida na Task 9), e a trava `regras`.

- [ ] **Step 1 (trava, vermelha):** `legado_test.go` percorre os `.go` da pasta e falha se achar: import começando por `cybertec/agente/` ou `os/exec`; os textos `Win32_`, `SWbemLocator`, `IDispatch`, `InsecureSkipVerify`; ou arquivos/pacotes de `acoes`, `atalho`, `pessoas`, `executor`, `saude`, `temperatura`, `reparos`, `desinstalar`, `nfo`. Run: `go test ./internal/regras` na cópia crua — Expected: FAIL.
- [ ] **Step 2:** Copiar e **tirar** o que o spec exclui: pacotes `acoes`, `atalho`, `pessoas`; arquivos de executor, saúde, programas, reparos, serviços do executor, desinstalar, temperatura, atualizações e COM em `servico`; `acoes`/`nfo`/`pessoas`/`atalhopc`/`saude`/`identidade` em `nucleo`; `acoes`/`nfo`/`pessoas`/`linkpc`/`identidade` em `servidor`; `saude` em `inventario` e `coleta_windows`; comandos `acoes-remotas`, `atalho`, `pessoas` e o serviço `executor` no `main.go`; o passo de pessoas no instalador guiado. Trocar o caminho do módulo (`cybertec/agente` → `cybertec/agente-legado`) em `go.mod` e imports.
- [ ] **Step 3:** Run: `go vet ./...` e `go test ./...` com o **Go atual** (go1.27) dentro de `apps/agente-legado` — Expected: PASS (a compilação no 1.20 vem na Task 6).
- [ ] **Step 4:** Commit: `feat: legacy agent folder, a trimmed copy with guard tests`.

---

### Task 6: Compilar no Go 1.20 e no `scripts/agente.mjs`

**Files:**
- Modify: `apps/agente-legado/go.mod`, os `.go` que o Go 1.20 recusar, `scripts/agente.mjs`
- Create: `docs/etapa-5.md` (versão presa do `x/sys` e motivo)

**Interfaces:**
- Consumes: `GO_BIN_LEGADO` (Task 1).
- Produces: `AGENTE_MODULO=agente-legado node scripts/agente.mjs verificar|build`, com `build` gerando `dist/agente-legado-amd64.exe` e `dist/agente-legado-386.exe` e imprimindo a soma de cada; sem a variável, o comportamento atual não muda.

- [ ] **Step 1:** Em `go.mod`: `go 1.20` e `golang.org/x/sys` na versão mais nova cujo `go.mod` declare `go` ≤ 1.20 (começar por `v0.15.0` e conferir com `go list -m -json golang.org/x/sys@v0.15.0`). Rodar `go mod tidy` com o Go 1.20 e `go mod verify`.
- [ ] **Step 2:** Run: `GO_BIN=<go1.20> ... go build ./...` com `GOOS=windows` e `GOARCH=amd64`, depois `386` — Expected: erros de API posterior à 1.20; corrigir um a um (trocar `slices`/`maps`/`min`/`max`/`errors.Join`/`slog` por código simples; testes junto).
- [ ] **Step 3:** Estender `scripts/agente.mjs`: `AGENTE_MODULO` escolhe a pasta (`apps/agente` por padrão); `build` do legado gera os dois executáveis. Conferir que `node scripts/agente.mjs verificar` do agente atual continua igual.
- [ ] **Step 4:** Run: `AGENTE_MODULO=agente-legado GO_BIN=<go1.20> node scripts/agente.mjs verificar` e `... build`; depois `dist\agente-legado-amd64.exe versao` no Windows 11 — Expected: `agente-legado 1.0.0`; e `dist\agente-legado-386.exe versao` também roda (32 bits roda no Windows 11 64).
- [ ] **Step 5:** Commit: `feat: legacy agent builds with Go 1.20 for 386 and amd64`.

---

### Task 7: Lista de funções do Windows 7 (trava contra API nova)

**Files:**
- Create: `apps/agente-legado/internal/regras/api_win7_test.go`, `apps/agente-legado/internal/regras/win7_permitidas.txt`
- Modify: onde o código usa `GetCurrentProcessToken` (`servico.EhAdministrador`)

**Interfaces:**
- Produces: `win7_permitidas.txt` com uma linha por função: `Nome minimo=<Vista|7> fonte=<página da Microsoft>`.

- [ ] **Step 1 (teste, vermelho):** o teste lê todos os `.go` (não `_test`), junta (a) cada seletor `windows.<Nome>` do pacote `golang.org/x/sys/windows` e dos subpacotes (`svc`, `mgr`, `registry`), (b) toda string passada a `NewProc(`, `NewLazyDLL(`, `NewLazySystemDLL(`, e exige que cada nome exista em `win7_permitidas.txt` com mínimo `Vista` ou `7`. Falha listando o que falta.
- [ ] **Step 2:** Run: `go test ./internal/regras -run TestSoFuncoesDoWindows7` — Expected: FAIL com a lista de nomes sem entrada (e `GetCurrentProcessToken` fora, por ser do Windows 8).
- [ ] **Step 3:** Para **cada** nome, abrir a documentação da Microsoft (Requirements → Minimum supported client/server) e preencher a linha. O que for 8 ou mais novo **não** entra: trocar `GetCurrentProcessToken().IsElevated()` por `OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY)` + `IsElevated`, e achar equivalente para qualquer outro caso, com teste.
- [ ] **Step 4:** Run: o teste e `go test ./...` — Expected: PASS.
- [ ] **Step 5:** Commit: `test: the legacy agent calls only Windows 7 functions`.

---

### Task 8: Raízes embutidas só como reserva

**Files:**
- Create: `apps/agente-legado/internal/servidor/raizes.go`, `apps/agente-legado/internal/servidor/raizes/*.pem`, `apps/agente-legado/internal/servidor/raizes_test.go`
- Modify: `apps/agente-legado/internal/servidor/servidor.go` (o cliente aceita a reserva)

**Interfaces:**
- Produces: `func raizesDeReserva() *x509.CertPool` (GlobalSign Root CA, GTS Root R1, GTS Root R4, ISRG Root X1); o cliente tenta a verificação normal do Windows e, **só** se o erro for `x509.UnknownAuthorityError`, repete **uma vez** com `raizesDeReserva()`.

- [ ] **Step 1 (testes, vermelhos):** (a) servidor `httptest` TLS cuja CA está só no pool de reserva injetado: a chamada funciona; (b) mesma CA fora dos dois pools: **recusa**; (c) certificado vencido ou de outro nome, mesmo com a CA no pool: recusa; (d) cada PEM embutido tem o SHA-256 esperado (valores conferidos nas páginas oficiais da Google Trust Services, GlobalSign e Let's Encrypt, e contra o repositório do Windows 11 com `certutil`).
- [ ] **Step 2:** Run: `go test ./internal/servidor -run Raizes` — Expected: FAIL.
- [ ] **Step 3:** Implementar com `//go:embed`. A cadeia de produção hoje é `onrender.com` ← `WE1` ← `GTS Root R4` ← `GlobalSign Root CA` (conferida em 2026-11-06 com `openssl s_client`).
- [ ] **Step 4:** Run: `go test ./...` com o Go 1.20 — Expected: PASS.
- [ ] **Step 5:** Commit: `feat: legacy agent falls back to embedded roots only for unknown authority`.

---

### Task 9: Plataforma no agente legado, manifesto e assinatura

**Files:**
- Modify: `apps/agente-legado/internal/atualizacao/manifesto.go`, `internal/nucleo/nucleo.go` (registro e implantação mandam `plataforma`), `internal/servidor/servidor.go`, `internal/servico/servico_windows.go` (pasta do programa em 32 e 64 bits), `apps/api/src/agente/assinatura.ts` e `ferramentas.ts` (opção `--plataforma`)
- Test: testes de unidade do agente legado e `apps/api/test/agente-assinatura.test.ts`

**Interfaces:**
- Produces: `atualizacao.PlataformaLegada()` = `"windows-legado-" + runtime.GOARCH`; o corpo de `registrar` e `implantar` leva `plataforma`; `pnpm agente:assinar --plataforma windows-legado-386 --arquivo <caminho absoluto>` e `pnpm agente:publicar` aceitam as novas plataformas.

- [ ] **Step 1 (testes, vermelhos):** agente: o registro envia `plataforma`; o manifesto de outra plataforma é recusado com o motivo existente; a pasta do programa é `Program Files` do Windows de 32 bits e de 64 bits (função pura testada com as duas variáveis de ambiente). API: assinar e publicar com `--plataforma windows-legado-386` produz manifesto assinado que a verificação aceita, e `windows-amd64` continua o padrão.
- [ ] **Step 2:** Run os dois conjuntos; Expected: FAIL.
- [ ] **Step 3:** Implementar. Manter as duas chaves públicas embutidas iguais às do agente atual.
- [ ] **Step 4:** Run: `AGENTE_MODULO=agente-legado ... verificar` e `pnpm --filter @glpi/api exec vitest run test/agente-assinatura.test.ts test/agente-atualizacao` — Expected: PASS.
- [ ] **Step 5:** Commit: `feat: legacy agent announces its platform and updates with signed manifests`.

---

### Task 10: Kit de instalação do legado (sem PowerShell)

**Files:**
- Create: `apps/agente-legado/kit-producao/INSTALAR.bat`, `REMOVER.bat`, `LEIA-ME.txt`, `scripts/` de montagem do kit (seguir o do agente atual), `docs/instalacao-agente-legado.md`

**Interfaces:**
- Consumes: executáveis da Task 6.
- Produces: kit com `agente-legado-amd64.exe`, `agente-legado-386.exe` e `INSTALAR.bat`, que escolhe o executável pelo Windows (`PROCESSOR_ARCHITECTURE` e `PROCESSOR_ARCHITEW6432`), confere o SHA-256 com `certutil -hashfile` (existe no Windows 7) e chama `agente-legado.exe instalar`. Sem `Get-FileHash`, `Test-NetConnection` nem `$PSScriptRoot`.

- [ ] **Step 1 (teste, vermelho):** teste de Node que lê o `.bat` e falha se contiver `powershell`, `Get-FileHash`, `Test-NetConnection` ou `$PSScriptRoot`, e que a escolha de arquitetura cobre os dois casos de 32 bits (Windows de 32 bits, e processo de 32 bits em 64).
- [ ] **Step 2:** Run o teste — Expected: FAIL.
- [ ] **Step 3:** Escrever os `.bat` (a soma esperada entra na montagem, como no `$SomaEsperada` de hoje), o `LEIA-ME` em português claro (o que é, requisitos: Windows 7 SP1 com a atualização de TLS 1.2 se faltar, ou Server 2008 R2) e o `docs/instalacao-agente-legado.md`.
- [ ] **Step 4:** Run: o teste; montar o kit e conferir os dois executáveis e a soma — Expected: PASS.
- [ ] **Step 5:** Commit: `feat: install kit for the legacy agent without PowerShell`.

---

### Task 11: Teste de integração contra a API real

**Files:**
- Modify: `apps/agente/teste-integracao/integracao.mjs` ou criar `apps/agente-legado/teste-integracao/integracao.mjs` (o que reaproveitar mais)

**Interfaces:**
- Consumes: executável amd64 do legado, API de teste.

- [ ] **Step 1 (teste, vermelho):** o teste sobe a API de teste, gera um código de implantação, roda `agente-legado-amd64.exe` em modo `executar --pasta <temporária>` e verifica: máquina cadastrada com `plataforma = windows-legado-amd64`, inventário aceito e visível na ficha, batimento com versão `1.0.0`, `agenteLegado: true`, e **nenhuma** ação remota enfileirada é entregue.
- [ ] **Step 2:** Run: `AGENTE_MODULO=agente-legado node scripts/agente.mjs integracao` — Expected: FAIL até o runner existir.
- [ ] **Step 3:** Ajustar o runner até passar; incluir o caso de atualização assinada (publicar `1.0.1` de teste como estável da plataforma legada e ver o aviso no batimento).
- [ ] **Step 4:** Run o mesmo — Expected: PASS.
- [ ] **Step 5:** Commit: `test: legacy agent against the real API`.

---

### Task 12: Documentação, revisão de segurança e fechamento

**Files:**
- Modify: `CLAUDE.md` (exceção da seção 3 e do README: agente legado, decisão do David de 2026-11-06), `docs/progresso.md`, `docs/agente-contrato.md`, `docs/rotas.md`, `docs/hospedagem-render.md` (migrações até 0054), `docs/glossario.md` se entrar termo novo, `README` (skills e plugins usados)

- [ ] **Step 1:** Escrever a documentação (inglês técnico, português de domínio) e a nota no CLAUDE.md: "agente legado em Go 1.20, só inventário, sem executor, decisão do David em 2026-11-06; não provado em Windows 7 até rodar numa máquina real".
- [ ] **Step 2:** Rodar `/security-review` (muda a comunicação agente–servidor, a verificação de certificado e as funções do banco). Corrigir cada achado com teste.
- [ ] **Step 3:** Run, **lendo o resultado antes de commitar**: `pnpm test` (suíte completa com isolamento), `node scripts/agente.mjs verificar`, `AGENTE_MODULO=agente-legado GO_BIN=<go1.20> node scripts/agente.mjs verificar`, e os e2e de agente, especificações, relatórios e do legado — Expected: tudo verde. Lint: só os 14 erros antigos, nenhum arquivo novo.
- [ ] **Step 4:** Montar as entregas na Área de Trabalho: `agente-legado-1.0.0.zip` (kit) e a pasta `atualizacao-legado-1.0.0` assinada para as duas plataformas, **sem marcar como estável**.
- [ ] **Step 5:** Commit: `docs: legacy agent notes and delivery`. Dizer ao David, sem rodeio: construído e conferido no Windows 11, **não provado em Windows 7**; passos dele (deploy da API e do web, publicar a versão em "Versões do agente" sem marcar estável, instalar numa única máquina de teste e mandar o `agente.log`).
