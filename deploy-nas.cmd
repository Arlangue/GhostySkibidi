@echo off
rem Wrapper: publishes the committed Ghost Mansion snapshot to \\NasNas\web\ghost-mansion.
rem Any arguments are forwarded to deploy-nas.ps1 (e.g. -DryRun, -Ref <commit>, -FromWorkingTree).
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy-nas.ps1" %*
exit /b %ERRORLEVEL%
