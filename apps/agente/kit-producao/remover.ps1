# Remove o que o INSTALAR.bat colocou nesta máquina (feito pelo REMOVER.bat). Pergunta antes de cada coisa.
$ErrorActionPreference = 'Stop'
$Pasta = $PSScriptRoot

function Pergunta($texto) { (Read-Host "   $texto (S para sim, qualquer outra tecla para não)") -match '^[sS]' }

Write-Host ''
Write-Host '   Remoção do agente Cybertec' -ForegroundColor White

if (Get-Service CybertecAgente -ErrorAction SilentlyContinue) {
  if (Pergunta 'Remover o agente desta máquina (para o serviço e apaga os dados dele)?') {
    # Run the program from outside its own folder, so that the program folder can be erased at once.
    $copia = Join-Path $env:TEMP 'agente-loja-remocao'
    New-Item -ItemType Directory -Force -Path $copia | Out-Null
    Copy-Item (Join-Path $Pasta 'agente.exe') (Join-Path $copia 'agente.exe') -Force
    & (Join-Path $copia 'agente.exe') remover 2>&1 | ForEach-Object { Write-Host "   $_" }
  }
} else {
  Write-Host '   Não há agente instalado nesta máquina.'
}

Write-Host ''
Write-Host '   Pronto.' -ForegroundColor Green
