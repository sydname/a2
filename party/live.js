/* 앱 값 비교: party/<사용자>/pkt.chars (앱이 패킷에서 읽은 값) 와 party/<사용자>/chars (미터기 값) 를 나란히 보여줌. 읽기 전용. */
(function () {
  "use strict";
  var H = 3600000, D = 24 * H;
  var app = document.getElementById("app"), only = document.getElementById("onlyDiff"), DATA = null;

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function N(v) { return v == null ? null : Number(v).toLocaleString("ko-KR"); }
  function tms(iso) { return iso ? new Date(String(iso).replace(/(\.\d{3})\d+/, "$1")).getTime() : NaN; }
  function when(iso) {
    var t = tms(iso); if (isNaN(t)) return "?";
    var d = new Date(t); function p(n) { return (n < 10 ? "0" : "") + n; }
    return (d.getMonth() + 1) + "/" + d.getDate() + " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }
  // KST 기준 요일(일=0)·시각의 가장 최근 경계
  function since(dow, hour) {
    var k = Date.now() + 9 * H, d = new Date(k), diff = (d.getUTCDay() - dow + 7) % 7;
    if (!diff && d.getUTCHours() < hour) diff = 7;
    return (Math.floor(k / D) - diff) * D + (hour - 9) * H;
  }
  var WEEK = function () { return since(3, 5); };

  // 값 읽기: 각각 { v: 보여줄 글자, at } 또는 null
  function ticket(k, max, step, tick) {   // 자연 충전을 더해서 비교 (본 시각이 서로 달라도 같게 나오도록)
    return function (c) {
      var o = c[k]; if (!o || o.base == null) return null;
      var b = Number(o.base), t = tms(o.at);
      if (max && !isNaN(t) && b < max) b = Math.min(max, b + Math.max(0, tick(Date.now()) - tick(t)) * step);
      return { v: N(b) + " (+" + N(o.bonus || 0) + ")", at: o.at };
    };
  }
  function weekly(f) { return function (c) { var r = f(c); return r && tms(r.at) >= WEEK() ? r : null; }; }   // 이번 주에 본 값만
  function kn(k, atk) { return function (c) { var o = c.kn; return o && o[k] != null ? { v: N(o[k]), at: o[atk] || o.at } : null; }; }
  function sanct(id) { return weekly(function (c) { var o = (c.sc || {})["t" + id]; return o && o.rem != null ? { v: String(o.rem), at: o.at } : null; }); }
  function used(k) {
    return function (c) {
      var o = (c.wk || {})[k]; if (!o || o.used == null) return null;
      return { v: (Date.now() >= tms(o.resets) ? 0 : o.used) + "/4", at: o.at };
    };
  }
  function cor(pk, art) {
    return function (c, isApp) {
      var st = Math.max(since(3, 21), since(6, 21));
      if (isApp) return c.crk && tms(c.crk[pk + "Had"]) >= st ? { v: c.crk[pk] === 0 ? "✓" : String(c.crk[pk]), at: c.crk.at } : null;
      var e = c.cr && tms(c.cr.start) >= st && c.cr["a" + art];
      return e && (e.ent || e.man) ? { v: e.key > 0 ? String(e.key) : "✓", at: e.at } : null;
    };
  }
  function shared(k, f) { return function (c) { return c[k] ? { v: f(c[k]), at: c[k].at } : null; }; }

  // [머리글, 읽기, 미터기에도 있는 값인지]
  var COLS = [
    ["오드", ticket("ode", 840, 15, function (ms) { return Math.floor((ms + 7 * H) / (3 * H)); }), 1],
    ["악몽", ticket("nm", 14, 2, function (ms) { return Math.floor((ms + 4 * H) / D); }), 1],
    ["각성전", weekly(ticket("aw")), 1],
    ["루드라", sanct(90000002), 1], ["침식", sanct(90000004), 1], ["무스펠", sanct(90000006), 1], ["비탄", sanct(90000008), 1],
    ["회랑 하층", cor("lo", "504013"), 1], ["회랑 중층", cor("mid", "504014"), 1],
    ["키나", kn("kina"), 1], ["각인키나", kn("engraved"), 1], ["강화석", kn("stone", "pat"), 1], ["어비스", kn("abyss", "pat"), 1],
    ["주간상점", used("shop"), 1], ["주간제작", used("craft"), 1],
    ["초월", weekly(function (c) { return c.tr ? { v: String(c.tr.rem), at: c.tr.at } : null; }), 1],
    ["일일던전", weekly(ticket("dd")), 0], ["슈고", shared("shugo", function (o) { return N(o.base); }), 0],
    ["시즌주화", kn("season"), 0], ["악몽주화", kn("nmcoin"), 0], ["백년삼증표(창고)", shared("gs", function (o) { return N(o.store); }), 0],
  ];

  function cell(col, p, m) {
    var a = p && col[1](p, true), b = m && col[2] ? col[1](m, false) : null;
    var tip = "앱: " + (a ? a.v + " · " + when(a.at) : "없음") + (col[2] ? "\n미터기: " + (b ? b.v + " · " + when(b.at) : "없음") : "\n앱에만 있는 값");
    var diff = a && b && a.v !== b.v, miss = !a && b;
    return { diff: diff, miss: miss, same: a && b && !diff,
      html: '<td class="' + (diff || miss ? "diff" : !a ? "none" : col[2] ? "" : "mine") + '" title="' + esc(tip) + '">' + (a ? esc(a.v) : "–") +
        (diff || miss ? '<span class="mt">' + esc(b.v) + "</span>" : "") + "</td>" };
  }

  function render() {
    var us = Object.keys(DATA || {}).filter(function (u) { return /^p\d+$/.test(u) && DATA[u] && DATA[u].pkt && DATA[u].pkt.chars; });
    if (!us.length) { app.innerHTML = '<div class="empty">아직 앱이 올린 값이 없습니다. 앱(a2live)에서 <b>웹 업로드</b>를 켜고 게임 캐릭터에 들어가면 나옵니다.</div>'; return; }
    app.innerHTML = us.map(function (u) {
      var P = DATA[u].pkt.chars, M = DATA[u].chars || {}, nd = 0, ns = 0, nm = 0;
      var keys = Object.keys(P).concat(Object.keys(M).filter(function (k) { return !P[k]; }));
      keys.sort(function (a, b) { return ((M[b] || P[b]).cp || 0) - ((M[a] || P[a]).cp || 0); });
      var rows = keys.map(function (k) {
        var bad = false, name = (P[k] || M[k]).name;
        if (!P[k]) return only.checked ? "" : "<tr><td>" + esc(name) + '</td><td class="none" style="text-align:left" colspan="' + COLS.length + '">앱에서 아직 접속한 적 없음</td></tr>';
        var tds = COLS.map(function (c) { var r = cell(c, P[k], M[k]); if (r.diff) nd++; if (r.miss) nm++; if (r.same) ns++; bad = bad || r.diff || r.miss; return r.html; }).join("");
        return only.checked && !bad ? "" : '<tr><td title="서버 ' + esc((P[k] || M[k]).server) + '">' + esc(name) + "</td>" + tds + "</tr>";
      }).join("");
      var st = DATA[u].status || {};
      return '<section class="usec"><div class="uhead"><span class="uname">' + esc(DATA[u].name || u) + '</span><span class="ukey">' + esc(u) + "</span>" +
        '<span class="lv-info">앱 ' + when(DATA[u].pkt.at) + " · 미터기 " + when(st.ok || st.at) + ' · <b class="good">같음 ' + ns + '</b> · <b class="bad">다름 ' + nd + '</b> · <b class="bad">앱에 없음 ' + nm + "</b></span></div>" +
        '<div class="table-scroll"><table class="lv"><thead><tr><th>이름</th>' + COLS.map(function (c) { return "<th>" + c[0] + "</th>"; }).join("") + "</tr></thead><tbody>" + rows + "</tbody></table></div></section>";
    }).join("") + '<p class="tbl-note">큰 글씨 = 앱, 주황색 작은 글씨 = 미터기 값 (다르거나 앱에 없을 때만). 초록 칸 = 앱에만 있는 값. ' +
      "칸에 마우스를 올리면 각각 언제 본 값인지 나옵니다. 본 시각이 다르면 값이 다른 것이 정상일 수 있습니다. 오드·악몽은 자연 충전을 더해서 비교합니다.</p>";
  }
  only.addEventListener("change", render);
  setInterval(function () { if (DATA) render(); }, 60000);

  if (/[?&]demo\b/.test(location.search)) {
    fetch("./demo.json").then(function (r) { return r.json(); }).then(function (d) { DATA = d; render(); });
    return;
  }
  firebase.initializeApp(window.AION2_FIREBASE);
  firebase.database().ref("party").on("value", function (s) { DATA = s.val() || {}; render(); },
    function (e) { app.innerHTML = '<div class="err">Firebase 오류: ' + esc(e && e.message) + "</div>"; });
})();
