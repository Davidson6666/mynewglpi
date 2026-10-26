<#
  Conduz o roteiro do passo 2 a partir do computador HOST, por PowerShell Direct (sem rede, sem abrir porta
  na VM). Uso restrito às duas VMs de teste: agente-teste-limpa e agente-teste-copia.

  Regras (ordem do David, 2026-10-22):
   - as senhas ficam SÓ no .env local (VM_ADMIN_SENHA, VM_COMUM_SENHA): nunca em documento, log, commit ou tela;
   - cada comando executado (no host e na VM) é gravado com data e hora em apps\agente\dist\registro-comandos.md;
   - antes do roteiro, restaura o checkpoint base-limpa-23-10-2026; ao final, restaura de novo;
   - não cria nem altera regra de firewall, rede ou configuração do Hyper-V.

  Ações (nesta ordem):
    .\vm.ps1 -Acao Verificar           # só leitura
    .\vm.ps1 -Acao Servidor            # API de teste (127.0.0.1:3300) + HTTPS de teste escutando SÓ no endereço do host na rede da VM (hoje 192.168.18.19:8443)
    .\vm.ps1 -Acao Restaurar            # checkpoint + liga a VM
    .\vm.ps1 -Acao Preparar             # kit, API de teste, HTTPS de teste, arquivos na VM, passo 0
    .\vm.ps1 -Acao Roteiro             # passos 1 a 6 em sequência, numa só execução (o código de uso único fica só na memória)
    .\vm.ps1 -Acao Passo -Numero 3      # um passo isolado (os passos 1 e 4 só pelo Roteiro, por causa do código)
    .\vm.ps1 -Acao Finalizar            # resultados, restaura o checkpoint, para API e HTTPS de teste
#>
param(
  [Parameter(Mandatory = $true)][ValidateSet('Verificar', 'Servidor', 'Restaurar', 'Preparar', 'Diagnostico', 'Instalar', 'Passo5Comum', 'CompararInventario', 'DiagTarefa', 'DiagCopia', 'Passo6a', 'Passo', 'Roteiro', 'CriarCopia', 'ExcluirCopia', 'ParaCapturas', 'Passo8Fila', 'Passo9Desinstalar', 'Passo10Instalador', 'Passo11Atualizacao', 'Passo11Diag', 'Passo11Resto', 'Passo11Fase', 'Passo12Implantacao', 'DiagSessao', 'CopiarRoteiro', 'Finalizar')][string]$Acao,
  [int]$Numero = 0,
  [switch]$Depois,
  [switch]$ConfirmoReemitir,   # only after the David confirms: lets proxytls issue the test certificate (or authority) again
  [string]$Servidor = 'https://192.168.18.19:8443'
)
$ErrorActionPreference = 'Stop'
$Raiz = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$Modulo = Join-Path $Raiz 'apps\agente'
$Kit = Join-Path $Modulo 'dist\kit-vm'
$Registro = Join-Path $Modulo 'dist\registro-comandos.md'
$Estado = Join-Path $Modulo 'dist\vm-estado.json'
$VmLimpa = 'agente-teste-limpa'
$VmCopia = 'agente-teste-copia'
$Checkpoint = 'base-limpa-23-10-2026'         # agente-teste-limpa (refeito pelo David em 2026-10-23, com a rede e as contas prontas)
$CheckpointCopia = 'base-limpa-23-10-2026'    # agente-teste-copia
$PastaTls = Join-Path $env:USERPROFILE 'ferramentas\agente-tls'
$Go = Join-Path $env:USERPROFILE 'ferramentas\go1.27.3\go\bin\go.exe'
$VmPermitidas = @($VmLimpa, $VmCopia)
# agente-teste-copia was deleted on 2026-10-23 (disk too); step 6a needs a new copy to be made first.
function TemVm([string]$Nome) { [bool](Get-VM -Name $Nome -ErrorAction SilentlyContinue) }
function ExigeCopia { if (-not (TemVm $VmCopia)) { throw "A VM $VmCopia foi excluída em 2026-10-23. Para refazer o passo 6a é preciso criar outra cópia (e o David autorizar)." } }
# The ONLY address the test HTTPS server listens on (the host's address on the home network). Never 0.0.0.0, never localhost.
$EnderecoHost = '192.168.18.19'   # was 192.168.18.8 until 2026-10-23 and 192.168.18.4 until 2026-10-24: the host's address on the external switch changes (DHCP)
$PortaTls = 8443
New-Item -ItemType Directory -Force -Path (Split-Path $Registro) | Out-Null
if (-not (Test-Path $Registro)) { "| Data e hora | Onde | Comando | Resultado |`n|---|---|---|---|" | Set-Content -Encoding UTF8 $Registro }

# Writes one row of the command log. Never receives a password: callers pass only descriptions.
function Log([string]$Onde, [string]$Comando, [string]$Resultado) {
  $c = ($Comando -replace '\|', '\|' -replace "`r?`n", ' ')
  $r = ($Resultado -replace '\|', '\|' -replace "`r?`n", ' ')
  Add-Content -Encoding UTF8 -Path $Registro -Value ("| {0} | {1} | ``{2}`` | {3} |" -f (Get-Date -Format 's'), $Onde, $c, $r)
}
function Executa([string]$Onde, [string]$Comando, [scriptblock]$Bloco) {
  try { $saida = & $Bloco; Log $Onde $Comando 'ok'; return $saida }
  catch { Log $Onde $Comando ("ERRO: " + $_.Exception.Message); throw }
}
function SoVmDeTeste([string]$Nome) { if ($VmPermitidas -notcontains $Nome) { throw "VM não autorizada: $Nome" } }

# Credentials come ONLY from the local .env; the values are never printed or logged.
function LerEnv([string]$Chave) {
  $linha = Select-String -Path (Join-Path $Raiz '.env') -Pattern ("^{0}=(.*)$" -f [regex]::Escape($Chave)) | Select-Object -First 1
  if ($linha) { return $linha.Matches[0].Groups[1].Value.Trim().Trim('"') }
  return $null
}
function Credencial([string]$ChaveUsuario, [string]$ChaveSenha) {
  $u = LerEnv $ChaveUsuario; $s = LerEnv $ChaveSenha
  if (-not $u -or -not $s) { throw "Faltam $ChaveUsuario / $ChaveSenha no .env local (o valor nunca é impresso)." }
  New-Object System.Management.Automation.PSCredential($u, (ConvertTo-SecureString $s -AsPlainText -Force))
}
function SessaoNaVm([string]$Vm, [string]$Quem) {
  SoVmDeTeste $Vm
  if ($Quem -eq 'admin') { $c = Credencial 'VM_ADMIN_USUARIO' 'VM_ADMIN_SENHA' } else { $c = Credencial 'VM_COMUM_USUARIO' 'VM_COMUM_SENHA' }
  New-PSSession -VMName $Vm -Credential $c
}
# Confirms both passwords from the .env BEFORE an operation, with one attempt each and no value shown:
# the administrator by opening one PowerShell Direct session, and the common user by asking the guest to
# validate it against its local accounts (it is not an administrator, so it cannot open the session itself).
# A refused credential stops everything: nothing is repeated, to never lock an account.
function ConfirmaCredenciais([string]$Operacao) {
  $adm = Credencial 'VM_ADMIN_USUARIO' 'VM_ADMIN_SENHA'
  $com = Credencial 'VM_COMUM_USUARIO' 'VM_COMUM_SENHA'
  $s = $null
  try { $s = New-PSSession -VMName $VmLimpa -Credential $adm -ErrorAction Stop }
  catch {
    Log "vm:$VmLimpa" "confirmar VM_ADMIN_SENHA antes de: $Operacao" 'RECUSADA'
    throw 'VM_ADMIN_SENHA: a VM recusou a credencial do administrador. Parei, sem repetir.'
  }
  try {
    $ok = Invoke-Command -Session $s -ArgumentList @($com.UserName, $com.GetNetworkCredential().Password) -ScriptBlock {
      param($u, $p)
      Add-Type -AssemblyName System.DirectoryServices.AccountManagement
      $ctx = New-Object System.DirectoryServices.AccountManagement.PrincipalContext([System.DirectoryServices.AccountManagement.ContextType]::Machine)
      $ctx.ValidateCredentials($u, $p)
    }
  } finally { Remove-PSSession $s -ErrorAction SilentlyContinue }
  Log "vm:$VmLimpa" "confirmar VM_ADMIN_SENHA e VM_COMUM_SENHA antes de: $Operacao" ("administrador: aceita; usuário comum: " + $(if ($ok) { 'aceita' } else { 'RECUSADA' }))
  Write-Host ("Credenciais antes de '{0}': administrador aceita; usuário comum {1}" -f $Operacao, $(if ($ok) { 'aceita' } else { 'RECUSADA' }))
  if (-not $ok) { throw 'VM_COMUM_SENHA: a VM recusou a credencial do usuário comum. Parei, sem repetir.' }
}
function EsperarVm([string]$Vm, [int]$Segundos = 300) {
  # Waits for the guest to accept PowerShell Direct. A refused credential is NOT retried: repeating a wrong
  # login can lock the account, and the cause is not time, it is the credential. Only "not ready yet" is retried.
  $fim = (Get-Date).AddSeconds($Segundos)
  while ((Get-Date) -lt $fim) {
    try { $s = SessaoNaVm $Vm 'admin'; Remove-PSSession $s; return $true }
    catch {
      $m = $_.Exception.Message
      Log "vm:$Vm" 'New-PSSession -VMName (PowerShell Direct)' ('tentativa recusada: ' + $m.Trim())
      if ($m -match 'credencial|credential|senha|password|logon') { throw ("O convidado recusou a credencial ($($m.Trim())). Não repeti a tentativa para não bloquear a conta.") }
      Start-Sleep 10
    }
  }
  return $false
}
function NaVm([string]$Vm, [string]$Descricao, [scriptblock]$Bloco, [object[]]$Argumentos = @()) {
  $s = SessaoNaVm $Vm 'admin'
  try { Executa "vm:$Vm" $Descricao { Invoke-Command -Session $s -ScriptBlock $Bloco -ArgumentList $Argumentos } }
  finally { Remove-PSSession $s -ErrorAction SilentlyContinue }
}
# NODE_NO_WARNINGS: a deprecation notice that node prints on stderr would be taken by PowerShell as an error.
function RodaNode([string[]]$Args2) { $env:NODE_NO_WARNINGS = '1'; & node.exe (Join-Path $Modulo 'teste-vm\host.mjs') @Args2 }
# The host side of the self-update test (TypeScript, run with the tsx of the API package; talks only to the TEST database).
function RodaTsx([string[]]$Args2) {
  $env:NODE_NO_WARNINGS = '1'
  Push-Location (Join-Path $Raiz 'apps\api')
  try { & pnpm.cmd exec tsx --conditions=development src/agente/vm-atualizacao.ts @Args2 } finally { Pop-Location }
}
function Salvar-Estado($o) { $o | ConvertTo-Json | Set-Content -Encoding UTF8 $Estado }
function Ler-Estado { if (Test-Path $Estado) { Get-Content $Estado -Raw | ConvertFrom-Json } else { [pscustomobject]@{} } }


# Runs one step of the roteiro inside the VM (no questions: the host checks the database) and then
# shows what the server recorded.
function RodaPasso([int]$n, [bool]$dep, [string]$cod, [string]$maquina, [int]$fase = 1, [string]$cenario = '') {
  ConfirmaCredenciais ("passo $n" + $(if ($dep) { ' (depois do reinício)' } else { '' }))
  $s = SessaoNaVm $VmLimpa 'admin'
  try {
    $descricao = "roteiro-vm.ps1 -Passo $n" + $(if ($dep) { ' -Depois' } else { '' })
    $saida = Executa "vm:$VmLimpa" $descricao {
      Invoke-Command -Session $s -ArgumentList @($n, $Servidor, $cod, $dep, $fase, $cenario) -ScriptBlock {
        param($n, $srv, $cod, $dep, $fase, $cenario)
        Set-Location C:\teste
        $a = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', '.\roteiro-vm.ps1', '-Passo', $n, '-Servidor', $srv, '-SemPerguntas', '-Fase', $fase)
        if ($cenario) { $a += @('-Cenario', $cenario) }
        if ($cod) { $a += @('-Codigo', $cod) }
        if ($dep) { $a += '-Depois' }
        & powershell @a
      }
    }
    $saida | ForEach-Object { Write-Host $_ }
  } finally { Remove-PSSession $s -ErrorAction SilentlyContinue }
  Write-Host '--- o que o servidor registrou (conferência no host):'
  Executa 'host' 'host.mjs estado (banco de testes)' { RodaNode @('estado', $maquina) } | ForEach-Object { Write-Host $_ }
}

# Step 5, the common user's part: the task runs as usuario-comum (not elevated). The password goes to the
# task scheduler as an object, never on a command line.
# Step 7 (stage 5, step 3): the inventory read by the service account, the AnyDesk change that makes a new one go out
# at once, the connections measured, and then the host compares what the server stored with the facts of the VM.
# The host-only part of step 7: adds what the Hyper-V host knows (the configured memory, read only) to the facts of the VM
# and compares them with what the server stored. It can be run again on its own (-Acao CompararInventario).
function CompararInventarioNoHost([string]$maquina) {
  $dest = Join-Path $Modulo 'dist\resultados-vm'
  # The VM uses Dynamic Memory: the memory INSTALLED is what the host configured (read only), not what Windows can use now.
  $fp = Join-Path $dest 'fatos-vm.json'
  $memCfg = Executa 'host' 'Get-VMMemory (só leitura: a memória configurada da VM)' { [int64](Get-VMMemory -VMName $VmLimpa).Startup }
  $fj = Get-Content $fp -Raw -Encoding UTF8 | ConvertFrom-Json
  $fj | Add-Member -NotePropertyName memoriaConfigurada -NotePropertyValue ([int64]$memCfg) -Force
  $fj | ConvertTo-Json -Depth 6 | Set-Content -Encoding UTF8 $fp
  Write-Host '--- o que o servidor guardou do inventário, comparado com os fatos da VM (conferência no host):'
  $linhas = Executa 'host' 'host.mjs comparar (banco de testes x fatos da VM)' { RodaNode @('comparar', $maquina, (Join-Path $dest 'fatos-vm.json')) }
  $linhas | ForEach-Object { Write-Host $_ }
  $linhas | Set-Content -Encoding UTF8 (Join-Path $dest 'passo-7-comparacao.txt')
}

function PassoSeteInventario([string]$maquina) {
  RodaPasso 7 $false '' $maquina
  $dest = Join-Path $Modulo 'dist\resultados-vm'
  New-Item -ItemType Directory -Force -Path $dest | Out-Null
  $s = SessaoNaVm $VmLimpa 'admin'
  try {
    Executa 'host' 'Copy-Item -FromSession fatos-vm.json (os fatos da VM, sem segredo)' {
      Copy-Item -FromSession $s -Path 'C:\teste\resultados\fatos-vm.json' -Destination $dest -Force
    }
  } finally { Remove-PSSession $s -ErrorAction SilentlyContinue }
  CompararInventarioNoHost $maquina
}

# Step 8 (stage 5, step 4): the offline queue. In the VM the network of the agent is cut, the machine changes twice, the
# service is killed and comes back, the network returns; then the host checks in the database what the server received
# (each version once, after the network came back, oldest first). Run it after step 7 (-Acao Passo8Fila re-runs only this).
function PassoOitoFila([string]$maquina) {
  RodaPasso 8 $false '' $maquina
  $dest = Join-Path $Modulo 'dist\resultados-vm'
  New-Item -ItemType Directory -Force -Path $dest | Out-Null
  $s = SessaoNaVm $VmLimpa 'admin'
  try {
    Executa 'host' 'Copy-Item -FromSession fatos-fila.json (as horas da queda e os dois IDs de mentira, sem segredo)' {
      Copy-Item -FromSession $s -Path 'C:\teste\resultados\fatos-fila.json' -Destination $dest -Force
    }
  } finally { Remove-PSSession $s -ErrorAction SilentlyContinue }
  Write-Host '--- o que o servidor recebeu depois da queda (conferência no host):'
  $linhas = Executa 'host' 'host.mjs fila (banco de testes x fatos da queda)' { RodaNode @('fila', $maquina, (Join-Path $dest 'fatos-fila.json')) }
  $linhas | ForEach-Object { Write-Host $_ }
  $linhas | Set-Content -Encoding UTF8 (Join-Path $dest 'passo-8-comparacao.txt')
  # The raw table (times and order, no content) is saved next to the verdict, so the verdict can be audited without trusting its rules.
  $tabela = Executa 'host' 'host.mjs fila-tabela (a tabela bruta do que o servidor recebeu)' { RodaNode @('fila-tabela', $maquina, (Join-Path $dest 'fatos-fila.json')) }
  $tabela | ForEach-Object { Write-Host $_ }
  $tabela | Set-Content -Encoding UTF8 (Join-Path $dest 'passo-8-tabela.txt')
}

# Step 9 (stage 5, step 5, A13): the uninstaller. The clock of the VM is measured against the host's at the start (the
# question left open by the step 8 table), the agent is installed with a full queue, the uninstaller is run without and
# with administrator, the VM is restarted for real and the leftovers are checked. Run Servidor, Restaurar and Preparar
# first and Finalizar after.
function MedeRelogio {
  $s = SessaoNaVm $VmLimpa 'admin'
  try {
    $linhas = @()
    foreach ($i in 1..3) {
      $antes = [DateTime]::UtcNow
      $daVm = Invoke-Command -Session $s -ScriptBlock { [DateTime]::UtcNow }
      $depois = [DateTime]::UtcNow
      $meio = $antes.AddTicks([int64](($depois - $antes).Ticks / 2))
      $dif = ($daVm - $meio).TotalSeconds
      $linhas += ('medida {0}: relógio da VM menos o do host = {1:N1} s (ida e volta de {2:N0} ms)' -f $i, $dif, ($depois - $antes).TotalMilliseconds)
    }
  } finally { Remove-PSSession $s -ErrorAction SilentlyContinue }
  $dest = Join-Path $Modulo 'dist\resultados-vm'
  New-Item -ItemType Directory -Force -Path $dest | Out-Null
  $linhas | Set-Content -Encoding UTF8 (Join-Path $dest 'relogio-vm-host.txt')
  $linhas | ForEach-Object { Write-Host $_ }
  Log 'host' 'medida do relógio da VM contra o do host (PowerShell Direct, 3 medidas)' ($linhas -join ' | ')
}

function PassoNoveDesinstalar([string]$maquina) {
  MedeRelogio
  $codigo = (Executa 'host' 'host.mjs novo-codigo (gera o código de instalação da máquina de teste)' { RodaNode @('novo-codigo', $maquina) } | ConvertFrom-Json).codigo
  RodaPasso 1 $false $codigo $maquina
  $codigo = $null
  # The first part ends with a real restart of the VM: the session drops, as in step 2.
  try { RodaPasso 9 $false '' $maquina } catch { Log "vm:$VmLimpa" 'roteiro-vm.ps1 -Passo 9 (a sessão cai com o reinício, esperado)' $_.Exception.Message }
  Start-Sleep 20
  if (-not (EsperarVm $VmLimpa 420)) { throw 'A VM não voltou do reinício em 7 minutos.' }
  RodaPasso 9 $true '' $maquina
}

# Step 10 (stage 5, step 5, part 2): the installer. Three phases, one installation code each. The session of the common user
# must be open in the VM console BEFORE (it proves the "Usuário atual"). After each phase the host checks what the server holds.
# $fases: which phases to run (1, 2, 3 and 4 by default; "-Numero 1" runs only the first, and so on).
function PassoDezInstalador([string]$maquina, [int[]]$fases = @(1, 2, 3, 4)) {
  $dest = Join-Path $Modulo 'dist\resultados-vm'
  New-Item -ItemType Directory -Force -Path $dest | Out-Null
  foreach ($fase in $fases) {
    $codigo = (Executa 'host' "host.mjs novo-codigo (código de instalação da fase $fase)" { RodaNode @('novo-codigo', $maquina) } | ConvertFrom-Json).codigo
    RodaPasso 10 $false $codigo $maquina $fase
    $codigo = $null
    $s = SessaoNaVm $VmLimpa 'admin'
    try {
      Executa 'host' 'Copy-Item -FromSession fatos-instalador.json (a conta da sessão e o hash do token, sem segredo)' {
        Copy-Item -FromSession $s -Path 'C:\teste\resultados\fatos-instalador.json' -Destination $dest -Force
      }
    } finally { Remove-PSSession $s -ErrorAction SilentlyContinue }
    Write-Host "--- o que o servidor guardou depois da fase $fase (conferência no host):"
    $linhas = Executa 'host' "host.mjs instalador (fase $fase)" { RodaNode @('instalador', $maquina, (Join-Path $dest 'fatos-instalador.json'), "$fase") }
    $linhas | ForEach-Object { Write-Host $_ }
    $linhas | Set-Content -Encoding UTF8 (Join-Path $dest "passo-10-fase-$fase-servidor.txt")
    if ($linhas -match '^FALHOU') { Write-Host "A fase $fase teve falha na conferência do servidor: parei aqui."; return }
  }
}

# Step 12 (stage 5, step 7): deployment by customer code. The host makes three codes in the TEST database (A and A2 for one new
# customer, B for another customer with no vacancies left), the VM runs the three phases, and after each one the host checks what the
# server holds. Run Servidor, Restaurar and Preparar first. The machine of "Preparar" is not used here: the machine of this test is
# created by the server itself, from the code.
function PassoDozeImplantacao {
  ConfirmaCredenciais 'passo 12'
  $dest = Join-Path $Modulo 'dist\resultados-vm'
  New-Item -ItemType Directory -Force -Path $dest | Out-Null
  Executa 'host' 'montar-kit.ps1 (o programa atual)' { & (Join-Path $PSScriptRoot 'montar-kit.ps1') -Go $Go | Out-Null }
  $s = SessaoNaVm $VmLimpa 'admin'
  try {
    Executa 'host' 'Copy-Item -ToSession (agente.exe atual e roteiro) para C:\teste' {
      Copy-Item -ToSession $s -Path (Join-Path $Kit 'agente.exe') -Destination 'C:\teste\agente.exe' -Force
      Copy-Item -ToSession $s -Path (Join-Path $PSScriptRoot 'roteiro-vm.ps1') -Destination 'C:\teste\roteiro-vm.ps1' -Force
    }
  } finally { Remove-PSSession $s -ErrorAction SilentlyContinue }
  $a = Executa 'host' 'host.mjs implantacao-codigo (cliente novo, código A, 20 vagas)' { RodaNode @('implantacao-codigo', '-', '20', '0') } | ConvertFrom-Json
  $a2 = Executa 'host' 'host.mjs implantacao-codigo (mesmo cliente, código A2)' { RodaNode @('implantacao-codigo', $a.clienteId, '20', '0') } | ConvertFrom-Json
  $b = Executa 'host' 'host.mjs implantacao-codigo (outro cliente, código B sem vagas)' { RodaNode @('implantacao-codigo', '-', '1', '1') } | ConvertFrom-Json
  $codigos = @{ 1 = $a.codigo; 2 = $a2.codigo; 3 = $b.codigo }
  foreach ($fase in 1, 2, 3) {
    $s = SessaoNaVm $VmLimpa 'admin'
    try {
      $saida = Executa "vm:$VmLimpa" "roteiro-vm.ps1 -Passo 12 -Fase $fase" {
        Invoke-Command -Session $s -ArgumentList @($Servidor, $codigos[$fase], $fase) -ScriptBlock {
          param($srv, $cod, $fase)
          Set-Location C:\teste
          & powershell -NoProfile -ExecutionPolicy Bypass -File .\roteiro-vm.ps1 -Passo 12 -Servidor $srv -SemPerguntas -Fase $fase -Codigo $cod
        }
      }
      $saida | ForEach-Object { Write-Host $_ }
      Executa 'host' 'Copy-Item -FromSession fatos-implantacao.json (o nome do computador e o hash do token, sem segredo)' {
        Copy-Item -FromSession $s -Path 'C:\teste\resultados\fatos-implantacao.json' -Destination $dest -Force
      }
    } finally { Remove-PSSession $s -ErrorAction SilentlyContinue }
    Write-Host "--- o que o servidor guardou depois da fase $fase (conferência no host):"
    $n = if ($fase -eq 3) { 2 } else { $fase }
    $linhas = Executa 'host' "host.mjs implantacao (fase $fase)" { RodaNode @('implantacao', $a.clienteId, (Join-Path $dest 'fatos-implantacao.json'), "$n") }
    $linhas | ForEach-Object { Write-Host $_ }
    $linhas | Set-Content -Encoding UTF8 (Join-Path $dest "passo-12-fase-$fase-servidor.txt")
    if ($linhas -match '^FALHOU') { Write-Host "A fase $fase teve falha na conferência do servidor: parei aqui."; return }
  }
}

function PassoCincoUsuarioComum {
  ConfirmaCredenciais 'passo 5 (usuário comum)'
  $comum = Credencial 'VM_COMUM_USUARIO' 'VM_COMUM_SENHA'
  $s = SessaoNaVm $VmLimpa 'admin'
  try {
    Executa 'host' 'Copy-Item -ToSession passo5-usuario-comum.ps1 (a versão atual do roteiro) para C:\teste' {
      Copy-Item -ToSession $s -Path (Join-Path $PSScriptRoot 'passo5-usuario-comum.ps1') -Destination 'C:\teste\passo5-usuario-comum.ps1' -Force
    }
    $saida = Executa "vm:$VmLimpa" 'Register/Start-ScheduledTask (logon interativo, sem senha): passo5-usuario-comum.ps1 como usuario-comum (sem elevação)' {
      Invoke-Command -Session $s -ArgumentList @($comum.UserName, $comum.GetNetworkCredential().Password) -ScriptBlock {
        param($usuario, $senha)
        # Diagnosed on 2026-10-23: the common user does not have the right "Log on as a batch job", so a task that needs its
        # password never starts. With the user logged on in the VM console (David opened the session), the task runs with the
        # logon type Interactive: no password, no change to the security policy, same user, not elevated.
        $nome = 'TESTE passo 5 usuario comum'
        $bruta = 'C:\teste\resultados\passo-5-saida-bruta.txt'
        $r = 'C:\teste\resultados\passo-5-usuario-comum.txt'
        'sessões abertas na VM: ' + ((quser 2>&1) -join ' | ')
        # Without that session nothing can run as the common user (it takes a person at the VM console to open it).
        if (-not (((quser 2>&1) -join ' ') -match [regex]::Escape($usuario))) {
          'SEM SESSÃO: o usuário comum não está logado no console da VM; a parte do usuário comum do passo 5 NÃO foi executada nesta rodada (ela passou em 23/10/2026, 12 de 12, com a sessão aberta pelo David).'
          return
        }
        Remove-Item $bruta, $r -ErrorAction SilentlyContinue
        icacls C:\teste\resultados /grant "${usuario}:(OI)(CI)M" | Out-Null
        try {
          $acao = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command & 'C:\teste\passo5-usuario-comum.ps1' *> '$bruta'"
          $princ = New-ScheduledTaskPrincipal -UserId $usuario -LogonType Interactive -RunLevel Limited
          Register-ScheduledTask -TaskName $nome -Action $acao -Principal $princ -Force -ErrorAction Stop | Out-Null
          Start-ScheduledTask -TaskName $nome -ErrorAction Stop
          # 267011 = has not run yet, 267009 = running.
          for ($i = 0; $i -lt 60; $i++) { Start-Sleep 2; $ti = Get-ScheduledTaskInfo -TaskName $nome; if ($ti.LastTaskResult -notin 267011, 267009 -and (Get-ScheduledTask -TaskName $nome).State -ne 'Running') { break } }
          'resultado da tarefa (LastTaskResult): ' + (Get-ScheduledTaskInfo -TaskName $nome).LastTaskResult
        } catch { 'ERRO com a tarefa do usuário comum: ' + $_.Exception.Message }
        finally { Unregister-ScheduledTask -TaskName $nome -Confirm:$false -ErrorAction SilentlyContinue }
        if (Test-Path $r) { Get-Content $r }
        elseif (Test-Path $bruta) { 'SAÍDA BRUTA (sem arquivo de resultado):'; Get-Content $bruta }
        else { 'SEM RESULTADO NEM SAÍDA' }
      }
    }
    $saida | ForEach-Object { Write-Host $_ }
  } finally { Remove-PSSession $s -ErrorAction SilentlyContinue }
}

# Step 6a: the token file leaves the first VM by PowerShell Direct, passes through the host ONLY during the test
# (never by the network, never by the guest-services file copy) and is deleted from the host afterwards: the
# deletion is checked and logged.
function PassoSeisCopia {
  ExigeCopia
  # The host does not have the memory to run both VMs at once (4 GB each; Start-VM of the copy failed with
  # 0x8007000E on 2026-10-23). So: the token file goes to the host, the first VM is shut down gracefully, the copy VM
  # runs the check, is cleaned and shut down, and the first VM is started again. The host copy of the token exists only
  # while the test runs and is deleted at the end (checked and logged).
  SoVmDeTeste $VmCopia
  ExigeCopia
  # The token is inside the first VM, so that one has to be on to give it up. If the copy VM is the one running,
  # it is shut down first and the two are never on together (host memory).
  if ((Get-VM -Name $VmCopia).State -ne 'Off') {
    Executa 'host' "Stop-VM -Name $VmCopia (desligamento normal, para ligar a limpa e pegar o token)" { Stop-VM -Name $VmCopia -Force }
    for ($i = 0; $i -lt 60 -and (Get-VM -Name $VmCopia).State -ne 'Off'; $i++) { Start-Sleep 3 }
  }
  if ((Get-VM -Name $VmLimpa).State -ne 'Running') {
    Executa 'host' "Start-VM -Name $VmLimpa (para pegar o token do passo 6a)" { Start-VM -Name $VmLimpa }
    if (-not (EsperarVm $VmLimpa 420)) { throw "A VM $VmLimpa não respondeu ao PowerShell Direct." }
  }
  ConfirmaCredenciais 'passo 6a (copiar o token)'
  $tmp = Join-Path $env:TEMP 'token-copiado.dpapi'
  $ipv4 = '^\d+\.\d+\.\d+\.\d+$'
  try {
    $ipLimpa = (Get-VMNetworkAdapter -VMName $VmLimpa).IPAddresses | Where-Object { $_ -match $ipv4 } | Select-Object -First 1
    $s1 = SessaoNaVm $VmLimpa 'admin'
    try { Executa 'host' 'Copy-Item -FromSession token-copiado.dpapi (da VM limpa para a pasta temporária do host, só durante o teste)' { Copy-Item -FromSession $s1 -Path 'C:\teste\token-copiado.dpapi' -Destination $tmp -Force } }
    finally { Remove-PSSession $s1 -ErrorAction SilentlyContinue }

    Executa 'host' "Stop-VM -Name $VmLimpa (desligamento normal, para liberar memória ao passo 6a)" { Stop-VM -Name $VmLimpa -Force }
    for ($i = 0; $i -lt 60 -and (Get-VM -Name $VmLimpa).State -ne 'Off'; $i++) { Start-Sleep 3 }
    Log 'host' "estado de $VmLimpa depois do Stop-VM" ([string](Get-VM -Name $VmLimpa).State)

    Executa 'host' "Start-VM -Name $VmCopia (só agora, para o passo 6a)" { Start-VM -Name $VmCopia }
    $ipCopia = ''
    for ($i = 0; $i -lt 90 -and -not $ipCopia; $i++) {
      $ipCopia = (Get-VMNetworkAdapter -VMName $VmCopia).IPAddresses | Where-Object { $_ -match $ipv4 } | Select-Object -First 1
      if (-not $ipCopia) { Start-Sleep 4 }
    }
    Log 'host' 'Get-VMNetworkAdapter (IPs das duas VMs, só leitura)' ("limpa={0} copia={1}" -f $ipLimpa, $ipCopia)
    Write-Host ("IP da VM limpa: {0} | IP da VM de cópia: {1} | diferentes: {2}" -f $ipLimpa, $ipCopia, ($ipLimpa -ne $ipCopia))
    if (-not (EsperarVm $VmCopia 420)) { Log 'host' "PowerShell Direct para $VmCopia" 'a VM de cópia não respondeu; passo 6a NÃO executado'; Write-Host 'A VM de cópia não respondeu: passo 6a não executado.'; return }
    $s2 = SessaoNaVm $VmCopia 'admin'
    try {
      Executa "vm:$VmCopia" 'New-Item C:\teste ; Copy-Item (token-copiado.dpapi, segredo.test.exe, roteiro-copia.ps1)' {
        Invoke-Command -Session $s2 -ScriptBlock { New-Item -ItemType Directory -Force -Path C:\teste, C:\teste\resultados | Out-Null }
        Copy-Item -ToSession $s2 -Path $tmp -Destination 'C:\teste\token-copiado.dpapi' -Force
        Copy-Item -ToSession $s2 -Path (Join-Path $Kit 'segredo.test.exe') -Destination 'C:\teste\segredo.test.exe' -Force
        Copy-Item -ToSession $s2 -Path (Join-Path $PSScriptRoot 'roteiro-copia.ps1') -Destination 'C:\teste\roteiro-copia.ps1' -Force
      }
      Executa "vm:$VmCopia" 'roteiro-copia.ps1' {
        Invoke-Command -Session $s2 -ScriptBlock { Set-Location C:\teste; powershell -NoProfile -ExecutionPolicy Bypass -File .\roteiro-copia.ps1 }
      } | ForEach-Object { Write-Host $_ }
      Executa 'host' 'Copy-Item -FromSession resultado do passo 6a' {
        New-Item -ItemType Directory -Force -Path (Join-Path $Modulo 'dist\resultados-vm') | Out-Null
        Copy-Item -FromSession $s2 -Path 'C:\teste\resultados\passo-6a-copia.txt' -Destination (Join-Path $Modulo 'dist\resultados-vm') -Force
      }
      Executa "vm:$VmCopia" 'Remove-Item C:\teste (inclui o token copiado)' {
        Invoke-Command -Session $s2 -ScriptBlock { Remove-Item C:\teste -Recurse -Force -ErrorAction SilentlyContinue; 'C:\teste ainda existe na cópia: ' + (Test-Path C:\teste) }
      } | ForEach-Object { Write-Host $_ }
    } finally { Remove-PSSession $s2 -ErrorAction SilentlyContinue }
  } finally {
    Remove-Item $tmp -Force -ErrorAction SilentlyContinue
    $apagado = -not (Test-Path $tmp)
    Log 'host' 'Remove-Item token-copiado.dpapi (a cópia temporária do passo 6a no host)' ("arquivo apagado do host: {0}" -f $apagado)
    Write-Host ("Arquivo de token do 6a apagado do host: {0}" -f $apagado)
    # Give the memory back and bring the first VM back (it is needed to collect results and to finish).
    if ((Get-VM -Name $VmCopia).State -ne 'Off') {
      Executa 'host' "Stop-VM -Name $VmCopia (desligamento normal)" { Stop-VM -Name $VmCopia -Force }
      for ($i = 0; $i -lt 60 -and (Get-VM -Name $VmCopia).State -ne 'Off'; $i++) { Start-Sleep 3 }
    }
    if ((Get-VM -Name $VmLimpa).State -ne 'Running') {
      Executa 'host' "Start-VM -Name $VmLimpa (de volta, para o fim do roteiro)" { Start-VM -Name $VmLimpa }
      if (-not (EsperarVm $VmLimpa 420)) { Log 'host' "PowerShell Direct para $VmLimpa" 'não respondeu depois de religar' }
    }
  }
}

switch ($Acao) {

  'Verificar' {
    # Only reads. Each check is allowed to fail on its own, so one denied permission does not hide the rest.
    function Tenta([string]$Titulo, [scriptblock]$B) {
      try { & $B | ForEach-Object { Write-Host $_ } }
      catch { Write-Host ("{0}: NÃO FOI POSSÍVEL ({1})" -f $Titulo, $_.Exception.Message.Trim()) }
    }
    Tenta 'Get-VM' {
      Executa 'host' 'Get-VM (as duas VMs de teste)' {
        foreach ($n in $VmPermitidas) {
          $v = Get-VM -Name $n -ErrorAction SilentlyContinue
          if ($v) {
            $a = Get-VMNetworkAdapter -VMName $n
            '{0}: {1} | switch={2} | IPs={3}' -f $v.Name, $v.State, ($a.SwitchName -join ','), (($a.IPAddresses | Where-Object { $_ -match '^\d+\.' }) -join ',')
          } else { '{0}: NÃO EXISTE neste Hyper-V' -f $n }
        }
      }
    }
    Tenta 'Get-VMCheckpoint' {
      Executa 'host' 'Get-VMCheckpoint (base-limpa-23-10-2026)' {
        foreach ($n in $VmPermitidas) {
          if (-not (Get-VM -Name $n -ErrorAction SilentlyContinue)) { '{0}: sem VM, sem checkpoint' -f $n; continue }
          $c = Get-VMCheckpoint -VMName $n -ErrorAction Stop | Where-Object { $_.Name -in @($Checkpoint, $CheckpointCopia) }
          '{0}: checkpoint {1}' -f $n, $(if ($c) { 'existe' } else { 'NÃO existe' })
        }
      }
    }
    foreach ($k in 'VM_ADMIN_USUARIO', 'VM_ADMIN_SENHA', 'VM_COMUM_USUARIO', 'VM_COMUM_SENHA') {
      Write-Host ('{0}: {1}' -f $k, $(if (LerEnv $k) { 'definido (valor oculto)' } else { 'FALTA no .env' }))
    }
    Tenta 'Get-NetFirewallRule' {
      Executa 'host' 'Get-NetFirewallRule (só leitura)' {
        Get-NetFirewallRule -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -match '8443|agente|VM' } |
          ForEach-Object { '{0} | ativa={1} | {2}' -f $_.DisplayName, $_.Enabled, $_.Direction }
      }
    }
    Tenta 'Porta do servidor de teste' {
      Executa 'host' "Get-NetTCPConnection -State Listen -LocalPort $PortaTls (só leitura)" {
        $l = @(Get-NetTCPConnection -State Listen -LocalPort $PortaTls -ErrorAction SilentlyContinue)
        if ($l.Count -eq 0) { "nada escutando na porta $PortaTls" }
        foreach ($x in $l) { "escutando em {0}:{1} (PID {2}, {3})" -f $x.LocalAddress, $x.LocalPort, $x.OwningProcess, (Get-Process -Id $x.OwningProcess -ErrorAction SilentlyContinue).ProcessName }
      }
    }
    Tenta 'Grupos do token' {
      Executa 'host' 'whoami /groups (procura o grupo do Hyper-V no token)' {
        $g = & "$env:SystemRoot\System32\whoami.exe" /groups | Select-String 'Hyper-V'
        if ($g) { 'o token tem o grupo do Hyper-V' } else { 'o token deste processo NÃO tem o grupo do Hyper-V (é preciso uma nova sessão de logon)' }
      }
    }
  }

  'Servidor' {
    # Brings up ONLY the server side: the test API on the TEST database (loopback, port 3300, not reachable from the
    # network) and the test HTTPS in front of it, listening on 192.168.18.8:8443 and nowhere else.
    $est = Ler-Estado
    if (-not (Get-NetIPAddress -AddressFamily IPv4 -IPAddress $EnderecoHost -ErrorAction SilentlyContinue)) { throw "O endereço $EnderecoHost não é deste computador agora: confira o IP do adaptador antes de subir o servidor." }
    if ($est.proxyPid -and (Get-Process -Id $est.proxyPid -ErrorAction SilentlyContinue)) { Write-Host "HTTPS de teste já está no ar (PID $($est.proxyPid))."; return }
    Executa 'host' 'montar-kit.ps1 (agente, teste de DPAPI, proxy de teste)' { & (Join-Path $PSScriptRoot 'montar-kit.ps1') -Go $Go | Out-Null }
    $apiNoAr = $false
    try { $apiNoAr = (Invoke-WebRequest -Uri 'http://127.0.0.1:3300/api/saude' -UseBasicParsing -TimeoutSec 3).StatusCode -eq 200 } catch { $apiNoAr = $false }
    if (-not $apiNoAr) { Executa 'host' 'host.mjs api-subir (API de teste em 127.0.0.1:3300, banco de testes)' { RodaNode @('api-subir') | Out-Null } } else { Log 'host' 'host.mjs api-subir' 'PULADO: a API de teste já responde em 127.0.0.1:3300' }
    $escuta = "${EnderecoHost}:${PortaTls}"
    $p = Executa 'host' "proxytls.exe --escutar $escuta --destino http://127.0.0.1:3300 --nomes $EnderecoHost" {
      $argumentos = @('--escutar', $escuta, '--destino', 'http://127.0.0.1:3300', '--nomes', $EnderecoHost, '--pasta', $PastaTls)
      if ($ConfirmoReemitir) { $argumentos += '--confirmo-reemitir' }
      Start-Process -FilePath (Join-Path $Kit 'proxytls.exe') -ArgumentList $argumentos -WindowStyle Hidden -PassThru
    }
    Salvar-Estado ([pscustomobject]@{ maquinaId = $est.maquinaId; proxyPid = $p.Id })
    Start-Sleep 3
    # Rule (David, 2026-10-24): the test certificate is never issued again in silence. proxytls stops with code 3 and writes the
    # reason; this script does NOT pass --confirmo-reemitir by itself: it stops here and the David is told BEFORE anything is done.
    if ($p.HasExited) {
      $aviso = Join-Path $PastaTls 'AVISO-REEMISSAO.txt'
      if ($p.ExitCode -eq 3 -and (Test-Path $aviso)) {
        throw ("PARADO PARA CONFIRMAÇÃO: o certificado de teste precisaria ser emitido de novo. " + (Get-Content $aviso -Raw -Encoding UTF8).Trim() + " Avise o David; só depois rode de novo com -ConfirmoReemitir.")
      }
      throw "O HTTPS de teste (proxytls) terminou sozinho com o código $($p.ExitCode)."
    }
    Executa 'host' "Get-NetTCPConnection -State Listen -LocalPort $PortaTls" {
      Get-NetTCPConnection -State Listen -LocalPort $PortaTls -ErrorAction SilentlyContinue | ForEach-Object { "escutando em {0}:{1} (PID {2})" -f $_.LocalAddress, $_.LocalPort, $_.OwningProcess }
    } | ForEach-Object { Write-Host $_ }
  }

  'Diagnostico' {
    ConfirmaCredenciais 'Diagnostico'
    $s = SessaoNaVm $VmLimpa 'admin'
    try {
      Executa "vm:$VmLimpa" 'diagnóstico só de leitura: serviço, pastas, permissões, log do agente, eventos do gerenciador de serviços' {
        Invoke-Command -Session $s -ScriptBlock {
          $sv = Get-Service CybertecAgente -ErrorAction SilentlyContinue
          'serviço CybertecAgente existe: ' + [bool]$sv + $(if ($sv) { ' | estado ' + $sv.Status })
          if ($sv) { (sc.exe qc CybertecAgente) -join ' | ' }
          foreach ($p in "$env:ProgramFiles\Cybertec\Agente", "$env:ProgramData\Cybertec\Agente", 'C:\teste') {
            'pasta {0} existe: {1}' -f $p, (Test-Path $p)
            if (Test-Path $p) { '  itens: ' + ((Get-ChildItem $p -Force -ErrorAction SilentlyContinue | ForEach-Object Name) -join ', '); '  icacls: ' + ((icacls $p) -join ' | ') }
          }
          $log = "$env:ProgramData\Cybertec\Agente\agente.log"
          if (Test-Path $log) { '--- agente.log (últimas 15 linhas)'; Get-Content $log -Tail 15 }
          '--- eventos do gerenciador de serviços sobre o agente (últimos 30 minutos)'
          Get-WinEvent -FilterHashtable @{ LogName = 'System'; StartTime = (Get-Date).AddMinutes(-30) } -ErrorAction SilentlyContinue |
            Where-Object { $_.Message -match 'Cybertec' } | Select-Object -First 8 | ForEach-Object { '{0} id={1} {2}' -f $_.TimeCreated.ToString('s'), $_.Id, ($_.Message -replace '\s+', ' ') }
          'conta que roda esta sessão: ' + [Security.Principal.WindowsIdentity]::GetCurrent().Name
        }
      } | ForEach-Object { Write-Host $_ }
    } finally { Remove-PSSession $s -ErrorAction SilentlyContinue }
  }

  'DiagTarefa' {
    # Why does a scheduled task of the common user never start? Harmless task (whoami), then read-only facts.
    ConfirmaCredenciais 'DiagTarefa'
    $comum = Credencial 'VM_COMUM_USUARIO' 'VM_COMUM_SENHA'
    $s = SessaoNaVm $VmLimpa 'admin'
    try {
      Executa "vm:$VmLimpa" 'tarefa inofensiva (whoami) como usuario-comum + leitura do serviço Schedule e dos direitos de logon' {
        Invoke-Command -Session $s -ArgumentList @($comum.UserName, $comum.GetNetworkCredential().Password) -ScriptBlock {
          param($usuario, $senha)
          'serviço Schedule: ' + (Get-Service Schedule).Status
          $sec = Join-Path $env:TEMP 'direitos.inf'; secedit /export /cfg $sec /areas USER_RIGHTS | Out-Null
          Get-Content $sec | Where-Object { $_ -match 'SeBatchLogonRight|SeDenyBatchLogonRight|SeInteractiveLogonRight|SeDenyInteractiveLogonRight' }
          Remove-Item $sec -ErrorAction SilentlyContinue
          $acao = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument '/c whoami > C:\teste\resultados\quem.txt'
          Register-ScheduledTask -TaskName 'TESTE diag' -Action $acao -User $usuario -Password $senha -RunLevel Limited -Force | Out-Null
          Start-ScheduledTask -TaskName 'TESTE diag'
          Start-Sleep 20
          $i = Get-ScheduledTaskInfo -TaskName 'TESTE diag'
          'tarefa: estado=' + (Get-ScheduledTask -TaskName 'TESTE diag').State + ' última execução=' + $i.LastRunTime + ' resultado=' + $i.LastTaskResult
          'quem.txt: ' + $(if (Test-Path C:\teste\resultados\quem.txt) { Get-Content C:\teste\resultados\quem.txt } else { 'não existe' })
          Unregister-ScheduledTask -TaskName 'TESTE diag' -Confirm:$false
          Remove-Item C:\teste\resultados\quem.txt -ErrorAction SilentlyContinue
        }
      } | ForEach-Object { Write-Host $_ }
    } finally { Remove-PSSession $s -ErrorAction SilentlyContinue }
  }

  'DiagCopia' {
    # Read-only look at the copy VM (service, folders, what is left of the 6a), then the swap back to the first VM.
    # Only one of the two VMs is on at a time (host memory).
    SoVmDeTeste $VmCopia
    ExigeCopia
    if ((Get-VM -Name $VmLimpa).State -ne 'Off') {
      Executa 'host' "Stop-VM -Name $VmLimpa (desligamento normal, para olhar a cópia)" { Stop-VM -Name $VmLimpa -Force }
      for ($i = 0; $i -lt 60 -and (Get-VM -Name $VmLimpa).State -ne 'Off'; $i++) { Start-Sleep 3 }
    }
    if ((Get-VM -Name $VmCopia).State -ne 'Running') { Executa 'host' "Start-VM -Name $VmCopia" { Start-VM -Name $VmCopia } }
    if (-not (EsperarVm $VmCopia 420)) { throw "A VM $VmCopia não respondeu ao PowerShell Direct." }
    $s = SessaoNaVm $VmCopia 'admin'
    try {
      Executa "vm:$VmCopia" 'diagnóstico só de leitura da cópia: serviço, pastas, C:\teste, bloqueios' {
        Invoke-Command -Session $s -ScriptBlock {
          $sv = Get-Service CybertecAgente -ErrorAction SilentlyContinue
          'serviço CybertecAgente existe: ' + [bool]$sv + $(if ($sv) { ' | estado ' + $sv.Status + ' | início ' + $sv.StartType })
          if ($sv) { (sc.exe qc CybertecAgente) -join ' | ' }
          foreach ($p in "$env:ProgramFiles\Cybertec\Agente", "$env:ProgramData\Cybertec\Agente", 'C:\teste') {
            'pasta {0} existe: {1}' -f $p, (Test-Path $p)
            if (Test-Path $p) { '  itens: ' + ((Get-ChildItem $p -Force -Recurse -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName.Substring($p.Length) }) -join ', ') }
          }
          $log = "$env:ProgramData\Cybertec\Agente\agente.log"
          if (Test-Path $log) { '--- agente.log (últimas 10 linhas)'; Get-Content $log -Tail 10 }
          'processos que podem segurar C:\teste: ' + ((Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -like 'C:\teste*' } | ForEach-Object { $_.Name + ':' + $_.Id }) -join ', ')
          'hora da VM: ' + (Get-Date -Format s)
        }
      } | ForEach-Object { Write-Host $_ }
    } finally { Remove-PSSession $s -ErrorAction SilentlyContinue }
    Executa 'host' "Stop-VM -Name $VmCopia (desligamento normal)" { Stop-VM -Name $VmCopia -Force }
    for ($i = 0; $i -lt 60 -and (Get-VM -Name $VmCopia).State -ne 'Off'; $i++) { Start-Sleep 3 }
    Executa 'host' "Start-VM -Name $VmLimpa (de volta)" { Start-VM -Name $VmLimpa }
    if (-not (EsperarVm $VmLimpa 420)) { Log 'host' "PowerShell Direct para $VmLimpa" 'não respondeu depois de religar' }
  }

  'Instalar' {
    # Only "agente instalar" (the first command of step 1), with its full output and exit code. For diagnosing an
    # install that failed; it changes the VM exactly like step 1 does (and the installer undoes its own work on failure).
    ConfirmaCredenciais 'Instalar'
    $s = SessaoNaVm $VmLimpa 'admin'
    try {
      Executa "vm:$VmLimpa" "agente.exe instalar --servidor $Servidor" {
        Invoke-Command -Session $s -ArgumentList @($Servidor) -ScriptBlock {
          param($srv)
          $psi = New-Object System.Diagnostics.ProcessStartInfo
          $psi.FileName = 'C:\teste\agente.exe'
          $psi.Arguments = "instalar --servidor $srv"
          $psi.UseShellExecute = $false
          $psi.RedirectStandardOutput = $true
          $psi.RedirectStandardError = $true
          $psi.StandardOutputEncoding = [Text.Encoding]::UTF8
          $psi.StandardErrorEncoding = [Text.Encoding]::UTF8
          $p = [System.Diagnostics.Process]::Start($psi)
          $o = $p.StandardOutput.ReadToEnd() + $p.StandardError.ReadToEnd()
          $p.WaitForExit()
          'código de saída: ' + $p.ExitCode
          $o.Trim()
        }
      } | ForEach-Object { Write-Host $_ }
    } finally { Remove-PSSession $s -ErrorAction SilentlyContinue }
  }

  'Passo5Comum' { PassoCincoUsuarioComum }

  # Copies the current roteiro scripts into the running VM (after a fix of the script, without preparing everything again).
  'CopiarRoteiro' {
    ConfirmaCredenciais 'CopiarRoteiro'
    $s = SessaoNaVm $VmLimpa 'admin'
    try {
      foreach ($a in 'roteiro-vm.ps1', 'passo5-usuario-comum.ps1') {
        Executa 'host' "Copy-Item -ToSession $a (a versão atual do roteiro) para C:\teste" { Copy-Item -ToSession $s -Path (Join-Path $PSScriptRoot $a) -Destination "C:\teste\$a" -Force }
      }
    } finally { Remove-PSSession $s -ErrorAction SilentlyContinue }
  }

  # Why is the session user not read by the service account? Installs the agent with a code, waits for the first inventory and
  # shows ONLY the problem codes of the agent's log (numbers) and the sessions as the Windows tools list them. Nothing is
  # changed in the security of the service. Run Servidor, Restaurar (with the session of the common user open in the console) and
  # Preparar first.
  'DiagSessao' {
    ConfirmaCredenciais 'DiagSessao'
    $est = Ler-Estado
    if (-not $est.maquinaId) { throw 'Rode -Acao Preparar antes.' }
    $codigo = (Executa 'host' 'host.mjs novo-codigo (gera o código de instalação da máquina de teste)' { RodaNode @('novo-codigo', $est.maquinaId) } | ConvertFrom-Json).codigo
    $s = SessaoNaVm $VmLimpa 'admin'
    try {
      $saida = Executa "vm:$VmLimpa" 'agente.exe instalar --servidor --codigo e leitura do log do agente (só os códigos de leitura)' {
        Invoke-Command -Session $s -ArgumentList @($Servidor, $codigo) -ScriptBlock {
          param($srv, $cod)
          'sessões (qwinsta): ' + ((qwinsta 2>&1) -join ' | ')
          'sessão pelo CIM: ' + (Get-CimInstance Win32_ComputerSystem).UserName
          $r = & C:\teste\agente.exe instalar --servidor $srv --codigo $cod 2>&1 | Out-String
          'instalar: ' + ($r -replace '\s+', ' ')
          $log = "$env:ProgramData\Cybertec\Agente\agente.log"
          $fim = (Get-Date).AddSeconds(240)
          while ((Get-Date) -lt $fim -and -not (Select-String -Path $log -Pattern 'inventario_(enviado|coletado)' -Quiet -ErrorAction SilentlyContinue)) { Start-Sleep -Seconds 3 }
          '--- log do agente (linhas de leitura e de inventário)'
          Get-Content $log -ErrorAction SilentlyContinue | Select-String -Pattern 'leitura_falhou|inventario_' | ForEach-Object { $_.Line }
          'tipo de SID do serviço: ' + ((sc.exe qsidtype CybertecAgente) -join ' ' -replace '\s+', ' ')
          & C:\teste\agente.exe remover 2>&1 | Out-Null
          'depois de remover: serviço existe = ' + [bool](Get-Service CybertecAgente -ErrorAction SilentlyContinue)
        }
      }
      $saida | ForEach-Object { Write-Host $_ }
      $saida | Set-Content -Encoding UTF8 (Join-Path $Modulo 'dist\diag-sessao.txt')
    } finally { Remove-PSSession $s -ErrorAction SilentlyContinue }
  }

  'Passo12Implantacao' { PassoDozeImplantacao }

  'Passo10Instalador' {
    $est = Ler-Estado
    if (-not $est.maquinaId) { throw 'Rode -Acao Preparar antes.' }
    PassoDezInstalador $est.maquinaId $(if ($Numero -gt 0) { @($Numero) } else { @(1, 2, 3, 4) })
  }

  # Step 11 (stage 5, step 6): the SELF-UPDATE. The host makes a test key pair (thrown away with dist\), builds the programs of the
  # kit with it, publishes releases (good ones and WRONG ones on purpose) in the TEST database, chooses the stable version for
  # each scenario, and the VM runs the agent and the updater against them. Run Servidor, Restaurar and Preparar first.
  'Passo11Atualizacao' {
    $est = Ler-Estado
    if (-not $est.maquinaId) { throw 'Rode -Acao Preparar antes.' }
    $m = $est.maquinaId
    $dest = Join-Path $Modulo 'dist\resultados-vm'
    New-Item -ItemType Directory -Force -Path $dest | Out-Null
    $linhasHost = New-Object System.Collections.Generic.List[string]
    function DizHost([string]$Situacao, [string]$Texto) { $l = '{0,-7} {1}' -f $Situacao, $Texto; Write-Host $l; $linhasHost.Add($l) }
    function ConfereHost([bool]$Ok, [string]$Texto) { DizHost $(if ($Ok) { 'PASSOU' } else { 'FALHOU' }) $Texto }

    $pub = (Executa 'host' 'vm-atualizacao.ts chaves (chave de TESTE da atualização, em dist\)' { RodaTsx @('chaves') } | Select-Object -Last 1)
    DizHost 'INFO' "chave pública de teste: $pub"
    Executa 'host' 'montar-kit.ps1 (agora com a chave de teste da atualização)' { & (Join-Path $PSScriptRoot 'montar-kit.ps1') -Go $Go | Out-Null }
    $publicadas = (Executa 'host' 'vm-atualizacao.ts publicar (versões boas e erradas, no banco de testes)' { RodaTsx @('publicar', $Kit) } | Select-Object -Last 1) | ConvertFrom-Json
    DizHost 'INFO' ('versões publicadas: ' + (($publicadas | ForEach-Object { $_.versao + '=' + $_.tipo }) -join ', '))

    $s = SessaoNaVm $VmLimpa 'admin'
    try {
      Executa "vm:$VmLimpa" 'Copy-Item (programas do passo 11, testes dos pacotes, cenários, roteiro)' {
        foreach ($a in 'agente-atualizacao.exe', 'agente-0.6.0.exe', 'agente-0.4.0.exe', 'lixo.exe', 'atualizacao.test.exe', 'atualizador.test.exe') {
          Copy-Item -ToSession $s -Path (Join-Path $Kit $a) -Destination "C:\teste\$a" -Force
        }
        Copy-Item -ToSession $s -Path (Join-Path $Modulo 'dist\chave-teste-atualizacao\cenarios.json') -Destination 'C:\teste\cenarios.json' -Force
        Invoke-Command -Session $s -ScriptBlock { Remove-Item C:\teste\atualizacao -Recurse -Force -ErrorAction SilentlyContinue; New-Item -ItemType Directory -Force -Path C:\teste\atualizacao | Out-Null }
        Copy-Item -ToSession $s -Path (Join-Path $Kit 'atualizacao-testdata') -Destination 'C:\teste\atualizacao\testdata' -Recurse -Force
        Copy-Item -ToSession $s -Path (Join-Path $PSScriptRoot 'roteiro-vm.ps1') -Destination 'C:\teste\roteiro-vm.ps1' -Force
        Copy-Item -ToSession $s -Path (Join-Path $Kit 'agente.exe') -Destination 'C:\teste\agente.exe' -Force
      }
    } finally { Remove-PSSession $s -ErrorAction SilentlyContinue }

    function Estado-Servidor { (Executa 'host' 'vm-atualizacao.ts estado' { RodaTsx @('estado') } | Select-Object -Last 1) | ConvertFrom-Json }
    function Roda([int]$fase, [string]$cenario = '', [string]$codigo = '') { RodaPasso 11 $false $codigo $m $fase $cenario }

    Executa 'host' 'vm-atualizacao.ts estavel nenhuma' { RodaTsx @('estavel', 'nenhuma') } | Out-Null
    $codigo = (Executa 'host' 'host.mjs novo-codigo (fase 1 do passo 11)' { RodaNode @('novo-codigo', $m) } | ConvertFrom-Json).codigo
    Roda 1 '' $codigo
    $codigo = $null

    # Scenario -> what the SERVER must have recorded in the update table (null = nothing: the attempt is not reported).
    $esperado = [ordered]@{
      boa                  = @('aplicada', 'ok')
      antiga               = $null
      outra_chave          = @('recusada', 'assinatura_invalida')
      arquivo_trocado      = @('recusada', 'hash_diferente')
      tamanho_diferente    = @('recusada', 'tamanho_diferente')
      manifesto_adulterado = @('recusada', 'assinatura_invalida')
      nao_inicia           = @('revertida', 'nao_subiu_a_tempo')
    }
    $versaoDe = @{ boa = '0.6.0'; antiga = '0.4.0'; outra_chave = '0.7.0'; arquivo_trocado = '0.7.1'; tamanho_diferente = '0.7.2'; manifesto_adulterado = '0.7.3'; nao_inicia = '0.8.0' }
    # What the agent writes as the target of the report: the version in the text it received (a tampered text says 0.9.9, while the server stored it as 0.7.3).
    $alvoRelatado = @{ manifesto_adulterado = '0.9.9' }
    foreach ($cen in $esperado.Keys) {
      DizHost 'INFO' "=== cenário '$cen' (versão $($versaoDe[$cen]) estável) ==="
      Executa 'host' "vm-atualizacao.ts estavel $($versaoDe[$cen])" { RodaTsx @('estavel', $versaoDe[$cen]) } | Out-Null
      $antes = @((Estado-Servidor).atualizacoes).Count
      Roda 2 $cen
      Start-Sleep -Seconds 15
      $apos = (Estado-Servidor)
      $novos = @($apos.atualizacoes | Select-Object -Skip $antes)
      $quer = $esperado[$cen]
      if ($null -eq $quer) {
        ConfereHost ($novos.Count -eq 0) "servidor: a versão mais antiga não foi relatada como recusa (nunca volta atrás é silencioso) ($($novos.Count) relatos)"
      } else {
        $achou = @($novos | Where-Object { $_.resultado -eq $quer[0] -and $_.motivo -eq $quer[1] -and $_.versao_alvo -eq $(if ($alvoRelatado[$cen]) { $alvoRelatado[$cen] } else { $versaoDe[$cen] }) })
        ConfereHost ($achou.Count -ge 1) "servidor: o relato '$($quer[0])/$($quer[1])' para a versão $($versaoDe[$cen]) chegou ($($novos.Count) relatos novos)"
      }
    }
    $final = Estado-Servidor
    ConfereHost (@($final.eventos | Where-Object { $_.tipo -eq 'atualizacao_agente' }).Count -ge 1) 'servidor: a ficha da máquina tem o evento "Agente atualizado"'
    ConfereHost (@($final.eventos | Where-Object { $_.tipo -eq 'atualizacao_agente_recusada' }).Count -ge 5) 'servidor: a ficha tem os eventos de recusa/volta'
    ConfereHost ((@($final.agentes | Where-Object { -not $_.revogado }).versao) -contains '0.6.0') 'servidor: o agente ativo está na versão 0.6.0'

    DizHost 'INFO' "=== distribuição pausada ==="
    Executa 'host' 'vm-atualizacao.ts estavel nenhuma' { RodaTsx @('estavel', 'nenhuma') } | Out-Null
    Roda 2 'pausada'

    # The updater attacked directly (an administrator leaves an offer and starts the service, with no agent in the middle).
    foreach ($cen in 'antiga', 'outra_chave', 'arquivo_trocado', 'tamanho_diferente', 'manifesto_adulterado', 'boa') {
      DizHost 'INFO' "=== atualizador atacado direto: '$cen' ==="
      Roda 3 $cen
    }
    Roda 4
    Roda 6
    Roda 5
    Roda 9
    $linhasHost | Set-Content -Encoding UTF8 (Join-Path $dest 'passo-11-host.txt')
    if ($linhasHost -match '^FALHOU') { Write-Host 'Houve falha na conferência do servidor.' }
  }

  # Reads the state of step 11 inside the VM (changes nothing): the staging folder, the log, the services and their events.
  'Passo11Diag' {
    $est = Ler-Estado
    $s = SessaoNaVm $VmLimpa 'admin'
    try { Copy-Item -ToSession $s -Path (Join-Path $PSScriptRoot 'roteiro-vm.ps1') -Destination 'C:\teste\roteiro-vm.ps1' -Force } finally { Remove-PSSession $s -ErrorAction SilentlyContinue }
    RodaPasso 11 $false '' $est.maquinaId 7
  }

  # Runs only the second half of step 11 (phases 3 to 9) against the state the first half left in the VM: for finding the problems
  # of the harness quickly. The official proof is always a whole run from a clean checkpoint (-Acao Passo11Atualizacao).
  'Passo11Resto' {
    $est = Ler-Estado
    $m = $est.maquinaId
    $s = SessaoNaVm $VmLimpa 'admin'
    try { Copy-Item -ToSession $s -Path (Join-Path $PSScriptRoot 'roteiro-vm.ps1') -Destination 'C:\teste\roteiro-vm.ps1' -Force } finally { Remove-PSSession $s -ErrorAction SilentlyContinue }
    foreach ($cen in 'antiga', 'outra_chave', 'arquivo_trocado', 'tamanho_diferente', 'manifesto_adulterado', 'boa') { RodaPasso 11 $false '' $m 3 $cen }
    foreach ($f in 4, 6, 5, 9) { RodaPasso 11 $false '' $m $f '' }
  }

  # One phase of step 11 on its own (the number goes in -Numero), against the state the VM is in.
  'Passo11Fase' {
    $est = Ler-Estado
    $s = SessaoNaVm $VmLimpa 'admin'
    try { Copy-Item -ToSession $s -Path (Join-Path $PSScriptRoot 'roteiro-vm.ps1') -Destination 'C:\teste\roteiro-vm.ps1' -Force } finally { Remove-PSSession $s -ErrorAction SilentlyContinue }
    RodaPasso 11 $false '' $est.maquinaId $Numero ''
  }

  'Passo9Desinstalar' {
    $est = Ler-Estado
    if (-not $est.maquinaId) { throw 'Rode -Acao Preparar antes.' }
    PassoNoveDesinstalar $est.maquinaId
  }

  'Passo8Fila' {
    $est = Ler-Estado
    if (-not $est.maquinaId) { throw 'Rode -Acao Preparar antes.' }
    PassoOitoFila $est.maquinaId
  }

  'Passo6a' { PassoSeisCopia }

  'CompararInventario' {
    $est = Ler-Estado
    if (-not $est.maquinaId) { throw 'Rode -Acao Preparar antes.' }
    CompararInventarioNoHost $est.maquinaId
  }

  # Makes agente-teste-copia from the checkpoint of the clean VM (authorized by David on 2026-10-23, with conditions):
  # the source VM is OFF; the destination is a NEW folder with at least 60 GB free; the import creates a new unique ID
  # (copy), with the disk in its own "Discos" folder; the DVD is removed BEFORE the first start; the copy is renamed at once
  # (by object, never by name, because the import has the same name as the source); nothing of the source or of its
  # checkpoints is deleted or changed. The copy is not started here. Deleting the copy and the export folder needs David's OK.
  'CriarCopia' {
    SoVmDeTeste $VmLimpa
    if (TemVm $VmCopia) { throw "A VM $VmCopia já existe: nada foi feito." }
    $pastaExp = 'C:\Hyper-V Exportacao 3'
    if (Test-Path $pastaExp) { throw "A pasta $pastaExp já existe: parei, não vou misturar com o que já está lá." }
    if ((Get-VM -Name $VmLimpa).State -ne 'Off') {
      Executa 'host' "Stop-VM -Name $VmLimpa (desligamento normal, antes de exportar)" { Stop-VM -Name $VmLimpa -Force }
      for ($i = 0; $i -lt 60 -and (Get-VM -Name $VmLimpa).State -ne 'Off'; $i++) { Start-Sleep 3 }
    }
    if ((Get-VM -Name $VmLimpa).State -ne 'Off') { throw "$VmLimpa não desligou: parei." }
    $livre = Executa 'host' 'espaço livre em C: (precisa de pelo menos 60 GB)' { [math]::Round((Get-PSDrive C).Free / 1GB, 1) }
    Write-Host "Espaço livre em C: $livre GB"
    if ($livre -lt 60) { throw "Só $livre GB livres em C: (mínimo 60 GB). Parei." }
    New-Item -ItemType Directory -Path $pastaExp | Out-Null
    Log 'host' "New-Item -ItemType Directory '$pastaExp'" 'ok'
    Executa 'host' "Export-VMSnapshot -VMName $VmLimpa -Name $Checkpoint -Path '$pastaExp'" { Export-VMSnapshot -VMName $VmLimpa -Name $Checkpoint -Path $pastaExp }
    $vmcx = Get-ChildItem -Path (Join-Path $pastaExp $VmLimpa) -Recurse -Filter '*.vmcx' | Select-Object -First 1
    if (-not $vmcx) { throw 'Não achei o arquivo .vmcx da exportação: parei.' }
    $discos = Join-Path $pastaExp 'Discos'
    $config = Join-Path $pastaExp 'agente-teste-copia'
    New-Item -ItemType Directory -Path $discos, $config | Out-Null
    $nova = Executa 'host' "Import-VM -Path '<exportação>.vmcx' -Copy -GenerateNewId -VhdDestinationPath '$discos' -VirtualMachinePath '$config' -SnapshotFilePath '$config' -SmartPagingFilePath '$config'" {
      Import-VM -Path $vmcx.FullName -Copy -GenerateNewId -VhdDestinationPath $discos -VirtualMachinePath $config -SnapshotFilePath $config -SmartPagingFilePath $config
    }
    # By object (the import is still called agente-teste-limpa): rename it at once.
    Executa 'host' "Rename-VM (a VM importada, pelo objeto) -NewName $VmCopia" { Rename-VM -VM $nova -NewName $VmCopia }
    Executa 'host' "Set-VMDvdDrive -VMName $VmCopia -Path `$null (sem ISO anexada, antes da primeira inicialização)" {
      Get-VMDvdDrive -VMName $VmCopia | Set-VMDvdDrive -Path $null
    }
    Executa 'host' "Checkpoint-VM -Name $VmCopia -SnapshotName $CheckpointCopia (VM desligada)" { Checkpoint-VM -Name $VmCopia -SnapshotName $CheckpointCopia }
    $v = Get-VM -Name $VmCopia
    $dvd = @(Get-VMDvdDrive -VMName $VmCopia | Where-Object { -not [string]::IsNullOrEmpty([string]$_.Path) })
    $disco = (Get-VMHardDiskDrive -VMName $VmCopia).Path
    $sw = (Get-VMNetworkAdapter -VMName $VmCopia).SwitchName
    Log 'host' 'conferência da cópia (só leitura)' ("estado=$($v.State); id novo=" + ($v.Id -ne (Get-VM -Name $VmLimpa).Id) + "; DVD com ISO=$($dvd.Count); disco=$disco; switch=$sw")
    Write-Host "Cópia criada: $($v.Name), estado $($v.State), ID diferente da limpa: $($v.Id -ne (Get-VM -Name $VmLimpa).Id), DVD com ISO: $($dvd.Count), switch: $sw"
    Write-Host "Disco: $disco"
    Write-Host "A limpa continua com os mesmos checkpoints: $((Get-VMSnapshot -VMName $VmLimpa).Name -join ', ')"
  }

  # Deletes agente-teste-copia and its export folder (authorized by David on 2026-10-24). Looks before deleting: the copy must be
  # OFF, every file of the copy (disks, configuration, checkpoint) must be inside the export folder, and NOTHING of
  # agente-teste-limpa (disk, configuration, checkpoints) may be inside it.
  'ExcluirCopia' {
    SoVmDeTeste $VmCopia
    $bs = [string][char]92
    $pastaExp = 'C:' + $bs + 'Hyper-V Exportacao 3'
    if ($pastaExp -ne 'C:\Hyper-V Exportacao 3') { throw "Pasta inesperada: $pastaExp" }
    if (-not (TemVm $VmCopia)) { throw "A VM $VmCopia não existe." }
    if ((Get-VM -Name $VmCopia).State -ne 'Off') { throw "$VmCopia não está desligada: parei." }
    $raizExp = (Resolve-Path -LiteralPath $pastaExp).Path.TrimEnd($bs) + $bs
    $arquivosCopia = @((Get-VMHardDiskDrive -VMName $VmCopia).Path) + @((Get-VMSnapshot -VMName $VmCopia | ForEach-Object { (Get-VMHardDiskDrive -VMSnapshot $_).Path }))
    $fora = @($arquivosCopia | Where-Object { $_ -and -not $_.StartsWith($raizExp, [StringComparison]::OrdinalIgnoreCase) })
    if ($fora.Count -gt 0) { throw "Há discos da cópia fora da pasta de exportação ($($fora.Count)): parei." }
    $arquivosLimpa = @((Get-VMHardDiskDrive -VMName $VmLimpa).Path) + @((Get-VMSnapshot -VMName $VmLimpa | ForEach-Object { (Get-VMHardDiskDrive -VMSnapshot $_).Path }))
    $dentro = @($arquivosLimpa | Where-Object { $_ -and $_.StartsWith($raizExp, [StringComparison]::OrdinalIgnoreCase) })
    if ($dentro.Count -gt 0) { throw "A VM $VmLimpa usa arquivos dentro da pasta de exportação ($($dentro.Count)): parei." }
    $tamanho = [math]::Round((Get-ChildItem $pastaExp -Recurse -File | Measure-Object Length -Sum).Sum / 1GB, 1)
    Log 'host' 'conferência antes de excluir (só leitura)' "pasta $pastaExp com $tamanho GB; discos da cópia todos dentro dela; nenhum arquivo da limpa dentro dela"
    Executa 'host' "Remove-VM -Name $VmCopia -Force (a VM e os checkpoints dela)" { Remove-VM -Name $VmCopia -Force }
    Executa 'host' "Remove-Item -Recurse -Force '$pastaExp' (a exportação e os discos da cópia)" { Remove-Item -LiteralPath $pastaExp -Recurse -Force }
    Log 'host' 'conferência depois de excluir (só leitura)' ("VM copia existe: " + (TemVm $VmCopia) + "; pasta existe: " + (Test-Path $pastaExp) + "; limpa existe: " + (TemVm $VmLimpa) + "; checkpoints da limpa: " + ((Get-VMSnapshot -VMName $VmLimpa).Name -join ', '))
    Write-Host ("Cópia existe: {0}; pasta existe: {1}; limpa existe: {2}; checkpoints da limpa: {3}" -f (TemVm $VmCopia), (Test-Path $pastaExp), (TemVm $VmLimpa), ((Get-VMSnapshot -VMName $VmLimpa).Name -join ', '))
    Write-Host ("Liberados cerca de {0} GB" -f $tamanho)
  }

  # Steps 1 and 7 only (install, register, first inventory, AnyDesk change, comparison) and then STOP, with the agent Online,
  # so the machine record can be photographed with real data (the full roteiro revokes the agent in step 6, and a revoked
  # agent hides the inventory section). Run Servidor, Restaurar and Preparar first; finish with Finalizar.
  'ParaCapturas' {
    $est = Ler-Estado
    if (-not $est.maquinaId) { throw 'Rode -Acao Preparar antes.' }
    $m = $est.maquinaId
    $codigo = (Executa 'host' 'host.mjs novo-codigo (gera o código de instalação da máquina de teste)' { RodaNode @('novo-codigo', $m) } | ConvertFrom-Json).codigo
    RodaPasso 1 $false $codigo $m
    $codigo = $null
    PassoSeteInventario $m
    Write-Host "PRONTO PARA CAPTURAS: agente Online na máquina $m. Rode as capturas e depois -Acao Finalizar."
  }

  'Restaurar' {
    foreach ($n in $VmLimpa) {
      SoVmDeTeste $n
      Executa 'host' "Restore-VMCheckpoint -VMName $n -Name $Checkpoint" { Restore-VMCheckpoint -VMName $n -Name $Checkpoint -Confirm:$false }
      Executa 'host' "Start-VM -Name $n" { if ((Get-VM -Name $n).State -ne 'Running') { Start-VM -Name $n } }
    }
    # The copy VM stays OFF and untouched until step 6a (the David's order).
    if (TemVm $VmCopia) { Log 'host' "agente-teste-copia: não ligada nem restaurada até o passo 6a" ('estado: ' + (Get-VM -Name $VmCopia).State) }
    Write-Host 'Esperando o Windows da VM responder ao PowerShell Direct...'
    if (-not (EsperarVm $VmLimpa 420)) { throw 'A VM não respondeu em 7 minutos.' }
    Write-Host 'VM pronta.'
  }

  'Preparar' {
    ConfirmaCredenciais 'Preparar'
    $est0 = Ler-Estado
    if (-not ($est0.proxyPid -and (Get-Process -Id $est0.proxyPid -ErrorAction SilentlyContinue))) { throw 'O servidor de teste não está no ar: rode -Acao Servidor primeiro.' }
    $p = [pscustomobject]@{ Id = $est0.proxyPid }
    $prep = Executa 'host' 'host.mjs preparar (máquina e código de teste no banco de testes)' { RodaNode @('preparar') } | ConvertFrom-Json
    Salvar-Estado ([pscustomobject]@{ maquinaId = $prep.maquinaId; proxyPid = $p.Id })
    $codigoNaMemoria = $prep.codigo   # keep it in memory only; it goes straight to the VM in the next steps
    $s = SessaoNaVm $VmLimpa 'admin'
    try {
      Executa "vm:$VmLimpa" 'New-Item C:\teste ; Copy-Item (agente.exe, segredo.test.exe, roteiros, ca.pem)' {
        Invoke-Command -Session $s -ScriptBlock { New-Item -ItemType Directory -Force -Path C:\teste, C:\teste\resultados | Out-Null }
        foreach ($a in 'agente.exe', 'segredo.test.exe') { Copy-Item -ToSession $s -Path (Join-Path $Kit $a) -Destination "C:\teste\$a" -Force }
        foreach ($a in 'roteiro-vm.ps1', 'passo5-usuario-comum.ps1', 'roteiro-copia.ps1') { Copy-Item -ToSession $s -Path (Join-Path $PSScriptRoot $a) -Destination "C:\teste\$a" -Force }
        Copy-Item -ToSession $s -Path (Join-Path $PastaTls 'ca.pem') -Destination 'C:\teste\ca.pem' -Force
      }
      $hash = Executa "vm:$VmLimpa" 'Get-FileHash C:\teste\agente.exe' { Invoke-Command -Session $s -ScriptBlock { (Get-FileHash C:\teste\agente.exe -Algorithm SHA256).Hash.ToLower() } }
      $local = (Get-FileHash (Join-Path $Kit 'agente.exe') -Algorithm SHA256).Hash.ToLower()
      Write-Host ("SHA-256 do agente.exe na VM: {0} ({1})" -f $hash, $(if ($hash -eq $local) { 'igual ao do kit' } else { 'DIFERENTE do kit!' }))
      Executa "vm:$VmLimpa" 'roteiro-vm.ps1 -Passo 0' {
        Invoke-Command -Session $s -ScriptBlock { param($srv) Set-Location C:\teste; powershell -NoProfile -ExecutionPolicy Bypass -File .\roteiro-vm.ps1 -Passo 0 -Servidor $srv -SemPerguntas } -ArgumentList $Servidor
      } | ForEach-Object { Write-Host $_ }
    } finally { Remove-PSSession $s -ErrorAction SilentlyContinue }
    # The code for step 1 is generated again right before step 1 (a code lives 24 hours but is never kept in a file).
  }

  'Passo' {
    if ($Numero -in 1, 4) { throw 'Os passos 1 e 4 usam o MESMO código de uso único: rode -Acao Roteiro (o código fica só na memória).' }
    $est = Ler-Estado
    if (-not $est.maquinaId) { throw 'Rode -Acao Preparar antes.' }
    RodaPasso $Numero $Depois '' $est.maquinaId
  }

  'Roteiro' {
    $est = Ler-Estado
    if (-not $est.maquinaId) { throw 'Rode -Acao Preparar antes.' }
    $m = $est.maquinaId
    $codigo = (Executa 'host' 'host.mjs novo-codigo (gera o código de instalação da máquina de teste)' { RodaNode @('novo-codigo', $m) } | ConvertFrom-Json).codigo
    RodaPasso 1 $false $codigo $m
    # Step 2 restarts the VM: the session drops, so the first half is allowed to end with an error.
    try { RodaPasso 2 $false '' $m } catch { Log "vm:$VmLimpa" 'roteiro-vm.ps1 -Passo 2 (a sessão cai com o reinício, esperado)' $_.Exception.Message }
    Start-Sleep 20
    if (-not (EsperarVm $VmLimpa 420)) { throw 'A VM não voltou do reinício em 7 minutos.' }
    RodaPasso 2 $true '' $m
    RodaPasso 3 $false '' $m
    RodaPasso 4 $false $codigo $m
    $codigo = $null
    PassoSeteInventario $m
    PassoOitoFila $m
    RodaPasso 5 $false '' $m
    PassoCincoUsuarioComum
    RodaPasso 6 $false '' $m
    if (TemVm $VmCopia) { PassoSeisCopia } else { Log 'host' 'passo 6a (copiar o token para a VM de cópia)' 'NÃO executado: a VM agente-teste-copia foi excluída em 2026-10-23 (o 6a já passou antes)'; Write-Host 'Passo 6a não executado: a VM de cópia não existe mais.' }
  }

  'Finalizar' {
    ConfirmaCredenciais 'Finalizar'
    $est = Ler-Estado
    New-Item -ItemType Directory -Force -Path (Join-Path $Modulo 'dist\resultados-vm') | Out-Null
    try {
      $s = SessaoNaVm $VmLimpa 'admin'
      Executa 'host' 'Copy-Item -FromSession C:\teste\resultados' { Copy-Item -FromSession $s -Path 'C:\teste\resultados\*' -Destination (Join-Path $Modulo 'dist\resultados-vm') -Force }
      Remove-PSSession $s
    } catch { Log 'host' 'Copy-Item -FromSession C:\teste\resultados' ("não copiou: " + $_.Exception.Message) }
    # "agente remover" is part of what the David approved to be executed in the VM: it runs here, with the
    # result checked, and only then is the checkpoint restored.
    try {
      $sr = SessaoNaVm $VmLimpa 'admin'
      try {
        Executa "vm:$VmLimpa" 'agente.exe remover (e conferência: serviço, pasta de dados)' {
          Invoke-Command -Session $sr -ScriptBlock {
            # Read-only proof of the real service configuration, before it is removed (the localized words RESTRITO/REINICIAR are expected).
            'sc qsidtype: ' + ((sc.exe qsidtype CybertecAgente) -join ' | ')
            'sc qfailure: ' + ((sc.exe qfailure CybertecAgente) -join ' | ')
            'sc qprivs: ' + ((sc.exe qprivs CybertecAgente) -join ' | ')
            'serviço agora: ' + $(if (Get-Service CybertecAgente -ErrorAction SilentlyContinue) { (Get-Service CybertecAgente).Status } else { 'não existe' })
            $exe = "$env:ProgramFiles\Cybertec\Agente\agente.exe"
            if (Test-Path $exe) { & $exe remover 2>&1 | Out-String } else { 'o agente não estava instalado' }
            'serviço ainda existe: ' + [bool](Get-Service CybertecAgente -ErrorAction SilentlyContinue)
            'pasta de dados ainda existe: ' + (Test-Path "$env:ProgramData\Cybertec\Agente")
          }
        } | ForEach-Object { Write-Host $_ }
      } finally { Remove-PSSession $sr -ErrorAction SilentlyContinue }
    } catch { Log "vm:$VmLimpa" 'agente.exe remover' ('não executado: ' + $_.Exception.Message) }
    if ($est.proxyPid) { Executa 'host' 'Stop-Process (proxytls)' { Stop-Process -Id $est.proxyPid -Force -ErrorAction SilentlyContinue } }
    Executa 'host' 'host.mjs api-parar' { RodaNode @('api-parar') | Out-Null }
    foreach ($n in $VmLimpa) {
      SoVmDeTeste $n
      Executa 'host' "Restore-VMCheckpoint -VMName $n -Name $Checkpoint (ao final)" { Restore-VMCheckpoint -VMName $n -Name $Checkpoint -Confirm:$false }
    }
    # The copy VM: remove what the test put there (the test folder, with the copied token), turn it off and
    # restore its checkpoint, so it goes back to Off as the David left it.
    if ((TemVm $VmCopia) -and (Get-VM -Name $VmCopia).State -eq 'Running') {
      try {
        $sc = SessaoNaVm $VmCopia 'admin'
        try {
          Executa "vm:$VmCopia" 'Remove-Item C:\teste (o que o teste colocou na VM de cópia, incluindo o token copiado)' {
            Invoke-Command -Session $sc -ScriptBlock { Remove-Item C:\teste -Recurse -Force -ErrorAction SilentlyContinue; 'C:\teste ainda existe: ' + (Test-Path C:\teste) }
          } | ForEach-Object { Write-Host $_ }
        } finally { Remove-PSSession $sc -ErrorAction SilentlyContinue }
      } catch { Log "vm:$VmCopia" 'Remove-Item C:\teste' ('não executado: ' + $_.Exception.Message) }
      Executa 'host' "Stop-VM -Name $VmCopia -TurnOff" { Stop-VM -Name $VmCopia -TurnOff -Force }
    }
    if (Get-VMCheckpoint -VMName $VmCopia -Name $CheckpointCopia -ErrorAction SilentlyContinue) {
      Executa 'host' "Restore-VMCheckpoint -VMName $VmCopia -Name $CheckpointCopia (ao final)" { Restore-VMCheckpoint -VMName $VmCopia -Name $CheckpointCopia -Confirm:$false }
    }
    # Proof that no agent was left in either VM: each one is started alone (host memory), read, and turned off.
    foreach ($n in @($VmLimpa, $VmCopia)) {
      if (-not (TemVm $n)) { Log 'host' "conferência final de $n" 'VM não existe (excluída em 2026-10-23)'; continue }
      try {
        SoVmDeTeste $n
        foreach ($outra in @($VmLimpa, $VmCopia)) { if ($outra -ne $n -and (TemVm $outra) -and (Get-VM -Name $outra).State -ne 'Off') { Stop-VM -Name $outra -Force } }
        Executa 'host' "Start-VM -Name $n (só para conferir que não ficou agente instalado)" { Start-VM -Name $n }
        if (EsperarVm $n 420) {
          $sv = SessaoNaVm $n 'admin'
          try {
            Executa "vm:$n" 'conferência só de leitura: serviço, pasta do programa, pasta de dados, C:\teste' {
              Invoke-Command -Session $sv -ScriptBlock {
                'serviço CybertecAgente existe: ' + [bool](Get-Service CybertecAgente -ErrorAction SilentlyContinue)
                'pasta do programa existe: ' + (Test-Path "$env:ProgramFiles\Cybertec")
                'pasta de dados existe: ' + (Test-Path "$env:ProgramData\Cybertec")
                'C:\teste existe: ' + (Test-Path 'C:\teste')
                'token-copiado.dpapi existe em algum lugar de C:\teste: ' + (Test-Path 'C:\teste\token-copiado.dpapi')
              }
            } | ForEach-Object { Write-Host ("[$n] " + $_) }
          } finally { Remove-PSSession $sv -ErrorAction SilentlyContinue }
        } else { Log "vm:$n" 'conferência final' 'a VM não respondeu ao PowerShell Direct' }
      } catch { Log "vm:$n" 'conferência final' ('não executada: ' + $_.Exception.Message) }
      if ((Get-VM -Name $n).State -ne 'Off') { Executa 'host' "Stop-VM -Name $n (desligamento normal)" { Stop-VM -Name $n -Force } }
      for ($i = 0; $i -lt 60 -and (Get-VM -Name $n).State -ne 'Off'; $i++) { Start-Sleep 3 }
    }
    Get-VM | Where-Object { $VmPermitidas -contains $_.Name } | ForEach-Object {
      $linha = '{0}: estado final={1}' -f $_.Name, $_.State
      Log 'host' 'Get-VM (estado final das VMs de teste, só leitura)' $linha
      Write-Host $linha
    }
    Write-Host "Pronto. Resultados em $Modulo\dist\resultados-vm e comandos em $Registro"
  }
}
