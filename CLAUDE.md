# CLAUDE.md

아이온2 캐릭터 현황 사이트 (GitHub Pages `docs/` + Firebase RTDB). 구조와 설치는 `README.md`.

## 작업 규칙

- 사용자와는 한국어로 대화. "ㅇㅋ" = 승인.
- **수정 후 바로 커밋하지 말 것.**
  - 로컬에서 먼저 확인받는다 (`docs/` 에서 `python3 -m http.server`, `?demo` 뷰).
  - "ㅇㅋ" 하면 논리 단위로 커밋 + push.
- `main` 에 Actions 자동 커밋이 들어오니, push 가 거절되면 `git pull --rebase` 후 push.
- **레포는 public.**
  - 공개 문서·주석·커밋 메시지에 외부 프로그램 이름이나 이야기를 쓰지 않는다.
  - 레기온 자료(`/legion/`, `legion_members.*`), 패킷 캡처(`scripts/capture/out/`), `*.local.md` 는 커밋 금지.
- 집 PC(게임 PC)용 스크립트: `.cmd` + `.ps1`.
  - `.ps1` 은 UTF-8 BOM, Windows PowerShell 5.1 호환.
  - `.cmd` 는 `chcp 65001`.

## 진행 중인 작업

- **게임 패킷으로 오드·성역 등 직접 수집** → `scripts/capture/HANDOFF.md`
  - `scripts/capture/HANDOFF.local.md` 가 있으면 그것까지 먼저 읽을 것.
