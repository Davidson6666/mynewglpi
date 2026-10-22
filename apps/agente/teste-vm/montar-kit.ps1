<#
  Monta o kit de teste da máquina virtual em apps\agente\dist\kit-vm (no computador HOST, sem administrador):
    agente.exe          o programa de produção (o mesmo binário que vai a campo; sem nenhuma opção de teste)
    segredo.test.exe    testes de DPAPI com dois usuários (go test -c)
    proxytls.exe        HTTPS de teste na frente da API de desenvolvimento (ferramenta, não vai a campo)
    roteiro-vm.ps1, passo5-usuario-comum.ps1, roteiro-copia.ps1, LEIA-ME.md
    SHA256.txt          a soma de cada arquivo (o relatório do teste cita a do agente.exe)
  Uso:  .\montar-kit.ps1 [-Go C:\Users\david\ferramentas\go1.27.3\go\bin\go.exe]
#>
param([string]$Go = "$env:USERPROFILE\ferramentas\go1.27.3\go\bin\go.exe")
$ErrorActionPreference = 'Stop'
$modulo = Split-Path $PSScriptRoot -Parent
$kit = Join-Path $modulo 'dist\kit-vm'
New-Item -ItemType Directory -Force -Path $kit | Out-Null
$env:GOTOOLCHAIN = 'local'; $env:CGO_ENABLED = '0'; $env:GOOS = 'windows'; $env:GOARCH = 'amd64'
Push-Location $modulo
try {
  & $Go version
  & $Go build -trimpath -buildvcs=false -ldflags '-s -w' -o (Join-Path $kit 'agente.exe') ./cmd/agente
  if ($LASTEXITCODE) { throw 'falhou ao montar o agente' }
  & $Go test -c -trimpath -o (Join-Path $kit 'segredo.test.exe') ./internal/segredo
  if ($LASTEXITCODE) { throw 'falhou ao montar o teste de DPAPI' }
  & $Go build -trimpath -buildvcs=false -ldflags '-s -w' -o (Join-Path $kit 'proxytls.exe') ./ferramentas/proxytls
  if ($LASTEXITCODE) { throw 'falhou ao montar o proxy de teste' }
} finally { Pop-Location }
foreach ($f in 'roteiro-vm.ps1', 'passo5-usuario-comum.ps1', 'roteiro-copia.ps1', 'LEIA-ME.md') { Copy-Item (Join-Path $PSScriptRoot $f) $kit -Force }
Get-ChildItem $kit -File | Where-Object { $_.Name -ne 'SHA256.txt' } | ForEach-Object {
  '{0}  {1}' -f (Get-FileHash -Algorithm SHA256 $_.FullName).Hash.ToLower(), $_.Name
} | Set-Content -Encoding ASCII (Join-Path $kit 'SHA256.txt')
Get-Content (Join-Path $kit 'SHA256.txt')
Write-Host "`nKit pronto em $kit"
