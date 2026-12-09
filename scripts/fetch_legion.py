#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
레기온 현황 수집기. 레기온 자료는 저장소에 두지 않고 Firebase legion/<비밀키>/ 에만 둔다.

  legion/<키>/roster/<id>  명단 (scripts/legion_import.py 가 HTML 에서 올림)
  legion/<키>/add/<id>     페이지에서 추가      legion/<키>/del/<id>   페이지에서 삭제
  legion/<키>/notes/<id>   구분 (페이지)          legion/<키>/data       이 스크립트 결과 {generatedAt, members{id:{...,hist}}}

전투력·아이템레벨은 "최고 기록" 으로 관리: PvP 장비로 바꿔 끼면 낮게 보이므로, 관측값이 기존보다 낮으면 무시하고
기존 최고값 유지. cp/ilv = 최고값, cpNow/ilvNow = 이번에 관측된 값, cpUp/ilvUp = 최고값이 마지막으로 오른 날 (KST).
hist 의 값도 그날까지의 최고값 → 7일 변화량은 상승분만 나온다.

비밀키: 환경변수 LEGION_KEY (GitHub Actions Secrets) 또는 legion/secret.key (로컬, git 제외).
저장소가 Public 이라 Actions 로그도 공개 → 이름·수치는 출력하지 않는다 (--verbose 로컬 확인용).

  python3 scripts/fetch_legion.py [--verbose]
"""
import argparse
import datetime as dt
import json
import os
import random
import re
import sys
import time
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fetch  # noqa: E402  (http_get_json / BASE 재사용)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB = "https://a2-tracker-default-rtdb.asia-southeast1.firebasedatabase.app"
URL_RE = re.compile(r"/characters/(\d+)/([^/?#\s]+)")
KEEP_DAYS = 60


def legion_key():
    k = os.environ.get("LEGION_KEY", "").strip()
    if not k:
        p = os.path.join(ROOT, "legion", "secret.key")
        if os.path.exists(p):
            k = open(p, encoding="utf-8").read().strip()
    if not re.match(r"^[A-Za-z0-9_-]{16,}$", k or ""):
        print("비밀키가 없습니다 (LEGION_KEY 또는 legion/secret.key)", file=sys.stderr)
        sys.exit(2)
    return k


def member_id(server, cid):
    return re.sub(r"[.#$\[\]/]", "_", "%s_%s" % (server, cid))


def fb(method, key, path, body=None):
    url = "%s/legion/%s/%s.json" % (DB, key, path)
    data = None if body is None else json.dumps(body, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(url, data=data, method=method, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode("utf-8") or "null")


def stat(info, t):
    for s in ((info.get("stat") or {}).get("statList") or []):
        if s.get("type") == t:
            return s.get("value")
    return None


def roster(key):
    by_id = {}
    for mid, m in (fb("GET", key, "roster") or {}).items():
        by_id[mid] = dict(m, id=mid, src="roster")
    for _k, a in (fb("GET", key, "add") or {}).items():
        m = URL_RE.search((a or {}).get("url", ""))
        if not m:
            continue
        mid = member_id(m.group(1), urllib.parse.unquote(m.group(2)))
        if mid not in by_id:
            by_id[mid] = {"id": mid, "name": a.get("name") or "", "grade": a.get("grade") or "",
                          "className": "", "url": a["url"], "src": "add"}
    dels = fb("GET", key, "del") or {}
    return [m for mid, m in by_id.items() if mid not in dels]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--verbose", action="store_true", help="이름·수치 출력 (로컬 확인용, Actions 에서 쓰지 말 것)")
    args = ap.parse_args()
    key = legion_key()
    log = (lambda *a: print(*a)) if args.verbose else (lambda *a: None)

    prev = (fb("GET", key, "data") or {}).get("members") or {}
    # 날짜는 게임 하루 기준 (KST 05시 초기화): 04시 수집분은 전날 밤까지 논 결과라 전날 날짜로 기록
    gday = dt.datetime.utcnow() + dt.timedelta(hours=9) - dt.timedelta(hours=5)
    today = gday.strftime("%Y-%m-%d")
    cutoff = (gday - dt.timedelta(days=KEEP_DAYS)).strftime("%Y-%m-%d")
    members = roster(key)
    if not members:
        print("명단이 비어 있습니다 (legion_import.py 로 먼저 올리세요)", file=sys.stderr)
        sys.exit(1)
    out, fails = {}, 0
    for i, m in enumerate(members):
        sm = URL_RE.search(m["url"])
        server, cid = sm.group(1), urllib.parse.unquote(sm.group(2))
        old = prev.get(m["id"], {})
        rec = {"grade": m.get("grade", ""), "url": m["url"], "src": m.get("src")}
        try:
            info = fetch.http_get_json("/api/character/info",
                                       {"lang": "ko", "characterId": cid, "serverId": server},
                                       "%s/ko-kr/characters/%s/%s" % (fetch.BASE, server, cid))
            p = info.get("profile") or {}
            rec.update({
                "name": p.get("characterName") or m.get("name"), "className": p.get("className") or m.get("className"),
                "level": p.get("characterLevel"), "cp": p.get("combatPower"),
                "ilv": p.get("itemLevel") or stat(info, "ItemLevel"), "img": p.get("profileImage"),
                "ok": True, "at": dt.datetime.utcnow().replace(microsecond=0).isoformat() + "Z",
            })
            log("  [OK]   %-10s %s  ilv %s  cp %s" % (rec["name"], rec["className"], rec["ilv"], rec["cp"]))
        except Exception as e:  # noqa: BLE001
            fails += 1
            # 에러 메시지에 캐릭터 ID 가 들어가므로 Actions 로그엔 순번만
            print("  [FAIL] #%d %s" % (i + 1, type(e).__name__), file=sys.stderr)
            log("         %s : %s" % (m.get("name"), e))
            rec.update({k: old.get(k) for k in ("name", "className", "level", "cp", "ilv", "img", "at")})
            rec["name"] = rec["name"] or m.get("name")
            rec["className"] = rec["className"] or m.get("className")
            rec["ok"] = False
        hist = [h for h in (old.get("hist") or []) if h.get("d", "") >= cutoff and h.get("d") != today]
        # 최고값 유지 (전투력·아이템레벨): 오늘 이전 기록 + 이전 값 중 최대. 낮게 관측되면 무시
        for k, up in (("cp", "cpUp"), ("ilv", "ilvUp")):
            nums = [n for n in [old.get(k)] + [h.get(k) for h in hist] if isinstance(n, (int, float))]
            peak = max(nums) if nums else None
            if rec.get("ok"):
                now_v = rec.get(k)
                rec[k + "Now"] = now_v
                if peak is not None and (now_v is None or now_v < peak):
                    rec[k] = peak
                    rec[up] = old.get(up)
                else:
                    rec[up] = today if (peak is None or now_v > peak) else old.get(up)
            else:
                rec[k + "Now"] = old.get(k + "Now")
                rec[up] = old.get(up)
        if rec.get("ok"):
            hist.append({"d": today, "ilv": rec.get("ilv"), "cp": rec.get("cp")})
        rec["hist"] = hist
        out[m["id"]] = rec
        if i < len(members) - 1:
            time.sleep(random.uniform(1.2, 2.5))

    if fails == len(members):
        print("전원 실패 — 기존 데이터 유지", file=sys.stderr)
        sys.exit(1)
    fb("PUT", key, "data", {"generatedAt": dt.datetime.utcnow().replace(microsecond=0).isoformat() + "Z", "members": out})
    print("레기온원 %d명 수집 (실패 %d)" % (len(out), fails))


if __name__ == "__main__":
    main()
