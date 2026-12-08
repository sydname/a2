@echo off
rem 처음 한 번 더블클릭: 사용자키·이름 입력 → 시작프로그램 등록 → 백그라운드 실행
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0party_sync.ps1" -Setup
if errorlevel 1 goto :err
echo.
echo 연결 테스트 중...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0party_sync.ps1" -Once
if errorlevel 1 goto :err
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0party_sync.ps1" -InstallStartup
call "%~dp0start.cmd"
echo.
echo [완료] 다음 로그인부터 자동으로 켜집니다. (지금도 백그라운드에서 실행 중)
pause
exit /b 0
:err
echo.
echo [실패] 위에 나온 E 로 시작하는 코드(예: E10)를 관리자에게 알려주세요.
echo 자세한 기록: %~dp0party_sync.log
pause
exit /b 1
