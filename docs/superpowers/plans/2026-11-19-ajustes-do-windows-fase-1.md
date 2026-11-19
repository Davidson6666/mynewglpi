# Ajustes do Windows, fase 1 (motor e ajustes de máquina) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Aplicar, desfazer e ler o estado de ajustes do Windows de **alcance máquina** (registro em HKLM, serviços, `powercfg`) em máquinas remotas, por um catálogo fixo, do agente à tela.

**Architecture:** Três novas ações com alvo (`ajuste_aplicar`, `ajuste_desfazer` levam o id do ajuste; `ajuste_ler` lê todos), no mesmo caminho das ações de serviço de hoje (catálogo em `packages/shared` e em Go, função `acao_remota_pedir`, executor SYSTEM). O que cada ajuste faz é uma lista **tipada** de operações em Go (`internal/ajustes`); o servidor só manda o id, conferido na API, no banco (tabela `ajustes_catalogo`) e no agente. O valor anterior de cada item é guardado em `ajustes.json` antes de aplicar, e o desfazer o restaura. O estado fica numa tabela nova `ajustes_da_maquina`, escrita só pela função do banco que recebe o resultado do agente.

**Tech Stack:** Go 1.27 (agente, `golang.org/x/sys/windows/registry` e `svc/mgr`), TypeScript/zod (`packages/shared`), Fastify + Drizzle + PostgreSQL com RLS (API), React/Tailwind (tela), Playwright (e2e), Vitest.

**Spec:** `docs/superpowers/specs/2026-11-19-ajustes-do-windows-design.md` (aprovado pelo David em 2026-11-19). Ler também `docs/superpowers/specs/2026-11-05-saude-e-reparos-design.md` (padrão das ações com alvo).

## Global Constraints

- Go: toolchain local `C:\Users\david\ferramentas\go1.27.3\go\bin\go.exe` (`GO_BIN`), `GOTOOLCHAIN=local`, `CGO_ENABLED=0`, `GOFLAGS=-mod=readonly`. Verificar com `node scripts/agente.mjs verificar` (gofmt, vet, mod verify, test).
- **Só `internal/servidor` fala com a rede** (`regras_test.go`). O pacote `ajustes` não importa `net`, `os/exec`, `net/http`.
- O servidor **nunca** manda comando, caminho, chave de registro ou texto executável: só o **id** do ajuste. Id fora do catálogo é recusado na API, no banco e no agente.
- Operações permitidas na fase 1 (e só estas): gravar/remover valor DWORD ou string em chave de **HKLM** de uma lista fixa; mudar o tipo de início de um serviço e parar; `powercfg.exe /hibernate on|off` (System32, argumentos fixos). Nenhuma toca serviço de `ServicosProtegidos`, nem `cybertec*`, nem `anydesk*`.
- Classes `excluido` (BitLocker, aviso de RDP, O&O ShutUp10++, desativar atualizações, autologin, OpenSSH, amostras do Defender) **não existem** no catálogo.
- Códigos de resultado são palavras fixas, nunca texto do sistema ou caminho (padrão atual).
- Código e comentários em inglês; texto de tela e de erro em português do Brasil; nomes de tabela e coluna em português snake_case.
- TDD: nenhum código de produção sem um teste que falhou antes. Commits pequenos, Conventional Commits em inglês, trailer `Co-Authored-By` conforme o sistema. **Nunca dar push sem o "pode" do David.**
- Antes de afirmar "pronto": prova numa VM Windows e depois numa máquina real; `/security-review` (CLAUDE.md seção 1).
- Banco: nova migração `0065` (a última hoje é `0064`), versionada, nunca alteração manual. Não altera tabelas de histórico; só acrescenta tabelas novas.

## Review Focus

Entradas que o spec implica e nenhum teste de tarefa cobre sozinho; cada uma tem teste na tarefa dona:

1. **Valor que já existe com outro tipo** (string onde se espera DWORD): aplicar não corrompe e o desfazer restaura o tipo original. (Tarefa 1)
2. **Aplicar duas vezes:** idempotente e o valor guardado **não** é sobrescrito pelo valor já aplicado (senão o desfazer deixaria o ajuste ligado). (Tarefa 1)
3. **Desfazer sem valor guardado** (agente reinstalado, `ajustes.json` apagado): usa o padrão do catálogo, sem erro. (Tarefa 1)
4. **Serviço que não existe** (Windows Home sem o serviço): o ajuste responde "não se aplica" para aquele item e não derruba os outros nem marca falha geral. (Tarefa 1)
5. **Falha no meio** (a 2ª de 3 operações falha): o que já foi feito é desfeito e o resultado é `falhou`, sem estado "meio aplicado". (Tarefa 1)
6. **Id inválido em três camadas** (API, função do banco, agente) e **máquina de outro cliente** (isolamento). (Tarefas 4, 6, 7)

---

## Task 1: Motor de ajustes (Go, puro)

**Files:**
- Create: `apps/agente/internal/ajustes/ajustes.go` (tipos), `motor.go` (aplicar, desfazer, ler), `armazem.go` (valores anteriores)
- Test: `apps/agente/internal/ajustes/motor_test.go`

**Interfaces:**
- Produces:
  ```go
  type Estado string // EstadoAplicado "aplicado", EstadoNaoAplicado "nao_aplicado", EstadoParcial "parcial", EstadoDesconhecido "desconhecido"
  type Inicio string // InicioDesabilitado "desabilitado", InicioManual "manual", InicioAutomatico "automatico"
  type TipoOp int    // OpRegistro, OpServico, OpHibernacao
  type Valor struct { Tipo TipoValor; DWord uint32; Texto string } // TipoValor: ValorDWord, ValorTexto
  type Operacao struct {
      Tipo TipoOp
      Chave, Nome string // registro: chave de HKLM e nome do valor; serviço: Nome = nome do serviço
      Aplicar Valor     // registro
      PadraoRemover bool // registro: o padrão do Windows é o valor não existir
      Padrao Valor       // registro, quando PadraoRemover é false
      InicioAplicar, InicioPadrao Inicio // serviço
      Hibernar bool      // OpHibernacao: o valor aplicado (false = desligar)
  }
  type Ajuste struct { ID string; Reinicia bool; Operacoes []Operacao }
  type Registro interface { Ler(chave, nome string) (Valor, bool, error); Gravar(chave, nome string, v Valor) error; Remover(chave, nome string) error }
  type Servicos interface { Inicio(nome string) (Inicio, bool, error); DefinirInicio(nome string, i Inicio) error; Parar(nome string) error; Iniciar(nome string) error }
  type Energia interface { Hibernacao() (bool, error); DefinirHibernacao(ligada bool) error }
  type Armazem interface { Carregar() (map[string][]Anterior, error); Salvar(map[string][]Anterior) error } // Anterior = valor guardado de uma operação (existia?, valor, início)
  type Motor struct { Reg Registro; Svc Servicos; Pot Energia; Arm Armazem; Catalogo []Ajuste; Protegido func(nomeDoServico string) bool }
  func (m Motor) Aplicar(id string) (Estado, error)
  func (m Motor) Desfazer(id string) (Estado, error)
  func (m Motor) Ler(id string) (Estado, error)
  func (m Motor) LerTodos() map[string]Estado
  var ErrForaDoCatalogo, ErrNaoSeAplica error
  ```

- [ ] **Step 1: Escrever os testes que falham**, com `Registro`, `Servicos`, `Energia` e `Armazem` de mentira em memória, em `motor_test.go`:
  - `TestAplicarGravaOsValoresEGuardaOsAnteriores`, `TestLerDizAplicadoNaoAplicadoEParcial`
  - `TestDesfazerRestauraOValorAnteriorInclusiveOTipo` (Review Focus 1) e `TestDesfazerRemoveOQueNaoExistia`
  - `TestAplicarDuasVezesNaoSobrescreveOGuardado` (Review Focus 2)
  - `TestDesfazerSemGuardadoUsaOPadraoDoCatalogo` (Review Focus 3)
  - `TestServicoQueNaoExisteNaoDerrubaOsOutrosItens` (Review Focus 4: o item vira "não se aplica", o resto aplica, o estado conta só os itens que existem)
  - `TestFalhaNoMeioDesfazOQueJaFoi` (Review Focus 5: `Registro.Gravar` falha na 2ª chamada; nada fica alterado; erro devolvido)
  - `TestIDForaDoCatalogoERecusado` (devolve `ErrForaDoCatalogo`, nada lido nem gravado)
  - `TestServicoProtegidoNuncaEMexido` (um ajuste do catálogo de teste com `lfsvc` é aceito; com `WinDefend`, `cybertec` ou `anydesk` o motor recusa e não toca em nada)
- [ ] **Step 2: Rodar e ver falhar.** Run: `go test ./internal/ajustes/ -count=1` (na pasta `apps/agente`). Expected: FAIL de compilação (símbolos não definidos).
- [ ] **Step 3: Implementar** os tipos e `Motor` acima. A proteção de serviços reaproveita `acoes.ServicoProtegido` **sem importar `acoes`** (para não criar ciclo: `ajustes` recebe a função por campo `Protegido func(nome string) bool` em `Motor`, preenchida pelo chamador).
- [ ] **Step 4: Rodar e ver passar.** Run: `go test ./internal/ajustes/ -count=1`. Expected: PASS.
- [ ] **Step 5: Commit.** `git add apps/agente/internal/ajustes && git commit -m "feat: engine for Windows tweaks with undo and stored previous values"`

## Task 2: Catálogo da fase 1 (dados, Go)

**Files:**
- Create: `apps/agente/internal/ajustes/catalogo.go`
- Test: `apps/agente/internal/ajustes/catalogo_test.go`

**Interfaces:**
- Consumes: `Ajuste`, `Operacao` (Tarefa 1).
- Produces: `var Catalogo []Ajuste`; `func IDs() []string` (ordem do catálogo); `func Existe(id string) bool`; `func ChavesPermitidas() []string`.

Os oito ajustes da fase 1, todos `essencial` e de alcance máquina. **Cada valor abaixo vem da leitura do `tweaks.json` do projeto de referência e precisa ser conferido na documentação da Microsoft antes de ser gravado no código** (o campo "Conferir" diz o quê). Quando a conferência discordar da referência, vale a Microsoft e a divergência é anotada num comentário do código.

| Id | Operações (aplicar → padrão) | Reinicia | Conferir |
|---|---|---|---|
| `atividades_desligar` | `HKLM\SOFTWARE\Policies\Microsoft\Windows\System`: `EnableActivityFeed` **0**, `PublishUserActivities` 0, `UploadUserActivities` 0 → remover os três | não | A leitura da referência trouxe `EnableActivityFeed`=**1**, o que contradiz "desligar". Política da Microsoft "Allow Activity Feed": 0 = desligado. Usar 0 e anotar a divergência. |
| `hibernacao_desligar` | `HKLM\System\CurrentControlSet\Control\Session Manager\Power`: `HibernateEnabled` 0 → 1; `HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\FlyoutMenuSettings`: `ShowHibernateOption` 0 → 1; `powercfg /hibernate off` → `on` | não | O `powercfg` já grava `HibernateEnabled`; conferir se o registro sozinho basta e se desligar não deixa `hiberfil.sys`. |
| `localizacao_desligar` | `HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\location`: `Value` (texto) `Deny` → `Allow`; `HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Sensor\Overrides\{BFA794E4-F964-4FDB-90F6-51056BFE4B44}`: `SensorPermissionState` 0 → 1; `HKLM\SYSTEM\Maps`: `AutoUpdateEnabled` 0 → 1; serviço `lfsvc` desabilitado (padrão manual) e parado | não | Valores e tipos. |
| `sugestoes_loja_reduzir` | `HKLM\SOFTWARE\Policies\Microsoft\Windows\CloudContent`: `DisableWindowsConsumerFeatures` 1 → remover | não | Política "Turn off Microsoft consumer experiences" (só em Pro/Enterprise): em Home o ajuste devolve "não se aplica". |
| `entrega_p2p_desligar` | `HKLM\SOFTWARE\Policies\Microsoft\Windows\DeliveryOptimization`: `DODownloadMode` 0 → remover | não | 0 = só HTTP (sem pares). |
| `wpbt_desligar` | `HKLM\SYSTEM\CurrentControlSet\Control\Session Manager`: `DisableWpbtExecution` 1 → remover | **sim** | — |
| `metadados_dispositivo_rede_bloquear` | `HKLM\SOFTWARE\Policies\Microsoft\Windows\Device Metadata`: `PreventDeviceMetadataFromNetwork` 1 → remover | não | — |
| `indexacao_desligar` | serviço `WSearch` desabilitado (padrão automático) e parado; desfazer: automático e iniciar | não | Ao desfazer, iniciar só se o padrão é automático. |

Ficam para a fase 2 (gravam em `HKCU`, por usuário): `telemetria_desligar`, `apps_segundo_plano_desligar`. Ficam fora da fase 1 os que precisam de Appx, DISM ou hosts.

- [ ] **Step 1: Escrever os testes que falham** em `catalogo_test.go`:
  - `TestCatalogoDaFase1TemOsOitoIDs` (lista exata, na ordem da tabela)
  - `TestCadaAjusteTemPadraoParaDesfazer` (toda operação de registro tem `PadraoRemover` ou `Padrao`; toda de serviço tem `InicioPadrao`)
  - `TestSoChavesPermitidasDoHKLM` (toda chave começa por um prefixo de `ChavesPermitidas()`: `SOFTWARE\Policies\Microsoft\Windows\`, `SYSTEM\CurrentControlSet\Control\`, `SYSTEM\Maps`, `SOFTWARE\Microsoft\Windows\CurrentVersion\`, `SOFTWARE\Microsoft\Windows NT\CurrentVersion\Sensor\`)
  - `TestNenhumAjusteMexeEmServicoProtegido` (usa a lista de `acoes.ServicosProtegidos` copiada por constante de teste e conferida por `internal/regras`, Tarefa 9)
  - `TestOsValoresDaFase1` (fixa, um a um, o que a tabela acima manda gravar, para uma troca por engano falhar)
  - `TestIDsSaoFormatoSeguro` (`^[a-z0-9_]{1,60}$`, sem repetição)
- [ ] **Step 2: Rodar e ver falhar.** Run: `go test ./internal/ajustes/ -run Catalogo -count=1`. Expected: FAIL.
- [ ] **Step 3: Implementar** `Catalogo`, `IDs`, `Existe`, `ChavesPermitidas`. Cada ajuste leva um comentário com a fonte conferida (documentação da Microsoft) e a divergência com a referência, se houve.
- [ ] **Step 4: Rodar e ver passar.** Expected: PASS.
- [ ] **Step 5: Commit.** `feat: catalog of the first eight machine-wide Windows tweaks`

## Task 3: Backends reais no Windows

**Files:**
- Create: `apps/agente/internal/servico/ajustes_windows.go`, `apps/agente/internal/servico/ajustes_windows_test.go`
- Modify: `apps/agente/internal/servico/executor_windows.go` (adiciona os métodos novos a `sistemaDoExecutor`)

**Interfaces:**
- Consumes: `ajustes.Registro`, `ajustes.Servicos`, `ajustes.Energia`, `ajustes.Armazem` (Tarefa 1); `PastaDados()` e o gerenciador de serviços já usados por `servicos_executor_windows.go`.
- Produces: `func novoMotor(pastaDados string) ajustes.Motor`; `registroWindows` (HKLM, `registry.SET_VALUE|QUERY_VALUE`, cria a chave se faltar ao gravar), `servicosWindows` (`mgr`, tipo de início e parar), `energiaWindows` (`%SystemRoot%\System32\powercfg.exe` com os argumentos fixos `/hibernate off` ou `/hibernate on`, nada mais), `armazemArquivo` (`ajustes.json` na pasta de dados, escrita atômica como `arquivo.EscreverAtomico`).

- [ ] **Step 1: Teste que falha** (`ajustes_windows_test.go`, marcado com a build tag/skip que o projeto já usa para testes que precisam de administrador): `TestRegistroWindowsGravaLeRemove` numa chave **de teste** em `HKLM\SOFTWARE\CybertecTeste` (criada e apagada pelo teste), `TestArmazemGravaEmArquivoAtomico` (roda em qualquer máquina, em pasta temporária), `TestPowercfgSoRecebeArgumentosFixos` (a função monta só `/hibernate on|off`).
- [ ] **Step 2: Rodar e ver falhar.** Run: `go test ./internal/servico/ -run "RegistroWindows|ArmazemGrava|Powercfg" -count=1`. Expected: FAIL (símbolos não definidos).
- [ ] **Step 3: Implementar** os quatro backends e `novoMotor`, e acrescentar a `sistemaDoExecutor` os métodos `AplicarAjuste(id string) (ajustes.Estado, error)`, `DesfazerAjuste(id string)` e `LerAjustes() map[string]ajustes.Estado` (Tarefa 4 declara na interface `Sistema`).
- [ ] **Step 4: Rodar e ver passar** (`armazem` e `powercfg` em qualquer máquina; o do registro numa máquina com administrador). Expected: PASS.
- [ ] **Step 5: Commit.** `feat: Windows backends for the tweaks (registry, services, powercfg, stored values)`

## Task 4: Ações novas no catálogo do agente

**Files:**
- Modify: `apps/agente/internal/acoes/acoes.go` (constantes, `Catalogo`, `Sistema`, `Executar`), `apps/agente/internal/acoes/reparos.go` (`ComAlvo`, `validarAlvo`)
- Create: `apps/agente/internal/acoes/ajustes.go`
- Test: `apps/agente/internal/acoes/ajustes_test.go`

**Interfaces:**
- Consumes: `ajustes.Existe`, `ajustes.Estado`, `ajustes.ErrNaoSeAplica` (Tarefas 1 e 2).
- Produces: `AjusteAplicar = "ajuste_aplicar"`, `AjusteDesfazer = "ajuste_desfazer"`, `AjusteLer = "ajuste_ler"`; `Sistema` ganha `AplicarAjuste(id string) (ajustes.Estado, error)`, `DesfazerAjuste(id string) (ajustes.Estado, error)`, `LerAjustes() (map[string]ajustes.Estado, error)`; `func resultadoDoAjuste(...) Resultado`.

Regras: `AjusteAplicar` e `AjusteDesfazer` levam **alvo** (o id, validado por `ajustes.Existe`, senão `ErrPedidoInvalido`); `AjusteLer` **não** leva alvo. Resultado: `Codigo` `"aplicado"`, `"desfeito"` ou `"lido"`; `Numeros{"reinicia":1}` quando o ajuste pede reinício; falha → `ResultadoFalhou` com código `"ajuste"`; "não se aplica" → `ResultadoRecusada` com código `"nao_se_aplica"`; `AjusteLer` devolve `Detalhes` com uma linha `id:estado` por ajuste do catálogo.

- [ ] **Step 1: Testes que falham** em `ajustes_test.go` com um `Sistema` de mentira (o projeto já tem um nos testes de `acoes`): `TestAjusteAplicarLevaOIDComoAlvo`, `TestAlvoForaDoCatalogoERecusado` (Review Focus 6, camada do agente), `TestAjusteLerNaoAceitaAlvo`, `TestResultadoDoAjusteAplicado` (código, `reinicia`), `TestResultadoDeFalhaEDeNaoSeAplica`, `TestLerDevolveUmaLinhaIdDoisPontosEstado`, `TestArgumentosEDeArgumentosDosAjustes` (ida e volta pelo executor: 4 palavras para aplicar e desfazer, 3 para ler), `TestAjusteNaoEEmLoteNemReiniciaNada`.
- [ ] **Step 2: Rodar e ver falhar.** Run: `go test ./internal/acoes/ -run Ajuste -count=1`. Expected: FAIL.
- [ ] **Step 3: Implementar.** `Catalogo` ganha as três constantes; `ComAlvo` inclui `AjusteAplicar` e `AjusteDesfazer`; `validarAlvo` confere `ajustes.Existe(alvo)` para essas duas; `Executar` chama `executarAjuste`.
- [ ] **Step 4: Rodar tudo do pacote.** Run: `go test ./internal/acoes/ ./internal/servico/ -count=1`. Expected: PASS (inclusive os testes antigos de `acoes`).
- [ ] **Step 5: Commit.** `feat: ajuste_aplicar, ajuste_desfazer and ajuste_ler in the agent action catalog`

## Task 5: Contrato compartilhado (TypeScript)

**Files:**
- Create: `packages/shared/src/ajustes.ts`, `packages/shared/src/ajustes.test.ts`
- Modify: `packages/shared/src/acoes-remotas.ts` (códigos, rótulos, explicações, `ACOES_COM_ALVO`, schema), `packages/shared/src/permissoes.ts`, `packages/shared/src/index.ts` (exportar)
- Test: `packages/shared/src/acoes-reparos.test.ts` (acrescentar os casos novos; é onde mora o teste "os códigos do TypeScript e os do Go são iguais")

**Interfaces:**
- Produces: `AJUSTES_FASE_1` (ids na mesma ordem do Go), `type IdDeAjuste`, `ROTULO_AJUSTE`, `EXPLICACAO_AJUSTE`, `CLASSE_AJUSTE`, `AJUSTES_QUE_REINICIAM`; em `acoes-remotas.ts`: `'ajuste_aplicar' | 'ajuste_desfazer' | 'ajuste_ler'` em `ACOES_REMOTAS`, `ROTULO_ACAO_REMOTA`, `EXPLICACAO_ACAO_REMOTA`; permissão **`aplicar_ajustes`** (admin e gestor), seguindo o formato de `executar_acoes_remotas` em `permissoes.ts`; `ajuste_aplicar` e `ajuste_desfazer` em `ACOES_COM_ALVO`, com o alvo validado contra `AJUSTES_FASE_1` (`z.enum`), e `ajuste_ler` sem alvo.

- [ ] **Step 1: Testes que falham** (Vitest): `os ids do TypeScript são os do catálogo Go` (lê `apps/agente/internal/ajustes/catalogo.go` e compara a lista, no mesmo estilo do teste que já compara `ACOES_REMOTAS` com `acoes.go`), `ajuste_aplicar exige um alvo da lista` (rejeita vazio, id desconhecido, id com caractere fora de `[a-z0-9_]`), `ajuste_ler recusa alvo`, `todo ajuste tem rótulo, explicação e classe em português`, `aplicar_ajustes é de admin e gestor e não do técnico` (técnico só tem `executar_acoes_remotas`).
- [ ] **Step 2: Rodar e ver falhar.** Run: `pnpm --filter @glpi/shared test` (ou o comando de testes do pacote). Expected: FAIL.
- [ ] **Step 3: Implementar** o arquivo `ajustes.ts` e as mudanças em `acoes-remotas.ts` e `permissoes.ts`. Texto de explicação de cada ajuste em português simples: o que faz, o que **não** faz, se pede reinício, e se dá para desfazer.
- [ ] **Step 4: Rodar e ver passar**, e rodar o `typecheck` do pacote. Expected: PASS.
- [ ] **Step 5: Commit.** `feat: shared contract of the Windows tweaks (ids, labels, permission aplicar_ajustes)`

## Task 6: Banco (migração 0065)

**Files:**
- Create: `apps/api/drizzle/0065_ajustes_do_windows.sql`
- Modify: `apps/api/drizzle/meta/_journal.json`, `apps/api/src/db/schema.ts`
- Test: `apps/api/test/ajustes-banco.test.ts`

**Interfaces:**
- Consumes: `acoes_remotas`, `acao_remota_pedir(uuid,text,integer,text,boolean,boolean,text,uuid,text)` e `agente_acao_resultado(...)` na forma de `0056`; o padrão de RLS de `maquina_memoria_manual` (migração `0064`).
- Produces: tabela `ajustes_catalogo(id text primary key, classe text, reinicia boolean)` populada com os oito ids da fase 1; tabela `ajustes_da_maquina(cliente_id, maquina_id, ajuste, estado, atualizado_em, por_id)` com chave `(maquina_id, ajuste)`, `estado in ('aplicado','nao_aplicado','parcial','desconhecido')`, RLS por `cliente_id`, `GRANT SELECT` ao `glpi_app` e nenhum `INSERT/UPDATE/DELETE`; permissão `aplicar_ajustes` (inserida como as demais, no mesmo lugar onde `executar_acoes_remotas` é criada: conferir o arquivo de dados de referência que o `migrar` aplica).

Conteúdo da migração (seguir o molde de `0049` e `0056`):
1. `acoes_remotas_acao_valida`: recria o `CHECK` com as três ações novas. `acoes_remotas_parametros`: `ajuste_aplicar` e `ajuste_desfazer` exigem `alvo` e nada mais; `ajuste_ler` não aceita `alvo`. `acoes_remotas_alvo`: `ajuste_*` com `alvo ~ '^[a-z0-9_]{1,60}$'`. `acoes_remotas_detalhes`: `ajuste_ler` também pode levar detalhes.
2. `acao_remota_pedir`: recriada (as duas assinaturas antigas são removidas antes) com: as três ações na lista; para `ajuste_aplicar` e `ajuste_desfazer`, exigir `app_tem_permissao('aplicar_ajustes')` **além** de `app_eh_equipe()`; para `ajuste_ler`, `executar_acoes_remotas`; o `alvo` de `ajuste_*` **tem de existir em `ajustes_catalogo`** (senão `acao_invalida`); o alvo **não** é conferido contra o inventário (é do catálogo, não da máquina).
3. `agente_acao_resultado`: aceita `p_detalhes` também para `ajuste_ler`; em `ajuste_aplicar` concluída grava `aplicado` em `ajustes_da_maquina`, em `ajuste_desfazer` concluída grava `nao_aplicado`, em `ajuste_ler` concluída faz o upsert de cada linha `id:estado` dos detalhes (só ids do catálogo, só estados da lista; linha inválida é ignorada). `por_id` = quem pediu (`acoes_remotas.pedida_por_id`).
4. `eventos_maquina`: o evento de ação pedida e concluída já existe; só acrescentar `'alvo'` no JSON (já existe para as ações de alvo).

- [ ] **Step 1: Testes que falham** em `ajustes-banco.test.ts` (padrão de `acao-reparos.test.ts`): a tabela de catálogo tem exatamente os ids de `AJUSTES_FASE_1` (**o ponto que mantém o TypeScript e o banco iguais**); `acao_remota_pedir` recusa id fora do catálogo; recusa `ajuste_ler` com alvo; recusa `ajuste_aplicar` sem alvo; **o técnico sem `aplicar_ajustes` é recusado em `ajuste_aplicar` mas aceito em `ajuste_ler`**; máquina de **outro cliente** é recusada (isolamento); o resultado `concluida` de `ajuste_aplicar` grava `aplicado` e o de `ajuste_desfazer` grava `nao_aplicado`; o `ajuste_ler` com detalhes faz o upsert e ignora linha com id desconhecido; a aplicação não consegue `INSERT/UPDATE/DELETE` em `ajustes_da_maquina`; o RLS impede ler o estado de máquina de outro cliente.
- [ ] **Step 2: Rodar e ver falhar.** Run: `pnpm --filter @glpi/api test -- ajustes-banco`. Expected: FAIL (migração ainda não existe).
- [ ] **Step 3: Escrever a migração**, adicionar ao `_journal.json` e atualizar `schema.ts` (tabelas novas e colunas).
- [ ] **Step 4: Rodar e ver passar**, depois a suíte de banco existente (`acao-reparos`, `papel-de-parede-banco`, testes de isolamento). Expected: PASS.
- [ ] **Step 5: Commit.** `feat: database for the Windows tweaks (migration 0065: catalog, state, request and result functions)`

## Task 7: API

**Files:**
- Modify: `apps/api/src/agente/acoes.ts` (passar `alvo` já existe; só liberar as ações novas e mapear a permissão)
- Create: `apps/api/src/agente/ajustes.ts` (rota de leitura do estado), registrar em `apps/api/src/app.ts`
- Test: `apps/api/test/ajustes-api.test.ts`

**Interfaces:**
- Consumes: `pedirAcaoRemotaSchema` (Tarefa 5), `ajustes_da_maquina` e `ajustes_catalogo` (Tarefa 6).
- Produces: `GET /api/maquinas/:id/ajustes` → `[{ id, rotulo, classe, reinicia, estado, atualizadoEm }]`, só para a equipe com acesso ao cliente; o portal do cliente **não** recebe a rota.

- [ ] **Step 1: Testes que falham** (`ajustes-api.test.ts`, no estilo de `acao-reparos.test.ts` e dos testes de isolamento): `POST /api/maquinas/:id/acoes` com `ajuste_aplicar` e alvo válido cria a ação (201); alvo desconhecido dá 400 em português; técnico sem a permissão dá 403 em `ajuste_aplicar` e passa em `ajuste_ler`; **usuário de cliente (portal) recebe 403/404 na rota de ajustes**; máquina de outro cliente dá 404; a lista traz os oito ajustes (os que a máquina ainda não leu vêm com `estado: "desconhecido"`); a auditoria registra o pedido; **ajuste_* não é aceito em lote** (`pedirAcaoEmLoteSchema` continua recusando).
- [ ] **Step 2: Rodar e ver falhar.** Run: `pnpm --filter @glpi/api test -- ajustes-api`. Expected: FAIL.
- [ ] **Step 3: Implementar** a rota e o mapeamento de permissão (as mensagens de erro de `acao_invalida`, `sem_permissao` e `acao_em_andamento` já existem; reaproveitar e acrescentar "Esse ajuste não existe na lista.").
- [ ] **Step 4: Rodar e ver passar**, depois `pnpm test:rapido` na API. Expected: PASS.
- [ ] **Step 5: Commit.** `feat: API for the Windows tweaks (request, state list, permission)`

## Task 8: Tela

**Files:**
- Create: `apps/web/src/components/maquinas/ajustes.tsx`, `apps/web/src/lib/ajustes.ts` (cliente da API e tradução de estado)
- Modify: a página da máquina onde `acoes-do-inventario.tsx` é usado (achar com `grep -rn "AcoesDoInventario" apps/web/src`) para acrescentar a aba **Ajustes**
- Test: `apps/web/e2e/ajustes.spec.ts` (projetos `celular` e `desktop`), e teste de componente se o projeto já usa Vitest para componentes

**Interfaces:**
- Consumes: `GET /api/maquinas/:id/ajustes`, `POST /api/maquinas/:id/acoes` (Tarefas 5 e 7), `ROTULO_AJUSTE`, `EXPLICACAO_AJUSTE`.

Comportamento: lista dos ajustes com rótulo, explicação curta, estado (selo "Aplicado" / "Não aplicado" / "Parcial" / "Sem leitura"), botões **Aplicar** e **Desfazer** (só com a permissão `aplicar_ajustes`; sem ela, só leitura) e **Ler estado agora** (pede `ajuste_ler`). Aplicar pede a confirmação padrão das ações (explicação + "Confirmar"); ajuste de classe avançado pede a frase **"sim quero aplicar"** (na fase 1 não há avançado, mas o componente já suporta). Aviso "pede reinício" quando for o caso. Depois de pedir, mostra "Pedido enviado" e atualiza o estado quando a ação terminar (mesmo padrão de espera das ações de hoje). Linguagem de tarefa, sem termos técnicos nem códigos; sem rolagem horizontal no celular.

- [ ] **Step 1: Teste e2e que falha**: gestor abre a máquina, vê a aba Ajustes com os oito itens; aplica um ajuste, confirma e vê "Pedido enviado"; o técnico sem permissão não vê os botões Aplicar e Desfazer; **sem rolagem horizontal** nos dois projetos (usar `semRolagemHorizontal` de `e2e/apoio`).
- [ ] **Step 2: Rodar e ver falhar.** Run: `pnpm --filter @glpi/web exec playwright test e2e/ajustes.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implementar** a aba. Seguir `docs/design.md` e o aspecto de `acoes-do-inventario.tsx`.
- [ ] **Step 4: Rodar e ver passar**, e olhar a tela no navegador (desktop e celular) antes de dizer que está pronta.
- [ ] **Step 5: Commit.** `feat: Ajustes tab on the machine page`

## Task 9: Travas de segurança (Go, regras)

**Files:**
- Create: `apps/agente/internal/regras/ajustes_test.go`
- Modify: `apps/agente/internal/regras/programas_test.go` (acrescentar `powercfg.exe` à lista dos programas que o executor pode iniciar, com argumentos fixos)

- [ ] **Step 1: Testes que falham** (no estilo de `papel_test.go` e `programas_test.go`, lendo o código-fonte):
  - `TestOPacoteAjustesNaoFalaComRedeNemIniciaProgramas` (sem `net`, `net/http`, `os/exec`, `syscall` em `internal/ajustes`)
  - `TestSoOExecutorMexeNoRegistroDosAjustes` (os arquivos que importam `windows/registry` para gravar ajustes são só `internal/servico/ajustes_windows.go`)
  - `TestPowercfgSoComArgumentosFixos` (a única chamada é `System32\powercfg.exe` com `/hibernate on` ou `/hibernate off`)
  - `TestNenhumItemExcluidoEstaNoCatalogo` (lista de palavras proibidas: `bitlocker`, `rdp`, `shutup`, `autologon`, `openssh`, `sample` do Defender, `wuauserv` desligar)
  - `TestNenhumAjusteMexeEmServicoProtegido` (cruza `ajustes.Catalogo` com `acoes.ServicosProtegidos` e os prefixos `cybertec*` e `anydesk*`)
  - `TestOIDDoAjusteNuncaViraCaminhoNemComando` (o id só entra em lookup no mapa do catálogo; nenhuma concatenação do id em chave de registro, nome de arquivo ou argumento de programa)
  - `TestAsAcoesDeAjusteNaoVaoEmLote` e `TestAcoesDeAjusteSaoAsTresDoCatalogo`
- [ ] **Step 2: Rodar e ver falhar.** Run: `go test ./internal/regras/ -run Ajustes -count=1`. Expected: FAIL.
- [ ] **Step 3: Ajustar o que for preciso** (os testes devem passar com o código das tarefas anteriores; se algum falhar, o defeito é do código, não do teste).
- [ ] **Step 4: Rodar a suíte completa do agente.** Run: `node scripts/agente.mjs verificar`. Expected: PASS.
- [ ] **Step 5: Commit.** `test: locks for the Windows tweaks (no network, no free text, fixed program arguments)`

## Task 10: Versão, documentos, prova e revisão

**Files:**
- Modify: `apps/agente/internal/versao/versao.go` (`0.26.0`), `CLAUDE.md` (nova exceção do executor: ajustes de máquina e `powercfg.exe`, decisão do David de 2026-11-19), `docs/progresso.md`, `docs/glossario.md` (ajuste), `docs/agente-contrato.md` (as três ações e o resultado), `docs/rotas.md` (`GET /api/maquinas/:id/ajustes`), `README.md` se houver skill nova
- Create: `docs/ajustes-do-windows.md` (guia do técnico: o que cada ajuste faz e como desfazer)

- [ ] **Step 1: Atualizar a versão e os documentos.** Registrar em `docs/progresso.md` o que foi feito, as decisões e as pendências (fases 2 a 6).
- [ ] **Step 2: Suíte completa.** Run: `pnpm test` (inclui os testes de isolamento) e `node scripts/agente.mjs verificar`. Expected: tudo PASS, sem teste pulado por conveniência.
- [ ] **Step 3: Prova numa VM Windows** (bancada `apps/agente/teste-vm`; ver `docs/etapa-5.md`): instalar o agente 0.26.0, rodar `ajuste_ler`, aplicar cada um dos oito ajustes, conferir o valor no registro e o serviço, desfazer e conferir que voltou ao valor anterior, aplicar duas vezes, reiniciar a VM e ler de novo. Anotar o resultado em `docs/progresso.md`.
- [ ] **Step 4: `/security-review`** (autenticação, permissões, comunicação com o servidor e configuração do agente foram tocadas). Corrigir o que apontar.
- [ ] **Step 5: Commit.** `feat: agent 0.26.0 with Windows tweaks (phase 1)`. **Não dar push, não publicar a versão e não ligar para máquinas reais sem o "pode" do David.** Depois da prova na VM, a publicação da 0.26.0 segue o roteiro de sempre (tela "Versões do agente", sem marcar estável até testar numa máquina da loja).

## Fases seguintes (cada uma ganha o seu plano depois que a anterior estiver provada)

2. Alcance **usuário** (`HKCU` por perfil, perfil padrão e perfis offline): `telemetria_desligar`, `apps_segundo_plano_desligar` e as alternâncias de interface.
3. Remover e bloquear (Appx, Edge, OneDrive, hosts) e energia.
4. Rede (IPv6, DNS por lista), recursos do Windows (DISM) e política do Windows Update.
5. Programas (winget), com a prova do winget como SYSTEM numa VM antes de qualquer promessa.
6. Pacotes e lote; ajustes de classe avançada com a frase "sim quero aplicar".
