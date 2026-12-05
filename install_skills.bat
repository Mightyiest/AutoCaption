@echo off
setlocal enabledelayedexpansion

title AutoCaption Studio - Global Agent Skills Installer

:: Auto-detect and prepend standard Python, Node & npm paths if present
if exist "%~dp0backend\venv\Scripts" set "PATH=%~dp0backend\venv\Scripts;!PATH!"
if exist "%LOCALAPPDATA%\Programs\nodejs" set "PATH=%LOCALAPPDATA%\Programs\nodejs;!PATH!"
if exist "%ProgramFiles%\nodejs" set "PATH=%ProgramFiles%\nodejs;!PATH!"
if exist "%ProgramFiles(x86)%\nodejs" set "PATH=%ProgramFiles(x86)%\nodejs;!PATH!"
if exist "%APPDATA%\npm" set "PATH=%APPDATA%\npm;!PATH!"

set "PY_BIN=python"
if exist "%~dp0backend\venv\Scripts\python.exe" (
    set "PY_BIN=%~dp0backend\venv\Scripts\python.exe"
)

set "NO_PAUSE=0"
if defined CI set "NO_PAUSE=1"
if defined AUTOCAPTION_NO_PAUSE set "NO_PAUSE=1"
set "PASS_ARGS="
:parse_args
if "%~1"=="" goto :args_done
if /I "%~1"=="--no-pause" (
    set "NO_PAUSE=1"
) else (
    set "PASS_ARGS=!PASS_ARGS! %1"
)
shift
goto :parse_args
:args_done

if "!NO_PAUSE!"=="0" (
    "%PY_BIN%" -c "import sys; sys.exit(0 if sys.stdin.isatty() else 1)" >nul 2>&1
    if !ERRORLEVEL! NEQ 0 set "NO_PAUSE=1"
)

"%PY_BIN%" "%~dp0scripts\install_skills.py" --with-hyperframes!PASS_ARGS!
set "EXIT_CODE=!ERRORLEVEL!"
if !EXIT_CODE! NEQ 0 (
    echo.
    echo [ERROR] Skill installation failed. Ensure Python 3.10+ is installed.
    if "!NO_PAUSE!"=="0" pause
    exit /b !EXIT_CODE!
)

echo.
if "!NO_PAUSE!"=="0" pause
exit /b 0
