@echo off
setlocal DisableDelayedExpansion
"%~dp0runtime\python.exe" -IB -X utf8 "%~dp0agent\wb_win.py" %*
exit /b %errorlevel%
