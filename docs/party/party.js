/* 캐릭터 관리 페이지 (NotMeter 연동 값만).
   데이터: Firebase party/<사용자키>/
     name                 표시 이름 (스크립트 설정)
     status               { at, ok, code, msg, chars, ver, pc }  마지막 동기화 결과
     chars/<서버_이름>     { name, server, job, ilv, cp, ode, nm, aw, kn, wk, sc, cr }  (party_sync.ps1 이 올림)
     checks/<기간>/<캐릭터|_acct>/<항목>  수동 체크 (이 페이지에서 클릭)
   사용자끼리는 서로 데이터를 건드리지 않는다는 전제 (로그인 없음). */
(function () {
  "use strict";

  var JOBS = { 0: "검성", 1: "수호성", 2: "궁성", 3: "살성", 4: "마도성", 5: "치유성", 6: "정령성", 7: "호법성", 8: "권성" };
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
  // 초월: 시련과 같은 방식 (수동 체크 매주 초기화 + 단수 1~3단 유지, party/<사용자>/trans/<캐릭터>)
  var TRIAL = { key: "trial", label: "시련", dow: 3, hour: 5, store: "trial", min: 4, max: 24 };
  var TRANS = { key: "trans", label: "초월", dow: 3, hour: 5, store: "trans", min: 1, max: 3 };
  var STAGED = [TRIAL, TRANS];
  var ACCOUNT_FIELDS = [
    { key: "awaken", label: "각성전", dow: 3, hour: 5 },
    { key: "daily", label: "일일던전", dow: 3, hour: 5 },
  ];
  // 회랑: ArtifactId 1001~1003 하층, 2001~2003 중층
  var CORRIDORS = [
    ["1001", "하1"], ["1002", "하2"], ["1003", "하3"],
    ["2001", "중1"], ["2002", "중2"], ["2003", "중3"],
  ];

  var STATE = {
    tab: (location.search.match(/[?&]tab=(content|cur)\b/) || [])[1] || lsGet("party.tab") || "content",
    user: lsGet("party.user") || "all",
    party: null,       // Firebase party 전체
    error: null,
  };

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
    if (diff === 0 && d.getUTCHours() < hour) diff = 7;
    var day = Math.floor(kstNow / DAY_MS) - diff;
    return day * DAY_MS + hour * HOUR_MS - 9 * HOUR_MS;
  }
  // 회랑 초기화: 수·토 21시(KST) 중 최근 것
  function corridorStartMs() { return Math.max(periodStartMs(3, 21), periodStartMs(6, 21)); }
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
  function regenCell(r, unit) {
    if (!r) return td("–", "num ro", "NotMeter 미감지");
    return td(N(r.base) + ' <span class="bn">(+' + N(r.bonus) + ")</span>", "num ro",
      seen(r.at) + (r.ticks ? " · 당시 " + r.stored + ", 충전 " + r.ticks + "회 추정" : "") + " · " + unit);
  }

  // ---------- Firebase ----------
  var FB_CFG = window.AION2_FIREBASE || null, fbdb = null;
  // ?demo 로 열면 Firebase 대신 demo.json (체크는 이 화면에서만 바뀌고 저장 안 됨)
  // pkt.html: window.PARTY_PKT 가 있으면 패킷 테스트 화면 (로컬 pkt.json, 저장 안 함)
  var PKT = !!window.PARTY_PKT;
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
    firebase.initializeApp(FB_CFG);
    fbdb = firebase.database();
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
    fbdb.ref("party/" + u + "/checks/" + periodKey(f) + "/" + who + "/" + f.key).set(on ? true : null)
      .catch(function (e) { alert("저장 실패: " + (e && e.message)); });
  }
  function stageGet(f, u, ck) { var v = ((STATE.party[u] || {})[f.store] || {})[ck]; return v == null ? null : Number(v); }
  function stageSet(f, u, ck, v) {
    if (DEMO) { var t = STATE.party[u][f.store] = STATE.party[u][f.store] || {}; t[ck] = v; render(); return; }
    fbdb.ref("party/" + u + "/" + f.store + "/" + ck).set(v == null ? null : v)
      .catch(function (e) { alert("저장 실패: " + (e && e.message)); });
  }
  // 지난 기간의 수동 체크는 정리 (이번 기간 키만 남김)
  function pruneChecks(u) {
    var c = (STATE.party[u] || {}).checks;
    if (!c || DEMO) return;
    var keep = {};
    SANCT_FIELDS.concat(ACCOUNT_FIELDS, STAGED).forEach(function (f) { keep[periodKey(f)] = 1; });
    Object.keys(c).forEach(function (pk) { if (!keep[pk]) fbdb.ref("party/" + u + "/checks/" + pk).remove(); });
  }

  // ---------- 데이터 가공 ----------
  function usersOf() {
    var p = STATE.party || {};
    return Object.keys(p).filter(function (k) { return /^p\d+$/.test(k); })
      .sort(function (a, b) { return Number(a.slice(1)) - Number(b.slice(1)); });
  }
  function charsOf(u) {
    var cs = (STATE.party[u] || {}).chars || {};
    return Object.keys(cs).map(function (k) { var c = cs[k]; c._key = k; return c; })
      .sort(function (a, b) { return (Number(b.cp) || 0) - (Number(a.cp) || 0); });
  }
  var SANCT_MAP = {};
  function buildSanctMap() {
    var ids = {};
    usersOf().forEach(function (u) {
      charsOf(u).forEach(function (c) { Object.keys(c.sc || {}).forEach(function (k) { ids[k.replace(/^t/, "")] = 1; }); });
    });
    var list = Object.keys(ids).sort(function (a, b) { return (Number(a) - Number(b)) || (a < b ? -1 : 1); });
    SANCT_MAP = {};
    if (PKT) {   // 네 성역 모두 확인됨
      ["t90000002", "t90000004", "t90000006", "t90000008"].forEach(function (id, i) { SANCT_MAP[SANCT_FIELDS[i].key] = id; });
      return;
    }
    if (list.length === 4 || list.length === 5)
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
  function wkUsed(w) {
    if (!w || w.used == null) return null;
    var r = tms(w.resets);
    return !isNaN(r) && Date.now() >= r ? 0 : Number(w.used);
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

  function accountBox(u, chars) {
    var wrap = el("div", "acct-chk");
    wrap.appendChild(el("span", "acct-ttl", "계정 주간"));
    var aw = latestAw(chars);
    ACCOUNT_FIELDS.forEach(function (f) {
      var lab = el("label", "acct-item");
      lab.title = f.label + " · " + DOW_KO[f.dow] + " " + f.hour + "시(KST) 초기화";
      var cb = el("input");
      cb.type = "checkbox";
      cb.checked = chkGet(u, f, "_acct");
      if (f.key === "awaken" && aw && Number(aw.base) === 0 && tms(aw.at) >= periodStartMs(f.dow, f.hour)) {
        cb.checked = true; cb.disabled = true;
        lab.title += " · NotMeter 티켓 0 감지로 자동 체크";
      }
      var dd = null;   // 일일던전(서버당): 패킷 테스트 화면에서만 감지값 있음
      if (PKT && f.key === "daily") chars.forEach(function (c) { if (c.dd && (!dd || tms(c.dd.at) > tms(dd.at))) dd = c.dd; });
      if (dd && Number(dd.base) === 0 && tms(dd.at) >= periodStartMs(f.dow, f.hour)) {
        cb.checked = true; cb.disabled = true;
        lab.title += " · 기본 횟수 0 감지로 자동 체크 (추가 횟수는 따로)";
      }
      lab.classList.toggle("on", cb.checked);
      cb.addEventListener("change", function () { chkSet(u, f, "_acct", cb.checked); });
      lab.appendChild(cb);
      lab.appendChild(document.createTextNode(" " + f.label));
      if (PKT && f.key === "daily") {
        var dc = el("span", "acct-cnt", dd ? esc(dd.base) + "(+" + esc(dd.bonus || 0) + ")" : "–");
        dc.title = dd ? "일일던전 · " + seen(dd.at) : "미감지";
        lab.appendChild(dc);
      }
      if (f.key === "awaken") {
        var cnt = el("span", "acct-cnt", aw ? esc(aw.base) + "(+" + esc(aw.bonus || 0) + ")" : "–");
        cnt.title = aw ? "각성전 티켓 · " + seen(aw.at) : "NotMeter 미감지";
        lab.appendChild(cnt);
      }
      wrap.appendChild(lab);
    });
    return wrap;
  }

  function nameTd(c) { return td('<span class="cn">' + esc(c.name) + "</span>", "l name", c.server ? "서버 " + c.server : ""); }
  function jobTd(c) { return td(esc(JOBS[c.job] || "–"), "l cls"); }

  function stageCell(f, u, c) {
    var cell = td("", "chk trial"), cb = el("input"), sel = el("select", "trial-sel");
    cb.type = "checkbox";
    cb.checked = chkGet(u, f, c._key);
    cb.addEventListener("change", function () { chkSet(u, f, c._key, cb.checked); });
    var cur = stageGet(f, u, c._key);
    sel.appendChild(new Option("–단", ""));
    for (var i = f.min; i <= f.max; i++) sel.appendChild(new Option(i + "단", String(i)));
    sel.value = cur == null ? "" : String(cur);
    sel.title = f.label + " 단수 (주간 초기화 안 됨)";
    sel.addEventListener("change", function () { stageSet(f, u, c._key, sel.value === "" ? null : Number(sel.value)); });
    if (cb.checked) cell.classList.add("on");
    cell.appendChild(cb);
    cell.appendChild(sel);
    return cell;
  }

  function contentTable(u, chars) {
    var round = null;
    chars.forEach(function (c) { if (c.cr && (!round || String(c.cr.start) > String(round.start))) round = c.cr; });
    var cols = [
      { label: "이름", cls: "l name" }, { label: "직업", cls: "l cls" },
      { label: "아이템레벨", cls: "num" }, { label: "전투력", cls: "num" },
      { label: "오드", cls: "num", title: "기본 오드(+충전) · KST 02시부터 3시간마다 +15, 최대 840" },
      { label: "악몽", cls: "num nm", title: "악몽 티켓(+추가) · 매일 05시 +2, 최대 14" },
    ];
    SANCT_FIELDS.forEach(function (f) {
      cols.push({ label: f.label, cls: "chk", title: f.label + " · " + DOW_KO[f.dow] + " " + f.hour + "시(KST) 초기화 · 남은 횟수 0 이면 자동 체크" });
    });
    STAGED.forEach(function (f) {
      cols.push({ label: "체크 · 단수", cls: "trial" + (f === TRANS ? " trans" : ""), title: f.label + " · 체크는 " + DOW_KO[f.dow] + " " + f.hour + "시(KST) 초기화 · 단수(" + f.min + "~" + f.max + ")는 유지" });
    });
    if (PKT) [["lo", "하층"], ["mid", "중층"]].forEach(function (a) {
      cols.push({ label: a[1], cls: "chk", title: a[1] + " 회랑 · 수·토 21시(KST) 초기화 · 다 쓰면 ✓, 남았으면 남은 횟수, 입장 기록 없으면 –" });
    });
    else CORRIDORS.forEach(function (a) {
      cols.push({ label: a[1], cls: "cr", title: "회랑 " + a[1] + (round ? " · " + fmtDT(round.start) + " 회차" : "") });
    });

    var t = el("table", "grid");
    t.appendChild(makeCols(cols));
    var thead = el("thead");
    var gr = el("tr", "grouprow");
    var g1 = el("th", ""); g1.colSpan = 6; gr.appendChild(g1);
    var g2 = el("th", "grp", "성역"); g2.colSpan = SANCT_FIELDS.length; gr.appendChild(g2);
    STAGED.forEach(function (f) { gr.appendChild(el("th", "grp", f.label)); });
    var g3 = el("th", "grp", PKT ? "회랑 남은 횟수" : "회랑" + (round ? " · " + esc(fmtDT(round.start)) + " 회차" : "")); g3.colSpan = PKT ? 2 : CORRIDORS.length; gr.appendChild(g3);
    thead.appendChild(gr);
    thead.appendChild(headerRow(cols));
    t.appendChild(thead);

    var tb = el("tbody");
    chars.forEach(function (c) {
      var tr = el("tr");
      tr.appendChild(nameTd(c));
      tr.appendChild(jobTd(c));
      tr.appendChild(td(N(c.ilv), "num", c.pat ? seen(c.pat) : ""));
      tr.appendChild(td(N(c.cp), "num", c.pat ? seen(c.pat) : ""));
      tr.appendChild(regenCell(regen(c.ode, ODE_MAX, ODE_REGEN, odeTick), "기본 최대 840 · 충전 최대 2000"));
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

      if (PKT) {
        ["lo", "mid"].forEach(function (k) {
          // 이번 회차에 열쇠를 받아 다 쓴 것이 보이면 ✓, 남았으면 남은 횟수.
          // 열쇠는 회랑에 들어갈 때 채워져서, 초기화 뒤 접속만 하면 0 으로 옴 → 완료가 아니라 –
          var v = c.crk ? c.crk[k] : null, had = c.crk && tms(c.crk[k + "Had"]) >= corridorStartMs();
          var done = had && v === 0;
          tr.appendChild(td(v == null ? "·" : done ? "✓" : had ? esc(v) : "–", "sm chk" + (done ? " on" : ""),
            c.crk ? (done ? "다 씀 · " : had ? "남은 " + v + " · " : "이번 회차 입장 기록 없음 · ") + seen(c.crk.at) : "미감지"));
        });
        tb.appendChild(tr);
        return;
      }
      // 회랑: 이 사용자의 최신 회차 기준. 캐릭터 기록이 그 회차가 아니면 미감지
      CORRIDORS.forEach(function (a) {
        var e = c.cr && round && c.cr.round === round.round ? c.cr["a" + a[0]] : null;
        if (!e) { tr.appendChild(td("·", "cr", "이번 회차 미감지")); return; }
        var done = !!(e.ent || e.man);
        var tip = "회랑 " + a[1] + " · " + (e.ent ? "입장 " + fmtDT(e.ent) : e.man ? "미터기 수동 체크 " + fmtDT(e.man) : "미입장") +
          (e.ab != null ? " · 어비스 +" + N(e.ab) : "") + (e.rk != null ? " · 랭킹 +" + N(e.rk) : "") +
          (e.rem ? " · 남은시간 " + Math.round(e.rem / 1000) + "초" : "") + " · " + seen(e.at);
        tr.appendChild(td(done ? "✓" : "–", "cr" + (done ? " on" : ""), tip));
      });
      tb.appendChild(tr);
    });
    t.appendChild(tb);
    return t;
  }

  function currencyTable(u, chars) {
    var WK_SHOP_MAX = 4, WK_CRAFT_MAX = 4;
    var cols = [
      { label: "이름", cls: "l name" }, { label: "직업", cls: "l cls" },
      { label: "키나", cls: "num" }, { label: "각인키나", cls: "num" }, { label: "통합키나", cls: "num" },
      { label: "강화석", cls: "num" }, { label: "어비스", cls: "num", title: "어비스 포인트" },
      { label: "주간상점", cls: "sm", title: "주간 상점 사용 횟수 · " + WK_SHOP_MAX + "회면 체크" },
      { label: "주간제작", cls: "sm", title: "주간 제작 사용 횟수 · " + WK_CRAFT_MAX + "회면 체크" },
    ];
    if (PKT) cols.splice(7, 0, { label: "시즌주화", cls: "num" }, { label: "악몽주화", cls: "num" },
      { label: "산삼 재료", cls: "num", title: "서버 공용 창고 (합계 줄) · 캐릭터 줄은 그 캐릭터 가방" });
    var t = el("table", "grid");
    t.appendChild(makeCols(cols));
    var thead = el("thead"); thead.appendChild(headerRow(cols)); t.appendChild(thead);
    var tb = el("tbody"), sum = { kina: 0, engraved: 0, stone: 0, abyss: 0, season: 0, nmcoin: 0 }, gsSrv = {};
    chars.forEach(function (c) {
      var tr = el("tr"), kn = c.kn || {}, wk = c.wk || {};
      tr.appendChild(nameTd(c));
      tr.appendChild(jobTd(c));
      tr.appendChild(td(kinaFmt(kn.kina), "num kina", kn.kina == null ? "NotMeter 미감지" : N(kn.kina) + " · " + seen(kn.at)));
      tr.appendChild(td(kinaFmt(kn.engraved), "num kina", kn.engraved == null ? "NotMeter 미감지" : N(kn.engraved) + " · " + seen(kn.at)));
      tr.appendChild(td(kinaFmt(kn.ik), "num kina", kn.ik == null ? "NotMeter 미감지" : N(kn.ik) + " · " + seen(kn.iat)));
      tr.appendChild(td(N(kn.stone), "num", PKT ? (kn.stone == null ? "미감지" : seen(kn.at)) : c.pat ? seen(c.pat) : ""));
      tr.appendChild(td(N(kn.abyss), "num", PKT ? (kn.abyss == null ? "미감지" : seen(kn.at)) : c.pat ? seen(c.pat) : ""));
      if (PKT) {
        tr.appendChild(td(N(kn.season), "num", kn.season == null ? "미감지" : seen(kn.at)));
        tr.appendChild(td(N(kn.nmcoin), "num", kn.nmcoin == null ? "미감지" : seen(kn.at)));
        var gs = c.gs;   // 산삼 재료: 캐릭터 줄은 가방, 서버 창고는 서버별 최신 값
        tr.appendChild(td(gs ? (gs.bag ? N(gs.bag) : "–") : "·", "num", gs ? "가방 " + N(gs.bag) + " · 창고 " + N(gs.store) + " · " + seen(gs.at) : "미감지"));
        if (gs) { var g0 = gsSrv[c.server]; if (!g0 || tms(gs.at) > tms(g0.at)) gsSrv[c.server] = gs; }
      }
      Object.keys(sum).forEach(function (k) { if (kn[k] != null) sum[k] += Number(kn[k]); });
      var su = wkUsed(wk.shop), done = su != null && su >= WK_SHOP_MAX;
      tr.appendChild(td(su == null ? "–" : done ? "✓" : su + "/" + WK_SHOP_MAX, "sm chk" + (done ? " on" : ""), wk.shop ? seen(wk.shop.at) : ""));
      var cu = wkUsed(wk.craft), cdone = cu != null && cu >= WK_CRAFT_MAX;
      tr.appendChild(td(cu == null ? "–" : cdone ? "✓" : cu + "/" + WK_CRAFT_MAX, "sm chk" + (cdone ? " on" : ""), wk.craft ? seen(wk.craft.at) : ""));
      tb.appendChild(tr);
    });
    var tot = el("tr", "sumrow");
    tot.appendChild(td("<b>합계</b>", "l name"));
    tot.appendChild(td("", "l cls"));
    tot.appendChild(td("<b>" + kinaFmt(sum.kina) + "</b>", "num kina", N(sum.kina)));
    tot.appendChild(td("<b>" + kinaFmt(sum.engraved) + "</b>", "num kina", N(sum.engraved)));
    tot.appendChild(td("", "num kina", "통합 키나는 계정 공유라 합산 안 함"));
    tot.appendChild(td("<b>" + N(sum.stone) + "</b>", "num"));
    tot.appendChild(td("<b>" + N(sum.abyss) + "</b>", "num"));
    if (PKT) {
      tot.appendChild(td("<b>" + N(sum.season) + "</b>", "num"));
      tot.appendChild(td("<b>" + N(sum.nmcoin) + "</b>", "num"));
      var sv = Object.keys(gsSrv);
      tot.appendChild(td(sv.length ? "<b>" + sv.map(function (k) { return (sv.length > 1 ? esc(k) + ": " : "") + N(gsSrv[k].store); }).join("<br>") + "</b>" : "·", "num",
        sv.length ? sv.map(function (k) { return "서버 " + k + " 창고 " + N(gsSrv[k].store) + " · " + seen(gsSrv[k].at); }).join("\n") : "미감지"));
    }
    tot.appendChild(td("", "sm")); tot.appendChild(td("", "sm"));
    tb.appendChild(tot);
    t.appendChild(tb);
    return t;
  }

  // 기본: 내 캐릭터 이름을 입력하면 그 캐릭터가 있는 사용자 데이터만 보임 (이 브라우저에 기억).
  // ?all 로 열면 전체 + 사용자 선택 버튼 (관리자용). 보안 장치가 아니라 화면 정리용.
  var ALL = PKT || /[?&]all\b/.test(location.search);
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
  function askName(msg) {
    var box = el("div", "who");
    box.appendChild(el("div", "who-t", "내 캐릭터 이름을 입력하세요"));
    box.appendChild(el("div", "who-s", msg || "NotMeter 에 잡힌 캐릭터 중 아무거나 하나. 이 브라우저에 기억됩니다."));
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
      "NotMeter 가 켜진 PC 에서 한 번 동기화되면 위에 캐릭터 이름을 넣을 수 있습니다."));
    app.innerHTML = "";
    if (DEMO) app.appendChild(el("div", "sync old demo-ban", "데모 화면 — 감자밍 · 데모검성 · 예시살성 중 하나를 입력해 보세요."));
    app.appendChild(box);
    setTimeout(function () { inp.focus(); }, 0);
  }
  function askFail(v) {
    askName("'" + esc(v) + "' 캐릭터를 찾지 못했습니다. NotMeter 에서 감지된 이름 그대로 입력하세요. (동기화가 한 번은 되어야 함)");
  }

  function render() {
    Array.prototype.forEach.call(toggle.querySelectorAll("button"), function (b) {
      b.classList.toggle("active", b.getAttribute("data-tab") === STATE.tab);
    });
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
    show.forEach(function (u) {
      pruneChecks(u);
      var chars = charsOf(u);
      var sec = el("section", "usec");
      var head = el("div", "uhead");
      head.appendChild(el("span", "uname", esc(STATE.party[u].name || u)));
      head.appendChild(el("span", "ukey", esc(u)));
      head.appendChild(syncBadge(u));
      if (STATE.tab === "content") head.appendChild(accountBox(u, chars));
      sec.appendChild(head);
      var scroll = el("div", "table-scroll");
      scroll.appendChild(STATE.tab === "cur" ? currencyTable(u, chars) : contentTable(u, chars));
      sec.appendChild(scroll);
      app.appendChild(sec);
    });
    var note = el("p", "tbl-note");
    note.innerHTML = STATE.tab === "cur" ?
      "값은 NotMeter 가 마지막으로 감지한 값입니다. 칸에 마우스를 올리면 감지 시각이 보입니다." :
      "자동 초기화(KST): <b>성역 · 각성전 · 일일던전</b> 수 05시. <b>성역</b>은 남은 횟수 0(또는 미터기 완료 체크)이면 자동 체크, " +
      "<b>각성전</b>은 티켓 0 감지 시 자동 체크. <b>시련·초월</b>은 직접 체크(단수는 초기화 안 됨). <b>회랑</b>은 미터기가 감지한 최신 회차 기준 (✓ 입장 · – 미입장 · · 미감지). " +
      "오드·악몽은 감지 이후 자연 충전을 더한 추정치입니다.";
    note.innerHTML += ' · 연동 프로그램: <a href="./party_sync.zip">party_sync.zip</a>';
    app.appendChild(note);
  }

  // 충전 시각이 지나면 다시 그림
  setInterval(function () { if (STATE.party && !document.querySelector("input:focus")) render(); }, 60000);
  fbInit();
})();
