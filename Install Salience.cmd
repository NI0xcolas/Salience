@echo off
setlocal DisableDelayedExpansion
title Install Salience
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0windows\Build.ps1" -Install
if errorlevel 1 (
  echo Salience could not be installed. Check the message above.
  pause
  exit /b 1
)
start "" "%~dp0Salience.exe"
