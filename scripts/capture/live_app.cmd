@echo off
rem 아이온2 실시간 수집 (확인 창). 게임 캐릭터에 들어가기 전에 더블클릭 → 관리자 권한 '예'. exe 없이 파이썬(py)으로 바로 실행.
chcp 65001 >nul
net session >nul 2>&1
if errorlevel 1 (
  powershell -NoProfile -Command "Start-Process -Verb RunAs -FilePath $env:ComSpec -ArgumentList '/c \"\"%~f0\"\"'"
  exit /b
)
cd /d "%~dp0"
where pyw >nul 2>&1
if not errorlevel 1 (
  start "" pyw -I -X utf8 live_app.py %*
  exit /b
)
where py >nul 2>&1
if errorlevel 1 (
  echo [오류] 파이썬^(py^)을 찾지 못했습니다. python.org 에서 설치하거나 a2live.exe 를 쓰세요.
  pause
  exit /b 1
)
py -I -X utf8 live_app.py %*
