<#
  아이온2 게임 트래픽 수집 (분석용). 집 PC(게임 PC)에서 capture.cmd 로 실행.

  - Windows 기본 도구 pktmon 으로 캡처 (별도 설치 불필요, Windows 10 2004+ / 11).
  - 게임 프로세스가 연결한 서버 IP/포트만 필터 → 브라우저 등 다른 트래픽은 안 담김.
  - 캡처 중에 콘솔에 메모를 입력하면 시각과 함께 events.tsv 에 기록됨 (분석 시 패킷과 맞춰봄).
  - 결과: scripts\capture\out\<시각>\ 와 같은 이름의 .zip. **git 에 올리지 않음** (레포가 public, 세션 정보 포함 가능)

  옵션:
    -Game <이름패턴>   게임 프로세스 이름 정규식 (기본 'aion')
    -MaxMB <숫자>      캡처 파일 최대 크기 MB (기본 1024, 넘으면 오래된 것부터 덮어씀)
#>
param(
  [string]$Game = "aion",
  [int]$MaxMB = 1024
)
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [Text.Encoding]::UTF8

# ── 관리자 권한 (pktmon 필요) ──
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
  Write-Host "관리자 권한으로 다시 실행합니다 (UAC 창에서 '예')..."
  Start-Process powershell -Verb RunAs -ArgumentList @(
    "-NoProfile", "-ExecutionPolicy", "Bypass", "-NoExit", "-File", "`"$PSCommandPath`"", "-Game", "`"$Game`"", "-MaxMB", $MaxMB)
  exit
}

if (-not (Get-Command pktmon -ErrorAction SilentlyContinue)) {
  Write-Host "[오류] pktmon 이 없습니다. Windows 10 2004 이상 / Windows 11 이 필요합니다." -ForegroundColor Red
  exit 1
}

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$OutRoot = Join-Path $PSScriptRoot "out"
$Dir = Join-Path $OutRoot $stamp
New-Item -ItemType Directory -Force -Path $Dir | Out-Null
$Etl = Join-Path $Dir "capture.etl"
$Pcap = Join-Path $Dir "capture.pcapng"
$Events = Join-Path $Dir "events.tsv"
$ConnLog = Join-Path $Dir "connections.tsv"   # ($conns 와 이름이 겹치면 안 됨 — PowerShell 변수는 대소문자 구분 없음)
$Info = Join-Path $Dir "info.txt"
function Now { (Get-Date).ToString("yyyy-MM-ddTHH:mm:ss.fffzzz") }
# pktmon 실행. PowerShell 5.1 은 ErrorActionPreference=Stop 일 때 네이티브 stderr 를 오류로 바꿔 스크립트를 멈추므로
# 이 함수 안에서만 Continue 로 두고 출력(stdout+stderr)을 문자열로 돌려줌. 성공 여부는 $LASTEXITCODE 로.
function Pkt {
  $ErrorActionPreference = "Continue"
  & pktmon @args 2>&1 | ForEach-Object { "$_" }
}
function Info($s) { Add-Content -Path $Info -Value $s -Encoding UTF8; Write-Host $s }

# ── 게임 프로세스 / 연결 찾기 ──
function Get-GameConns($pids) {
  @(Get-NetTCPConnection -State Established -ErrorAction SilentlyContinue |
    Where-Object { $pids -contains $_.OwningProcess -and $_.RemoteAddress -notmatch '^(127\.|::1|0\.0\.0\.0)' })
}
$procs = @(Get-Process | Where-Object { $_.ProcessName -match $Game })
while (-not $procs) {
  Write-Host "게임 프로세스('$Game')를 못 찾았습니다. 게임을 켜고 Enter (다른 이름이면 이름 입력):" -ForegroundColor Yellow
  $ans = Read-Host
  if ($ans) { $Game = $ans }
  $procs = @(Get-Process | Where-Object { $_.ProcessName -match $Game })
}
$pids = @($procs | ForEach-Object { $_.Id })
$conns = Get-GameConns $pids
if (-not $conns) {
  Write-Host "게임이 아직 서버에 연결되지 않았습니다. 캐릭터 선택 화면까지 들어간 뒤 Enter." -ForegroundColor Yellow
  Read-Host | Out-Null
  $conns = Get-GameConns $pids
}

Info "시작: $(Now)"
Info ("OS: {0} / PowerShell {1}" -f [Environment]::OSVersion.VersionString, $PSVersionTable.PSVersion)
Info ("게임 프로세스: {0}" -f (($procs | ForEach-Object { "$($_.ProcessName) (PID $($_.Id))" }) -join ", "))
Info "현재 연결:"
$conns | ForEach-Object { Info ("  {0}:{1} -> {2}:{3}" -f $_.LocalAddress, $_.LocalPort, $_.RemoteAddress, $_.RemotePort) }

# ── 필터: 서버 IP 전부 + (80/443 이 아닌) 서버 포트 전부 → 서버가 바뀌어도 같은 포트면 잡힘 ──
$ips = @($conns | ForEach-Object { $_.RemoteAddress } | Sort-Object -Unique)
$ports = @($conns | ForEach-Object { [int]$_.RemotePort } | Where-Object { $_ -ne 80 -and $_ -ne 443 } | Sort-Object -Unique)
Pkt stop | Out-Null            # 이전 캡처가 없으면 "실행되고 있지 않습니다" — 무시
Pkt filter remove | Out-Null
$n = 0
foreach ($ip in $ips) { $n++; Pkt filter add "ip$n" -t TCP -i $ip | Out-Null }
foreach ($p in $ports) { $n++; Pkt filter add "port$n" -t TCP -p $p | Out-Null }
if ($n -eq 0) {
  Write-Host "[경고] 게임 연결을 못 찾아 필터 없이 TCP 전체를 캡처합니다 (다른 프로그램 트래픽도 담김)." -ForegroundColor Yellow
  Pkt filter add "tcp" -t TCP | Out-Null
}
Info "필터: IP [$($ips -join ', ')] / 포트 [$($ports -join ', ')]"
Pkt filter list | ForEach-Object { Add-Content -Path $Info -Value "  $_" -Encoding UTF8 }

# ── 연결 변화 기록 (백그라운드, 1초마다) ──
"time`tevent`tlocal`tremote`tpid" | Set-Content -Path $ConnLog -Encoding UTF8
$watch = Start-Job -ArgumentList $pids, $ConnLog -ScriptBlock {
  param($pids, $path)
  $prev = @{}
  while ($true) {
    $cur = @{}
    Get-NetTCPConnection -State Established -ErrorAction SilentlyContinue |
      Where-Object { $pids -contains $_.OwningProcess } | ForEach-Object {
        $cur["$($_.LocalAddress):$($_.LocalPort)`t$($_.RemoteAddress):$($_.RemotePort)`t$($_.OwningProcess)"] = 1 }
    $t = (Get-Date).ToString("yyyy-MM-ddTHH:mm:ss.fffzzz")
    foreach ($k in $cur.Keys) { if (-not $prev.ContainsKey($k)) { Add-Content -Path $path -Value "$t`topen`t$k" -Encoding UTF8 } }
    foreach ($k in $prev.Keys) { if (-not $cur.ContainsKey($k)) { Add-Content -Path $path -Value "$t`tclose`t$k" -Encoding UTF8 } }
    $prev = $cur
    Start-Sleep -Seconds 1
  }
}

# ── 캡처 ──
"time`tmemo" | Set-Content -Path $Events -Encoding UTF8
$startOut = Pkt start --capture --comp nics --pkt-size 0 --file-name $Etl --file-size $MaxMB
if ($LASTEXITCODE -ne 0) {
  Write-Host "[오류] pktmon 캡처 시작 실패 (exit $LASTEXITCODE)." -ForegroundColor Red
  $startOut | ForEach-Object { Write-Host "  $_" }
  Stop-Job $watch; Remove-Job $watch -Force
  exit 1
}
Add-Content -Path $Events -Value "$(Now)`t[캡처 시작]" -Encoding UTF8

Write-Host ""
Write-Host "===== 캡처 중 =====" -ForegroundColor Green
Write-Host "게임에서 무언가 할 때마다 여기에 메모를 쓰고 Enter. 예)"
Write-Host "   오드 712 / 입장권 악몽 3 각성 2 확인"
Write-Host "   던전 입장 (오드 40 소모)"
Write-Host "   성역 클리어"
Write-Host "끝내려면 q 입력 후 Enter. (창을 그냥 닫지 마세요 — 캡처가 안 꺼집니다)"
Write-Host ""
try {
  while ($true) {
    $m = Read-Host "메모"
    if ($m -eq "q") { break }
    if ($m) { Add-Content -Path $Events -Value "$(Now)`t$m" -Encoding UTF8; Write-Host "   기록됨 $(Get-Date -Format HH:mm:ss)" -ForegroundColor DarkGray }
  }
} finally {
  Add-Content -Path $Events -Value "$(Now)`t[캡처 종료]" -Encoding UTF8
  Pkt stop | Out-Null
  Pkt filter remove | Out-Null
  Stop-Job $watch -ErrorAction SilentlyContinue; Remove-Job $watch -Force -ErrorAction SilentlyContinue
  Info "종료: $(Now)"
}

# ── pcapng 변환 + 압축 ──
Write-Host "pcapng 로 변환 중..."
$convOut = Pkt etl2pcap $Etl --out $Pcap
if (-not (Test-Path $Pcap)) {
  Write-Host "[오류] 변환 실패. $Etl 은 남아있습니다." -ForegroundColor Red
  $convOut | ForEach-Object { Write-Host "  $_" }
  exit 1
}
Info ("pcapng: {0:N0} bytes" -f (Get-Item $Pcap).Length)
$Zip = Join-Path $OutRoot "capture-$stamp.zip"
Compress-Archive -Path $Pcap, $Events, $ConnLog, $Info -DestinationPath $Zip -Force
Remove-Item $Etl -ErrorAction SilentlyContinue   # 원본 etl 은 크고 pcapng 로 충분
Write-Host ""
Write-Host ("완료: {0}  ({1:N1} MB)" -f $Zip, ((Get-Item $Zip).Length / 1MB)) -ForegroundColor Green
Write-Host "이 zip 을 사무실 PC 로 옮겨주세요 (구글 드라이브/카톡 '나에게' 등)."
Write-Host "※ GitHub(public 레포)에는 올리지 마세요. 세션 정보가 들어 있을 수 있습니다."
# (끝나도 탐색기는 열지 않음)
