@echo off
setlocal DisableDelayedExpansion
title Salience
if not exist "%~dp0Salience.exe" if exist "%~dp0windows\Build.ps1" (
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0windows\Build.ps1"
  if errorlevel 1 goto portable
)
if exist "%~dp0Salience.exe" (
  start "" "%~dp0Salience.exe"
  exit /b 0
)
:portable
if not exist "%~dp0open.mjs" (
  echo Open this launcher from the Salience checkout alongside open.mjs.
  pause
  exit /b 1
)
node.exe --disable-warning=ExperimentalWarning "%~dp0open.mjs"
if errorlevel 1 (
  echo Check the error above and make sure Node.js 24 or newer is on PATH.
  pause
  exit /b 1
)
