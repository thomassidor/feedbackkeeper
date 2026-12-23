@echo off
rem Feedbackkeeper: starts the desk and opens it in your browser. The same as npm start, for a double-click.
setlocal
cd /d "%~dp0"
title Feedbackkeeper

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found. Install the LTS version from https://nodejs.org, then run start.bat again.
  pause
  exit /b 1
)

rem Checks the Node.js version, and installs the desk's one package (keeperkit) the first time and after an update.
node scripts\installed.js
if errorlevel 1 (
  pause
  exit /b 1
)

node scripts\start.js --open
if errorlevel 1 pause
