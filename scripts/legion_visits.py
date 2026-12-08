#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
레기온 페이지 접속 기록 보기 (관리자 전용).

기록은 Firebase legion_log/<레기온 비밀키>/ 에 쌓인다. 규칙상 읽기가 막혀 있어 링크를 가진 사람도 못 보고,
관리자 권한(데이터베이스 비밀번호)으로만 읽을 수 있다.

  준비 (한 번): Firebase 콘솔 → 프로젝트 설정 → 서비스 계정 → 데이터베이스 비밀번호 → 표시 → 복사
              → legion/db.secret 파일에 붙여넣기 (git 제외 폴더)
  실행:        python3 scripts/legion_visits.py [--days 30]          기기별 접속 요약 + 최근 수정
              python3 scripts/legion_visits.py --edits [--days 30]  수정 기록 전체
              python3 scripts/legion_visits.py --all                접속 한 건씩 전부

이름(who)은 본인이 페이지에서 입력한 값 (거짓일 수 있음). 기기 번호는 브라우저마다 무작위.
"""
import argparse
import datetime as dt
import json
import os
import sys
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fetch_legion as fl  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KST = dt.timezone(dt.timedelta(hours=9))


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


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--days", type=int, default=30, help="최근 며칠 (기본 30)")
    ap.add_argument("--all", action="store_true", help="접속 한 건씩 모두 출력")
    ap.add_argument("--edits", action="store_true", help="수정 기록 전체 출력")
    args = ap.parse_args()
    key = fl.legion_key()
    url = "%s/legion_log/%s.json?auth=%s" % (fl.DB, key, urllib.parse.quote(db_secret()))
    try:
        with urllib.request.urlopen(url, timeout=30) as r:
            log = json.loads(r.read().decode("utf-8") or "null") or {}
    except urllib.error.HTTPError as e:
        print("읽기 실패 (%s). legion/db.secret 의 데이터베이스 비밀번호를 확인하세요." % e.code)
        sys.exit(1)

    since = dt.datetime.now(KST) - dt.timedelta(days=args.days)
    rows = []
    for v in log.values():
        t = kst(v.get("t", ""))
        if t and t >= since:
            rows.append((t, v))
    rows.sort(key=lambda x: x[0])
    if not rows:
        print("최근 %d일 접속 기록 없음" % args.days)
        return

    visits = [(t, v) for t, v in rows if v.get("k", "v") == "v"]
    edits = [(t, v) for t, v in rows if v.get("k") == "e"]
    names = {}  # 기기 → 마지막으로 입력한 이름
    for t, v in rows:
        if v.get("who"):
            names[v.get("dev")] = v["who"]
    FIELD = {"notes": "구분", "age": "나이", "tz": "시간대", "memo": "특이사항", "add": "명단 추가", "del": "명단 삭제"}

    def show_edits(lst):
        for t, v in lst:
            print("%s  %-8s(%s)  %-10s %-6s %s → %s" % (
                t.strftime("%m/%d %H:%M"), v.get("who") or "?", v.get("dev"), v.get("nm") or v.get("id"),
                FIELD.get(v.get("f"), v.get("f")), v.get("o") if v.get("o") is not None else "(빈칸)",
                v.get("n") if v.get("n") is not None else "(빈칸)"))

    if args.edits:
        if not edits:
            print("최근 %d일 수정 기록 없음" % args.days)
        show_edits(edits)
        return

    if args.all:
        rows = visits
        for t, v in rows:
            print("%s  기기 %s  %-8s %-7s %-6s %s%s" % (t.strftime("%m/%d %H:%M"), v.get("dev"), v.get("who") or names.get(v.get("dev"), "-"), v.get("os"), v.get("br"),
                                                "모바일화면" if v.get("mob") else "PC화면", "  (관리자)" if v.get("owner") else ""))
        return

    if not visits:
        print("최근 %d일 접속 기록 없음" % args.days)
    rows = visits
    devs = {}
    for t, v in rows:
        d = devs.setdefault(v.get("dev"), {"n": 0, "first": t, "last": t, "v": v})
        d["n"] += 1
        d["last"] = t
        d["v"] = v
    others = [k for k, d in devs.items() if not d["v"].get("owner")]
    print("최근 %d일: 접속 %d회 · 기기 %d대 (관리자 기기 제외 %d대)\n" % (args.days, len(rows), len(devs), len(others)))
    print("%-9s %-10s %-8s %-7s %5s  %-11s  %-11s" % ("기기", "이름", "OS", "브라우저", "횟수", "처음", "마지막"))
    for k, d in sorted(devs.items(), key=lambda x: x[1]["last"], reverse=True):
        v = d["v"]
        print("%-9s %-10s %-8s %-7s %5d  %-11s  %-11s%s" % (k, names.get(k, "-"), v.get("os"), v.get("br"), d["n"],
                                                          d["first"].strftime("%m/%d %H:%M"), d["last"].strftime("%m/%d %H:%M"),
                                                          "  ← 관리자" if v.get("owner") else ""))
    if edits:
        print("\n최근 수정 %d건 (전체: --edits)" % len(edits))
        show_edits(edits[-15:])


if __name__ == "__main__":
    main()
