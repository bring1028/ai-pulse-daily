@echo off
title Install Hourly AI Pulse Update Task
echo Creating Windows Task Scheduler job to run at :00 every hour...
schtasks /Create /TN "AIPulseHourlyUpdate" /TR "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"%~dp0update-feed.ps1\"" /SC HOURLY /ST 00:00 /F
if %errorlevel%==0 (
  echo [OK] Installed hourly :00 task "AIPulseHourlyUpdate".
) else (
  echo [WARN] Failed to create scheduled task. Try running as Administrator if needed.
)
pause
