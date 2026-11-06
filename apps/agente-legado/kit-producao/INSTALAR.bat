@echo off
rem Instalacao do agente Cybertec para Windows antigo (Windows 7 SP1 e Server 2008 R2). Modelo: o kit de verdade e feito por
rem scripts/montar-kit-legado.mjs, que preenche as tres marcas entre @@ (as somas de conferencia dos dois programas e o endereco do servidor).
rem So comandos do Windows 7: sem PowerShell (a versao 2.0 dele nao tem $PSScriptRoot, Get-FileHash nem Test-NetConnection).
rem Sem blocos entre parenteses: o caminho desta pasta pode ter parenteses (por exemplo "Program Files (x86)") e quebraria o bloco.
setlocal EnableExtensions
title Instalar o agente Cybertec (Windows antigo)
cd /d "%~dp0"

echo.
echo   Instalacao do agente Cybertec - Windows antigo, somente inventario
echo   Servidor: @@SERVIDOR@@
echo.

rem 1. Administrador?
net session >nul 2>&1
if errorlevel 1 goto :semadmin

rem 2. Qual programa? O de 64 bits em Windows de 64 bits (tambem quando esta janela e de 32 bits); o de 32 bits nos demais.
set "ARQ=386"
if /I "%PROCESSOR_ARCHITECTURE%"=="AMD64" set "ARQ=amd64"
if /I "%PROCESSOR_ARCHITEW6432%"=="AMD64" set "ARQ=amd64"
set "EXE=%~dp0agente-legado-%ARQ%.exe"
set "SOMA_ESPERADA=@@SOMA_386@@"
if "%ARQ%"=="amd64" set "SOMA_ESPERADA=@@SOMA_AMD64@@"
echo   == 1/2  Conferindo o arquivo do agente: %ARQ%
if not exist "%EXE%" goto :semarquivo

rem 3. O arquivo e o certo? O certutil existe no Windows 7; o resultado vem na segunda linha, as vezes com espacos.
set "SOMA="
for /f "skip=1 delims=" %%H in ('certutil -hashfile "%EXE%" SHA256') do if not defined SOMA set "SOMA=%%H"
if not defined SOMA goto :semsoma
set "SOMA=%SOMA: =%"
if /I not "%SOMA%"=="%SOMA_ESPERADA%" goto :somadiferente
echo      OK: o arquivo e o mesmo que foi preparado.

rem 4. Instalar: o proprio programa faz a conversa. Ele pede o codigo, que nunca vai na linha de comando.
echo.
echo   == 2/2  Instalando o agente
"%EXE%" instalar --servidor @@SERVIDOR@@ --perguntar
set "SAIU=%errorlevel%"
echo.
if not "%SAIU%"=="0" goto :naoterminou
echo   Pronto. Para ver a situacao, abra o Prompt de Comando como administrador e rode:
echo   "%ProgramFiles%\Cybertec\Agente\agente.exe" status
goto :fim

:semadmin
echo   Esta janela precisa de PERMISSAO DE ADMINISTRADOR.
echo   Feche esta janela, clique com o botao direito em INSTALAR.bat e escolha "Executar como administrador".
goto :falha

:semarquivo
echo   PAROU: nao achei "%EXE%" ao lado deste arquivo.
goto :falha

:semsoma
echo   PAROU: nao consegui calcular a soma de conferencia do arquivo.
goto :falha

:somadiferente
echo   PAROU: a soma de conferencia do arquivo NAO bate.
echo          Esperada: %SOMA_ESPERADA%
echo          Achada:   %SOMA%
echo   Nao instale este arquivo. Avise o David.
goto :falha

:naoterminou
echo   A instalacao nao terminou. Anote a mensagem acima e avise o David.
echo   O detalhe tecnico fica no arquivo cybertec-instalador.log, na pasta %%TEMP%%.
goto :fim

:falha
set "SAIU=1"

:fim
echo.
pause
exit /b %SAIU%
