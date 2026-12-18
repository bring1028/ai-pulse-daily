@echo off
title AI Daily Radar - Local Server
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1"
pause
