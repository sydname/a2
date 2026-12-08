#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
배포: 캐릭터 관리(party) + 자유 레기온 현황(legion) 두 페이지만 새 계정 저장소에 올린다.

작업은 이 저장소에서 하고, 배포 저장소에는 배포할 때마다 커밋 1개 + 태그(v1, v2, …)만 쌓인다.
작업 중 커밋 기록은 넘어가지 않는다. 작성자 patate, 이메일은 새 계정의 noreply 주소.

  준비 (한 번, deploy/ 폴더는 git 제외):
    deploy/target.txt   배포 저장소 "아이디/저장소" (예: patate/a2)
    deploy/token        새 계정의 토큰 (Fine-grained, 그 저장소만, Contents: Read and write)
  실행:
    python3 scripts/deploy.py --dry   올릴 파일만 deploy/build/ 에 만들어 보기 (푸시 안 함)
    python3 scripts/deploy.py "메모"  만들고 vN 으로 푸시 (메모는 생략 가능, 커밋 메시지에 붙음)
"""
import io
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.request
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEP = os.path.join(ROOT, "deploy")
BUILD = os.path.join(DEP, "build")
NAME = "patate"

# 배포에 들어가는 파일 (docs/ 기준). party_sync.zip 은 scripts/party 에서 새로 만든다.
FILES = [
    ".nojekyll", "style.css", "firebase-config.js",
    "party/index.html", "party/party.css", "party/party.js",
    "legion/index.html", "legion/legion.css", "legion/legion.js",
]
ZIP_SRC = ["party_sync.ps1", "setup.cmd", "start.cmd", "test.cmd", "README.md"]
# 배포물에 있으면 안 되는 것 (있으면 중단)
BANNED = re.compile(r"sydname|sydne|gmail|Young KIM|if-robotics", re.I)

ROOT_INDEX = """<!DOCTYPE html>
<html lang="ko"><head><meta charset="UTF-8">
<meta http-equiv="refresh" content="0; url=./party/">
<title>🥔 캐릭터 관리</title></head>
<body><a href="./party/">🥔 캐릭터 관리</a></body></html>
"""


def read(p):
    with open(p, encoding="utf-8") as f:
        return f.read().strip()


def main():
    dry = "--dry" in sys.argv
    try:
        target = read(os.path.join(DEP, "target.txt"))
    except FileNotFoundError:
        print(__doc__)
        sys.exit(2)
    owner, repo = target.split("/", 1)
    site = "https://%s.github.io/%s/" % (owner.lower(), repo) if repo.lower() != owner.lower() + ".github.io" \
        else "https://%s/" % repo.lower()

    # 1) 만들기
    shutil.rmtree(BUILD, ignore_errors=True)
    os.makedirs(BUILD)
    for f in FILES:
        dst = os.path.join(BUILD, f)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copy(os.path.join(ROOT, "docs", f), dst)
    with open(os.path.join(BUILD, "index.html"), "w", encoding="utf-8") as fp:
        fp.write(ROOT_INDEX)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for f in ZIP_SRC:
            data = open(os.path.join(ROOT, "scripts", "party", f), "rb").read()
            data = re.sub(rb"https://sydname\.github\.io/a2/", site.encode(), data)
            z.writestr(f, data)
    with open(os.path.join(BUILD, "party", "party_sync.zip"), "wb") as fp:
        fp.write(buf.getvalue())

    # 2) 검사: 개인정보 흔적
    bad = []
    for dp, _, fs in os.walk(BUILD):
        for f in fs:
            p = os.path.join(dp, f)
            if f.endswith(".zip"):
                with zipfile.ZipFile(p) as z:
                    texts = [(f + ":" + n, z.read(n).decode("utf-8", "replace")) for n in z.namelist()]
            else:
                texts = [(os.path.relpath(p, BUILD), open(p, encoding="utf-8", errors="replace").read())]
            for nm, t in texts:
                for i, ln in enumerate(t.splitlines(), 1):
                    if BANNED.search(ln):
                        bad.append("%s:%d: %s" % (nm, i, ln.strip()[:100]))
    for dp, _, fs in os.walk(BUILD):
        for f in sorted(fs):
            p = os.path.join(dp, f)
            print("  %-28s %8d" % (os.path.relpath(p, BUILD), os.path.getsize(p)))
    if bad:
        print("\n개인정보로 보이는 글자가 있어 중단합니다:\n  " + "\n  ".join(bad))
        sys.exit(1)
    print("\n배포 주소: %s  (party/, legion/)" % site)
    if dry:
        print("--dry: 푸시하지 않음 (%s)" % os.path.relpath(BUILD, ROOT))
        return

    # 3) 이전 배포 위에 vN 커밋 + 태그 푸시
    token = read(os.path.join(DEP, "token"))
    req = urllib.request.Request("https://api.github.com/users/" + owner, headers={"Authorization": "Bearer " + token})
    uid = json.load(urllib.request.urlopen(req, timeout=30))["id"]
    email = "%d+%s@users.noreply.github.com" % (uid, owner)
    env = dict(os.environ, GIT_AUTHOR_NAME=NAME, GIT_AUTHOR_EMAIL=email, GIT_COMMITTER_NAME=NAME,
               GIT_COMMITTER_EMAIL=email, TZ="UTC", GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1")

    url = "https://x-access-token:%s@github.com/%s.git" % (token, target)

    def git(*a, ok=False):
        r = subprocess.run(["git", *a], cwd=BUILD, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        if r.returncode and not ok:
            print("git %s 실패:\n%s" % (a[0], r.stdout.replace(token, "***")))
            shutil.rmtree(os.path.join(BUILD, ".git"), ignore_errors=True)
            sys.exit(1)
        return r

    try:
        git("init", "-q", "-b", "main")
        n = 0
        if git("fetch", "-q", url, "main", ok=True).returncode == 0:  # 빈 저장소면 실패 → v1
            git("reset", "-q", "FETCH_HEAD")  # 이전 배포 위에, 파일은 이번 빌드 그대로
            n = int(git("rev-list", "--count", "FETCH_HEAD").stdout.strip())
        git("add", "-A")
        if n and git("diff", "--cached", "--quiet", ok=True).returncode == 0:
            print("\n바뀐 것이 없어 배포하지 않음 (현재 v%d)" % n)
            return
        ver = "v%d" % (n + 1)
        note = " ".join(a for a in sys.argv[1:] if a != "--dry").strip()
        git("commit", "-q", "-m", ver + (" " + note if note else ""))
        git("tag", ver)
        git("push", "-q", url, "main", "refs/tags/" + ver)
    finally:
        shutil.rmtree(os.path.join(BUILD, ".git"), ignore_errors=True)  # 토큰 쓴 흔적 남기지 않음
    print("%s 배포 완료 → 1~2분 뒤 %s" % (ver, site))


if __name__ == "__main__":
    main()
