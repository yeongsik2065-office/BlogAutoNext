@echo off
echo Finish all BlogAuto Next jobs and close Chrome before continuing.
pause
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop-helper.ps1"
