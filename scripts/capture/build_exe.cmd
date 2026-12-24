@echo off
rem 실시간 수집 창(live_app.py)을 exe 하나로 묶기 → dist\a2live.exe  (파이썬 py 필요, 관리자 권한 불필요)
chcp 65001 >nul
cd /d "%~dp0"
where py >nul 2>&1
if errorlevel 1 (
  echo [오류] 파이썬^(py^)을 찾지 못했습니다. python.org 에서 설치해 주세요.
  pause
  exit /b 1
)
py -m pip install --upgrade pyinstaller
if errorlevel 1 goto fail
py -m PyInstaller --noconfirm --clean --onefile --windowed --uac-admin --name a2live --paths . live_app.py
if errorlevel 1 goto fail
echo.
echo 완료: %~dp0dist\a2live.exe
pause
exit /b 0
:fail
echo [오류] 빌드 실패
pause
exit /b 1
