/* 캐릭터 관리 페이지 (미터기 연동 값만).
   데이터: Firebase party/<사용자키>/
     name                 표시 이름 (스크립트 설정)
     status               { at, ok, code, msg, chars, ver, pc }  마지막 동기화 결과
     chars/<서버_이름>     { name, server, job, ilv, cp, ode, nm, aw, kn, wk, sc, cr, tk, … }  (party_sync.ps1 또는 앱 sync.py 가 올림)
     income               주간 수익 (앱 sync.py 가 올림)
     pkt                  { at, ver, chars } 앱이 읽은 패킷 값 → live.html 에서 chars 와 비교
     order                [캐릭터키, …]  직접 정한 캐릭터 순서 (없으면 전투력순)
     plan/<캐릭터키>      { l, t, e }  계획 탭에서 직접 고른 던전 (dungeons.js 의 id, "x" = 안 감, 없으면 자동)
     plan/_done           { wk, t, e }  이번 주에 이미 돈 판수 (직접 입력. t = 노이란+신전, e = 원정)
     plan/_craft          { make, have, price }  제작 탭: 만들 장비, 보유 재료, 재료 시세 (craft.js)
     checks/<기간>/<캐릭터|_acct>/<항목>  수동 체크 (이 페이지에서 클릭)
   앱 전용 사이트(window.PARTY_APP, scripts/potato/)는 같은 모양을 u/<키>/ 에서 읽고 씀.
   사용자끼리는 서로 데이터를 건드리지 않는다는 전제 (로그인 없음). */
(function () {
  "use strict";

  var JOBS = { 0: "검성", 1: "수호성", 2: "궁성", 3: "살성", 4: "마도성", 5: "치유성", 6: "정령성", 7: "호법성", 8: "권성" };
  var JOB_COLORS = ["#75bfd1", "#6d89d1", "#5ea787", "#8ece85", "#a17dd3", "#c9b570", "#b8349c", "#e5852a", "#d93a3a"];   // 앱(ui.py JOBS)과 같은 색
  var HOUR_MS = 3600000, DAY_MS = 24 * HOUR_MS;
  var DOW_KO = ["일", "월", "화", "수", "목", "금", "토"];

  // 성역: 감지된 TicketId 를 작은 순으로 루드라·침식·무스펠·비탄(·시련) 에 배정 (본 사이트와 같은 규칙)
  var SANCT_FIELDS = [
    { key: "rudra", label: "루드라", dow: 3, hour: 5 },
    { key: "erosion", label: "침식", dow: 3, hour: 5 },
    { key: "muspel", label: "무스펠", dow: 3, hour: 5 },
    { key: "grief", label: "비탄", dow: 3, hour: 5 },
  ];
  // 시련: 미터기 데이터 없음 → 수동 체크(매주 초기화) + 단수 기록(4~24단, 초기화 안 됨, party/<사용자>/trial/<캐릭터>)
  //       감자월드(LIVE)만: 앱이 읽은 chars/<캐릭터>/tl { rem 남은 횟수, st 깬 단수, stAt } 로 이번 주에 깼으면 자동 체크 + 단수
  // 초월: 남은 횟수(chars/<캐릭터>/tr) 0 이면 자동 체크, 없으면 시련과 같은 방식 (수동 체크 매주 초기화 + 단수 1~3단 유지, party/<사용자>/trans/<캐릭터>)
  var TRIAL = { key: "trial", label: "시련", dow: 3, hour: 5, store: "trial", min: 4, max: 24 };
  var TRANS = { key: "trans", label: "초월", dow: 3, hour: 5, store: "trans", min: 1, max: 3 };
  // 초월 단수로 저장하는 값: 21~23 = 에라쿠스 1~3단, 11~13 = 서리바람협곡 1~3단, 1~3 = 예전에 던전 구분 없이 고른 것
  var TRANS_DG = [{ n: 20, id: 610110, name: "에라쿠스", dot: "🟡", cls: "era" }, { n: 10, id: 610090, name: "서리바람협곡", dot: "🔵", cls: "frost" }];   // id = 앱이 읽는 던전 번호(tr.dg)
  function transDg(v) { return TRANS_DG.filter(function (d) { return v > d.n && v < d.n + 10; })[0] || null; }
  function transRead(tr) {   // 앱이 읽은 마지막 클리어 → 위의 값
    var d = TRANS_DG.filter(function (x) { return x.id === tr.dg; })[0];
    return (d ? d.n : 0) + tr.st;
  }
  var STAGED = [TRIAL, TRANS], TRIAL_MAX = 7;   // 시련은 한 주에 7번
  var ACCOUNT_FIELDS = [
    { key: "awaken", label: "각성전", dow: 3, hour: 5 },
    { key: "daily", label: "일일던전", dow: 3, hour: 5 },
  ];
  // 회랑: ArtifactId 504013 하층, 504014 중층 (2026-12 부터. 전에는 1001~1003 · 2001~2003 으로 나뉘어 있었음)
  var CORRIDORS = [["504013", "하층"], ["504014", "중층"]];

  var STATE = {
    tab: (location.search.match(/[?&]tab=(content|cur|plan|craft)\b/) || [])[1] || lsGet("party.tab") || "content",
    user: lsGet("party.user") || "all",
    party: null,       // Firebase party 전체
    error: null,
  };

  var DG = window.DUNGEONS || null;   // dungeons.js (계획 탭)
  if ((STATE.tab === "plan" && !DG) || (STATE.tab === "craft" && !window.CRAFT)) STATE.tab = "content";

  // ---------- utils ----------
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function el(tag, cls, html) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (html != null) n.innerHTML = html;
    return n;
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function N(n) { return (n == null || n === "" || isNaN(n)) ? "–" : Number(n).toLocaleString("ko-KR"); }
  function tms(iso) {   // 미터기 시각은 소수점 6자리라 3자리로 자름
    return iso ? new Date(String(iso).replace(/(\.\d{3})\d+/, "$1")).getTime() : NaN;
  }
  function timeAgo(iso) {
    var t = tms(iso);
    if (isNaN(t)) return "";
    var s = Math.floor((Date.now() - t) / 1000);
    if (s < 90) return "방금 전";
    var m = Math.floor(s / 60); if (m < 60) return m + "분 전";
    var h = Math.floor(m / 60); if (h < 48) return h + "시간 전";
    return Math.floor(h / 24) + "일 전";
  }
  function fmtDT(iso) {
    var t = tms(iso);
    if (isNaN(t)) return String(iso || "");
    var d = new Date(t);
    function p(n) { return (n < 10 ? "0" : "") + n; }
    return (d.getMonth() + 1) + "/" + d.getDate() + " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }
  function seen(iso) { return iso ? "확인 " + fmtDT(iso) + " (" + timeAgo(iso) + ")" : ""; }
  function kinaFmt(n) {
    if (n == null || isNaN(n)) return "–";
    n = Number(n);
    if (n >= 1e8) return (n / 1e8).toFixed(2).replace(/\.?0+$/, "") + "억";
    if (n >= 1e4) return Math.round(n / 1e4).toLocaleString("ko-KR") + "만";
    return n.toLocaleString("ko-KR");
  }
  function cpFmt(n) {   // 전투력 짧게: 712,345 → 712K, 1,028,000 → 1.02M (세 자리까지, 버림)
    n = Number(n);
    if (!n) return "–";
    if (n < 1e6) return Math.floor(n / 1e3) + "K";
    return Math.floor(n / 1e4) / 100 + "M";
  }
  function td(html, cls, title) {
    var n = el("td", cls || "", html);
    if (title) n.title = title;
    return n;
  }
  function makeCols(cols) {
    var cg = el("colgroup");
    cols.forEach(function (c) { cg.appendChild(el("col", c.cls || "")); });
    return cg;
  }
  function headerRow(cols) {
    var tr = el("tr");
    cols.forEach(function (col) {
      var th = el("th", col.cls || "", esc(col.label));
      if (col.title) th.title = col.title;
      tr.appendChild(th);
    });
    return tr;
  }

  // 지정 요일/시각(KST) 의 가장 최근 경계(ms) 와 기간 키
  function periodStartMs(dow, hour) {
    var kstNow = Date.now() + 9 * HOUR_MS, d = new Date(kstNow);
    var diff = (d.getUTCDay() - dow + 7) % 7;
    if (diff === 0 && d.getUTCHours() + d.getUTCMinutes() / 60 < hour) diff = 7;
    var day = Math.floor(kstNow / DAY_MS) - diff;
    return day * DAY_MS + Math.round(hour * 60) * 60000 - 9 * HOUR_MS;
  }
  // 회랑 초기화: 수·토 21시(KST) 중 최근 것.
  // 앱 화면(감자월드·패킷 테스트)은 앱이 어비스 입장창에서 읽은 그 서버의 점령전 시각(chars.<캐릭터>.sg)으로 (못 읽었으면 21시)
  function siegeHour(server) {
    var best = null;
    if (LIVE && server != null) Object.keys(STATE.party || {}).forEach(function (u) {
      var cs = (STATE.party[u] || {}).chars || {};
      Object.keys(cs).forEach(function (k) { var c = cs[k]; if (c && c.sg && String(c.server) === String(server) && tms(c.sg.next) && (!best || tms(c.sg.at) > tms(best.at))) best = c.sg; });
    });
    return best ? Math.floor((tms(best.next) + 9 * HOUR_MS) / 60000) % 1440 / 60 : 21;
  }
  function corridorStartMs(server) { var h = siegeHour(server); return Math.max(periodStartMs(3, h), periodStartMs(6, h)); }
  function siegeText(chars) {   // "21:20", 서버마다 다르면 "21:20(2010) · 21:50(2018)"
    var by = {};
    chars.forEach(function (c) { var m = Math.round(siegeHour(c.server) * 60); by[c.server] = Math.floor(m / 60) + ":" + ("0" + m % 60).slice(-2); });
    var ks = Object.keys(by), one = ks.every(function (k) { return by[k] === by[ks[0]]; });
    return one ? by[ks[0]] || "21:00" : ks.map(function (k) { return by[k] + "(" + k + ")"; }).join(" · ");
  }
  function periodKey(f) {
    var d = new Date(periodStartMs(f.dow, f.hour) + 9 * HOUR_MS);
    function p(n) { return (n < 10 ? "0" : "") + n; }
    return d.getUTCFullYear() + p(d.getUTCMonth() + 1) + p(d.getUTCDate()) + "-" + f.hour;
  }

  // ---------- 오드 / 악몽 (감지값 + 자연 충전 추정) ----------
  var ODE_MAX = 840, ODE_REGEN = 15, NM_MAX = 14, NM_REGEN = 2;
  function odeTick(ms) { return Math.floor((ms + 7 * HOUR_MS) / (3 * HOUR_MS)); }   // KST 02시부터 3시간마다
  function nmTick(ms) { return Math.floor((ms + 4 * HOUR_MS) / DAY_MS); }           // KST 05시
  function regen(v, max, step, tick) {
    if (!v || v.base == null) return null;
    var t = tms(v.at), base = Number(v.base), n = 0;
    if (!isNaN(t)) {
      n = Math.max(0, tick(Date.now()) - tick(t));
      if (base < max) base = Math.min(max, base + n * step);
    }
    return { base: base, bonus: v.bonus == null ? 0 : Number(v.bonus), at: v.at, stored: Number(v.base), ticks: n };
  }
  // 기본 오드가 840 이 되는 시각까지 남은 ms (0 = 이미 가득)
  function odeFullMs(r) {
    if (r.base >= ODE_MAX) return 0;
    var k = odeTick(Date.now()) + Math.ceil((ODE_MAX - r.base) / ODE_REGEN);
    return k * 3 * HOUR_MS - 7 * HOUR_MS - Date.now();
  }
  function fullCell(r) {
    if (!r) return td("–", "num full", "오드 미감지");
    var ms = odeFullMs(r);
    if (!ms) return td("가득", "num full max", "기본 오드 840 · 더 충전되지 않음");
    var m = Math.ceil(ms / 60000), d = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60);
    var txt = d ? d + "일" + (h ? " " + h + "시간" : "") : h ? h + "시간" + (m % 60 ? " " + m % 60 + "분" : "") : m + "분";
    return td(txt, "num full" + (ms < DAY_MS ? " soon" : ""), fmtDT(new Date(Date.now() + ms).toISOString()) + " 에 840 · 3시간마다 +15 기준 추정");
  }
  var ODE_HOT = 700;   // 패킷 테스트: 기본 오드가 이 이상이면 빨간 글씨
  function regenCell(r, unit, hot) {
    if (!r) return td("–", "num ro od", SEEN_BY + " 미감지");
    // 기본은 오른쪽, 추가는 왼쪽 정렬 → 둘 사이 경계가 모든 줄에서 칸 가운데
    return td('<span class="od2"><span' + (hot && r.base >= hot ? ' class="hot"' : "") + ">" + N(r.base) + '</span><span class="bn">(+' + N(r.bonus) + ")</span></span>", "num ro od",
      seen(r.at) + (r.ticks ? " · 당시 " + r.stored + ", 충전 " + r.ticks + "회 추정" : "") + " · " + unit);
  }

  // ---------- Firebase ----------
  var FB_CFG = window.AION2_FIREBASE || null, fbdb = null;
  // ?demo 로 열면 Firebase 대신 demo.json (체크는 이 화면에서만 바뀌고 저장 안 됨)
  // pkt.html: window.PARTY_PKT 가 있으면 패킷 테스트 화면 (로컬 pkt.json, 저장 안 함)
  var PKT = !!window.PARTY_PKT;
  // 앱 전용 사이트(감자월드): window.PARTY_APP. 주소 # 뒤의 키로 u/<키> 하나만 읽고 씀 (목록은 규칙으로 막혀 있음)
  var APP = !!window.PARTY_APP, KEY_RX = /^[0-9a-f]{40}$/, KEY = null;
  var LIVE = PKT || APP;   // 값이 패킷에서만 오는 화면
  var SEEN_BY = APP ? "앱" : "미터기";
  function takeKey() {
    var h = location.hash.slice(1);
    if (KEY_RX.test(h)) { lsSet("potato.key", h); history.replaceState(null, "", location.pathname + location.search); }   // 화면 공유할 때 주소에 안 보이게
    KEY = lsGet("potato.key"); if (KEY_RX.test(h)) KEY = h;
    if (!KEY_RX.test(KEY || "")) KEY = null;
  }
  function base(u) { return APP ? "u/" + KEY : "party/" + u; }
  var DEMO = PKT || /[?&]demo\b/.test(location.search);
  var SRC = PKT ? "./pkt.json" : "./demo.json";
  function demoInit() {
    fetch(SRC + "?v=" + Date.now()).then(function (r) { return r.json(); }).then(function (d) {
      STATE.party = d; render();
      if (PKT) setInterval(pktPoll, 5000);
    }).catch(function (e) { STATE.error = SRC.slice(2) + " 을 못 읽음: " + esc(e.message); render(); });
  }
  // 패킷 테스트: 실시간 수집(live.py)이 pkt.json 을 고치면 다시 그림 (화면에서 바꾼 체크는 유지)
  function pktPoll() {
    if (document.hidden || document.querySelector("input:focus")) return;
    fetch(SRC + "?v=" + Date.now(), { cache: "no-store" }).then(function (r) { return r.json(); }).then(function (d) {
      Object.keys(d).forEach(function (u) {
        var cur = STATE.party[u], nu = d[u];
        if (!cur) { STATE.party[u] = nu; return; }
        if (JSON.stringify(cur.status) === JSON.stringify(nu.status)) return;
        cur.status = nu.status; cur.chars = nu.chars; cur.changed = true;
      });
      var any = Object.keys(STATE.party).some(function (u) { var c = STATE.party[u].changed; delete STATE.party[u].changed; return c; });
      if (any) render();
    }).catch(function () {});
  }
  function fbInit() {
    if (DEMO) { demoInit(); return; }
    if (!FB_CFG || !window.firebase || !FB_CFG.databaseURL) { STATE.error = "Firebase 설정 없음"; render(); return; }
    if (APP) {
      takeKey();
      window.addEventListener("hashchange", function () { if (KEY_RX.test(location.hash.slice(1))) location.reload(); });   // 열어 둔 화면에서 다른 링크를 누름
      if (!KEY) { render(); return; }
    }
    firebase.initializeApp(FB_CFG);
    fbdb = firebase.database();
    if (APP) {
      fbdb.ref(base()).on("value", function (s) { STATE.party = { p1: s.val() || {} }; STATE.error = null; render(); },
        function (e) { STATE.error = "값을 읽지 못했습니다: " + esc(e && e.message); render(); });
      return;
    }
    fbdb.ref("party").on("value", function (s) {
      STATE.party = s.val() || {};
      STATE.error = null;
      render();
    }, function (e) {
      STATE.error = /permission/i.test(String(e && e.message)) ?
        "Firebase 규칙에 party 경로가 없어 읽을 수 없습니다. (관리자: Realtime Database 규칙에 \"party\" 추가)" :
        "Firebase 오류: " + esc(e && e.message);
      render();
    });
  }
  function chkGet(u, f, who) {
    var c = (STATE.party[u] || {}).checks || {}, p = c[periodKey(f)] || {};
    return !!(p[who] && p[who][f.key]);
  }
  function chkSet(u, f, who, on) {
    if (DEMO) {
      var c = STATE.party[u].checks = STATE.party[u].checks || {}, pk = periodKey(f);
      c[pk] = c[pk] || {}; c[pk][who] = c[pk][who] || {}; c[pk][who][f.key] = on || null;
      render(); return;
    }
    fbdb.ref(base(u) + "/checks/" + periodKey(f) + "/" + who + "/" + f.key).set(on ? true : null)
      .catch(function (e) { alert("저장 실패: " + (e && e.message)); });
  }
  function stageGet(f, u, ck) { var v = ((STATE.party[u] || {})[f.store] || {})[ck]; return v == null ? null : Number(v); }
  function stageSet(f, u, ck, v) {
    if (DEMO) { var t = STATE.party[u][f.store] = STATE.party[u][f.store] || {}; t[ck] = v; render(); return; }
    fbdb.ref(base(u) + "/" + f.store + "/" + ck).set(v == null ? null : v)
      .catch(function (e) { alert("저장 실패: " + (e && e.message)); });
  }
  function orderSet(u, keys) {   // keys = null 이면 전투력순으로 되돌림
    if (DEMO) { STATE.party[u].order = keys; render(); return; }
    fbdb.ref(base(u) + "/order").set(keys)
      .catch(function (e) { alert("저장 실패: " + (e && e.message)); });
  }
  // 지난 기간의 수동 체크는 정리 (이번 기간 키만 남김)
  function pruneChecks(u) {
    var c = (STATE.party[u] || {}).checks;
    if (!c || DEMO) return;
    var keep = {};
    SANCT_FIELDS.concat(ACCOUNT_FIELDS, STAGED).forEach(function (f) { keep[periodKey(f)] = 1; });
    Object.keys(c).forEach(function (pk) { if (!keep[pk]) fbdb.ref(base(u) + "/checks/" + pk).remove(); });
  }

  // ---------- 데이터 가공 ----------
  function usersOf() {
    var p = STATE.party || {};
    return Object.keys(p).filter(function (k) { return /^p\d+$/.test(k); })
      .sort(function (a, b) { return Number(a.slice(1)) - Number(b.slice(1)); });
  }
  function charsOf(u) {
    var cs = (STATE.party[u] || {}).chars || {}, pos = {};
    var ord = (STATE.party[u] || {}).order || [];
    Object.keys(ord).forEach(function (i) { pos[ord[i]] = Number(i); });
    function at(c) { return pos[c._key] == null ? Infinity : pos[c._key]; }   // 순서에 없는 새 캐릭터는 맨 뒤
    return Object.keys(cs).map(function (k) { var c = cs[k]; c._key = k; return c; })
      .sort(function (a, b) {
        var x = at(a), y = at(b);
        return x !== y ? (x < y ? -1 : 1) : (Number(b.cp) || 0) - (Number(a.cp) || 0);
      });
  }
  var SANCT_MAP = {};
  function buildSanctMap() {
    var ids = {};
    usersOf().forEach(function (u) {
      charsOf(u).forEach(function (c) { Object.keys(c.sc || {}).forEach(function (k) { ids[k.replace(/^t/, "")] = 1; }); });
    });
    var list = Object.keys(ids).sort(function (a, b) { return (Number(a) - Number(b)) || (a < b ? -1 : 1); });
    SANCT_MAP = {};
    if (LIVE) {   // 네 성역 모두 확인됨
      ["t90000002", "t90000004", "t90000006", "t90000008"].forEach(function (id, i) { SANCT_MAP[SANCT_FIELDS[i].key] = id; });
      return;
    }
    if (list.length !== 4 && list.length !== 5) list = ["90000002", "90000004", "90000006", "90000008"];   // 아직 다 안 모임 → 확인된 번호
    list.slice(0, 4).forEach(function (id, i) { SANCT_MAP[SANCT_FIELDS[i].key] = "t" + id; });
  }
  function sanctOf(c, f) {
    var id = SANCT_MAP[f.key], e = id && c.sc && c.sc[id];
    if (!e || tms(e.at) < periodStartMs(f.dow, f.hour)) return null;
    return e;
  }
  // 각성전 티켓은 계정 공유 → 그 사용자 캐릭터 중 가장 최근 감지값
  function latestAw(chars) {
    var best = null;
    chars.forEach(function (c) { if (c.aw && c.aw.base != null && (!best || tms(c.aw.at) > tms(best.at))) best = c.aw; });
    return best;
  }
  // 패킷 테스트: 서버 공유 값 → 서버별로 가장 최근에 본 캐릭터의 값
  function sharedOf(chars, k) {
    var by = {};
    chars.forEach(function (c) { var v = c[k]; if (v && (!by[c.server] || tms(v.at) > tms(by[c.server].at))) by[c.server] = v; });
    return by;
  }
  // 회랑에서 받는 개수는 서버 공용 → 이번 회차에 같은 서버 캐릭터가 받은 개수
  function corridorGot(c, k) { return !!c.crk && tms(c.crk[k + "Had"]) >= corridorStartMs(c.server); }
  function corridorShared(chars, server, k) {
    return chars.reduce(function (n, c) { return c.server === server && corridorGot(c, k) ? Math.max(n, Number(c.crk[k + "Max"]) || 0) : n; }, 0);
  }
  // 앱(a2live)이 올린 값이 있는 사용자 → 패킷에서만 나오는 칸(일일던전·슈고·주화 등)도 보여줌
  function isLive(chars) { return LIVE || chars.some(function (c) { return c.crk || c.dd; }); }
  function totalKina(c) {
    var kn = c.kn || {};
    return kn.kina == null && kn.engraved == null ? null : Number(kn.kina || 0) + Number(kn.engraved || 0);
  }
  // 주간 수익: party/<사용자>/income = { wk, c: { <캐릭터>: { g, at } } } (앱 sync.py 가 계산). 던전(오드)·성역에서 받은 키나만 더한 값
  function incomeOf(u, c) {
    var inc = (STATE.party[u] || {}).income;
    if (!inc || inc.wk !== periodKey({ dow: 3, hour: 5 })) return null;
    var v = (inc.c || {})[c._key];
    return { g: v ? Number(v.g) : 0, at: v ? v.at : "" };
  }
  function wkUsed(w) {
    if (!w || w.used == null) return null;
    var r = tms(w.resets);
    return !isNaN(r) && Date.now() >= r ? 0 : Number(w.used);
  }

  // 일일·주간 임무: chars/<캐릭터>/tk = { d, w: { ids 받은 목록, fin 끝낸 번호, resets, at } }. 초기화가 지났으면 다시 접속할 때까지 모름
  function taskOf(c, k) {
    var g = (c.tk || {})[k]; if (!g || !(tms(g.resets) > Date.now())) return null;
    var ids = g.ids || [], fin = g.fin || [];
    var n = ids.length ? ids.filter(function (i) { return fin.indexOf(i) >= 0; }).length : fin.length;
    return { n: n, all: ids.length, at: g.at };
  }
  function taskTd(c, k, label) {
    var v = taskOf(c, k), done = v && v.all > 0 && v.n >= v.all;
    return td(!v ? "–" : done ? "✓" : v.n + (v.all ? "/" + v.all : ""), "cr" + (done ? " on" : ""),
      label + " 임무 · " + (v ? "완료 " + v.n + (v.all ? " / 받은 것 " + v.all : "") + (v.at ? " · " + seen(v.at) : "") : "초기화 뒤 아직 접속하지 않았거나 미감지"));
  }

  // ---------- 화면 ----------
  var app = document.getElementById("app");
  var userBar = document.getElementById("userBar");
  var toggle = document.getElementById("tabToggle");

  toggle.addEventListener("click", function (e) {
    var b = e.target.closest("button");
    if (!b) return;
    STATE.tab = b.getAttribute("data-tab");
    lsSet("party.tab", STATE.tab);
    render();
  });

  function syncBadge(u) {
    var st = (STATE.party[u] || {}).status;
    if (!st) return el("span", "sync old", "동기화 기록 없음");
    if (st.code && st.code !== "OK") {
      var b = el("span", "sync err", esc(st.code) + " · " + esc(timeAgo(st.at)));
      b.title = (st.msg || "") + (st.ok ? " · 마지막 성공 " + fmtDT(st.ok) : "");
      return b;
    }
    var old = Date.now() - tms(st.ok || st.at) > 3 * DAY_MS;
    var s = el("span", "sync " + (old ? "old" : "ok"), "동기화 " + esc(timeAgo(st.ok || st.at)));
    s.title = fmtDT(st.ok || st.at) + " · 캐릭터 " + (st.chars || 0) + "명 · v" + (st.ver || "?") + (st.pc ? " · " + st.pc : "");
    return s;
  }

  // ---------- 계획 탭: 가진 오드로 어디를 몇 번 갈지, 예상 수익 ----------
  var PLAN = (function () {
    var d = {}; try { d = JSON.parse(lsGet("party.plan") || "{}"); } catch (e) {}
    return { mode: d.mode || "week", buy: d.buy !== false, goal: d.goal || "sum", price: d.price || {} };   // 이 브라우저에만 저장
  })();
  function planSave() { lsSet("party.plan", JSON.stringify(PLAN)); render(); }
  function price(k) { return PLAN.price[k] == null ? DG.PRICE[k] : PLAN.price[k]; }
  function dgOf(id) { return DG.list.filter(function (d) { return d.id === id; })[0] || null; }
  function matOf(d) { return d.sil * price("sil") + d.cry; }
  function sumOf(d) { return d.kina + d.eng + matOf(d); }
  function perOde(d) { return sumOf(d) / d.ode; }
  // 갈 수 있는 던전 중 오드당 수익이 가장 높은 것. 에라쿠스·서리바람은 컨텐츠 탭에 적어 둔 초월 단수가 있으면 그 단수
  function autoDg(type, u, c) {
    if (type === "l") {
      // 보상 묶음: 에라 단수 그대로, 서리는 한 단 위의 에라와 같음 (서리 3단 보상은 몰라서 가장 높은 묶음으로)
      var v = stageGet(TRANS, u, c._key), dg = transDg(v), st = v && Math.min(TRANS.max, v % 10 + (dg && dg.cls === "frost" ? 1 : 0)), rec = st && DG.list.filter(function (d) { return d.type === "l" && d.stage === st; })[0];
      if (rec) return rec;
    }
    return DG.list.filter(function (d) { return d.type === type && Number(c.cp) >= d.cp * 1000; })
      .sort(function (a, b) { return perOde(b) - perOde(a); })[0] || null;
  }
  function planGet(u, ck) { return ((STATE.party[u] || {}).plan || {})[ck] || {}; }
  function planSet(u, ck, type, id) {
    if (DEMO) { var p = STATE.party[u].plan = STATE.party[u].plan || {}; p[ck] = p[ck] || {}; p[ck][type] = id; render(); return; }
    fbdb.ref(base(u) + "/plan/" + ck + "/" + type).set(id)
      .catch(function (e) { alert("저장 실패: " + (e && e.message)); });
  }
  function planOf(u, c) {
    var full = PLAN.mode === "full", sel = planGet(u, c._key), r = { runs: {}, have: 0, regen: 0, shop: 0, craft: 0 };
    ["l", "t", "e"].forEach(function (k) { r[k] = sel[k] === "x" ? null : dgOf(sel[k]) || autoDg(k, u, c); r.runs[k] = 0; });
    // 쓸 수 있는 오드
    var o = regen(c.ode, ODE_MAX, ODE_REGEN, odeTick), next = periodStartMs(3, 5) + 7 * DAY_MS;
    if (full) r.regen = 7 * 8 * ODE_REGEN;
    else {
      if (o) r.have = o.base + o.bonus;
      if (o && PLAN.mode === "week") r.regen = Math.max(0, odeTick(next - 1) - odeTick(Date.now())) * ODE_REGEN;
    }
    r.now = o;
    if (PLAN.buy && PLAN.mode !== "now") ["shop", "craft"].forEach(function (k) {
      var w = wkUsed((c.wk || {})[k]);
      r[k] = full ? 4 : w == null ? 0 : Math.max(0, 4 - w);
    });
    r.noOde = !full && !o;
    r.add = r.regen + (r.shop + r.craft) * DG.ODE_PACK;
    r.ode = r.have + r.add;
    return r;
  }
  // 제작 탭 저장. path 예: "have/m610530010"
  function craftSet(u, path, v) {
    if (!DEMO) {
      fbdb.ref(base(u) + "/plan/_craft/" + path).set(v).catch(function (e) { alert("저장 실패: " + (e && e.message)); });
      return;
    }
    var o = STATE.party[u]; ["plan", "_craft"].concat(path.split("/")).forEach(function (k, i, a) {
      if (i < a.length - 1) o = o[k] = o[k] || {}; else if (v == null) delete o[k]; else o[k] = v;
    });
    render();
  }
  function doneOf(u, k) { var x = planGet(u, "_done"); return PLAN.mode !== "full" && x.wk === periodKey(TRANS) ? Number(x[k]) || 0 : 0; }
  // 에라쿠스·서리바람(둘이 합쳐 주 5회)에서 이번 주에 쓴 횟수: 미터기의 남은 횟수로 계산
  function limitedDone(u, c) {
    if (PLAN.mode === "full") return 0;
    if (transDone(u, c)) return DG.LIMIT;
    return c.tr && tms(c.tr.at) >= periodStartMs(TRANS.dow, TRANS.hour) ? Math.max(0, DG.LIMIT - c.tr.rem) : 0;
  }
  // 한 사용자 전체를 채우는 순서
  //  1) 에라쿠스·서리바람: 오드당 가장 많이 벌어서 남은 횟수만큼 먼저
  //  2) 남은 오드: 전투력 DG.RAID_CP 이상은 원정 먼저, 그 아래는 노이란·신전 먼저 (갈 곳이 없거나 "안 감"이면 다른 쪽)
  //     비각인 키나 우선이면 계정 한도 안이라 비각인 키나가 나오는 판을 먼저 채우고, 남은 오드만 위 순서로
  //  3) 계정 한도(DG.FREE)를 넘은 판은 키나도 각인키나 → 한도는 키나가 많이 나오는 판부터 씀
  function planAll(u, chars) {
    var rs = chars.map(function (c) { return planOf(u, c); }), q = { rs: rs, t: doneOf(u, "t"), e: doneOf(u, "e") };
    q.auto = chars.reduce(function (n, c) { return n + limitedDone(u, c); }, 0);   // 초월 15회는 네 곳을 모두 합쳐 셈
    var free = { t: Math.max(0, DG.FREE.t - q.auto - q.t), e: Math.max(0, DG.FREE.e - q.e) };
    var cap = { t: free.t, e: free.e };
    function add(r, k, max) {
      var d = r[k]; if (!d) return 0;
      var n = Math.min(Math.floor(r.rest / d.ode), max); r.runs[k] += n; r.rest -= n * d.ode; return n;
    }
    function raid(r) { return r.cp >= DG.RAID_CP * 1000; }
    function fill(k, list) {   // 계정 한도 안에서, 판당 키나가 많은 캐릭터부터
      list.filter(function (r) { return r[k] && r[k].kina; }).sort(function (a, b) { return b[k].kina - a[k].kina; }).forEach(function (r) { free[k] -= add(r, k, free[k]); });
    }
    rs.forEach(function (r, i) {
      r.rest = r.ode; r.ok = { l: 0, t: 0, e: 0 }; r.cp = Number(chars[i].cp) || 0;
      free.t = Math.max(0, free.t - add(r, "l", DG.LIMIT - limitedDone(u, chars[i])));
    });
    if (PLAN.goal === "kina") {
      var hi = rs.filter(raid), lo = rs.filter(function (r) { return !raid(r); });
      fill("e", hi); fill("t", lo); fill("t", hi); fill("e", lo);
    }
    rs.forEach(function (r) {
      (raid(r) ? ["e", "t"] : ["t", "e"]).forEach(function (k) { add(r, k, Infinity); });
    });
    // 한도 배정: 판당 키나가 많은 것부터, 같으면 전투력이 낮은 캐릭터부터 (높은 캐릭터는 원정에서도 키나를 많이 범)
    [["t", ["l", "t"]], ["e", ["e"]]].forEach(function (g) {
      var list = [];
      rs.forEach(function (r) { g[1].forEach(function (k) { if (r.runs[k] && r[k].kina) list.push([r, k]); }); });
      list.sort(function (a, b) { return b[0][b[1]].kina - a[0][a[1]].kina || a[0].cp - b[0].cp; }).forEach(function (x) {
        var n = Math.min(x[0].runs[x[1]], cap[g[0]]); x[0].ok[x[1]] = n; cap[g[0]] -= n;
      });
    });
    rs.forEach(function (r) {
      r.use = r.ode - r.rest; r.kina = r.eng = r.mat = r.stone = r.over = r.sil = r.cry = 0;
      ["l", "t", "e"].forEach(function (k) {
        var d = r[k], n = r.runs[k], ok = r.ok[k]; if (!n) return;
        r.kina += d.kina * ok; r.eng += d.eng * n + d.kina * (n - ok); if (d.kina) r.over += n - ok;
        r.mat += matOf(d) * n; r.sil += d.sil * n; r.cry += d.cry * n; r.stone += d.stone * n;
      });
      r.cost = r.use ? r.shop * price("buy") + r.craft * price("craft") : 0;   // 갈 곳이 없으면 계산하지 않음
      r.net = r.kina + r.eng + r.mat - r.cost;
    });
    return q;
  }
  function quotaBox(u, q) {
    var w = el("div", "acct-chk");
    w.title = "계정 합계로 초월(신전·노이란·에라쿠스·서리바람 모두) " + DG.FREE.t + "회, 원정 " + DG.FREE.e + "회를 넘으면 키나도 전부 각인키나로 나옴 · 수 05시(KST) 초기화로 계산";
    w.appendChild(el("span", "acct-ttl", "이번 주 이미 돈 판수"));
    var au = el("span", "acct-item", "에라쿠스·서리바람");
    au.title = APP ? "앱이 읽은 남은 횟수로 자동 계산" : "미터기의 남은 횟수로 자동 계산 (연동 프로그램 v3 부터)";
    au.appendChild(el("span", "acct-cnt", String(q.auto))); w.appendChild(au);
    [["t", "+ 노이란·신전"], ["e", "원정"]].forEach(function (x) {
      var a = el("label", "acct-item", x[1]), i = el("input", "qn");
      i.type = "number"; i.min = 0; i.value = q[x[0]]; i.disabled = PLAN.mode === "full";
      i.addEventListener("change", function () {
        var v = { wk: periodKey(TRANS), t: q.t, e: q.e }; v[x[0]] = Math.max(0, Math.floor(Number(i.value) || 0));
        if (DEMO) { var p = STATE.party[u].plan = STATE.party[u].plan || {}; p._done = v; render(); return; }
        fbdb.ref(base(u) + "/plan/_done").set(v).catch(function (e) { alert("저장 실패: " + (e && e.message)); });
      });
      var sum = q[x[0]] + (x[0] === "t" ? q.auto : 0), over = sum >= DG.FREE[x[0]];
      a.appendChild(i);
      a.appendChild(el("span", "acct-cnt" + (over ? " over" : ""), (x[0] === "t" ? "= " + sum + " " : "") + "/ " + DG.FREE[x[0]] + (over ? " 각인" : ""))); w.appendChild(a);
    });
    return w;
  }
  var GOAL_HELP = {
    sum: "각인키나도 키나와 똑같이 보고, 계정 한도를 넘어도 우선 던전을 계속 돕니다.",
    kina: "비각인 키나가 나오는 판(계정 한도 초월 " + (DG ? DG.FREE.t : 0) + "회 · 원정 " + (DG ? DG.FREE.e : 0) + "회 안)을 먼저 채우고, 남은 오드는 우선 던전에 씁니다.",
  };
  function planBar() {
    var bar = el("div", "planbar"), seg = el("div", "toggle");
    [["now", "지금 가진 오드"], ["week", "수요일까지"], ["full", "한 주 전체"]].forEach(function (m) {
      var b = el("button", PLAN.mode === m[0] ? "active" : "", m[1]);
      b.title = { now: "지금 있는 오드만 (자연 충전·상점·제작 제외)", week: "지금 있는 오드 + 수 05시까지 자연 충전", full: "수요일에 새로 시작한다고 보고 한 주 자연 충전 840" }[m[0]];
      b.addEventListener("click", function () { PLAN.mode = m[0]; planSave(); });
      seg.appendChild(b);
    });
    bar.appendChild(seg);
    var gl = el("div", "toggle");
    [["sum", "각인 포함", GOAL_HELP.sum], ["kina", "비각인 키나 우선", GOAL_HELP.kina]].forEach(function (m) {
      var b = el("button", PLAN.goal === m[0] ? "active" : "", m[1]); b.title = m[2];
      b.addEventListener("click", function () { PLAN.goal = m[0]; planSave(); });
      gl.appendChild(b);
    });
    bar.appendChild(gl);
    var lab = el("label", "pl-item"), cb = el("input"); cb.type = "checkbox"; cb.checked = PLAN.buy && PLAN.mode !== "now"; cb.disabled = PLAN.mode === "now";
    cb.addEventListener("change", function () { PLAN.buy = cb.checked; planSave(); });
    lab.appendChild(cb); lab.appendChild(document.createTextNode(" 상점·제작 오드 포함")); bar.appendChild(lab);
    [["buy", "오드 구매가"], ["craft", "오드 제작비"], ["sil", "실렌티움"]].forEach(function (x) {
      var l = el("label", "pl-item", x[1] + " "), i = el("input"); i.type = "number"; i.min = 0; i.step = 1000; i.value = price(x[0]);
      if (x[0] === "craft") l.title = "수수료 5,000 + 오드 25개 10,000 + 순도 오드 5개 20,000 + 순수 오드 1개 50,000";
      i.addEventListener("change", function () {
        if (i.value === "" || Number(i.value) < 0) delete PLAN.price[x[0]]; else PLAN.price[x[0]] = Number(i.value);
        planSave();
      });
      l.appendChild(i); bar.appendChild(l);
    });
    bar.appendChild(el("p", "pl-help", "<b>" + (PLAN.goal === "kina" ? "비각인 키나 우선" : "각인 포함") + "</b> " + GOAL_HELP[PLAN.goal] +
      " 우선 던전: 전투력 " + DG.RAID_CP + "K 이상은 원정, 미만은 노이란·신전 (에라쿠스·서리바람협곡은 항상 먼저)"));
    return bar;
  }
  function planCell(type, u, c, r) {
    var cell = td("", "dg dg-" + type), sel = el("select", "trial-sel"), auto = autoDg(type, u, c), cur = planGet(u, c._key)[type], n = r.runs[type];
    sel.appendChild(new Option("자동" + (auto ? ": " + short(auto) : ": 없음"), ""));
    DG.list.forEach(function (d) { if (d.type === type) sel.appendChild(new Option(short(d) + (Number(c.cp) < d.cp * 1000 ? " (전투력 부족)" : ""), d.id)); });
    sel.appendChild(new Option("안 감", "x"));
    sel.value = cur || "";
    sel.addEventListener("change", function () { planSet(u, c._key, type, sel.value || null); });
    cell.appendChild(el("span", "runs" + (n ? "" : " zero"), n + "판"));
    cell.appendChild(sel);
    if (type === "l" && r.l) cell.title = r.l.name;
    if (n > r.ok[type] && r[type].kina) cell.title = "계정 한도를 넘은 " + (n - r.ok[type]) + "판은 키나도 각인키나로 나옴";
    return cell;
  }
  function short(d) { return d.short; }
  // cols 묶음 [[이름, 칸 수]] → 머리글 두 줄 + 묶음 앞 세로선을 그리는 함수
  function groupHead(t, cols, groups) {
    var starts = [], at = 0, thead = el("thead"), gr = el("tr", "grouprow");
    groups.forEach(function (g) {
      var th = el("th", g[0] ? "grp" : "", g[0]); th.colSpan = g[1]; gr.appendChild(th);
      if (at) starts.push(at);
      at += g[1];
    });
    function sep(tr) { starts.forEach(function (i) { tr.children[i].classList.add("gs"); }); return tr; }
    t.appendChild(makeCols(cols)); thead.appendChild(gr); thead.appendChild(sep(headerRow(cols))); t.appendChild(thead);
    return sep;
  }
  function planTable(u, chars, q) {
    var cols = [
      { label: "이름", cls: "l name" }, { label: "전투력", cls: "num cp" },
      { label: "에라쿠스·서리바람협곡", cls: "dg dgl", title: "에라쿠스 2단 = 서리바람 1단, 3단 = 서리바람 2단 (보상 같음). 둘이 합쳐 주 5회 · 자동 = 컨텐츠 탭에 적어 둔 초월 단수, 없으면 전투력 기준" },
      { label: "원정", cls: "dg", title: "자동 = 전투력으로 갈 수 있는 곳 중 오드당 수익이 가장 높은 곳" },
      { label: "노이란·신전", cls: "dg", title: "자동 = 전투력으로 갈 수 있는 곳 중 오드당 수익이 가장 높은 곳" },
      { label: "순수익", cls: "num pn", title: "키나 + 각인키나 + 실렌티움 − 오드 비용" },
      { label: "키나", cls: "num ps" }, { label: "각인키나", cls: "num ps" }, { label: "실렌티움", cls: "num ps", title: "실렌티움을 키나로 환산. 노이란은 기타 결정도 포함" },
      { label: "강화석", cls: "num ps" },
    ];
    // 오드 칸은 기간에 따라 다름
    var M = PLAN.mode, buyTip = "이번 주에 남은 상점 구매 / 제작 개수 (1개 = 오드 40). 추가 예상에 들어 있음";
    var oc = {
      now: [["지금 오드", "num od odw", "기본(+충전)"], ["쓸 오드", "num ps", ""], ["남는 오드", "num ps", ""]],
      week: [["지금 오드", "num ps", "기본 + 충전"], ["추가 예상", "num ps", "수 05시까지 자연 충전 + 남은 상점·제작"], ["구매/제작", "ps buy", buyTip], ["합계", "num ps", "지금 오드 + 추가 예상"]],
      full: [["추가 예상", "num ps", "한 주 자연 충전 840 + 상점 4개·제작 4개 320"], ["구매/제작", "ps buy", buyTip], ["쓸 오드", "num ps", ""], ["남는 오드", "num ps", ""]],
    }[M];
    cols.splice.apply(cols, [5, 0].concat(oc.map(function (x) { return { label: x[0], cls: x[1], title: x[2] }; })));
    // r = 한 캐릭터 또는 합계(tot)
    function odeCells(r, tot) {
      function b(v) { return tot ? "<b>" + v + "</b>" : v; }
      var none = r.noOde, rest = "던전에 " + N(r.use) + " 쓰고 " + N(r.rest) + " 남음";
      var C = {
        "지금 오드": function () {
          if (M === "now" && !tot) return regenCell(r.now, "기본 최대 840 · 충전 최대 2000");
          return td(none ? "–" : b(N(r.have)), M === "now" ? "num od" : "num", none ? "오드 미감지" : tot ? "" : "기본 " + N(r.now && r.now.base) + " + 충전 " + N(r.now && r.now.bonus));
        },
        "추가 예상": function () { return td(none && !r.add ? "–" : b("+" + N(r.add)), "num kina up", "자연 충전 " + N(r.regen) + " + 상점 " + r.shop * DG.ODE_PACK + " + 제작 " + r.craft * DG.ODE_PACK); },
        "구매/제작": function () { return td(r.shop + r.craft ? b(r.shop + " / " + r.craft) : "–", "buy", r.shop + r.craft ? "상점 " + r.shop + "개 " + N(r.shop * price("buy")) + " + 제작 " + r.craft + "개 " + N(r.craft * price("craft")) + " 키나" : "살 것이 없거나 미감지"); },
        "합계": function () { return td(none ? "–" : b(N(r.ode)), "num", rest); },
        "쓸 오드": function () { return td(none ? "–" : b(N(r.use)), "num"); },
        "남는 오드": function () { return td(none ? "–" : b(N(r.rest)), "num rest"); },
      };
      return oc.map(function (x) { return C[x[0]](); });
    }
    var t = el("table", "grid plan"), sep = groupHead(t, cols, [["", 2], ["갈 던전", 3], ["오드", oc.length], ["예상 수익", 5]]), tb = el("tbody");
    var S = { l: 0, t: 0, e: 0, have: 0, regen: 0, add: 0, use: 0, ode: 0, shop: 0, craft: 0, rest: 0, kina: 0, eng: 0, mat: 0, cost: 0, net: 0, stone: 0 };
    chars.forEach(function (c, i) {
      var r = q.rs[i], tr = charRow(c), any = r.use > 0;
      Object.keys(S).forEach(function (k) { S[k] += k === "l" || k === "t" || k === "e" ? r.runs[k] : r[k]; });
      tr.appendChild(dotNameTd(c)); tr.appendChild(td(cpFmt(c.cp), "num cp", N(c.cp)));
      ["l", "e", "t"].forEach(function (k) { tr.appendChild(planCell(k, u, c, r)); });
      odeCells(r).forEach(function (x) { tr.appendChild(x); });
      tr.appendChild(td(any ? kinaFmt(r.net) : "–", "num kina ksum", any ? N(r.net) + (r.cost ? " · 오드 구매·제작비 " + N(r.cost) + " 뺌" : "") : "갈 수 있는 던전이 없거나 오드가 부족함"));
      [["kina", ""], ["eng", " eng"], ["mat", ""]].forEach(function (k) { tr.appendChild(td(any ? kinaFmt(r[k[0]]) : "–", "num kina" + k[1], any ? N(r[k[0]]) + (k[0] === "eng" && r.over ? " · 계정 한도를 넘은 " + r.over + "판의 키나 포함" : "") + (k[0] === "mat" ? " · 실렌티움 " + N(r.sil) + "개 " + N(r.sil * price("sil")) + (r.cry ? " + 기타 결정 " + N(r.cry) : "") : "") : "")); });
      tr.appendChild(td(any ? N(r.stone) : "–", "num"));
      tb.appendChild(sep(tr));
    });
    var tot = el("tr", "sumrow");
    function put(x) { tot.appendChild(td("<b>" + x[0] + "</b>", x[1], x[2])); }
    [["합계", "l name"], ["", "num cp"], [S.l + "판", "dg"], [S.e + "판", "dg"], [S.t + "판", "dg"]].forEach(put);
    odeCells(S, true).forEach(function (x) { tot.appendChild(x); });
    [[kinaFmt(S.net), "num kina ksum up", N(S.net) + (S.cost ? " · 오드 구매·제작비 " + N(S.cost) + " 뺌" : "")], [kinaFmt(S.kina), "num kina"], [kinaFmt(S.eng), "num kina eng"],
      [kinaFmt(S.mat), "num kina"], [N(S.stone), "num"]].forEach(put);
    tb.appendChild(sep(tot)); t.appendChild(tb);
    return t;
  }
  function dungeonTable() {
    var cols = [
      { label: "던전", cls: "l dname" }, { label: "전투력", cls: "num ps", title: "입장 전투력" }, { label: "오드", cls: "num ps" },
      { label: "키나", cls: "num ps" }, { label: "각인키나", cls: "num ps" }, { label: "실렌티움", cls: "num ps", title: "실렌티움을 키나로 환산. 노이란은 기타 결정도 포함" }, { label: "합계", cls: "num ps" },
      { label: "오드 40당", cls: "num ps", title: "오드 40(구매·제작 1개)으로 버는 키나 · 마우스를 올리면 사서 돌 때 남는 키나" },
      { label: "데바패스", cls: "num pn", title: "데바패스 오드 1,760 으로 돌고 패스 값(4천만 키나 환산)을 뺀 것 · 실렌티움 제외" },
      { label: "강화석", cls: "num ps" }, { label: "조율", cls: "num sm2", title: "영웅 조율" },
    ];
    var t = el("table", "grid dgt"), sep = groupHead(t, cols, [["", 3], ["한 판 보상", 4], ["효율", 2], ["그 밖에", 2]]), tb = el("tbody");
    DG.list.slice().sort(function (a, b) { return perOde(b) - perOde(a); }).forEach(function (d) {
      var tr = el("tr"), p40 = perOde(d) * DG.ODE_PACK;
      var pass = (d.kina + d.eng) / d.ode * DG.PASS.ode - DG.PASS.cost;
      tr.appendChild(td(esc(d.name) + (d.note ? ' <span class="nt">*</span>' : ""), "l dname", d.note || ""));
      tr.appendChild(td(d.cp + "K", "num")); tr.appendChild(td(d.ode, "num"));
      tr.appendChild(td(kinaFmt(d.kina), "num")); tr.appendChild(td(kinaFmt(d.eng), "num eng"));
      tr.appendChild(td(matOf(d) ? kinaFmt(matOf(d)) : "–", "num", "실렌티움 " + d.sil + "개 " + N(d.sil * price("sil")) + " + 결정 " + N(d.cry)));
      tr.appendChild(td(kinaFmt(sumOf(d)), "num", N(sumOf(d))));
      tr.appendChild(td(kinaFmt(p40), "num ksum", N(Math.round(p40)) + " · 오드를 사서 돌면 +" + N(Math.round(p40 - price("buy")))));
      tr.appendChild(td((pass >= 0 ? "+" : "−") + kinaFmt(Math.abs(pass)), "num"));
      tr.appendChild(td(N(d.stone), "num")); tr.appendChild(td(d.tune || "–", "num sm2"));
      tb.appendChild(sep(tr));
    });
    t.appendChild(tb);
    return t;
  }

  function accountBox(u, chars) {
    var wrap = el("div", "acct-chk"), live = isLive(chars);
    wrap.appendChild(el("span", "acct-ttl", live ? "서버 공유" : "계정 주간"));
    var aw = latestAw(chars);
    ACCOUNT_FIELDS.forEach(function (f) {
      var lab = el("label", "acct-item");
      lab.title = f.label + " · " + DOW_KO[f.dow] + " " + f.hour + "시(KST) 초기화";
      var cb = el("input");
      cb.type = "checkbox";
      cb.checked = chkGet(u, f, "_acct");
      if (f.key === "awaken" && aw && Number(aw.base) === 0 && tms(aw.at) >= periodStartMs(f.dow, f.hour)) {
        cb.checked = true; cb.disabled = true;
        lab.title += " · " + SEEN_BY + " 티켓 0 감지로 자동 체크";
      }
      var dd = null;   // 일일던전(서버당): 앱이 올린 사용자만 감지값 있음
      if (live && f.key === "daily") chars.forEach(function (c) { if (c.dd && (!dd || tms(c.dd.at) > tms(dd.at))) dd = c.dd; });
      if (dd && Number(dd.base) === 0 && tms(dd.at) >= periodStartMs(f.dow, f.hour)) {
        cb.checked = true; cb.disabled = true;
        lab.title += " · 기본 횟수 0 감지로 자동 체크 (추가 횟수는 따로)";
      }
      lab.classList.toggle("on", cb.checked);
      cb.addEventListener("change", function () { chkSet(u, f, "_acct", cb.checked); });
      lab.appendChild(cb);
      lab.appendChild(document.createTextNode(" " + f.label));
      if (live && f.key === "daily") {
        var dc = el("span", "acct-cnt", dd ? esc(dd.base) + "(+" + esc(dd.bonus || 0) + ")" : "–");
        dc.title = dd ? "일일던전 · " + seen(dd.at) : "미감지";
        lab.appendChild(dc);
      }
      if (f.key === "awaken") {
        var cnt = el("span", "acct-cnt", aw ? esc(aw.base) + "(+" + esc(aw.bonus || 0) + ")" : "–");
        cnt.title = aw ? "각성전 티켓 · " + seen(aw.at) : SEEN_BY + " 미감지";
        lab.appendChild(cnt);
      }
      wrap.appendChild(lab);
    });
    if (live) [["shugo", "슈고 열쇠", "base"], ["gs", "백년삼증표", "store"]].forEach(function (a) {
      var by = sharedOf(chars, a[0]), sv = Object.keys(by);
      var it = el("span", "acct-item", a[1]);
      it.appendChild(el("span", "acct-cnt", sv.length ? sv.map(function (k) { return (sv.length > 1 ? esc(k) + ": " : "") + N(by[k][a[2]]); }).join(" · ") : "–"));
      it.title = sv.length ? sv.map(function (k) { return "서버 " + k + " · " + seen(by[k].at); }).join("\n") : "미감지";
      wrap.appendChild(it);
    });
    return wrap;
  }

  // 순서 바꾸기: 손잡이를 끌어서 놓으면 저장 (마우스·터치). 끄는 동안은 다시 그리지 않음
  var DRAG = null;
  function dragMark(y) {
    var rows = DRAG.rows, i = 0;
    while (i < rows.length) { var b = rows[i].getBoundingClientRect(); if (y < b.top + b.height / 2) break; i++; }
    DRAG.to = i;
    rows.forEach(function (r, n) {
      r.classList.toggle("drop-t", n === i);
      r.classList.toggle("drop-b", i === rows.length && n === i - 1);
    });
  }
  function dragEnd(save) {
    var g = DRAG; if (!g) return;
    DRAG = null;
    var keys = g.rows.map(function (r) { return r.getAttribute("data-k"); }), from = g.from, to = g.to > from ? g.to - 1 : g.to;
    if (save && to !== from) { keys.splice(to, 0, keys.splice(from, 1)[0]); orderSet(g.u, keys); }
    render();
  }
  app.addEventListener("pointerdown", function (e) {
    var h = e.target.closest(".grip"); if (!h || e.button || DRAG) return;
    e.preventDefault();
    var tr = h.closest("tr"), rows = Array.prototype.slice.call(tr.parentNode.querySelectorAll("tr[data-k]"));
    DRAG = { id: e.pointerId, u: h.closest(".usec").getAttribute("data-u"), rows: rows, from: rows.indexOf(tr), to: rows.indexOf(tr) };
    tr.classList.add("dragging");
  });
  document.addEventListener("pointermove", function (e) { if (DRAG && e.pointerId === DRAG.id) dragMark(e.clientY); });
  document.addEventListener("pointerup", function (e) { if (DRAG && e.pointerId === DRAG.id) dragEnd(true); });
  document.addEventListener("pointercancel", function (e) { if (DRAG && e.pointerId === DRAG.id) dragEnd(false); });

  function charRow(c) { var tr = el("tr"); tr.setAttribute("data-k", c._key); return tr; }
  function nameTd(c) { return td('<span class="grip" title="끌어서 순서 바꾸기">⠿</span><span class="cn">' + esc(c.name) + "</span>", "l name", c.server ? "서버 " + c.server : ""); }
  // 재화·계획 탭: 직업 글자 대신 이름 왼쪽에 직업 색 점, 순서는 못 바꿈
  function dotNameTd(c) {
    return td('<span class="jdot" style="background:' + (JOB_COLORS[c.job] || "#d3cabd") + '"></span><span class="cn">' + esc(c.name) + "</span>", "l name",
      c.name + " · " + (JOBS[c.job] || "직업 미감지") + (c.server ? " · 서버 " + c.server : ""));
  }
  function jobTd(c) { return td(esc(JOBS[c.job] || "–"), "l cls"); }

  // 초월 완료: 이번 주에 본 남은 횟수 0 또는 직접 체크 (컨텐츠 탭과 같은 기준)
  function transDone(u, c) {
    return chkGet(u, TRANS, c._key) || !!(c.tr && c.tr.rem === 0 && tms(c.tr.at) >= periodStartMs(TRANS.dow, TRANS.hour));
  }
  function stageCell(f, u, c) {
    var cell = td("", "chk trial"), cb = el("input"), sel = el("select", "trial-sel");
    cb.type = "checkbox";
    cb.checked = chkGet(u, f, c._key);
    cb.addEventListener("change", function () { chkSet(u, f, c._key, cb.checked); });
    var cur = stageGet(f, u, c._key);
    sel.appendChild(new Option("–단", ""));
    if (LIVE && f === TRANS && c.tr && c.tr.st && tms(c.tr.stAt) >= periodStartMs(f.dow, f.hour) && (cur == null || !transDg(cur))) cur = transRead(c.tr);   // 던전까지 직접 골랐으면 그것이 먼저
    if (f === TRANS) {
      sel.classList.add("trans-sel");
      if (cur != null && !transDg(cur)) sel.appendChild(new Option(cur + "단", String(cur)));
      TRANS_DG.forEach(function (d) {
        var g = el("optgroup"); g.label = d.name;
        for (var i = f.min; i <= f.max; i++) g.appendChild(new Option(d.dot + " " + i + "단", String(d.n + i)));
        sel.appendChild(g);
      });
    } else for (var i = f.min; i <= f.max; i++) sel.appendChild(new Option(i + "단", String(i)));
    sel.value = cur == null ? "" : String(cur);
    var dg = f === TRANS && transDg(cur);
    sel.title = dg ? dg.name + " " + cur % 10 + "단" : f.label + " 단수 (주간 초기화 안 됨)";
    sel.addEventListener("change", function () { stageSet(f, u, c._key, sel.value === "" ? null : Number(sel.value)); });
    // 이번 주에 본 초월 남은 횟수 (연동 프로그램 v3 부터 올라옴). 0 이면 자동 체크, 없으면 직접 체크
    var tr = f === TRANS && c.tr && tms(c.tr.at) >= periodStartMs(f.dow, f.hour) ? c.tr : null;
    if (tr) {
      cell.title = f.label + " 남은 " + tr.rem + " · " + seen(tr.at) + (tr.rem === 0 ? " · 자동 체크" : "");
      if (tr.rem === 0) { cb.checked = true; cb.disabled = true; }
    }
    // 시련 (감자월드만): 이번 주에 한 번이라도 깼으면 자동 체크, 깬 단수가 잡혔으면 그 단수. 남은 횟수는 숫자로 안 보여줌
    var tl = LIVE && f === TRIAL && c.tl, from = periodStartMs(f.dow, f.hour);
    if (tl && tms(tl.at) >= from && tl.rem != null) {
      cell.title = f.label + (tl.rem < TRIAL_MAX ? " 이번 주에 깸 · 자동 체크" : " 아직 안 깸") + " · " + seen(tl.at);
      if (tl.rem < TRIAL_MAX) { cb.checked = true; cb.disabled = true; }
    }
    if (tl && tl.st) {
      var now = tms(tl.stAt) >= from;
      if (now || cur == null) sel.value = String(tl.st);
      if (now) { sel.disabled = true; sel.title = "앱이 읽은 단수 · " + seen(tl.stAt); }
    }
    if (cb.checked) cell.classList.add("on");
    cell.appendChild(cb);
    if (tr && tr.rem > 0) cell.appendChild(document.createTextNode(tr.rem + " "));
    cell.appendChild(sel);
    return cell;
  }

  // 감자월드의 좁은 화면(휴대폰, 창 반쪽): 컨텐츠 표를 이름(직업 색 점 + 전투력) · 오드(+ 풀충전) · 성역 · 시련 · 초월 · 회랑 · 악몽 순서로 다시 놓음.
  // 다 그린 표의 칸을 옮기는 방식이라 체크 동작은 넓은 화면과 같음. 단수는 글자로만 보여줌 (고르는 것은 넓은 화면에서). party(미터기) 화면에서는 안 씀
  // 중간 폭(전체 표가 안 들어가는 961~1236px)은 순서는 그대로 두고 아이템레벨만 빼고 전투력을 줄여 씀 (midTable)
  var SLIM = APP && window.matchMedia ? window.matchMedia("(max-width: 960px)") : null, MID = SLIM && window.matchMedia("(max-width: 1236px)");
  if (APP) document.documentElement.classList.add("pw");
  if (SLIM && SLIM.addEventListener) [SLIM, MID].forEach(function (m) { m.addEventListener("change", function () { render(); }); });
  var JOB_COLOR = ["#75bfd1", "#6d89d1", "#5ea787", "#8ece85", "#a17dd3", "#c9b570", "#b8349c", "#e5852a", "#d93a3a"];   // 앱(ui.py JOBS)과 같은 색
  function cpK(c) { return c.cp == null ? "–" : N(Math.round(c.cp / 1000)) + "K"; }
  function midTable(t, chars) {
    t.classList.add("mid");
    t.querySelector("tr.grouprow").children[0].colSpan = 6;
    t.querySelector("tr.grouprow").lastChild.textContent = "회랑";
    [t.querySelector("colgroup"), t.querySelector("tr.grouprow").nextSibling].concat(Array.prototype.slice.call(t.querySelectorAll("tbody tr"))).forEach(function (row, n) {
      row.removeChild(row.children[2]);
      if (n === 0) { row.children[2].className = "cpk"; return; }
      if (n === 1) return;
      var c = chars[n - 2], cell = row.children[2];
      cell.textContent = cpK(c);
      cell.title = [c.cp == null ? "" : "전투력 " + N(c.cp), c.ilv == null ? "" : "아이템레벨 " + N(c.ilv), cell.title].filter(Boolean).join(" · ");
    });
    return t;
  }
  function slimTable(t, chars) {
    var ORDER = [0, 4, 7, 8, 9, 10, 11, 12, 13, 14, 6];   // 원래 칸: 0 이름 1 직업 2 아이템레벨 3 전투력 4 오드 5 풀충전 6 악몽 7~10 성역 11 시련 12 초월 13~14 회랑
    function pick(row) {
      var cs = Array.prototype.slice.call(row.children);
      cs.forEach(function (c) { row.removeChild(c); });
      ORDER.forEach(function (i) { row.appendChild(cs[i]); });
      return cs;
    }
    t.classList.add("slim");
    pick(t.querySelector("colgroup"));
    var gr = t.querySelector("tr.grouprow"), hd = pick(gr.nextSibling);
    gr.children[0].colSpan = 2;
    gr.children[2].textContent = "주간"; gr.children[2].colSpan = 2; gr.removeChild(gr.children[3]);
    gr.children[3].textContent = "회랑";
    gr.appendChild(el("th", "grp", ""));
    hd[11].textContent = TRIAL.label; hd[12].textContent = TRANS.label;
    Array.prototype.forEach.call(t.querySelectorAll("tbody tr"), function (tr, n) {
      var c = chars[n], cs = pick(tr), dot = el("i", "jd"), cp = el("small", "sub", cpK(c));
      dot.style.background = JOB_COLOR[c.job] || "#d3cabd";
      cs[0].insertBefore(dot, cs[0].querySelector(".cn"));
      cs[0].appendChild(cp);
      cs[0].title = [JOBS[c.job], c.ilv == null ? "" : "아이템레벨 " + N(c.ilv), c.cp == null ? "" : "전투력 " + N(c.cp), cs[0].title].filter(Boolean).join(" · ");
      [11, 12].forEach(function (i) {
        var sel = cs[i].querySelector("select"), v = sel.value;
        cs[i].removeChild(sel);
        var d = i === 12 && transDg(Number(v)), sub = v && el("small", "sub", (d ? '<i class="tdot ' + d.cls + '"></i>' : "") + (i === 12 ? v % 10 : esc(v)) + "단");
        if (sub) { sub.title = sel.title; cs[i].appendChild(sub); }
      });
      cs[4].appendChild(el("small", "sub" + (/ soon/.test(cs[5].className) ? " soon" : / max/.test(cs[5].className) ? " max" : ""), cs[5].innerHTML));
    });
    return t;
  }

  function contentTable(u, chars) {
    var cols = [
      { label: "이름", cls: "l name" }, { label: "직업", cls: "l cls" },
      { label: "아이템레벨", cls: "num" }, { label: "전투력", cls: "num" },
      { label: "오드", cls: "num od odw", title: "기본 오드(+충전) · KST 02시부터 3시간마다 +15, 최대 840" },
      { label: "풀충전", cls: "num full", title: "기본 오드가 840 이 되기까지 남은 시간 · 3시간마다 +15 기준 추정" },
      { label: "악몽", cls: "num nm od", title: "악몽 티켓(+추가) · 매일 05시 +2, 최대 14" },
    ];
    SANCT_FIELDS.forEach(function (f) {
      cols.push({ label: f.label, cls: "chk", title: f.label + " · " + DOW_KO[f.dow] + " " + f.hour + "시(KST) 초기화 · 남은 횟수 0 이면 자동 체크" });
    });
    STAGED.forEach(function (f) {
      cols.push({ label: "체크 · 단수", cls: "trial" + (f === TRANS ? " trans" : ""), title: f.label + " · 체크는 " + DOW_KO[f.dow] + " " + f.hour + "시(KST) 초기화 · 단수(" + f.min + "~" + f.max + ")는 유지" + (f === TRANS ? " · " + TRANS_DG.map(function (d) { return d.dot + " " + d.name; }).join("  ") : "") });
    });
    if (LIVE) [["lo", "하층"], ["mid", "중층"]].forEach(function (a) {
      cols.push({ label: a[1], cls: "chk", title: a[1] + " 회랑 · 수·토 " + siegeText(chars) + "(KST) 점령전 때 초기화 · 다 쓰면 ✓, 아니면 남은 횟수 (아직 안 들어간 캐릭터는 같은 서버 캐릭터가 받은 개수)" });
    });
    else CORRIDORS.forEach(function (a) {
      cols.push({ label: a[1], cls: "cr", title: a[1] + " 회랑 · 수·토 21시(KST) 초기화 · 이번 회차에 들어갔으면 ✓, 열쇠가 남은 것이 보이면 남은 개수" });
    });

    var tasks = !LIVE && chars.some(function (c) { return c.tk; });   // 연동 프로그램 v4 부터 올라옴. 값이 있을 때만 칸을 보여줌
    if (tasks) cols.push({ label: "일일", cls: "cr", title: "일일 임무 완료 / 받은 것 · 매일 05시(KST) 초기화" }, { label: "주간", cls: "cr", title: "주간 임무 완료 / 받은 것 · 수 05시(KST) 초기화" });

    var t = el("table", "grid");
    if (tasks) t.classList.add("has-tk");
    t.appendChild(makeCols(cols));
    var thead = el("thead");
    var gr = el("tr", "grouprow");
    var g1 = el("th", ""); g1.colSpan = 7; gr.appendChild(g1);
    var g2 = el("th", "grp", "성역"); g2.colSpan = SANCT_FIELDS.length; gr.appendChild(g2);
    STAGED.forEach(function (f) { gr.appendChild(el("th", "grp", f.label)); });
    var g3 = el("th", "grp", LIVE ? "회랑 남은 횟수" : "회랑"); g3.colSpan = LIVE ? 2 : CORRIDORS.length; gr.appendChild(g3);
    if (tasks) { var g4 = el("th", "grp", "임무"); g4.colSpan = 2; gr.appendChild(g4); }
    thead.appendChild(gr);
    thead.appendChild(headerRow(cols));
    t.appendChild(thead);

    var tb = el("tbody");
    chars.forEach(function (c) {
      var tr = charRow(c);
      tr.appendChild(nameTd(c));
      tr.appendChild(jobTd(c));
      tr.appendChild(td(N(c.ilv), "num", c.pat ? seen(c.pat) : ""));
      tr.appendChild(td(N(c.cp), "num", c.pat ? seen(c.pat) : ""));
      var ode = regen(c.ode, ODE_MAX, ODE_REGEN, odeTick);
      tr.appendChild(regenCell(ode, "기본 최대 840 · 충전 최대 2000", LIVE && ODE_HOT));
      tr.appendChild(fullCell(ode));
      tr.appendChild(regenCell(regen(c.nm, NM_MAX, NM_REGEN, nmTick), "기본 최대 14 · 추가 최대 10"));

      SANCT_FIELDS.forEach(function (f) {
        var cell = td("", "chk"), cb = el("input");
        cb.type = "checkbox";
        cb.checked = chkGet(u, f, c._key);
        var sa = sanctOf(c, f);
        if (sa) {
          var auto = Number(sa.rem) === 0 || sa.done;
          cell.title = f.label + " 남은 " + (sa.rem == null ? "?" : sa.rem) + (sa.done ? " · 미터기 완료 체크" : "") +
            " · " + seen(sa.at) + (auto ? " · 자동 체크" : "");
          if (auto) { cb.checked = true; cb.disabled = true; }
        }
        if (cb.checked) cell.classList.add("on");
        cb.addEventListener("change", function () { chkSet(u, f, c._key, cb.checked); });
        cell.appendChild(cb);
        tr.appendChild(cell);
      });

      STAGED.forEach(function (f) { tr.appendChild(stageCell(f, u, c)); });

      if (LIVE) {
        ["lo", "mid"].forEach(function (k) {
          // 이번 회차에 열쇠를 받아 다 쓴 것이 보이면 ✓, 남았으면 남은 횟수.
          // 열쇠는 회랑에 들어갈 때 채워져서, 초기화 뒤 접속만 하면 0 으로 옴 → 완료가 아니라 같은 서버가 받은 개수
          // (수집을 꺼둔 사이 돈 것은 어비스 증가로 알아내 Had 에 넣어 줌 → ✓)
          var v = c.crk ? c.crk[k] : null, had = corridorGot(c, k), sh = had ? 0 : corridorShared(chars, c.server, k);
          var done = had && v === 0;
          tr.appendChild(td(done ? "✓" : had ? esc(v) : sh ? esc(sh) : "–", "sm chk" + (done ? " on" : ""),
            (done ? "다 씀" : had ? "남은 " + v : sh ? "아직 안 들어감 · 같은 서버 캐릭터가 받은 개수 " + sh : "이번 회차에 들어간 캐릭터 없음") +
            (c.crk ? " · " + seen(c.crk.at) : "")));
        });
        tb.appendChild(tr);
        return;
      }
      // 회랑: 미터기는 들어간 회차만 기록함 → 이번 회차(수·토 21시부터) 기록이 없으면 아직 안 들어간 것
      CORRIDORS.forEach(function (a) {
        var e = c.cr && tms(c.cr.start) >= corridorStartMs() ? c.cr["a" + a[0]] : null;
        var ck = a[0] === "504013" ? "lo" : "mid";
        if (corridorGot(c, ck) && !(e && e.man) && !(e && tms(e.kat) > tms(c.crk.at))) {   // 앱이 이번 회차 열쇠를 봄
          var lv = Number(c.crk[ck]);
          tr.appendChild(td(lv ? String(lv) : "✓", "cr" + (lv ? "" : " on"), a[1] + " 회랑 · " + (lv ? "남은 열쇠 " + lv : "다 씀") + " · " + seen(c.crk.at)));
          return;
        }
        if (!e) { tr.appendChild(td("–", "cr", a[1] + " 회랑 · 이번 회차 입장 기록 없음")); return; }
        var left = !e.man && Number(e.key) > 0 ? Number(e.key) : 0;   // 들어갔지만 열쇠가 남음 (연동 프로그램 v3 부터)
        var done = !!(e.ent || e.man) && !left;
        var tip = a[1] + " 회랑 · " + (e.ent ? "입장 " + fmtDT(e.ent) : e.man ? "미터기 수동 체크 " + fmtDT(e.man) : "미입장") +
          (e.key != null ? " · 남은 열쇠 " + e.key : "") +
          (e.ab != null ? " · 어비스 +" + N(e.ab) : "") + (e.rk != null ? " · 랭킹 +" + N(e.rk) : "") +
          (e.at ? " · " + seen(e.at) : "");
        tr.appendChild(td(done ? "✓" : left ? String(left) : "–", "cr" + (done ? " on" : ""), tip));
      });
      if (tasks) { tr.appendChild(taskTd(c, "d", "일일")); tr.appendChild(taskTd(c, "w", "주간")); }
      tb.appendChild(tr);
    });
    t.appendChild(tb);
    return t;
  }

  function currencyTable(u, chars) {
    var WK_SHOP_MAX = 4, WK_CRAFT_MAX = 4, live = isLive(chars), incSum = null;
    var cols = [
      { label: "이름", cls: "l name" },
      { label: "오드", cls: "num od odw", title: "기본 오드(+충전) · 자연 충전 추정" },
      { label: "초월", cls: "chk", title: "이번 주 초월을 다 했으면 ✓ · 수 05시(KST) 초기화 · 체크는 컨텐츠 탭에서" },
      { label: "키나", cls: "num" }, { label: "각인키나", cls: "num" },
      { label: "키나 합계", cls: "num", title: "키나 + 각인키나" },
      { label: "주간 수익", cls: "num", title: "수요일 05시(KST) 이후 던전(오드)·성역에서 받은 키나+각인키나 (창고·이동·판매 제외, 쓴 것은 빼지 않음) · 앱(a2live)이 계산" },
      { label: "강화석", cls: "num" }, { label: "어비스", cls: "num", title: "어비스 포인트" },
      { label: "주간상점", cls: "sm", title: "주간 상점 사용 횟수 · " + WK_SHOP_MAX + "회면 체크" },
      { label: "주간제작", cls: "sm", title: "주간 제작 사용 횟수 · " + WK_CRAFT_MAX + "회면 체크" },
    ];
    if (live) cols.splice(9, 0, { label: "시즌주화", cls: "num" }, { label: "악몽주화", cls: "num" });
    var t = el("table", "grid");
    var sepRow = groupHead(t, cols, [["", 1], ["컨텐츠", 2], ["키나", 4], ["재화", live ? 4 : 2], ["주간", 2]]);
    var tb = el("tbody"), sum = { kina: 0, engraved: 0, stone: 0, abyss: 0, season: 0, nmcoin: 0 };
    chars.forEach(function (c) {
      var tr = charRow(c), kn = c.kn || {}, wk = c.wk || {};
      tr.appendChild(dotNameTd(c));
      tr.appendChild(regenCell(regen(c.ode, ODE_MAX, ODE_REGEN, odeTick), "기본 최대 840 · 충전 최대 2000", LIVE && ODE_HOT));
      var trd = transDone(u, c);
      tr.appendChild(td(trd ? "✓" : "–", "sm chk" + (trd ? " on" : ""), trd ? "초월 완료" : "초월 남음 (또는 미감지)"));
      tr.appendChild(td(kinaFmt(kn.kina), "num kina", kn.kina == null ? SEEN_BY + " 미감지" : N(kn.kina) + " · " + seen(kn.at)));
      tr.appendChild(td(kinaFmt(kn.engraved), "num kina eng", kn.engraved == null ? SEEN_BY + " 미감지" : N(kn.engraved) + " · " + seen(kn.at)));
      var tk = totalKina(c), inc = incomeOf(u, c);
      tr.appendChild(td(kinaFmt(tk), "num kina ksum", tk == null ? "미감지" : N(tk) + " · " + seen(kn.at)));
      tr.appendChild(td(inc ? (inc.g ? "+" : "") + kinaFmt(inc.g) : "–", "num kina" + (inc && inc.g ? " up" : ""),
        inc ? (inc.g ? "+" + N(inc.g) + " · 마지막 " + seen(inc.at) : "이번 주 수익 기록 없음") : "앱으로 올린 기록 없음"));
      if (inc) incSum = (incSum || 0) + inc.g;
      tr.appendChild(td(N(kn.stone), "num", LIVE ? (kn.stone == null ? "미감지" : seen(kn.at)) : c.pat ? seen(c.pat) : ""));
      tr.appendChild(td(N(kn.abyss), "num", LIVE ? (kn.abyss == null ? "미감지" : seen(kn.at)) : c.pat ? seen(c.pat) : ""));
      if (live) {
        tr.appendChild(td(N(kn.season), "num", kn.season == null ? "미감지" : seen(kn.at)));
        tr.appendChild(td(N(kn.nmcoin), "num", kn.nmcoin == null ? "미감지" : seen(kn.at)));
      }
      Object.keys(sum).forEach(function (k) { if (kn[k] != null) sum[k] += Number(kn[k]); });
      var su = wkUsed(wk.shop), done = su != null && su >= WK_SHOP_MAX;
      tr.appendChild(td(su == null ? "–" : done ? "✓" : su + "/" + WK_SHOP_MAX, "sm chk" + (done ? " on" : ""), wk.shop ? seen(wk.shop.at) : ""));
      var cu = wkUsed(wk.craft), cdone = cu != null && cu >= WK_CRAFT_MAX;
      tr.appendChild(td(cu == null ? "–" : cdone ? "✓" : cu + "/" + WK_CRAFT_MAX, "sm chk" + (cdone ? " on" : ""), wk.craft ? seen(wk.craft.at) : ""));
      tb.appendChild(sepRow(tr));
    });
    var tot = el("tr", "sumrow");
    tot.appendChild(td("<b>합계</b>", "l name"));
    tot.appendChild(td("", "num")); tot.appendChild(td("", "chk"));
    tot.appendChild(td("<b>" + kinaFmt(sum.kina) + "</b>", "num kina", N(sum.kina)));
    tot.appendChild(td("<b>" + kinaFmt(sum.engraved) + "</b>", "num kina eng", N(sum.engraved)));
    tot.appendChild(td("<b>" + kinaFmt(sum.kina + sum.engraved) + "</b>", "num kina ksum", N(sum.kina + sum.engraved)));
    tot.appendChild(td(incSum == null ? "–" : "<b>" + (incSum ? "+" : "") + kinaFmt(incSum) + "</b>", "num kina" + (incSum ? " up" : ""), incSum == null ? "" : N(incSum)));
    tot.appendChild(td("<b>" + N(sum.stone) + "</b>", "num"));
    tot.appendChild(td("<b>" + N(sum.abyss) + "</b>", "num"));
    if (live) {
      tot.appendChild(td("<b>" + N(sum.season) + "</b>", "num"));
      tot.appendChild(td("<b>" + N(sum.nmcoin) + "</b>", "num"));
    }
    tot.appendChild(td("", "sm")); tot.appendChild(td("", "sm"));
    tb.appendChild(sepRow(tot));
    t.appendChild(tb);
    return t;
  }

  // 기본: 내 캐릭터 이름을 입력하면 그 캐릭터가 있는 사용자 데이터만 보임 (이 브라우저에 기억).
  // ?all 로 열면 전체 + 사용자 선택 버튼 (관리자용). 보안 장치가 아니라 화면 정리용.
  var ALL = PKT || APP || /[?&]all\b/.test(location.search);
  (function () {   // ?me=캐릭터이름 → 기억 (링크로 나눠주기용)
    var m = location.search.match(/[?&]me=([^&]*)/);
    if (m) { try { lsSet("party.me", decodeURIComponent(m[1].replace(/\+/g, " ")).trim()); } catch (e) {} }
  })();
  function ownersOf(name) {
    var n = String(name || "").trim();
    if (!n) return [];
    return usersOf().filter(function (u) { return charsOf(u).some(function (c) { return c.name === n; }); });
  }
  function renderUsers(users) {
    userBar.innerHTML = "";
    if (!ALL) {
      var me = lsGet("party.me");
      if (!me) return;
      userBar.appendChild(el("span", "me-lbl", "<b>" + esc(me) + "</b> 의 캐릭터"));
      var chg = el("button", "", "다른 캐릭터로");
      chg.addEventListener("click", function () { lsSet("party.me", ""); render(); });
      userBar.appendChild(chg);
      return;
    }
    if (users.length < 2) return;
    [["all", "전체"]].concat(users.map(function (u) { return [u, STATE.party[u].name || u]; })).forEach(function (x) {
      var b = el("button", STATE.user === x[0] ? "active" : "", esc(x[1]));
      b.addEventListener("click", function () { STATE.user = x[0]; lsSet("party.user", x[0]); render(); });
      userBar.appendChild(b);
    });
  }
  // 감자월드: 다른 PC·폰에서 볼 때 쓰는 내 링크 (주소창에서는 키를 지우므로 여기서만 복사할 수 있음)
  var LINK_OPEN = false;
  function linkBar() {
    if (!APP || !STATE.party || STATE.error || !(DEMO || KEY)) return;
    var foot = el("div", "link-foot"), b = el("button", "link-b", "다른 PC·폰에서 보기");
    b.addEventListener("click", function () {
      LINK_OPEN = !LINK_OPEN; render();
      var f = app.querySelector(".link-foot"); f.scrollIntoView({ block: "nearest" }); f.querySelector(".link-b").focus({ preventScroll: true });
    });
    b.setAttribute("aria-expanded", LINK_OPEN);
    if (EXE) {
      var dl = el("a", "link-b", "앱 받기 (" + esc(EXE.file) + " · " + esc(EXE.date) + ")");
      dl.href = "../" + EXE.file; dl.setAttribute("download", ""); foot.appendChild(dl);
    }
    foot.appendChild(b); app.appendChild(foot);
    if (!LINK_OPEN) return;
    var url = location.origin + location.pathname + (DEMO ? "?demo" : "#" + KEY);
    var box = el("div", "link-box"), go = el("button", "", "내 링크 복사");
    box.appendChild(el("div", "", "<b>내 링크를 복사해서 나에게 보내고, 볼 PC나 폰에서 한 번 여세요.</b><br>그다음부터는 그 브라우저가 기억합니다. 값을 고칠 수도 있는 링크라 다른 사람에게는 주지 마세요."));
    go.addEventListener("click", function () {
      function done() { go.textContent = "복사했습니다"; }
      function hand() { window.prompt("아래 링크를 복사하세요", url); }
      if (navigator.clipboard) navigator.clipboard.writeText(url).then(done, hand); else hand();
    });
    box.appendChild(go); foot.appendChild(box);
  }
  function askName(msg) {
    var box = el("div", "who");
    box.appendChild(el("div", "who-t", "내 캐릭터 이름을 입력하세요"));
    box.appendChild(el("div", "who-s", msg || "미터기에 잡힌 캐릭터 중 아무거나 하나. 이 브라우저에 기억됩니다."));
    var f = el("form", "who-f"), inp = el("input"), b = el("button", "", "보기");
    inp.type = "text"; inp.placeholder = "캐릭터 이름"; inp.autocomplete = "off";
    f.appendChild(inp); f.appendChild(b);
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      var v = inp.value.trim();
      if (!v) return;
      if (!ownersOf(v).length) { askFail(v); return; }
      lsSet("party.me", v); render();
    });
    box.appendChild(f);
    box.appendChild(el("div", "who-dl",
      '처음이신가요? 연동 프로그램 <a href="./party_sync.zip" download>party_sync.zip 받기</a> → 압축 풀고 <b>setup.cmd</b> 실행 · ' +
      "미터기가 켜진 PC 에서 한 번 동기화되면 위에 캐릭터 이름을 넣을 수 있습니다."));
    app.innerHTML = "";
    if (DEMO) app.appendChild(el("div", "sync old demo-ban", "데모 화면 — 감자밍 · 데모검성 · 예시살성 중 하나를 입력해 보세요."));
    app.appendChild(box);
    setTimeout(function () { inp.focus(); }, 0);
  }
  var EXE = window.APP_EXE;   // 감자월드: 배포할 때 같이 올린 앱 {file, mb, date} (scripts/deploy.py)
  function appIntro() {
    userBar.innerHTML = "";
    app.innerHTML = '<div class="who"><div class="who-t">내 링크를 붙여 넣으세요</div><div class="who-s">앱이 있는 PC 에서 <b>설정 → 내 페이지 → 링크 복사</b> 를 누르면 됩니다. 한 번 열면 이 브라우저가 기억합니다.<br>지금 이 PC 에 앱이 있으면 <b>내 페이지 → 열기</b> 만 누르세요.</div>' +
      '<form class="who-f" id="keyForm"><input type="text" placeholder="https://…/party/#…" autocomplete="off" aria-label="내 링크"><button>열기</button></form><div class="who-e" id="keyErr" role="alert"></div>' +
      (EXE ? '<a class="app-dl" href="../' + esc(EXE.file) + '" download>앱 받기 <small>Windows · ' + esc(EXE.mb) + 'MB · ' + esc(EXE.date) + '</small></a>' +
        '<ol class="app-how"><li>받은 <b>' + esc(EXE.file) + '</b> 를 실행합니다. "Windows의 PC 보호" 가 뜨면 <b>추가 정보 → 실행</b>.</li>' +
        '<li>게임 캐릭터에 들어가기 <b>전에</b> 켜 둡니다.</li><li>앱 설정에서 <b>웹 업로드</b>를 켜고 <b>내 페이지 → 열기</b>.</li></ol>' : '') +
      '<div class="who-dl">링크를 아는 사람은 내 값을 보고 고칠 수도 있으니 다른 사람에게 주지 마세요. · <a href="?demo">예시 화면 보기</a></div></div>';
    document.getElementById("keyForm").addEventListener("submit", function (e) {
      e.preventDefault();
      var m = this.querySelector("input").value.match(/(?:^|[^0-9a-f])([0-9a-f]{40})(?![0-9a-f])/);
      if (m) location.hash = m[1];   // hashchange → 새로 고침하며 기억
      else document.getElementById("keyErr").textContent = "내 링크가 아닙니다. 앱에서 '링크 복사' 를 누른 뒤 그대로 붙여 넣으세요.";
    });
  }
  function askFail(v) {
    askName("'" + esc(v) + "' 캐릭터를 찾지 못했습니다. 미터기에서 감지된 이름 그대로 입력하세요. (동기화가 한 번은 되어야 함)");
  }

  // 다시 그려도 입력 중이던 칸(data-f)과 적던 값은 그대로 둔다
  function render() {
    var f = document.activeElement, id = f && f.getAttribute && f.getAttribute("data-f"), v = id && f.value;
    var txt = id && f.tagName === "INPUT", keep = txt && f.selectionStart !== f.selectionEnd, at = txt && f.selectionStart, y = window.scrollY;
    draw(); if (!DRAG) linkBar();
    if (window.scrollY !== y) window.scrollTo(0, y);
    var n = id && app.querySelector('[data-f="' + id + '"]');
    if (!n || n === f) return;
    n.focus({ preventScroll: true });
    if (!txt) return;
    n.value = v;
    if (keep) n.select(); else n.setSelectionRange(at, at);
  }
  function draw() {
    if (DRAG) return;
    Array.prototype.forEach.call(toggle.querySelectorAll("button"), function (b) {
      b.classList.toggle("active", b.getAttribute("data-tab") === STATE.tab);
    });
    if (APP && !DEMO && !KEY) { appIntro(); return; }
    if (STATE.error) { userBar.innerHTML = ""; app.innerHTML = '<div class="err">' + STATE.error + "</div>"; return; }
    if (!STATE.party) return;
    var users = usersOf(), show;
    if (ALL) {
      if (STATE.user !== "all" && users.indexOf(STATE.user) < 0) STATE.user = "all";
      show = users.filter(function (u) { return STATE.user === "all" || STATE.user === u; });
    } else {
      var me = lsGet("party.me");
      if (!me) { renderUsers(users); askName(); return; }
      show = ownersOf(me);
      if (!show.length) { lsSet("party.me", ""); renderUsers(users); askFail(me); return; }
    }
    renderUsers(users);
    if (APP && !Object.keys(STATE.party.p1.chars || {}).length) {
      app.innerHTML = '<div class="empty">아직 올라온 캐릭터가 없습니다. 앱을 켜 둔 채로 게임 캐릭터에 들어가면 잠시 뒤 나타납니다.</div>';
      return;
    }
    if (!users.length) {
      app.innerHTML = '<div class="empty">아직 올라온 데이터가 없습니다. <a href="./party_sync.zip">party_sync.zip</a> 을 받아 setup.cmd 를 실행하세요.</div>';
      return;
    }
    buildSanctMap();
    app.innerHTML = "";
    if (DEMO) app.appendChild(el("div", "sync old demo-ban", PKT ?
      ((show.some(function (u) { return ((STATE.party[u] || {}).status || {}).pc === "LIVE"; }) ?
        "🔴 실시간 수집 값 (scripts/capture/live.py, 5초마다 다시 읽음)" :
        "패킷 테스트 화면 — 로컬 pkt.json (scripts/capture/pkt_party.py 로 생성)") +
        ". 체크는 저장되지 않습니다. · <a href=\"./cands.html\">🔎 값 후보 보기</a>") :
      "데모 화면 — 실제 데이터가 아닙니다. 체크는 저장되지 않습니다."));
    if (STATE.tab === "plan") app.appendChild(planBar());
    if (STATE.tab === "craft") {
      if (show.length > 1) app.appendChild(el("div", "cr-warn", "<b>" + esc(STATE.party[show[0]].name || show[0]) + "</b> 것만 보여줍니다. 위에서 이름을 누르면 바뀝니다."));
      CRAFT.render(app, planGet(show[0], "_craft"), function (path, v) { craftSet(show[0], path, v); },
        { el: el, esc: esc, N: N, kinaFmt: kinaFmt, td: td, makeCols: makeCols, headerRow: headerRow, redraw: render });
      app.appendChild(el("p", "tbl-note", "바로 앞 단계 장비는 표에 안 넣었습니다. 같이 고르면 이어서 만드는 것으로, 안 고르면 이미 갖고 있는 것으로 계산합니다. " +
        "<b>기룡·멸룡·진멸은 25% 확률로 '빛나는' 장비가 바로 나옵니다.</b> 그러면 다음 칸(빛기룡·빛멸·빛진)을 눌러 빼세요. " +
        "칸 아래 금액은 재료를 전부 살 때 1개 값이고, <b>~</b> 는 시세를 안 적은 재료가 있다는 뜻입니다. 보유와 시세는 저장됩니다."));
      return;
    }
    show.forEach(function (u) {
      pruneChecks(u);
      var chars = charsOf(u), q = STATE.tab === "plan" ? planAll(u, chars) : null;
      var sec = el("section", "usec");
      sec.setAttribute("data-u", u);
      var head = el("div", "uhead");
      head.appendChild(el("span", "uname", esc(STATE.party[u].name || u)));
      if (!APP) head.appendChild(el("span", "ukey", esc(u)));
      head.appendChild(syncBadge(u));
      if (STATE.tab === "content" && STATE.party[u].order) {
        var rs = el("button", "ord-reset", "전투력순으로");
        rs.title = "직접 정한 순서를 지우고 전투력순으로 되돌림";
        rs.addEventListener("click", function () { orderSet(u, null); });
        head.appendChild(rs);
      }
      if (STATE.tab === "content" || (STATE.tab === "cur" && isLive(chars))) head.appendChild(accountBox(u, chars));
      if (q) head.appendChild(quotaBox(u, q));
      sec.appendChild(head);
      var scroll = el("div", "table-scroll");
      scroll.appendChild(STATE.tab === "plan" ? planTable(u, chars, q) : STATE.tab === "cur" ? currencyTable(u, chars) :
        SLIM && SLIM.matches ? slimTable(contentTable(u, chars), chars) : MID && MID.matches ? midTable(contentTable(u, chars), chars) : contentTable(u, chars));
      sec.appendChild(scroll);
      app.appendChild(sec);
    });
    if (STATE.tab === "plan") {
      var ds = el("section", "usec"), dh = el("div", "uhead"), dw = el("div", "table-scroll");
      dh.appendChild(el("span", "uname", "던전 효율")); dh.appendChild(el("span", "ukey", "오드당 수익이 높은 순"));
      dw.appendChild(dungeonTable()); ds.appendChild(dh); ds.appendChild(dw); app.appendChild(ds);
    }
    var note = el("p", "tbl-note");
    note.innerHTML = STATE.tab === "plan" ?
      "<b>계정 합계</b>로 초월(신전·노이란·에라쿠스·서리바람 모두) " + DG.FREE.t + "회, 원정 " + DG.FREE.e + "회를 넘으면 키나도 각인키나로 나와서, 에라쿠스·서리바람부터 넣고 한도는 키나가 많이 나오는 판에 먼저 씁니다. 이미 돈 노이란·신전·원정 판수는 직접 적어 주세요. 던전은 캐릭터마다 바꿀 수 있고, 한 번 고르면 다시 바꿀 때까지 계속 기억합니다. " +
      "" +
      "<b>실렌티움</b>(노이란은 기타 결정 포함)은 키나로 환산한 값이라 바로 들어오는 키나가 아닙니다. 보상 값은 직접 조사한 것이라 게임 패치로 달라질 수 있습니다. 가격은 이 브라우저에만 저장됩니다." :
      STATE.tab === "cur" ?
      "값은 마지막으로 감지한 값입니다. 칸에 마우스를 올리면 감지 시각이 보입니다. <b>주간 수익</b>은 수 05시(KST) 이후 던전(오드)·성역에서 받은 키나만 더한 값이고, 앱이 켜져 있을 때만 셉니다." :
      APP ? "자동 초기화(KST): <b>성역 · 각성전 · 일일던전 · 초월</b> 수 05시, <b>회랑</b> 수·토 " + siegeText(show.reduce(function (a, u) { return a.concat(charsOf(u)); }, [])) + " (점령전. 앱을 켠 채 어비스 입장창을 열면 읽음). 남은 횟수가 0 이면 자동 체크되고, 초기화 뒤 아직 접속하지 않은 캐릭터는 비어 있습니다. " +
      "<b>시련</b>은 이번 주에 한 번이라도 깼으면 자동 체크, 단수는 앱이 켜져 있을 때 깬 것만 자동. 오드·악몽은 감지 이후 자연 충전을 더한 추정치입니다." :
      "자동 초기화(KST): <b>성역 · 각성전 · 일일던전</b> 수 05시. <b>성역</b>은 남은 횟수 0(또는 미터기 완료 체크)이면 자동 체크, " +
      "<b>각성전</b>은 티켓 0 감지 시 자동 체크. <b>초월</b>은 남은 횟수 0 감지 시 자동 체크(연동 프로그램 최신판 필요, 숫자는 남은 횟수). <b>시련</b>은 직접 체크. 단수는 초기화 안 됨. <b>회랑</b>은 수·토 21시 초기화, 미터기가 이번 회차 입장을 감지하면 ✓. " +
      "오드·악몽은 감지 이후 자연 충전을 더한 추정치입니다.";
    if (STATE.tab === "content") note.innerHTML += " <b>초월</b> 단수의 " + TRANS_DG.map(function (d) { return '<i class="tdot ' + d.cls + '"></i>' + d.name; }).join(", ") + ".";
    if (STATE.tab === "content") note.innerHTML += " 이름 옆 <b>⠿</b> 를 끌면 순서가 바뀝니다.";
    if (!APP) note.innerHTML += ' · 연동 프로그램: <a href="./party_sync.zip">party_sync.zip</a>';
    app.appendChild(note);
  }

  // 충전 시각이 지나면 다시 그림
  setInterval(function () { if (STATE.party && !document.querySelector("input:focus, select:focus")) render(); }, 60000);
  fbInit();
})();
