<#
  Monta o kit de teste da máquina virtual em apps\agente\dist\kit-vm (no computador HOST, sem administrador):
    agente.exe          o programa de produção (o mesmo binário que vai a campo; sem nenhuma opção de teste)
    segredo.test.exe    testes de DPAPI com dois usuários (go test -c)
    proxytls.exe        HTTPS de teste na frente da API de desenvolvimento (ferramenta, não vai a campo)
    roteiro-vm.ps1, passo5-usuario-comum.ps1, roteiro-copia.ps1, LEIA-ME.md
    agente-atualizacao.exe, agente-0.6.0.exe, agente-0.4.0.exe, lixo.exe, atualizacao.test.exe, atualizador.test.exe
                        só quando existe a chave de teste da atualização (dist\chave-teste-atualizacao\publica.b64): os programas do
                        passo 11 (atualização automática), compilados com essa chave de teste e com versões diferentes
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
  # Passo 11 (atualização automática): programas com a chave de TESTE da atualização (feita pelo vm-atualizacao.ts; a chave
  # privada fica em dist\, fora do repositório). O agente.exe acima NÃO leva essa chave: é o de produção.
  $chave = Join-Path $modulo 'dist\chave-teste-atualizacao\publica.b64'
  if (Test-Path $chave) {
    $publica = (Get-Content $chave -Raw).Trim()
    $comChave = "cybertec/agente/internal/atualizacao.chavesDeTeste=$publica"
    foreach ($v in @(@('agente-atualizacao.exe', '0.5.0'), @('agente-0.6.0.exe', '0.6.0'), @('agente-0.4.0.exe', '0.4.0'))) {
      & $Go build -trimpath -buildvcs=false -ldflags "-s -w -X $comChave -X cybertec/agente/internal/versao.Atual=$($v[1])" -o (Join-Path $kit $v[0]) ./cmd/agente
      if ($LASTEXITCODE) { throw "falhou ao montar $($v[0])" }
    }
    # Not a program at all: signed correctly in the test, it must be swapped in, fail to start and be put back.
    Set-Content -Path (Join-Path $kit 'lixo.exe') -Value ('isto nao e um programa ' * 40) -Encoding ASCII
    & $Go test -c -trimpath -o (Join-Path $kit 'atualizacao.test.exe') ./internal/atualizacao
    if ($LASTEXITCODE) { throw 'falhou ao montar o teste do pacote atualizacao' }
    & $Go test -c -trimpath -o (Join-Path $kit 'atualizador.test.exe') ./internal/atualizador
    if ($LASTEXITCODE) { throw 'falhou ao montar o teste do pacote atualizador' }
    # The verification test reads a release made by the TypeScript tool (testdata): it travels with the test program.
    Remove-Item (Join-Path $kit 'atualizacao-testdata') -Recurse -Force -ErrorAction SilentlyContinue
    Copy-Item (Join-Path $modulo 'internal\atualizacao\testdata') (Join-Path $kit 'atualizacao-testdata') -Recurse -Force
  }
} finally { Pop-Location }
foreach ($f in 'roteiro-vm.ps1', 'passo5-usuario-comum.ps1', 'roteiro-copia.ps1', 'LEIA-ME.md') { Copy-Item (Join-Path $PSScriptRoot $f) $kit -Force }
Get-ChildItem $kit -File | Where-Object { $_.Name -ne 'SHA256.txt' } | ForEach-Object {
  '{0}  {1}' -f (Get-FileHash -Algorithm SHA256 $_.FullName).Hash.ToLower(), $_.Name
} | Set-Content -Encoding ASCII (Join-Path $kit 'SHA256.txt')
Get-Content (Join-Path $kit 'SHA256.txt')
Write-Host "`nKit pronto em $kit"
