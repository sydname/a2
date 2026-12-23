@echo off
rem 아이온2 실시간 수집 (로컬 테스트). 게임 캐릭터에 들어가기 전에 더블클릭 → 관리자 권한 '예'.
chcp 65001 >nul
net session >nul 2>&1
if errorlevel 1 (
  powershell -NoProfile -Command "Start-Process -Verb RunAs -FilePath $env:ComSpec -ArgumentList '/c \"\"%~f0\"\"'"
  exit /b
)
cd /d "%~dp0"
where py >nul 2>&1
if errorlevel 1 (
  echo [오류] 파이썬^(py^)을 찾지 못했습니다. python.org 에서 설치해 주세요.
  pause
  exit /b 1
)
py -I -X utf8 live.py %*
pause
