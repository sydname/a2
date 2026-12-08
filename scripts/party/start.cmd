@echo off
rem 백그라운드 감시 모드 (창 없음). 시작프로그램 등록은 setup.cmd 로.
chcp 65001 >nul
set "PS1=%~dp0party_sync.ps1"
if not exist "%PS1%" (
  echo [오류] %~dp0 에 party_sync.ps1 이 없습니다. 압축을 푼 폴더에서 setup.cmd 를 다시 실행하세요.
  pause
  exit /b 1
)
rem Windows 11 터미널은 -WindowStyle Hidden 을 무시해서 conhost 로 띄움
start "" conhost.exe powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%PS1%"
