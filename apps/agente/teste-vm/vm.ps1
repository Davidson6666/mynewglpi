<#
  Conduz o roteiro do passo 2 a partir do computador HOST, por PowerShell Direct (sem rede, sem abrir porta
  na VM). Uso restrito às duas VMs de teste: agente-teste-limpa e agente-teste-copia.

  Regras (ordem do David, 2026-10-22):
   - as senhas ficam SÓ no .env local (VM_ADMIN_SENHA, VM_COMUM_SENHA): nunca em documento, log, commit ou tela;
   - cada comando executado (no host e na VM) é gravado com data e hora em apps\agente\dist\registro-comandos.md;
   - antes do roteiro, restaura o checkpoint base-limpa-22-10-2026; ao final, restaura de novo;
   - não cria nem altera regra de firewall, rede ou configuração do Hyper-V.

  Ações (nesta ordem):
    .\vm.ps1 -Acao Verificar           # só leitura
    .\vm.ps1 -Acao Servidor            # API de teste (127.0.0.1:3300) + HTTPS de teste escutando SÓ em 192.168.18.4:8443
    .\vm.ps1 -Acao Restaurar            # checkpoint + liga a VM
    .\vm.ps1 -Acao Preparar             # kit, API de teste, HTTPS de teste, arquivos na VM, passo 0
    .\vm.ps1 -Acao Roteiro             # passos 1 a 6 em sequência, numa só execução (o código de uso único fica só na memória)
    .\vm.ps1 -Acao Passo -Numero 3      # um passo isolado (os passos 1 e 4 só pelo Roteiro, por causa do código)
    .\vm.ps1 -Acao Finalizar            # resultados, restaura o checkpoint, para API e HTTPS de teste
#>
param(
  [Parameter(Mandatory = $true)][ValidateSet('Verificar', 'Servidor', 'Restaurar', 'Preparar', 'Passo', 'Roteiro', 'Finalizar')][string]$Acao,
  [int]$Numero = 0,
  [switch]$Depois,
  [string]$Servidor = 'https://192.168.18.4:8443'
)
$ErrorActionPreference = 'Stop'
$Raiz = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$Modulo = Join-Path $Raiz 'apps\agente'
$Kit = Join-Path $Modulo 'dist\kit-vm'
$Registro = Join-Path $Modulo 'dist\registro-comandos.md'
$Estado = Join-Path $Modulo 'dist\vm-estado.json'
$VmLimpa = 'agente-teste-limpa'
$VmCopia = 'agente-teste-copia'
$Checkpoint = 'base-limpa-22-10-2026'
$PastaTls = Join-Path $env:USERPROFILE 'ferramentas\agente-tls'
$Go = Join-Path $env:USERPROFILE 'ferramentas\go1.27.3\go\bin\go.exe'
$VmPermitidas = @($VmLimpa, $VmCopia)
# The ONLY address the test HTTPS server listens on (the host's address on the home network). Never 0.0.0.0, never localhost.
$EnderecoHost = '192.168.18.4'   # was 192.168.18.8 until 2026-10-23: the host's address on the external switch changed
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
function RodaNode([string[]]$Args2) { & node.exe (Join-Path $Modulo 'teste-vm\host.mjs') @Args2 }
function Salvar-Estado($o) { $o | ConvertTo-Json | Set-Content -Encoding UTF8 $Estado }
function Ler-Estado { if (Test-Path $Estado) { Get-Content $Estado -Raw | ConvertFrom-Json } else { [pscustomobject]@{} } }


# Runs one step of the roteiro inside the VM (no questions: the host checks the database) and then
# shows what the server recorded.
function RodaPasso([int]$n, [bool]$dep, [string]$cod, [string]$maquina) {
  $s = SessaoNaVm $VmLimpa 'admin'
  try {
    $descricao = "roteiro-vm.ps1 -Passo $n" + $(if ($dep) { ' -Depois' } else { '' })
    $saida = Executa "vm:$VmLimpa" $descricao {
      Invoke-Command -Session $s -ArgumentList @($n, $Servidor, $cod, $dep) -ScriptBlock {
        param($n, $srv, $cod, $dep)
        Set-Location C:\teste
        $a = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', '.\roteiro-vm.ps1', '-Passo', $n, '-Servidor', $srv, '-SemPerguntas')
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
function PassoCincoUsuarioComum {
  $comum = Credencial 'VM_COMUM_USUARIO' 'VM_COMUM_SENHA'
  $s = SessaoNaVm $VmLimpa 'admin'
  try {
    $saida = Executa "vm:$VmLimpa" 'Register-ScheduledTask / Start-ScheduledTask: passo5-usuario-comum.ps1 como usuario-comum (sem elevação)' {
      Invoke-Command -Session $s -ArgumentList @($comum.UserName, $comum.GetNetworkCredential().Password) -ScriptBlock {
        param($usuario, $senha)
        icacls C:\teste\resultados /grant "${usuario}:(OI)(CI)M" | Out-Null
        $acao = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-NoProfile -ExecutionPolicy Bypass -File C:\teste\passo5-usuario-comum.ps1'
        Register-ScheduledTask -TaskName 'TESTE passo 5 usuario comum' -Action $acao -User $usuario -Password $senha -RunLevel Limited -Force | Out-Null
        Start-ScheduledTask -TaskName 'TESTE passo 5 usuario comum'
        for ($i = 0; $i -lt 60; $i++) { Start-Sleep 2; if ((Get-ScheduledTask -TaskName 'TESTE passo 5 usuario comum').State -ne 'Running') { break } }
        Unregister-ScheduledTask -TaskName 'TESTE passo 5 usuario comum' -Confirm:$false
        $r = 'C:\teste\resultados\passo-5-usuario-comum.txt'
        if (Test-Path $r) { Get-Content $r } else { 'SEM RESULTADO: o usuário comum não conseguiu gravar o arquivo de resultado' }
      }
    }
    $saida | ForEach-Object { Write-Host $_ }
  } finally { Remove-PSSession $s -ErrorAction SilentlyContinue }
}

# Step 6a: the token file leaves the first VM by PowerShell Direct, passes through the host ONLY during the test
# (never by the network, never by the guest-services file copy) and is deleted from the host afterwards: the
# deletion is checked and logged.
function PassoSeisCopia {
  SoVmDeTeste $VmCopia
  $tmp = Join-Path $env:TEMP 'token-copiado.dpapi'
  try {
    $s1 = SessaoNaVm $VmLimpa 'admin'
    try { Executa 'host' 'Copy-Item -FromSession token-copiado.dpapi (da VM limpa para a pasta temporária do host, só durante o teste)' { Copy-Item -FromSession $s1 -Path 'C:\teste\token-copiado.dpapi' -Destination $tmp -Force } }
    finally { Remove-PSSession $s1 -ErrorAction SilentlyContinue }
    Executa 'host' "Start-VM -Name $VmCopia (só agora, para o passo 6a)" { if ((Get-VM -Name $VmCopia).State -ne 'Running') { Start-VM -Name $VmCopia } }
    $ipCopia = ''
    for ($i = 0; $i -lt 90 -and -not $ipCopia; $i++) {
      $ipCopia = (Get-VMNetworkAdapter -VMName $VmCopia).IPAddresses | Where-Object { $_ -match '^\d+\.\d+\.\d+\.\d+$' } | Select-Object -First 1
      if (-not $ipCopia) { Start-Sleep 4 }
    }
    $ipLimpa = (Get-VMNetworkAdapter -VMName $VmLimpa).IPAddresses | Where-Object { $_ -match '^\d+\.\d+\.\d+\.\d+$' } | Select-Object -First 1
    Log 'host' 'Get-VMNetworkAdapter (IPs das duas VMs, só leitura)' ("limpa={0} copia={1}" -f $ipLimpa, $ipCopia)
    Write-Host ("IP da VM limpa: {0} | IP da VM de cópia: {1} | diferentes: {2}" -f $ipLimpa, $ipCopia, ($ipLimpa -ne $ipCopia))
    if (-not (EsperarVm $VmCopia 420)) { Log 'host' "PowerShell Direct para $VmCopia" 'a VM de cópia não respondeu; passo 6a NÃO executado'; Write-Host 'A VM de cópia não respondeu: passo 6a não executado.'; return }
    $s2 = SessaoNaVm $VmCopia 'admin'
    try {
      Executa "vm:$VmCopia" 'New-Item C:\teste ; Copy-Item (token-copiado.dpapi, segredo.test.exe, roteiro-copia.ps1)' {
        Invoke-Command -Session $s2 -ScriptBlock { New-Item -ItemType Directory -Force -Path C:\teste, C:\teste\resultados | Out-Null }
        Copy-Item -ToSession $s2 -Path $tmp -Destination 'C:\teste\token-copiado.dpapi' -Force
        Copy-Item -ToSession $s2 -Path (Join-Path $Kit 'segredo.test.exe') -Destination 'C:\teste\segredo.test.exe' -Force
        Copy-Item -ToSession $s2 -Path (Join-Path $Kit 'roteiro-copia.ps1') -Destination 'C:\teste\roteiro-copia.ps1' -Force
      }
      Executa "vm:$VmCopia" 'roteiro-copia.ps1' {
        Invoke-Command -Session $s2 -ScriptBlock { Set-Location C:\teste; powershell -NoProfile -ExecutionPolicy Bypass -File .\roteiro-copia.ps1 }
      } | ForEach-Object { Write-Host $_ }
      Executa 'host' 'Copy-Item -FromSession resultado do passo 6a' {
        New-Item -ItemType Directory -Force -Path (Join-Path $Modulo 'dist\resultados-vm') | Out-Null
        Copy-Item -FromSession $s2 -Path 'C:\teste\resultados\passo-6a-copia.txt' -Destination (Join-Path $Modulo 'dist\resultados-vm') -Force
      }
    } finally { Remove-PSSession $s2 -ErrorAction SilentlyContinue }
  } finally {
    Remove-Item $tmp -Force -ErrorAction SilentlyContinue
    $apagado = -not (Test-Path $tmp)
    Log 'host' 'Remove-Item token-copiado.dpapi (a cópia temporária do passo 6a no host)' ("arquivo apagado do host: {0}" -f $apagado)
    Write-Host ("Arquivo de token do 6a apagado do host: {0}" -f $apagado)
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
      Executa 'host' 'Get-VMCheckpoint (base-limpa-22-10-2026)' {
        foreach ($n in $VmPermitidas) {
          if (-not (Get-VM -Name $n -ErrorAction SilentlyContinue)) { '{0}: sem VM, sem checkpoint' -f $n; continue }
          $c = Get-VMCheckpoint -VMName $n -ErrorAction Stop | Where-Object { $_.Name -eq $Checkpoint }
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
      Start-Process -FilePath (Join-Path $Kit 'proxytls.exe') -ArgumentList @('--escutar', $escuta, '--destino', 'http://127.0.0.1:3300', '--nomes', $EnderecoHost, '--pasta', $PastaTls) -WindowStyle Hidden -PassThru
    }
    Salvar-Estado ([pscustomobject]@{ maquinaId = $est.maquinaId; proxyPid = $p.Id })
    Start-Sleep 3
    Executa 'host' "Get-NetTCPConnection -State Listen -LocalPort $PortaTls" {
      Get-NetTCPConnection -State Listen -LocalPort $PortaTls -ErrorAction SilentlyContinue | ForEach-Object { "escutando em {0}:{1} (PID {2})" -f $_.LocalAddress, $_.LocalPort, $_.OwningProcess }
    } | ForEach-Object { Write-Host $_ }
  }

  'Restaurar' {
    foreach ($n in $VmLimpa) {
      SoVmDeTeste $n
      Executa 'host' "Restore-VMCheckpoint -VMName $n -Name $Checkpoint" { Restore-VMCheckpoint -VMName $n -Name $Checkpoint -Confirm:$false }
      Executa 'host' "Start-VM -Name $n" { if ((Get-VM -Name $n).State -ne 'Running') { Start-VM -Name $n } }
    }
    # The copy VM stays OFF and untouched until step 6a (the David's order).
    Log 'host' "agente-teste-copia: não ligada nem restaurada até o passo 6a" ('estado: ' + (Get-VM -Name $VmCopia).State)
    Write-Host 'Esperando o Windows da VM responder ao PowerShell Direct...'
    if (-not (EsperarVm $VmLimpa 420)) { throw 'A VM não respondeu em 7 minutos.' }
    Write-Host 'VM pronta.'
  }

  'Preparar' {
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
        foreach ($a in 'agente.exe', 'segredo.test.exe', 'roteiro-vm.ps1', 'passo5-usuario-comum.ps1', 'roteiro-copia.ps1') { Copy-Item -ToSession $s -Path (Join-Path $Kit $a) -Destination "C:\teste\$a" -Force }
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
    RodaPasso 5 $false '' $m
    PassoCincoUsuarioComum
    RodaPasso 6 $false '' $m
    PassoSeisCopia
  }

  'Finalizar' {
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
    if ((Get-VM -Name $VmCopia).State -eq 'Running') {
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
    if (Get-VMCheckpoint -VMName $VmCopia -Name $Checkpoint -ErrorAction SilentlyContinue) {
      Executa 'host' "Restore-VMCheckpoint -VMName $VmCopia -Name $Checkpoint (ao final)" { Restore-VMCheckpoint -VMName $VmCopia -Name $Checkpoint -Confirm:$false }
    }
    Get-VM | Where-Object { $VmPermitidas -contains $_.Name } | ForEach-Object {
      $linha = '{0}: estado final={1}' -f $_.Name, $_.State
      Log 'host' 'Get-VM (estado final das VMs de teste, só leitura)' $linha
      Write-Host $linha
    }
    Write-Host "Pronto. Resultados em $Modulo\dist\resultados-vm e comandos em $Registro"
  }
}
