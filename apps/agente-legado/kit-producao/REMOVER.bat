@echo off
rem Remocao do agente Cybertec para Windows antigo (Windows 7 SP1 e Server 2008 R2). Modelo do kit: so comandos do Windows 7, sem PowerShell,
rem e sem blocos entre parenteses (o caminho desta pasta pode ter parenteses).
setlocal EnableExtensions
title Remover o agente Cybertec (Windows antigo)
cd /d "%~dp0"

net session >nul 2>&1
if errorlevel 1 goto :semadmin

set "ARQ=386"
if /I "%PROCESSOR_ARCHITECTURE%"=="AMD64" set "ARQ=amd64"
if /I "%PROCESSOR_ARCHITEW6432%"=="AMD64" set "ARQ=amd64"
set "EXE=%~dp0agente-legado-%ARQ%.exe"
if not exist "%EXE%" goto :semarquivo

echo.
echo   Isto tira o agente desta maquina: o servico, o atualizador, o cadastro e os dados do agente.
echo   O historico da maquina no sistema continua la.
echo.
set /p CONFIRMA=  Digite SIM para remover:
if /I not "%CONFIRMA%"=="SIM" goto :nada
"%EXE%" remover
set "SAIU=%errorlevel%"
goto :fim

:semadmin
echo.
echo   Esta janela precisa de PERMISSAO DE ADMINISTRADOR.
echo   Feche esta janela, clique com o botao direito em REMOVER.bat e escolha "Executar como administrador".
goto :falha

:semarquivo
echo.
echo   PAROU: nao achei "%EXE%" ao lado deste arquivo.
goto :falha

:nada
echo   Nada foi feito.
set "SAIU=0"
goto :fim

:falha
set "SAIU=1"

:fim
echo.
pause
exit /b %SAIU%
