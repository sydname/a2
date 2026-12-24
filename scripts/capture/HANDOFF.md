# 인수인계: 게임 패킷으로 오드·성역 등 직접 수집

> 다른 Claude 세션/계정이 이어받기 위한 문서. 진행되면 "현재 상태"를 갱신할 것.
> **이 레포는 public.** 공개하면 안 되는 맥락(배경, 참고 자료, 프로토콜 노트)은 git 에 안 잡히는
> `scripts/capture/HANDOFF.local.md` 에 있다. 이 PC 에 있으면 **반드시 먼저 읽을 것**.
> 공개 문서(이 파일, README, 코드 주석, 커밋 메시지)에는 **외부 프로그램 이름이나 이야기를 일절 쓰지 않는다.**

## 1. 목표

게임 패킷을 직접 분석해서 캐릭터별 정보를 읽고, 사이트(Firebase `ode/<캐릭터키>`)에 올린다.
대상은 오드, 입장권, 재화, 성역 등 공식 캐릭터 정보실에 없는 정보다.

## 2. 확정된 결정 (다시 묻지 말 것)

- 공식 캐릭터 정보실에서는 이 정보들을 **못 가져옴** → 패킷 캡처가 유일한 방법.
- **직접 관찰한 패킷으로만 분석** (클린룸). 다른 프로그램의 코드는 보지 않는다.
- 계정 위험은 사용자가 감수하기로 함. 클라이언트를 건드리지 않고 지켜보기만 하는 방식이라는 판단.
- **캡처 파일은 git 에 절대 올리지 않음** (세션 토큰·채팅 포함 가능). git 밖(드라이브/카톡)으로 전달.

## 3. 목표 데이터 형식 (Firebase `ode/<캐릭터키>`, 사이트가 이미 읽는 형식)

새 파서도 **같은 형식으로 PATCH** 해야 사이트(`docs/app.js`, `docs/party/`)가 그대로 동작한다.

```
ode/<캐릭터키 "서버ID-해시">:
  base, bonus, at        오드 (기본 / 충전), 감지 시각 ISO
  nm: {base, bonus, at}  악몽 입장권
  aw: {base, bonus, at}  각성전 입장권
  kn: {kina, engraved, stone, abyss, at, pat}  키나 / 각인키나 / 강화석 / 어비스 포인트
  wk: {shop:{used..}, craft:{used..}}          주간 상점 / 제작
  sc: {t<티켓ID>: {rem, done, on, wk, at}}      성역 주간 (남은 횟수 등)
```

캐릭터키는 `characters.json` 에 있다.

## 4. 단계

1. ✅ **수집 도구** — `capture.ps1` (+ `capture.cmd`). Windows 내장 `pktmon` 사용.
   - 게임 프로세스의 TCP 연결 IP/포트만 필터.
   - 캡처 중 콘솔 메모 → `events.tsv`. 연결 변화(1초 폴링) → `connections.tsv`.
   - 결과는 `out/capture-<시각>.zip`. 사용법은 `README.md`.
   - 집 PC(Windows PowerShell 5.1)에서 실제로 돌려 확인함.
2. ✅ **분석 도구** — `analyze.py` (표준 라이브러리만).
   - `summary`: 흐름 목록 / 엔트로피 / 메모
   - `dump`: 세그먼트 hex + 가까운 메모
   - `framing`: 길이 프리픽스 가설 검증
   - `search <값>`: 알려진 숫자 찾기
   - `export`: .bin/.tsv 저장
3. ✅ **캡처** (사용자, 집 PC) — 여러 번 진행. 지금은 분석도 집 PC 에서 함.
4. ✅ **분석** — 확정된 값과 형식은 `HANDOFF.local.md` 에만 기록:
   1. `summary` 로 게임 흐름 식별. 엔트로피 ~8 이면 암호화/압축 방식부터 파악.
   2. `framing` 으로 메시지 경계 확정 → opcode 위치 추정.
   3. `search` 로 메모의 숫자(오드 712 등)를 찾아 메시지/필드 확정. 값이 바뀐 시점에 같은 메시지가 다시 오는지로 교차검증.
   4. 결과는 `HANDOFF.local.md` 의 프로토콜 노트에 기록 (공개 안 함).
4-1. ✅ **로컬 테스트 페이지** — `pkt_party.py` 가 캡처를 읽어 `docs/party/pkt.json`·`cands.json` 생성 (둘 다 git 제외).
   - `docs/party/pkt.html`: 캐릭터 관리 페이지와 같은 표를 캡처 값으로 보여줌.
   - `docs/party/cands.html`: 이름 없는 값의 변화를 타임라인으로 보여주고 추측을 붙임 → 사용자가 맞는 것을 알려주면 코드에 이름을 넣음.
5. 🔶 **실시간 파서** — 확정된 필드만 읽어 위 3번 형식으로 Firebase PATCH.
   - ✅ 로컬 단계: `live.py`(`live.cmd`) — Windows 원시 소켓(관리자)으로 게임 서버 포트(13328)만 받아
     실시간으로 재조립·해석 → `pkt.json`·`cands.json` 갱신, `pkt.html` 이 5초마다 다시 읽음.
     해석은 `pkt_party.py` 의 `Tracker` 를 같이 씀. 받은 원본은 `out/<시각>-live/capture.pcap` 으로도 남김.
     `--replay <캡처>` 로 저장된 캡처를 흘려 시험 가능 (일괄 분석과 결과 같음 확인).
   - ✅ 게임 PC 에서 실제 동작 확인 (방화벽 문제 없음, 1시간 동안 빠진 데이터 없음).
   - 🔶 exe 하나로: `live_app.py` (tkinter 확인 창, 캐릭터별 값 표) → PyInstaller `a2live.exe` (관리자 권한 자동 요청).
     빌드는 Actions `live-exe` (Windows) 또는 집 PC `build_exe.cmd`. 수집 루프는 `live.py` 의 `Collector` 를 공용으로 씀.
     값은 exe 옆 `a2live_data\pkt.json`. 원본 저장은 창의 체크로 (exe 기본 끔). **게임 PC 에서 실제 동작 확인 전.**
   - ⬜ Firebase 업로드 (exe 에 붙임).
6. ⬜ 레기온 내 공유용 설치 스크립트 / 문서.

## 5. 현재 상태 (2026-12-24)

- 캡처에서 읽는 값: 오드, 악몽, 각성전, 일일던전, 슈고 열쇠, 회랑 열쇠(하층·중층 남은 횟수), 성역(루드라·침식·무스펠·비탄),
  키나, 각인키나, 강화석, 어비스 포인트, 시즌 코인(추정), 주간 상점·제작, 캐릭터 구분(공식 charKey 와 같은 번호)과 이름.
- 남은 것: 시련·초월, 통합키나 → 후보 페이지로 찾기.
- 진행 중: 5단계 실시간 파서 — 확인 창 exe(`live_app.py`) 까지, 다음은 Firebase 업로드.

## 6. 레포 작업 규칙

- 한국어. "ㅇㅋ" = 승인.
- **수정 후 바로 커밋하지 말 것.**
  - 사이트 변경이면 `docs/` 에서 `python3 -m http.server` 로 로컬 확인 URL 을 준다.
  - 사용자가 "ㅇㅋ" 하면 논리 단위로 커밋 + push.
- `main` 에 Actions 자동 커밋이 들어오므로, push 가 거절되면 `git pull --rebase` 후 push.
- 커밋 금지: 레기온 자료(`/legion/`, `legion_members.*`), 캡처(`scripts/capture/out/`), `HANDOFF.local.md`.
- 집 PC(게임 PC)는 Windows, 사무실은 Linux.
  - 집 PC 스크립트는 `.cmd`(chcp 65001) + `.ps1`(UTF-8 **BOM**, Windows PowerShell 5.1 호환).
