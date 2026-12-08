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
    data: null, fb: { notes: {}, add: {}, del: {} }, fbOk: null,
    mode: "view", q: "", cls: "",
    sort: (function () { try { return JSON.parse(localStorage.getItem("legion.sort")) || null; } catch (e) { return null; } })() || { k: "cp", dir: -1 },
  };

  function el(tag, cls, html) { var n = document.createElement(tag); if (cls) n.className = cls; if (html != null) n.innerHTML = html; return n; }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function N(n) { return (n == null || n === "" || isNaN(n)) ? "–" : Math.round(Number(n)).toLocaleString("ko-KR"); }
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
      STATE.fb = { notes: v.notes || {}, add: v.add || {}, del: v.del || {} };
      var d = v.data || { members: {} };
      STATE.data = { generatedAt: d.generatedAt, members: Object.keys(d.members || {}).map(function (id) { var m = d.members[id]; m.id = id; return m; }) };
      STATE.fbOk = true;
      if (!v.data && !v.roster) { noAccess("이 링크에는 레기온 자료가 없습니다. 받은 링크를 다시 확인하세요."); return; }
      if (!document.querySelector(".note-inp:focus")) render();
    }, function () { STATE.fbOk = false; noAccess("레기온 자료를 읽을 수 없습니다. (관리자: Firebase 규칙에 legion 추가)"); });
  }
  function fbSet(path, val) {
    if (!fbdb) return;
    fbdb.ref("legion/" + KEY + "/" + path).set(val).catch(function (e) { alert("저장 실패: " + (e && e.message)); });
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

  function statCards(list) {
    var box = el("div", "stats");
    var got = list.filter(function (m) { return m.cp != null; });
    function avg(a, k) { return a.length ? a.reduce(function (s, m) { return s + Number(m[k] || 0); }, 0) / a.length : null; }
    var main = el("div", "stat main" + (STATE.cls ? "" : " on") + " cls");
    main.innerHTML = '<div class="k">전체</div><div class="v">' + list.length + '명</div><div class="s">평균 아이템레벨 ' + N(avg(got, "ilv")) + "<br>평균 전투력 " + N(avg(got, "cp")) + "</div>";
    main.addEventListener("click", function () { STATE.cls = ""; render(); });
    box.appendChild(main);
    var by = {};
    got.forEach(function (m) { (by[m.className || "?"] = by[m.className || "?"] || []).push(m); });
    Object.keys(by).sort(function (a, b) { return by[b].length - by[a].length || a.localeCompare(b, "ko"); }).forEach(function (c) {
      var s = el("div", "stat cls" + (STATE.cls === c ? " on" : ""));
      s.innerHTML = '<div class="k">' + esc(c) + '</div><div class="v">' + by[c].length + '명</div><div class="s">평균 아이템레벨 ' + N(avg(by[c], "ilv")) + "<br>평균 전투력 " + N(avg(by[c], "cp")) + "</div>";
      s.title = "눌러서 " + c + " 만 보기";
      s.addEventListener("click", function () { STATE.cls = STATE.cls === c ? "" : c; render(); });
      box.appendChild(s);
    });
    return box;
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
      "추가·삭제는 바로 표에 반영되고, 아이템레벨·전투력은 <b>다음 자동 수집(매일 00:30)</b> 때 채워집니다. " +
      "가입·탈퇴가 많을 때는 공식 레기온원 페이지를 Ctrl+S 로 저장해서 관리자에게 주면 명단을 한 번에 갱신합니다."));
    return box;
  }

  function table(list) {
    var edit = STATE.mode === "edit";
    var cols = [
      ["", "rk"], ["이름", "l nm2", "name"], ["계급", "l gr", "grade"], ["직업", "l cls", "className"],
      ["아이템레벨", "num", "ilv"], ["7일", "dl", "dIlv"], ["전투력", "num", "cp"], ["7일", "dl", "dCp"], ["특이사항", "l note"],
    ];
    if (edit) cols.push(["", "act"]);
    var t = el("table", "grid");
    var cg = el("colgroup");
    cols.forEach(function (c) { cg.appendChild(el("col", c[1].replace(/^l /, ""))); });
    t.appendChild(cg);
    var hr = el("tr");
    cols.forEach(function (c) {
      var on = c[2] && STATE.sort.k === c[2];
      var th = el("th", c[1] + (c[2] ? " sort" : "") + (on ? " on" : ""), esc(c[0]) + (on ? (STATE.sort.dir > 0 ? " ▲" : " ▼") : ""));
      if (c[2]) th.addEventListener("click", function () {
        STATE.sort = { k: c[2], dir: STATE.sort.k === c[2] ? -STATE.sort.dir : (c[2] === "name" || c[2] === "grade" || c[2] === "className" ? 1 : -1) };
        try { localStorage.setItem("legion.sort", JSON.stringify(STATE.sort)); } catch (e) {}
        render();
      });
      hr.appendChild(th);
    });
    var thead = el("thead"); thead.appendChild(hr); t.appendChild(thead);
    var tb = el("tbody");
    list.forEach(function (m, i) {
      var tr = el("tr", m.pending ? "pend" : m.ok === false ? "fail" : "");
      tr.appendChild(td(String(i + 1), "rk"));
      tr.appendChild(td('<a href="' + esc(m.url) + '" target="_blank" rel="noopener">' + esc(m.name) + "</a>", "l nm2",
        m.pending ? "추가됨 · 다음 수집 때 반영" : m.ok === false ? "최근 수집 실패 (이전 값 표시)" : (m.level ? "Lv." + m.level : "")));
      var gc = m.grade === "군단장" ? "g-lead" : m.grade === "엘리트장교" ? "g-elite" : "";
      tr.appendChild(td('<span class="' + gc + '">' + esc(m.grade || "–") + "</span>", "l gr"));
      tr.appendChild(td(esc(m.className || "–"), "l cls"));
      tr.appendChild(td(N(m.ilv), "num"));
      tr.appendChild(deltaTd(weekDelta(m, "ilv")));
      tr.appendChild(td(N(m.cp), "num"));
      tr.appendChild(deltaTd(weekDelta(m, "cp")));
      var nc = td("", "l note"), inp = el("input", "note-inp");
      inp.value = STATE.fb.notes[m.id] || "";
      inp.placeholder = STATE.fbOk === false ? "(저장 불가)" : "";
      inp.disabled = !STATE.fbOk;
      inp.maxLength = 200;
      inp.addEventListener("change", function () { fbSet("notes/" + m.id, inp.value.trim() || null); });
      nc.appendChild(inp); tr.appendChild(nc);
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

  function render() {
    if (!STATE.data) return;
    var all = rows();
    var gen = STATE.data.generatedAt;
    document.getElementById("sub").textContent = "공식 캐릭터정보실에서 매일 00:30(KST) 자동 수집" + (gen ? " · 마지막 " + fmtDT(gen) : "");
    app.innerHTML = "";
    if (STATE.fbOk === false)
      app.appendChild(el("div", "warn", "저장할 수 없습니다. (Firebase 연결 문제)"));
    if (STATE.mode === "edit") app.appendChild(adminBox());
    app.appendChild(statCards(all));
    var bar = el("div", "lg-bar"), q = el("input");
    q.type = "search"; q.placeholder = "이름 · 특이사항 검색"; q.value = STATE.q;
    q.addEventListener("input", function () { STATE.q = q.value; drawTable(); });
    bar.appendChild(q);
    var cnt = el("span", "cnt"); bar.appendChild(cnt);
    app.appendChild(bar);
    var scroll = el("div", "table-scroll"); app.appendChild(scroll);
    function drawTable() {
      var qq = STATE.q.trim();
      var list = sorted(all.filter(function (m) {
        if (STATE.cls && m.className !== STATE.cls) return false;
        return !qq || (m.name || "").indexOf(qq) >= 0 || (STATE.fb.notes[m.id] || "").indexOf(qq) >= 0;
      }));
      cnt.textContent = list.length + "명" + (STATE.cls ? " · " + STATE.cls : "");
      scroll.innerHTML = ""; scroll.appendChild(table(list));
    }
    drawTable();
    app.appendChild(el("p", "tbl-note", "7일 = 일주일 전 수집값 대비 변화 (기록이 쌓이기 전엔 가장 오래된 기록 대비). 머리글을 누르면 정렬. 이름을 누르면 캐릭터정보실."));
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
