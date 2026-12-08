#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
레기온원 명단 가져오기: 공식 홈페이지 레기온원 페이지를 저장한 HTML → Firebase legion/<비밀키>/roster
(레기온 자료는 저장소에 올리지 않는다. 로컬 사본 legion/roster.json 도 git 제외)

  1) 로그인 후 https://aion2.plaync.com/ko-kr/my/guild/member 를 열고 Ctrl+S ("웹페이지, 전체")
  2) python3 scripts/legion_import.py "레기온 인원 _ AION2-NC.html"

본인 캐릭터는 페이지에서 my/profile 로만 연결돼 ID 가 없으므로 characters.json 에서 같은 이름을 찾아 채운다.
한두 명 추가/삭제는 레기온 페이지에서 직접 (legion/<키>/add, del) — 이 명단 위에 덧씌워진다.
명단을 새로 올리면 이미 반영된 add 와, 새 명단에 없는 사람의 del 은 정리한다.
"""
import json
import os
import re
import sys
import urllib.parse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "legion", "roster.json")


def member_id(server, cid):
    # Firebase 키로도 쓰므로 금지 문자 치환
    return re.sub(r"[.#$\[\]/]", "_", "%s_%s" % (server, cid))


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(1)
    html = open(sys.argv[1], encoding="utf-8").read()
    own = {}
    try:
        for c in json.load(open(os.path.join(ROOT, "characters.json"), encoding="utf-8"))["characters"]:
            m = re.search(r"/characters/(\d+)/([^/?#\s]+)", c.get("url", ""))
            if m:
                own[c.get("label")] = (m.group(1), urllib.parse.unquote(m.group(2)))
    except Exception:
        pass

    items = re.findall(r'<li class="guild-member-items[^"]*">(.*?)</li>', html, re.S)
    if not items:
        print("레기온원 목록을 찾지 못했습니다. 레기온원 페이지를 '웹페이지, 전체' 로 저장했는지 확인하세요.")
        sys.exit(1)
    members, missing = [], []
    for it in items:
        def g(pat):
            m = re.search(pat, it)
            return m.group(1).strip() if m else ""
        name = g(r'class="nickname">([^<]*)<')
        href = g(r'href="([^"]+)"')
        m = re.search(r"/character/(\d+)/([^/]+)/", href)
        if m:
            server, cid = m.group(1), urllib.parse.unquote(m.group(2))
        elif name in own:
            server, cid = own[name]
        else:
            missing.append(name)
            continue
        members.append({
            "id": member_id(server, cid), "name": name,
            "grade": g(r'class="grade[^"]*">([^<]*)<'), "className": g(r'class="class">([^<]*)<'),
            "url": "https://aion2.plaync.com/ko-kr/characters/%s/%s" % (server, cid),
        })
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    import fetch_legion as fl
    key = fl.legion_key()
    old = set((fl.fb("GET", key, "roster") or {}).keys())
    new = {m["id"] for m in members}
    fl.fb("PUT", key, "roster", {m["id"]: {k: m[k] for k in ("name", "grade", "className", "url")} for m in members})
    for mid in (fl.fb("GET", key, "add") or {}):
        if mid in new:
            fl.fb("DELETE", key, "add/" + mid)
    for mid in (fl.fb("GET", key, "del") or {}):
        if mid not in new:
            fl.fb("DELETE", key, "del/" + mid)
    json.dump({"members": members}, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("명단 %d명 → Firebase (로컬 사본 %s)" % (len(members), os.path.relpath(OUT, ROOT)))
    if old:
        print("  새로 들어옴 %d명, 빠짐 %d명" % (len(new - old), len(old - new)))
    if missing:
        print("  주소를 못 찾아 제외: %s (페이지에서 직접 추가하세요)" % ", ".join(missing))


if __name__ == "__main__":
    main()
