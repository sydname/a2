/* 레기온 현황. 레기온 자료는 저장소에 없고 Firebase legion/<비밀키>/ 에만 있다.
   비밀키는 링크의 #k=... 로 받아 이 브라우저에 기억 (# 뒤는 서버로 전송되지 않음). 키를 모르면 아무것도 못 읽음.
     data   : Actions 가 매일 수집 (scripts/fetch_legion.py) {generatedAt, members{id:{name,grade,className,level,ilv,cp,url,ok,hist}}}
     notes/<id> 특이사항 · add/<id> 페이지에서 추가 · del/<id> 페이지에서 삭제 (다음 수집 때 반영) */
(function () {
  "use strict";

  var GRADE_ORDER = { "군단장": 0, "엘리트장교": 1, "군단병": 2 };
  var URL_RE = /\/characters\/(\d+)\/([^\/?#\s]+)/;
  var DAY_MS = 86400000;

  var STATE = {
    data: null, fb: { notes: {}, memo: {}, age: {}, tz: {}, add: {}, del: {} }, fbOk: null,
    mode: "view", q: "", cls: "", open: {},
    view: "main",   // 열 때마다 본캐 탭부터
    // 가리기: "" 모두 보기 · "age" 나이만 · "info" 나이·시간대·특이사항 (화면 공유용, 이 브라우저에 기억)
    // 기본은 정보 가리기 — '모두 보기'를 누른 브라우저만 ""(빈 값)로 기억돼 펼쳐 보임
    hide: (function () { try { var v = localStorage.getItem("legion.hide"); return v == null ? "info" : v; } catch (e) { return "info"; } })(),
    csort: (function () { try { return localStorage.getItem("legion.csort") || "cls"; } catch (e) { return "cls"; } })(),
    sort: (function () { try { return JSON.parse(localStorage.getItem("legion.sort")) || null; } catch (e) { return null; } })() || { k: "cp", dir: -1 },
  };

  function el(tag, cls, html) { var n = document.createElement(tag); if (cls) n.className = cls; if (html != null) n.innerHTML = html; return n; }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function N(n) { return (n == null || n === "" || isNaN(n)) ? "–" : Math.round(Number(n)).toLocaleString("ko-KR"); }
  function hidAge() { return STATE.hide === "age" || STATE.hide === "info"; }
  function hidInfo() { return STATE.hide === "info"; }
  function hideToggle(rerender) {
    var box = el("div", "subtabs hidetg");
    [["", "모두 보기"], ["age", "나이 가리기"], ["info", "정보 가리기"]].forEach(function (o) {
      var b = el("button", STATE.hide === o[0] ? "active" : "", o[1]);
      if (o[0] === "info") b.title = "나이 · 시간대 · 특이사항 가리기";
      b.addEventListener("click", function () {
        STATE.hide = o[0];
        try { localStorage.setItem("legion.hide", o[0]); } catch (e) {}
        rerender();
      });
      box.appendChild(b);
    });
    return box;
  }
  function td(html, cls, title) { var n = el("td", cls || "", html); if (title) n.title = title; return n; }
  function memberId(server, cid) { return (server + "_" + cid).replace(/[.#$\[\]\/]/g, "_"); }
  function kstDate(ms) { return new Date(ms + 9 * 3600000).toISOString().slice(0, 10); }
  function fmtDT(iso) {
    var d = new Date(iso); if (isNaN(d)) return "";
    function p(n) { return (n < 10 ? "0" : "") + n; }
    return (d.getMonth() + 1) + "/" + d.getDate() + " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }

  // 7일 전(없으면 가장 오래된) 스냅샷 대비 변화
  function weekDelta(m, k) {
    var h = m.hist || [];
    if (h.length < 2 || m[k] == null) return null;
    var target = kstDate(Date.now() - 7 * DAY_MS), base = null;
    for (var i = h.length - 1; i >= 0; i--) { if (h[i].d <= target) { base = h[i]; break; } }
    if (!base) base = h[0];
    if (base.d === kstDate(Date.now()) || base[k] == null) return null;
    return { v: Number(m[k]) - Number(base[k]), from: base.d };
  }
  function deltaTd(d) {
    if (!d) return td("–", "dl zero");
    var cls = d.v > 0 ? "up" : d.v < 0 ? "down" : "zero";
    return td(d.v === 0 ? "0" : (d.v > 0 ? "▲" : "▼") + N(Math.abs(d.v)), "dl " + cls, d.from + " 대비");
  }

  // ---------- Firebase ----------
  var FB_CFG = window.AION2_FIREBASE || null, fbdb = null;
  function fbInit() {
    if (!FB_CFG || !window.firebase) { STATE.fbOk = false; return; }
    firebase.initializeApp(FB_CFG);
    fbdb = firebase.database();
    fbdb.ref("legion/" + KEY).on("value", function (s) {
      var v = s.val() || {};
      // notes = 구분(본캐 이름), memo = 특이사항, age = 나이, tz = 시간대 (나이·시간대는 사람 단위: 부캐는 본캐 값을 흐리게 보여줌)
      STATE.fb = { notes: v.notes || {}, memo: v.memo || {}, age: v.age || {}, tz: v.tz || {}, add: v.add || {}, del: v.del || {} };
      var d = v.data || { members: {} };
      STATE.data = { generatedAt: d.generatedAt, members: Object.keys(d.members || {}).map(function (id) { var m = d.members[id]; m.id = id; return m; }) };
      STATE.fbOk = true;
      if (!v.data && !v.roster) { noAccess("이 링크에는 레기온 자료가 없습니다. 받은 링크를 다시 확인하세요."); return; }
      logVisit();
      if (!document.querySelector(".note-inp:focus")) render();
    }, function () { STATE.fbOk = false; noAccess("레기온 자료를 읽을 수 없습니다. (관리자: Firebase 규칙에 legion 추가)"); });
  }
  // 접속 기록 (관리자만 봄): legion_log/<키>/<push id>. Firebase 규칙상 쓰기만 되고 읽기는 막혀 있어
  // 링크를 가진 사람도 기록을 볼 수 없다. 관리자는 Firebase 콘솔 또는 scripts/legion_visits.py 로 확인.
  // 기기 번호는 이 브라우저에 저장된 무작위 값. ?me 로 한 번 열면 그 기기는 관리자 기기로 표시.
  var LOGGED = false;
  function logVisit() {
    if (LOGGED || !fbdb) return;
    LOGGED = true;
    try {
      var dev = localStorage.getItem("legion.dev");
      if (!dev) { dev = Math.random().toString(36).slice(2, 10); localStorage.setItem("legion.dev", dev); }
      if (/[?&]me(=|&|$)/.test(location.search)) localStorage.setItem("legion.owner", "1");
      var ua = navigator.userAgent || "";
      var os = /Android/i.test(ua) ? "Android" : /iPhone|iPad|iPod/i.test(ua) ? "iOS" : /Windows/i.test(ua) ? "Windows" :
        /Mac OS X/i.test(ua) ? "Mac" : /Linux/i.test(ua) ? "Linux" : "기타";
      var br = /SamsungBrowser/i.test(ua) ? "삼성인터넷" : /KAKAOTALK/i.test(ua) ? "카카오톡" : /NAVER/i.test(ua) ? "네이버앱" :
        /Edg\//i.test(ua) ? "Edge" : /Whale/i.test(ua) ? "Whale" : /Firefox/i.test(ua) ? "Firefox" :
        /CriOS|Chrome/i.test(ua) ? "Chrome" : /Safari/i.test(ua) ? "Safari" : "기타";
      var rec = { k: "v", t: new Date().toISOString(), dev: dev, os: os, br: br, mob: !!MOBILE, w: screen.width || 0 };
      if (WHO) rec.who = WHO;
      if (localStorage.getItem("legion.owner")) rec.owner = true;
      fbdb.ref("legion_log/" + KEY).push(rec).catch(function () {});
    } catch (e) {}
  }
  function fbSet(path, val) {
    if (!fbdb) return;
    if (!WHO) { alert("위쪽에 이름을 먼저 입력해 주세요. (수정 기록에 남습니다)"); render(); return; }
    var parts = path.split("/"), kind = parts[0], id = parts[1];
    var old = STATE.fb[kind] ? STATE.fb[kind][id] : undefined;
    fbdb.ref("legion/" + KEY + "/" + path).set(val).then(function () { logEdit(kind, id, old, val); })
      .catch(function (e) { alert("저장 실패: " + (e && e.message)); });
  }
  // 수정 기록 (관리자만 봄): 누가(입력한 이름 + 기기 번호) 언제 무엇을 무엇에서 무엇으로
  function logEdit(kind, id, oldV, newV) {
    try {
      var short = function (v) { return v == null ? null : (typeof v === "object" ? (v.name || v.url || JSON.stringify(v)) : String(v)).slice(0, 120); };
      var m = ((STATE.data || {}).members || []).filter(function (x) { return x.id === id; })[0];
      var nm = m ? m.name : (newV && newV.name) || (oldV && oldV.name) || "";
      fbdb.ref("legion_log/" + KEY).push({
        k: "e", t: new Date().toISOString(), dev: localStorage.getItem("legion.dev") || "?", who: WHO,
        f: kind, id: id || "", nm: String(nm).slice(0, 40), o: short(oldV), n: short(newV),
      }).catch(function () {});
    } catch (e) {}
  }
  // 이름: 처음 한 번 입력, 이 브라우저에 기억. 수정 기록·접속 기록에 함께 남음 (본인이 적는 이름)
  var WHO = (function () { try { return localStorage.getItem("legion.who") || ""; } catch (e) { return ""; } })();
  function whoBox() {
    var box = el("div", "who-ask");
    box.innerHTML = "<b>이름(닉네임)을 입력해 주세요.</b> 구분·나이·특이사항을 고치면 누가 고쳤는지 기록에 남습니다. 이 브라우저에 한 번만 입력하면 됩니다.";
    var f = el("form"), i = el("input"), b = el("button", "", "확인");
    i.placeholder = "예: 감자밍"; i.maxLength = 20;
    f.appendChild(i); f.appendChild(b);
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      var v = i.value.trim();
      if (!v) return;
      WHO = v;
      try { localStorage.setItem("legion.who", v); } catch (x) {}
      if (fbdb) fbdb.ref("legion_log/" + KEY).push({ k: "n", t: new Date().toISOString(), dev: localStorage.getItem("legion.dev") || "?", who: v }).catch(function () {});
      render();
    });
    box.appendChild(f);
    return box;
  }
  function whoLine() {
    var sp = el("span", "who-now", " · " + esc(WHO) + " ");
    var c = el("a", "", "이름 변경"); c.href = "#";
    c.addEventListener("click", function (e) {
      e.preventDefault();
      WHO = ""; try { localStorage.removeItem("legion.who"); } catch (x) {}
      render();
    });
    sp.appendChild(c);
    return sp;
  }

  // ---------- 데이터 ----------
  function rows() {
    var del = STATE.fb.del, have = {}, out = [];
    ((STATE.data || {}).members || []).forEach(function (m) {
      have[m.id] = 1;
      if (!del[m.id]) out.push(m);
    });
    Object.keys(STATE.fb.add).forEach(function (id) {   // 추가했지만 아직 수집 전
      var a = STATE.fb.add[id];
      if (!have[id] && !del[id]) out.push({ id: id, name: a.name || "(수집 대기)", grade: a.grade || "", url: a.url, pending: true });
    });
    return out;
  }
  function sortVal(m, k) {
    if (k === "grade") return GRADE_ORDER[m.grade] != null ? GRADE_ORDER[m.grade] : 9;
    if (k === "dIlv") { var a = weekDelta(m, "ilv"); return a ? a.v : null; }
    if (k === "dCp") { var b = weekDelta(m, "cp"); return b ? b.v : null; }
    if (k === "gub") return noteOf(m);
    if (k === "alts") return GROUPS && GROUPS.alts[m.id] ? GROUPS.alts[m.id].length : 0;
    if (k === "tz") return String(STATE.fb.tz[m.id] || "");
    if (k === "age") return ageOf(m);
    if (k === "by") return birthYear(m);
    if (k === "name" || k === "className") return m[k] || "";
    return m[k] == null ? null : Number(m[k]);
  }
  function sorted(list) {
    var k = STATE.sort.k, dir = STATE.sort.dir;
    return list.slice().sort(function (a, b) {
      var x = sortVal(a, k), y = sortVal(b, k);
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      var c = typeof x === "string" ? x.localeCompare(y, "ko") : x - y;
      return c * dir || (Number(b.cp) || 0) - (Number(a.cp) || 0);
    });
  }

  // ---------- 화면 ----------
  var app = document.getElementById("app");
  document.getElementById("modeToggle").addEventListener("click", function (e) {
    var b = e.target.closest("button"); if (!b) return;
    STATE.mode = b.getAttribute("data-mode");
    Array.prototype.forEach.call(this.querySelectorAll("button"), function (x) { x.classList.toggle("active", x === b); });
    render();
  });

  // 요약 칸: 본캐/전체 + 직업별. 평균은 마우스오버 + 고른 칸의 평균을 아래 줄에.
  // 정렬: 인원순 / 직업순 (게임 직업 순서)
  var CLASS_ORDER = ["검성", "수호성", "살성", "궁성", "마도성", "정령성", "치유성", "호법성", "권성"];
  function statCards(list, label) {
    var wrap = el("div", "stats-wrap");
    var got = list.filter(function (m) { return m.cp != null; });
    function avg(a, k) { return a.length ? a.reduce(function (s, m) { return s + Number(m[k] || 0); }, 0) / a.length : null; }
    function tip(a) { return "평균 아이템레벨 " + N(avg(a, "ilv")) + "\n평균 전투력 " + N(avg(a, "cp")); }

    var head = el("div", "stats-head"), st = el("div", "subtabs csort");
    [["cls", "직업순"], ["n", "인원순"]].forEach(function (o) {
      var b = el("button", STATE.csort === o[0] ? "active" : "", o[1]);
      b.addEventListener("click", function () {
        STATE.csort = o[0];
        try { localStorage.setItem("legion.csort", o[0]); } catch (e) {}
        render();
      });
      st.appendChild(b);
    });
    head.appendChild(STATE.vtabs || el("span"));
    var right = el("div", "stats-right");
    right.appendChild(hideToggle(render));
    right.appendChild(st);
    head.appendChild(right);
    wrap.appendChild(head);

    var box = el("div", "stats");
    var main = el("div", "stat main" + (STATE.cls ? "" : " on") + " cls");
    main.innerHTML = '<div class="k">' + esc(label || "전체") + '</div><div class="v">' + list.length + "명</div>";
    main.title = tip(got);
    main.addEventListener("click", function () { STATE.cls = ""; render(); });
    box.appendChild(main);
    var by = {};
    got.forEach(function (m) { (by[m.className || "?"] = by[m.className || "?"] || []).push(m); });
    function ord(c) { var i = CLASS_ORDER.indexOf(c); return i < 0 ? 99 : i; }
    var keys = Object.keys(by).sort(STATE.csort === "cls" ?
      function (a, b) { return ord(a) - ord(b) || a.localeCompare(b, "ko"); } :
      function (a, b) { return by[b].length - by[a].length || ord(a) - ord(b); });
    keys.forEach(function (c) {
      var s = el("div", "stat cls" + (STATE.cls === c ? " on" : ""));
      s.innerHTML = '<div class="k">' + esc(c) + '</div><div class="v">' + by[c].length + "명</div>";
      s.title = tip(by[c]) + "\n눌러서 " + c + " 만 보기";
      s.addEventListener("click", function () { STATE.cls = STATE.cls === c ? "" : c; render(); });
      box.appendChild(s);
    });
    wrap.appendChild(box);

    var sel = STATE.cls && by[STATE.cls] ? by[STATE.cls] : got;
    wrap.appendChild(el("div", "stat-detail",
      "<b>" + esc(STATE.cls && by[STATE.cls] ? STATE.cls : (label || "전체")) + " " + (STATE.cls && by[STATE.cls] ? by[STATE.cls].length : list.length) + "명</b>" +
      "<span>평균 아이템레벨 <b>" + N(avg(sel, "ilv")) + "</b></span>" +
      "<span>평균 전투력 <b>" + N(avg(sel, "cp")) + "</b></span>" +
      (hidAge() ? "" : function () { var a = avgAge(STATE.cls && by[STATE.cls] ? by[STATE.cls] : list); return a ? "<span>평균 나이 <b>" + a.v.toFixed(1) + "세</b> (" + a.n + "명 입력)</span>" : '<span class="dim">평균 나이 — 출생년도 입력 시</span>'; }())));
    return wrap;
  }

  function adminBox() {
    var box = el("div", "admin");
    box.appendChild(el("h3", "", "레기온원 추가"));
    var f = el("form");
    var url = el("input", "url"); url.placeholder = "캐릭터정보실 주소 (https://aion2.plaync.com/ko-kr/characters/2010/…)";
    var name = el("input"); name.placeholder = "이름 (선택)"; name.size = 10;
    var grade = el("select");
    ["군단병", "엘리트장교", "군단장"].forEach(function (g) { grade.appendChild(new Option(g, g)); });
    var b = el("button", "", "추가");
    [url, name, grade, b].forEach(function (x) { f.appendChild(x); });
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      var m = URL_RE.exec(url.value.trim());
      if (!m) { alert("캐릭터정보실 주소 형식이 아닙니다.\n예: https://aion2.plaync.com/ko-kr/characters/2010/xxxx="); return; }
      var cid = decodeURIComponent(m[2]), id = memberId(m[1], cid);
      var u = "https://aion2.plaync.com/ko-kr/characters/" + m[1] + "/" + cid;
      if (STATE.fb.del[id]) fbSet("del/" + id, null);
      fbSet("add/" + id, { url: u, name: name.value.trim(), grade: grade.value, at: new Date().toISOString() });
      url.value = ""; name.value = "";
    });
    box.appendChild(f);
    var dels = Object.keys(STATE.fb.del);
    if (dels.length) {
      box.appendChild(el("h3", "", "삭제 예정 " + dels.length + "명"));
      var ul = el("ul");
      dels.forEach(function (id) {
        var li = el("li", "", esc(STATE.fb.del[id].name || id) + " ");
        var u = el("button", "", "되돌리기");
        u.addEventListener("click", function () { fbSet("del/" + id, null); });
        li.appendChild(u); ul.appendChild(li);
      });
      box.appendChild(ul);
    }
    box.appendChild(el("div", "hint",
      "추가·삭제는 바로 표에 반영되고, 아이템레벨·전투력은 <b>다음 자동 수집(매일 04:00)</b> 때 채워집니다. " +
      "가입·탈퇴가 많을 때는 공식 레기온원 페이지를 Ctrl+S 로 저장해서 관리자에게 주면 명단을 한 번에 갱신합니다."));
    return box;
  }

  // 본캐/부캐: 특이사항이 비었으면 본캐, 특이사항 = 본캐 이름이면 그 본캐의 부캐.
  // 정확히 같은 이름이 없으면 이름 일부가 겹치는 본캐가 딱 한 명일 때 그 본캐로 추정 (예: "감자" → 감자밍).
  function noteOf(m) { return String(STATE.fb.notes[m.id] || "").trim(); }
  function groups(all) {
    var mains = all.filter(function (m) { return !noteOf(m); });
    var byName = {}, alts = {}, loose = {}, orphans = [];
    mains.forEach(function (m) { byName[m.name] = m; alts[m.id] = []; });
    all.forEach(function (m) {
      var n = noteOf(m);
      if (!n) return;
      var owner = byName[n];
      if (!owner && n.length >= 2) {
        var c = mains.filter(function (x) { return x.name && (x.name.indexOf(n) >= 0 || n.indexOf(x.name) >= 0); });
        if (c.length === 1) { owner = c[0]; loose[m.id] = true; }
      }
      if (owner && owner.id !== m.id) alts[owner.id].push(m); else orphans.push(m);
    });
    var owner = {};
    Object.keys(alts).forEach(function (mid) { alts[mid].forEach(function (a) { owner[a.id] = mid; }); });
    return { mains: mains, alts: alts, loose: loose, orphans: orphans, owner: owner };
  }

  var GROUPS = null;
  // 나이: legion/<키>/age/<id> = 출생년도. 부캐는 본캐 값. 올해(KST) − 출생년도
  function birthYear(m) {
    var own = GROUPS && GROUPS.owner[m.id];
    var raw = String(STATE.fb.age[m.id] || (own && STATE.fb.age[own]) || "").trim();
    var y = parseInt(raw, 10);
    var now = Number(kstDate(Date.now()).slice(0, 4));
    // 두 자리: 94 → 1994, 01 → 2001 (올해 끝 두 자리 이하면 2000년대)
    if (/^\d{1,2}$/.test(raw)) y = y <= now % 100 ? 2000 + y : 1900 + y;
    return y >= 1900 && y <= now ? y : null;
  }
  function ageOf(m) { var y = birthYear(m); return y == null ? null : Number(kstDate(Date.now()).slice(0, 4)) - y; }
  // 평균 나이: 사람 단위 (본캐+부캐는 한 사람으로)
  function avgAge(list) {
    var seen = {}, sum = 0, n = 0;
    list.forEach(function (m) {
      var pid = (GROUPS && GROUPS.owner[m.id]) || m.id, a = ageOf(m);
      if (a == null || seen[pid]) return;
      seen[pid] = 1; sum += a; n++;
    });
    return n ? { v: sum / n, n: n } : null;
  }
  function hit(m, q) { return (m.name || "").indexOf(q) >= 0 || String(STATE.fb.memo[m.id] || "").indexOf(q) >= 0 || String(STATE.fb.tz[m.id] || "").indexOf(q) >= 0; }
  // 입력 칸 하나 (Firebase legion/<키>/<kind>/<id>). hint = 비었을 때 흐리게 보일 값
  function inputCell(kind, m, cls, max, hint) {
    var c = td("", cls), inp = el("input", "note-inp");
    inp.value = STATE.fb[kind][m.id] == null ? "" : String(STATE.fb[kind][m.id]);
    inp.placeholder = STATE.fbOk === false ? "(저장 불가)" : String(hint || "");
    inp.disabled = !STATE.fbOk || !WHO;
    inp.maxLength = max;
    if (kind === "age") inp.inputMode = "numeric";
    inp.addEventListener("change", function () { fbSet(kind + "/" + m.id, inp.value.trim() || null); });
    c.appendChild(inp);
    return c;
  }

  // entries: [{m, kind: "row"|"main"|"alt"|"head", rank, cnt, open, owner, loose, text}]
  function table(entries) {
    var edit = STATE.mode === "edit";
    var cols = [
      ["", "rk"], ["이름", "l nm2", "name"]].concat(STATE.view === "main" ? [["부캐", "alts", "alts"]] : []).concat([["계급", "l gr", "grade"], ["직업", "l cls", "className"],
      ["아이템레벨", "num", "ilv"], ["전투력", "num", "cp"], ["7일", "dl", "dCp"], ["구분", "l gub", "gub"], ["나이", "age", "age"], ["시간대", "l tz", "tz"], ["특이사항", "l note"],
    ]).filter(function (c) {
      return !(hidAge() && c[1] === "age") && !(hidInfo() && (c[1] === "l tz" || c[1] === "l note"));
    });
    if (edit) cols.push(["", "act"]);
    var t = el("table", "grid" + (hidInfo() ? " fill" : ""));
    var cg = el("colgroup");
    cols.forEach(function (c) { cg.appendChild(el("col", c[1].replace(/^l /, ""))); });
    t.appendChild(cg);
    var hr = el("tr");
    cols.forEach(function (c) {
      var on = c[2] && STATE.sort.k === c[2];
      var th = el("th", c[1] + (c[2] ? " sort" : "") + (on ? " on" : ""), esc(c[0]) + (on ? (STATE.sort.dir > 0 ? " ▲" : " ▼") : ""));
      if (c[2]) th.addEventListener("click", function () {
        STATE.sort = { k: c[2], dir: STATE.sort.k === c[2] ? -STATE.sort.dir : (/^(name|grade|className|gub|tz|age)$/.test(c[2]) ? 1 : -1) };
        try { localStorage.setItem("legion.sort", JSON.stringify(STATE.sort)); } catch (e) {}
        render();
      });
      hr.appendChild(th);
    });
    var thead = el("thead"); thead.appendChild(hr); t.appendChild(thead);
    var tb = el("tbody");
    var link = function (m, txt) { return '<a href="' + esc(m.url) + '" target="_blank" rel="noopener">' + esc(txt) + "</a>"; };
    entries.forEach(function (e) {
      if (e.kind === "head") {
        var hr2 = el("tr", "grp-head"), h = td(e.text, "l");
        h.colSpan = cols.length; hr2.appendChild(h); tb.appendChild(hr2); return;
      }
      var m = e.m;
      var tr = el("tr", (m.pending ? "pend " : m.ok === false ? "fail " : "") + (e.kind === "alt" ? "alt" : e.kind === "main" ? "mainrow" : ""));
      tr.appendChild(td(e.rank ? String(e.rank) : "", "rk"));
      var tip = m.pending ? "추가됨 · 다음 수집 때 반영" : m.ok === false ? "최근 수집 실패 (이전 값 표시)" : (m.level ? "Lv." + m.level : "");
      var nm = td("", "l nm2", tip);
      if (e.kind === "alt") {
        nm.innerHTML = '<span class="br">└</span> ' + link(m, m.name);
        if (e.loose) nm.title = "구분 '" + noteOf(m) + "' → " + e.owner + " 로 추정";
      } else {
        nm.innerHTML = link(m, m.name);
      }
      tr.appendChild(nm);
      if (STATE.view === "main") {
        var ac2 = td("", "alts");
        if (e.kind === "main" && e.cnt) {
          var b = el("button", "tg" + (e.open ? " on" : ""), "부캐" + e.cnt + (e.open ? " ▾" : " ▸"));
          b.title = "눌러서 부캐 " + (e.open ? "접기" : "보기");
          b.addEventListener("click", function () { STATE.open[m.id] = !STATE.open[m.id]; render(); });
          ac2.appendChild(b);
        }
        tr.appendChild(ac2);
      }
      var gc = m.grade === "군단장" ? "g-lead" : m.grade === "엘리트장교" ? "g-elite" : "";
      tr.appendChild(td('<span class="' + gc + '">' + esc(m.grade || "–") + "</span>", "l gr"));
      tr.appendChild(td(esc(m.className || "–"), "l cls"));
      var lowI = m.ilvNow != null && m.ilv != null && m.ilvNow < m.ilv;
      tr.appendChild(td(N(m.ilv) + (lowI ? '<span class="pvp">*</span>' : ""), "num",
        "최고 아이템레벨" + (lowI ? "\n최근 관측 " + N(m.ilvNow) + " — 다른 장비 착용 중, 최고값 유지" : "")));
      var low = m.cpNow != null && m.cp != null && m.cpNow < m.cp;
      tr.appendChild(td(N(m.cp) + (low ? '<span class="pvp">*</span>' : ""), "num",
        "최고 전투력" + (m.cpUp ? " (" + m.cpUp + " 갱신)" : "") + (low ? "\n최근 관측 " + N(m.cpNow) + " — 다른 장비 착용 중, 최고값 유지" : "")));
      tr.appendChild(deltaTd(weekDelta(m, "cp")));
      var own = GROUPS && GROUPS.owner[m.id];   // 부캐면 본캐 id
      tr.appendChild(inputCell("notes", m, "l gub", 40, e.kind === "main" ? "본캐" : ""));
      var agc = inputCell("age", m, "age", 4, own ? STATE.fb.age[own] || "" : "출생년"), ag = ageOf(m);
      agc.appendChild(el("span", "agev", ag == null ? "" : String(ag)));
      agc.title = "출생년도 입력 (94 또는 1994) → 올해 기준 나이" + (own && !STATE.fb.age[m.id] ? "\n부캐: 본캐의 출생년도 사용" : "");
      if (!hidAge()) tr.appendChild(agc);
      if (!hidInfo()) {
        tr.appendChild(inputCell("tz", m, "l tz", 30, own ? STATE.fb.tz[own] || "" : ""));
        tr.appendChild(inputCell("memo", m, "l note", 200, ""));
      }
      if (edit) {
        var ac = td("", "act"), x = el("button", "xbtn", "삭제");
        x.addEventListener("click", function () {
          if (!confirm(m.name + " 을(를) 레기온 명단에서 뺄까요? (관리 → 되돌리기 가능)")) return;
          if (m.pending) fbSet("add/" + m.id, null);
          else fbSet("del/" + m.id, { name: m.name, at: new Date().toISOString() });
        });
        ac.appendChild(x); tr.appendChild(ac);
      }
      tb.appendChild(tr);
    });
    t.appendChild(tb);
    return t;
  }

  // ---------- 모바일: 본캐만, 이름 · 직업 · 전투력 · 나이 (읽기 전용) ----------
  // 폭 700px 이하면 자동, ?m 이면 강제, ?pc 면 PC 화면
  var MOBILE = /[?&]m(=|&|$)/.test(location.search) ||
    (!/[?&]pc(=|&|$)/.test(location.search) && window.matchMedia && matchMedia("(max-width: 700px)").matches);
  var MSORT = (function () { try { return JSON.parse(localStorage.getItem("legion.msort")) || { k: "cp", dir: -1 }; } catch (e) { return { k: "cp", dir: -1 }; } })();
  function renderMobile() {
    var all = rows(), g = groups(all);
    GROUPS = g;
    document.body.classList.add("mobile");
    document.getElementById("sub").textContent = "본캐 " + g.mains.length + "명 · 매일 04:00 갱신";
    var mt = document.getElementById("modeToggle"); if (mt) mt.style.display = "none";
    app.innerHTML = "";
    if (!WHO) app.appendChild(whoBox()); else document.getElementById("sub").appendChild(whoLine());
    var list = g.mains.slice().sort(function (a, b) {
      var x = sortVal(a, MSORT.k), y = sortVal(b, MSORT.k);
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      var c = typeof x === "string" ? x.localeCompare(y, "ko") : x - y;
      return c * MSORT.dir || (Number(b.cp) || 0) - (Number(a.cp) || 0);
    });
    var t = el("table", "mgrid"), hr = el("tr");
    [["이름", "name", "l"], ["직업", "className", "l"], ["전투력", "cp", "num"]].concat(hidAge() ? [] : [["년생", "by", "num"]]).forEach(function (c) {
      var on = MSORT.k === c[1];
      var th = el("th", c[2] + (on ? " on" : ""), c[0] + (on ? (MSORT.dir > 0 ? " ▲" : " ▼") : ""));
      th.addEventListener("click", function () {
        MSORT = { k: c[1], dir: on ? -MSORT.dir : (c[1] === "cp" ? -1 : 1) };
        try { localStorage.setItem("legion.msort", JSON.stringify(MSORT)); } catch (e) {}
        renderMobile();
      });
      hr.appendChild(th);
    });
    var th0 = el("thead"); th0.appendChild(hr); t.appendChild(th0);
    var tb = el("tbody");
    list.forEach(function (m) {
      var tr = el("tr");
      tr.appendChild(td('<a href="' + esc(m.url) + '" target="_blank" rel="noopener">' + esc(m.name) + "</a>", "l nm"));
      tr.appendChild(td(esc(m.className || "–"), "l"));
      tr.appendChild(td(N(m.cp), "num"));
      var by = birthYear(m);
      if (!hidAge()) tr.appendChild(td(by == null ? "–" : String(by).slice(2), "num", by == null ? "" : by + "년생 · " + ageOf(m) + "세"));
      tb.appendChild(tr);
    });
    t.appendChild(tb);
    app.appendChild(t);
    var f = el("p", "mfoot", '머리글을 누르면 정렬 · <a href="?pc">PC 화면</a>');
    app.appendChild(f);
    var hb = hideToggle(renderMobile); hb.classList.add("mhide");
    app.appendChild(hb);
  }

  function render() {
    if (!STATE.data) return;
    if (MOBILE) return renderMobile();
    var all = rows(), g = groups(all), isMain = STATE.view === "main";
    GROUPS = g;
    var gen = STATE.data.generatedAt;
    document.getElementById("sub").textContent = "공식 캐릭터정보실에서 매일 04:00(KST) 자동 수집" + (gen ? " · 마지막 " + fmtDT(gen) : "");
    app.innerHTML = "";
    if (!WHO) app.appendChild(whoBox()); else document.getElementById("sub").appendChild(whoLine());
    if (STATE.fbOk === false)
      app.appendChild(el("div", "warn", "저장할 수 없습니다. (Firebase 연결 문제)"));
    if (STATE.mode === "edit") app.appendChild(adminBox());

    var vt = el("div", "subtabs vtabs");
    [["main", "본캐 " + g.mains.length], ["all", "전체 " + all.length]].forEach(function (v) {
      var b = el("button", STATE.view === v[0] ? "active" : "", esc(v[1]));
      b.addEventListener("click", function () {
        STATE.view = v[0];
        render();
      });
      vt.appendChild(b);
    });
    STATE.vtabs = vt;
    app.appendChild(statCards(isMain ? g.mains : all, isMain ? "본캐" : "전체"));

    var bar = el("div", "lg-bar"), q = el("input");
    q.type = "search"; q.placeholder = isMain ? "본캐·부캐 이름 · 특이사항 검색" : "이름 · 구분 · 특이사항 검색"; q.value = STATE.q;
    q.addEventListener("input", function () { STATE.q = q.value; drawTable(); });
    bar.appendChild(q);
    var cnt = el("span", "cnt"); bar.appendChild(cnt);
    if (isMain) {
      var anyOpen = g.mains.some(function (m) { return STATE.open[m.id]; });
      var ob = el("button", "openall", anyOpen ? "모두 접기" : "모두 펼치기");
      ob.addEventListener("click", function () {
        STATE.open = {};
        if (!anyOpen) g.mains.forEach(function (m) { STATE.open[m.id] = true; });
        render();
      });
      bar.appendChild(ob);
    }
    app.appendChild(bar);
    var scroll = el("div", "table-scroll"); app.appendChild(scroll);

    function drawTable() {
      var qq = STATE.q.trim(), entries = [];
      if (!isMain) {
        sorted(all.filter(function (m) {
          if (STATE.cls && m.className !== STATE.cls) return false;
          return !qq || hit(m, qq) || noteOf(m).indexOf(qq) >= 0;
        })).forEach(function (m, i) { entries.push({ m: m, kind: "row", rank: i + 1 }); });
        cnt.textContent = entries.length + "명" + (STATE.cls ? " · " + STATE.cls : "");
      } else {
        var rank = 0, shownAlts = 0;
        sorted(g.mains.filter(function (m) { return !STATE.cls || m.className === STATE.cls; })).forEach(function (m) {
          var al = g.alts[m.id] || [];
          var hitAlt = qq && al.some(function (a) { return hit(a, qq); });
          if (qq && !hit(m, qq) && !hitAlt) return;
          var open = !!STATE.open[m.id] || hitAlt;
          entries.push({ m: m, kind: "main", rank: ++rank, cnt: al.length, open: open });
          if (open) sorted(al).forEach(function (a) { shownAlts++; entries.push({ m: a, kind: "alt", owner: m.name, loose: g.loose[a.id] }); });
        });
        if (g.orphans.length && !STATE.cls && !qq) {
          entries.push({ kind: "head", text: "본캐를 못 찾은 캐릭터 " + g.orphans.length + "명 — 구분에 본캐 이름을 정확히 적어 주세요" });
          sorted(g.orphans).forEach(function (m) { entries.push({ m: m, kind: "row" }); });
        }
        cnt.textContent = "본캐 " + rank + "명" + (STATE.cls ? " · " + STATE.cls : "") + (shownAlts ? " · 부캐 " + shownAlts + "명 펼침" : "");
      }
      scroll.innerHTML = ""; scroll.appendChild(table(entries));
    }
    drawTable();
    app.appendChild(el("p", "tbl-note", isMain ?
      "아이템레벨·전투력 = 최고값 (낮게 관측되면 무시, * 표시), 7일 = 전투력 상승분. 나이 칸엔 출생년도 입력. 본캐 = 구분이 빈 캐릭터. 부캐는 구분에 본캐 이름을 적으면 그 본캐 아래로 묶입니다. 부캐 칸을 누르면 부캐 펼치기, 이름을 누르면 캐릭터정보실. 나이·시간대는 본캐에 적으면 부캐에도 흐리게 보입니다." :
      "아이템레벨·전투력 = 지금까지의 최고값 (PvP 장비 등으로 낮게 관측되면 무시, * 표시). 7일 = 일주일 전 대비 전투력 상승분 (기록이 쌓이기 전엔 가장 오래된 기록 대비). 머리글을 누르면 정렬. 이름을 누르면 캐릭터정보실."));
  }

  // 비밀키: #k=... → localStorage. 주소창에서 키는 지움 (화면 공유·캡처 때 노출 방지)
  var KEY = (function () {
    var m = location.hash.match(/[#&]k=([A-Za-z0-9_-]{16,})/), k = null;
    try { k = m ? m[1] : localStorage.getItem("legion.key"); if (m) localStorage.setItem("legion.key", k); } catch (e) { k = m && m[1]; }
    if (m && history.replaceState) history.replaceState(null, "", location.pathname + location.search);
    return k;
  })();
  function noAccess(msg) {
    app.innerHTML = '<div class="empty">' + esc(msg) + "</div>";
  }
  if (!KEY) noAccess("레기온 관리자에게 받은 링크로 열어주세요.");
  else fbInit();
})();
