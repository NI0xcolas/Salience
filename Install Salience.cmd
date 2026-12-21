@echo off
setlocal DisableDelayedExpansion
title Install Salience
echo Choose the page to open from the Salience shortcut.
choice /C IA /N /M "[I] Inbox    [A] Argus   "
set "chosen=%errorlevel%"
if not "%chosen%"=="1" if not "%chosen%"=="2" exit /b 1
set "view=Inbox"
set "page="
if "%chosen%"=="2" (
  set "view=Argus"
  set "page=--argus"
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0windows\Build.ps1" -Install -OpenTo %view%
if errorlevel 1 (
  echo Salience could not be installed. Check the message above.
  pause
  exit /b 1
)
start "" "%~dp0Salience.exe" %page%
