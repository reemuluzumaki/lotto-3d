@echo off
REM Double-click to put "Lotto 3D" and "Stop Lotto 3D" shortcuts on your Desktop.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0create-desktop-shortcut.ps1" %*
pause
