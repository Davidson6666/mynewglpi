# Instalação do agente Cybertec nesta máquina (feita pelo INSTALAR.bat), apontando para o SERVIDOR DE VERDADE (servidor da loja).
# Faz, na ordem: confere o arquivo, confere que o servidor responde, pede o código, instala o agente e mostra a situação.
# O certificado do servidor é de verdade: não instala autoridade nenhuma nesta máquina.
# -Silencioso: roda sem perguntas (a ferramenta do instalador de rede chama assim). Pede o código pela variável de ambiente
# CYBERTEC_CODIGO, que é apagada logo depois de lida, e não pela linha de comando (ela fica visível para outros processos).
# -LigarAcoes: no modo silencioso, liga as ações remotas nesta máquina (sem isso fica desligado). -SemAtalho: não cria o atalho "Abrir chamado".
# ATUALIZAR-RAPIDO.bat usa -Silencioso -SemAtalho em máquina que já tem o agente: um clique, sem perguntas.
param([switch]$SoVerificar, [switch]$Silencioso, [switch]$LigarAcoes, [switch]$SemAtalho)

$ErrorActionPreference = 'Stop'
$Servidor = 'https://chamados.cybertecinformatica.com.br'
$SomaEsperada = '0535c52c9959e4f3fd2e6e30ec436ada8329078b6a280a7153b163e37b399772'
$Pasta = $PSScriptRoot

function Titulo($t) { Write-Host ''; Write-Host "== $t" -ForegroundColor Cyan }
function Ok($t) { Write-Host "   OK  $t" -ForegroundColor Green }
function Parar($t) {
  Write-Host ''
  Write-Host "   PAROU: $t" -ForegroundColor Red
  Write-Host '   Nada foi instalado depois deste ponto. Anote a mensagem acima e avise o David.' -ForegroundColor Yellow
  exit 1
}

Write-Host ''
Write-Host '   Instalação do agente Cybertec' -ForegroundColor White
Write-Host "   Servidor: $Servidor"
if ($SoVerificar) { Write-Host '   (modo de conferência: não instala nada)' -ForegroundColor Yellow }

# 1. O arquivo é o certo?
Titulo '1/4  Conferindo o arquivo do agente'
$exe = Join-Path $Pasta 'agente.exe'
if (-not (Test-Path $exe)) { Parar 'não achei o agente.exe ao lado deste arquivo.' }
$soma = (Get-FileHash $exe -Algorithm SHA256).Hash.ToLower()
if ($soma -ne $SomaEsperada) {
  Parar "a soma de conferência do agente.exe não bate. Esperada $SomaEsperada, encontrada $soma. Não instale este arquivo."
}
Ok 'agente.exe é o mesmo que foi preparado (soma de conferência igual).'

# 2. Já existe agente instalado?
Titulo '2/4  Vendo se já existe um agente nesta máquina'
$atualizando = [bool](Get-Service CybertecAgente -ErrorAction SilentlyContinue)
if ($atualizando) {
  Write-Host '   Já existe um agente instalado nesta máquina.' -ForegroundColor Yellow
  Write-Host '   Vou ATUALIZAR o programa e MANTER o cadastro desta máquina (nada é apagado, não precisa de código).'
  Write-Host '   Se você quer apagar tudo e cadastrar de novo, rode primeiro o REMOVER.bat.'
} else {
  Ok 'nenhum agente instalado.'
}

# 3. A máquina alcança o servidor?
Titulo '3/4  Conferindo se esta máquina alcança o servidor'
$u = [uri]$Servidor
$t = Test-NetConnection -ComputerName $u.Host -Port $u.Port -WarningAction SilentlyContinue
if (-not $t.TcpTestSucceeded) {
  Parar "não consegui falar com $($u.Host) na porta $($u.Port). Confira que esta máquina está com internet (abra https://chamados.cybertecinformatica.com.br no navegador). Se o navegador abre e aqui não, avise o David."
}
Ok "o servidor responde em $($u.Host):$($u.Port)."

if ($SoVerificar) {
  Write-Host ''
  Write-Host '   Conferência terminada: está tudo certo para instalar.' -ForegroundColor Green
  exit 0
}

# 5. Instalar
Titulo '4/4  Instalando o agente'
if (-not $atualizando) {
  if ($Silencioso) {
    $codigo = $env:CYBERTEC_CODIGO
    Remove-Item Env:\CYBERTEC_CODIGO -ErrorAction SilentlyContinue
    if (-not $codigo) { Parar 'modo silencioso sem o código (variável CYBERTEC_CODIGO vazia).' }
  } else {
  Write-Host '   Há dois tipos de código:'
  Write-Host '     - IMPL-XXXX-XXXX-XXXX-XXXX: na página do CLIENTE, botão "Gerar código de implantação". A máquina se cadastra sozinha nesse cliente.'
  Write-Host '     - 16 letras e números: na FICHA de uma máquina já cadastrada, botão "Gerar código de instalação".'
  $codigo = Read-Host '   Digite o código'
  if (-not $codigo) { Parar 'nenhum código digitado.' }
  }
  # Only the machine that registers itself by customer code (IMPL-...) waits for approval, and only then is it asked who uses it.
  $implantacao = [bool]($codigo -match '^\s*[iI][mM][pP][lL]')
}

# The program is copied out of the pendrive first, so the installation does not depend on it staying plugged in.
$copia = Join-Path $env:TEMP 'agente-loja-instalacao'
New-Item -ItemType Directory -Force -Path $copia | Out-Null
Copy-Item $exe (Join-Path $copia 'agente.exe') -Force
if ($atualizando) {
  $r = & (Join-Path $copia 'agente.exe') instalar --atualizar --servidor $Servidor 2>&1
} else {
  $r = & (Join-Path $copia 'agente.exe') instalar --servidor $Servidor --codigo $codigo 2>&1
}
$r | ForEach-Object { Write-Host "   $_" }
$saiu = $LASTEXITCODE
$codigo = $null
if ($saiu -ne 0) {
  Write-Host ''
  Write-Host '   A instalação não terminou. Se a mensagem acima mostra um "código" no fim (algo como gravar_endereco-5),' -ForegroundColor Yellow
  Write-Host '   anote-o e avise o David. Se disse que o código foi recusado, confira se digitou certo ou gere outro e rode este arquivo de novo.' -ForegroundColor Yellow
  exit 1
}

$exeInstalado = 'C:\Program Files\Cybertec\Agente\agente.exe'
if ($implantacao -and -not $Silencioso) {
  Titulo 'Quem usa este computador'
  Write-Host '   Escreva o nome completo de cada pessoa que usa este computador (até 5). Só Enter para pular.'
  Write-Host '   O sistema usa isso para mostrar a cada pessoa os computadores dela primeiro e avisar quando ela abrir um chamado em outro.'
  Write-Host '   Com o e-mail, a equipe cria o acesso dela ao portal com um clique, na ficha da máquina. Nada é enviado a esse e-mail pelo instalador.'
  $lista = @()
  while ($lista.Count -lt 5) {
    $nome = (Read-Host "   Nome completo da pessoa $($lista.Count + 1) (só Enter para terminar)") -replace '\|', ''
    if (-not $nome.Trim()) { break }
    $setor = (Read-Host '   Setor dela (Enter se não souber)') -replace '\|', ''
    $email = (Read-Host '   E-mail dela (Enter se não souber; serve para criar o acesso dela ao portal)') -replace '\|', ''
    $lista += ($nome.Trim() + '|' + $setor.Trim() + '|' + $email.Trim())
  }
  if ($lista.Count -gt 0) {
    $argsPessoas = @('pessoas', 'informar')
    foreach ($p in $lista) { $argsPessoas += @('--pessoa', $p) }
    & $exeInstalado @argsPessoas 2>&1 | ForEach-Object { Write-Host "   $_" }
  } else {
    Write-Host '   Pulei. A equipe pode escrever depois, na ficha da máquina.'
  }
}

Titulo 'Ações remotas'
Write-Host '   O agente 0.10.0 sabe fazer ações de suporte (impressora, rede, arquivos temporários, reiniciar), mas só se você ligar aqui E o cliente'
Write-Host '   estiver com as ações ligadas no sistema (página do cliente, aba Implantação). Nada é ligado sem você responder.'
$resp = if ($Silencioso) { if ($LigarAcoes) { 'S' } else { '' } } else { Read-Host '   Ligar as ações remotas NESTA máquina? (S para ligar, só Enter para deixar desligado)' }
if ($resp -match '^[sS]') {
  & $exeInstalado acoes-remotas ligar 2>&1 | ForEach-Object { Write-Host "   $_" }
} else {
  Write-Host '   Deixei desligado. Para ligar depois: agente.exe acoes-remotas ligar (como administrador).'
}

Titulo 'Atalho "Abrir chamado" na área de trabalho'
Write-Host '   O atalho abre o portal DESTE computador, sem senha e sem conta: a pessoa escolhe o próprio nome, escreve o problema e envia.'
Write-Host '   Ele só funciona depois que a equipe aprovar esta máquina no sistema (página do cliente, "Máquinas aguardando aprovação").'
$criarAtalho = if ($Silencioso) { if ($SemAtalho) { 'N' } else { '' } } else { Read-Host '   Criar o atalho agora? (Enter para criar, N para pular)' }
if ($criarAtalho -notmatch '^[nN]') {
  & $exeInstalado atalho criar 2>&1 | ForEach-Object { Write-Host "   $_" }
} else {
  Write-Host '   Pulei. Para criar depois: agente.exe atalho criar (como administrador).'
}

Titulo 'Situação do agente'
& 'C:\Program Files\Cybertec\Agente\agente.exe' status 2>&1 | ForEach-Object { Write-Host "   $_" }
Write-Host ''
Write-Host '   Pronto. Com o código IMPL, a máquina aparece em "Máquinas aguardando aprovação" na página do cliente:' -ForegroundColor Green
Write-Host '   confira o nome e clique em Aprovar. Com o código de 16 letras, ela aparece como Online na ficha em instantes.' -ForegroundColor Green
Write-Host '   O inventário aparece em "Ver inventário" depois de alguns minutos.' -ForegroundColor Green

# Lista de máquinas feitas, no próprio pendrive (a pasta deste arquivo): uma linha por instalação, para ninguém perder a conta.
try {
  $linhaRegistro = '{0};{1};{2}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm'), $env:COMPUTERNAME, $(if ($atualizando) { 'atualizada' } else { 'instalada' })
  Add-Content -Path (Join-Path $Pasta 'registro-instalacoes.csv') -Value $linhaRegistro -Encoding UTF8 -ErrorAction Stop
} catch { }
Write-Host ''
Write-Host ('   ====  PRONTO: ' + $env:COMPUTERNAME + ' (' + $(if ($atualizando) { 'atualizada' } else { 'instalada' }) + ')  ====') -ForegroundColor Green
Write-Host '   Confira no sistema: a máquina aparece ONLINE com a versão 0.28.3 em até 3 minutos. Se o Windows Defender reclamou, anote o nome do alerta.' -ForegroundColor Green
