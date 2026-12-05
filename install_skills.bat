@echo off
setlocal enabledelayedexpansion

title AutoCaption Studio - Global Agent Skills Installer

set "PY_BIN=python"
if exist "%~dp0backend\venv\Scripts\python.exe" (
    set "PY_BIN=%~dp0backend\venv\Scripts\python.exe"
)

"%PY_BIN%" "%~dp0scripts\install_skills.py" --with-hyperframes %*
if %ERRORLEVEL% NEQ 0 (
    echo.
    echo [ERROR] Skill installation failed. Ensure Python 3.10+ is installed.
    pause
    exit /b 1
)

echo.
pause
