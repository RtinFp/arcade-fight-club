@echo off
setlocal
cd /d "%~dp0"
if exist ".afc-venv\Scripts\python.exe" goto install

set "python=python"
py -3.12 --version >nul 2>&1 && set "python=py -3.12"
py -3.13 --version >nul 2>&1 && set "python=py -3.13"
echo Setting up Arcade Fight Club...
%python% -m venv .afc-venv
if errorlevel 1 goto failed

:install
fc /b requirements.txt .afc-venv\installed.txt >nul 2>&1
if not errorlevel 1 goto run
echo Installing packages. This step needs an internet connection.
".afc-venv\Scripts\python.exe" -m pip install --disable-pip-version-check -q -r requirements.txt
if errorlevel 1 goto failed
copy /y requirements.txt .afc-venv\installed.txt >nul

:run
".afc-venv\Scripts\python.exe" app.py %*
if not errorlevel 1 exit /b 0

:failed
echo Check that Python 3.13 is installed, setup has internet access and a port from 5000 to 5010 is free.
pause
exit /b 1
