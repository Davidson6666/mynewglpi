<#
  Roteiro do passo 2 DENTRO da máquina virtual de teste (agente-teste-limpa), como administrador.
  Cada passo imprime PASSOU / FALHOU / INFO e grava C:\teste\resultados\passo-<n>.txt.
  Veja LEIA-ME.md (nesta pasta) para o que fazer no computador host antes de cada passo.

  Uso (PowerShell como administrador, dentro da VM):
    .\roteiro-vm.ps1 -Passo 0 -Servidor https://192.168.18.4:8443
    .\roteiro-vm.ps1 -Passo 1 -Servidor https://192.168.18.4:8443 -Codigo XXXX-XXXX-XXXX-XXXX
    .\roteiro-vm.ps1 -Passo 2              # reinicia a VM
    .\roteiro-vm.ps1 -Passo 2 -Depois      # depois de reiniciar
    .\roteiro-vm.ps1 -Passo 3
    .\roteiro-vm.ps1 -Passo 4 -Codigo <o MESMO código do passo 1>
    .\roteiro-vm.ps1 -Passo 5              # parte do administrador; a do usuário comum é passo5-usuario-comum.ps1
    .\roteiro-vm.ps1 -Passo 6              # lado da VM original
#>
param(
  [Parameter(Mandatory = $true)][ValidateSet(0, 1, 2, 3, 4, 5, 6)][int]$Passo,
  [string]$Servidor = 'https://192.168.18.4:8443',
  [string]$Codigo = '',
  [switch]$Depois,
  # Sem ninguém no teclado (PowerShell Direct): as perguntas sobre a ficha viram 'HOST' e o computador host confere no banco.
  [switch]$SemPerguntas,
  [string]$Pasta = 'C:\teste'
)

$ErrorActionPreference = 'Stop'
$Exe = Join-Path $Pasta 'agente.exe'
$ExeInstalado = "$env:ProgramFiles\Cybertec\Agente\agente.exe"
$Dados = "$env:ProgramData\Cybertec\Agente"
$Saida = Join-Path $Pasta 'resultados'
New-Item -ItemType Directory -Force -Path $Saida | Out-Null
$Linhas = New-Object System.Collections.Generic.List[string]

function Diz([string]$Situacao, [string]$Texto) {
  $linha = "{0,-7} {1}" -f $Situacao, $Texto
  Write-Host $linha
  $script:Linhas.Add($linha)
}
function Confere([bool]$Ok, [string]$Texto) { if ($Ok) { Diz 'PASSOU' $Texto } else { Diz 'FALHOU' $Texto } }
function Manual([string]$Pergunta) {
  if ($SemPerguntas) { Diz 'HOST' "conferir no computador host: $Pergunta"; return }
  $r = Read-Host "$Pergunta (S para sim, N para não)"
  Confere ($r -match '^[sS]') $Pergunta
}
# Runs a program and returns its exit code and output, without PowerShell turning stderr into errors.
function Rodar([string]$Programa, [string[]]$Argumentos, [hashtable]$Ambiente = @{}) {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $Programa
  $psi.Arguments = ($Argumentos | ForEach-Object { if ($_ -match '\s') { '"' + $_ + '"' } else { $_ } }) -join ' '
  $psi.UseShellExecute = $false
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.StandardOutputEncoding = [Text.Encoding]::UTF8
  $psi.StandardErrorEncoding = [Text.Encoding]::UTF8
  foreach ($k in $Ambiente.Keys) { $psi.EnvironmentVariables[$k] = $Ambiente[$k] }
  $p = [System.Diagnostics.Process]::Start($psi)
  $out = $p.StandardOutput.ReadToEnd()
  $err = $p.StandardError.ReadToEnd()
  $p.WaitForExit()
  [pscustomobject]@{ Codigo = $p.ExitCode; Saida = ($out + $err) }
}
function Estado {
  $f = Join-Path $Dados 'estado.json'
  if (Test-Path $f) { Get-Content $f -Raw | ConvertFrom-Json } else { $null }
}
function EsperarEstado([scriptblock]$Condicao, [int]$Segundos) {
  $fim = (Get-Date).AddSeconds($Segundos)
  while ((Get-Date) -lt $fim) {
    $e = Estado
    if ($e -and (& $Condicao $e)) { return $e }
    Start-Sleep -Seconds 3
  }
  return $null
}
function HashDoArquivo([string]$Caminho) { (Get-FileHash -Algorithm SHA256 -Path $Caminho).Hash.ToLower() }
function VersaoDoWindows {
  $v = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion'
  "{0} {1} (build {2}.{3})" -f $v.ProductName, $v.DisplayVersion, $v.CurrentBuildNumber, $v.UBR
}
function Salvar { $Linhas | Set-Content -Encoding UTF8 (Join-Path $Saida ("passo-{0}.txt" -f $Passo)) }

$id = [Security.Principal.WindowsIdentity]::GetCurrent()
if (-not ([Security.Principal.WindowsPrincipal]$id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Rode este script como administrador.'
}
Diz 'INFO' ("Passo {0} em {1} | {2} | usuário {3} | {4}" -f $Passo, $env:COMPUTERNAME, (VersaoDoWindows), $id.Name, (Get-Date -Format 's'))

switch ($Passo) {

  0 {
    Confere (Test-Path $Exe) "agente.exe está em $Exe"
    Diz 'INFO' ("SHA-256 do agente.exe: " + (HashDoArquivo $Exe))
    $ca = Join-Path $Pasta 'ca.pem'
    Confere (Test-Path $ca) "ca.pem (autoridade de teste) está em $ca"
    $u = [uri]$Servidor
    $t = Test-NetConnection -ComputerName $u.Host -Port $u.Port -WarningAction SilentlyContinue
    Confere $t.TcpTestSucceeded "a VM alcança $($u.Host):$($u.Port)"

    # PROVA NEGATIVA, com o programa de verdade: ANTES de confiar na autoridade de teste, o agente tem
    # que se recusar a falar com o servidor. Um código bem formado, mas inventado: nunca deve sair da máquina.
    $neg = Join-Path $Pasta 'neg'
    $r = Rodar $Exe @('executar', '--pasta', $neg, '--servidor', $Servidor, '--codigo', 'ABCD-EFGH-JKMN-PQR2')
    Confere (($r.Codigo -ne 0) -and ($r.Saida -match 'certificate|certificado|authority|autoridade')) ("sem confiar na autoridade, o agente RECUSA o servidor: " + $r.Saida.Trim())
    Remove-Item -Recurse -Force $neg -ErrorAction SilentlyContinue

    $cert = Import-Certificate -FilePath $ca -CertStoreLocation Cert:\LocalMachine\Root
    Diz 'INFO' ("Autoridade de teste instalada: " + $cert.Subject + " | validade até " + $cert.NotAfter.ToString('s'))
    try {
      $resp = Invoke-RestMethod -Uri "$Servidor/api/saude" -TimeoutSec 15
      Confere ($resp.ok -eq $true) 'agora o HTTPS funciona (o Windows confia no certificado de teste): /api/saude'
    } catch { Diz 'FALHOU' ("HTTPS: " + $_.Exception.Message) }
  }

  1 {
    if (-not $Codigo) { throw 'Informe -Codigo (gerado na ficha da máquina).' }
    if (Get-Service CybertecAgente -ErrorAction SilentlyContinue) { throw 'A VM não está limpa: o serviço CybertecAgente já existe. Restaure o checkpoint.' }
    $r = Rodar $Exe @('instalar', '--servidor', $Servidor)
    Confere ($r.Codigo -eq 0) ("agente instalar: " + $r.Saida.Trim())
    if ($r.Codigo -ne 0) { Salvar; throw ('agente instalar falhou: ' + $r.Saida.Trim()) }
    $s = Get-Service CybertecAgente
    Confere ($s.Status -eq 'Running') 'o serviço está em execução'
    $cfg = Get-CimInstance Win32_Service -Filter "Name='CybertecAgente'"
    Confere ($cfg.StartName -eq 'NT SERVICE\CybertecAgente') ("conta do serviço = " + $cfg.StartName)
    Confere ($cfg.StartMode -eq 'Auto') ("início = " + $cfg.StartMode)
    Diz 'INFO' ("caminho do serviço: " + $cfg.PathName)
    $sid = (sc.exe qsidtype CybertecAgente) -join ' '
    Confere ($sid -match 'RESTRICTED|RESTRITO') "tipo de SID do serviço: $sid"
    $priv = (sc.exe qprivs CybertecAgente) -join ' '
    Confere (($priv -match 'SeChangeNotifyPrivilege') -and ($priv -notmatch 'SeImpersonate|SeDebug|SeBackup|SeRestore|SeTakeOwnership|SeLoadDriver|SeTcb')) "privilégios do serviço: $priv"
    $fal = (sc.exe qfailure CybertecAgente) -join ' '
    Confere ($fal -match 'RESTART|REINICIAR') "reinício em caso de falha: $fal" '(reinício em caso de falha)'
    Diz 'INFO' ("ACL da pasta de dados: " + ((icacls $Dados) -join ' | '))
    Diz 'INFO' ("ACL da pasta do programa: " + ((icacls "$env:ProgramFiles\Cybertec\Agente") -join ' | '))
    $e0 = EsperarEstado { param($e) $e.situacao -eq 'aguardando_registro' } 30
    Confere ($null -ne $e0) 'antes do registro o serviço fica "aguardando_registro", sem enviar nada'
    $r = Rodar $ExeInstalado @('registrar', '--codigo', $Codigo)
    Confere ($r.Codigo -eq 0) ("agente registrar: " + $r.Saida.Trim())
    $e1 = EsperarEstado { param($e) $e.registrado -eq $true -and $e.ultimoResultado -eq 'ok' } 120
    Confere ($null -ne $e1) 'estado.json: registrado e primeiro batimento ok'
    Confere (Test-Path "$Dados\token.dpapi") 'o arquivo do token existe'
    $texto = [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes("$Dados\token.dpapi"))
    Confere (($texto -notmatch 'cba_') -and $texto.StartsWith('CBAT1')) 'o token NÃO está em texto puro no arquivo'
    Confere (-not (Select-String -Path "$Dados\agente.log" -Pattern 'cba_' -Quiet)) 'o log não contém o token'
    Confere (-not (Select-String -Path "$Dados\agente.log" -Pattern ($Codigo -replace '-', '') -Quiet)) 'o log não contém o código'
    $pidSvc = (Get-CimInstance Win32_Service -Filter "Name='CybertecAgente'").ProcessId
    $esc = @(Get-NetTCPConnection -OwningProcess $pidSvc -State Listen -ErrorAction SilentlyContinue)
    $udp = @(Get-NetUDPEndpoint -OwningProcess $pidSvc -ErrorAction SilentlyContinue)
    Confere (($esc.Count -eq 0) -and ($udp.Count -eq 0)) "o serviço (PID $pidSvc) não escuta em nenhuma porta (TCP em escuta: $($esc.Count), UDP: $($udp.Count))"
    $con = @(Get-NetTCPConnection -OwningProcess $pidSvc -ErrorAction SilentlyContinue | Where-Object { $_.State -ne 'Listen' })
    $u = [uri]$Servidor
    $ipsOk = @([Net.Dns]::GetHostAddresses($u.Host) | ForEach-Object { $_.ToString() })
    $fora = @($con | Where-Object { ($ipsOk -notcontains $_.RemoteAddress) -or ($_.RemotePort -ne $u.Port) })
    Confere ($fora.Count -eq 0) "toda conexão do serviço vai para $($u.Host):$($u.Port) (vistas agora: $($con.Count); fora do servidor: $($fora.Count))"
    Manual 'Na ficha da máquina, a aba Agente mostra "Online" e a versão 0.2.0?'
    Diz 'INFO' ("SHA-256 do binário instalado: " + (HashDoArquivo $ExeInstalado))
  }

  2 {
    if (-not $Depois) {
      Diz 'INFO' 'Reiniciando a VM em 10 segundos. Quando voltar, rode: .\roteiro-vm.ps1 -Passo 2 -Depois'
      Diz 'INFO' ('boot anterior: ' + (Get-CimInstance Win32_OperatingSystem).LastBootUpTime.ToString('s'))
      Salvar
      Start-Sleep 10
      Restart-Computer -Force
      return
    }
    $boot = (Get-CimInstance Win32_OperatingSystem).LastBootUpTime
    Diz 'INFO' ("boot atual: " + $boot.ToString('s'))
    $s = $null
    for ($i = 0; $i -lt 40; $i++) { $s = Get-Service CybertecAgente -ErrorAction SilentlyContinue; if ($s -and $s.Status -eq 'Running') { break }; Start-Sleep 3 }
    Confere ($s -and $s.Status -eq 'Running') 'o serviço voltou sozinho depois de reiniciar a VM (sem ninguém fazer login)'
    $e = EsperarEstado { param($e) $e.ultimoBatimentoEm -and (([datetime]$e.ultimoBatimentoEm).ToLocalTime() -gt $boot) } 300
    Confere ($null -ne $e) 'há um batimento ok DEPOIS do boot (estado.json)'
    Manual 'Na ficha da máquina, a aba Agente voltou a mostrar "Online" (último contato recente)?'
  }

  3 {
    $antes = HashDoArquivo "$Dados\token.dpapi"
    $null = New-NetFirewallRule -DisplayName 'TESTE agente sem rede' -Direction Outbound -Program $ExeInstalado -Action Block -Profile Any
    Diz 'INFO' 'saída do agente bloqueada (só dele; o console da VM segue funcionando). Reiniciando o serviço para o batimento acontecer já.'
    Restart-Service CybertecAgente -Force
    $e = EsperarEstado { param($e) $e.ultimoResultado -eq 'falha' } 400
    Confere ($null -ne $e) 'o agente registrou falha de rede (ultimoResultado = falha) e continuou vivo'
    Confere ((Get-Service CybertecAgente).Status -eq 'Running') 'o serviço continua em execução (não travou)'
    Confere ((HashDoArquivo "$Dados\token.dpapi") -eq $antes) 'o arquivo do token não mudou (o agente não perdeu o token)'
    Confere ($null -eq (Estado).parado) 'a queda de rede não colocou o agente em "parado"'
    Confere (Select-String -Path "$Dados\agente.log" -Pattern 'batimento_falhou' -Quiet) 'o log local registra batimento_falhou'
    Remove-NetFirewallRule -DisplayName 'TESTE agente sem rede'
    Diz 'INFO' 'bloqueio removido. Esperando o agente voltar a enviar (até 6 minutos; o recuo dobra a espera a cada falha)...'
    $volta = EsperarEstado { param($e) $e.ultimoResultado -eq 'ok' } 400
    Confere ($null -ne $volta) 'com a rede de volta, o agente voltou a enviar (ultimoResultado = ok)'
    Manual 'Na ficha da máquina, a aba Agente voltou a mostrar "Online"?'
  }

  4 {
    if (-not $Codigo) { throw 'Informe -Codigo (o MESMO código já usado no passo 1).' }
    $antes = HashDoArquivo "$Dados\token.dpapi"
    $r = Rodar $ExeInstalado @('registrar', '--codigo', $Codigo)
    Confere ($r.Codigo -ne 0) 'a segunda tentativa com o mesmo código terminou com erro'
    Confere ($r.Saida -match 'inválido, vencido ou já usado') ("mensagem para o técnico: " + $r.Saida.Trim())
    Confere ((Estado).registro.resultado -eq 'recusado') 'estado.json: último registro = recusado'
    Confere ((HashDoArquivo "$Dados\token.dpapi") -eq $antes) 'o token que já existia não foi alterado'
    $e2 = EsperarEstado { param($e) $e.ultimoResultado -eq 'ok' } 400
    Confere ($null -ne $e2) 'o agente continua enviando com o token antigo'
    Confere (-not (Select-String -Path "$Dados\agente.log" -Pattern ($Codigo -replace '-', '') -Quiet)) 'o log não contém o código'
  }

  5 {
    $teste = Join-Path $Pasta 'segredo.test.exe'
    Confere (Test-Path $teste) 'segredo.test.exe está em C:\teste'
    # O administrador PODE ler o arquivo do token (a pasta dá acesso aos administradores), mas NÃO o decifra:
    # só a conta do serviço tem a chave.
    $r = Rodar $teste @('-test.run', 'TestDPAPIOutroUsuarioNaoDecifra', '-test.v') @{ AGENTE_DPAPI_ENTRADA = "$Dados\token.dpapi" }
    Confere (($r.Saida -match 'PASS: TestDPAPIOutroUsuarioNaoDecifra') -and ($r.Saida -notmatch 'SKIP')) 'o administrador lê o arquivo mas NÃO decifra o token (só a conta do serviço decifra)'
    Diz 'INFO' ($r.Saida.Trim() -replace "`r?`n", ' | ')
    $null = Rodar $teste @('-test.run', 'TestDPAPIGerarParaOutroUsuario') @{ AGENTE_DPAPI_SAIDA = (Join-Path $Pasta 'blob-do-admin.bin') }
    Confere (Test-Path (Join-Path $Pasta 'blob-do-admin.bin')) 'blob-do-admin.bin criado: agora rode passo5-usuario-comum.ps1 logado como usuario-comum'
  }

  6 {
    # 6a: levar o arquivo do token para fora desta VM (só administradores o leem aqui).
    $dest = Join-Path $Pasta 'token-copiado.dpapi'
    Copy-Item "$Dados\token.dpapi" $dest -Force
    Confere (Test-Path $dest) "token copiado para $dest (leve para a VM agente-teste-copia e rode lá: .\roteiro-copia.ps1)"
    # 6b: simula o disco clonado em OUTRO hardware: o MachineGuid faz parte da impressão digital.
    $chave = 'HKLM:\SOFTWARE\Microsoft\Cryptography'
    $original = (Get-ItemProperty $chave).MachineGuid
    Set-Content -Path (Join-Path $Pasta 'machineguid-original.txt') -Value $original
    Diz 'INFO' 'MachineGuid original guardado em machineguid-original.txt'
    Set-ItemProperty -Path $chave -Name MachineGuid -Value ([guid]::NewGuid().ToString())
    Restart-Service CybertecAgente -Force
    Diz 'INFO' 'MachineGuid trocado e serviço reiniciado: o agente vai se apresentar com outra impressão digital (até 4 minutos)...'
    $e = EsperarEstado { param($e) $null -ne $e.parado } 240
    Confere ($null -ne $e) 'o servidor respondeu 401 e o agente PAROU (estado.json: parado)'
    if ($e) { Confere ($e.parado.motivo -eq '401') 'motivo da parada = 401' }
    Confere (Select-String -Path "$Dados\agente.log" -Pattern 'batimento_401_parado' -Quiet) 'o log local registra batimento_401_parado'
    $n = @(Select-String -Path "$Dados\agente.log" -Pattern 'batimento_ok').Count
    Start-Sleep 20
    Confere ((@(Select-String -Path "$Dados\agente.log" -Pattern 'batimento_ok').Count) -eq $n) 'depois do 401 o agente não envia mais nada'
    Set-ItemProperty -Path $chave -Name MachineGuid -Value $original
    Diz 'INFO' 'MachineGuid restaurado. O servidor revogou este agente (cópia detectada): gere um código novo para voltar a coletar.'
    Manual 'Na ficha da máquina, o histórico mostra "Agente revogado" com a explicação de cópia do disco, e a aba Agente mostra "Sem agente"?'
  }
}

Diz 'INFO' 'fim do passo'
Salvar
