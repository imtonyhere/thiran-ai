@echo off
rem Copyright 2026 imtonyhere. Licence: Apache 2.0 with conditions (never sold; changed versions renamed), see LICENSE.md.
title Thiran AI
cd /d "%~dp0"
set "PY=python"
if exist "runtime\python\python.exe" set "PY=runtime\python\python.exe"
"%PY%" app\server.py
echo.
echo Thiran AI has stopped. Press any key to close this window.
pause >nul
