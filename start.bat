@echo off
rem Feedbackkeeper: starts the local server and opens the desk in your browser.
setlocal
cd /d "%~dp0"
title Feedbackkeeper

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found on your PATH. Install Node.js 22.13 or newer from https://nodejs.org
  pause
  exit /b 1
)

rem The first time, and after an update that needs another version: fetch the desk's one dependency (keeperkit).
node scripts\installed.js >nul 2>nul
if errorlevel 1 (
  echo Installing what the desk needs...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo npm install failed. Check your internet connection and run start.bat again.
    pause
    exit /b 1
  )
)

where claude >nul 2>nul
if errorlevel 1 echo Warning: the claude CLI was not found on your PATH, so Sync and Add feedback cannot triage.

rem Read the port the same way the server does (config.json, PORT, default 4321).
set "PORT_NUM="
for /f "delims=" %%p in ('node --input-type=module -e "const { config } = await import('./lib/config.js'); console.log(config.port)"') do set "PORT_NUM=%%p"
if not defined PORT_NUM set "PORT_NUM=4321"
rem 127.0.0.1, not localhost: the server listens on IPv4 only and localhost can resolve to ::1.
set "URL=http://127.0.0.1:%PORT_NUM%"

rem Already running? Just open the browser.
powershell -NoProfile -Command "try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 '%URL%' | Out-Null; exit 0 } catch { exit 1 }" >nul 2>nul
if not errorlevel 1 (
  echo Feedbackkeeper is already running at %URL%
  start "" "%URL%"
  exit /b 0
)

rem Open the browser once the server answers, while the server runs in this window.
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "for ($i = 0; $i -lt 30; $i++) { try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 '%URL%' | Out-Null; Start-Process '%URL%'; break } catch { Start-Sleep -Milliseconds 500 } }"

echo Starting Feedbackkeeper at %URL%  (close this window or press Ctrl+C to stop)
node server.js
if errorlevel 1 pause
