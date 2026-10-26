<#
  Roteiro do passo 2 DENTRO da máquina virtual de teste (agente-teste-limpa), como administrador.
  Cada passo imprime PASSOU / FALHOU / INFO e grava C:\teste\resultados\passo-<n>.txt.
  Veja LEIA-ME.md (nesta pasta) para o que fazer no computador host antes de cada passo.

  Uso (PowerShell como administrador, dentro da VM):
    .\roteiro-vm.ps1 -Passo 0 -Servidor https://192.168.18.19:8443
    .\roteiro-vm.ps1 -Passo 1 -Servidor https://192.168.18.19:8443 -Codigo XXXX-XXXX-XXXX-XXXX
    .\roteiro-vm.ps1 -Passo 2              # reinicia a VM
    .\roteiro-vm.ps1 -Passo 2 -Depois      # depois de reiniciar
    .\roteiro-vm.ps1 -Passo 3
    .\roteiro-vm.ps1 -Passo 4 -Codigo <o MESMO código do passo 1>
    .\roteiro-vm.ps1 -Passo 5              # parte do administrador; a do usuário comum é passo5-usuario-comum.ps1
    .\roteiro-vm.ps1 -Passo 6              # lado da VM original
#>
param(
  [Parameter(Mandatory = $true)][ValidateSet(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12)][int]$Passo,
  [string]$Servidor = 'https://192.168.18.19:8443',
  [string]$Codigo = '',
  [switch]$Depois,
  # Passos 10 e 11: which phase to run.
  [int]$Fase = 1,
  # Passo 11 only: the scenario of a release (boa, antiga, outra_chave, arquivo_trocado, tamanho_diferente, manifesto_adulterado, nao_inicia, pausada).
  [string]$Cenario = '',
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
function Rodar([string]$Programa, [string[]]$Argumentos, [hashtable]$Ambiente = @{}, [string]$PastaDeTrabalho = '') {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $Programa
  $psi.Arguments = ($Argumentos | ForEach-Object { if ($_ -match '\s') { '"' + $_ + '"' } else { $_ } }) -join ' '
  $psi.UseShellExecute = $false
  if ($PastaDeTrabalho) { $psi.WorkingDirectory = $PastaDeTrabalho }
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
    Manual 'Na ficha da máquina, a aba Agente mostra "Online" e a versão 0.4.0?'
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
  7 {
    # Passo 7 (etapa 5, passo 3): o INVENTÁRIO, lido pela CONTA DO SERVIÇO (conta virtual NT SERVICE\CybertecAgente,
    # SID restrito, um só privilégio). Se alguma leitura for negada a essa conta, o agente grava o código no log
    # (inventario_leitura_falhou) e este passo AVISA: nada de mudar privilégio sem uma nova decisão do David.
    $pidSvc = (Get-CimInstance Win32_Service -Filter "Name='CybertecAgente'").ProcessId
    $hostServidor = ([uri]$Servidor).Authority

    # (a) o primeiro inventário sai logo depois do primeiro batimento que deu certo
    $e = EsperarEstado { param($e) $e.inventario -and $e.inventario.ultimoResultado -eq 'ok' } 300
    Confere ($null -ne $e) 'o primeiro inventário foi entregue (estado.json: inventario.ultimoResultado = ok)'
    $log = Get-Content "$Dados\agente.log" -ErrorAction SilentlyContinue
    Confere (@($log | Where-Object { $_ -match 'inventario_coletado' }).Count -ge 1) 'o log registra inventario_coletado'
    Confere (@($log | Where-Object { $_ -match 'inventario_enviado' }).Count -ge 1) 'o log registra inventario_enviado'
    $negadas = @($log | Where-Object { $_ -match 'inventario_leitura_falhou' })
    Confere ($negadas.Count -eq 0) 'nenhuma leitura foi negada ou falhou para a conta do serviço (nenhum inventario_leitura_falhou)'
    foreach ($n in $negadas) { Diz 'ALERTA' ("LEITURA NEGADA AO SERVIÇO: " + $n.Trim()) }
    $st = Rodar $ExeInstalado @('status')
    Confere ($st.Saida -match 'Último inventário enviado') ("agente status mostra o inventário: " + (($st.Saida -split "`r?`n" | Where-Object { $_ -match 'inventário' }) -join ' | '))

    # (b) o agente não grava dado de inventário nem no estado nem no log
    $reg = @('HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*')
    $programas = @(Get-ItemProperty $reg -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -and -not $_.SystemComponent -and -not $_.ParentKeyName } | Select-Object -ExpandProperty DisplayName -Unique)
    $amostra = @($env:COMPUTERNAME) + @($programas | Select-Object -First 4)
    $conteudo = (Get-Content "$Dados\estado.json" -Raw) + ($log -join "`n")
    $vazou = @($amostra | Where-Object { $_ -and $conteudo.ToLower().Contains($_.ToLower()) })
    Confere ($vazou.Count -eq 0) ("nem o estado nem o log têm dado do inventário (conferi o nome da máquina e " + ($amostra.Count - 1) + " nomes de programas)")

    # (c0) A prova das conexões não é uma amostra: é a AUDITORIA DE CONEXÕES do próprio Windows (Filtering Platform
    # Connection), que registra cada conexão permitida, bloqueada e cada escuta de socket, com o programa que a fez.
    # Ligar a auditoria é uma mudança só desta VM de teste (que volta ao checkpoint no fim) e fica escrita aqui.
    $inicioAuditoria = Get-Date
    $subcategoria = '{0CCE9226-69AE-11D9-BED3-505054503030}'
    $null = auditpol /set /subcategory:$subcategoria /success:enable /failure:enable
    Diz 'INFO' 'auditoria de conexões do Windows (Filtering Platform Connection) ligada nesta VM de teste; ela volta ao checkpoint no fim'
    function ConexoesDoAgente([datetime]$Desde) {
      foreach ($ev in @(Get-WinEvent -FilterHashtable @{ LogName = 'Security'; Id = 5154, 5155, 5156, 5157; StartTime = $Desde } -ErrorAction SilentlyContinue)) {
        $x = [xml]$ev.ToXml()
        $d = @{}
        foreach ($n in $x.Event.EventData.Data) { $d[$n.Name] = [string]$n.'#text' }
        if ($d['Application'] -like '*\cybertec\agente\agente.exe') {
          [pscustomobject]@{
            Evento = $ev.Id
            Saida = ($d['Direction'] -eq '%%14593')
            Origem = ($d['SourceAddress'] + ':' + $d['SourcePort'])
            Destino = ($d['DestAddress'] + ':' + $d['DestPort'])
            Protocolo = $d['Protocol']
          }
        }
      }
    }

    # (c) o AnyDesk muda: um inventário novo sai SEM esperar 24 horas; a conta do serviço lê o arquivo; o resto do arquivo fica de fora
    $envioAntes = (Estado).inventario.ultimoEnvioEm
    $pasta = "$env:ProgramData\AnyDesk"
    New-Item -ItemType Directory -Force -Path $pasta | Out-Null
    Set-Content -Path "$pasta\system.conf" -Encoding ASCII -Value @(
      'ad.telemetry.enabled=false',
      'ad.session.password=NAO-LER-ESTE-SEGREDO-1',
      'ad.anynet.id=123456789',
      'ad.anynet.pwd_hash=NAO-LER-ESTE-SEGREDO-2'
    )
    Diz 'INFO' 'system.conf do AnyDesk criado com o ID 123456789 e duas linhas de segredo de mentira; esperando o agente notar (verificação a cada 5 minutos)...'

    # (d) espera o inventário novo; depois espera mais um pouco para a auditoria ter pegado o batimento também
    $novo = $null
    $fimEspera = (Get-Date).AddSeconds(480)
    while ((Get-Date) -lt $fimEspera) {
      $es = Estado
      if ($es.inventario -and $es.inventario.ultimoEnvioEm -and $es.inventario.ultimoEnvioEm -ne $envioAntes) { $novo = $es; break }
      Start-Sleep -Seconds 2
    }
    Confere ($null -ne $novo) 'o ID do AnyDesk mudou e o agente mandou um inventário novo sem esperar 24 horas'
    $fimEspera2 = (Get-Date).AddSeconds(420)
    while ((Get-Date) -lt $fimEspera2 -and @(ConexoesDoAgente $inicioAuditoria | Where-Object { $_.Evento -eq 5156 -and $_.Saida }).Count -lt 2) { Start-Sleep -Seconds 5 }
    $conexoes = @(ConexoesDoAgente $inicioAuditoria)
    $saidas = @($conexoes | Where-Object { $_.Evento -eq 5156 -and $_.Saida })
    $outras = @($conexoes | Where-Object { -not ($_.Evento -eq 5156 -and $_.Saida) })
    $destinos = @($saidas | Select-Object -ExpandProperty Destino -Unique)
    $udp = @(Get-NetUDPEndpoint -OwningProcess $pidSvc -ErrorAction SilentlyContinue)
    $escuta = @(Get-NetTCPConnection -OwningProcess $pidSvc -State Listen -ErrorAction SilentlyContinue)
    Diz 'INFO' ('auditoria do Windows, desde o passo 7 (' + [int]((Get-Date) - $inicioAuditoria).TotalSeconds + ' s): ' + $saidas.Count + ' conexões de saída do agente.exe; destinos: ' + ($destinos -join ', ') + '; protocolos: ' + (($saidas | Select-Object -ExpandProperty Protocolo -Unique) -join ', '))
    Confere ($saidas.Count -ge 2) 'a auditoria pegou pelo menos 2 conexões do agente (um batimento e um envio de inventário)'
    Confere (@($saidas | Where-Object { $_.Destino -ne $hostServidor -or $_.Protocolo -ne '6' }).Count -eq 0 -and $destinos.Count -ge 1) ("TODA conexão do agente.exe foi TCP para $hostServidor, sem exceção (fora do servidor: " + @($saidas | Where-Object { $_.Destino -ne $hostServidor }).Count + ')')
    Confere ($outras.Count -eq 0) ('nenhuma escuta de porta (eventos 5154/5155), nenhuma conexão de entrada nem bloqueada (5156 de entrada, 5157): ' + $outras.Count + ' eventos')
    foreach ($o in $outras) { Diz 'ALERTA' ('evento ' + $o.Evento + ' do agente.exe: saída=' + $o.Saida + ' origem ' + $o.Origem + ' destino ' + $o.Destino) }
    Confere ($escuta.Count -eq 0 -and $udp.Count -eq 0) 'e, olhando o processo agora, ele não escuta em nenhuma porta (TCP e UDP)'
    $conteudo2 = (Get-Content "$Dados\estado.json" -Raw) + ((Get-Content "$Dados\agente.log") -join "`n")
    Confere (($conteudo2 -notmatch 'NAO-LER-ESTE-SEGREDO') -and ($conteudo2 -notmatch '123456789')) 'nem o estado nem o log têm o ID do AnyDesk nem as linhas de segredo do arquivo'
    $negadas2 = @(Get-Content "$Dados\agente.log" | Where-Object { $_ -match 'inventario_leitura_falhou' })
    Confere ($negadas2.Count -eq 0) 'depois da mudança também nenhuma leitura foi negada ao serviço'

    # (e) os fatos desta VM, lidos por outro caminho (CIM, só leitura), para o computador host comparar com o que o servidor guardou
    $cs = Get-CimInstance Win32_ComputerSystem
    $bios = Get-CimInstance Win32_BIOS
    $cpus = @(Get-CimInstance Win32_Processor)
    $v = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion'
    $rota = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Sort-Object RouteMetric | Select-Object -First 1
    $adaptador = if ($rota) { Get-NetAdapter -InterfaceIndex $rota.InterfaceIndex -ErrorAction SilentlyContinue } else { $null }
    $ips = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | Select-Object -ExpandProperty IPAddress)
    $ipPrincipal = if ($rota) { (Get-NetIPAddress -InterfaceIndex $rota.InterfaceIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue | Select-Object -First 1).IPAddress } else { $null }
    $discos = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object { [pscustomobject]@{ nome = $_.DeviceID; tamanho = [int64]$_.Size } })
    $tipos = @(Get-PhysicalDisk -ErrorAction SilentlyContinue | ForEach-Object { [string]$_.MediaType })
    $servicos = @(Get-Service | ForEach-Object { [pscustomobject]@{ nome = $_.Name; estado = [string]$_.Status } })
    $fatos = [pscustomobject]@{
      nome = $env:COMPUTERNAME
      fabricante = $cs.Manufacturer
      modelo = $cs.Model
      serie = $bios.SerialNumber
      memoriaUsavel = [int64]$cs.TotalPhysicalMemory
      cpuNome = ($cpus[0].Name -as [string])
      nucleos = [int](($cpus | Measure-Object NumberOfCores -Sum).Sum)
      so = [string]$v.ProductName
      versao = [string]$v.DisplayVersion
      build = ([string]$v.CurrentBuildNumber + '.' + [string]$v.UBR)
      arquitetura = [string](Get-CimInstance Win32_OperatingSystem).OSArchitecture
      mac = if ($adaptador) { ([string]$adaptador.MacAddress).Replace('-', ':').ToUpper() } else { $null }
      ipPrincipal = $ipPrincipal
      ips = $ips
      discos = $discos
      tiposDeDisco = $tipos
      programas = $programas
      servicos = $servicos
      anydesk = '123456789'
    }
    $fatos | ConvertTo-Json -Depth 5 | Set-Content -Encoding UTF8 (Join-Path $Saida 'fatos-vm.json')
    Diz 'INFO' 'fatos da VM gravados em resultados\fatos-vm.json (o computador host compara com o que o servidor guardou)'
    Diz 'INFO' ("a conta do serviço: " + ((sc.exe qsidtype CybertecAgente) -join ' ' -replace '\s+', ' '))

    # limpeza: o arquivo do AnyDesk de mentira sai (a VM também é restaurada do checkpoint no fim)
    Remove-Item -Recurse -Force $pasta -ErrorAction SilentlyContinue
    Confere (-not (Test-Path $pasta)) 'a pasta AnyDesk de mentira foi removida'
    Manual 'Na ficha da máquina, as abas Resumo, Dados técnicos e Agente mostram os valores "Coletado pelo agente" e o inventário completo em "Ver inventário"?'
  }

  8 {
    # Passo 8 (etapa 5, passo 4): a FILA OFFLINE. Sem rede, a máquina continua sendo lida e o que mudou vai para a fila, no
    # disco e cifrada. A fila sobrevive a uma morte súbita do serviço e, com a rede de volta, tudo chega, do mais antigo ao
    # mais novo, sem duplicar. A única coisa que muda na VM é uma regra de saída só do agente.exe, removida no fim (a VM
    # também volta ao checkpoint). O computador host confere no banco o que o servidor recebeu.
    $pasta = "$env:ProgramData\AnyDesk"
    $regra = 'TESTE agente sem rede (fila)'
    $arq = "$Dados\fila.bin"
    $inventario0 = (Estado).inventario
    Confere ($null -ne $inventario0) 'antes de começar: o agente já tem estado de inventário (o passo 7 rodou antes)'

    $bloqueioEm = (Get-Date).ToUniversalTime()
    $null = New-NetFirewallRule -DisplayName $regra -Direction Outbound -Program $ExeInstalado -Action Block -Profile Any
    Diz 'INFO' 'saída do agente bloqueada (só dele; o console da VM segue funcionando). Reiniciando o serviço para o batimento falhar já.'
    $base = 0
    try {
      Restart-Service CybertecAgente -Force
      $e = EsperarEstado { param($e) $e.ultimoResultado -eq 'falha' } 300
      Confere ($null -ne $e) 'sem rede: o agente registrou falha de batimento e continua vivo'
      $base = [int](Estado).inventario.naFila

      # (a) mudanças DURANTE a queda: o ID do AnyDesk muda duas vezes; cada uma tem que entrar na fila (verificação a cada tentativa)
      New-Item -ItemType Directory -Force -Path $pasta | Out-Null
      Set-Content -Path "$pasta\system.conf" -Encoding ASCII -Value @('ad.anynet.id=111111111')
      $e1 = EsperarEstado { param($e) $e.inventario -and [int]$e.inventario.naFila -ge ($base + 1) } 480
      Confere ($null -ne $e1) 'sem rede: a mudança 1 (ID do AnyDesk) entrou na fila (estado.json: naFila subiu)'
      Set-Content -Path "$pasta\system.conf" -Encoding ASCII -Value @('ad.anynet.id=222222222')
      $e2 = EsperarEstado { param($e) $e.inventario -and [int]$e.inventario.naFila -ge ($base + 2) } 480
      Confere ($null -ne $e2) 'sem rede: a mudança 2 entrou na fila (naFila subiu de novo)'

      # (b) o arquivo da fila: existe, é cifrado, não tem dado nem token em texto puro, e a chave não está em claro
      Confere (Test-Path $arq) 'a fila está no disco (fila.bin)'
      Confere (Test-Path "$Dados\fila.chave") 'a chave da fila está no disco (fila.chave), protegida pela conta do serviço'
      $latin1 = [Text.Encoding]::GetEncoding('ISO-8859-1')
      $texto = $latin1.GetString([IO.File]::ReadAllBytes($arq))
      $textoChave = $latin1.GetString([IO.File]::ReadAllBytes("$Dados\fila.chave"))
      $achados = @('111111111', '222222222', $env:COMPUTERNAME, 'Microsoft', 'software', 'servicos', 'anydesk', 'Bearer', 'agente.exe') | Where-Object { $texto.Contains($_) }
      Confere (@($achados).Count -eq 0) ('o arquivo da fila não tem nenhum dado do inventário nem token em texto puro' + $(if (@($achados).Count) { ' (achei: ' + ($achados -join ', ') + ')' } else { '' }))
      Confere ($texto.StartsWith('CBAQ1') -and $textoChave.StartsWith('CBAK1')) 'os dois arquivos têm o cabeçalho do formato (CBAQ1 e CBAK1)'
      $conteudo = (Get-Content "$Dados\estado.json" -Raw) + ((Get-Content "$Dados\agente.log") -join "`n")
      Confere (($conteudo -notmatch '111111111') -and ($conteudo -notmatch '222222222')) 'nem o estado nem o log têm o ID do AnyDesk'
      $st = Rodar $ExeInstalado @('status')
      Confere ($st.Saida -match 'esperando na fila') ('agente status mostra quantos esperam: ' + (($st.Saida -split "`r?`n" | Where-Object { $_ -match 'fila' }) -join ' | '))

      # (c) morte súbita do serviço com a fila cheia (como uma queda de energia): o serviço volta sozinho e a fila continua
      $pidAntes = (Get-CimInstance Win32_Service -Filter "Name='CybertecAgente'").ProcessId
      Stop-Process -Id $pidAntes -Force
      Diz 'INFO' "processo do serviço (PID $pidAntes) encerrado à força; esperando o Windows reiniciar o serviço (ação de falha: 60 s)..."
      $fim = (Get-Date).AddSeconds(240)
      $pidDepois = 0
      while ((Get-Date) -lt $fim) {
        Start-Sleep -Seconds 3
        $s = Get-CimInstance Win32_Service -Filter "Name='CybertecAgente'"
        if ($s.State -eq 'Running' -and $s.ProcessId -ne 0 -and $s.ProcessId -ne $pidAntes) { $pidDepois = $s.ProcessId; break }
      }
      Confere ($pidDepois -ne 0) 'o serviço voltou sozinho depois da morte súbita (outro PID)'
      Confere (Test-Path $arq) 'a fila continua no disco depois da morte súbita'
      Start-Sleep -Seconds 20
      $e3 = Estado
      Confere ([int]$e3.inventario.naFila -ge ($base + 2)) ('depois da morte súbita a fila ainda tem o que tinha: naFila = ' + [int]$e3.inventario.naFila)
      $log = Get-Content "$Dados\agente.log" -ErrorAction SilentlyContinue
      Confere (@($log | Where-Object { $_ -match 'fila_descartada' }).Count -eq 0) 'o agente não descartou a fila ao reabrir (nenhum fila_descartada no log)'
    } finally {
      Remove-NetFirewallRule -DisplayName $regra -ErrorAction SilentlyContinue
    }
    $desbloqueioEm = (Get-Date).ToUniversalTime()
    Diz 'INFO' 'bloqueio removido. Esperando a fila esvaziar (o recuo do batimento chega a 5 minutos)...'

    # (d) a rede volta: a fila esvazia, do mais antigo ao mais novo
    $volta = EsperarEstado { param($e) $e.ultimoResultado -eq 'ok' -and $e.inventario -and [int]$e.inventario.naFila -eq 0 -and $e.inventario.ultimoResultado -in 'ok', 'ja_existia' } 700
    Confere ($null -ne $volta) 'com a rede de volta, a fila esvaziou (naFila = 0) e a última entrega deu certo'
    Confere (-not (Test-Path $arq)) 'fila vazia: o arquivo da fila saiu do disco'
    $log = Get-Content "$Dados\agente.log" -ErrorAction SilentlyContinue
    Confere (@($log | Where-Object { $_ -match 'inventario_enviado' }).Count -ge 2) 'o log registra as entregas (inventario_enviado)'
    $negadas = @($log | Where-Object { $_ -match 'inventario_leitura_falhou' })
    Confere ($negadas.Count -eq 0) 'nenhuma leitura foi negada ao serviço durante o passo (nenhum inventario_leitura_falhou)'
    $conteudo = (Get-Content "$Dados\estado.json" -Raw) + (($log) -join "`n")
    Confere (($conteudo -notmatch '111111111') -and ($conteudo -notmatch '222222222')) 'depois da entrega, nem o estado nem o log têm o ID do AnyDesk'

    [pscustomobject]@{
      bloqueioEm = $bloqueioEm.ToString('o')
      desbloqueioEm = $desbloqueioEm.ToString('o')
      ids = @('111111111', '222222222')
      naFilaBase = $base
    } | ConvertTo-Json | Set-Content -Encoding UTF8 (Join-Path $Saida 'fatos-fila.json')
    Diz 'INFO' 'fatos da queda gravados em resultados\fatos-fila.json (o computador host confere no banco o que o servidor recebeu)'
    Remove-Item -Recurse -Force $pasta -ErrorAction SilentlyContinue
    Confere (-not (Test-Path $pasta)) 'a pasta AnyDesk de mentira foi removida'
  }

  9 {
    # Passo 9 (etapa 5, passo 5, A13): o DESINSTALADOR (agente remover). Provas: sem administrador ele recusa e não mexe em nada;
    # com administrador, a partir da pasta instalada (o programa em uso), apaga serviço, token, fila, chave e dados e marca o
    # que sobrou para o próximo reinício; a lista de pendências do Windows tem só o que é nosso, na ordem certa; depois de um
    # reinício REAL a pasta do programa some; o que é de OUTRO programa (plantado aqui) continua intacto; a segunda execução não
    # dá erro. A regra de firewall que corta a saída do agente é temporária e é removida no fim da primeira parte.
    $prog = "$env:ProgramFiles\Cybertec\Agente"
    $paiProg = "$env:ProgramFiles\Cybertec"
    $paiDados = "$env:ProgramData\Cybertec"
    $outroProg = "$paiProg\OutroProduto"
    $outroDados = "$paiDados\OutroProduto"
    $regra = 'TESTE agente sem rede (desinstalar)'
    $marca = Join-Path $Saida 'passo9-plantados.json'
    $pendencias = Join-Path $Saida 'pendencias-do-windows.txt'
    $pastaAnyDesk = "$env:ProgramData\AnyDesk"
    function PendenciasDoWindows {
      $v = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager' -Name PendingFileRenameOperations -ErrorAction SilentlyContinue).PendingFileRenameOperations
      # The value is a list of pairs (source, destination); an empty destination means "delete".
      # After the restart Windows has cleared the value: $null, which must not be indexed.
      $lista = @(); if ($null -ne $v) { $lista = @($v) }
      # Windows 11 writes each source with a prefix like '*1' before the path: it is not part of the path.
      $fontes = @(); for ($i = 0; $i -lt $lista.Count; $i += 2) { if ($lista[$i]) { $fontes += ([string]$lista[$i] -replace '^\*\d+', '') } }
      , $fontes
    }

    if (-not $Depois) {
      # (a) coisas de OUTRO programa, plantadas ao lado da pasta do agente (a guarda do código e este teste têm que deixá-las em paz)
      New-Item -ItemType Directory -Force -Path "$outroProg\sub", $outroDados | Out-Null
      Set-Content -Path "$outroProg\leia-me.txt" -Encoding ASCII -Value 'arquivo de OUTRO programa: o desinstalador do agente nao pode tocar aqui'
      $aleatorio = New-Object byte[] 4096; (New-Object Random).NextBytes($aleatorio)
      [IO.File]::WriteAllBytes("$outroProg\sub\dados.bin", $aleatorio)
      Set-Content -Path "$outroDados\config.txt" -Encoding ASCII -Value 'config de OUTRO programa'
      $plantados = @{}
      foreach ($p in "$outroProg\leia-me.txt", "$outroProg\sub\dados.bin", "$outroDados\config.txt") { $plantados[$p] = HashDoArquivo $p }
      $plantados | ConvertTo-Json | Set-Content -Encoding UTF8 $marca
      Confere ($plantados.Count -eq 3) 'plantei 3 arquivos de OUTRO programa em Program Files\Cybertec\OutroProduto e ProgramData\Cybertec\OutroProduto (guardei o SHA-256 de cada um)'
      # uma subpasta dentro da pasta do agente, como terá um instalador futuro: prova a ordem das pastas
      New-Item -ItemType Directory -Force -Path "$prog\subpasta-de-teste\funda" | Out-Null
      Set-Content -Path "$prog\subpasta-de-teste\funda\arquivo.txt" -Encoding ASCII -Value 'x'
      Set-Content -Path "$prog\subpasta-de-teste\outro.txt" -Encoding ASCII -Value 'x'

      # (b) a fila precisa ter itens: corta a saída SÓ do agente.exe (regra temporária) e muda o ID do AnyDesk
      $null = New-NetFirewallRule -DisplayName $regra -Direction Outbound -Program $ExeInstalado -Action Block -Profile Any
      Diz 'INFO' "regra de firewall temporária criada ('$regra'): corta só a saída do agente.exe; ela é removida no fim desta parte"
      try {
        Restart-Service CybertecAgente -Force
        $e = EsperarEstado { param($e) $e.ultimoResultado -eq 'falha' } 300
        Confere ($null -ne $e) 'sem rede: o agente registrou falha de batimento e continua vivo'
        $base = [int](Estado).inventario.naFila
        New-Item -ItemType Directory -Force -Path $pastaAnyDesk | Out-Null
        Set-Content -Path "$pastaAnyDesk\system.conf" -Encoding ASCII -Value @('ad.anynet.id=333333333')
        $e1 = EsperarEstado { param($e) $e.inventario -and [int]$e.inventario.naFila -ge ($base + 1) } 480
        Confere ($null -ne $e1) 'sem rede: uma mudança entrou na fila (naFila subiu)'
        Confere ((Test-Path "$Dados\fila.bin") -and (Test-Path "$Dados\fila.chave") -and (Test-Path "$Dados\token.dpapi") -and (Test-Path "$Dados\estado.json")) 'antes de desinstalar existem token, estado, fila e chave da fila'
        $hashToken = HashDoArquivo "$Dados\token.dpapi"
        $hashFila = HashDoArquivo "$Dados\fila.bin"

        # (c) SEM administrador: o mesmo usuário com o token reduzido (runas /trustlevel). Tem que recusar e não mexer em nada.
        $saidaSem = Join-Path $env:TEMP 'remover-sem-admin.txt'
        Remove-Item $saidaSem -ErrorAction SilentlyContinue
        $cmd = Join-Path $Pasta 'remover-sem-admin.cmd'
        Set-Content -Path $cmd -Encoding ASCII -Value ('@"' + $ExeInstalado + '" remover > "' + $saidaSem + '" 2>&1')
        $null = & runas.exe /trustlevel:0x20000 $cmd 2>&1
        $fim = (Get-Date).AddSeconds(40)
        while ((Get-Date) -lt $fim -and -not ((Test-Path $saidaSem) -and ((Get-Item $saidaSem).Length -gt 0))) { Start-Sleep -Seconds 2 }
        if ((Test-Path $saidaSem) -and ((Get-Item $saidaSem).Length -gt 0)) {
          $textoSem = (Get-Content $saidaSem -Raw)
          Diz 'INFO' ('saída sem administrador: ' + (($textoSem -split "`r?`n" | Where-Object { $_ }) -join ' | '))
          Confere ($textoSem -match 'precisa de administrador' -and $textoSem -match 'Executar como administrador') 'sem administrador o desinstalador recusa e diz, em português, como abrir como administrador'
          Confere ($null -ne (Get-Service CybertecAgente -ErrorAction SilentlyContinue)) 'sem administrador o serviço continua instalado'
          Confere ((HashDoArquivo "$Dados\token.dpapi") -eq $hashToken) 'sem administrador o token continua o mesmo'
          Confere ((Test-Path "$Dados\fila.bin") -and (Test-Path "$Dados\fila.chave") -and (Test-Path $ExeInstalado) -and (Test-Path "$prog\subpasta-de-teste\funda\arquivo.txt")) 'sem administrador a fila, a chave e o programa continuam no lugar'
        } else {
          Diz 'ALERTA' 'não consegui rodar o desinstalador com o token reduzido (runas não deu saída); a recusa sem administrador fica coberta só pelo teste automático'
        }

        # (d) COM administrador, a partir da pasta instalada (o programa em uso)
        $r = Rodar $ExeInstalado @('remover')
        foreach ($l in ($r.Saida -split "`r?`n" | Where-Object { $_ })) { Diz 'INFO' ('remover: ' + $l) }
        Confere ($r.Codigo -eq 0) "o desinstalador terminou sem erro (código $($r.Codigo))"
        Confere ($r.Saida -match 'Serviço removido: sim') 'saída: "Serviço removido: sim"'
        Confere ($r.Saida -match 'Token e segredo local apagados: sim') 'saída: "Token e segredo local apagados: sim"'
        Confere ($r.Saida -match 'Dados apagados: sim') 'saída: "Dados apagados: sim"'
        Confere ($r.Saida -match 'Programa apagado: não') 'saída: "Programa apagado: não" (o programa em uso fica para o reinício)'
        Confere ($r.Saida -match 'só vai sumir depois que o Windows for reiniciado') 'saída: o aviso ao técnico diz que a pasta só some depois de reiniciar'
        Confere ($r.Saida -notmatch '(?i)MoveFileEx|PendingFileRename|exit status|erro:') 'o aviso não tem jargão (nada de MoveFileEx, PendingFileRename, "exit status")'
      } finally {
        Remove-NetFirewallRule -DisplayName $regra -ErrorAction SilentlyContinue
        Remove-Item -Recurse -Force $pastaAnyDesk -ErrorAction SilentlyContinue
        Remove-Item (Join-Path $Pasta 'remover-sem-admin.cmd') -ErrorAction SilentlyContinue
      }
      Confere (-not (Get-NetFirewallRule -DisplayName $regra -ErrorAction SilentlyContinue)) 'a regra de firewall temporária foi removida'

      # (e) antes de reiniciar
      Confere (-not (Get-Service CybertecAgente -ErrorAction SilentlyContinue) -or ((Get-Service CybertecAgente).Status -eq 'Stopped')) 'o serviço não existe mais (ou está só marcado para sair)'
      Confere (-not (Test-Path "$Dados")) 'a pasta de dados do agente sumiu (token, estado, log, fila e chave)'
      Confere (-not (Test-Path "$Dados\token.dpapi") -and -not (Test-Path "$Dados\fila.bin") -and -not (Test-Path "$Dados\fila.chave")) 'nem token, nem fila, nem chave da fila existem'
      $restam = @(Get-ChildItem -Path $prog -Recurse -Force -ErrorAction SilentlyContinue)
      Confere ($restam.Count -eq 1 -and $restam[0].Name -eq 'agente.exe') ('na pasta do programa só ficou o agente.exe (em uso): ' + (($restam | ForEach-Object { $_.FullName.Substring($prog.Length) }) -join ', '))
      $intactos = $true
      $plantadosAgora = Get-Content $marca -Raw | ConvertFrom-Json
      foreach ($p in $plantadosAgora.PSObject.Properties) { if (-not (Test-Path $p.Name) -or (HashDoArquivo $p.Name) -ne $p.Value) { $intactos = $false } }
      Confere $intactos 'os 3 arquivos do OUTRO programa continuam intactos (mesmo SHA-256)'
      Confere ((Test-Path $paiProg) -and (Test-Path $paiDados)) 'as pastas Cybertec com outro conteúdo dentro não foram removidas'

      # (f) a lista de pendências do Windows: só o que é nosso, na ordem certa
      $fontes = PendenciasDoWindows
      $nossas = @($fontes | Where-Object { $_ -match '\\Cybertec(\\|$)' })
      $fontes | Set-Content -Encoding UTF8 $pendencias
      Diz 'INFO' ("pendências de exclusão do Windows (PendingFileRenameOperations): " + @($fontes).Count + ' no total; as da pasta Cybertec:')
      foreach ($n in $nossas) { Diz 'INFO' ('   ' + $n) }
      $esperadas = @("\??\$prog\agente.exe", "\??\$prog", "\??\$paiProg")
      Confere (($nossas -join '|') -eq ($esperadas -join '|')) 'as pendências da pasta Cybertec são exatamente: o agente.exe, a pasta do agente e a pasta Cybertec, nessa ordem'
      Confere (@($fontes | Where-Object { $_ -match 'OutroProduto' }).Count -eq 0) 'nenhuma pendência toca o OUTRO programa'

      # (g) reinício real
      Diz 'INFO' 'Reiniciando a VM em 10 segundos. Quando voltar: .\roteiro-vm.ps1 -Passo 9 -Depois'
      Diz 'INFO' ('boot anterior: ' + (Get-CimInstance Win32_OperatingSystem).LastBootUpTime.ToString('s'))
      Salvar
      Start-Sleep 10
      Restart-Computer -Force
      return
    }

    # ---- depois do reinício ----
    $boot = (Get-CimInstance Win32_OperatingSystem).LastBootUpTime
    Diz 'INFO' ('boot atual: ' + $boot.ToString('s'))
    Confere (-not (Test-Path $prog)) 'depois do reinício a pasta do programa sumiu (Program Files\Cybertec\Agente)'
    Confere (-not (Get-Service CybertecAgente -ErrorAction SilentlyContinue)) 'o serviço não existe'
    Confere (-not (Test-Path "$Dados")) 'não há pasta de dados do agente'
    $depoisFontes = PendenciasDoWindows
    Confere (@($depoisFontes | Where-Object { $_ -match '\\Cybertec(\\|$)' }).Count -eq 0) 'o Windows já cumpriu as pendências: nenhuma ficou na lista'
    Confere (Test-Path $paiProg) 'a pasta Program Files\Cybertec continua (tem o OUTRO programa dentro); só a do agente saiu'
    $plantadosAgora = Get-Content $marca -Raw | ConvertFrom-Json
    $intactos = $true
    foreach ($p in $plantadosAgora.PSObject.Properties) { if (-not (Test-Path $p.Name) -or (HashDoArquivo $p.Name) -ne $p.Value) { $intactos = $false } }
    Confere $intactos 'depois do reinício os 3 arquivos do OUTRO programa continuam intactos (mesmo SHA-256)'
    $r2 = Rodar (Join-Path $Pasta 'agente.exe') @('remover')
    foreach ($l in ($r2.Saida -split "`r?`n" | Where-Object { $_ })) { Diz 'INFO' ('remover (2ª vez): ' + $l) }
    Confere ($r2.Codigo -eq 0) 'a segunda execução, sem nada para apagar, termina sem erro'
    Confere ($r2.Saida -match 'Programa apagado: sim') 'a segunda execução diz que não há programa a apagar (já apagado)'
    $intactos = $true
    foreach ($p in $plantadosAgora.PSObject.Properties) { if (-not (Test-Path $p.Name) -or (HashDoArquivo $p.Name) -ne $p.Value) { $intactos = $false } }
    Confere $intactos 'depois da segunda execução o OUTRO programa continua intacto'
    # limpa o que plantei; a terceira execução tira as pastas Cybertec que ficaram vazias
    Remove-Item -Recurse -Force $outroProg, $outroDados -ErrorAction SilentlyContinue
    $r3 = Rodar (Join-Path $Pasta 'agente.exe') @('remover')
    Confere ($r3.Codigo -eq 0) 'a terceira execução termina sem erro'
    Confere (-not (Test-Path $paiProg) -and -not (Test-Path $paiDados)) 'com o que plantei retirado, as pastas Cybertec vazias saíram sozinhas (Program Files e ProgramData)'
  }

  10 {
    # Passo 10 (etapa 5, passo 5, parte 2): o INSTALADOR. Fase 1 (código 1): recusas sem administrador e com endereço http, falha no
    # meio sem lixo, instalação nova com código, reinstalar recusado sem opção, atualizar por cima mantendo o registro, atualização
    # que falha volta atrás, "do zero" recusado sem confirmação. Fase 2 (código 2): "do zero" com confirmação. Fase 3 (código 3):
    # desinstala e refaz pela conversa guiada (as respostas vêm de um arquivo), atualizar e cancelar pela conversa. Fase 4 (código 4): "começar do zero" que falha no meio e o caminho de volta (instalar de novo com código novo).
    $prog = "$env:ProgramFiles\Cybertec\Agente"
    $paiProg = "$env:ProgramFiles\Cybertec"
    $paiDados = Split-Path $Dados
    $exeNovo = Join-Path $Pasta 'agente.exe'
    $fatos = Join-Path $Saida 'fatos-instalador.json'
    $codigoFalso = 'ABCD-EFGH-JKMN-PQRS'
    function RodarComEntrada([string]$Programa, [string[]]$Argumentos, [string[]]$Linhas) {
      $psi = New-Object System.Diagnostics.ProcessStartInfo
      $psi.FileName = $Programa
      $psi.Arguments = ($Argumentos | ForEach-Object { if ($_ -match '\s') { '"' + $_ + '"' } else { $_ } }) -join ' '
      $psi.UseShellExecute = $false
      $psi.RedirectStandardInput = $true
      $psi.RedirectStandardOutput = $true
      $psi.RedirectStandardError = $true
      $psi.StandardOutputEncoding = [Text.Encoding]::UTF8
      $psi.StandardErrorEncoding = [Text.Encoding]::UTF8
      $p = [System.Diagnostics.Process]::Start($psi)
      foreach ($l in $Linhas) { $p.StandardInput.WriteLine($l) }
      $p.StandardInput.Close()
      $out = $p.StandardOutput.ReadToEnd()
      $err = $p.StandardError.ReadToEnd()
      $p.WaitForExit()
      [pscustomobject]@{ Codigo = $p.ExitCode; Saida = ($out + $err) }
    }
    function SemNada { (-not (Get-Service CybertecAgente -ErrorAction SilentlyContinue)) -and (-not (Test-Path $prog)) -and (-not (Test-Path $Dados)) }
    function Mostra([string]$Rotulo, $r) { foreach ($l in ($r.Saida -split "`r?`n" | Where-Object { $_ })) { Diz 'INFO' ($Rotulo + ': ' + $l) } }
    function ServicoRodando { $s = Get-Service CybertecAgente -ErrorAction SilentlyContinue; [bool]($s -and $s.Status -eq 'Running') }
    function Ficha { if (Test-Path $fatos) { Get-Content $fatos -Raw | ConvertFrom-Json } else { [pscustomobject]@{} } }
    function GuardaFicha($f) { $f | ConvertTo-Json | Set-Content -Encoding UTF8 $fatos }

    if ($Fase -eq 1) {
      # (a) ponto de partida (o "Usuário atual" saiu da coleta em 2026-10-24: não há mais sessão a abrir)
      Confere (SemNada) 'ponto de partida: nada do agente instalado'

      # (b) sem administrador: o mesmo usuário com o token reduzido; tem que recusar sem instalar nada
      $saidaSem = Join-Path $env:TEMP 'instalar-sem-admin.txt'
      Remove-Item $saidaSem -ErrorAction SilentlyContinue
      $cmd = Join-Path $Pasta 'instalar-sem-admin.cmd'
      Set-Content -Path $cmd -Encoding ASCII -Value ('@"' + $exeNovo + '" instalar --servidor ' + $Servidor + ' --codigo ' + $codigoFalso + ' > "' + $saidaSem + '" 2>&1')
      $null = & runas.exe /trustlevel:0x20000 $cmd 2>&1
      $fim = (Get-Date).AddSeconds(40)
      while ((Get-Date) -lt $fim -and -not ((Test-Path $saidaSem) -and ((Get-Item $saidaSem).Length -gt 0))) { Start-Sleep -Seconds 2 }
      Remove-Item $cmd -ErrorAction SilentlyContinue
      if ((Test-Path $saidaSem) -and ((Get-Item $saidaSem).Length -gt 0)) {
        $textoSem = Get-Content $saidaSem -Raw
        Diz 'INFO' ('sem administrador: ' + (($textoSem -split "`r?`n" | Where-Object { $_ }) -join ' | '))
        Confere ($textoSem -match 'precisa de administrador' -and $textoSem -match 'Executar como administrador') 'sem administrador o instalador recusa e diz, em português, como abrir como administrador'
        Confere (SemNada) 'sem administrador nada foi instalado'
      } else {
        Diz 'ALERTA' 'não consegui rodar o instalador com o token reduzido (runas não deu saída); a recusa fica coberta só pelo teste automático'
      }

      # (c) endereço sem https: recusa antes de mexer em qualquer coisa
      $r = Rodar $exeNovo @('instalar', '--servidor', ($Servidor -replace '^https:', 'http:'), '--codigo', $codigoFalso)
      Mostra 'http' $r
      Confere ($r.Codigo -ne 0 -and $r.Saida -match 'https') 'endereço sem https é recusado, com a explicação'
      Confere (SemNada) 'com endereço recusado nada foi instalado'

      # (d) falha no meio da instalação: um ARQUIVO no lugar da pasta de dados. O instalador cria o programa e o serviço, não
      # consegue criar a pasta de dados e tem que desfazer o que fez, sem apagar o que já existia.
      New-Item -ItemType Directory -Force -Path $paiDados | Out-Null
      Set-Content -Path $Dados -Encoding ASCII -Value 'obstaculo-que-ja-existia'
      $r = Rodar $exeNovo @('instalar', '--servidor', $Servidor, '--codigo', $codigoFalso)
      Mostra 'falha no meio' $r
      Confere ($r.Codigo -ne 0 -and $r.Saida -match 'deixado como estava') 'a instalação que falha no meio diz que deixou o computador como estava'
      Confere ($r.Saida -match 'não foi possível .+; o computador foi deixado como estava' -and $r.Saida -match 'informe este código à Cybertec: [a-z_]+') 'a mensagem da falha é em português simples e traz um código para informar'
      Confere ($r.Saida -notmatch 'ProgramData|Program Files|Arquivos de Programas|config\.json|[A-Z]:\\|Acesso negado|Access is denied|O sistema não pode|cannot find') 'a mensagem da falha não mostra caminho de arquivo nem frase do sistema'
      $logInst = Join-Path $env:TEMP 'cybertec-instalador.log'
      Confere ((Test-Path $logInst) -and ((Get-Content $logInst -Raw) -match 'instalar: .*Cybertec')) 'o detalhe técnico da falha foi para o registro do instalador (com o caminho)'
      Confere (-not (Get-Service CybertecAgente -ErrorAction SilentlyContinue)) 'depois da falha não ficou serviço'
      Confere (-not (Test-Path $prog)) 'depois da falha não ficou a pasta do programa'
      Confere ((Test-Path $Dados -PathType Leaf) -and ((Get-Content $Dados -Raw).Trim() -eq 'obstaculo-que-ja-existia')) 'o que já existia (o obstáculo) não foi apagado'
      Confere (-not (Test-Path $paiProg)) 'a pasta Cybertec vazia de Program Files também saiu'
      Remove-Item -Force $Dados
      Remove-Item -Force $paiDados -ErrorAction SilentlyContinue

      # (e) instalação nova, sem perguntas, com o código 1
      $r = Rodar $exeNovo @('instalar', '--servidor', $Servidor, '--codigo', $Codigo)
      Mostra 'instalar' $r
      Confere ($r.Codigo -eq 0 -and $r.Saida -match 'Pronto!') 'instalação nova com código: terminou sem erro e disse "Pronto!"'
      Confere ($r.Saida -notmatch ($Codigo -replace '-', '') -and $r.Saida -notmatch $Codigo) 'a saída não repete o código de instalação'
      Confere (ServicoRodando) 'o serviço está em execução'
      Confere (Test-Path "$Dados\token.dpapi") 'a máquina ficou registrada (há token)'
      $e = EsperarEstado { param($e) $e.inventario -and $e.inventario.ultimoResultado -eq 'ok' } 300
      Confere ($null -ne $e) 'o primeiro inventário foi entregue'
      $hashToken1 = HashDoArquivo "$Dados\token.dpapi"
      $hashExe1 = HashDoArquivo $ExeInstalado
      GuardaFicha ([pscustomobject]@{ hashToken1 = $hashToken1 })

      # (f) instalar de novo sem dizer o que fazer: recusa e não muda nada
      $r = Rodar $exeNovo @('instalar', '--servidor', $Servidor, '--codigo', $codigoFalso)
      Mostra 'reinstalar sem opção' $r
      Confere ($r.Codigo -ne 0 -and $r.Saida -match '--atualizar' -and $r.Saida -match '--confirmo-apagar') 'reinstalar sem escolher recusa e explica as duas opções'
      Confere ((HashDoArquivo "$Dados\token.dpapi") -eq $hashToken1 -and (ServicoRodando)) 'a recusa não mudou nada (mesmo token, serviço rodando)'

      # (g) atualizar por cima: um programa "novo" (o mesmo com 1 byte a mais) para o hash mudar; o registro tem que ficar
      $v2 = Join-Path $Pasta 'agente-v2.exe'
      Copy-Item $exeNovo $v2 -Force
      $fs = [IO.File]::Open($v2, 'Append'); $fs.WriteByte(0); $fs.Close()
      $hashV2 = HashDoArquivo $v2
      Confere ($hashV2 -ne $hashExe1) 'o programa de teste "novo" é mesmo diferente do instalado'
      $antes = Get-Date
      $r = Rodar $v2 @('instalar', '--atualizar')
      Mostra 'atualizar' $r
      Confere ($r.Codigo -eq 0 -and $r.Saida -match 'continua assim') 'atualizar por cima terminou sem erro e disse que o registro continua'
      Confere ((HashDoArquivo $ExeInstalado) -eq $hashV2) 'o programa instalado agora é o novo'
      Confere (-not (Test-Path ($ExeInstalado + '.antigo'))) 'não sobrou o programa antigo guardado'
      Confere ((HashDoArquivo "$Dados\token.dpapi") -eq $hashToken1) 'o token é o MESMO (o registro foi mantido, sem código novo)'
      Confere (ServicoRodando) 'o serviço voltou a rodar com o programa novo'
      $e = EsperarEstado { param($e) $e.ultimoBatimentoEm -and (([datetime]$e.ultimoBatimentoEm).ToLocalTime() -gt $antes) } 400
      Confere ($null -ne $e) 'depois de atualizar há um batimento ok (a máquina continua Online com o mesmo registro)'

      # (h) uma atualização que falha DEPOIS de trocar o programa volta atrás. Um terceiro programa "novo" (v3, 2 bytes a mais) tenta
      # gravar um endereço de servidor novo, mas a pasta de dados recusa novos arquivos por uma negação temporária (removida logo depois):
      # a troca já foi feita quando o erro vem, e o programa de antes (v2) tem que voltar e o serviço tem que rodar de novo.
      $v3 = Join-Path $Pasta 'agente-v3.exe'
      Copy-Item $exeNovo $v3 -Force
      $fs = [IO.File]::Open($v3, 'Append'); $fs.WriteByte(0); $fs.WriteByte(0); $fs.Close()
      $hashV3 = HashDoArquivo $v3
      Confere (($hashV3 -ne $hashV2) -and ($hashV3 -ne $hashExe1)) 'o terceiro programa de teste é diferente dos outros dois'
      $null = icacls $Dados /deny '*S-1-1-0:(WD)'
      try {
        $r = Rodar $v3 @('instalar', '--atualizar', '--servidor', ($Servidor -replace ':\d+$', ':9443'))
      } finally {
        $null = icacls $Dados /remove:d '*S-1-1-0'
      }
      Mostra 'atualizar que falha depois da troca' $r
      Confere ($r.Codigo -ne 0 -and $r.Saida -match 'deixado como estava') 'a atualização que falha diz que deixou o computador como estava'
      Confere ($r.Saida -match 'não foi possível gravar o endereço do servidor; o computador foi deixado como estava' -and $r.Saida -match 'informe este código à Cybertec: gravar_endereco-5') 'a mensagem da atualização que falha é em português simples e traz o código (gravar_endereco-5)'
      Confere ($r.Saida -notmatch 'ProgramData|Program Files|Arquivos de Programas|config\.json|[A-Z]:\\|Acesso negado|Access is denied|O sistema não pode|cannot find') 'a mensagem da atualização que falha não mostra caminho de arquivo nem frase do sistema'
      Confere ((Test-Path $logInst) -and ((Get-Content $logInst -Raw) -match 'config\.json\.tmp')) 'o detalhe técnico da atualização que falha (o caminho) foi para o registro do instalador'
      $conteudoLog = Get-Content $logInst -Raw
      $semEsquema = $Servidor -replace '^https://', ''
      Confere (($conteudoLog -notmatch [regex]::Escape($semEsquema)) -and ($conteudoLog -notmatch [regex]::Escape(($semEsquema -replace ':\d+$', ''))) -and ($conteudoLog -notmatch ($codigoFalso -replace '-', '')) -and ($conteudoLog -notmatch [regex]::Escape($env:COMPUTERNAME))) 'o registro do instalador não tem o endereço do servidor, o código de instalação nem o nome do computador'
      Confere ((HashDoArquivo $ExeInstalado) -eq $hashV2) 'o programa de antes (v2) voltou (mesmo hash), não ficou o v3'
      Confere (-not (Test-Path ($ExeInstalado + '.antigo'))) 'não sobrou arquivo guardado'
      Confere ((Get-Content "$Dados\config.json" -Raw) -match ':8443' -and (Get-Content "$Dados\config.json" -Raw) -notmatch ':9443') 'o endereço do servidor continua o de antes'
      Confere ((ServicoRodando) -and ((HashDoArquivo "$Dados\token.dpapi") -eq $hashToken1)) 'o serviço voltou a rodar e o token continua o mesmo'
      $e = EsperarEstado { param($e) $e.ultimoBatimentoEm -and (([datetime]$e.ultimoBatimentoEm).ToLocalTime() -gt (Get-Date).AddMinutes(-1)) } 400
      Confere ($null -ne $e) 'depois da falha e da volta atrás a máquina continua mandando batimentos'

      # (i) "do zero" sem a confirmação explícita: recusa
      $r = Rodar $exeNovo @('instalar', '--do-zero', '--servidor', $Servidor, '--codigo', $codigoFalso)
      Mostra 'do zero sem confirmar' $r
      Confere ($r.Codigo -ne 0 -and $r.Saida -match '--confirmo-apagar') '"do zero" sem --confirmo-apagar é recusado'
      Confere ((HashDoArquivo "$Dados\token.dpapi") -eq $hashToken1 -and (ServicoRodando)) 'a recusa não apagou o registro'
    }
    elseif ($Fase -eq 2) {
      $f = Ficha
      $r = Rodar $exeNovo @('instalar', '--do-zero', '--confirmo-apagar', '--servidor', $Servidor, '--codigo', $Codigo)
      Mostra 'do zero' $r
      Confere ($r.Codigo -eq 0 -and $r.Saida -match 'Pronto!') '"do zero" com confirmação e código novo terminou sem erro'
      Confere (ServicoRodando) 'o serviço está em execução'
      $hashToken2 = HashDoArquivo "$Dados\token.dpapi"
      Confere ($hashToken2 -ne $f.hashToken1) 'o token é OUTRO (o registro antigo foi apagado e a máquina se registrou de novo)'
      Confere ((HashDoArquivo $ExeInstalado) -eq (HashDoArquivo $exeNovo)) 'o programa instalado é o do instalador'
      $e = EsperarEstado { param($e) $e.inventario -and $e.inventario.ultimoResultado -in 'ok', 'ja_existia', 'igual' } 300
      Confere ($null -ne $e) 'o agente novo entregou o inventário'
      $f | Add-Member -NotePropertyName hashToken2 -NotePropertyValue $hashToken2 -Force
      GuardaFicha $f
    }
    elseif ($Fase -eq 3) {
      $f = Ficha
      # (a) desinstala (a pasta do programa sai na hora: quem roda é a cópia de C:\teste) e refaz pela conversa
      $r = Rodar $exeNovo @('remover')
      Mostra 'remover' $r
      Confere ($r.Codigo -eq 0 -and $r.Saida -match 'Programa apagado: sim') 'a desinstalação apagou tudo, inclusive a pasta do programa'
      Confere (SemNada) 'depois de desinstalar não sobrou nada'
      $r = RodarComEntrada $exeNovo @('instalar', '--perguntar') @($Servidor, $Codigo)
      Mostra 'conversa guiada' $r
      Confere ($r.Codigo -eq 0 -and $r.Saida -match 'Pronto!') 'a conversa guiada (endereço e código por entrada) instalou e registrou'
      Confere ($r.Saida -match 'Endereço do servidor' -and $r.Saida -match 'Código de instalação') 'a conversa perguntou o endereço e o código'
      Confere ($r.Saida -notmatch ($Codigo -replace '-', '') -and $r.Saida -notmatch $Codigo) 'a conversa não repete o código na tela'
      Confere ($r.Saida -notmatch '(?i)DPAPI|token|MoveFileEx|exit status|panic|SID ') 'a conversa não tem jargão'
      Confere (ServicoRodando) 'o serviço está em execução'
      $hashToken3 = HashDoArquivo "$Dados\token.dpapi"
      $e = EsperarEstado { param($e) $e.inventario -and $e.inventario.ultimoResultado -in 'ok', 'ja_existia', 'igual' } 300
      Confere ($null -ne $e) 'o agente entregou o inventário'
      # (b) pela conversa: instalação existente, opção 1 (atualizar) e Enter para manter o endereço
      $r = RodarComEntrada $exeNovo @('instalar', '--perguntar') @('1', '')
      Mostra 'conversa: atualizar' $r
      Confere ($r.Codigo -eq 0 -and $r.Saida -match 'continua assim') 'pela conversa, atualizar mantém o registro e não pede código'
      Confere ($r.Saida -notmatch 'Código de instalação:') 'a conversa de atualizar não perguntou o código'
      Confere ((HashDoArquivo "$Dados\token.dpapi") -eq $hashToken3 -and (ServicoRodando)) 'o token é o mesmo e o serviço roda'
      # (c) pela conversa: "do zero" sem digitar SIM cancela sem mudar nada
      $r = RodarComEntrada $exeNovo @('instalar', '--perguntar') @('2', 'nao')
      Mostra 'conversa: do zero sem SIM' $r
      Confere ($r.Saida -match 'digite SIM' -and $r.Saida -match 'nada foi alterado') 'a conversa pediu SIM e, sem ele, não alterou nada'
      Confere ((HashDoArquivo "$Dados\token.dpapi") -eq $hashToken3 -and (ServicoRodando)) 'o registro continua'
      Remove-Item -Force (Join-Path $Pasta 'agente-v2.exe'), (Join-Path $Pasta 'agente-v3.exe') -ErrorAction SilentlyContinue
    }
    else {
      # Fase 4 (código 4): "começar do zero" que falha no meio, e o caminho de volta que o guia ensina. O arquivo do token fica aberto
      # sem compartilhamento e a remoção não consegue apagá-lo. A mensagem NÃO pode prometer "deixado como estava" (o serviço antigo é
      # removido de propósito antes). O que sobra é medido e registrado como INFO; depois, o instalador roda de novo com o código novo
      # (é o que o guia manda fazer) e a máquina tem que voltar a funcionar, registrada de novo.
      $hashTokenAntes = HashDoArquivo "$Dados\token.dpapi"
      $trava = [IO.File]::Open("$Dados\token.dpapi", 'Open', 'Read', 'None')
      try {
        $r = Rodar $exeNovo @('instalar', '--do-zero', '--confirmo-apagar', '--servidor', $Servidor, '--codigo', $codigoFalso)
      } finally { $trava.Close() }
      Mostra 'do zero que falha' $r
      Confere ($r.Codigo -ne 0 -and $r.Saida -match 'começar do zero' -and $r.Saida -match 'pode já ter sido apagada' -and $r.Saida -match 'apagar_antigo') 'o "começar do zero" que falha avisa que a instalação antiga pode ter sido apagada e traz o código'
      Confere ($r.Saida -notmatch 'deixado como estava') 'o "começar do zero" que falha NÃO diz que o computador ficou como estava'
      Confere ($r.Saida -notmatch 'ProgramData|Program Files|Arquivos de Programas|[A-Z]:\\|Acesso negado|Access is denied|O sistema não pode|sharing violation|processo não pode acessar') 'a mensagem do "começar do zero" que falha não mostra caminho nem frase do sistema'
      Diz 'INFO' ('depois do "do zero" que falhou: serviço existe=' + [bool](Get-Service CybertecAgente -ErrorAction SilentlyContinue) + '; serviço rodando=' + (ServicoRodando) + '; token existe=' + (Test-Path "$Dados\token.dpapi") + '; token igual ao de antes=' + ((Test-Path "$Dados\token.dpapi") -and (HashDoArquivo "$Dados\token.dpapi") -eq $hashTokenAntes) + '; programa existe=' + (Test-Path $ExeInstalado))
      # O caminho de volta do guia: gerar um código novo e rodar o instalador de novo (aqui, o código desta fase).
      $r = Rodar $exeNovo @('instalar', '--servidor', $Servidor, '--codigo', $Codigo)
      Mostra 'depois da falha: instalar de novo' $r
      Confere ($r.Codigo -eq 0 -and $r.Saida -match 'Pronto!') 'depois do "começar do zero" que falhou, rodar o instalador de novo com um código novo instala e registra'
      Confere (ServicoRodando) 'o serviço está em execução de novo'
      Confere ((HashDoArquivo "$Dados\token.dpapi") -ne $hashTokenAntes) 'o token é outro (a máquina se registrou de novo)'
      $e = EsperarEstado { param($e) $e.inventario -and $e.inventario.ultimoResultado -in 'ok', 'ja_existia', 'igual' } 300
      Confere ($null -ne $e) 'o agente entregou o inventário depois da recuperação'
    }
  }

  11 {
    # Passo 11 (etapa 5, passo 6): a ATUALIZAÇÃO AUTOMÁTICA do agente. O computador host publica as versões (boas e ERRADAS DE
    # PROPÓSITO) no servidor de teste e escolhe qual é a estável; aqui dentro conferimos o que o agente e o atualizador fazem.
    # Fase 1: instala o agente 0.5.0 (compilado com a chave de TESTE), confere o segundo serviço e as permissões dele.
    # Fase 2 (-Cenario X): zera o estado de atualização, reinicia o agente e confere o que aconteceu com aquela versão.
    # Fase 3 (-Cenario X): o ATUALIZADOR é atacado direto: um administrador deixa uma oferta na pasta de preparo e liga o
    #   serviço dele, sem passar pelo agente. Ele tem que repetir as verificações e recusar.
    # Fase 4: um link no lugar do manifesto e uma oferta sem arquivo nenhum: o atualizador ignora os dois.
    # Fase 5: o instalador ("--atualizar") por cima de uma instalação sem o atualizador recria o serviço e mantém a configuração.
    # Fase 6: os testes dos pacotes de verificação rodando aqui como administrador (os que precisam criar links rodam de verdade).
    # Fase 9: a desinstalação remove os dois serviços.
    $prog = "$env:ProgramFiles\Cybertec\Agente"
    $preparo = Join-Path $Dados 'atualizacao'
    $exeBase = Join-Path $Pasta 'agente-atualizacao.exe'
    $exe06 = Join-Path $Pasta 'agente-0.6.0.exe'
    $cenarios = if (Test-Path (Join-Path $Pasta 'cenarios.json')) { Get-Content (Join-Path $Pasta 'cenarios.json') -Raw -Encoding UTF8 | ConvertFrom-Json } else { @() }
    function Mostra([string]$Rotulo, $r) { foreach ($l in ($r.Saida -split "`r?`n" | Where-Object { $_ })) { Diz 'INFO' ($Rotulo + ': ' + $l) } }
    function ServicoRodando([string]$Nome = 'CybertecAgente') { $s = Get-Service $Nome -ErrorAction SilentlyContinue; [bool]($s -and $s.Status -eq 'Running') }
    function GravarSemBom([string]$Caminho, [string]$Texto) { [IO.File]::WriteAllText($Caminho, $Texto, (New-Object Text.UTF8Encoding($false))) }
    function LerConfig { Get-Content "$Dados\config.json" -Raw -Encoding UTF8 | ConvertFrom-Json }
    # How many times the agent logged that it started the updater (the System log of this Windows does not record every
    # state change of a service, so the agent's own diary is the evidence).
    function IniciosRegistrados { @(Get-Content "$Dados\agente.log" -ErrorAction SilentlyContinue | Where-Object { $_ -match 'atualizacao_iniciada' }).Count }
    # Waits until the updater's result file was reported (the new or the returned agent reports it at its next heartbeat, at most
    # about 5 minutes later) and deleted.
    function EsperarRelato([int]$Segundos = 480) {
      $fim = (Get-Date).AddSeconds($Segundos)
      while ((Get-Date) -lt $fim -and (Test-Path (Join-Path $preparo 'resultado.json'))) { Start-Sleep -Seconds 5 }
      -not (Test-Path (Join-Path $preparo 'resultado.json'))
    }
    function PararAgenteAqui {
      Stop-Service CybertecAgente -Force -ErrorAction SilentlyContinue
      for ($i = 0; $i -lt 40 -and (ServicoRodando); $i++) { Start-Sleep -Milliseconds 500 }
    }
    # Zero the "update" part of the state, empty the staging folder (test harness only) and start the agent again.
    function ZerarAtualizacao {
      PararAgenteAqui
      if (Test-Path "$Dados\estado.json") {
        $e = Get-Content "$Dados\estado.json" -Raw -Encoding UTF8 | ConvertFrom-Json
        $e.PSObject.Properties.Remove('atualizacao')
        GravarSemBom "$Dados\estado.json" ($e | ConvertTo-Json -Depth 8)
      }
      if (Test-Path $preparo) { Get-ChildItem $preparo -Force -File | Remove-Item -Force -ErrorAction SilentlyContinue }
      Start-Service CybertecAgente
    }
    # A service that does its work and ends at once makes Start-Service complain ("failed to start") although it ran: the result
    # file and the program on disk are what is checked, not the answer of the start.
    function IniciarAtualizadorAqui {
      try { Start-Service CybertecAtualizador -ErrorAction Stop } catch { Diz 'INFO' ('Start-Service respondeu: ' + ($_.Exception.Message -replace '\s+', ' ')) }
    }
    function PreparoVazio { (-not (Test-Path $preparo)) -or (@(Get-ChildItem $preparo -Force -File | Where-Object { $_.Name -ne 'resultado.json' }).Count -eq 0) }
    function SobraDoAntigoAgendada {
      $v = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager' -Name PendingFileRenameOperations -ErrorAction SilentlyContinue).PendingFileRenameOperations
      [bool](($v | Where-Object { $_ -match 'agente\.exe\.antigo' }))
    }

    if ($Fase -eq 1) {
      Confere (Test-Path $exeBase) "agente-atualizacao.exe está em $exeBase"
      Confere (Test-Path $exe06) "agente-0.6.0.exe está em $exe06"
      Diz 'INFO' ('SHA-256 do agente-atualizacao.exe: ' + (HashDoArquivo $exeBase))
      Diz 'INFO' ('SHA-256 do agente-0.6.0.exe: ' + (HashDoArquivo $exe06))
      $r = Rodar $exeBase @('versao')
      Confere ($r.Saida -match '0\.5\.0' -and $r.Saida -match 'compilação de teste') 'o programa-base é a 0.5.0 e diz que é compilação de teste (aceita a chave de teste)'
      $r = Rodar (Join-Path $Pasta 'agente.exe') @('versao')
      Confere ($r.Saida -match '0\.5\.0' -and $r.Saida -notmatch 'teste') 'o agente.exe de produção NÃO tem a chave de teste'
      Confere (-not (Get-Service CybertecAgente -ErrorAction SilentlyContinue) -and -not (Get-Service CybertecAtualizador -ErrorAction SilentlyContinue)) 'ponto de partida: nenhum dos dois serviços'

      $r = Rodar $exeBase @('instalar', '--servidor', $Servidor, '--codigo', $Codigo)
      Mostra 'instalar' $r
      Confere ($r.Codigo -eq 0 -and $r.Saida -match 'Pronto!') 'a instalação com o programa-base terminou sem erro'
      Confere (ServicoRodando) 'o serviço do agente está em execução'

      # The second service: stopped, start on demand, LocalSystem, and only the AGENT may start it.
      $u = Get-CimInstance Win32_Service -Filter "Name='CybertecAtualizador'"
      Confere ($null -ne $u) 'o segundo serviço (CybertecAtualizador) foi criado'
      Confere ($u.StartMode -eq 'Manual' -and $u.State -eq 'Stopped') ('o atualizador fica PARADO e só liga sob demanda (modo ' + $u.StartMode + ', estado ' + $u.State + ')')
      Confere ($u.StartName -eq 'LocalSystem') ('o atualizador roda como LocalSystem (' + $u.StartName + ')')
      Confere ($u.PathName -match 'agente\.exe"? atualizador') ('o atualizador roda o mesmo agente.exe com o argumento "atualizador" (' + $u.PathName + ')')
      $sid = ((sc.exe showsid CybertecAgente) -join ' ') -replace '.*?(S-1-5-80(?:-\d+)+).*', '$1'
      Confere ($sid -match '^S-1-5-80(-\d+)+$') ('o SID do serviço do agente foi lido (' + $sid + ')')
      $sd = (sc.exe sdshow CybertecAtualizador) -join ''
      Diz 'INFO' ('permissões do atualizador (SDDL): ' + $sd)
      # The system writes the rights in its own order (LCRPRC) and adds an audit entry (S:) for Everyone: compare the SET of rights of
      # the agent entry and look at the permission part (D:) only.
      $dacl = ($sd -split 'S:')[0]
      $doAgente = [regex]::Match($dacl, '\(A;;([A-Z]+);;;' + [regex]::Escape($sid) + '\)')
      $direitos = if ($doAgente.Success) { @([regex]::Matches($doAgente.Groups[1].Value, '..') | ForEach-Object { $_.Value } | Sort-Object) } else { @() }
      Confere (($direitos -join ',') -eq 'LC,RC,RP') ('o SID do agente pode só iniciar o atualizador, perguntar o estado e ler as permissões (LC, RC, RP): ' + ($direitos -join ','))
      Confere ($dacl -notmatch ';;;(WD|BU|AU|IU|NU|LS|NS)\)') 'nenhum grupo amplo (todos, usuários, autenticados, interativos, rede, serviço local/de rede) tem acesso ao atualizador'
      Confere ($sd -match ';;;SY\)' -and $sd -match ';;;BA\)') 'SYSTEM e administradores têm acesso (para instalar e remover)'

      # The switch is off by default: turn it on, the way an administrator would.
      $c = LerConfig
      Confere (-not $c.atualizacaoAutomatica) 'a atualização automática vem DESLIGADA (config.json sem o interruptor)'
      PararAgenteAqui
      $c | Add-Member -NotePropertyName atualizacaoAutomatica -NotePropertyValue $true -Force
      GravarSemBom "$Dados\config.json" ($c | ConvertTo-Json)
      Start-Service CybertecAgente
      $e = EsperarEstado { param($e) $e.atualizacao -and $e.atualizacao.proximaConsultaEm } 180
      Confere ($null -ne $e) 'com o interruptor ligado e nenhuma versão estável, o agente perguntou e ouviu "nada a oferecer"'
      if ($e) { Diz 'INFO' ('próxima consulta marcada para ' + $e.atualizacao.proximaConsultaEm) }
      Confere (-not (Test-Path "$prog\agente.exe.novo") -and (PreparoVazio)) 'nada foi preparado e nada sobrou'
      Confere ((IniciosRegistrados) -eq 0) 'o agente não ligou o atualizador nenhuma vez'
    }
    elseif ($Fase -eq 2) {
      $hashAntes = HashDoArquivo $ExeInstalado
      $inicio = Get-Date
      $iniciosAntes = IniciosRegistrados
      ZerarAtualizacao
      Diz 'INFO' ("cenário '$Cenario': programa instalado antes = $hashAntes")
      switch ($Cenario) {
        'boa' {
          $alvo = HashDoArquivo $exe06
          $trocou = $false
          for ($i = 0; $i -lt 100 -and -not $trocou; $i++) { Start-Sleep -Seconds 3; $trocou = (HashDoArquivo $ExeInstalado) -eq $alvo }
          Confere $trocou 'o programa instalado virou a 0.6.0 (mesmo SHA-256 do arquivo publicado)'
          # The heartbeat has to come AFTER the new file was put in place (the moment it was created, not an arbitrary delay).
          $colocadoEm = (Get-Item $ExeInstalado).CreationTimeUtc
          $e = EsperarEstado { param($e) $e.ultimoBatimentoEm -and ([datetime]$e.ultimoBatimentoEm).ToUniversalTime() -gt $colocadoEm } 240
          Confere (ServicoRodando) 'o serviço do agente está em execução com o programa novo'
          Confere ($null -ne $e) 'o programa novo mandou batimento (depois de colocado no lugar)'
          $r = Rodar $ExeInstalado @('versao')
          Confere ($r.Saida -match '0\.6\.0') ('o programa instalado diz que é a 0.6.0: ' + $r.Saida.Trim())
          for ($i = 0; $i -lt 40 -and (ServicoRodando 'CybertecAtualizador'); $i++) { Start-Sleep -Seconds 3 }
          Confere (-not (ServicoRodando 'CybertecAtualizador')) 'o atualizador voltou a ficar parado'
          Confere ((IniciosRegistrados) -gt $iniciosAntes) 'o agente ligou o atualizador (registrado no diário do agente)'
          # The old program is the running image of the updater service: it cannot be deleted at once, so it is scheduled to be
          # deleted at the next restart (and the next run of the updater deletes it too).
          Confere ((-not (Test-Path "$ExeInstalado.antigo")) -or (SobraDoAntigoAgendada)) 'o programa antigo foi apagado, ou ficou agendado para ser apagado no próximo reinício'
          Diz 'INFO' ('programa antigo guardado: ' + (Test-Path "$ExeInstalado.antigo") + '; agendado para o reinício: ' + (SobraDoAntigoAgendada))
          Confere (EsperarRelato) 'o resultado "aplicada" foi relatado ao servidor (no batimento seguinte) e o arquivo apagado'
          Confere (PreparoVazio) 'a pasta de preparo ficou vazia'
        }
        { $_ -in 'antiga', 'outra_chave', 'arquivo_trocado', 'tamanho_diferente', 'manifesto_adulterado' } {
          $e = EsperarEstado { param($e) $e.atualizacao -and $e.atualizacao.proximaConsultaEm } 240
          Confere ($null -ne $e) 'o agente decidiu (consultou, conferiu e marcou a próxima consulta)'
          Start-Sleep -Seconds 5
          Confere ((HashDoArquivo $ExeInstalado) -eq $hashAntes) 'o programa instalado NÃO mudou'
          Confere (ServicoRodando) 'o serviço do agente continua em execução'
          Confere ((IniciosRegistrados) -eq $iniciosAntes) 'o atualizador NÃO foi ligado (o agente recusou antes)'
          Confere (-not (Test-Path "$prog\agente.exe.novo")) 'nenhum arquivo de preparo ficou na pasta do programa'
          Confere (PreparoVazio) 'nada ficou na pasta de preparo'
          if ($Cenario -eq 'antiga') {
            $log = Get-Content "$Dados\agente.log" -ErrorAction SilentlyContinue
            Confere ([bool]($log | Where-Object { $_ -match 'atualizacao_versao_nao_maior' })) 'o diário do agente diz que a versão oferecida não é maior (nunca volta atrás)'
          } else {
            $log = Get-Content "$Dados\agente.log" -ErrorAction SilentlyContinue
            Confere ([bool]($log | Where-Object { $_ -match 'atualizacao_recusada' })) 'o diário do agente registra a recusa (só o motivo, em código)'
            Confere (-not ($log | Where-Object { $_ -match 'C:\\' -and $_ -match 'atualizacao' })) 'o diário não tem caminho de arquivo nas linhas da atualização'
          }
        }
        'nao_inicia' {
          $voltou = $false
          for ($i = 0; $i -lt 120 -and -not $voltou; $i++) {
            Start-Sleep -Seconds 3
            $voltou = ((IniciosRegistrados) -gt $iniciosAntes) -and -not (ServicoRodando 'CybertecAtualizador') -and (ServicoRodando) -and ((HashDoArquivo $ExeInstalado) -eq $hashAntes)
          }
          Confere $voltou 'o programa que não inicia foi trocado e o antigo VOLTOU (mesmo SHA-256 de antes), com o serviço do agente rodando'
          Confere ((HashDoArquivo $ExeInstalado) -eq $hashAntes) 'o programa instalado é o de antes'
          $e = EsperarEstado { param($e) $e.ultimoBatimentoEm -and ([datetime]$e.ultimoBatimentoEm).ToUniversalTime() -gt (Get-Date).ToUniversalTime().AddSeconds(-330) } 240
          Confere ($null -ne $e) 'o agente antigo voltou a mandar batimento (nos últimos minutos)'
          Confere (EsperarRelato) 'o resultado "revertida" foi relatado ao servidor (no batimento seguinte) e o arquivo apagado'
          Confere (PreparoVazio) 'a pasta de preparo ficou vazia'
          Confere (-not (Test-Path "$ExeInstalado.novo") -and -not (Test-Path "$ExeInstalado.antigo")) 'nenhum arquivo .novo ou .antigo sobrou'
        }
        'pausada' {
          Start-Sleep -Seconds 60
          Confere ((HashDoArquivo $ExeInstalado) -eq $hashAntes) 'com a distribuição pausada o programa não mudou'
          $e = Estado
          Confere ($e.atualizacao -and $e.atualizacao.proximaConsultaEm) 'o agente perguntou e ouviu "nada a oferecer"'
          Confere (((IniciosRegistrados) -eq $iniciosAntes) -and (PreparoVazio)) 'o atualizador não ligou e nada foi preparado'
        }
        default { Diz 'FALHOU' "cenário desconhecido: $Cenario" }
      }
    }
    elseif ($Fase -eq 3) {
      # The updater is attacked directly: an administrator leaves an offer and starts the service, without the agent.
      $hashAntes = HashDoArquivo $ExeInstalado
      $c = $cenarios | Where-Object { $_.tipo -eq $Cenario } | Select-Object -First 1
      Confere ($null -ne $c) "o cenário '$Cenario' existe em cenarios.json"
      PararAgenteAqui
      New-Item -ItemType Directory -Force -Path $preparo | Out-Null
      Get-ChildItem $preparo -Force -File | Remove-Item -Force
      $arquivoDoCenario = Join-Path $Pasta $c.arquivo
      $conteudo = [IO.File]::ReadAllBytes($arquivoDoCenario)
      if ($Cenario -eq 'arquivo_trocado') { $conteudo[$conteudo.Length - 1] = $conteudo[$conteudo.Length - 1] -bxor 0xff }
      if ($Cenario -eq 'tamanho_diferente') { $conteudo = $conteudo + [Text.Encoding]::ASCII.GetBytes('mais') }
      [IO.File]::WriteAllBytes((Join-Path $preparo 'agente.novo'), $conteudo)
      [IO.File]::WriteAllText((Join-Path $preparo 'manifesto.json'), [string]$c.manifesto, (New-Object Text.UTF8Encoding($false)))
      [IO.File]::WriteAllText((Join-Path $preparo 'manifesto.sig'), [string]$c.assinatura, (New-Object Text.UTF8Encoding($false)))
      if ($Cenario -eq 'link') { Diz 'FALHOU' 'cenário link não usa esta fase' }
      Remove-Item (Join-Path $preparo 'resultado.json') -Force -ErrorAction SilentlyContinue
      $inicio = Get-Date
      IniciarAtualizadorAqui
      for ($i = 0; $i -lt 60 -and (ServicoRodando 'CybertecAtualizador'); $i++) { Start-Sleep -Seconds 2 }
      Confere (-not (ServicoRodando 'CybertecAtualizador')) 'o atualizador terminou sozinho'
      $res = if (Test-Path (Join-Path $preparo 'resultado.json')) { Get-Content (Join-Path $preparo 'resultado.json') -Raw | ConvertFrom-Json } else { $null }
      Diz 'INFO' ("resultado do atualizador para '$Cenario': " + $(if ($res) { $res.resultado + '/' + $res.motivo } else { 'nenhum' }))
      $esperado = switch ($Cenario) {
        'antiga' { 'versao_nao_maior' } 'outra_chave' { 'assinatura_invalida' } 'manifesto_adulterado' { 'assinatura_invalida' }
        'arquivo_trocado' { 'hash_diferente' } 'tamanho_diferente' { 'preparo_falhou' } 'boa' { 'versao_nao_maior' } default { '' }
      }
      Confere ($res -and $res.resultado -eq 'recusada' -and $res.motivo -eq $esperado) "o atualizador repetiu a verificação e recusou: recusada/$esperado"
      Confere ((HashDoArquivo $ExeInstalado) -eq $hashAntes) 'o programa instalado NÃO mudou'
      Confere (-not (Test-Path "$prog\agente.exe.novo") -and -not (Test-Path "$ExeInstalado.antigo")) 'nada sobrou na pasta do programa'
      Confere (PreparoVazio) 'a oferta foi consumida (a pasta de preparo ficou sem os arquivos dela)'
      Start-Service CybertecAgente
    }
    elseif ($Fase -eq 4) {
      # A link in the place of the manifest, and an offer with no files at all: both are ignored by the updater.
      $hashAntes = HashDoArquivo $ExeInstalado
      PararAgenteAqui
      New-Item -ItemType Directory -Force -Path $preparo | Out-Null
      Get-ChildItem $preparo -Force -File | Remove-Item -Force
      $c = $cenarios | Where-Object { $_.tipo -eq 'boa' } | Select-Object -First 1
      $fora = Join-Path $Pasta 'fora-do-preparo.json'
      [IO.File]::WriteAllText($fora, [string]$c.manifesto, (New-Object Text.UTF8Encoding($false)))
      $ligou = $true
      try { New-Item -ItemType SymbolicLink -Path (Join-Path $preparo 'manifesto.json') -Target $fora -ErrorAction Stop | Out-Null } catch { $ligou = $false }
      Confere $ligou 'o administrador da VM conseguiu criar o link no lugar do manifesto'
      [IO.File]::WriteAllText((Join-Path $preparo 'manifesto.sig'), [string]$c.assinatura, (New-Object Text.UTF8Encoding($false)))
      [IO.File]::WriteAllBytes((Join-Path $preparo 'agente.novo'), [IO.File]::ReadAllBytes($exe06))
      IniciarAtualizadorAqui
      for ($i = 0; $i -lt 60 -and (ServicoRodando 'CybertecAtualizador'); $i++) { Start-Sleep -Seconds 2 }
      Confere ((HashDoArquivo $ExeInstalado) -eq $hashAntes) 'com um link no lugar do manifesto o programa instalado NÃO mudou'
      Confere ((Get-Item (Join-Path $preparo 'manifesto.json') -Force).LinkType -eq 'SymbolicLink' -and (Test-Path $fora)) 'o atualizador não apagou o link nem o arquivo para onde ele aponta'
      Get-ChildItem $preparo -Force -File | Remove-Item -Force
      Remove-Item $fora -Force -ErrorAction SilentlyContinue
      # No offer at all: nothing happens and no result is written.
      IniciarAtualizadorAqui
      for ($i = 0; $i -lt 60 -and (ServicoRodando 'CybertecAtualizador'); $i++) { Start-Sleep -Seconds 2 }
      Confere ((HashDoArquivo $ExeInstalado) -eq $hashAntes -and -not (Test-Path (Join-Path $preparo 'resultado.json'))) 'sem oferta nenhuma o atualizador não faz nada e não deixa resultado'
      Start-Service CybertecAgente
    }
    elseif ($Fase -eq 5) {
      # An installation made before the updater existed: the installer in "--atualizar" mode creates the service and keeps the switch.
      PararAgenteAqui
      $null = sc.exe delete CybertecAtualizador
      for ($i = 0; $i -lt 20 -and (Get-Service CybertecAtualizador -ErrorAction SilentlyContinue); $i++) { Start-Sleep -Seconds 1 }
      Confere (-not (Get-Service CybertecAtualizador -ErrorAction SilentlyContinue)) 'ponto de partida: instalação sem o atualizador (removido à mão)'
      $r = Rodar $exeBase @('instalar', '--atualizar', '--servidor', $Servidor)
      Mostra 'atualizar' $r
      Confere ($r.Codigo -eq 0 -and $r.Saida -match 'continua assim|registro') 'o instalador atualizou por cima, mantendo o registro'
      Confere ($null -ne (Get-Service CybertecAtualizador -ErrorAction SilentlyContinue)) 'o instalador recriou o serviço do atualizador'
      $sid = ((sc.exe showsid CybertecAgente) -join ' ') -replace '.*?(S-1-5-80(?:-\d+)+).*', '$1'
      Confere (((((sc.exe sdshow CybertecAtualizador) -join '') -split 'S:')[0]) -match ('\(A;;(LCRPRC|RPLCRC|LCRCRP|RCLCRP|RPRCLC|RCRPLC);;;' + [regex]::Escape($sid) + '\)')) 'com as mesmas permissões de antes'
      Confere ((LerConfig).atualizacaoAutomatica -eq $true) 'o interruptor da atualização automática continua ligado no config.json'
      Confere (ServicoRodando) 'o serviço do agente está em execução'
    }
    elseif ($Fase -eq 9) {
      $r = Rodar $exeBase @('remover')
      Mostra 'remover' $r
      Confere ($r.Codigo -eq 0) 'a desinstalação terminou sem erro'
      Confere (-not (Get-Service CybertecAgente -ErrorAction SilentlyContinue)) 'o serviço do agente foi removido'
      Confere (-not (Get-Service CybertecAtualizador -ErrorAction SilentlyContinue)) 'o serviço do atualizador foi removido junto'
      Confere (-not (Test-Path $Dados)) 'a pasta de dados (e a de preparo) sumiu'
    }
    elseif ($Fase -eq 6) {
      # The tests of the verification and of the updater, here, as administrator (the ones that need to create links run for real).
      foreach ($t in 'atualizacao.test.exe', 'atualizador.test.exe') {
        $caminho = Join-Path $Pasta $t
        Confere (Test-Path $caminho) "$t está em $Pasta"
        # The verification test reads its files from ./testdata: run it from the folder that has them.
        $r = Rodar $caminho @('-test.v', '-test.count=1') @{} (Join-Path $Pasta 'atualizacao')
        $falhou = @($r.Saida -split "`r?`n" | Where-Object { $_ -match '^--- FAIL' }).Count
        $pulou = @($r.Saida -split "`r?`n" | Where-Object { $_ -match '^--- SKIP|--- SKIP' })
        $passou = @($r.Saida -split "`r?`n" | Where-Object { $_ -match '^--- PASS' }).Count
        Confere ($r.Codigo -eq 0 -and $falhou -eq 0) "$t como administrador: $passou passaram, $falhou falharam, $($pulou.Count) pulados"
        foreach ($p in $pulou) { Diz 'ALERTA' "$t pulou: $p" }
        if ($falhou -gt 0) { foreach ($l in ($r.Saida -split "`r?`n" | Where-Object { $_ -match 'FAIL|_test.go|erro|esperado' } | Select-Object -First 12)) { Diz 'INFO' ("$t -> " + $l) } }
      }
    }
    elseif ($Fase -eq 7) {
      # Diagnosis only (reads, changes nothing): what is in the staging folder, the log, the services and the service events.
      Diz 'INFO' ('arquivos de teste do pacote de verificação: ' + ((Get-ChildItem (Join-Path $Pasta 'atualizacao') -Recurse -Force -ErrorAction SilentlyContinue | ForEach-Object { $_.Name }) -join ', '))
      Diz 'INFO' ('pasta de preparo: ' + ((Get-ChildItem $preparo -Force -ErrorAction SilentlyContinue | ForEach-Object { $_.Name + '(' + $_.Length + ')' }) -join ', '))
      if (Test-Path (Join-Path $preparo 'resultado.json')) { Diz 'INFO' ('resultado.json: ' + (Get-Content (Join-Path $preparo 'resultado.json') -Raw)) }
      Diz 'INFO' ('serviços: ' + ((Get-Service Cybertec* | ForEach-Object { $_.Name + '=' + $_.Status }) -join ', '))
      Diz 'INFO' ('estado.json: ' + (Get-Content "$Dados\estado.json" -Raw -ErrorAction SilentlyContinue) -replace '\s+', ' ')
      foreach ($l in (Get-Content "$Dados\agente.log" -Tail 40 -ErrorAction SilentlyContinue)) { Diz 'INFO' ('log: ' + $l) }
      foreach ($e in (Get-WinEvent -FilterHashtable @{ LogName = 'System'; StartTime = (Get-Date).AddHours(-2) } -ErrorAction SilentlyContinue | Where-Object { $_.Message -match 'Cybertec' } | Select-Object -First 14)) {
        Diz 'INFO' ('evento ' + $e.Id + ' ' + $e.TimeCreated.ToString('s') + ': ' + ($e.Message -replace '\s+', ' '))
      }
    }
    else {
      Diz 'FALHOU' "fase desconhecida: $Fase"
    }
  }


  12 {
    # Passo 12 (etapa 5, passo 7): IMPLANTAÇÃO POR CÓDIGO DO CLIENTE. O código "IMPL-..." escolhe o cliente e a unidade; a máquina é
    # criada pelo servidor, com o nome do computador, e fica AGUARDANDO a aprovação da equipe.
    # Fase 1 (código A): código errado (o programa fica instalado, sem registro) e depois o código certo por "agente registrar".
    # Fase 2 (código A2, do mesmo cliente): "começar do zero" com o código no mesmo comando; o MESMO computador reaproveita a máquina.
    # Fase 3 (código B, de outro cliente, já sem vagas): registrar é recusado com a frase do limite e o registro existente fica intacto.
    $exeNovo = Join-Path $Pasta 'agente.exe'
    $fatos = Join-Path $Saida 'fatos-implantacao.json'
    function Mostra([string]$Rotulo, $r) { foreach ($l in ($r.Saida -split "`r?`n" | Where-Object { $_ })) { Diz 'INFO' ($Rotulo + ': ' + $l) } }
    function ServicoRodando { $s = Get-Service CybertecAgente -ErrorAction SilentlyContinue; [bool]($s -and $s.Status -eq 'Running') }
    function Ficha { if (Test-Path $fatos) { Get-Content $fatos -Raw | ConvertFrom-Json } else { [pscustomobject]@{} } }
    function GuardaFicha($f) { $f | ConvertTo-Json | Set-Content -Encoding UTF8 $fatos }
    $codigoErrado = 'IMPL-ABCD-EFGH-JKMN-PQRS'
    $codigoSemPrefixo = ($Codigo -replace '^IMPL-', '') -replace '-', ''

    if ($Fase -eq 1) {
      Confere (-not (Get-Service CybertecAgente -ErrorAction SilentlyContinue)) 'ponto de partida: nada do agente instalado'
      $r = Rodar $exeNovo @('instalar', '--servidor', $Servidor, '--codigo', $codigoErrado)
      Mostra 'código errado' $r
      Confere ($r.Codigo -ne 0 -and $r.Saida -match 'O código foi recusado') 'um código de implantação que não existe é recusado, em português'
      Confere ($r.Saida -notmatch 'ABCD-EFGH-JKMN-PQRS|ABCDEFGHJKMNPQRS') 'a saída não repete o código digitado'
      Confere (ServicoRodando) 'o programa ficou instalado e funcionando (só falta registrar)'
      Confere (-not (Test-Path "$Dados\token.dpapi")) 'a recusa não deixou token'

      $r = Rodar $ExeInstalado @('registrar', '--codigo', $Codigo)
      Mostra 'registrar' $r
      Confere ($r.Codigo -eq 0 -and $r.Saida -match 'aguarda a aprovação da equipe') 'o código certo cadastra a máquina e a tela diz que ela aguarda a aprovação da equipe'
      Confere ($r.Saida -notmatch $codigoSemPrefixo) 'a saída não repete o código de implantação'
      Confere (Test-Path "$Dados\token.dpapi") 'a máquina ficou registrada (há token)'
      $e = EsperarEstado { param($e) $e.registrado -eq $true -and $e.registro -and $e.registro.resultado -eq 'ok' } 60
      Confere ($null -ne $e -and $e.registro.pendente -eq $true) 'o estado do agente guarda que a máquina aguarda aprovação'
      $e = EsperarEstado { param($e) $e.inventario -and $e.inventario.ultimoResultado -eq 'ok' } 300
      Confere ($null -ne $e) 'mesmo pendente, o primeiro inventário foi entregue'
      $texto = (Get-Content "$Dados\estado.json" -Raw) + (Get-Content "$Dados\agente.log" -Raw -ErrorAction SilentlyContinue)
      Confere ($texto -notmatch $codigoSemPrefixo) 'nem o estado nem o diário do agente guardam o código'
      GuardaFicha ([pscustomobject]@{ nomeDoComputador = $env:COMPUTERNAME; tokenHash = (HashDoArquivo "$Dados\token.dpapi") })
    }
    elseif ($Fase -eq 2) {
      $f = Ficha
      $r = Rodar $exeNovo @('instalar', '--do-zero', '--confirmo-apagar', '--servidor', $Servidor, '--codigo', $Codigo)
      Mostra 'do zero com código' $r
      Confere ($r.Codigo -eq 0 -and $r.Saida -match 'aguardando a aprovação da equipe') 'começar do zero com o código no mesmo comando instala, registra e diz que aguarda a aprovação'
      Confere (ServicoRodando) 'o serviço está em execução'
      Confere ((HashDoArquivo "$Dados\token.dpapi") -ne $f.tokenHash) 'o registro é novo (o token mudou)'
      $e = EsperarEstado { param($e) $e.inventario -and $e.inventario.ultimoResultado -in 'ok', 'ja_existia', 'igual' } 300
      Confere ($null -ne $e) 'o agente novo conversa com o servidor (inventário entregue ou igual ao anterior)'
      $f.tokenHash = HashDoArquivo "$Dados\token.dpapi"
      GuardaFicha $f
    }
    elseif ($Fase -eq 3) {
      $antes = HashDoArquivo "$Dados\token.dpapi"
      $r = Rodar $ExeInstalado @('registrar', '--codigo', $Codigo)
      Mostra 'registrar sem vaga' $r
      Confere ($r.Codigo -ne 0 -and $r.Saida -match 'já cadastrou todas as máquinas que podia') 'um código que já usou todas as vagas é recusado com a frase do limite'
      Confere ((HashDoArquivo "$Dados\token.dpapi") -eq $antes) 'o registro existente ficou intacto (o token não mudou)'
      Confere (ServicoRodando) 'o serviço continua em execução'
      $depois = Get-Date
      $e = EsperarEstado { param($e) $e.ultimoBatimentoEm -and (([datetime]$e.ultimoBatimentoEm).ToLocalTime() -gt $depois) } 420
      Confere ($null -ne $e) 'o agente segue mandando batimento com o registro que já tinha'
    }
    else {
      Diz 'FALHOU' "fase desconhecida: $Fase"
    }
  }
}

Diz 'INFO' 'fim do passo'
Salvar
