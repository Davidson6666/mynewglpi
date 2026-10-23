<#
  Passo 5, parte do USUÁRIO COMUM (usuario-comum, usuário padrão, sem administrador).
  Rode logado como usuario-comum, em um PowerShell normal (não elevado). Nada aqui precisa de senha de administrador.
    .\passo5-usuario-comum.ps1
#>
param([string]$Pasta = 'C:\teste')
$Dados = "$env:ProgramData\Cybertec\Agente"
$Linhas = New-Object System.Collections.Generic.List[string]
function Linha([string]$S, [string]$T) { $l = "{0,-7} {1}" -f $S, $T; Write-Host $l; $script:Linhas.Add($l) }
function Nega([scriptblock]$Acao, [string]$Texto) {
  try { & $Acao | Out-Null; Linha 'FALHOU' "$Texto (a ação FUNCIONOU, devia ser negada)" }
  catch {
    if ($_.Exception -is [System.UnauthorizedAccessException] -or $_.Exception.Message -match 'negado|denied|Access|autoriz|permiss') { Linha 'PASSOU' "$Texto -> negado" }
    else { Linha 'PASSOU' "$Texto -> falhou ($($_.Exception.GetType().Name): $($_.Exception.Message))" }
  }
}
$eu = [Security.Principal.WindowsIdentity]::GetCurrent()
$admin = ([Security.Principal.WindowsPrincipal]$eu).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
Linha 'INFO' ("usuário {0}, administrador: {1}" -f $eu.Name, $admin)
if ($admin) { Linha 'FALHOU' 'rode como usuário comum, sem elevação'; return }

Nega { Get-ChildItem $Dados -ErrorAction Stop } 'listar a pasta de dados do agente'
Nega { Get-Content "$Dados\token.dpapi" -ErrorAction Stop } 'ler o arquivo do token'
Nega { Get-Content "$Dados\estado.json" -ErrorAction Stop } 'ler o estado do agente'
Nega { Get-Content "$Dados\agente.log" -ErrorAction Stop } 'ler o log do agente'
Nega { Set-Content "$Dados\config.json" -Value '{"servidor":"https://exemplo.com"}' -ErrorAction Stop } 'trocar o endereço do servidor (config.json)'
Nega { Set-Content "$Dados\token.dpapi" -Value 'x' -ErrorAction Stop } 'gravar um token falso'
Nega { Set-Content "$env:ProgramFiles\Cybertec\Agente\agente.exe" -Value 'x' -ErrorAction Stop } 'trocar o programa do agente'
Nega { New-Item "$env:ProgramFiles\Cybertec\Agente\outro.exe" -ItemType File -ErrorAction Stop } 'criar arquivo na pasta do programa'
Nega { Stop-Service CybertecAgente -ErrorAction Stop } 'parar o serviço'
Nega { Set-Service CybertecAgente -StartupType Disabled -ErrorAction Stop } 'desativar o serviço'

# O usuário comum PODE rodar o programa (a pasta tem leitura e execução), mas ele não lê os dados.
$st = & "$env:ProgramFiles\Cybertec\Agente\agente.exe" status 2>&1 | Out-String
Linha 'INFO' ("agente status como usuário comum: " + ($st.Trim() -replace "`r?`n", ' | '))
if ($st -match 'Último batimento|Situação do agente: (ativo|parado|aguardando)') { Linha 'FALHOU' 'o usuário comum conseguiu ler o estado do agente' } else { Linha 'PASSOU' 'o usuário comum não lê o estado do agente' }

# DPAPI: o blob foi criado pelo administrador; este usuário não pode decifrar.
$blob = Join-Path $Pasta 'blob-do-admin.bin'
if ((Test-Path $blob) -and (Test-Path (Join-Path $Pasta 'segredo.test.exe'))) {
  $env:AGENTE_DPAPI_ENTRADA = $blob
  $argumentos = @('-test.run', 'TestDPAPIOutroUsuarioNaoDecifra', '-test.v')
  $r = & (Join-Path $Pasta 'segredo.test.exe') @argumentos 2>&1 | Out-String
  Remove-Item Env:\AGENTE_DPAPI_ENTRADA
  if (($r -match 'PASS: TestDPAPIOutroUsuarioNaoDecifra') -and ($r -notmatch 'SKIP')) { Linha 'PASSOU' 'DPAPI: outro usuário do Windows NÃO decifra um blob protegido pelo administrador' }
  else { Linha 'FALHOU' ("DPAPI: " + ($r.Trim() -replace "`r?`n", ' | ')) }
} else { Linha 'FALHOU' 'faltam blob-do-admin.bin ou segredo.test.exe em C:\teste (rode o passo 5 do roteiro como administrador antes)' }

$saida = Join-Path $Pasta 'resultados'
New-Item -ItemType Directory -Force -Path $saida -ErrorAction SilentlyContinue | Out-Null
try { $Linhas | Set-Content -Encoding UTF8 (Join-Path $saida 'passo-5-usuario-comum.txt') } catch { Linha 'INFO' 'não consegui gravar o arquivo de resultado (copie a saída da tela)' }
