# Inventário ampliado, parte 1: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O agente coleta tipo de equipamento, monitores, conexão de rede e navegador; a ficha da máquina e o relatório "Inventário de máquinas" mostram esses campos, com as colunas da planilha da Sisnor na ordem dela.

**Architecture:** Campos novos **opcionais** no contrato do inventário (`packages/shared/src/agente.ts`), lidos pelo agente Go só por registro e API do Windows (pacote `coleta_windows`, sem programa externo). Parsers puros em `internal/inventario` (testáveis em qualquer sistema); leitura do Windows em `internal/coleta_windows`. O servidor só valida e guarda (já guarda o JSON inteiro); o relatório e a ficha derivam o texto.

**Tech Stack:** Go (módulo `cybertec/agente`, `golang.org/x/sys/windows`), TypeScript + Zod (`@glpi/shared`), Fastify/Drizzle (`apps/api`), React + Playwright (`apps/web`).

**Spec:** `docs/superpowers/specs/2026-10-30-inventario-ampliado-e-nfo-design.md` (parte 1). A parte 2 (arquivo `.nfo`) é outro plano, só depois desta estar provada numa máquina real.

## Global Constraints

- Campos novos **opcionais**; um agente anterior (sem eles) continua aceito. Objetos continuam `.strict()`.
- Versão do agente sobe para **0.15.0** (`apps/agente/internal/versao/versao.go`).
- **Nunca** coletar nem enviar: nome de rede Wi-Fi, processos, usuários, variáveis de ambiente, histórico, cookies, perfil de navegador.
- O agente não chama programa externo nem abre porta. Leitura só por registro e API do Windows.
- Valores do contrato: `tipoEquipamento` ∈ `desktop` | `notebook` | `outro`; `conexao` ∈ `wifi` | `cabo` | `outro`; até **8 monitores**; polegadas com **1 casa decimal**; Hz inteiro.
- Os novos campos **não** entram em `inventario_resumo_hardware` (o resumo de "hardware mudou" é uma lista fechada e assim continua).
- Relatório: colunas da planilha da Sisnor **na ordem dela**, mais a coluna "Taxa de atualização (Hz)" logo depois da resolução; as colunas que o relatório já tem ficam **depois** dessas.
- Código, comentários e documentação técnica em inglês; textos de tela e rótulos de coluna em português do Brasil; nomes em português conforme `docs/glossario.md`.
- Testes: unitários, de contrato, de relatório e a suíte de isolamento completa antes de cada commit (`pnpm test`); no agente, `node scripts/agente.mjs verificar`.
- Só se considera pronto depois do teste numa máquina Windows real instalada (Task 7). Cada falha de leitura vira **uma** linha no diário (`falha(código)`), nunca silêncio.

## Review Focus

1. **Máquina sem EDID** (máquina virtual, sessão remota, KVM): `monitores` vazio ou ausente; relatório mostra células vazias e quantidade em branco; nada quebra.
2. **Monitor com tamanho físico 0 × 0 cm** (projetor, TV, EDID incompleto): `polegadas` é `null`, nunca `0`.
3. **Notebook com a tampa fechada e monitor externo** (painel interno desligado): conta só os monitores ativos; o principal é o marcado como principal, senão o de maior resolução.
4. **Wi-Fi e cabo conectados ao mesmo tempo:** a conexão segue a **interface principal** (a que já define o MAC e o IP interno); nunca "mista".
5. **Texto vindo do monitor** (fabricante e modelo do EDID) começando com `=`, `+`, `-` ou `@`: o CSV não pode virar fórmula na planilha (a proteção que o CSV já tem precisa cobrir as colunas novas).

---

### Task 1: Contrato: campos novos no schema do inventário

**Files:**
- Modify: `packages/shared/src/agente.ts` (dentro de `inventarioSchema`: `maquina`, `hardware`, `rede`)
- Test: `packages/shared/src/agente.test.ts`
- Modify: `docs/agente-contrato.md` (seção "O inventário": exemplo e tabela)

**Interfaces:**
- Produces (nomes que as tasks seguintes usam, todos **opcionais**):
  - `maquina.tipoEquipamento: 'desktop' | 'notebook' | 'outro' | null`
  - `hardware.monitores: Array<{ fabricante: string|null (≤60), modelo: string|null (≤80), polegadas: number|null (0.1 a 200), larguraPx: int|null (1 a 20000), alturaPx: int|null (1 a 20000), hz: int|null (1 a 1000), principal: boolean }>` (máx 8)
  - `rede.conexao: 'wifi' | 'cabo' | 'outro' | null`
  - Exporta `const TIPOS_EQUIPAMENTO` e `const TIPOS_CONEXAO` (arrays `as const`), além do tipo `Inventario` já existente.

- [ ] **Step 1: Escrever os testes que falham** em `agente.test.ts`: (a) o inventário de exemplo atual **sem** os campos novos continua válido; (b) com `tipoEquipamento: 'notebook'`, dois monitores e `conexao: 'wifi'` é válido; (c) `tipoEquipamento: 'servidor'` é recusado; (d) 9 monitores é recusado; (e) `polegadas: 0` e `hz: 0` são recusados; (f) chave desconhecida dentro de um monitor é recusada; (g) `conexao: 'bluetooth'` é recusada.
- [ ] **Step 2: Rodar e ver falhar:** `pnpm --filter @glpi/shared test` → falha nos casos (b), (c)... (campos desconhecidos recusados pelo `.strict()`).
- [ ] **Step 3: Implementar** os campos em `agente.ts` com `texto`/`textoOuNulo`, `z.enum(TIPOS_*)`, `.nullable().optional()`, no mesmo estilo dos campos opcionais vizinhos (`gpus`, `placaMae`).
- [ ] **Step 4: Rodar** `pnpm --filter @glpi/shared test` e `pnpm --filter @glpi/shared build`; esperado: passa.
- [ ] **Step 4b: Testes de API que falham antes e passam depois** em `apps/api/test/agente-especificacoes.test.ts`, no estilo do `describe('o inventário com os dados técnicos novos')` que já existe: (a) o inventário com `tipoEquipamento`, `monitores` e `conexao` é aceito pelo `POST /api/agente/inventario`, e o de agente antigo continua aceito; (b) **os campos novos aparecendo, ou mudando sozinhos, NÃO viram "troca de hardware" falsa** (mesma forma do teste da linha 88); (c) valores fora do contrato (`tipoEquipamento: 'servidor'`, 9 monitores, `hz: 0`) são recusados com 400. Rodar `cd apps/api && npx vitest run test/agente-especificacoes.test.ts`.
- [ ] **Step 5: Atualizar** `docs/agente-contrato.md` (exemplo JSON e linhas na tabela: "Opcional. Agentes anteriores à 0.15.0 não os enviam").
- [ ] **Step 6: Commit** `feat(shared): optional inventory fields for equipment type, monitors and connection`.

### Task 2: Agente (Go): leitores puros e normalização

**Files:**
- Modify: `apps/agente/internal/inventario/inventario.go` (structs e `Normalizar`)
- Create: `apps/agente/internal/inventario/monitores.go`, `apps/agente/internal/inventario/chassi.go`
- Test: `apps/agente/internal/inventario/monitores_test.go`, `chassi_test.go`, `inventario_test.go`

**Interfaces:**
- Produces:
  - `type Monitor struct { Fabricante *string; Modelo *string; Polegadas *float64; LarguraPx *int; AlturaPx *int; Hz *int; Principal bool }` com tags JSON `fabricante`, `modelo`, `polegadas`, `larguraPx`, `alturaPx`, `hz`, `principal`.
  - `Hardware.Monitores []Monitor` (`json:"monitores"`), `Maquina.TipoEquipamento *string` (`json:"tipoEquipamento"`), `Rede.Conexao *string` (`json:"conexao"`).
  - `func MonitorDeEDID(edid []byte) (Monitor, bool)`: lê o bloco base de 128 bytes (cabeçalho `00 FF FF FF FF FF FF 00`; fabricante = 3 letras dos bytes 8–9; tamanho físico em cm nos bytes 21 e 22; modo preferido no primeiro descritor de 18 bytes a partir do byte 54: pixel clock, ativos e blanking → largura, altura e Hz; nome do monitor no descritor de tag `0xFC`). `false` se o cabeçalho ou o tamanho forem inválidos.
  - `func PolegadasDe(larguraCm, alturaCm int) *float64`: diagonal em polegadas, **1 casa decimal**; `nil` se algum lado for 0.
  - `func TipoDeChassi(tabelaSMBIOS []byte) *string`: lê a estrutura SMBIOS tipo 3 (byte de tipo de chassi no deslocamento 5, bit 7 ignorado) e devolve `desktop` (3, 4, 5, 6, 7, 13, 15, 16, 24, 35, 36), `notebook` (8, 9, 10, 14, 30, 31, 32) ou `outro`; `nil` se não houver estrutura tipo 3. Reaproveitar o laço de leitura da tabela de `ModulosDeMemoria` em `smbios.go` (extrair um iterador comum, sem duplicar o parser).
  - `func ConexaoDoTipo(ifType uint32) string`: `71` → `wifi`, `6` → `cabo`, qualquer outro → `outro`.

- [ ] **Step 1: Testes que falham.** `monitores_test.go`: monta um EDID de teste (helper no próprio teste, 128 bytes com cabeçalho, fabricante `SAM`, 53 × 30 cm, modo 1920×1080 a 60 Hz, nome `S24F350`) e afirma `Monitor{Fabricante:"SAM", Modelo:"S24F350", Polegadas:24.0, LarguraPx:1920, AlturaPx:1080, Hz:60}`; EDID de 53 × 0 cm → `Polegadas == nil`; cabeçalho errado → `ok == false`; entrada curta → `ok == false`; `PolegadasDe(53, 30) == 24.0` e `PolegadasDe(34, 19) == 15.4`. `chassi_test.go`: tabela montada à mão com chassi 3 → `desktop`, 9 → `notebook`, 10 com bit 7 ligado (0x8A) → `notebook`, 17 → `outro`, sem tipo 3 → `nil`. `ConexaoDoTipo`: 71, 6, 53, 0. `inventario_test.go`: `Normalizar` descarta (vira `nil`) polegadas fora de 0.1–200, resolução fora de 1–20000, Hz fora de 1–1000, `tipoEquipamento`/`conexao` fora do enum; corta a lista em 8 monitores; mantém no máximo **1** monitor com `Principal` (o primeiro marcado).
- [ ] **Step 2: Rodar e ver falhar:** `node scripts/agente.mjs test` (com `GO_BIN` definido) → erros de compilação por símbolos inexistentes.
- [ ] **Step 3: Implementar** as assinaturas acima; `Normalizar` aplica os limites do **Global Constraints**; valores inválidos viram `nil`, não erro (o servidor recusa o inventário inteiro por um campo fora do limite).
- [ ] **Step 4: Rodar** `node scripts/agente.mjs verificar`; esperado: tudo `ok`, inclusive as regras do módulo.
- [ ] **Step 5: Commit** `feat(agent): parsers for monitors (EDID), chassis type and connection type`.

### Task 3: Agente (Windows): coletar e montar o inventário

**Files:**
- Create: `apps/agente/internal/coleta_windows/monitores.go`
- Modify: `apps/agente/internal/coleta_windows/rede.go` (devolver também a conexão), `apps/agente/internal/coleta_windows/coleta.go` (ligar tudo em `Coletar`), `apps/agente/internal/versao/versao.go` (0.15.0)
- Test: `apps/agente/internal/coleta_windows/coleta_test.go`

**Interfaces:**
- Consumes: `inventario.MonitorDeEDID`, `inventario.TipoDeChassi`, `inventario.ConexaoDoTipo` (Task 2).
- Produces:
  - `func monitores(falha func(string)) []inventario.Monitor` em `monitores.go`: enumera `HKLM\SYSTEM\CurrentControlSet\Enum\DISPLAY\<modelo>\<instância>\Device Parameters` e lê o valor binário `EDID` de cada instância **ativa**. A leitura de "ativa" (instância com `Control` e conectada) e a resolução e Hz **atuais** (`HKLM\SYSTEM\CurrentControlSet\Control\GraphicsDrivers\Configuration`, onde existirem) ficam a confirmar em máquina real na Task 7: **primeira versão usa o modo preferido do EDID**, e o modo atual só substitui quando for lido com certeza. Marca como `Principal` o monitor da posição (0,0) quando a configuração de vídeo o informar; senão deixa `false` (o relatório escolhe pelo maior).
  - `func rede(falha func(string)) (*string, []string, *string)`: terceiro valor é a conexão da **interface principal**.
  - `Coletar` preenche `inv.Maquina.TipoEquipamento = inventario.TipoDeChassi(tabelaSMBIOS)`, `inv.Hardware.Monitores = monitores(falha)` e `inv.Rede.Conexao`.

- [ ] **Step 1: Teste que falha** em `coleta_test.go` (estilo dos testes existentes do pacote): `Coletar()` devolve um inventário que passa em `Normalizar` e em `Marshal` com os campos novos presentes ou `nil`, sem pânico, e a lista `problemas` não contém códigos desconhecidos. Para `rede`, afirmar que a assinatura devolve três valores e que, num adaptador de teste com `IfType 71` como principal, a conexão é `wifi` (extrair a escolha do principal numa função pura `escolherPrincipal([]adaptador) int` e testá-la com dois candidatos: Wi-Fi com gateway e métrica 25 contra cabo com gateway e métrica 10 → o cabo).
- [ ] **Step 2: Rodar e ver falhar** (`node scripts/agente.mjs test`).
- [ ] **Step 3: Implementar** `monitores.go`, o terceiro retorno de `rede` (guardando `IfType` no struct `adaptador`) e a ligação em `Coletar`. Cada leitura que falhar chama `falha("monitores_nao_lidos")` / `falha("chassi_nao_lido")` **uma vez**. Subir `versao.Atual` para `"0.15.0"` (e o comentário do `ldflags`).
- [ ] **Step 4: Rodar** `node scripts/agente.mjs verificar` e `node scripts/agente.mjs integracao`; esperado: verde (o teste de integração com a API real aceita o inventário novo).
- [ ] **Step 5: Commit** `feat(agent): collect equipment type, monitors and connection (0.15.0)`.

### Task 4: Relatório: colunas da planilha da Sisnor

**Files:**
- Modify: `apps/api/src/relatorios/inventario.ts` (funções puras, consulta e colunas), `apps/api/src/relatorios/csv.ts` e `pdf.ts` só se a proteção de fórmula ou a largura exigirem
- Test: `apps/api/test/relatorios-inventario.test.ts`

**Interfaces:**
- Produces (todas puras, exportadas, recebem o inventário já validado ou `undefined`):
  - `tipoEquipamentoEmTexto(m): string | null` → `Desktop` | `Notebook` | `Outro`.
  - `monitorPrincipal(h): Monitor | null` → o marcado `principal`, senão o de maior `larguraPx × alturaPx`.
  - `quantidadeDeMonitores(h): number | null` (`null` quando `monitores` é `undefined`; `0` quando é lista vazia).
  - `armazenamentoTotalGb(h): number | null` (soma de `tamanhoBytes` ÷ 10⁹, arredondada ao inteiro) e `tipoDeDiscoEmTexto(h): string | null` (`SSD`, `HD` ou `SSD + HD`; ignora `outro`).
  - `conexaoEmTexto(r): string | null` → `Wi-Fi` | `Cabo` | `Outro`.
  - `navegadoresEmTexto(software): string | null`: nomes reconhecidos entre Google Chrome, Microsoft Edge, Mozilla Firefox, Brave, Opera, Vivaldi, separados por vírgula; usado só quando não houver navegador padrão (Task 6).
- Colunas do relatório, nesta ordem: `ID / Patrimônio` (de `m.patrimonio`, que a consulta passa a selecionar), `Hostname`, `Tipo de equipamento`, `Fabricante / Modelo`, `Sistema Operacional`, `Processador`, `Memória RAM (GB)`, `Armazenamento total (GB)`, `Tipo de disco`, `Monitor (polegadas)`, `Resolução - Largura (px)`, `Resolução - Altura (px)`, `Taxa de atualização (Hz)`, `Qtd. de monitores`, `Conexão de rede`, `Navegador principal`; depois as colunas que já existem (`Unidade / setor`, `Usuário`, `Série`, `Placa de vídeo`, `Antivírus`, `IP`, `Agente`). Chaves internas em português sem acento (`patrimonio`, `hostname`, `tipo`, ...), seguindo `Linha` de `gerar.ts`. Se `d.hardware.memoriaTotalBytes` existir, `Memória RAM (GB)` é o valor em GB inteiro.

- [ ] **Step 1: Testes que falham** em `relatorios-inventario.test.ts`: (a) cada função pura com os valores do exemplo (`24.0`, `1920`, `1080`, `60`, quantidade `2`, `Wi-Fi`, `SSD + HD`, `Desktop`); (b) máquina de agente antigo (sem campos novos) → as células novas ficam `null` e o CSV tem a célula vazia, sem a palavra `undefined`; (c) o cabeçalho do CSV começa exatamente por `ID / Patrimônio;Hostname;Tipo de equipamento;Fabricante / Modelo;Sistema Operacional;Processador;Memória RAM (GB);Armazenamento total (GB);Tipo de disco;Monitor (polegadas);Resolução - Largura (px);Resolução - Altura (px);Taxa de atualização (Hz);Qtd. de monitores;Conexão de rede;Navegador principal`; (d) **Review Focus 5:** um monitor com `modelo: '=HYPERLINK("x")'` sai no CSV com a proteção de fórmula já usada pelo projeto; (e) **Review Focus 2:** `polegadas: null` → célula vazia; (f) **Review Focus 1:** `monitores: []` → quantidade `0` e demais células vazias; (g) **Review Focus 3:** dois monitores, nenhum `principal` → o de maior resolução na linha.
- [ ] **Step 2: Rodar e ver falhar:** `cd apps/api && npx vitest run test/relatorios-inventario.test.ts`.
- [ ] **Step 3: Implementar** as funções, a consulta e a lista de colunas em `inventario.ts`; ajustar `peso` das colunas para o PDF; atualizar `nota` do relatório.
- [ ] **Step 4: Rodar** o teste acima e `pnpm test` completo na API (inclui isolamento); esperado: verde. Gerar o PDF de um cliente de teste e **olhar** o arquivo (colunas sem texto cortado ou sobreposto).
- [ ] **Step 5: Commit** `feat(api): inventory report with the columns of the Sisnor spreadsheet`.

### Task 5: Ficha da máquina e teste de navegador

**Files:**
- Modify: `apps/api/src/agente/equipe.ts` (rota `GET /api/maquinas/:id/especificacoes`, linhas ~278-298) e `packages/shared/src/agente.ts` (`interface EspecificacoesDaMaquina`, linha ~325)
- Modify: `apps/web/src/components/maquinas/especificacoes.tsx`
- Test: `apps/api/test/agente-especificacoes.test.ts` (bloco `GET /api/maquinas/:id/especificacoes`) e `apps/web/e2e/especificacoes-ampliadas.spec.ts` (novo, no estilo de `pc-portal.spec.ts`); o inventário de teste vem do `apps/web/e2e/dados-*.ts`/seed que já grava snapshots (se não houver, gravar o snapshot pela API de agente falso do `apps/api/test/helpers/agente-falso.ts`, como `acesso-pela-maquina.spec.ts` faz).

**Interfaces:**
- Consumes: campos do contrato (Task 1) lidos do inventário que a ficha já busca.
- Produces (rota e tipo): `EspecificacoesDaMaquina.maquina.tipoEquipamento`, `EspecificacoesDaMaquina.rede.conexao`, `EspecificacoesDaMaquina.navegadores: string[]` (nomes reconhecidos, derivados no servidor de `d.software`; a lista de programas **continua fora** da resposta) e `hardware.monitores` (já vai dentro de `hardware`, que a rota repassa inteiro). Para agente antigo, os campos vêm `null`/`[]`.
- Produces (tela): na ficha, `Item` "Tipo de equipamento"; `Grupo` "Monitores" (uma linha por monitor: `fabricante modelo`, `N"`, `L × A`, `Hz`; marca o principal); `Item` "Conexão de rede"; `Item` "Navegadores instalados" (lista de `navegadoresEmTexto`, ou o padrão se a Task 6 o trouxer).

- [ ] **Step 0: Teste de API que falha** no bloco `GET /api/maquinas/:id/especificacoes`: a resposta de uma máquina com os campos novos traz `maquina.tipoEquipamento`, `rede.conexao`, `hardware.monitores` e `navegadores` (ex.: `["Google Chrome", "Microsoft Edge"]` a partir de `software`), e **continua sem** `software`, `servicos` e `anydesk`; a de agente antigo traz `null` e `[]`. Implementar na rota e no tipo; rodar `cd apps/api && npx vitest run test/agente-especificacoes.test.ts`.
- [ ] **Step 1: Teste que falha** (Playwright, desktop e celular): máquina com dois monitores, `notebook`, `wifi` mostra "Notebook", os dois monitores com polegadas, resolução e Hz, e "Wi-Fi"; máquina de agente antigo **não** mostra o grupo "Monitores" nem a palavra `undefined`; sem rolagem horizontal (`semRolagemHorizontal`).
- [ ] **Step 2: Rodar e ver falhar:** `cd apps/web && npx playwright test e2e/especificacoes-ampliadas.spec.ts --project=desktop --project=celular`.
- [ ] **Step 3: Implementar** os itens em `especificacoes.tsx` usando `Item` e `Grupo`; textos em português; nada aparece quando o campo é `null`/ausente.
- [ ] **Step 4: Rodar** o teste acima, `npx tsc --noEmit` e `npx eslint` nos arquivos tocados; esperado: verde.
- [ ] **Step 5: Commit** `feat(web): equipment type, monitors and connection on the machine record`.

### Task 6: Navegador principal: sonda em máquina real e decisão

**Files:**
- Possível: `apps/agente/internal/coleta_windows/navegador.go`, `packages/shared/src/agente.ts` (`sistema.navegadorPadrao`), `apps/api/src/relatorios/inventario.ts`
- Test: o que a decisão pedir

- [ ] **Step 1: Sonda (sem commitar):** numa máquina Windows real, com o serviço do agente 0.15.0 instalado, ver se o serviço consegue ler o navegador padrão do usuário logado (`HKEY_USERS\<SID>\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\http\UserChoice`, valor `ProgId`). Registrar o resultado (lê ou não lê) em `docs/progresso.md`.
- [ ] **Step 2: Se lê:** escrever primeiro o teste puro `NavegadorDoProgID(progid string) *string` (`ChromeHTML` → `Google Chrome`, `MSEdgeHTM` → `Microsoft Edge`, `FirefoxURL-...` → `Mozilla Firefox`, `BraveHTML` → `Brave`, desconhecido → `nil`), implementar, ligar em `sistema.navegadorPadrao` (campo opcional novo no contrato, ≤60), e fazer o relatório e a ficha preferirem o padrão. **Se não lê:** não mexer no agente; o relatório e a ficha ficam só com `navegadoresEmTexto` (Task 4) e a ficha escreve "instalados", não "principal".
- [ ] **Step 3: Rodar** os testes afetados e **Step 4: Commit** `feat(agent): default browser when readable` (ou `docs: default browser not readable by the service, installed browsers shown`).

### Task 7: Prova em máquina real, kit e documentação

**Files:**
- Modify: `apps/agente/kit-producao/instalar.ps1` (nova `SomaEsperada` do `agente.exe` 0.15.0) e `LEIA-ME.txt` (versão), `docs/progresso.md`, `docs/etapa-5.md` (linha da versão), `docs/agente-contrato.md` se mudou na Task 6.

- [ ] **Step 1: Build:** `node scripts/agente.mjs build`; copiar a soma SHA-256 de `apps/agente/dist/agente.exe` para `$SomaEsperada` em `instalar.ps1`.
- [ ] **Step 2: Instalar a 0.15.0** pelo pendrive ("agente universal teste 1") num **desktop** e num **notebook** reais (monitor externo no notebook, se houver) e esperar o envio do inventário.
- [ ] **Step 3: Conferir na ficha e no relatório** de cada uma: tipo certo (Desktop/Notebook), número, tamanho em polegadas, resolução e Hz **iguais aos do Windows** (Configurações > Tela), conexão certa (Wi-Fi/cabo), navegador. Anotar divergências. Se a quantidade de monitores incluir telas desligadas, corrigir a regra de "ativa" em `monitores.go` com um teste novo e repetir.
- [ ] **Step 4: Atualizar** o kit da área de trabalho e as pastas do pendrive (`agente.exe` e `instalar.ps1` iguais byte a byte, `cmp`), e registrar o resultado e as pendências em `docs/progresso.md`.
- [ ] **Step 5: Commit** `feat(agent): extended inventory proven on real machines (0.15.0)`; mostrar ao David o que a ficha e o relatório exibiram.

## Autoavaliação

- **Cobertura do desenho (parte 1):** tipo de equipamento (Tasks 1–3, 5), monitores com polegadas, resolução e Hz (1–3, 5), conexão (1–3, 5), navegador com plano B (4, 6), relatório na ordem da Sisnor + Hz (4), agente 0.15.0 (3, 7), contrato opcional (1), campos fora do resumo de hardware (garantido por não tocar `inventario_resumo_hardware`, e provado pelo teste do Step 4b da Task 1).
- **Chamadas deste plano (minhas):** o relatório mantém as colunas antigas **depois** das 16 da Sisnor, em vez de criar um relatório novo; o modo preferido do EDID é a primeira fonte de resolução e Hz, com o modo atual só quando lido com certeza; o PDF pode ficar apertado com 23 colunas, e a Task 4 manda olhar o arquivo e ajustar os pesos.
