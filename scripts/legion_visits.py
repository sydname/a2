#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
레기온 페이지 접속 기록 보기 (관리자 전용).

기록은 Firebase legion_log/<레기온 비밀키>/ 에 쌓인다. 규칙상 읽기가 막혀 있어 링크를 가진 사람도 못 보고,
관리자 권한(데이터베이스 비밀번호)으로만 읽을 수 있다.

  준비 (한 번): Firebase 콘솔 → 프로젝트 설정 → 서비스 계정 → 데이터베이스 비밀번호 → 표시 → 복사
              → legion/db.secret 파일에 붙여넣기 (git 제외 폴더)
  실행:        python3 scripts/legion_visits.py                     화면 (기기 / 수정 / 접속 탭, 처음만 전체를 받고 60초마다 새 기록만)
              python3 scripts/legion_visits.py --plain [--days 30] 글자로 한 번 출력 (기기별 요약 + 최근 수정)
              python3 scripts/legion_visits.py --edits [--days 30] 수정 기록 전체 (글자)
              python3 scripts/legion_visits.py --all               접속 한 건씩 전부 (글자)

  화면 조작:   ←→ 또는 1 2 3 탭 · ↑↓ PgUp PgDn Home End 이동 · d 기간 · r 새 기록 · R 전체 다시 · q 종료
              기기 탭에서 고른 기기의 접속·수정 내역이 아래에 나온다.

이름(who)은 본인이 페이지에서 입력한 값 (거짓일 수 있음). 기기 번호는 브라우저마다 무작위.
"""
import argparse
import datetime as dt
import json
import os
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fetch_legion as fl  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KST = dt.timezone(dt.timedelta(hours=9))
FIELD = {"notes": "구분", "age": "나이", "tz": "시간대", "memo": "특이사항", "add": "명단 추가", "del": "명단 삭제"}
DAYS = [1, 7, 30, 90, 365]
AUTO = 60  # 자동 갱신 (초)


# ── 한글 폭 맞추기 ──────────────────────────────────────────────
def cw(c):
    if unicodedata.combining(c):
        return 0
    return 2 if unicodedata.east_asian_width(c) in "WF" else 1


def dw(s):
    return sum(cw(c) for c in s)


def fit(s, w, right=False):
    """표시 폭 w 칸에 맞춰 자르고(넘치면 ~) 채운다."""
    s = "" if s is None else str(s)
    if w <= 0:
        return ""
    if dw(s) > w:
        out, cur = "", 0
        for c in s:
            if cur + cw(c) > w - 1:
                break
            out += c
            cur += cw(c)
        s = out + "~"
    pad = " " * (w - dw(s))
    return pad + s if right else s + pad


def row(cols, vals, width):
    """cols: [(제목, 폭, 오른쪽정렬)] — 폭 0 인 마지막 열은 남는 폭 전부."""
    parts, used = [], 0
    for i, ((_, w, r), v) in enumerate(zip(cols, vals)):
        if w == 0:
            w = max(1, width - used)
        parts.append(fit(v, w, r))
        used += w + 1
    return " ".join(parts)


# ── 자료 ────────────────────────────────────────────────────────
def db_secret():
    p = os.path.join(ROOT, "legion", "db.secret")
    if not os.path.exists(p):
        print(__doc__)
        sys.exit(2)
    return open(p, encoding="utf-8").read().strip()


def kst(iso):
    try:
        return dt.datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone(KST)
    except Exception:  # noqa: BLE001
        return None


def tm(t):
    return t.strftime("%m/%d %H:%M")


def fetch(key, secret, after=None):
    """기록 받기. after(마지막 push 키)를 주면 그 뒤에 쌓인 것만 받는다 (push 키는 시간순)."""
    q = {"auth": secret}
    if after:
        q["orderBy"] = '"$key"'
        q["startAt"] = '"%s"' % after
    url = "%s/legion_log/%s.json?%s" % (fl.DB, key, urllib.parse.urlencode(q))
    try:
        with urllib.request.urlopen(url, timeout=30) as r:
            return json.loads(r.read().decode("utf-8") or "null") or {}
    except urllib.error.HTTPError as e:
        raise RuntimeError("읽기 실패 (%s). legion/db.secret 의 데이터베이스 비밀번호를 확인하세요." % e.code)


def last_key(log):
    ks = [k for k in log if k.startswith("-")]  # push 키만 ('_ruletest' 같은 수동 키 제외)
    return max(ks) if ks else None


def load(key, secret, days, log=None):
    if log is None:
        log = fetch(key, secret)
    since = dt.datetime.now(KST) - dt.timedelta(days=days)
    ev = []
    for v in log.values():
        t = kst(v.get("t", "")) if isinstance(v, dict) else None
        if t and t >= since:
            ev.append((t, v))
    ev.sort(key=lambda x: x[0])
    names = {}  # 기기 → 마지막으로 입력한 이름
    for t, v in ev:
        if v.get("who"):
            names[v.get("dev")] = v["who"]
    visits = [(t, v) for t, v in ev if v.get("k", "v") == "v"]
    edits = [(t, v) for t, v in ev if v.get("k") == "e"]
    devs = {}
    for t, v in visits:
        d = devs.setdefault(v.get("dev"), {"n": 0, "e": 0, "first": t, "last": t, "v": v})
        d["n"] += 1
        d["last"] = t
        d["v"] = v
    for t, v in edits:
        if v.get("dev") in devs:
            devs[v.get("dev")]["e"] += 1
    return {"ev": ev, "visits": visits, "edits": edits, "names": names, "devs": devs,
            "at": dt.datetime.now(KST)}


def oldnew(v):
    o = v.get("o") if v.get("o") not in (None, "") else "(빈칸)"
    n = v.get("n") if v.get("n") not in (None, "") else "(빈칸)"
    return "%s -> %s" % (o, n)


def screen_kind(v):
    return "모바일" if v.get("mob") else "PC"


# 표 열 정의
C_DEV = [("기기", 8, 0), ("이름", 10, 0), ("OS", 7, 0), ("브라우저", 8, 0), ("화면", 6, 0),
         ("접속", 4, 1), ("수정", 4, 1), ("처음", 11, 0), ("마지막", 11, 0), ("", 0, 0)]
C_EDIT = [("시각", 11, 0), ("이름", 10, 0), ("기기", 8, 0), ("대상", 12, 0), ("항목", 8, 0), ("변경", 0, 0)]
C_VISIT = [("시각", 11, 0), ("기기", 8, 0), ("이름", 10, 0), ("OS", 7, 0), ("브라우저", 8, 0),
           ("화면", 6, 0), ("창 폭", 5, 1), ("", 0, 0)]
C_DETAIL = [("시각", 11, 0), ("종류", 4, 0), ("내용", 0, 0)]


def dev_rows(D):
    out = []
    for k, d in sorted(D["devs"].items(), key=lambda x: x[1]["last"], reverse=True):
        v = d["v"]
        out.append((k, [k, D["names"].get(k, "-"), v.get("os"), v.get("br"), screen_kind(v), d["n"], d["e"] or "",
                        tm(d["first"]), tm(d["last"]), "관리자" if v.get("owner") else ""], bool(v.get("owner"))))
    return out


def edit_rows(D):
    return [(None, [tm(t), v.get("who") or "?", v.get("dev"), v.get("nm") or v.get("id"),
                    FIELD.get(v.get("f"), v.get("f")), oldnew(v)], False) for t, v in reversed(D["edits"])]


def visit_rows(D):
    return [(None, [tm(t), v.get("dev"), v.get("who") or D["names"].get(v.get("dev"), "-"), v.get("os"), v.get("br"),
                    screen_kind(v), v.get("w") or "", "관리자" if v.get("owner") else ""], bool(v.get("owner")))
            for t, v in reversed(D["visits"])]


def detail_rows(D, dev):
    out = []
    for t, v in reversed(D["ev"]):
        if v.get("dev") != dev:
            continue
        k = v.get("k", "v")
        if k == "v":
            txt = "%s %s %s%s" % (v.get("os"), v.get("br"), screen_kind(v), (" %spx" % v["w"]) if v.get("w") else "")
            out.append([tm(t), "접속", txt])
        elif k == "e":
            out.append([tm(t), "수정", "%s  %s  %s" % (v.get("nm") or v.get("id"), FIELD.get(v.get("f"), v.get("f")), oldnew(v))])
        elif k == "n":
            out.append([tm(t), "이름", "이름 입력: %s" % v.get("who")])
    return out


# ── 화면 ────────────────────────────────────────────────────────
class UI:
    TABS = ["기기", "수정", "접속"]

    def __init__(self, key, secret, days):
        self.key, self.secret, self.days = key, secret, days
        self.tab = 0
        self.sel = [0, 0, 0]
        self.top = [0, 0, 0]
        self.page = 10
        self.D = None
        self.log = None
        self.err = ""
        self.last = 0
        self.refresh()

    def refresh(self, full=False):
        """처음(또는 full)만 전체를 받고, 이후엔 마지막 기록 뒤에 쌓인 것만 받아 합친다."""
        try:
            if full or self.log is None:
                self.log = fetch(self.key, self.secret)
            else:
                self.log.update(fetch(self.key, self.secret, last_key(self.log)))
            self.rebuild()
            self.err = ""
        except Exception as e:  # noqa: BLE001
            self.err = str(e)
        self.last = time.time()

    def rebuild(self):
        if self.log is not None:
            self.D = load(self.key, self.secret, self.days, self.log)

    def rows(self):
        if not self.D:
            return [], C_DEV
        return [(dev_rows, C_DEV), (edit_rows, C_EDIT), (visit_rows, C_VISIT)][self.tab][0](self.D), \
            [C_DEV, C_EDIT, C_VISIT][self.tab]

    def lines(self, H, W):
        """화면 전체를 (줄 글자, 모양) 목록으로. 모양: bar tab tabon head sel dim sep foot err ''"""
        W = W - 1
        D = self.D
        L = []
        if D:
            others = sum(1 for d in D["devs"].values() if not d["v"].get("owner"))
            info = "최근 %d일   접속 %d회   기기 %d대 (관리자 제외 %d)   수정 %d건" % (
                self.days, len(D["visits"]), len(D["devs"]), others, len(D["edits"]))
            at = "갱신 %s" % D["at"].strftime("%H:%M:%S")
        else:
            info, at = "최근 %d일" % self.days, ""
        left = " 자유 레기온 접속 기록   " + info
        L.append((fit(left, W - dw(at) - 1) + at + " ", "bar"))
        tabs = []
        for i, n in enumerate(self.TABS):
            tabs.append((" %d %s " % (i + 1, n), "tabon" if i == self.tab else "tab"))
        L.append(tabs)

        rows, cols = self.rows()
        body = H - len(L) - 1  # 맨 아래 안내 한 줄
        detail = None
        if self.tab == 0 and rows:
            top_h = max(4, min(len(rows) + 1, body // 2))
            detail = body - top_h
            body = top_h
        L.append((row(cols, [c[0] for c in cols], W), "head"))
        n = body - 1
        self.page = max(1, n)
        s = self.sel[self.tab] = max(0, min(self.sel[self.tab], len(rows) - 1))
        tp = self.top[self.tab]
        if s < tp:
            tp = s
        if s >= tp + n:
            tp = s - n + 1
        self.top[self.tab] = tp = max(0, tp)
        for i in range(n):
            j = tp + i
            if j < len(rows):
                _, vals, dim = rows[j]
                L.append((row(cols, vals, W), "sel" if j == s else ("dim" if dim else "")))
            elif i == 0 and not rows:
                L.append(("  (기록 없음)" if D else "  불러오는 중…", "dim"))
            else:
                L.append(("", ""))
        if detail:
            dev = rows[s][0]
            name = D["names"].get(dev, "")
            title = "── 기기 %s%s 의 기록 (최근 %d일, 새것부터) " % (dev, (" · " + name) if name else "", self.days)
            L.append((title + "─" * max(0, W - dw(title)), "sep"))
            L.append((row(C_DETAIL, [c[0] for c in C_DETAIL], W), "head"))
            dr = detail_rows(D, dev)
            for i in range(detail - 2):
                L.append((row(C_DETAIL, dr[i], W) if i < len(dr) else "", ""))
        if self.err:
            L.append((fit(" " + self.err, W), "err"))
        else:
            nxt = max(0, int(AUTO - (time.time() - self.last)))
            L.append((fit(" ←→/1-3 탭   ↑↓ PgUp PgDn 이동   d 기간(%d일)   r 새 기록(%d초 뒤 자동)  R 전체   q 종료"
                          % (self.days, nxt), W), "foot"))
        return L[:H]

    def key_(self, k):
        import curses
        rows, _ = self.rows()
        t = self.tab
        if k in (ord("q"), ord("Q"), 27):
            return False
        if k in (curses.KEY_RIGHT, 9, ord("l")):
            self.tab = (t + 1) % 3
        elif k in (curses.KEY_LEFT, curses.KEY_BTAB, ord("h")):
            self.tab = (t - 1) % 3
        elif k in (ord("1"), ord("2"), ord("3")):
            self.tab = k - ord("1")
        elif k in (curses.KEY_DOWN, ord("j")):
            self.sel[t] += 1
        elif k in (curses.KEY_UP, ord("k")):
            self.sel[t] -= 1
        elif k == curses.KEY_NPAGE:
            self.sel[t] += self.page
        elif k == curses.KEY_PPAGE:
            self.sel[t] -= self.page
        elif k in (curses.KEY_HOME, ord("g")):
            self.sel[t] = 0
        elif k in (curses.KEY_END, ord("G")):
            self.sel[t] = len(rows) - 1
        elif k == ord("r"):
            self.refresh()
        elif k == ord("R"):
            self.refresh(full=True)
        elif k in (ord("d"), ord("D")):  # 기간만 바꿈 — 다시 받지 않음
            self.days = DAYS[(DAYS.index(self.days) + 1) % len(DAYS)] if self.days in DAYS else 30
            self.rebuild()
        self.sel[t] = max(0, self.sel[t])
        return True


def run_tui(ui):
    import curses
    import locale
    locale.setlocale(locale.LC_ALL, "")

    def main(scr):
        curses.curs_set(0)
        scr.timeout(1000)
        A = {"": curses.A_NORMAL, "head": curses.A_BOLD | curses.A_UNDERLINE, "sel": curses.A_REVERSE,
             "dim": curses.A_DIM, "foot": curses.A_DIM, "tab": curses.A_NORMAL,
             "tabon": curses.A_REVERSE | curses.A_BOLD, "bar": curses.A_REVERSE | curses.A_BOLD,
             "sep": curses.A_BOLD, "err": curses.A_BOLD}
        if curses.has_colors():
            curses.start_color()
            curses.use_default_colors()
            curses.init_pair(1, curses.COLOR_BLACK, curses.COLOR_CYAN)
            curses.init_pair(2, curses.COLOR_CYAN, -1)
            curses.init_pair(3, curses.COLOR_RED, -1)
            curses.init_pair(4, curses.COLOR_BLACK, curses.COLOR_GREEN)
            A["bar"] = curses.color_pair(1) | curses.A_BOLD
            A["sep"] = curses.color_pair(2) | curses.A_BOLD
            A["head"] = curses.color_pair(2) | curses.A_BOLD
            A["err"] = curses.color_pair(3) | curses.A_BOLD
            A["tabon"] = curses.color_pair(4) | curses.A_BOLD
        while True:
            if time.time() - ui.last >= AUTO:
                ui.refresh()
            H, W = scr.getmaxyx()
            scr.erase()
            for y, ln in enumerate(ui.lines(H, W)):
                try:
                    if isinstance(ln, list):  # 탭 줄
                        x = 1
                        for txt, st in ln:
                            scr.addstr(y, x, txt, A[st])
                            x += dw(txt) + 1
                    else:
                        scr.addstr(y, 0, ln[0], A[ln[1]])
                except curses.error:
                    pass
            scr.refresh()
            k = scr.getch()
            if k != -1 and not ui.key_(k):
                break

    curses.wrapper(main)


# ── 글자 출력 ───────────────────────────────────────────────────
def plain(D, args):
    W = 200
    if args.edits:
        if not D["edits"]:
            print("최근 %d일 수정 기록 없음" % args.days)
            return
        print(row(C_EDIT, [c[0] for c in C_EDIT], W).rstrip())
        for _, vals, _ in reversed(edit_rows(D)):
            print(row(C_EDIT, vals, W).rstrip())
        return
    if args.all:
        print(row(C_VISIT, [c[0] for c in C_VISIT], W).rstrip())
        for _, vals, _ in reversed(visit_rows(D)):
            print(row(C_VISIT, vals, W).rstrip())
        return
    if not D["visits"]:
        print("최근 %d일 접속 기록 없음" % args.days)
        return
    others = sum(1 for d in D["devs"].values() if not d["v"].get("owner"))
    print("최근 %d일: 접속 %d회 · 기기 %d대 (관리자 기기 제외 %d대)\n" % (args.days, len(D["visits"]), len(D["devs"]), others))
    print(row(C_DEV, [c[0] for c in C_DEV], W).rstrip())
    for _, vals, _ in dev_rows(D):
        print(row(C_DEV, vals, W).rstrip())
    if D["edits"]:
        print("\n최근 수정 %d건 (전체: --edits)" % len(D["edits"]))
        print(row(C_EDIT, [c[0] for c in C_EDIT], W).rstrip())
        for _, vals, _ in edit_rows(D)[:15]:
            print(row(C_EDIT, vals, W).rstrip())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--days", type=int, default=30, help="최근 며칠 (기본 30)")
    ap.add_argument("--plain", action="store_true", help="화면 대신 글자로 한 번 출력")
    ap.add_argument("--all", action="store_true", help="접속 한 건씩 모두 출력")
    ap.add_argument("--edits", action="store_true", help="수정 기록 전체 출력")
    args = ap.parse_args()
    key, secret = fl.legion_key(), db_secret()
    if args.plain or args.all or args.edits or not sys.stdout.isatty():
        try:
            D = load(key, secret, args.days)
        except RuntimeError as e:
            print(e)
            sys.exit(1)
        plain(D, args)
    else:
        run_tui(UI(key, secret, args.days))


if __name__ == "__main__":
    main()
