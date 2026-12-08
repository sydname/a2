@echo off
rem 업로드 없이 무엇을 올릴지 출력만
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0party_sync.ps1" -DryRun
pause
