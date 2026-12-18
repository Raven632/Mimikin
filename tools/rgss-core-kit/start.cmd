@echo off
rem Double-click to build the mkxp-z browser core with Docker Desktop (kit v2, build 3 = jspi, details: run.ps1).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0run.ps1"
rem run.ps1 waits for Enter itself and exits with 10 or 11; pause only if it stopped before that
if not errorlevel 10 pause
