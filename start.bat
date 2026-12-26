@echo off
setlocal
cd /d "%~dp0"
rem One line: an update may replace this file while it runs, and cmd reads it line by line.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start.ps1" %* & if errorlevel 1 (pause & exit /b 1) else exit /b 0
