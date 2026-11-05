# Saúde, reparos, serviços, desinstalação, laudo e alertas: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the agent reports machine health and runs a fixed catalog of repairs, service controls and uninstalls; the system scores health, shows it, alerts on failing disks and prints a machine report.

**Architecture:** health is read by the Windows collector through Windows APIs only (no WMI, no external program), sent as an optional `saude` group of the inventory, scored by the shared rule and shown on the record. Repairs, services and uninstalls are new codes of the remote-action catalog; the executor runs the approved Windows programs from System32 with fixed arguments (one new file, pinned by a rules test), controls services through the service manager, and finds an uninstaller on the machine by the program name. Agent 0.19.0 reaches the machines by the self-update.

**Tech Stack:** Go (golang.org/x/sys/windows), TypeScript, Zod, Fastify, Drizzle, PostgreSQL, pdfkit, React, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-05-saude-e-reparos-design.md`

## Global Constraints

- The collector stays without WMI, COM, `os/exec` or shell; new DLLs/functions/keys are added to the allow-lists of `internal/regras/coleta_test.go` one by one.
- Only `internal/servico/msinfo_windows.go` and a new `internal/servico/programas_windows.go` import `os/exec`; every `exec.CommandContext` has a constant program from System32 (or, for the declared silent uninstall, the command read from the machine's own registry) and fixed arguments. No text from the server becomes an argument except as a lookup key.
- New inventory fields are optional; an agent without them still works.
- Protected services and programs are fixed lists in the agent AND checked by the server.
- Results go back as codes and numbers, never program output.
- Agent version 0.19.0; kit checksum updated; release signed and published for the self-update.

## Review Focus

1. A machine with no battery, no NVMe, an old Windows without some registry key: the health group is partial, no crash, no points lost.
2. A service or program name that is not in the machine's last inventory: refused by the server and by the agent.
3. `correcao_profunda` taking more than the default executor wait: the agent waits its own deadline and the server does not mark it lost early.
4. An uninstaller that opens a window anyway: the executor's time limit ends it and reports `desinstalacao_sem_resposta`.
5. A failing disk reported twice: one alert per machine and problem, not one per inventory.

---

### Task 1: Health contract and score (shared)

**Files:** Modify `packages/shared/src/agente.ts` (optional `saude` in `inventarioSchema`), `packages/shared/src/nota.ts`; Tests `packages/shared/src/saude.test.ts`, `packages/shared/src/nota.test.ts`.

**Produces:** `saude?: { discos?: { nome: string; falhaPrevista: boolean | null; temperaturaC: number | null; horasLigado: number | null; desgastePercent: number | null }[]; bateria?: { capacidadeProjetoMWh: number; capacidadeAtualMWh: number; ciclos: number | null } | null; falhas30d?: { telasAzuis: number; desligamentosInesperados: number; errosDisco: number; travamentos: number }; windows?: { ultimaAtualizacao: string | null; reinicioPendente: boolean | null; ativado: boolean | null; firewallLigado: boolean | null }; win11?: { tpm2: boolean | null; secureBoot: boolean | null; uefi: boolean | null }; uso?: { diasLigado: number | null; memoriaUsoPercent: number | null; inicializacao: string[] } }`. Score rule additions exactly as the spec (disk failure −40, wear >90% −20, >3 blue screens −15, unexpected shutdowns −5, battery wear >50% −5, no update for 60+ days −10, Windows 11 incompatibility as a suggestion with 0 points).

- [ ] Tests first (each new rule, missing data costs nothing, old inventory still valid), implement, PASS, commit `feat(shared): machine health in the inventory and in the score`.

### Task 2: Health collector (agent)

**Files:** Create `apps/agente/internal/coleta_windows/saude.go` (+ helpers per source), `apps/agente/internal/inventario` fields; Modify `apps/agente/internal/regras/coleta_test.go` (allow-lists); Test pure parsers in `apps/agente/internal/inventario/saude_test.go` and a real-machine test in `coleta_windows/saude_test.go`.

**Sources (APIs only):** disk failure `IOCTL_STORAGE_PREDICT_FAILURE`; NVMe health log (temperature, power-on hours, percentage used) by `IOCTL_STORAGE_QUERY_PROPERTY` protocol-specific; battery `IOCTL_BATTERY_QUERY_INFORMATION` through SetupAPI; events `EvtQuery` (wevtapi.dll) counting System 1001/BugCheck, Kernel-Power 41, disk/ntfs errors, Application 1000 in 30 days; last update and reboot pending from fixed registry keys; firewall from the FirewallPolicy keys; Secure Boot from `SYSTEM\CurrentControlSet\Control\SecureBoot\State`; UEFI by `GetFirmwareType`; TPM by `Tbsi_GetDeviceInfo` (tbs.dll); activation by `SLIsGenuineLocal` (slc.dll); uptime by `GetTickCount64`; memory use by `GlobalMemoryStatusEx`; startup programs from HKLM Run keys only.

- BitLocker of C: through the shell property `System.Volume.BitLockerProtection` (no WMI). CPU temperature is NOT collected here: it is the executor action `medir_temperatura` (WMI `MSAcpi_ThermalZoneTemperature`, exception of 2026-11-05), added to Tasks 4 and 5.
- [ ] Parser tests first (NVMe log bytes, battery structs, event counts), implement, update allow-lists with comments dated 2026-11-05, real collection test on this notebook, `node scripts/agente.mjs verificar`, commit `feat(agent): machine health collection`.

### Task 3: Health on the screen and alerts (API + web)

**Files:** Modify `apps/api/src/agente/equipe.ts` (`especificacoes` carries `saude`), alert on inventory receipt (`apps/api/src/agente/inventario*.ts`, notification to the team bell, once per machine and problem); Modify `apps/web/src/components/maquinas/especificacoes.tsx` (group "Saúde"); Tests API + e2e.

- [ ] Tests first (health passes through, no software list leaks, alert once, portal never), implement, PASS, commit `feat: machine health on the record and failing-disk alerts`.

### Task 4: Catalog of repairs, services and uninstall (shared + DB + API)

**Files:** `packages/shared/src/acoes-remotas.ts` (codes `correcao_rapida`, `correcao_profunda`, `rede_redefinir`, `windows_update_buscar`, `servico_parar`, `servico_iniciar`, `servico_reiniciar`, `programa_desinstalar`; parameter `alvo` for services and programs; labels and explanations; protected lists); migration 0048 (action CHECK, `alvo` column with constraint, `acao_remota_pedir` with `p_alvo`, agent payload carries `alvo`, deadline per action); `apps/api/src/agente/acoes.ts`; Tests API + isolation.

- [ ] Tests first (alvo only for those codes, validated, must be in the last inventory, protected refused, batch allowed for repairs, never for uninstall), implement, PASS, commit `feat(api): repairs, service control and uninstall in the remote actions (migration 0048)`.

### Task 5: Executor (agent)

**Files:** `apps/agente/internal/acoes/acoes.go` (codes, `Alvo`, validation, protected lists, deadlines), `apps/agente/internal/servico/programas_windows.go` (the approved programs, fixed arguments), `executor_windows.go` (services through the service manager; uninstall lookup in the Uninstall keys: MSI by product code with msiexec, else `QuietUninstallString`, else refuse), `nucleo/acoes.go` (per-action wait), rules tests (`regras/msinfo_test.go` generalized to the two files); version 0.19.0.

- [ ] Tests first (catalog, arguments, protected, lookup parser for uninstall strings, rules), implement, `verificar` and `integracao`, commit `feat(agent): repairs, services and uninstall (agent 0.19.0)`.

### Task 6: Screens for the new actions

**Files:** `apps/web/src/components/maquinas/acoes-remotas.tsx` (new cards), the agent tab lists of services and programs (buttons Parar/Iniciar/Reiniciar and Desinstalar with typed confirmation), batch bar (correção rápida/profunda); e2e.

- [ ] Tests first, implement, PASS desktop and phone, commit `feat(web): repairs, service control and uninstall`.

### Task 7: Machine report PDF

**Files:** `apps/api/src/maquinas/laudo.ts` (+ route `GET /api/maquinas/:id/laudo`, audited), button on the record; tests.

- [ ] Tests first (PDF, no internal data, audit), implement, commit `feat: machine report PDF`.

### Task 8: Release and close

- [ ] Full API suite alone, web type check, e2e touched, `/security-review`, docs (progresso, rotas, etapa-5, agente-contrato, hospedagem-render 0048), build 0.19.0, kit checksum, Desktop kit and zip, sign the release with the main key for the David to publish. Commit `chore(agent): kit 0.19.0`.
