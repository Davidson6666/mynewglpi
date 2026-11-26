@echo off
title Atualizar o agente (rapido, acoes remotas LIGADAS)
cd /d "%~dp0"
net session >nul 2>&1
if %errorlevel% neq 0 (
  echo Pedindo permissao de administrador...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
echo.
echo  Atualizar o agente (rapido, acoes remotas LIGADAS)
echo  Maquina que JA tem o agente: atualiza sem fazer perguntas.
echo  Se pedir codigo de implantacao, use o INSTALAR.bat (maquina nova).
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0instalar.ps1" -Silencioso -SemAtalho -LigarAcoes
echo.
pause
