/* 성역 본부 파티 — 포스(교대) 자동 편성.
   자료는 Firebase legion/<비밀키>/sanct/ 에만 있다 (레기온 페이지와 같은 키, #k=... 링크 또는 이 브라우저에 기억된 키).
     players/<pid> : {name, on, o, chars: {<cid>: {n 닉네임, c 직업, p 전투력, o 순서, on 참여, lid 레기온 캐릭터 id}}}
     ov/<cid>      : 수동 배치 {f 포스 번호(0부터, -1 = 제외), p "A"|"B"}
     cfg           : {forces 포스 수(0 = 자동), bm 본캐 기준 전투력, ba 부캐 기준 전투력}
   ?demo 로 열면 예시 자료로 이 브라우저 안에서만 동작 (저장 안 됨).

   편성 규칙:
     정렬 — 1.수호성 → 2.치유성 → 3.검성 → 4.호법성 → 5.본캐 딜러 → 6.부캐 딜러, 같은 순위는 전투력 높은 순
            (그래도 같으면 본캐 → 부캐1 → 부캐2, 그다음 플레이어 순서)
     포스 — 같은 플레이어가 이미 있거나 10명이 찬 포스는 제외. 남은 포스 중
            (본캐 딜러는: 본캐 딜러 수 × 1000 + 본캐 탱커 수 × 100 + 인원 — 본캐 딜러를 포스마다 고르게)
            (같은 역할 수 × 1000) + (본캐면 그 포스 본캐 수 × 100) + 인원 수 가 가장 작은 포스
            (역할 수: 수호성/치유성/호법성은 같은 직업, 검성은 수호성+검성, 딜러는 0)
     파티 — 포스가 정해진 뒤 포스 안에서 나눈다 (내부 값 A = 1파티, B = 2파티)
            1파티 탱커: 전투력 높은 수호성, 수호성이 없으면 전투력 1M 이상 검성 (그보다 낮은 검성은 불가)
            2파티 탱커: 남은 수호성(전투력 낮은 쪽), 없으면 남은 검성 중 전투력 낮은 쪽
            치유성은 파티마다 1명씩, 호법성도 있으면 파티마다 1명씩 (1파티는 본캐 우선)
            나머지는 본캐 → 1파티, 부캐 → 2파티 (자리가 없으면 반대쪽). 본캐끼리 버프를 몰아받기 위함
     칸 순서 — 1칸 탱커, 2·3칸 딜러, 4칸 호법성(있으면), 5칸 치유성
     조건 — 포스당 10명, 파티마다 탱커(수호/검성)·치유성 1명 이상, 호법성 2명 이상이면 1·2파티에 나눠서 */
(function () {
  "use strict";

  var CLASSES = ["수호성", "검성", "치유성", "호법성", "살성", "궁성", "마도성", "정령성", "권성"];
  var ROLE_ORDER = { "수호성": 0, "검성": 1, "딜러": 2, "호법성": 3, "치유성": 4 };
  var SIZE = 10, PSIZE = 5;
  var DEMO = /[?&]demo(=|&|$)/.test(location.search);

  var STATE = {
    tab: (function () {
      var m = location.search.match(/[?&]tab=(roster|force|check)/); if (m) return m[1];
      try { return localStorage.getItem("sanct.tab") || "roster"; } catch (e) { return "roster"; }
    })(),
    data: { players: {}, ov: {}, cfg: {} },
    legion: null,      // {mains:[{id,name,cls,cp,alts:[...]}], byId:{}}
    fbOk: null, adjust: false, loaded: false,
  };

  // ---------- 유틸 ----------
  function el(tag, cls, html) { var n = document.createElement(tag); if (cls) n.className = cls; if (html != null) n.innerHTML = html; return n; }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function uid() { return Math.random().toString(36).slice(2, 9); }
  function roleOf(c) { return ["수호성", "검성", "치유성", "호법성"].indexOf(c) >= 0 ? c : "딜러"; }
  function roleShort(r) { return { "수호성": "수호", "검성": "검성", "치유성": "치유", "호법성": "호법", "딜러": "딜러" }[r] || r; }
  // 전투력 표기: 806k · 1.2M · 1.25M
  function fmtP(p) {
    if (p == null || p === "" || isNaN(p)) return "–";
    var v = Math.abs(Number(p)), sg = Number(p) < 0 ? "-" : "";
    if (v >= 1e6) return sg + (v / 1e6).toFixed(2).replace(/\.?0+$/, "") + "M";
    if (v >= 1000) return sg + Math.round(v / 1000) + "k";
    return sg + Math.round(v);
  }
  // "800k" · "1.2M" · "1250000" · "125만" · "1250"(천 단위) 모두 받음
  function parseP(s) {
    s = String(s || "").replace(/[,\s]/g, "").toLowerCase();
    if (!s) return null;
    var unit = (s.match(/(k|m|만)$/) || [])[1]; s = s.replace(/(k|m|만)$/, "");
    var v = parseFloat(s);
    if (isNaN(v)) return null;
    if (unit === "k") return Math.round(v * 1000);
    if (unit === "m") return Math.round(v * 1e6);
    if (unit === "만") return Math.round(v * 10000);
    if (v < 10000) return Math.round(v * 1000);
    return Math.round(v);
  }
  function sortedVals(obj) {
    return Object.keys(obj || {}).map(function (k) { var v = obj[k] || {}; v._id = k; return v; })
      .sort(function (a, b) { return (a.o || 0) - (b.o || 0); });
  }
  function cfg() {
    var c = STATE.data.cfg || {};
    return { forces: Number(c.forces) || 0, bm: Number(c.bm) || 1200000, ba: Number(c.ba) || 800000 };
  }

  // ---------- 저장 ----------
  var FB_CFG = window.AION2_FIREBASE || null, fbdb = null, KEY = null;
  var WHO = (function () { try { return localStorage.getItem("legion.who") || ""; } catch (e) { return ""; } })();

  function setLocal(path, val) {
    var parts = path.split("/"), o = STATE.data;
    for (var i = 0; i < parts.length - 1; i++) { if (!o[parts[i]] || typeof o[parts[i]] !== "object") o[parts[i]] = {}; o = o[parts[i]]; }
    if (val == null) delete o[parts[parts.length - 1]]; else o[parts[parts.length - 1]] = val;
  }
  function save(path, val, what) {
    if (DEMO || !fbdb) { setLocal(path, JSON.parse(JSON.stringify(val == null ? null : val))); render(); return; }
    if (!WHO) { alert("위쪽에 이름을 먼저 입력해 주세요. (수정 기록에 남습니다)"); render(); return; }
    fbdb.ref("legion/" + KEY + "/sanct/" + path).set(val == null ? null : val)
      .then(function () {
        try {
          fbdb.ref("legion_log/" + KEY).push({ k: "e", t: new Date().toISOString(), dev: localStorage.getItem("legion.dev") || "?",
            who: WHO, f: "sanct", id: path.slice(0, 60), nm: String(what || "").slice(0, 60) }).catch(function () {});
        } catch (e) {}
      })
      .catch(function (e) { alert("저장 실패: " + (e && e.message)); });
  }

  // ---------- 편성 ----------
  function participants() {
    var out = [];
    sortedVals(STATE.data.players).forEach(function (pl, pord) {
      if (pl.on === false) return;
      // 플레이어명이 "닉네임[서버]" 이면, 서버가 안 적힌 캐릭터 닉네임에 [서버]를 붙임 (레기온 밖 사람용)
      var srv = (String(pl.name || "").match(/\[([^\]]+)\]\s*$/) || [])[1];
      sortedVals(pl.chars).forEach(function (ch, idx) {
        if (ch.on === false || !String(ch.n || "").trim()) return;
        out.push({
          pid: pl._id, player: String(pl.name || "?").replace(/\s*\[[^\]]+\]\s*$/, ""), cid: ch._id,
          n: srv && !/\[[^\]]+\]\s*$/.test(ch.n) ? String(ch.n).trim() + "[" + srv + "]" : ch.n, c: ch.c || "", role: roleOf(ch.c),
          p: Number(ch.p) || 0, main: idx === 0, kind: idx === 0 ? "본캐" : "부캐" + idx, idx: idx, pord: pord,
        });
      });
    });
    return out;
  }
  function autoForces(list) {
    var per = {};
    list.forEach(function (c) { per[c.pid] = (per[c.pid] || 0) + 1; });
    var mx = 0; Object.keys(per).forEach(function (k) { mx = Math.max(mx, per[k]); });
    return Math.max(1, mx);
  }
  function prio(c) {
    return { "수호성": 1, "치유성": 2, "검성": 3, "호법성": 4 }[c.role] || (c.main ? 5 : 6);
  }
  function compose() {
    var list = participants(), C = cfg();
    var F = C.forces || autoForces(list);
    var forces = [], waiting = [], excluded = [];
    for (var i = 0; i < F; i++) forces.push({ idx: i, m: [] });
    var order = list.slice().sort(function (a, b) { return prio(a) - prio(b) || b.p - a.p || a.idx - b.idx || a.pord - b.pord; });
    var ov = STATE.data.ov || {};
    function cnt(arr, fn) { var n = 0; arr.forEach(function (x) { if (fn(x)) n++; }); return n; }
    // 정렬 순서대로: 수동 배치(📌)는 그 자리에, 나머지는 자동 (고정 하나로 앞 사람들 배치가 흔들리지 않게)
    order.forEach(function (c) {
      var o = ov[c.cid];
      if (o && o.f === -1) { c.pinned = true; excluded.push(c); return; }
      if (o && o.f >= 0 && o.f < F) {
        c.pinned = true; c.party = o.p === "B" ? "B" : "A"; c.force = o.f;
        forces[o.f].m.push(c); return;
      }
      var best = -1, bestS = Infinity;
      forces.forEach(function (f, fi) {
        var fm = f.m, s;
        if (fm.length >= SIZE || fm.some(function (x) { return x.pid === c.pid; })) s = 100000;
        else {
          var pr = prio(c), rc = 0;
          if (pr === 1) rc = cnt(fm, function (x) { return x.role === "수호성"; });
          else if (pr === 2) rc = cnt(fm, function (x) { return x.role === "치유성"; });
          else if (pr === 3) rc = cnt(fm, function (x) { return x.role === "수호성" || x.role === "검성"; });
          else if (pr === 4) rc = cnt(fm, function (x) { return x.role === "호법성"; });
          if (pr === 5) {
            // 본캐 딜러: 본캐 딜러가 적은 포스 → (같으면) 본캐 탱커가 적은 포스 → 인원 적은 포스
            // 딜량 딜러 > 탱커 > 호법·치유 라서, 본캐가 호법·치유뿐인 포스에 본캐 딜러가 먼저 가게
            s = cnt(fm, function (x) { return x.main && x.role === "딜러"; }) * 1000 +
                cnt(fm, function (x) { return x.main && isTank(x); }) * 100 + fm.length;
          } else s = rc * 1000 + (c.main ? cnt(fm, function (x) { return x.main; }) * 100 : 0) + fm.length;
        }
        if (s < bestS) { bestS = s; best = fi; }
      });
      if (best < 0 || bestS >= 100000) { waiting.push(c); return; }
      c.force = best;
      forces[best].m.push(c);
    });
    rebalance(forces);
    forces.forEach(function (f) { splitParties(f.m); f.check = checkForce(f, C); });
    return { F: F, auto: !C.forces, forces: forces, waiting: waiting, excluded: excluded, total: list.length, C: C };
  }
  // 배정 후 보정: 같은 플레이어의 캐릭터끼리 포스를 맞바꿔서 본캐 딜러를 포스마다 고르게.
  // (정렬 순서상 본캐 딜러는 늦게 배정돼서, 같은 플레이어 부캐가 이미 다른 포스를 차지해 한 포스로 몰리기 쉬움)
  // 탱커·치유 조건이 나빠지는 맞바꾸기는 하지 않음. 📌 고정은 건드리지 않음
  function rebalance(forces) {
    if (forces.length < 2) return;
    function n(m, fn) { return m.filter(fn).length; }
    function cost() {
      var md = forces.map(function (f) { return n(f.m, function (x) { return x.main && x.role === "딜러"; }); });
      var mean = md.reduce(function (a, b) { return a + b; }, 0) / forces.length, c = 0;
      forces.forEach(function (f, i) {
        var m = f.m;
        c += Math.max(0, 2 - n(m, function (x) { return x.role === "치유성"; })) * 10000;
        c += Math.max(0, 2 - n(m, isTank)) * 10000;
        c += Math.max(0, 1 - n(m, function (x) { return x.role === "수호성" || (x.role === "검성" && x.p >= TANK_SWORD_MIN); })) * 10000;
        c += (md[i] - mean) * (md[i] - mean) * 100;
        c += Math.pow(n(m, function (x) { return x.main && isTank(x); }), 2);   // 본캐 탱커도 살짝 분산
      });
      return c;
    }
    function swap(fa, x, fb, y) {
      fa.m[fa.m.indexOf(x)] = y; fb.m[fb.m.indexOf(y)] = x;
      x.force = fb.idx; y.force = fa.idx;
    }
    var base = cost(), guard = 0, improved = true;
    while (improved && guard++ < 100) {
      improved = false;
      outer:
      for (var i = 0; i < forces.length; i++) for (var a = 0; a < forces[i].m.length; a++) {
        var x = forces[i].m[a]; if (x.pinned) continue;
        for (var j = 0; j < forces.length; j++) { if (j === i) continue;
          for (var b = 0; b < forces[j].m.length; b++) {
            var y = forces[j].m[b]; if (y.pinned || y.pid !== x.pid) continue;
            swap(forces[i], x, forces[j], y);
            var c = cost();
            if (c < base - 1e-9) { base = c; improved = true; break outer; }
            swap(forces[i], y, forces[j], x);
          }
        }
      }
    }
  }
  function isTank(x) { return x.role === "수호성" || x.role === "검성"; }
  function byP(desc) { return function (a, b) { return desc ? b.p - a.p : a.p - b.p; }; }
  // 파티의 탱커: 1파티는 전투력 높은 수호성(없으면 높은 검성), 2파티는 낮은 수호성(없으면 낮은 검성)
  // 1파티 탱커가 될 수 있는 검성 기준 (이보다 낮은 검성은 1파티 탱커 불가)
  var TANK_SWORD_MIN = 1000000;
  function tankOf(ms, party) {
    var ord = party === "A" ? mainFirst : byP(false);
    var g = ms.filter(function (x) { return x.role === "수호성"; }).sort(ord);
    if (g.length) return g[0];
    var k = ms.filter(function (x) { return x.role === "검성" && (party !== "A" || x.p >= TANK_SWORD_MIN); }).sort(ord);
    return k[0] || null;
  }
  // 본캐 먼저(전투력 높은 순) / 부캐 먼저(전투력 높은 순)
  function mainFirst(a, b) { return (b.main ? 1 : 0) - (a.main ? 1 : 0) || b.p - a.p; }
  function altFirst(a, b) { return (a.main ? 1 : 0) - (b.main ? 1 : 0) || b.p - a.p; }
  // 본캐는 웬만하면 1파티로 (본캐끼리 버프를 몰아받음). 역할 칸(탱커·치유·호법)은 파티마다 먼저 채움
  function splitParties(fm) {
    var P = { A: [], B: [] }, free = [];
    fm.forEach(function (c) { if (c.pinned && c.party) P[c.party].push(c); else free.push(c); });
    function room(p) { return P[p].length < PSIZE; }
    function take(c, p) { P[p].push(c); c.party = p; free.splice(free.indexOf(c), 1); }
    // 탱커
    if (room("A") && !tankOf(P.A, "A")) {
      var t1 = tankOf(free, "A"); if (t1) take(t1, "A");
    }
    if (room("B") && !P.B.some(isTank)) {
      var t2 = tankOf(free, "B"); if (t2) take(t2, "B");
    }
    // 치유성 · 호법성: 파티마다 1명씩 (1파티는 본캐 우선, 2파티는 부캐 우선)
    ["치유성", "호법성"].forEach(function (r) {
      ["A", "B"].forEach(function (p) {
        if (!room(p) || P[p].some(function (x) { return x.role === r; })) return;
        var c = free.filter(function (x) { return x.role === r; }).sort(p === "A" ? mainFirst : altFirst)[0];
        if (c) take(c, p);
      });
    });
    // 나머지: 본캐는 1파티부터, 부캐는 2파티부터 (자리가 없으면 반대쪽)
    free.slice().sort(mainFirst).forEach(function (c) {
      var want = c.main ? "A" : "B", other = want === "A" ? "B" : "A";
      take(c, room(want) || !room(other) ? want : other);
    });
  }
  function checkForce(f, C) {
    var m = f.m, A = m.filter(function (x) { return x.party === "A"; }), B = m.filter(function (x) { return x.party === "B"; });
    function n(arr, fn) { return arr.filter(fn).length; }
    var per = {}, dup = 0;
    m.forEach(function (x) { per[x.pid] = (per[x.pid] || 0) + 1; });
    m.forEach(function (x) { if (per[x.pid] > 1) dup++; });
    var r = {
      count: m.length, dup: dup, a: A.length, b: B.length,
      mains: n(m, function (x) { return x.main; }),
      mainDps: n(m, function (x) { return x.main && x.role === "딜러"; }),
      alts: n(m, function (x) { return !x.main; }),
      aTank: tankOf(A, "A") ? 1 : 0,
      bTank: n(B, isTank),
      aHeal: n(A, function (x) { return x.role === "치유성"; }),
      bHeal: n(B, function (x) { return x.role === "치유성"; }),
      ho: n(m, function (x) { return x.role === "호법성"; }),
      hoA: n(A, function (x) { return x.role === "호법성"; }),
      hoB: n(B, function (x) { return x.role === "호법성"; }),
      sum: 0,
    };
    m.forEach(function (x) { r.sum += x.p; });
    r.avg = m.length ? r.sum / m.length : 0;
    r.hoOk = r.ho >= 2 ? (r.hoA >= 1 && r.hoB >= 1) : true;
    r.hoText = r.ho >= 2 ? (r.hoOk ? "분배 OK" : "확인 필요") : "OK (" + r.ho + "명)";
    r.partyOk = r.a <= PSIZE && r.b <= PSIZE;
    if (r.dup > 0) r.status = "확인 필요 (중복)";
    else if (!r.partyOk) r.status = "확인 필요 (파티 5명 초과)";
    else if (r.count < SIZE) r.status = "모집 중 (" + (SIZE - r.count) + "명 부족)";
    else r.status = (r.aTank >= 1 && r.bTank >= 1 && r.aHeal >= 1 && r.bHeal >= 1 && r.hoOk) ? "OK" : "확인 필요";
    r.ok = r.status === "OK";
    // 모집 가이드
    r.vacant = Math.max(0, SIZE - r.count);
    r.needATank = Math.max(0, 1 - r.aTank); r.needBTank = Math.max(0, 1 - r.bTank);
    r.needAHeal = Math.max(0, 1 - r.aHeal); r.needBHeal = Math.max(0, 1 - r.bHeal);
    r.needSum = r.needATank + r.needBTank + r.needAHeal + r.needBHeal;
    r.rec = Math.max(0, r.vacant - r.needSum);
    r.vsBase = r.count ? Math.round(r.avg - (r.mains * C.bm + r.alts * C.ba) / r.count) : 0;
    var req = [];
    if (r.needATank) req.push("1파티 탱커 " + r.needATank);
    if (r.needBTank) req.push("2파티 탱커 " + r.needBTank);
    if (r.needAHeal) req.push("1파티 치유 " + r.needAHeal);
    if (r.needBHeal) req.push("2파티 치유 " + r.needBHeal);
    if (r.vacant === 0) r.guide = r.needSum === 0 ? "모집 완료" : "정원 충족 (역할 조정 필요)";
    else r.guide = "총 " + r.vacant + "명 모집 (" + (req.length ? "필수: " + req.join(" ") + (r.rec ? " / " : "") : "") + (r.rec ? "딜러·호법 " + r.rec : "") + ")";
    return r;
  }

  // ---------- 레기온 명단 (불러오기용) ----------
  function loadLegion() {
    if (!fbdb) return;
    Promise.all([fbdb.ref("legion/" + KEY + "/data/members").once("value"), fbdb.ref("legion/" + KEY + "/notes").once("value"),
      fbdb.ref("legion/" + KEY + "/del").once("value")])
      .then(function (r) {
        var mem = r[0].val() || {}, notes = r[1].val() || {}, del = r[2].val() || {};
        var all = Object.keys(mem).filter(function (id) { return !del[id]; }).map(function (id) {
          var m = mem[id]; return { id: id, name: m.name, cls: m.className, cp: m.cp, note: String(notes[id] || "").trim() };
        });
        var byName = {}, byId = {};
        all.forEach(function (m) { byName[m.name] = m; byId[m.id] = m; m.alts = []; });
        var mains = [];
        all.forEach(function (m) {
          if (!m.note) mains.push(m);
          else if (byName[m.note] && !byName[m.note].note) byName[m.note].alts.push(m);
        });
        mains.forEach(function (m) { m.alts.sort(function (a, b) { return (b.cp || 0) - (a.cp || 0); }); });
        mains.sort(function (a, b) { return a.name.localeCompare(b.name, "ko"); });
        STATE.legion = { mains: mains, byId: byId, byName: byName };
        if (STATE.loaded && STATE.tab === "roster" && !focused()) render();
      }).catch(function () {});
  }

  // ---------- 화면 ----------
  var app = document.getElementById("app");
  // 입력 중에는 다시 그리지 않고, 입력칸을 벗어나면 밀린 갱신을 그린다
  app.addEventListener("focusout", function () {
    setTimeout(function () { if (STATE.pending && !focused()) { STATE.pending = false; render(); } }, 0);
  });
  function focused() { var a = document.activeElement; return a && app.contains(a) && /INPUT|SELECT|TEXTAREA/.test(a.tagName); }
  document.getElementById("tabToggle").addEventListener("click", function (e) {
    var b = e.target.closest("button"); if (!b) return;
    STATE.tab = b.getAttribute("data-tab");
    try { localStorage.setItem("sanct.tab", STATE.tab); } catch (x) {}
    render();
  });

  // "자유검[하달]" → 닉네임 + 작은 서버 표시
  function nickHtml(n) {
    var m = String(n || "").match(/^(.*?)\s*\[([^\]]+)\]\s*$/);
    return m ? esc(m[1]) + '<span class="srv">[' + esc(m[2]) + "]</span>" : esc(n);
  }
  function roleTag(c) {
    var r = roleOf(c);
    var t = r === "딜러" && c ? roleShort(r) + "·" + c.replace(/성$/, "") : roleShort(r);
    return '<span class="role r-' + r + '">' + esc(t) + "</span>";
  }

  function whoBox() {
    var box = el("div", "who-ask");
    box.innerHTML = "<b>이름(닉네임)을 입력해 주세요.</b> 편성을 고치면 누가 고쳤는지 기록에 남습니다. 레기온 페이지와 같이 쓰여서 한 번만 입력하면 됩니다.";
    var f = el("form"), i = el("input"), b = el("button", "", "확인");
    i.placeholder = "예: 감자밍"; i.maxLength = 20;
    f.appendChild(i); f.appendChild(b);
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      var v = i.value.trim(); if (!v) return;
      WHO = v; try { localStorage.setItem("legion.who", v); } catch (x) {}
      render();
    });
    box.appendChild(f);
    return box;
  }

  function render() {
    if (!STATE.loaded) return;
    Array.prototype.forEach.call(document.querySelectorAll("#tabToggle button"), function (b) {
      b.classList.toggle("active", b.getAttribute("data-tab") === STATE.tab);
    });
    var R = compose();
    app.innerHTML = "";
    if (DEMO) app.appendChild(el("div", "warn", STATE.realLegion ?
      "테스트 모드 — 레기온 명단은 실제 자료, 편성은 저장되지 않습니다 (새로고침하면 사라짐)." + (STATE.legion ? "" : " 레기온 명단 불러오는 중…") :
      "예시 모드 (?demo) — 고쳐도 저장되지 않습니다."));
    else if (!WHO) app.appendChild(whoBox());
    if (STATE.fbOk === false) app.appendChild(el("div", "warn", "저장할 수 없습니다. (Firebase 연결 문제)"));
    if (STATE.tab === "roster") renderRoster(R);
    else if (STATE.tab === "force") renderForce(R);
    else renderCheck(R);
  }

  // ===== 탭 1: 파티원 입력 =====
  function renderRoster(R) {
    var players = sortedVals(STATE.data.players);
    var list = participants();
    // 요약
    var by = { "수호성": 0, "검성": 0, "치유성": 0, "호법성": 0, "딜러": 0 };
    list.forEach(function (c) { by[c.role]++; });
    var stats = el("div", "stats");
    function stat(k, v, s) { stats.appendChild(el("div", "stat", '<div class="k">' + k + '</div><div class="v">' + v + "</div>" + (s ? '<div class="s">' + s + "</div>" : ""))); }
    stat("참여 플레이어", players.filter(function (p) { return p.on !== false; }).length + "명", "등록 " + players.length + "명");
    stat("참여 캐릭터", list.length + "명", "포스 " + R.F + "개 · 정원 " + R.F * SIZE + "명");
    Object.keys(by).forEach(function (r) { stat('<span class="role r-' + r + '">' + roleShort(r) + "</span>", by[r] + "명"); });
    app.appendChild(stats);

    // 도구줄
    var bar = el("div", "lg-bar");
    var addB = el("button", "btn", "＋ 플레이어 추가");
    addB.addEventListener("click", function () {
      var pid = uid(), c1 = uid();
      var chars = {}; chars[c1] = { n: "", c: "", p: null, o: 0 };
      save("players/" + pid, { name: "", on: true, o: Date.now(), chars: chars }, "플레이어 추가");
    });
    bar.appendChild(addB);
    if (players.length) {
      var clr = el("button", "btn ghost danger", "전부 삭제");
      clr.addEventListener("click", function () {
        if (!confirm("파티원 " + players.length + "명과 수동 배치를 모두 삭제할까요? (되돌릴 수 없음)")) return;
        save("players", null, "전부 삭제 (" + players.length + "명)");
        save("ov", null);
        STATE.pick = null;
      });
      bar.appendChild(clr);
    }
    if (STATE.legion) {
      var have = {};
      players.forEach(function (p) { sortedVals(p.chars).forEach(function (c) { if (c.lid) have[c.lid] = 1; }); });
      // 본캐 닉네임 입력 → 그 본캐 + 전투력 80만 이상 부캐 중에서 골라 추가
      var imp = el("form", "sx-imp"), inp = el("input", "sx-inp imp"), dl = el("datalist"), go = el("button", "btn", "레기온에서 불러오기");
      inp.placeholder = "본캐 닉네임"; inp.setAttribute("list", "sxMains"); inp.autocomplete = "off";
      dl.id = "sxMains";
      // 선택지: 아직 안 넣었고, 전투력 800k 이상 부캐가 1명 이상 있는 본캐만
      STATE.legion.mains.forEach(function (m) {
        if (have[m.id] || !hasAlt(m)) return;
        var o = el("option"); o.value = m.name; dl.appendChild(o);
      });
      imp.appendChild(inp); imp.appendChild(dl); imp.appendChild(go);
      imp.addEventListener("submit", function (e) {
        e.preventDefault();
        var q = inp.value.trim(); if (!q) return;
        var m = STATE.legion.byName[q];
        if (!m) { alert("레기온 명단에 '" + q + "' 이(가) 없습니다."); return; }
        if (m.note && STATE.legion.byName[m.note]) m = STATE.legion.byName[m.note];   // 부캐 이름을 넣으면 본캐로
        if (have[m.id]) { alert(m.name + " 은(는) 이미 추가되어 있습니다."); return; }
        if (!hasAlt(m) && !confirm(m.name + " 은(는) 전투력 " + fmtP(ALT_MIN) + " 이상 부캐가 없습니다. 본캐만 추가할까요?")) return;
        STATE.pick = m.id; render();
      });
      bar.appendChild(imp);
      var upd = el("button", "btn ghost", "전투력 갱신");
      upd.title = "레기온 명단에서 불러온 캐릭터의 전투력을 최신 수집값으로 바꿉니다";
      upd.addEventListener("click", function () {
        var n = 0;
        players.forEach(function (p) {
          sortedVals(p.chars).forEach(function (c) {
            var m = c.lid && STATE.legion.byId[c.lid];
            if (m && m.cp && m.cp !== c.p) { save("players/" + p._id + "/chars/" + c._id + "/p", m.cp, "전투력 갱신"); n++; }
          });
        });
        if (!n) alert("바뀐 전투력이 없습니다.");
      });
      bar.appendChild(upd);
    }
    bar.appendChild(el("span", "cnt", "전투력은 800k · 1.2M · 1250000 형식으로 입력"));
    app.appendChild(bar);
    if (STATE.pick && STATE.legion && STATE.legion.byId[STATE.pick]) app.appendChild(pickBox(STATE.legion.byId[STATE.pick]));

    if (!players.length) {
      app.appendChild(el("div", "empty", "아직 파티원이 없습니다. [＋ 플레이어 추가] 또는 레기온 명단에서 불러오세요."));
      app.appendChild(serverHelp());
      return;
    }
    var maxAlts = 1;
    players.forEach(function (p) { maxAlts = Math.max(maxAlts, Object.keys(p.chars || {}).length - 1); });

    var t = el("table", "grid sx-roster"), hr = el("tr");
    hr.appendChild(el("th", "", "#"));
    hr.appendChild(el("th", "", "참여"));
    hr.appendChild(el("th", "l", "플레이어"));
    hr.appendChild(el("th", "l", "본캐"));
    for (var a = 1; a <= maxAlts; a++) hr.appendChild(el("th", "l", "부캐" + a));
    hr.appendChild(el("th", "", ""));
    var thead = el("thead"); thead.appendChild(hr); t.appendChild(thead);
    var tb = el("tbody");
    var no = 0;
    players.forEach(function (p) {
      var tr = el("tr", p.on === false ? "off" : "");
      var base = "players/" + p._id;
      tr.appendChild(el("td", "c no", p.on === false ? "–" : String(++no)));
      // 참여
      var tdOn = el("td", "c"), cb = el("input"); cb.type = "checkbox"; cb.checked = p.on !== false;
      cb.title = "이번 편성에 참여";
      cb.addEventListener("change", function () { save(base + "/on", cb.checked, (p.name || "") + " 참여 " + cb.checked); });
      tdOn.appendChild(cb); tr.appendChild(tdOn);
      // 플레이어명
      var tdN = el("td", "l"), ni = el("input", "sx-inp name"); ni.value = p.name || ""; ni.placeholder = "플레이어명";
      ni.title = "레기온원이 아니면 플레이어명[서버] 로 입력 (예: 자유[지켈]) → 캐릭터 닉네임에 [서버]가 자동으로 붙음";
      ni.addEventListener("change", function () { save(base + "/name", ni.value.trim(), "플레이어명 " + ni.value); });
      tdN.appendChild(ni); tr.appendChild(tdN);
      // 캐릭터들
      var chars = sortedVals(p.chars);
      for (var i = 0; i <= maxAlts; i++) {
        var c = chars[i], cell = el("td", "l ch");
        if (c) cell.appendChild(charEditor(p, c, i));
        else if (i === chars.length) {
          var add = el("button", "addalt", "＋ 부캐");
          add.addEventListener("click", function () {
            var o = chars.length ? (chars[chars.length - 1].o || 0) + 1 : 0;
            save(base + "/chars/" + uid(), { n: "", c: "", p: null, o: o }, "부캐 추가");
          });
          cell.appendChild(add);
        }
        tr.appendChild(cell);
      }
      if (chars.length > maxAlts) { /* 표 폭 안에서 해결됨 */ }
      // 삭제
      var tdX = el("td", "c"), x = el("button", "xbtn", "삭제");
      x.addEventListener("click", function () {
        if (!confirm((p.name || "이 플레이어") + " 을(를) 삭제할까요?")) return;
        save(base, null, "플레이어 삭제 " + (p.name || ""));
      });
      tdX.appendChild(x); tr.appendChild(tdX);
      tb.appendChild(tr);
    });
    t.appendChild(tb);
    var scroll = el("div", "table-scroll"); scroll.appendChild(t); app.appendChild(scroll);
    app.appendChild(el("p", "tbl-note",
      "플레이어마다 본캐·부캐를 입력하세요. 같은 플레이어의 캐릭터는 서로 다른 포스(교대)에 들어갑니다. " +
      "포스 수는 기본적으로 '한 플레이어의 최대 캐릭터 수' (본1부2 → 3포스, 본1부1 → 2포스, 본1부3 → 4포스). " +
      "캐릭터 칸의 체크를 끄면 그 캐릭터만 이번 편성에서 빠집니다. 첫 칸이 본캐입니다. 레기온원이 아닌 사람은 아래 「서버명 적는 법」 참고."));
    app.appendChild(serverHelp());
  }

  // 파티원 입력 맨 아래: 서버명 적는 법 (예시)
  function serverHelp() {
    var box = el("div", "sx-help");
    box.innerHTML =
      "<h4>서버명 적는 법 (레기온원이 아닌 사람)</h4>" +
      "<p><b>플레이어명</b> 끝에 <code>[서버]</code> 를 붙이면, 그 사람 캐릭터 닉네임에 서버가 <b>자동으로</b> 붙습니다. 캐릭터 닉네임엔 이름만 적으면 돼요.</p>" +
      '<table class="sx-ex"><thead><tr><th></th><th>플레이어</th><th>본캐</th><th>부캐1</th><th>부캐2</th><th>편성표 · 복사 결과</th></tr></thead><tbody>' +
      "<tr><td class=\"k\">① 레기온원</td><td>감자</td><td>감자</td><td>감자유</td><td>고구마유</td><td>감자, 감자유, 고구마유</td></tr>" +
      "<tr><td class=\"k\">② 다른 서버 사람</td><td>자유<em>[지켈]</em></td><td>자유마법</td><td>자유검</td><td>자유치유</td><td>자유마법<em>[지켈]</em>, 자유검<em>[지켈]</em>, 자유치유<em>[지켈]</em></td></tr>" +
      "<tr><td class=\"k\">③ 캐릭터마다 서버가 다름</td><td>자유<em>[지켈]</em></td><td>자유마법</td><td>자유검</td><td>자유치유<em>[하달]</em></td><td>자유마법<em>[지켈]</em>, 자유검<em>[지켈]</em>, 자유치유<em>[하달]</em></td></tr>" +
      "</tbody></table>" +
      "<ul>" +
      "<li>① 레기온원은 [레기온에서 불러오기]로 넣으면 되고, 서버는 안 적습니다.</li>" +
      "<li>② 플레이어명에만 <code>[지켈]</code> → 그 사람 캐릭터 전부에 <code>[지켈]</code> 이 붙습니다.</li>" +
      "<li>③ 캐릭터 닉네임에 직접 <code>[서버]</code> 를 적으면 그게 우선입니다 (플레이어명 서버는 무시).</li>" +
      "<li>대괄호 <code>[ ]</code> 로 적어 주세요. 편성 화면의 플레이어 칸에는 서버 없이 이름만 보입니다.</li>" +
      "</ul>";
    return box;
  }

  // 레기온에서 불러오기: 본캐 + 전투력 기준(80만) 이상 부캐를 골라서 추가
  var ALT_MIN = 800000;
  function hasAlt(m) { return m.alts.some(function (a) { return (a.cp || 0) >= ALT_MIN; }); }
  function pickBox(m) {
    var box = el("div", "sx-pick");
    var ok = m.alts.filter(function (a) { return (a.cp || 0) >= ALT_MIN; });
    var low = m.alts.length - ok.length;
    box.appendChild(el("div", "ph", "<b>" + esc(m.name) + " 불러오기</b><span>전투력 " + fmtP(ALT_MIN) + " 이상 부캐 " + ok.length + "명" +
      (low ? " · " + fmtP(ALT_MIN) + " 미만 " + low + "명 제외" : "") + "</span>"));
    var t = el("table", "sx-tbl"), tb = el("tbody"), checks = [];
    [m].concat(ok).forEach(function (x, i) {
      var tr = el("tr"), td0 = el("td", "ck"), cb = el("input");
      cb.type = "checkbox"; cb.checked = true; if (i === 0) { cb.disabled = true; cb.title = "본캐는 항상 포함"; }
      checks.push({ cb: cb, x: x });
      td0.appendChild(cb); tr.appendChild(td0);
      tr.appendChild(el("td", "l nm", esc(x.name)));
      tr.appendChild(el("td", "rl", roleTag(x.cls)));
      tr.appendChild(el("td", "num", fmtP(x.cp)));
      tr.appendChild(el("td", "l pl", '<span class="kind' + (i === 0 ? " main" : "") + '">' + (i === 0 ? "본캐" : "부캐") + "</span>"));
      tb.appendChild(tr);
    });
    t.appendChild(tb); box.appendChild(t);
    var btns = el("div", "pk-btns"), add = el("button", "btn", "추가"), cancel = el("button", "btn ghost", "취소");
    add.addEventListener("click", function () {
      var chars = {};
      checks.filter(function (k) { return k.cb.checked; }).forEach(function (k, i) {
        chars[uid()] = { n: k.x.name, c: k.x.cls || "", p: k.x.cp || null, o: i, lid: k.x.id };
      });
      STATE.pick = null;
      save("players/" + uid(), { name: m.name, on: true, o: Date.now(), chars: chars }, "레기온에서 " + m.name);
    });
    cancel.addEventListener("click", function () { STATE.pick = null; render(); });
    btns.appendChild(add); btns.appendChild(cancel); box.appendChild(btns);
    return box;
  }

  function charEditor(p, c, idx) {
    var base = "players/" + p._id + "/chars/" + c._id;
    var box = el("div", "sx-ch" + (c.on === false ? " off" : ""));
    var on = el("input"); on.type = "checkbox"; on.checked = c.on !== false; on.title = "이 캐릭터 참여";
    on.addEventListener("change", function () { save(base + "/on", on.checked, (c.n || "") + " 참여 " + on.checked); });
    var n = el("input", "sx-inp"); n.value = c.n || ""; n.placeholder = idx === 0 ? "본캐 닉네임" : "부캐 닉네임"; n.title = "레기온원이 아니면 닉네임[서버] 로 입력 (예: 자유검[하달])";
    n.addEventListener("change", function () { save(base + "/n", n.value.trim(), "닉네임 " + n.value); });
    var x = el("button", "mini", "×"); x.title = "캐릭터 삭제";
    x.addEventListener("click", function () {
      if (Object.keys(p.chars || {}).length <= 1) { alert("캐릭터가 하나뿐이면 플레이어를 삭제하세요."); return; }
      if (!confirm((c.n || "이 캐릭터") + " 을(를) 삭제할까요?")) return;
      save(base, null, "캐릭터 삭제 " + (c.n || ""));
      save("ov/" + c._id, null);
    });
    var s = el("select", "sx-sel r-" + roleOf(c.c));
    s.appendChild(new Option("직업", ""));
    CLASSES.forEach(function (k) { s.appendChild(new Option(k, k)); });
    s.value = c.c || "";
    s.addEventListener("change", function () { save(base + "/c", s.value, "직업 " + s.value); });
    var pw = el("input", "sx-inp pw"); pw.value = c.p ? fmtP(c.p) : ""; pw.placeholder = "전투력";
    pw.addEventListener("change", function () {
      var v = parseP(pw.value);
      if (pw.value.trim() && v == null) { alert("전투력 숫자를 확인해 주세요."); return; }
      save(base + "/p", v, "전투력 " + pw.value);
    });
    [on, n, s, pw, x].forEach(function (e) { box.appendChild(e); });
    return box;
  }

  // ===== 탭 2: 포스 편성 =====
  // 칸: 1 탱커, 2·3 딜러, 4 호법성(있으면), 5 치유성. 빈칸은 "모집 필요"
  function slotsOf(members, party) {
    var ms = members.slice(), tank = tankOf(ms, party);
    function pop(c) { if (c) ms.splice(ms.indexOf(c), 1); return c; }
    pop(tank);
    var heal = pop(ms.filter(function (x) { return x.role === "치유성"; }).sort(byP(true))[0]);
    var ho = pop(ms.filter(function (x) { return x.role === "호법성"; }).sort(byP(true))[0]);
    var rest = ms.sort(function (a, b) { return ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || b.p - a.p; });
    var out = [tank || { need: party === "A" ? "수호성 · 1M+ 검성" : "수호/검성" }];
    var mid = rest.slice();
    if (!ho && mid.length > 2) ho = mid.splice(2, 1)[0];   // 호법성이 없으면 4칸도 딜러로
    for (var i = 0; i < 2; i++) out.push(mid.shift() || { need: "" });
    out.push(ho || { need: "" });
    out.push(heal || { need: "치유성" });
    return out.concat(mid);   // 5명을 넘으면 (수동 배치) 뒤에 붙여 보여줌
  }
  function moveSelect(c, R) {
    var s = el("select", "mv");
    s.appendChild(new Option("자동", "auto"));
    for (var f = 0; f < R.F; f++) { s.appendChild(new Option((f + 1) + "포스 1파티", f + ":A")); s.appendChild(new Option((f + 1) + "포스 2파티", f + ":B")); }
    s.appendChild(new Option("제외", "x"));
    var o = (STATE.data.ov || {})[c.cid];
    s.value = !o ? "auto" : o.f === -1 ? "x" : o.f + ":" + (o.p || "A");
    s.addEventListener("change", function () {
      var v = s.value;
      if (v === "auto") save("ov/" + c.cid, null, c.n + " 자동");
      else if (v === "x") save("ov/" + c.cid, { f: -1 }, c.n + " 제외");
      else save("ov/" + c.cid, { f: Number(v.split(":")[0]), p: v.split(":")[1] }, c.n + " → " + v);
    });
    return s;
  }
  function memberRow(c, R) {
    var tr = el("tr", c.need != null ? "need" : "");
    if (c.need != null) {
      tr.appendChild(el("td", "l", '<span class="needtxt">모집 필요' + (c.need ? " (" + esc(c.need) + ")" : "") + "</span>"));
      tr.appendChild(el("td", "rl", "")); tr.appendChild(el("td", "num", "")); tr.appendChild(el("td", "l pl", ""));
      if (STATE.adjust) tr.appendChild(el("td", "mvc", ""));
      return tr;
    }
    tr.appendChild(el("td", "l nm", nickHtml(c.n) + (c.pinned ? ' <span class="pin" title="수동 배치">📌</span>' : "")));
    tr.appendChild(el("td", "rl", roleTag(c.c)));
    tr.appendChild(el("td", "num", fmtP(c.p)));
    tr.appendChild(el("td", "l pl", esc(c.player) + ' <span class="kind' + (c.main ? " main" : "") + '">' + c.kind + "</span>"));
    if (STATE.adjust) { var td = el("td", "mvc"); td.appendChild(moveSelect(c, R)); tr.appendChild(td); }
    return tr;
  }
  function partyTable(f, party, R) {
    var ms = f.m.filter(function (x) { return x.party === party; });
    var wrap = el("div", "sx-party");
    var title = party === "A" ? "1파티" : "2파티";
    wrap.appendChild(el("div", "ph", "<b>" + title + "</b><span>" + ms.length + "/" + PSIZE + "</span>"));
    var t = el("table", "sx-tbl"), tb = el("tbody");
    slotsOf(ms, party).forEach(function (c) { tb.appendChild(memberRow(c, R)); });
    t.appendChild(tb); wrap.appendChild(t);
    return wrap;
  }
  function renderForce(R) {
    var bar = el("div", "lg-bar");
    var fs = el("select", "btn");
    var autoN = autoForces(participants());
    fs.appendChild(new Option("포스 수: 자동 (" + autoN + ")", "0"));
    for (var i = 1; i <= 6; i++) fs.appendChild(new Option("포스 수: " + i, String(i)));
    fs.value = String(R.C.forces || 0);
    fs.addEventListener("change", function () { save("cfg/forces", Number(fs.value) || null, "포스 수 " + fs.value); });
    bar.appendChild(fs);
    var adj = el("button", "btn" + (STATE.adjust ? " on" : " ghost"), STATE.adjust ? "수동 조정 끝내기" : "수동 조정");
    adj.addEventListener("click", function () { STATE.adjust = !STATE.adjust; render(); });
    bar.appendChild(adj);
    var nOv = Object.keys(STATE.data.ov || {}).length;
    if (nOv) {
      var clr = el("button", "btn ghost", "수동 배치 해제 (" + nOv + ")");
      clr.addEventListener("click", function () { if (confirm("수동 배치를 모두 해제하고 자동 편성으로 되돌릴까요?")) save("ov", null, "수동 배치 모두 해제"); });
      bar.appendChild(clr);
    }
    var cp = el("button", "btn ghost", "전체 복사");
    cp.title = "모든 포스 명단을 닉네임만 복사 (포스별 복사는 각 포스 오른쪽 위)";
    cp.addEventListener("click", function () { copyText(noticeText(R), cp); });
    bar.appendChild(cp);
    bar.appendChild(el("span", "cnt", "편성 " + (R.total - R.waiting.length - R.excluded.length) + " / " + R.total + "명"));
    app.appendChild(bar);
    if (STATE.adjust) app.appendChild(el("div", "hint-box", "각 캐릭터 오른쪽에서 포스·파티를 고르면 📌 고정됩니다. 나머지는 고정된 사람을 기준으로 다시 자동 편성됩니다. '자동'을 고르면 고정 해제."));

    if (!R.total) { app.appendChild(el("div", "empty", "파티원 입력 탭에서 먼저 캐릭터를 입력하세요.")); return; }
    var grid = el("div", "sx-forces");
    R.forces.forEach(function (f) {
      var k = f.check, card = el("div", "sx-force");
      var h = el("div", "fh");
      h.innerHTML = "<b>" + (f.idx + 1) + "포스</b><span class=\"cnt\">" + k.count + "/" + SIZE + "명</span>" +
        '<span class="badge ' + (k.ok ? "ok" : /모집/.test(k.status) ? "wait" : "bad") + '">' + esc(k.status) + "</span>";
      var fc = el("button", "btn ghost small", "복사");
      fc.title = (f.idx + 1) + "포스 명단을 닉네임만 복사 (공지용)";
      fc.addEventListener("click", function () { copyText(forceText(f), fc); });
      h.appendChild(fc);
      card.appendChild(h);
      card.appendChild(partyTable(f, "A", R));
      card.appendChild(partyTable(f, "B", R));
      card.appendChild(el("div", "ff", "평균 <b>" + fmtP(k.avg) + "</b> · 총 " + fmtP(k.sum) + " · 본캐 " + k.mains + " / 부캐 " + k.alts));
      grid.appendChild(card);
    });
    app.appendChild(grid);
    function restBox(title, list, note) {
      if (!list.length) return;
      var b = el("div", "sx-rest");
      b.appendChild(el("div", "ph", "<b>" + title + " " + list.length + "명</b><span>" + note + "</span>"));
      var t = el("table", "sx-tbl"), tb = el("tbody");
      list.forEach(function (c) { tb.appendChild(memberRow(c, R)); });
      t.appendChild(tb); b.appendChild(t); app.appendChild(b);
    }
    restBox("대기", R.waiting, "모든 포스가 찼거나 같은 플레이어가 이미 모든 포스에 있음 — 포스 수를 늘리거나 수동 조정");
    restBox("제외", R.excluded, "수동 조정에서 '제외'로 고른 캐릭터");
    app.appendChild(el("p", "tbl-note",
      "배정 순서: 수호성 → 치유성 → 검성 → 호법성 → 본캐 딜러 → 부캐 딜러 (같은 순위는 전투력 높은 순). " +
      "포스는 같은 역할이 적은 곳 → 본캐가 적은 곳 → 인원이 적은 곳 순으로, 같은 플레이어는 한 포스에 한 캐릭터만. 본캐 딜러는 포스마다 고르게 (본캐가 호법·치유뿐인 포스 우선). " +
      "파티 칸: 1칸 탱커 (1파티 = 수호성, 없으면 1M 이상 검성 / 2파티 = 저투력 수호·검성), 2·3칸 딜러, 4칸 호법성(있으면), 5칸 치유성. " +
      "치유성·호법성은 파티마다 1명씩. 본캐는 웬만하면 1파티로 모읍니다 (본캐끼리 버프를 몰아받음)."));
  }
  // 공지용: 닉네임만, 칸 순서대로 (빈칸은 생략). 레기온 밖 사람은 닉네임에 [서버]를 붙여 입력
  function forceText(f) {
    var lines = ["[" + (f.idx + 1) + "포스]"];
    ["A", "B"].forEach(function (p) {
      var names = slotsOf(f.m.filter(function (x) { return x.party === p; }), p)
        .filter(function (c) { return c.need == null; }).map(function (c) { return c.n; });
      lines.push((p === "A" ? "1파티" : "2파티") + ": " + (names.join(", ") || "-"));
    });
    return lines.join("\n");
  }
  function noticeText(R) {
    var out = R.forces.map(forceText);
    if (R.waiting.length) out.push("대기: " + R.waiting.map(function (c) { return c.n; }).join(", "));
    return out.join("\n\n");
  }
  function copyText(s, btn) {
    function ok() { var o = btn.textContent; btn.textContent = "복사됨 ✓"; setTimeout(function () { btn.textContent = o; }, 1500); }
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(s).then(ok, function () { prompt("복사하세요", s); });
    else { var ta = el("textarea"); ta.value = s; document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); ok(); } catch (e) { prompt("복사하세요", s); } ta.remove(); }
  }

  // ===== 탭 3: 밸런스 · 모집 =====
  function renderCheck(R) {
    var assigned = 0, sum = 0;
    R.forces.forEach(function (f) { assigned += f.check.count; sum += f.check.sum; });
    var okAll = R.forces.every(function (f) { return f.check.ok; });
    var need = R.F * SIZE - assigned;
    var mainsAvg = R.forces.length ? R.forces.reduce(function (s, f) { return s + f.check.mains; }, 0) / R.forces.length : 0;
    var stats = el("div", "stats");
    function stat(k, v, cls) { stats.appendChild(el("div", "stat" + (cls ? " " + cls : ""), '<div class="k">' + k + '</div><div class="v">' + v + "</div>")); }
    stat("총 편성 인원", assigned + " / " + R.F * SIZE + "명");
    stat("전체 조건 충족", okAll ? "전체 OK" : need > 0 ? "모집 중 (" + need + "명 부족)" : "확인 필요", okAll ? "good" : "bad");
    stat("포스별 평균 본캐 수", mainsAvg.toFixed(1) + "명");
    stat("전체 평균 전투력", fmtP(assigned ? sum / assigned : 0));
    app.appendChild(stats);

    app.appendChild(el("h3", "sx-h", "포스 밸런스 검증"));
    var t = el("table", "grid sx-check"), hr = el("tr");
    ["포스", "총 인원", "중복", "본캐", "본캐 딜러", "부캐", "1파티 탱커", "2파티 탱커", "1파티 치유", "2파티 치유", "호법 분배", "평균 전투력", "총 전투력", "조건 충족"].forEach(function (h) { hr.appendChild(el("th", "", h)); });
    var th = el("thead"); th.appendChild(hr); t.appendChild(th);
    var tb = el("tbody");
    function cell(v, bad) { return el("td", "num" + (bad ? " bad" : ""), String(v)); }
    R.forces.forEach(function (f) {
      var k = f.check, tr = el("tr");
      tr.appendChild(el("td", "", "<b>" + (f.idx + 1) + "포스</b>"));
      tr.appendChild(cell(k.count, k.count < SIZE));
      tr.appendChild(cell(k.dup, k.dup > 0));
      tr.appendChild(cell(k.mains)); tr.appendChild(cell(k.mainDps)); tr.appendChild(cell(k.alts));
      tr.appendChild(cell(k.aTank, !k.aTank)); tr.appendChild(cell(k.bTank, !k.bTank));
      tr.appendChild(cell(k.aHeal, !k.aHeal)); tr.appendChild(cell(k.bHeal, !k.bHeal));
      tr.appendChild(el("td", k.hoOk ? "" : "bad", esc(k.hoText)));
      tr.appendChild(cell(fmtP(k.avg))); tr.appendChild(cell(fmtP(k.sum)));
      tr.appendChild(el("td", "", '<span class="badge ' + (k.ok ? "ok" : /모집/.test(k.status) ? "wait" : "bad") + '">' + esc(k.status) + "</span>"));
      tb.appendChild(tr);
    });
    t.appendChild(tb);
    var sc = el("div", "table-scroll"); sc.appendChild(t); app.appendChild(sc);

    var C = R.C;
    var h2 = el("h3", "sx-h", "빈자리 · 모집 가이드 ");
    var baseB = el("button", "btn ghost small", "기준 전투력: 본캐 " + fmtP(C.bm) + " / 부캐 " + fmtP(C.ba) + " ✎");
    baseB.addEventListener("click", function () {
      var a = prompt("본캐 기준 전투력 (예: 1.2M)", fmtP(C.bm)); if (a == null) return;
      var b = prompt("부캐 기준 전투력 (예: 800k)", fmtP(C.ba)); if (b == null) return;
      var va = parseP(a), vb = parseP(b);
      if (!va || !vb) { alert("숫자를 확인해 주세요."); return; }
      save("cfg/bm", va, "본캐 기준 " + a); save("cfg/ba", vb, "부캐 기준 " + b);
    });
    h2.appendChild(baseB);
    app.appendChild(h2);
    var g = el("table", "grid sx-check"), gh = el("tr");
    ["포스", "현재 인원", "빈자리", "1파티 탱커 부족", "2파티 탱커 부족", "1파티 치유 부족", "2파티 치유 부족", "필수 역할 부족", "권장 딜러/호법", "평균 전투력", "기준 대비", "모집 요약"].forEach(function (h) { gh.appendChild(el("th", "", h)); });
    var gth = el("thead"); gth.appendChild(gh); g.appendChild(gth);
    var gb = el("tbody");
    R.forces.forEach(function (f) {
      var k = f.check, tr = el("tr");
      tr.appendChild(el("td", "", "<b>" + (f.idx + 1) + "포스</b>"));
      tr.appendChild(cell(k.count)); tr.appendChild(cell(k.vacant, k.vacant > 0));
      tr.appendChild(cell(k.needATank, k.needATank > 0)); tr.appendChild(cell(k.needBTank, k.needBTank > 0));
      tr.appendChild(cell(k.needAHeal, k.needAHeal > 0)); tr.appendChild(cell(k.needBHeal, k.needBHeal > 0));
      tr.appendChild(cell(k.needSum, k.needSum > 0)); tr.appendChild(cell(k.rec));
      tr.appendChild(cell(fmtP(k.avg)));
      tr.appendChild(el("td", "num " + (k.vsBase >= 0 ? "up" : "down"), k.count ? (k.vsBase >= 0 ? "+" : "−") + fmtP(Math.abs(k.vsBase)) : "–"));
      tr.appendChild(el("td", "l guide", esc(k.guide)));
      gb.appendChild(tr);
    });
    g.appendChild(gb);
    var sc2 = el("div", "table-scroll"); sc2.appendChild(g); app.appendChild(sc2);
    app.appendChild(el("p", "tbl-note",
      "조건: 포스당 10명 (파티당 5명), 1파티 탱커(수호성 또는 1M 이상 검성), 2파티 탱커(수호성 또는 검성), 파티마다 치유성 1명 이상, " +
      "호법성이 2명 이상이면 1·2파티에 나눠서. 기준 대비 = 평균 전투력 − (본캐 수 × 본캐 기준 + 부캐 수 × 부캐 기준) ÷ 인원."));
  }

  // ---------- 예시 자료 (?demo) ----------
  function demoData() {
    var raw = [   // 가상의 예시 (실제 레기온 닉네임 아님)
      ["하늘", [["하늘방패", "수호성", 1250], ["하늘이슬", "치유성", 820], ["하늘칼날", "검성", 840]]],
      ["바다", [["바다지킴", "수호성", 1210], ["바다노래", "호법성", 810]]],
      ["자유", [["자유마법", "마도성", 1300], ["자유검", "검성", 800], ["자유치유", "치유성", 800]]],
      ["별빛", [["별빛마도", "마도성", 1200], ["별빛검", "검성", 850], ["별빛호법", "호법성", 900]]],
      ["달빛", [["달빛궁수", "궁성", 1200], ["달빛치유", "치유성", 900]]],
      ["노을", [["노을치유", "치유성", 1300], ["노을살수", "살성", 800], ["노을힐", "치유성", 800]]],
      ["새벽", [["새벽호법", "호법성", 1200], ["새벽정령", "정령성", 800]]],
    ];
    var players = {};
    raw.forEach(function (r, i) {
      var chars = {};
      r[1].forEach(function (c, j) { chars["d" + i + "c" + j] = { n: c[0], c: c[1], p: c[2] * 1000, o: j }; });
      players["d" + i] = { name: r[0], on: true, o: i, chars: chars };
    });
    return { players: players, ov: {}, cfg: {} };
  }

  // 예시용 레기온 명단: 예시 플레이어 + 아직 추가 안 된 본캐 둘 (80만 미만 부캐 포함)
  function demoLegion() {
    var all = [], d = demoData();
    sortedVals(d.players).forEach(function (pl) {
      sortedVals(pl.chars).forEach(function (c, i) { all.push({ name: c.n, cls: c.c, cp: c.p, note: i ? pl.chars[Object.keys(pl.chars)[0]].n : "" }); });
    });
    [["봄비", "검성", 1180000, ""], ["봄비방패", "수호성", 860000, "봄비"], ["봄비치유", "치유성", 820000, "봄비"], ["봄비궁", "궁성", 610000, "봄비"],
     ["여름", "치유성", 1240000, ""], ["여름호법", "호법성", 905000, "여름"], ["여름살수", "살성", 790000, "여름"]].forEach(function (r) {
      all.push({ name: r[0], cls: r[1], cp: r[2], note: r[3] });
    });
    var byName = {}, byId = {}, mains = [];
    all.forEach(function (m, i) { m.id = "L" + i; m.alts = []; byName[m.name] = m; byId[m.id] = m; });
    all.forEach(function (m) { if (!m.note) mains.push(m); else byName[m.note].alts.push(m); });
    mains.forEach(function (m) { m.alts.sort(function (a, b) { return (b.cp || 0) - (a.cp || 0); }); });
    return { mains: mains, byId: byId, byName: byName };
  }

  // ---------- 시작 ----------
  function noAccess(msg) { app.innerHTML = '<div class="empty">' + esc(msg) + "</div>"; }
  KEY = (function () {
    var m = location.hash.match(/[#&]k=([A-Za-z0-9_-]{16,})/), k = null;
    try { k = m ? m[1] : localStorage.getItem("legion.key"); if (m) localStorage.setItem("legion.key", k); } catch (e) { k = m && m[1]; }
    if (m && history.replaceState) history.replaceState(null, "", location.pathname + location.search);
    return k;
  })();
  if (DEMO) {
    // 키가 있으면 레기온 명단만 실제 자료로 읽고(읽기 전용), 편성은 이 브라우저 안에서만 (저장 안 됨)
    if (KEY && FB_CFG && window.firebase) {
      firebase.initializeApp(FB_CFG); fbdb = firebase.database();
      STATE.data = { players: {}, ov: {}, cfg: {} }; STATE.realLegion = true;
      STATE.legion = null; loadLegion();
    } else { STATE.data = demoData(); STATE.legion = demoLegion(); }
    STATE.loaded = true; render();
    return;
  }
  if (!KEY) { noAccess("레기온 관리자에게 받은 링크로 열어주세요. (레기온 페이지를 한 번 열었던 브라우저면 바로 열립니다)"); return; }
  if (!FB_CFG || !window.firebase) { noAccess("Firebase 를 불러오지 못했습니다."); return; }
  firebase.initializeApp(FB_CFG);
  fbdb = firebase.database();
  fbdb.ref("legion/" + KEY + "/sanct").on("value", function (s) {
    var v = s.val() || {};
    STATE.data = { players: v.players || {}, ov: v.ov || {}, cfg: v.cfg || {} };
    STATE.fbOk = true; STATE.loaded = true;
    if (!focused()) render(); else STATE.pending = true;
  }, function () { STATE.fbOk = false; noAccess("자료를 읽을 수 없습니다. 받은 링크를 다시 확인하세요."); });
  loadLegion();
})();
