@echo off
rem Arranca Mesa de Agentes en modo real (si no está corriendo) y abre el navegador.
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Se necesita Node.js 20 o posterior en PATH.
  pause
  exit /b 1
)
netstat -ano | findstr /r /c:"127.0.0.1:3871 .*LISTENING" >nul
if errorlevel 1 (
  start "Mesa de Agentes (servidor - cierra esta ventana para apagarlo)" /min cmd /c "node server.mjs --real || pause"
  timeout /t 2 /nobreak >nul
)
start "" "http://127.0.0.1:3871"
