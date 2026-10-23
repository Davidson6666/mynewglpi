<#
  Passo 6a na segunda máquina (agente-teste-copia, SEM agente instalado): mostra que o arquivo do token
  copiado da primeira máquina não serve para nada aqui. Como administrador:
    .\roteiro-copia.ps1            # precisa de C:\teste\token-copiado.dpapi e C:\teste\segredo.test.exe
#>
param([string]$Pasta = 'C:\teste')
$ErrorActionPreference = 'Stop'
$Linhas = New-Object System.Collections.Generic.List[string]
function Linha([string]$S, [string]$T) { $l = "{0,-7} {1}" -f $S, $T; Write-Host $l; $script:Linhas.Add($l) }
$v = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion'
Linha 'INFO' ("{0} | {1} {2} (build {3}.{4}) | {5}" -f $env:COMPUTERNAME, $v.ProductName, $v.DisplayVersion, $v.CurrentBuildNumber, $v.UBR, (Get-Date -Format 's'))
$token = Join-Path $Pasta 'token-copiado.dpapi'
$teste = Join-Path $Pasta 'segredo.test.exe'
if (-not ((Test-Path $token) -and (Test-Path $teste))) { Linha 'FALHOU' 'faltam token-copiado.dpapi ou segredo.test.exe em C:\teste'; return }
Linha 'INFO' ("agente instalado nesta máquina? " + [bool](Get-Service CybertecAgente -ErrorAction SilentlyContinue))

$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $teste
$psi.Arguments = '-test.run TestDPAPIOutroUsuarioNaoDecifra -test.v'
$psi.UseShellExecute = $false
$psi.RedirectStandardOutput = $true
$psi.RedirectStandardError = $true
$psi.StandardOutputEncoding = [Text.Encoding]::UTF8
$psi.StandardErrorEncoding = [Text.Encoding]::UTF8
$psi.EnvironmentVariables['AGENTE_DPAPI_ENTRADA'] = $token
$p = [System.Diagnostics.Process]::Start($psi)
$saida = $p.StandardOutput.ReadToEnd() + $p.StandardError.ReadToEnd()
$p.WaitForExit()
if (($saida -match 'PASS: TestDPAPIOutroUsuarioNaoDecifra') -and ($saida -notmatch 'SKIP')) {
  Linha 'PASSOU' 'o token copiado NÃO pode ser decifrado em outra máquina (DPAPI prende o token à máquina e à conta)'
} else { Linha 'FALHOU' ($saida.Trim() -replace "`r?`n", ' | ') }
Linha 'INFO' 'Como o token não abre aqui, esta máquina nunca chega a falar com o servidor com ele. A reação do servidor a um token que aparece em outra máquina (401 e revogação) é provada no passo 6b.'
New-Item -ItemType Directory -Force -Path (Join-Path $Pasta 'resultados') | Out-Null
$Linhas | Set-Content -Encoding UTF8 (Join-Path $Pasta 'resultados\passo-6a-copia.txt')
