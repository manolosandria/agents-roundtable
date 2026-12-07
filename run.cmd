@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Se necesita Node.js 20 o posterior en PATH.
  pause
  exit /b 1
)
if "%~1"=="" (
  node server.mjs
) else if /i "%~1"=="real" (
  node server.mjs --real
) else (
  echo Uso: run.cmd [real]
  exit /b 2
)
if errorlevel 1 pause
