<#
  레기온 공용 페이지(party) 업로드 스크립트.
  NotMeter 가 내 PC 에 저장한 파일(aether-energy / abyss-corridors / sanctuary-weekly)을 읽어서
  Firebase party/<사용자키>/ 아래 "내 칸"에만 올린다. 다른 사람 데이터는 건드리지 않는다.

  사용법 (보통은 cmd 파일을 더블클릭):
    setup.cmd   처음 한 번: 사용자키·이름 입력 → 시작프로그램 등록 → 백그라운드 실행
    test.cmd    업로드 없이 무엇을 올릴지만 출력
    start.cmd   백그라운드 감시 모드 실행 (창 없음)

  에러 코드 (로그·사이트 상태 칸에 표시):
    E10 NotMeter 파일(aether-energy.json)을 못 찾음
    E11 NotMeter 파일 읽기/해석 실패
    E12 파일에 캐릭터 기록이 없음
    E20 인터넷/Firebase 연결 실패
    E21 Firebase 가 업로드를 거부 (규칙/권한)
    E30 설정(사용자키) 없음 또는 형식 오류
    E99 그 밖의 오류
#>
param(
  [string]$Path = $env:NOTMETER_AETHER,
  [switch]$Once,
  [switch]$DryRun,
  [switch]$Setup,
  [switch]$InstallStartup,
  [int]$IntervalMinutes = 5,
  [string]$OutFile,
  [string]$DbUrl = "https://a2-tracker-default-rtdb.asia-southeast1.firebasedatabase.app"
)

$Version = "2"
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$LogFile = Join-Path $PSScriptRoot "party_sync.log"
$script:DateKind = (Get-Command ConvertFrom-Json).Parameters.ContainsKey("DateKind")
$ConfFile = Join-Path $PSScriptRoot "party_config.txt"

function Log($msg) {
  $line = "[{0}] {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $msg
  Write-Host $line
  try { Add-Content -Path $LogFile -Value $line -Encoding UTF8 } catch {}
}

# 코드가 붙은 오류. 메시지 앞에 [E..] 를 달아 던진다.
function Fail([string]$code, [string]$msg) { throw "[$code] $msg" }
function CodeOf($err) {
  if ("$err" -match '^\[(E\d\d)\]') { return $Matches[1] }
  return "E99"
}

# ---------- 설정 (party_config.txt: key=p3 / name=감자) ----------
function Read-Conf {
  $c = @{ key = ""; name = "" }
  if (Test-Path $ConfFile) {
    foreach ($l in (Get-Content $ConfFile -Encoding UTF8)) {
      if ($l -match '^\s*(key|name)\s*=\s*(.*?)\s*$') { $c[$Matches[1]] = $Matches[2] }
    }
  }
  return $c
}
function Save-Conf($c) {
  Set-Content -Path $ConfFile -Encoding UTF8 -Value @("key=$($c.key)", "name=$($c.name)")
}
function Valid-Key($k) { return "$k" -match '^p\d{1,2}$' }

function Run-Setup {
  $c = Read-Conf
  Write-Host ""
  Write-Host "=== 레기온 페이지 연동 설정 ==="
  while ($true) {
    $k = Read-Host ("사용자키를 입력하세요 (예: p3){0}" -f $(if ($c.key) { " [현재: $($c.key)]" } else { "" }))
    if (-not $k -and $c.key) { $k = $c.key }
    $k = "$k".Trim().ToLower()
    if (Valid-Key $k) { break }
    Write-Host "  형식이 맞지 않습니다. 받은 키를 그대로 입력하세요 (p + 숫자, 예: p3)."
  }
  $n = Read-Host ("사이트에 표시할 이름{0}" -f $(if ($c.name) { " [현재: $($c.name)]" } else { "" }))
  if (-not $n) { $n = $c.name }
  if (-not $n) { $n = $k }
  $c.key = $k; $c.name = "$n".Trim()
  Save-Conf $c
  Log ("설정 저장: key={0} name={1}" -f $c.key, $c.name)
}

# ---------- NotMeter 파일 ----------
function Find-AetherFile {
  if ($Path) {
    if (Test-Path $Path) { return (Resolve-Path $Path).Path }
    Fail "E10" "지정한 파일이 없음: $Path"
  }
  $roots = @((Join-Path "$env:LOCALAPPDATA" "Not4You-Meter"), $env:LOCALAPPDATA, $env:APPDATA,
             (Join-Path "$env:USERPROFILE" "Documents"), "C:\NOT METER DB") | Where-Object { $_ -and (Test-Path $_) }
  foreach ($r in $roots) {
    $hit = Get-ChildItem -Path $r -Filter "aether-energy.json" -Recurse -Depth 4 -File -ErrorAction SilentlyContinue |
           Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($hit) { return $hit.FullName }
  }
  Fail "E10" "aether-energy.json 을 못 찾음. NotMeter 를 켜고 게임에 접속해 오드 현황판이 한 번 떠야 생성됩니다."
}

function Read-Json($file) {
  # NotMeter 가 쓰는 도중이면 잠겨있을 수 있어 몇 번 재시도
  for ($i = 0; $i -lt 5; $i++) {
    # PowerShell 7 은 날짜 문자열을 DateTime 으로 바꿔버림 → 문자열 그대로 (5.1 은 원래 문자열)
    try {
      $raw = Get-Content -Path $file -Raw -Encoding UTF8
      if ($script:DateKind) { return ($raw | ConvertFrom-Json -DateKind String) }
      return ($raw | ConvertFrom-Json)
    }
    catch { Start-Sleep -Milliseconds 500 }
  }
  Fail "E11" "JSON 읽기 실패: $file"
}

function P($obj, [string]$name) {
  if ($null -eq $obj) { return $null }
  $p = $obj.PSObject.Properties | Where-Object { $_.Name -ieq $name } | Select-Object -First 1
  if ($p) { return $p.Value }
  return $null
}
function Num($v) { if ("$v" -match '^\d+$') { return [long]"$v" }; return $null }
# Firebase 키에 못 쓰는 문자 제거
function Safe([string]$s) { return ($s -replace '[.#$\[\]/]', '_') }
function CharKey($server, $name) { return "{0}_{1}" -f $server, (Safe $name) }

# 성역 (sanctuary-weekly.json): 캐릭터별 가장 최근 Week 항목 → { t<TicketId>: { rem, done, on, wk, at } }
function Get-Sanctuary($dir) {
  $res = @{}
  $f = Join-Path $dir "sanctuary-weekly.json"
  if (-not (Test-Path $f)) { return $res }
  try { $arr = @(Read-Json $f) } catch { Log "  (성역 파일 읽기 실패 - 건너뜀)"; return $res }
  foreach ($g in ($arr | Where-Object { $_.Character -and $_.Character.Name } |
                  Group-Object { CharKey $_.Character.ServerId $_.Character.Name })) {
    $wk = "$(($g.Group | Sort-Object { "$($_.ObservedAt)" } -Descending | Select-Object -First 1).Week)"
    $m = [ordered]@{}
    foreach ($e in ($g.Group | Where-Object { "$($_.Week)" -eq $wk } | Sort-Object { "$($_.ObservedAt)" })) {
      $m["t$($e.TicketId)"] = [ordered]@{ rem = (Num $e.BaseRemaining); done = [bool]$e.ManualCompleted; on = [bool]$e.Enabled; wk = $wk; at = "$($e.ObservedAt)" }
    }
    if ($m.Count) { $res[$g.Name] = $m }
  }
  return $res
}

# 회랑 (abyss-corridors.json): 파일 전체에서 가장 최근 회차(RoundStart)만 → 캐릭터별 { round, start, a<ArtifactId>: {...} }
# ArtifactId 1001~1003 = 하층, 2001~2003 = 중층
function Get-Corridors($dir) {
  $res = @{}
  $f = Join-Path $dir "abyss-corridors.json"
  if (-not (Test-Path $f)) { return $res }
  try { $arr = @(Read-Json $f) } catch { Log "  (회랑 파일 읽기 실패 - 건너뜀)"; return $res }
  $arr = @($arr | Where-Object { $_.Character -and $_.Character.Name -and $_.RoundStart })
  if (-not $arr.Count) { return $res }
  $latest = ($arr | Sort-Object { "$($_.RoundStart)" } -Descending | Select-Object -First 1)
  $round = "$($latest.RoundKey)"; $start = "$($latest.RoundStart)"
  foreach ($g in ($arr | Where-Object { "$($_.RoundKey)" -eq $round } |
                  Group-Object { CharKey $_.Character.ServerId $_.Character.Name })) {
    $m = [ordered]@{ round = $round; start = $start }
    foreach ($e in $g.Group) {
      $m["a$($e.ArtifactId)"] = [ordered]@{
        ent = "$($e.EnteredAt)"; rem = (Num $e.RemainingMilliseconds); at = "$($e.TimeObservedAt)"
        ab = (Num $e.AbyssEarned); rk = (Num $e.RankingEarned); man = "$($e.ManualCheckedAt)"
      }
    }
    $res[$g.Name] = $m
  }
  return $res
}

function Build-Body($file) {
  $json = Read-Json $file
  $list = @(P $json "Characters")
  if (-not $list.Count -or $null -eq $list[0]) { Fail "E12" "파일에 캐릭터 기록이 없음 (NotMeter 에서 캐릭터 접속 후 다시)" }
  $dir = Split-Path $file
  $sanct = Get-Sanctuary $dir
  $corr = Get-Corridors $dir
  $body = [ordered]@{}
  foreach ($x in $list) {
    $name = "$(P $x 'CharacterName')"; $server = "$(P $x 'ServerId')"
    if (-not $name) { continue }
    $k = CharKey $server $name
    $at = P $x "AetherReceivedAt"; if (-not $at) { $at = P $x "ObservedAt" }
    $c = [ordered]@{ name = $name; server = $server; job = (Num (P $x "Job")); ilv = (Num (P $x "ItemLevel")); cp = (Num (P $x "CombatPower")); pat = "$(P $x 'ProfileObservedAt')" }
    if ($null -ne (Num (P $x "Base"))) {
      $bonus = Num (P $x "Bonus"); if ($null -eq $bonus) { $bonus = 0 }
      $c.ode = [ordered]@{ base = (Num (P $x "Base")); bonus = $bonus; at = "$at" }
    }
    $n = P $x "Nightmare"
    if ($n -and $null -ne (Num (P $n "Base"))) {
      $nb = Num (P $n "Bonus"); if ($null -eq $nb) { $nb = 0 }
      $nat = P $n "ObservedAt"; if (-not $nat) { $nat = $at }
      $c.nm = [ordered]@{ base = (Num (P $n "Base")); bonus = $nb; at = "$nat" }
    }
    $a = P $x "Awakening"
    if ($a -and $null -ne (Num (P $a "Base"))) {
      $ab = Num (P $a "Bonus"); if ($null -eq $ab) { $ab = 0 }
      $aat = P $a "ObservedAt"; if (-not $aat) { $aat = $at }
      $c.aw = [ordered]@{ base = (Num (P $a "Base")); bonus = $ab; at = "$aat" }
    }
    $kat = P $x "CurrencyObservedAt"; if (-not $kat) { $kat = $at }
    $c.kn = [ordered]@{
      kina = (Num (P $x "Kina")); engraved = (Num (P $x "EngravedKina")); at = "$kat"
      stone = (Num (P $x "EnhanceStone")); abyss = (Num (P $x "AbyssPoints"))
      ik = (Num (P $x "IntegratedKina")); iat = "$(P $x 'IntegratedKinaObservedAt')"
    }
    foreach ($pair in @(@("shop", "WeeklyShop"), @("craft", "WeeklyCraft"))) {
      $w = P $x $pair[1]
      if ($w -and $null -ne (Num (P $w "Used"))) {
        if (-not $c.wk) { $c.wk = [ordered]@{} }
        $c.wk[$pair[0]] = [ordered]@{ used = (Num (P $w "Used")); at = "$(P $w 'ObservedAt')"; resets = "$(P $w 'ResetsAt')" }
      }
    }
    if ($sanct[$k]) { $c.sc = $sanct[$k] }
    if ($corr[$k]) { $c.cr = $corr[$k] }
    # 같은 캐릭터가 두 번 나오면 최근 것
    if ($body[$k] -and "$($body[$k].ode.at)" -gt "$at") { continue }
    $body[$k] = $c
  }
  if (-not $body.Count) { Fail "E12" "파일에 캐릭터 기록이 없음" }
  return $body
}

# ---------- Firebase ----------
function Fb([string]$method, [string]$path, $obj) {
  $uri = "$DbUrl/party/$path.json"
  $payload = if ($null -eq $obj) { $null } else { $obj | ConvertTo-Json -Compress -Depth 10 }
  try {
    if ($null -eq $payload) { return Invoke-RestMethod -Method $method -Uri $uri -TimeoutSec 30 }
    return Invoke-RestMethod -Method $method -Uri $uri -TimeoutSec 30 -ContentType "application/json; charset=utf-8" `
      -Body ([Text.Encoding]::UTF8.GetBytes($payload))
  } catch {
    $st = $null
    try { $st = [int]$_.Exception.Response.StatusCode } catch {}
    if ($st -eq 401 -or $st -eq 403) { Fail "E21" "Firebase 가 거부함 (HTTP $st). 관리자에게 알려주세요." }
    if ($st) { Fail "E20" "Firebase 응답 오류 (HTTP $st)" }
    Fail "E20" ("Firebase 연결 실패: {0}" -f $_.Exception.Message)
  }
}

function Send-Status($conf, [string]$code, [string]$msg, [int]$count) {
  if ($DryRun) { return }
  $st = [ordered]@{
    at = (Get-Date).ToUniversalTime().ToString("o"); code = $code; msg = $msg; chars = $count; ver = $Version
    pc = "$env:COMPUTERNAME"
  }
  if ($code -eq "OK") { $st.ok = $st.at }
  try { Fb "PATCH" "$($conf.key)/status" $st | Out-Null } catch { Log ("  상태 업로드 실패: {0}" -f $_) }
}

$script:LastPayload = $null

function Sync-Once($conf, [switch]$Force) {
  $file = Find-AetherFile
  $body = Build-Body $file
  foreach ($k in $body.Keys) {
    $c = $body[$k]
    Log ("  {0} ({1})  오드 {2}  악몽 {3}  각성 {4}  성역 {5}개  회랑 {6}" -f $c.name, $k,
      $(if ($c.ode) { "{0}(+{1})" -f $c.ode.base, $c.ode.bonus } else { "-" }),
      $(if ($c.nm) { "{0}(+{1})" -f $c.nm.base, $c.nm.bonus } else { "-" }),
      $(if ($c.aw) { "{0}(+{1})" -f $c.aw.base, $c.aw.bonus } else { "-" }),
      $(if ($c.sc) { $c.sc.Count } else { 0 }),
      $(if ($c.cr) { $c.cr.start } else { "-" }))
  }
  $payload = $body | ConvertTo-Json -Compress -Depth 10
  if ($OutFile) { [IO.File]::WriteAllText($OutFile, $payload, (New-Object Text.UTF8Encoding $false)); Log "저장: $OutFile" }
  if ($DryRun) { Log ("DryRun: PATCH party/{0}/chars ({1} bytes, {2}명)" -f $conf.key, $payload.Length, $body.Count); return }
  if (-not $Force -and $payload -eq $script:LastPayload) { Log "변경 없음 - 업로드 생략"; return }
  Fb "PATCH" "$($conf.key)/chars" $body | Out-Null
  Fb "PUT" "$($conf.key)/name" $conf.name | Out-Null
  $script:LastPayload = $payload
  Send-Status $conf "OK" "" $body.Count
  Log ("업로드 완료: {0}명 → party/{1}" -f $body.Count, $conf.key)
}

function Try-Sync($conf, [switch]$Force) {
  try { Sync-Once $conf -Force:$Force; return $true }
  catch {
    $code = CodeOf $_.Exception.Message
    Log ("실패 {0}: {1}" -f $code, $_.Exception.Message)
    if ($code -ne "E20") { Send-Status $conf $code $_.Exception.Message 0 }
    return $false
  }
}

function Install-Startup {
  $startup = [Environment]::GetFolderPath("Startup")
  $lnk = Join-Path $startup "레기온 페이지 동기화.lnk"
  $sc = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)
  $sc.TargetPath = Join-Path $PSScriptRoot "start.cmd"
  $sc.WorkingDirectory = $PSScriptRoot
  $sc.WindowStyle = 7
  $sc.Save()
  Log "시작프로그램 등록: $lnk"
}

trap { Log ("오류로 종료 {0}: {1}" -f (CodeOf $_.Exception.Message), $_.Exception.Message); break }

[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
# 인터넷에서 받은 zip 을 풀면 파일마다 "인터넷에서 받음" 표시가 붙어 실행할 때마다 보안 경고가 뜸 → 이 폴더 파일들의 표시를 지움
try { Get-ChildItem -LiteralPath $PSScriptRoot -File | Unblock-File -ErrorAction SilentlyContinue } catch {}
if ($Setup) { Run-Setup; return }
if ($InstallStartup) { Install-Startup; return }

$conf = Read-Conf
if (-not (Valid-Key $conf.key)) {
  Fail "E30" "설정이 없습니다. setup.cmd 를 먼저 실행해서 사용자키를 입력하세요."
}
Log ("시작 v{0} (key={1}, PowerShell {2}, 모드: {3})" -f $Version, $conf.key, $PSVersionTable.PSVersion,
  $(if ($DryRun) { "테스트" } elseif ($Once) { "한 번" } else { "감시" }))

if ($Once -or $DryRun) {
  if (-not (Try-Sync $conf -Force)) { exit 1 }
  return
}

$script:Mutex = New-Object Threading.Mutex($false, "Local\party_sync")
if (-not $script:Mutex.WaitOne(0)) { Log "이미 실행 중 - 종료"; return }

# 로그인 직후엔 네트워크/파일이 아직 없을 수 있어 성공할 때까지 재시도 (최대 10분)
for ($i = 0; -not (Try-Sync $conf -Force) -and $i -lt 20; $i++) { Start-Sleep -Seconds 30 }

# 감시: NotMeter 폴더의 json 이 바뀌면 3초 모아서 업로드. 놓치는 경우 대비 IntervalMinutes 마다 수정 시각 확인.
$dir = $null
while (-not $dir) {
  try { $dir = Split-Path (Find-AetherFile) } catch { Log ("대기: {0}" -f $_.Exception.Message); Start-Sleep -Seconds 300 }
}
$watch = @("aether-energy.json", "abyss-corridors.json", "sanctuary-weekly.json")
function Stamp { ($watch | ForEach-Object { $f = Join-Path $dir $_; if (Test-Path $f) { (Get-Item $f).LastWriteTime.Ticks } else { 0 } }) -join "|" }
$fsw = New-Object IO.FileSystemWatcher $dir, "*.json"
$fsw.NotifyFilter = [IO.NotifyFilters]"LastWrite, Size, FileName"
$fsw.EnableRaisingEvents = $true
$last = Stamp
$nextPoll = (Get-Date).AddMinutes($IntervalMinutes)
Log "감시 시작: $dir"
while ($true) {
  $r = $fsw.WaitForChanged([IO.WatcherChangeTypes]::All, 30000)
  $changed = -not $r.TimedOut -and ($watch -contains $r.Name -or $watch -contains $r.OldName)
  if (-not $changed -and (Get-Date) -ge $nextPoll) {
    $nextPoll = (Get-Date).AddMinutes($IntervalMinutes)
    try { $changed = (Stamp) -ne $last } catch {}
  }
  if (-not $changed) { continue }
  Start-Sleep -Seconds 3
  try { $last = Stamp } catch {}
  Try-Sync $conf | Out-Null
}
