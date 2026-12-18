@echo off
rem 아이온2 게임 트래픽 수집. 게임을 켜고 캐릭터 선택 화면까지 들어간 뒤 더블클릭.
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0capture.ps1" %*
