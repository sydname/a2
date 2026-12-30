/* 아이온 2 캐릭터 트래커 — 프론트엔드 (외부 라이브러리 없음)
   표(기본관리 / 강화관리) + 카드(캐릭터 선택형) + 시뮬(아이템레벨) 세 뷰. 표가 기본. */
(function () {
  "use strict";

  var DATA_URL = "./data/all.json";
  var MANUAL_URL = "./manual.json";
  var ARCANA_URL = "./data/arcana.json";
  var ILV_URL = "./data/ilv.json";       // 시뮬 상세 (수동 갱신, 캐릭터별)
  var TIERS_URL = "./data/tiers.json";   // 인벤 DB 단계 테이블
  var ENH_URL = "./data/enhance.json";   // 강화/돌파 단계별 기댓값 (aion2tool)
  var app = document.getElementById("app");
  var metaLine = document.getElementById("metaLine");
  var toggle = document.getElementById("viewToggle");

  var STATE = {
    data: null,
    manual: {},
    arcana: {},           // 아르카나 상세 (arcana.json)
    arcanaGeneratedAt: null,
    view: lsGet("aion2.view") || "table",
    tab: lsGet("aion2.tab") || "basic",       // basic | enhance | bt | pot | soul | wing
    sel: lsGet("aion2.sel") || null,          // 카드뷰 선택 캐릭터 key
    cardTab: lsGet("aion2.cardtab") || "gear", // gear | arcana
    potEdit: false,                           // 잠재력 편집 모드
    wingEdit: false,                          // 날개 편집 모드
    wingPos: null,                            // 날개 표 스크롤 위치 [위, 왼쪽]
    wings: [],                                // 날개 목록 (manual.json wings)
    ilv: {},                                  // 시뮬 상세 (ilv.json characters)
    tiers: {},                                // 인벤 단계 테이블 (tiers.json families)
    enh: {},                                  // 강화/돌파 기댓값 (enhance.json)
  };

  // dow: 0=일 … 3=수 … 6=토 / hour: 리셋 시각(KST). 그 시각을 지나면 초기화.
  var CHECK_FIELDS = [
    { key: "hallway", label: "회랑", dow: 3, hour: 22 },
    { key: "once", label: "일회", dow: 6, hour: 22 },
    { key: "rudra", label: "루드라", dow: 3, hour: 5 },
    { key: "erosion", label: "침식", dow: 3, hour: 5 },
    { key: "muspel", label: "무스펠", dow: 3, hour: 5 },
    { key: "grief", label: "비탄", dow: 3, hour: 5 },
    { key: "trial", label: "시련", dow: 3, hour: 5 },
  ];
  // 성역: 미터기 sanctuary-weekly.json 의 TicketId → 위 체크 칸. 이번 기간에 남은 횟수 0(또는 미터기에서 완료 체크)이면 자동 체크.
  // 번호를 확정하기 전까진 감지된 TicketId 를 작은 순으로 루드라·침식·무스펠·비탄(·시련) 에 배정 (종류 수가 4 또는 5 일 때만).
  // 확정되면 SANCT_FIXED 에 직접 적는다. 예: { rudra: [1001] }
  var SANCT_FIXED = null, SANCT_ORDER = ["rudra", "erosion", "muspel", "grief", "trial"];
  var SANCT_TICKETS = {};
  function buildSanctMap(chars) {
    if (SANCT_FIXED) { SANCT_TICKETS = SANCT_FIXED; return; }
    var ids = {};
    (chars || []).forEach(function (c) {
      Object.keys(odeStored(c).sc || {}).forEach(function (k) { ids[k.replace(/^t/, "")] = 1; });
    });
    var list = Object.keys(ids).sort(function (a, b) { return (Number(a) - Number(b)) || (a < b ? -1 : 1); });
    SANCT_TICKETS = {};
    if (list.length === 4 || list.length === 5)
      list.forEach(function (id, i) { SANCT_TICKETS[SANCT_ORDER[i]] = [id]; });
  }
  // 계정 단위 주간 숙제 (캐릭터별 아님). Firebase checks/<기간>/account/<key>
  var ACCOUNT_FIELDS = [
    { key: "awaken", label: "각성전", dow: 3, hour: 5 },
    { key: "daily", label: "일일던전", dow: 3, hour: 5 },
  ];
  var BT_SLOTS = [
    ["MainHand", "무기"], ["SubHand", "가더"], ["Necklace", "목걸이"],
    ["Earring1", "귀걸이1"], ["Earring2", "귀걸이2"], ["Ring1", "반지1"], ["Ring2", "반지2"],
    ["Bracelet1", "팔찌1"], ["Bracelet2", "팔찌2"], ["Brooch1", "브로치1"], ["Brooch2", "브로치2"],
  ];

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
  function K(n) { return (n == null || isNaN(n)) ? "–" : Math.round(n / 1000).toLocaleString("ko-KR"); }
  function gradeCls(g) { return "grade " + (g || "Normal"); }

  function deltaHtml(v, opt) {
    opt = opt || {};
    if (v == null || v === 0) return "";
    var up = v > 0;
    var val = opt.k ? K(Math.abs(v)) : N(Math.abs(v));
    return ' <span class="delta ' + (up ? "up" : "down") + '">' + (up ? "▲" : "▼") + val + "</span>";
  }
  function timeAgo(iso) {
    var t = new Date(iso).getTime();
    if (isNaN(t)) return "";
    var s = Math.floor((Date.now() - t) / 1000);
    if (s < 90) return "방금 전";
    var m = Math.floor(s / 60); if (m < 60) return m + "분 전";
    var h = Math.floor(m / 60); if (h < 48) return h + "시간 전";
    return Math.floor(h / 24) + "일 전";
  }
  function fmtDateTime(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso || "");
    function p(n) { return (n < 10 ? "0" : "") + n; }
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }

  // 지정 요일/시각(KST) 의 가장 최근 경계 → 기간 키. 그 경계를 지나면 값이 바뀌어 초기화됨.
  // 같은 경계의 실제 시각(ms). 미터기 감지 시각이 이번 기간 안인지 비교할 때 사용
  function periodStartMs(dow, hour) {
    var kstNow = Date.now() + 9 * 3600000, d = new Date(kstNow);
    var diff = (d.getUTCDay() - dow + 7) % 7;
    if (diff === 0 && d.getUTCHours() < hour) diff = 7;
    var day = Math.floor(kstNow / 86400000) - diff;
    return day * 86400000 + hour * 3600000 - 9 * 3600000;
  }
  function periodKey(dow, hour) {
    var now = new Date();
    var kst = new Date(now.getTime() + now.getTimezoneOffset() * 60000 + 9 * 3600000);
    var diff = (kst.getDay() - dow + 7) % 7;
    if (diff === 0 && kst.getHours() < hour) diff = 7;
    var a = new Date(kst);
    a.setDate(kst.getDate() - diff);
    a.setHours(hour, 0, 0, 0);
    function pad(n) { return (n < 10 ? "0" : "") + n; }
    return a.getFullYear() + pad(a.getMonth() + 1) + pad(a.getDate()) + "-" + hour;
  }
  function fieldPk(f) { return periodKey(f.dow, f.hour); }
  var CUR_PKS = {};
  CHECK_FIELDS.concat(ACCOUNT_FIELDS).forEach(function (f) { CUR_PKS[fieldPk(f)] = 1; });

  // ---------- Firebase (선택) — 없으면 localStorage 로 폴백 ----------
  var FB_CFG = window.AION2_FIREBASE || null;
  var fbdb = null, fbChecks = {}, fbOde = {}, fbPot = {}, fbWing = {}, fbRuns = {};
  var wingDenied = false;   // DB 규칙에 wing 이 없으면 권한 거부 → 이 브라우저(localStorage)로 폴백
  function fbActive() { return !!fbdb; }
  function wingFb() { return fbActive() && !wingDenied; }
  function skipRerender() {
    var a = document.activeElement;
    return a && a.classList && (a.classList.contains("ode-inp") ||
      a.classList.contains("pv") || a.classList.contains("pt-sel") ||
      a.classList.contains("wg-sel") || a.classList.contains("sim-inp") || a.classList.contains("ca-inp"));
  }
  function fbInit() {
    if (!FB_CFG || !window.firebase || !FB_CFG.databaseURL) return;
    try {
      firebase.initializeApp(FB_CFG);
      fbdb = firebase.database();
      fbdb.ref("checks").on("value", function (s) {
        fbChecks = s.val() || {};
        if (STATE.data && !skipRerender()) render();
      });
      fbdb.ref("ode").on("value", function (s) {
        fbOde = s.val() || {};
        if (STATE.data && !skipRerender()) render();
      });
      fbdb.ref("pot").on("value", function (s) {
        fbPot = s.val() || {};
        if (STATE.data && !skipRerender()) render();
      });
      fbdb.ref("wing").on("value", function (s) {
        fbWing = s.val() || {};
        if (STATE.data && !skipRerender()) render();
      }, function (e) {
        console.warn("Firebase wing 권한 없음, localStorage 로 폴백:", e);
        wingDenied = true;
        if (STATE.data) render();
      });
      fbdb.ref("party/p1/runs").on("value", function (s) {   // 던전 걸린 시간: 본인 PC 의 live_app.cmd 만 올림 (sync.py)
        fbRuns = s.val() || {};
        if (STATE.data && STATE.view === "table" && STATE.tab === "runs") render();
      }, function (e) { console.warn("던전 시간을 읽지 못함:", e); });
      // 지난 기간 체크 데이터 정리 (best effort)
      fbdb.ref("checks").once("value", function (s) {
        s.forEach(function (ch) { if (!CUR_PKS[ch.key]) ch.ref.remove(); });
      });
    } catch (e) { console.warn("Firebase 연결 실패, localStorage 로 폴백:", e); }
  }

  // 잠재력(단계/티어) 수동 값: Firebase 우선, 없으면 manual.json
  function potLsKey(charKey) { return "aion2.pot." + charKey; }
  function fbPotChar(charKey) {
    if (fbActive()) return fbPot[charKey] || {};
    try { return JSON.parse(lsGet(potLsKey(charKey)) || "{}"); } catch (e) { return {}; }
  }
  function getPot(c, slot) {
    var ov = fbPotChar(c.key)[slot];
    if (ov && (ov.v != null || ov.t != null)) return { v: ov.v == null ? "" : ov.v, t: ov.t || "" };
    var m = STATE.manual[c.label] || {};
    var v = (m.potential || {})[slot];
    return { v: (v == null ? "" : v), t: (m.potentialTier || {})[slot] || "" };
  }
  function setPot(charKey, slot, v, t) {
    var payload = { v: (v === "" ? null : v), t: (t || null) };
    if (fbActive()) { fbdb.ref("pot/" + charKey + "/" + slot).set(payload); return; }
    var all = fbPotChar(charKey);
    all[slot] = payload;
    lsSet(potLsKey(charKey), JSON.stringify(all));
  }

  // 날개 강화 수치: Firebase 우선, 없으면 manual.json. 값 = 숫자(강화) / "-"(미보유)
  function wingSafe(name) { return String(name).replace(/[.#$\[\]\/]/g, "_"); }
  function wingLsKey(charKey) { return "aion2.wing." + charKey; }
  function fbWingChar(charKey) {
    if (wingFb()) return fbWing[charKey] || {};
    try { return JSON.parse(lsGet(wingLsKey(charKey)) || "{}"); } catch (e) { return {}; }
  }
  function getWing(c, name) {
    var ov = fbWingChar(c.key)[wingSafe(name)];
    if (ov != null) return ov === "-" ? null : Number(ov);
    var v = (manualOf(c).wings || {})[name];
    return v == null ? null : Number(v);
  }
  function setWing(charKey, name, v) {
    var val = (v === "" || v == null) ? "-" : Number(v);
    if (wingFb()) {
      fbdb.ref("wing/" + charKey + "/" + wingSafe(name)).set(val).catch(function (e) {
        console.warn("Firebase wing 저장 실패, localStorage 로 폴백:", e);
        wingDenied = true;
        setWing(charKey, name, v);
        render();
      });
      return;
    }
    var all = fbWingChar(charKey);
    all[wingSafe(name)] = val;
    lsSet(wingLsKey(charKey), JSON.stringify(all));
  }
  function wingTotal(c) {
    return STATE.wings.reduce(function (s, w) { return s + (getWing(c, w.name) || 0); }, 0);
  }

  // field 는 CHECK_FIELDS 항목(객체). 항목마다 리셋 주기가 다름.
  function checkKey(charKey, f) { return "aion2.chk." + fieldPk(f) + "." + charKey + "." + f.key; }
  function getCheck(charKey, f) {
    var pk = fieldPk(f);
    if (fbActive()) return !!(fbChecks[pk] && fbChecks[pk][charKey] && fbChecks[pk][charKey][f.key]);
    return lsGet(checkKey(charKey, f)) === "1";
  }
  function setCheck(charKey, f, on) {
    if (fbActive()) { fbdb.ref("checks/" + fieldPk(f) + "/" + charKey + "/" + f.key).set(!!on); return; }
    lsSet(checkKey(charKey, f), on ? "1" : "0");
  }
  function pruneOldChecks() {
    try {
      var kill = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf("aion2.chk.") === 0) {
          var pk = k.split(".")[2];
          if (!CUR_PKS[pk]) kill.push(k);
        }
      }
      kill.forEach(function (k) { localStorage.removeItem(k); });
    } catch (e) {}
  }

  // 오드: 저장값 = { base(기본), bonus(충전), at(base 를 확인한 시각) }. 옛 형식(숫자)은 base 로 취급.
  // 기본 오드는 KST 02시부터 3시간마다 +15 (최대 840) → at 이후 지난 충전 횟수만큼 더해서 보여준다.
  var ODE_MAX = { base: 840, bonus: 2000 }, ODE_REGEN = 15, HOUR_MS = 3600000;
  function odeKey(charKey) { return "aion2.ode." + charKey; }
  function odeTick(ms) { return Math.floor((ms + 7 * HOUR_MS) / (3 * HOUR_MS)); }   // UTC+9, 02시 기준
  function odeTime(iso) {   // 미터기 시각은 소수점 6자리라 브라우저 호환을 위해 3자리로 자름
    return iso ? new Date(String(iso).replace(/(\.\d{3})\d+/, "$1")).getTime() : NaN;
  }
  function odeNorm(v) {
    if (v == null || v === "") return null;
    if (typeof v === "object") return { base: v.base == null ? null : Number(v.base), bonus: v.bonus == null ? null : Number(v.bonus), at: v.at || null, nm: v.nm || null, kn: v.kn || null, aw: v.aw || null, wk: v.wk || null, sc: v.sc || null };
    return isNaN(v) ? null : { base: Number(v), bonus: null, at: null, nm: null, kn: null, aw: null, wk: null, sc: null };
  }
  function odeStored(c) {
    var v = null;
    if (fbActive()) v = fbOde[c.key];
    else {
      v = lsGet(odeKey(c.key));
      try { v = v ? JSON.parse(v) : null; } catch (e) { v = null; }
    }
    var m = STATE.manual[c.label];
    return odeNorm(v) || odeNorm(m && m.ode) || { base: null, bonus: null, at: null, nm: null, kn: null, aw: null, wk: null, sc: null };
  }
  function getOde(c) {
    var s = odeStored(c), t = odeTime(s.at), ticks = 0, base = s.base;
    if (base != null && !isNaN(t)) {
      ticks = Math.max(0, odeTick(Date.now()) - odeTick(t));
      if (base < ODE_MAX.base) base = Math.min(ODE_MAX.base, base + ticks * ODE_REGEN);
    }
    return { base: base, bonus: s.bonus, at: s.at, stored: s.base, ticks: ticks };
  }
  // field = "base" | "bonus". 기본 오드를 직접 고치면 그 시점부터 다시 충전을 센다. 저장한 값을 돌려줌.
  function setOde(c, field, raw) {
    var txt = String(raw == null ? "" : raw).trim();
    var v = txt === "" || isNaN(txt) ? null : Math.min(ODE_MAX[field], Math.max(0, Math.floor(Number(txt))));
    var s = odeStored(c);
    s[field] = v;
    if (field === "base") s.at = v == null ? null : new Date().toISOString();
    saveOde(c, s);
    return v;
  }
  function saveOde(c, s) {
    var val = s.base == null && s.bonus == null && !s.nm && !s.kn && !s.aw && !s.wk && !s.sc ? null : s;
    if (fbActive()) fbdb.ref("ode/" + c.key).set(val);
    else lsSet(odeKey(c.key), val ? JSON.stringify(val) : "");
  }

  // 키나: ode/<캐릭터>.kn = { kina, engraved, at } (미터기 자동, 읽기 전용)
  function kinaFmt(n) {
    if (n == null || isNaN(n)) return "–";
    n = Number(n);
    if (n >= 1e8) return (Math.floor(n / 1e6) / 100).toFixed(2) + "억";
    if (n >= 1e4) return Math.floor(n / 1e4).toLocaleString("ko-KR") + "만";
    return n.toLocaleString("ko-KR");
  }
  function kinaTitle(kn, field) {
    if (!kn || kn[field] == null) return "미터기 미감지";
    return N(kn[field]) + " 키나" + (kn.at ? " · 확인 " + fmtDateTime(kn.at) + " (" + timeAgo(kn.at) + ")" : "");
  }

  // 각성전 티켓: ode/<캐릭터>.aw = { base, bonus, at } — 계정 공유라 전 캐릭터 중 가장 최근 감지값을 쓴다
  function latestAw(chars) {
    var best = null, bt = -Infinity;
    (chars || []).forEach(function (c) {
      var a = odeStored(c).aw, t = a && odeTime(a.at);
      if (a && a.base != null && !isNaN(t) && t > bt) { best = a; bt = t; }
    });
    return best;
  }
  // 성역: ode/<캐릭터>.sc = { t<TicketId>: { rem, done, on, wk, at } }. 이번 기간 감지값만 사용.
  function sanctOf(c, f) {
    var ids = SANCT_TICKETS[f.key], sc = odeStored(c).sc;
    if (!ids || !sc) return null;
    var since = periodStartMs(f.dow, f.hour), best = null;
    ids.forEach(function (id) {
      var e = sc["t" + id], t = e && odeTime(e.at);
      if (e && !isNaN(t) && t >= since && (!best || t > odeTime(best.at))) best = e;
    });
    return best;
  }
  // 주간 상점 / 제작: ode/<캐릭터>.wk.{shop,craft} = { used, at, resets }. 초기화 시각이 지났으면 0
  var WK_SHOP_MAX = 4;
  function wkUsed(w) {
    if (!w || w.used == null) return null;
    var r = odeTime(w.resets);
    return !isNaN(r) && Date.now() >= r ? 0 : Number(w.used);
  }
  function wkTitle(w, label) {
    if (!w || w.used == null) return "미터기 미감지";
    var r = odeTime(w.resets), reset = !isNaN(r) && Date.now() >= r;
    return label + " " + w.used + "회 · 확인 " + fmtDateTime(w.at) + " (" + timeAgo(w.at) + ")" +
      (reset ? " · 이후 초기화됨" : (w.resets ? " · 초기화 " + fmtDateTime(w.resets) : ""));
  }

  // 악몽 티켓: ode/<캐릭터>.nm = { base, bonus, at }. 기본은 매일 05시(KST) +2 (최대 14), 추가 티켓 최대 10.
  var NM_MAX = { base: 14, bonus: 10 }, NM_REGEN = 2, DAY_MS = 24 * HOUR_MS;
  function nmTick(ms) { return Math.floor((ms + 4 * HOUR_MS) / DAY_MS); }   // UTC+9, 05시 기준
  function getNm(c) {
    var n = odeStored(c).nm || {}, t = odeTime(n.at), ticks = 0;
    var base = n.base == null ? null : Number(n.base);
    if (base != null && !isNaN(t)) {
      ticks = Math.max(0, nmTick(Date.now()) - nmTick(t));
      if (base < NM_MAX.base) base = Math.min(NM_MAX.base, base + ticks * NM_REGEN);
    }
    return { base: base, bonus: n.bonus == null ? null : Number(n.bonus), at: n.at || null, stored: n.base, ticks: ticks };
  }
  function setNm(c, field, raw) {
    var txt = String(raw == null ? "" : raw).trim();
    var v = txt === "" || isNaN(txt) ? null : Math.min(NM_MAX[field], Math.max(0, Math.floor(Number(txt))));
    var s = odeStored(c), n = s.nm || {};
    n = { base: n.base == null ? null : n.base, bonus: n.bonus == null ? null : n.bonus, at: n.at || null };
    n[field] = v;
    if (field === "base") n.at = v == null ? null : new Date().toISOString();
    s.nm = n.base == null && n.bonus == null ? null : n;
    saveOde(c, s);
    return v;
  }
  function nmInput(c, field, value) {
    var inp = el("input", "ode-inp nm-" + field);
    inp.type = "number";
    inp.min = 0; inp.max = NM_MAX[field];
    inp.value = value == null ? "" : value;
    inp.placeholder = "–";
    inp.setAttribute("aria-label", (field === "base" ? "악몽 티켓 (최대 " : "추가 악몽 티켓 (최대 ") + NM_MAX[field] + ")");
    inp.addEventListener("change", function () {
      var v = setNm(c, field, inp.value);
      inp.value = v == null ? "" : v;
    });
    return inp;
  }
  function nmTitle(n) {
    var t = odeTime(n.at);
    if (isNaN(t)) return "악몽 티켓 최대 14 (매일 05시 +2) · 추가 티켓 최대 10";
    var iso = new Date(t).toISOString();
    return "확인 " + fmtDateTime(iso) + " (" + timeAgo(iso) + ")" +
      (n.ticks ? " · 당시 " + n.stored + "개, 05시 충전 " + n.ticks + "회 추정" : "");
  }
  function odeInput(c, field, value) {
    var inp = el("input", "ode-inp ode-" + field);
    inp.type = "number";
    inp.min = 0; inp.max = ODE_MAX[field];
    inp.value = value == null ? "" : value;
    inp.placeholder = "–";
    inp.setAttribute("aria-label", (field === "base" ? "기본 오드 (최대 " : "충전 오드 (최대 ") + ODE_MAX[field] + ")");
    inp.addEventListener("change", function () {
      var v = setOde(c, field, inp.value);
      inp.value = v == null ? "" : v;
    });
    return inp;
  }
  function odeTitle(o) {
    var t = odeTime(o.at);
    if (isNaN(t)) return "기본 오드 최대 840 · 충전 오드 최대 2000";
    var iso = new Date(t).toISOString();
    return "확인 " + fmtDateTime(iso) + " (" + timeAgo(iso) + ")" +
      (o.ticks ? " · 당시 기본 오드 " + o.stored + ", 자연 충전 " + o.ticks + "회 추정" : "");
  }
  // 페이지를 켜둔 채 충전 시각이 지나면 다시 그림
  var odeShownTick = odeTick(Date.now()) * 100000 + nmTick(Date.now());
  setInterval(function () {
    var cur = odeTick(Date.now()) * 100000 + nmTick(Date.now());
    if (cur !== odeShownTick && STATE.data && !skipRerender()) { odeShownTick = cur; render(); }
  }, 60000);
  function potentialOf(c, slot) {
    var m = STATE.manual[c.label];
    if (!m || !m.potential) return "";
    var v = m.potential[slot];
    return (v == null) ? "" : v;
  }

  // ---------- load ----------
  Promise.all([
    fetch(DATA_URL, { cache: "no-store" }).then(function (r) {
      if (!r.ok) throw new Error("all.json HTTP " + r.status); return r.json();
    }),
    fetch(MANUAL_URL, { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; }),
    fetch(ARCANA_URL, { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; }),
    fetch(ILV_URL, { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; }),
    fetch(TIERS_URL, { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; }),
    fetch(ENH_URL, { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; }),
  ]).then(function (res) {
    STATE.data = res[0];
    STATE.manual = (res[1] && res[1].characters) || {};
    STATE.wings = (res[1] && res[1].wings) || [];
    STATE.arcana = (res[2] && res[2].characters) || {};
    STATE.arcanaGeneratedAt = res[2] && res[2].generatedAt || null;
    STATE.ilv = (res[3] && res[3].characters) || {};
    STATE.tiers = (res[4] && res[4].families) || {};
    STATE.enh = res[5] || {};
    pruneOldChecks();
    if (!STATE.sel && STATE.data.characters[0]) STATE.sel = STATE.data.characters[0].key;
    render();
    fbInit();
  }).catch(function (e) {
    app.innerHTML = '<div class="err">데이터를 불러오지 못했습니다 (' + esc(e.message) + ").<br>" +
      "GitHub Actions 가 한 번 이상 실행되어 <code>docs/data/all.json</code> 이 생성되어야 합니다.</div>";
  });

  toggle.addEventListener("click", function (e) {
    var b = e.target.closest("button[data-view]");
    if (!b) return;
    STATE.view = b.getAttribute("data-view");
    lsSet("aion2.view", STATE.view);
    render();
  });

  // ---------- render ----------
  function render() {
    if (!STATE.data) return;
    var chars = STATE.data.characters || [];
    Array.prototype.forEach.call(toggle.querySelectorAll("button"), function (b) {
      b.classList.toggle("active", b.getAttribute("data-view") === STATE.view);
    });
    var okCount = chars.filter(function (c) { return c.ok !== false; }).length;
    metaLine.innerHTML = "<b>" + chars.length + "명</b> · 마지막 수집 <b>" + esc(fmtDateTime(STATE.data.generatedAt)) +
      "</b> (" + esc(timeAgo(STATE.data.generatedAt)) + ")" +
      (okCount < chars.length ? " · <span style='color:var(--neg)'>수집 실패 " + (chars.length - okCount) + "명</span>" : "") +
      " · 체크/오드 저장: <b>" + (fbActive() ? "Firebase 동기화" : "이 브라우저") + "</b>";

    if (!chars.length) { app.innerHTML = '<div class="empty">characters.json 에 캐릭터를 추가하세요.</div>'; return; }

    app.innerHTML = "";
    if (STATE.view === "calc") {   // calc.js
      var cb = el("div"); app.appendChild(cb);
      window.CALC.render(cb, { el: el, esc: esc, chars: chars, arcana: STATE.arcana }); return;
    }
    app.appendChild(STATE.view === "card" ? renderCardView(chars) :
      STATE.view === "sim" ? renderSimView(chars) : renderTableView(chars));
  }

  /* =====================================================================
     표 뷰 — 기본 / 강화 / 돌파 / 잠재력 / 영혼각인
     정렬 없음. 행 순서는 항상 characters.json (= all.json) 순서.
     ===================================================================== */
  var TABS = [
    ["basic", "기본"], ["enhance", "강화"], ["bt", "돌파"],
    ["pot", "잠재력"], ["soul", "영혼각인"], ["wing", "날개"], ["cur", "재화"], ["runs", "던전 시간"],
  ];
  var POT_SLOTS = BT_SLOTS.concat([["Seal1", "인장1"], ["Seal2", "인장2"]]); // 잠재력·돌파 탭 공용

  // 설명 글 + 편집 켜기/끄기 버튼. key = STATE 의 편집 상태 이름
  function editBar(key, text) {
    var bar = el("div", "detail-bar top-bar"), b = el("button", "refresh-btn" + (STATE[key] ? " on" : ""), STATE[key] ? "편집 종료" : "정보 수정");
    b.addEventListener("click", function () { STATE[key] = !STATE[key]; render(); });
    bar.appendChild(el("span", "arc-upd", text));
    bar.appendChild(b);
    return bar;
  }
  function renderTableView(chars) {
    var box = el("div");
    var tabs = el("div", "subtabs");
    TABS.forEach(function (t) {
      var b = el("button", STATE.tab === t[0] ? "active" : "", esc(t[1]));
      b.addEventListener("click", function () { STATE.tab = t[0]; lsSet("aion2.tab", t[0]); render(); });
      tabs.appendChild(b);
    });
    var tab = STATE.tab;
    // 탭 버튼 줄: 오른쪽 끝은 탭마다 쓰는 것 (기본 = 계정 체크, 잠재력·날개 = 편집, 영혼각인 = 상세 갱신)
    var top = el("div", "tab-top");
    top.appendChild(tabs);
    if (tab === "basic") top.appendChild(accountChecks(chars));
    else if (tab === "pot") top.appendChild(editBar("potEdit", STATE.potEdit
      ? "칸의 단계를 바꾸면 즉시 저장됩니다 (" + (fbActive() ? "Firebase 동기화" : "이 브라우저") + ")"
      : "등급·티어는 자동, 단계는 직접 입력. 수정하려면 [정보 수정]"));
    else if (tab === "wing") top.appendChild(editBar("wingEdit", STATE.wingEdit
      ? "칸의 강화 수치를 바꾸면 즉시 저장됩니다 (" + (wingFb() ? "Firebase 동기화" :
          wingDenied ? "이 브라우저 — Firebase 규칙에 wing 권한이 없어 동기화 안 됨" : "이 브라우저") + ")"
      : "엑셀 날개 시트 기준값. 수정하려면 [정보 수정]"));
    else if (tab === "soul") {
      var det = STATE.arcanaGeneratedAt;
      top.appendChild(el("div", "detail-bar top-bar",
        (det ? '<span class="arc-upd">상세 수집 ' + esc(fmtDateTime(det)) + " (" + esc(timeAgo(det)) + ")</span>"
             : '<span class="arc-upd">상세 미수집 — [상세 갱신] 을 눌러 한 번 수집하세요</span>') +
        '<a class="refresh-btn" href="' + esc(actionsUrl("arcana.yml")) + '" target="_blank" rel="noopener">상세 갱신 ↗</a>'));
    }
    box.appendChild(top);

    var scroll = el("div", "table-scroll even");
    scroll.appendChild(fillWidth(
      tab === "enhance" ? enhanceTable(chars) :
      tab === "bt" ? breakthroughTable(chars) :
      tab === "pot" ? potentialTable(chars) :
      tab === "soul" ? soulTable(chars) :
      tab === "wing" ? wingTable(chars) :
      tab === "cur" ? currencyTable(chars) :
      tab === "runs" ? runsTable(chars) :
      basicTable(chars)
    ));
    box.appendChild(scroll);
    if (tab === "wing") {   // 표 안에서 스크롤 → 캐릭터 이름 줄 고정. 수정할 때마다 다시 그리므로 보던 위치로 되돌림
      scroll.classList.add("tall");
      var pos = STATE.wingPos;
      if (pos) requestAnimationFrame(function () { scroll.scrollTop = pos[0]; scroll.scrollLeft = pos[1]; });
      scroll.addEventListener("scroll", function () { STATE.wingPos = [scroll.scrollTop, scroll.scrollLeft]; });
    }

    var note = el("p", "tbl-note");
    if (tab === "basic")
      note.innerHTML = "체크박스 자동 초기화(KST): <b>회랑</b> 수 22시 · <b>일회</b> 토 22시 · <b>루드라·침식·무스펠·비탄·시련</b> 및 계정 <b>각성전·일일던전</b> 수 05시. " +
        "저장 위치는 상단 표시(Firebase 동기화 / 이 브라우저). " +
        "오드는 <b>기본(+충전)</b> 표시, 칸을 눌러 수정. 기본 오드는 미터기 확인 후 02시부터 3시간마다 +15 로 추정(최대 840)하며, 확인 시각은 칸에 마우스를 올리면 보입니다. " +
        "<b>악몽</b>은 티켓(+추가 티켓), 매일 05시 +2 로 추정(최대 14 / 추가 최대 10). " +
        "<b>키나</b>(각인키나 제외, 각인키나는 재화 탭)는 미터기가 마지막으로 감지한 값(자동, 정확한 값·시각은 마우스 오버). " +
        "<b>각성전</b> 옆 숫자는 미터기가 감지한 계정 각성전 티켓 n(+추가), n 이 0 이면 자동 체크. " +
          "<b>루드라·침식·무스펠·비탄</b>은 미터기 성역 남은 횟수가 0(또는 미터기 완료 체크)이면 자동 체크.";
    else if (tab === "bt")
      note.innerHTML = "공식 API 에서 매일 자동 갱신됩니다. 색이 있는 칸 = <b>돌파 진행 중(1~4)</b>, 붉은색은 영웅 · 노란색은 유일, 남은 단계가 많을수록 진합니다. " +
        "회색 <b>5✓</b> = 완료, 회색 0 = 돌파 안 함. 팬던트 글자색도 등급(영웅 붉은색 · 유일 노란색).";
    else if (tab === "pot")
      note.innerHTML = potLegendHtml() +
        "칸 색 = 착용 아이템 <b>등급</b>(공식 데이터에서 자동), 남은 단계가 많을수록 진하고 <b>4단계는 회색 ✓</b>. 숫자 = <b>티어</b>(아이템 이름으로 자동), 점 = 단계(0~4, 직접 입력). " +
        "색 글자만 있는 흰 칸 = 단계 미입력, <b>?</b> = 티어를 모르는 아이템, <b>–</b> = 잠재력 없음, <b class='p-ask'>빨간 칸 !</b> = 단계를 넣은 뒤 장비가 바뀐 듯하니 확인. " +
        "오른쪽 = 4단계까지 <b>남은 재화</b>를 티어별로 합산 (영웅 2·4·6·8, 유일 1·2·3·4). 단계나 티어를 모르는 칸은 합산에서 빠집니다.";
    else if (tab === "wing")
      note.innerHTML = "보유 날개의 <b>강화 수치 합</b>이 아이템 레벨에 그대로 더해집니다 (강화 1 = 템렙 1). " +
        "<b>·</b> 미보유 · <b>0</b> 보유(미강화) · <span style='color:var(--muted-2)'>10</span> 최대 강화(회색). 맨 윗줄 = 날개 템렙 합 (시뮬 탭에서 사용).";
    else if (tab === "cur")
      note.innerHTML = "모두 미터기가 마지막으로 감지한 값입니다(자동, 정확한 값·시각은 마우스 오버). " +
        "<b>주간 상점</b>은 " + WK_SHOP_MAX + "회 다 쓰면 체크 표시, <b>주간 제작</b>은 사용 횟수. 둘 다 수 05시(KST) 초기화 후엔 0 으로 표시.";
    else if (tab === "runs")
      note.innerHTML = "내 PC 의 앱(<b>live_app.cmd</b>)을 켜 두고 깬 판만 쌓입니다. 시작부터 클리어까지의 <b>평균</b>이고 실패한 판은 안 셉니다. 아래 작은 글씨 = 가장 빠른 판 · 판수. " +
        "<b>굵은 초록</b> = 그 던전에서 평균이 가장 빠른 캐릭터. 마우스를 올리면 최근 판들이 보입니다. 많이 돈 던전부터 왼쪽.";
    else if (tab === "soul")
      note.innerHTML = "영혼각인(방어구·목걸이·귀걸이 subStats)은 <b>수동 갱신</b>입니다. [상세 갱신] → GitHub Actions 에서 Run workflow. " +
        "머리행 구분이 해당 부위에 각인돼 있으면 <b>O</b>. " +
        "<b>공증</b>=공격력 증가 · <b>피증</b>=피해 증폭 · <b>치피증</b>=치명타 피해 증폭 · <b>피내</b>=피해 내성 · <b>전속</b>=전투 속도 · <b>이속</b>=이동 속도 · 강타 · 완벽";
    else
      note.innerHTML = "데바니온 · 스티그마는 공식 API 에서 매일 자동 갱신됩니다. 데바니온은 <b>쓴 포인트</b>(노드당 유일 4 · 전승 3 · 희귀 2 · 일반 1), 마르쿠탄·유스티엘은 <b>찍은 노드 수</b>. 스티그마 25레벨은 회색. 표에서는 증감을 표시하지 않습니다.";
    box.appendChild(note);
    return box;
  }

  // 계정 주간 숙제 체크 (기본 탭 오른쪽 위)
  function accountChecks(chars) {
    var DOW_KO = ["일", "월", "화", "수", "목", "금", "토"];
    var wrap = el("div", "acct-chk");
    wrap.appendChild(el("span", "acct-ttl", "계정 주간"));
    var aw = latestAw(chars);
    ACCOUNT_FIELDS.forEach(function (f) {
      var lab = el("label", "acct-item");
      lab.title = f.label + " · " + DOW_KO[f.dow] + " " + f.hour + "시(KST) 초기화";
      var cb = el("input");
      cb.type = "checkbox";
      cb.checked = getCheck("account", f);
      // 각성전: 미터기 티켓 n 이 이번 기간에 0 으로 감지되면 자동 체크 (해제 불가)
      if (f.key === "awaken" && aw && Number(aw.base) === 0 && odeTime(aw.at) >= periodStartMs(f.dow, f.hour)) {
        cb.checked = true; cb.disabled = true;
        lab.title += " · 미터기 티켓 0 감지로 자동 체크";
      }
      lab.classList.toggle("on", cb.checked);
      cb.addEventListener("change", function () {
        setCheck("account", f, cb.checked);
        lab.classList.toggle("on", cb.checked);
      });
      lab.appendChild(cb);
      lab.appendChild(document.createTextNode(" " + f.label));
      if (f.key === "awaken") {
        var cnt = el("span", "acct-cnt", aw ? esc(aw.base) + "(+" + esc(aw.bonus == null ? 0 : aw.bonus) + ")" : "–");
        cnt.title = aw ? "각성전 티켓 (미터기) · 확인 " + fmtDateTime(aw.at) + " (" + timeAgo(aw.at) + ")" : "미터기 미감지";
        lab.appendChild(cnt);
      }
      wrap.appendChild(lab);
    });
    return wrap;
  }

  // table-layout:fixed 용 colgroup — 열 너비의 단일 기준
  function makeCols(cols) {
    var cg = el("colgroup");
    cols.forEach(function (c) { cg.appendChild(el("col", c.cls || "")); });
    return cg;
  }
  // 맨 오른쪽에 빈 열을 붙여 모든 탭의 표 너비를 똑같이 (남는 폭은 빈 열이 가짐)
  function fillWidth(t) {
    t.querySelector("colgroup").appendChild(el("col", "fill"));
    [].forEach.call(t.rows, function (tr) { tr.appendChild(el(tr.parentNode.tagName === "THEAD" ? "th" : "td", "fill")); });
    return t;
  }
  // 정렬 없는 단순 헤더
  function headerRow(cols) {
    var tr = el("tr");
    cols.forEach(function (col) {
      var th = el("th", col.cls || "", esc(col.label));
      if (col.title) th.title = col.title;
      tr.appendChild(th);
    });
    return tr;
  }
  // 그룹 헤더 (colspan). specs = [{span, label, grp}]
  function groupRow(specs) {
    var tr = el("tr", "grouprow");
    specs.forEach(function (s) {
      var th = el("th", (s.grp ? "grp" : "") + (s.left ? " l" : ""), s.label ? esc(s.label) : "");
      if (s.span > 1) th.colSpan = s.span;
      tr.appendChild(th);
    });
    return tr;
  }
  function td(html, cls, title) {
    var n = el("td", cls || "", html);
    if (title) n.title = title;
    return n;
  }
  // 이름 옆 회색 글씨: characters.json 의 nick(예전 닉네임 등), 없으면 실제 이름과 다른 label
  function subLabel(c, name) {
    var s = c.nick || (c.label && c.label !== name ? c.label : "");
    return s ? ' <span class="lbl">' + esc(s) + "</span>" : "";
  }
  function nameCell(c) {
    return td('<span class="cn">' + esc(c.profile.name || c.label) + subLabel(c, c.profile.name) +
      (c.ok === false ? ' <span class="badge-fail">실패</span>' : "") + "</span>", "l name");
  }
  function classCell(c) { return td(esc(c.profile.className || "–"), "l cls"); }
  function gradeBySlot(c) {
    var m = {};
    (c.equipment || []).forEach(function (e) { m[e.slot] = e.grade; });
    return m;
  }
  // 등급 → 색 클래스 (영웅=Epic 붉은색, 유일=Unique 노란색)
  function gcol(grade) {
    if (grade === "Epic") return "gcol-epic";
    if (grade === "Unique") return "gcol-unique";
    return "gcol-other";
  }
  // 잠재력 칸: 색 = 착용 아이템 등급(영웅 붉은색 / 유일 노란색), 남은 단계가 많을수록 진함(4단계는 무색), 숫자 = 티어
  var POT_G = { Epic: "E", Unique: "U" };
  var POT_G_KO = { E: "영웅", U: "유일" };
  // 티어는 아이템 이름으로 정한다 (사용자 시트의 티어표 기준). 새 아이템이 나오면 여기에만 추가.
  // 이름의 "빛나는" 은 떼고 비교한다. "[진]" 은 티어가 달라 따로 적는다.
  var POT_TIERS = [
    ["E", 7, ["[진] 멸룡왕"]], ["E", 6, ["멸룡왕", "해방된 백야"]], ["E", 5, ["기룡왕", "용암"]],
    ["E", 4, ["침식된", "초월하는 데바"]], ["E", 3, ["고대 정령", "루드라"]],
    ["U", 7, ["천상의 계승자"]], ["U", 6, ["바실루스", "아티엘", "델트라스"]],
    ["U", 5, ["적룡왕", "나트하라", "깨어난 알투라돈", "흩어진 광휘", "비상하는 데바", "칼드릭스"]],
    ["U", 4, ["마룡왕", "드라마타", "두르바티", "고뇌하는 바카르마"]],
    ["U", 3, ["암룡왕", "누아쿰"]], ["U", 2, ["흑룡왕", "아울라무스"]], ["U", 1, ["건룡왕"]],
  ];
  var POT_NONE = ["각성의 팔찌"];   // 잠재력이 없는 아이템
  function potBase(name) { return name.replace("빛나는 ", ""); }
  // 저장값 + 착용 아이템 → { g 등급, tier, fixed 이름으로 정한 티어, v 단계, code, name, old 저장 당시 코드(지금과 다를 때) }
  function potInfo(c, slot) {
    var item = (c.equipment || []).filter(function (e) { return e.slot === slot; })[0];
    var cur = getPot(c, slot), t = cur.t || "";
    var r = { g: item ? POT_G[item.grade] || "" : "", tier: 0, fixed: false, v: String(cur.v == null ? "" : cur.v),
      code: "", name: item ? item.name || "" : "", old: "" };
    if (POT_NONE.indexOf(r.name) >= 0) { r.g = ""; r.v = "-"; return r; }
    if (!r.g) { r.v = ""; return r; }
    POT_TIERS.forEach(function (a) {
      if (a[0] === r.g && a[2].some(function (n) { return potBase(r.name).indexOf(n) === 0; })) { r.tier = a[1]; r.fixed = true; }
    });
    if (!r.tier && t && t[0] === r.g) r.tier = Number(t.slice(1)) || 0;
    if (r.tier) r.code = r.g + r.tier;
    if (t && t !== r.code && potLvl(r.v) >= 0) {
      r.old = t;                          // 단계를 넣은 뒤 장비가 바뀌었을 수 있음
      if (t[0] !== r.g) r.v = "";         // 등급까지 다르면 확실히 이전 장비의 값
    }
    return r;
  }
  function potLvl(v) { return /^[0-4]$/.test(v) ? Number(v) : -1; }
  function ptClass(g, v) {
    var n = potLvl(v);
    return !g || v === "-" ? "" : "pt pt-" + g + " " + (n < 0 ? "pt-none" : "pt-s" + n);
  }
  function potPips(v) {
    var n = potLvl(v), h = "";
    for (var i = 0; i < 4; i++) h += '<i class="' + (i < n ? "on" : "") + '"></i>';
    return '<span class="pips">' + h + "</span>";
  }
  function potTitle(r) {
    if (!r.name) return "미착용";
    var n = potLvl(r.v);
    return r.name + (r.g ? " · " + POT_G_KO[r.g] + (r.tier ? " " + r.tier + "티어" : " · 티어 미입력") +
      " · " + (r.v === "-" ? "잠재력 없음" : n < 0 ? "단계 미입력" : n + "단계") : "") +
      (r.old ? " · 단계를 넣을 때는 " + POT_G_KO[r.old[0]] + " " + r.old.slice(1) + "티어였음 (단계 확인 필요)" : "") +
      (!r.g && r.v === "-" ? " · 잠재력 없음" : "");
  }
  function manualOf(c) { return STATE.manual[c.label] || {}; }
  function fmtManual(v) { return (v === "" || v == null) ? "·" : esc(String(v)); }

  // ---- 기본 ----
  function basicTable(chars) {
    var cols = [
      { label: "이름", cls: "l name" }, { label: "직업", cls: "l cls" },
      { label: "아이템레벨", cls: "num" }, { label: "전투력", cls: "num" }, { label: "오드현황", cls: "num odc" },
      { label: "악몽", cls: "num nm", title: "악몽 티켓 (+추가 티켓) · 매일 05시 +2, 최대 14 / 추가 최대 10" },
      { label: "키나", cls: "num kina", title: "미터기 마지막 감지 값" },
    ];
    var DOW_KO = ["일", "월", "화", "수", "목", "금", "토"];
    CHECK_FIELDS.forEach(function (f) {
      cols.push({ label: f.label, cls: "chk", title: f.label + " · " + DOW_KO[f.dow] + " " + f.hour + "시(KST) 초기화" });
    });

    var t = el("table", "grid");
    t.appendChild(makeCols(cols));
    var thead = el("thead");
    thead.appendChild(groupRow([{ span: 2 }, { span: 2, label: "능력치", grp: true }, { span: 3, label: "오드 · 티켓 · 키나", grp: true },
      { span: CHECK_FIELDS.length, label: "주간 체크", grp: true }]));
    thead.appendChild(headerRow(cols)); t.appendChild(thead);
    buildSanctMap(chars);
    var tb = el("tbody");
    chars.forEach(function (c) {
      var tr = el("tr", c.ok === false ? "stale" : "");
      tr.appendChild(nameCell(c));
      tr.appendChild(classCell(c));
      tr.appendChild(td(N(c.profile.itemLevel), "num"));
      tr.appendChild(td(N(c.profile.combatPower), "num"));

      var ode = getOde(c);
      var odeTd = td("", "num ode", odeTitle(ode));
      odeTd.appendChild(odeInput(c, "base", ode.base));
      odeTd.appendChild(document.createTextNode("(+"));
      odeTd.appendChild(odeInput(c, "bonus", ode.bonus));
      odeTd.appendChild(document.createTextNode(")"));
      tr.appendChild(odeTd);

      var nm = getNm(c);
      var nmTd = td("", "num ode", nmTitle(nm));
      nmTd.appendChild(nmInput(c, "base", nm.base));
      nmTd.appendChild(document.createTextNode("(+"));
      nmTd.appendChild(nmInput(c, "bonus", nm.bonus));
      nmTd.appendChild(document.createTextNode(")"));
      tr.appendChild(nmTd);

      var kn = odeStored(c).kn;
      tr.appendChild(td(kinaFmt(kn && kn.kina), "num kina", kinaTitle(kn, "kina")));

      CHECK_FIELDS.forEach(function (f) {
        var cell = td("", "chk");
        var cb = el("input");
        cb.type = "checkbox";
        cb.checked = getCheck(c.key, f);
        var sa = sanctOf(c, f);
        if (sa) {
          var auto = Number(sa.rem) === 0 || sa.done;
          cell.title = f.label + " 남은 " + (sa.rem == null ? "?" : sa.rem) + (sa.done ? " · 미터기 완료 체크" : "") +
            " · 확인 " + fmtDateTime(sa.at) + " (" + timeAgo(sa.at) + ")" + (auto ? " · 자동 체크" : "");
          if (auto) { cb.checked = true; cb.disabled = true; }
        }
        if (cb.checked) cell.classList.add("on");
        cb.addEventListener("change", function () {
          setCheck(c.key, f, cb.checked);
          cell.classList.toggle("on", cb.checked);
        });
        cell.appendChild(cb);
        tr.appendChild(cell);
      });
      tb.appendChild(tr);
    });
    t.appendChild(tb);
    return t;
  }

  // ---- 재화 (미터기 자동) ----
  function currencyTable(chars) {
    var cols = [
      { label: "이름", cls: "l name" }, { label: "직업", cls: "l cls" },
      { label: "키나", cls: "num" }, { label: "각인키나", cls: "num", title: "캐릭터 전용 각인 키나" },
      { label: "통합키나", cls: "num", title: "키나 + 각인키나" },
      { label: "강화석", cls: "num" }, { label: "어비스", cls: "num", title: "어비스 포인트" },
      { label: "주간상점", cls: "sm", title: "주간 상점 사용 횟수 · " + WK_SHOP_MAX + "회면 체크 · 수 05시 초기화" },
      { label: "주간제작", cls: "sm", title: "주간 제작 사용 횟수 · 수 05시 초기화" },
    ];
    var t = el("table", "grid");
    t.appendChild(makeCols(cols));
    var thead = el("thead");
    thead.appendChild(groupRow([{ span: 2 }, { span: 5, label: "재화", grp: true }, { span: 2, label: "주간 사용", grp: true }]));
    thead.appendChild(headerRow(cols)); t.appendChild(thead);
    var tb = el("tbody");
    var sum = { kina: 0, engraved: 0, stone: 0, abyss: 0 };
    chars.forEach(function (c) {
      var tr = el("tr", c.ok === false ? "stale" : "");
      tr.appendChild(nameCell(c));
      tr.appendChild(classCell(c));
      var s = odeStored(c), kn = s.kn || {}, wk = s.wk || {};
      var pTitle = function (v, unit) {
        return v == null ? "미터기 미감지" : N(v) + " " + unit + (kn.pat ? " · 확인 " + fmtDateTime(kn.pat) + " (" + timeAgo(kn.pat) + ")" : "");
      };
      tr.appendChild(td(kinaFmt(kn.kina), "num kina", kinaTitle(s.kn, "kina")));
      tr.appendChild(td(kinaFmt(kn.engraved), "num kina", kinaTitle(s.kn, "engraved")));
      var ik = kn.kina == null || kn.engraved == null ? null : Number(kn.kina) + Number(kn.engraved);   // 게임의 통합키나 = 키나 + 각인키나
      tr.appendChild(td(kinaFmt(ik), "num kina", ik == null ? "미감지" : N(ik) + " 통합 키나 (키나 + 각인키나)"));
      tr.appendChild(td(N(kn.stone), "num", pTitle(kn.stone, "강화석")));
      tr.appendChild(td(N(kn.abyss), "num", pTitle(kn.abyss, "어비스 포인트")));
      Object.keys(sum).forEach(function (k) { if (kn[k] != null) sum[k] += Number(kn[k]); });

      var su = wkUsed(wk.shop), done = su != null && su >= WK_SHOP_MAX;
      tr.appendChild(td(su == null ? "–" : done ? "✓" : su + "/" + WK_SHOP_MAX, "sm chk" + (done ? " on" : ""), wkTitle(wk.shop, "주간 상점")));
      var cu = wkUsed(wk.craft);
      tr.appendChild(td(cu == null ? "–" : String(cu), "sm chk", wkTitle(wk.craft, "주간 제작")));
      tb.appendChild(tr);
    });
    var tot = el("tr", "sumrow");
    tot.appendChild(td("<b>합계</b>", "l name"));
    tot.appendChild(td("", "l cls"));
    tot.appendChild(td("<b>" + kinaFmt(sum.kina) + "</b>", "num kina", N(sum.kina) + " 키나"));
    tot.appendChild(td("<b>" + kinaFmt(sum.engraved) + "</b>", "num kina", N(sum.engraved) + " 각인 키나 (캐릭터 귀속)"));
    tot.appendChild(td("<b>" + kinaFmt(sum.kina + sum.engraved) + "</b>", "num kina", N(sum.kina + sum.engraved) + " 통합 키나 (키나 + 각인키나)"));
    tot.appendChild(td("<b>" + N(sum.stone) + "</b>", "num"));
    tot.appendChild(td("<b>" + N(sum.abyss) + "</b>", "num"));
    tot.appendChild(td("", "sm")); tot.appendChild(td("", "sm"));
    tb.appendChild(tot);
    t.appendChild(tb);
    return t;
  }

  // ---- 던전 걸린 시간 (캐릭터 × 던전) ----
  // fbRuns = { at, list: [[깬 시각(초), "서버_이름", 던전 이름, 걸린 초], ...] }
  function mmss(s) { s = Math.round(s); return Math.floor(s / 60) + ":" + ("0" + s % 60).slice(-2); }
  function runsTable(chars) {
    var by = {}, cnt = {}, who = {};
    (fbRuns.list || []).slice().sort(function (a, b) { return a[0] - b[0]; }).forEach(function (r) {
      var m = by[r[2]] = by[r[2]] || {};
      (m[r[1]] = m[r[1]] || []).push(r); cnt[r[2]] = (cnt[r[2]] || 0) + 1; who[r[1]] = 1;
    });
    var dgs = Object.keys(by).sort(function (a, b) { return cnt[b] - cnt[a]; });
    var rows = chars.map(function (c) { return { c: c, k: c.key.split("-")[0] + "_" + (c.profile.name || c.label) }; });
    rows.forEach(function (r) { delete who[r.k]; });
    Object.keys(who).sort().forEach(function (k) { rows.push({ k: k }); });   // 사이트에 없는 캐릭터
    function avg(l) { return l.reduce(function (s, r) { return s + r[3]; }, 0) / l.length; }
    var cols = [{ label: "이름", cls: "l name" }, { label: "직업", cls: "l cls" }, { label: "전투력", cls: "num" }].concat(dgs.map(function (d) { return { label: d, cls: "run", title: d + " · " + cnt[d] + "판" }; }));
    var t = el("table", "grid"), thead = el("thead"), tb = el("tbody");
    t.appendChild(makeCols(cols)); thead.appendChild(headerRow(cols)); t.appendChild(thead);
    if (!dgs.length) thead.rows[0].appendChild(el("th", "l", "아직 쌓인 기록이 없습니다"));
    rows.forEach(function (r) {
      var tr = el("tr");
      tr.appendChild(r.c ? nameCell(r.c) : td(esc(r.k.replace(/^\d+_/, "")), "l name", "서버 " + r.k.split("_")[0]));
      tr.appendChild(r.c ? classCell(r.c) : td("–", "l cls"));
      tr.appendChild(td(r.c ? K(r.c.profile.combatPower) + "K" : "–", "num"));
      dgs.forEach(function (d) {
        var l = by[d][r.k];
        if (!l) { tr.appendChild(td("–", "run")); return; }
        var a = avg(l), ks = Object.keys(by[d]), best = ks.length > 1 && ks.every(function (k) { return avg(by[d][k]) >= a; });
        tr.appendChild(td("<b>" + mmss(a) + "</b><small>" + mmss(Math.min.apply(null, l.map(function (x) { return x[3]; }))) + " · " + l.length + "판</small>", "run" + (best ? " best" : ""),
          "최근: " + l.slice(-5).reverse().map(function (x) { return mmss(x[3]) + " (" + fmtDateTime(new Date(x[0] * 1000).toISOString()) + ")"; }).join(", ")));
      });
      tb.appendChild(tr);
    });
    t.appendChild(tb);
    return t;
  }

  // 데바니온 기본 = 재화를 공유하는 5보드 (루미엘 포함). 아리엘·아스펠은 표에서 제외
  var DAEV_BASIC = ["네자칸", "바이젤", "지켈", "트리니엘", "루미엘"];
  // 쓴 포인트 (유일 4 · 전승 3 · 희귀 2 · 일반 1). 수집이 안 됐으면 null
  function daevBoard(d, name) { return (d.boards || []).filter(function (x) { return x.name === name; })[0]; }
  function daevSum(d, names) {
    var r = { open: 0, total: 0, on: 0, nodes: 0 };
    names.forEach(function (n) {
      var b = daevBoard(d, n);
      if (!b) return;
      if (b.openPoint == null) r.open = null;
      if (r.open != null) { r.open += b.openPoint; r.total += b.totalPoint; }
      r.on += b.openNodeCount || 0; r.nodes += b.totalNodeCount || 0;
    });
    return r;
  }
  function daevCell(d, names, cls) {
    var r = daevSum(d, names);
    return td(r.open == null ? "–" : N(r.open), cls, (r.open == null ? "포인트 미수집" : N(r.open) + " / " + N(r.total) + " 포인트") +
      " · 노드 " + N(r.on) + " / " + N(r.nodes));
  }
  var STIGMA_MAX = 25;   // 만렙이면 회색

  // ---- 강화 (데바니온 + 스티그마) ----
  function enhanceTable(chars) {
    var cols = [{ label: "이름", cls: "l name" }, { label: "직업", cls: "l cls" },
      { label: "데바니온", cls: "num dmid", title: "기본 5보드에 쓴 포인트 합 (재화 공유)" }];
    DAEV_BASIC.forEach(function (n) { cols.push({ label: n, cls: "num dsub" }); });
    cols.push({ label: "마르쿠탄", cls: "num dmid" }, { label: "유스티엘", cls: "num dmid" });
    for (var i = 1; i <= 6; i++) cols.push({ label: "" + i, cls: "sm" });

    var t = el("table", "grid");
    t.appendChild(makeCols(cols));
    var thead = el("thead");
    thead.appendChild(groupRow([
      { span: 2 },
      { span: 6, label: "데바니온 (쓴 포인트)", grp: true },
      { span: 2, label: "찍은 노드 수", grp: true },
      { span: 6, label: "상위 스티그마 6", grp: true },
    ]));
    thead.appendChild(headerRow(cols));
    t.appendChild(thead);

    var tb = el("tbody");
    chars.forEach(function (c) {
      var d = c.daevanion || {};
      var tr = el("tr", c.ok === false ? "stale" : "");
      tr.appendChild(nameCell(c));
      tr.appendChild(classCell(c));
      tr.appendChild(daevCell(d, DAEV_BASIC, "num"));
      DAEV_BASIC.forEach(function (n) { tr.appendChild(daevCell(d, [n], "num dsub")); });
      tr.appendChild(td(N(d.markutan), "num dmid", "찍은 노드 수"));
      tr.appendChild(td(N(d.yustiel), "num dmid", "찍은 노드 수"));
      for (var i = 0; i < 6; i++) {
        var st = c.stigma[i];
        tr.appendChild(td(st ? N(st.level) : "–", "num sm" + (st && st.level >= STIGMA_MAX ? " maxed" : ""), st ? st.name : ""));
      }
      tb.appendChild(tr);
    });
    t.appendChild(tb);
    return t;
  }

  // ---- 돌파 (자동) ----
  // 5 = 회색 ✓, 1~4 = 등급색 칸(남은 단계가 많을수록 진함) + 점 5개, 0 = 회색 숫자
  var BT_MAX = 5;
  function btCell(e) {
    if (!e) return td('<span class="soul-off">–</span>', "pcell", "미착용");
    var v = Math.min(e.exceed || 0, BT_MAX), g = POT_G[e.grade] || "";
    var tip = e.name + " · " + (POT_G_KO[g] || "그 외") + " · " + v + " / " + BT_MAX + "돌파";
    if (v === BT_MAX) return td('<b>5</b><span class="pt-done">✓</span>', "pcell pt pt-s4", tip);
    if (!v) return td("0", "pcell bt-zero", tip);
    var pips = "";
    for (var k = 0; k < BT_MAX; k++) pips += '<i class="' + (k < v ? "on" : "") + '"></i>';
    return td("<b>" + v + '</b><span class="pips">' + pips + "</span>", "pcell pt pt-" + (g || "X") + " pt-s" + (v - 1), tip);
  }
  function breakthroughTable(chars) {
    var cols = [{ label: "이름", cls: "l name" }, { label: "직업", cls: "l cls" }];
    POT_SLOTS.forEach(function (s) { cols.push({ label: s[1], cls: "pc" }); });
    cols.push({ label: "합계", cls: "num btsum", title: "착용한 부위의 돌파 합 / 최대" });
    cols.push({ label: "팬던트", cls: "pc pend" });

    var t = el("table", "grid");
    t.appendChild(makeCols(cols));
    var thead = el("thead");
    thead.appendChild(groupRow([
      { span: 2 },
      { span: POT_SLOTS.length + 1, label: "돌파 단계", grp: true },
      { span: 1, label: "강화", grp: true },
    ]));
    thead.appendChild(headerRow(cols));
    t.appendChild(thead);

    var tb = el("tbody");
    chars.forEach(function (c) {
      var tr = el("tr", c.ok === false ? "stale" : "");
      tr.appendChild(nameCell(c));
      tr.appendChild(classCell(c));
      var item = {}, sum = 0, max = 0;
      (c.equipment || []).forEach(function (e) { item[e.slot] = e; });
      POT_SLOTS.forEach(function (sl) {
        var e = item[sl[0]];
        if (e) { sum += Math.min(e.exceed || 0, BT_MAX); max += BT_MAX; }
        tr.appendChild(btCell(e));
      });
      tr.appendChild(td("<b>" + sum + '</b><small class="bt-max"> / ' + max + "</small>", "num btsum"));
      var pd = item.Pendant, g = pd ? POT_G[pd.grade] || "" : "";
      tr.appendChild(pd
        ? td('<span class="pend-' + (g || "X") + '">+' + (pd.enchant || 0) + "</span>", "pcell", pd.name + " · " + (POT_G_KO[g] || "그 외"))
        : td('<span class="soul-off">–</span>', "pcell", "미착용"));
      tb.appendChild(tr);
    });
    t.appendChild(tb);
    return t;
  }

  // ---- 잠재력 (manual.json, 엑셀값) ----
  // 단계 상승 비용: 영웅 [2,4,6,8], 유일 [1,2,3,4] (1→4단계). 남은 비용 = 현재단계 이후 합.
  var POT_STEP = { E: [2, 4, 6, 8], U: [1, 2, 3, 4] };
  function needFor(code, cur) {
    if (!code) return { tier: 0, need: 0 };
    var steps = POT_STEP[code[0]] || POT_STEP.U;
    var tier = Number(code.slice(1)) || 0;
    var lvl = (cur === "" || cur == null || cur === "-") ? NaN : Number(cur);
    if (isNaN(lvl) || lvl >= 4) return { tier: tier, need: 0 };
    var s = 0;
    for (var i = Math.max(0, lvl); i < 4; i++) s += steps[i];
    return { tier: tier, need: s };
  }
  var NEED_TIERS = [3, 4, 5, 6, 7];

  var POT_V_OPTS = [["", "·"], ["-", "없음"], ["0", "0단계"], ["1", "1단계"], ["2", "2단계"], ["3", "3단계"], ["4", "4단계"]];
  function mkSelect(cls, opts, cur, onChange) {
    var s = el("select", cls);
    opts.forEach(function (o) {
      var op = el("option", null, o[1]);
      op.value = o[0];
      if (String(cur) === o[0]) op.selected = true;
      s.appendChild(op);
    });
    s.addEventListener("change", function () { onChange(s.value); });
    return s;
  }

  function potentialTable(chars) {
    var edit = STATE.potEdit;
    var cols = [{ label: "이름", cls: "l name" }, { label: "직업", cls: "l cls" }];
    POT_SLOTS.forEach(function (s) { cols.push({ label: s[1], cls: edit ? "med pc" : "pc" }); });
    NEED_TIERS.forEach(function (n) { cols.push({ label: n + "티어", cls: "pc" }); });

    var t = el("table", "grid" + (edit ? " edit" : ""));
    t.appendChild(makeCols(cols));
    var thead = el("thead");
    thead.appendChild(groupRow([
      { span: 2 },
      { span: POT_SLOTS.length, label: "부위별 잠재력 (숫자 = 티어, 점 = 단계)" + (edit ? " (수정 중)" : ""), grp: true },
      { span: NEED_TIERS.length, label: "티어별 필요 재화", grp: true },
    ]));
    thead.appendChild(headerRow(cols));
    t.appendChild(thead);

    var tb = el("tbody");
    chars.forEach(function (c) {
      var need = { 3: 0, 4: 0, 5: 0, 6: 0, 7: 0 };
      var tr = el("tr", c.ok === false ? "stale" : "");
      tr.appendChild(nameCell(c));
      tr.appendChild(classCell(c));
      POT_SLOTS.forEach(function (sl) {
        var slot = sl[0];
        var pi = potInfo(c, slot);
        if (!pi.g) {
          tr.appendChild(td('<span class="soul-off">' + (pi.v === "-" ? "–" : "·") + "</span>", "pcell", potTitle(pi)));
          return;
        }
        if (edit) {
          var cell = td("", "med pt-edit " + ptClass(pi.g, pi.v) + (pi.old ? " pt-ask" : ""), potTitle(pi));
          var ask = pi.old && pi.v !== "";   // 장비가 바뀐 칸: 같은 단계도 다시 골라 확정할 수 있게
          cell.appendChild(mkSelect("pv", ask ? [["?", pi.v + "단계 ?"]].concat(POT_V_OPTS) : POT_V_OPTS, ask ? "?" : pi.v, function (val) {
            setPot(c.key, slot, val, pi.code); render();
          }));
          if (pi.fixed) cell.appendChild(el("div", "pt-fix", pi.tier + "티어"));
          else cell.appendChild(mkSelect("pt-sel", [["", "티어?"]].concat([1, 2, 3, 4, 5, 6, 7].map(function (n) { return [String(n), n + "티어"]; })),
            pi.tier || "", function (val) {
              setPot(c.key, slot, pi.v, val ? pi.g + val : ""); render();
            }));
          tr.appendChild(cell);
        } else {
          tr.appendChild(td(pi.v === "-" ? '<span class="soul-off">–</span>'
            : "<b>" + (pi.tier || "?") + "</b>" + (potLvl(pi.v) === 4 ? '<span class="pt-done">✓</span>' : "") + (pi.old ? '<b>!</b>' : "") + (potLvl(pi.v) === 4 ? "" : potPips(pi.v)), "pcell " + ptClass(pi.g, pi.v) + (pi.old ? " pt-ask" : ""), potTitle(pi)));
        }
        var r = needFor(pi.code, pi.v);
        if (r.tier && need.hasOwnProperty(r.tier)) need[r.tier] += r.need;
      });
      NEED_TIERS.forEach(function (n) {
        var val = need[n];
        tr.appendChild(td(val ? "<b>" + val + "</b>" : '<span class="soul-off">·</span>', "pcell"));
      });
      tb.appendChild(tr);
    });
    t.appendChild(tb);
    return t;
  }

  // ---- 영혼각인 (방어구 subStats, 수동 갱신 arcana.json) ----
  // 부위별 추적 각인 구분 (7명 실제 데이터 기준 고정 라인)
  var SOUL_GRID = [
    { slot: "Helmet", ko: "투구", stats: ["공증", "강타"] },
    { slot: "Shoulder", ko: "견갑", stats: ["공증", "치피증"] },
    { slot: "Torso", ko: "상의", stats: ["피증", "강타"] },
    { slot: "Pants", ko: "하의", stats: ["공증", "완벽", "피내"] },
    { slot: "Gloves", ko: "장갑", stats: ["전속", "완벽"] },
    { slot: "Boots", ko: "신발", stats: ["이속", "완벽"] },
    { slot: "Cape", ko: "망토", stats: ["공증", "강타", "완벽"] },
    { slot: "Necklace", ko: "목걸이", stats: ["공증"] },
    { slot: "Earring1", ko: "귀1", stats: ["완벽"] },
    { slot: "Earring2", ko: "귀2", stats: ["완벽"] },
  ];
  var SOUL_FULL = {
    "공증": "공격력 증가", "강타": "강타", "피증": "피해 증폭",
    "치피증": "치명타 피해 증폭", "피내": "피해 내성",
    "전속": "전투 속도", "이속": "이동 속도", "완벽": "완벽",
  };

  function soulTable(chars) {
    var flat = [];
    SOUL_GRID.forEach(function (g) { g.stats.forEach(function (ab) { flat.push([g.slot, g.ko, ab]); }); });

    var cols = [{ label: "이름", cls: "l name" }, { label: "직업", cls: "l cls" }];
    flat.forEach(function (p) { cols.push({ label: p[2], cls: "chk", title: p[1] + " · " + (SOUL_FULL[p[2]] || p[2]) }); });

    var t = el("table", "grid");
    t.appendChild(makeCols(cols));
    var thead = el("thead");
    var specs = [{ span: 2 }];
    SOUL_GRID.forEach(function (grp) { specs.push({ span: grp.stats.length, label: grp.ko, grp: true }); });
    thead.appendChild(groupRow(specs));
    thead.appendChild(headerRow(cols));
    t.appendChild(thead);

    var tb = el("tbody");
    chars.forEach(function (c) {
      var det = STATE.arcana[c.key];
      var bySlot = {}, gradeSlot = {};
      ((det && det.soul) || []).forEach(function (s) {
        bySlot[s.slot] = (s.subStats || []).map(function (x) { return x.name; });
        gradeSlot[s.slot] = s.grade;
      });
      var gm = gradeBySlot(c);
      var tr = el("tr", c.ok === false ? "stale" : "");
      tr.appendChild(nameCell(c));
      tr.appendChild(classCell(c));
      flat.forEach(function (p) {
        var names = bySlot[p[0]];
        if (!names) { tr.appendChild(td('<span class="soul-off">·</span>', "chk soul")); return; }
        var gc = gcol(gradeSlot[p[0]] || gm[p[0]]);
        var on = names.indexOf(SOUL_FULL[p[2]] || p[2]) >= 0;
        tr.appendChild(td(on ? "O" : '<span class="soul-off">·</span>',
          "chk soul " + gc + (on ? " on" : ""), p[1] + " · " + (SOUL_FULL[p[2]] || p[2])));
      });
      tb.appendChild(tr);
    });
    t.appendChild(tb);
    return t;
  }

  // ---- 날개 (manual.json + Firebase 수정값) ----
  var WING_OPTS = [["", "·"]];
  for (var _w = 0; _w <= 10; _w++) WING_OPTS.push(["" + _w, "" + _w]);
  function wingGradeCls(g) {
    return { "유일": "gcol-unique", "전승": "wg-legend", "희귀": "wg-rare" }[g] || "gcol-other";
  }
  // 등급 내림차순 (같은 등급은 엑셀 순서 유지)
  var WING_RANK = { "유일": 0, "전승": 1, "희귀": 2, "일반": 3 };
  function sortedWings() {
    return STATE.wings.map(function (w, i) { return { w: w, i: i }; }).sort(function (a, b) {
      var ra = WING_RANK[a.w.grade], rb = WING_RANK[b.w.grade];
      return (ra == null ? 9 : ra) - (rb == null ? 9 : rb) || a.i - b.i;
    }).map(function (x) { return x.w; });
  }
  function wingTable(chars) {
    var edit = STATE.wingEdit;
    var cols = [{ label: "#", cls: "wno" }, { label: "등급", cls: "chk" }, { label: "날개", cls: "l wname" }, { label: "강화효과", cls: "l weff" }];
    chars.forEach(function (c) { cols.push({ label: c.label || c.profile.name, cls: "sm" }); });
    cols.push({ label: "획득처", cls: "l wsrc" });

    var t = el("table", "grid" + (edit ? " edit" : ""));
    t.appendChild(makeCols(cols));
    var thead = el("thead");
    thead.appendChild(groupRow([{ span: 4 },
      { span: chars.length, label: "캐릭터별 강화 수치" + (edit ? " (수정 중)" : ""), grp: true }, { span: 1 }]));
    thead.appendChild(headerRow(cols));
    t.appendChild(thead);

    var tb = el("tbody");
    var sum = el("tr", "wing-sum");
    sum.appendChild(td("", "wno"));
    sum.appendChild(td("", "chk"));
    sum.appendChild(td("날개 템렙 합", "l"));
    sum.appendChild(td("", "l"));
    chars.forEach(function (c) { sum.appendChild(td("<b>" + N(wingTotal(c)) + "</b>", "num sm")); });
    sum.appendChild(td("", "l"));
    tb.appendChild(sum);

    var max = el("tr", "wing-sum");
    max.appendChild(td("", "wno"));
    max.appendChild(td("", "chk"));
    max.appendChild(td("유일 10강 개수", "l"));
    max.appendChild(td("", "l"));
    chars.forEach(function (c) {
      var n = STATE.wings.filter(function (w) { return w.grade === "유일" && getWing(c, w.name) === 10; }).length;
      max.appendChild(td("<b>" + n + "</b>", "num sm"));
    });
    max.appendChild(td("", "l"));
    tb.appendChild(max);

    sortedWings().forEach(function (w, i) {
      var tr = el("tr");
      tr.appendChild(td(String(i + 1), "wno"));
      tr.appendChild(td(esc(w.grade), "chk " + wingGradeCls(w.grade)));
      tr.appendChild(td(esc(w.name), "l", w.name));
      tr.appendChild(td(esc(w.effect || ""), "l weff", w.effect || ""));
      chars.forEach(function (c) {
        var v = getWing(c, w.name);
        if (edit) {
          var cell = td("", "sm pt-edit");
          cell.appendChild(mkSelect("wg-sel", WING_OPTS, v == null ? "" : String(v), function (val) {
            setWing(c.key, w.name, val); render();
          }));
          tr.appendChild(cell);
        } else {
          tr.appendChild(td(v == null ? '<span class="soul-off">·</span>' : String(v),
            "num sm" + (v === 10 ? " wg-max" : "")));
        }
      });
      tr.appendChild(td(esc(w.source || ""), "l weff wsrc", w.source || ""));
      tb.appendChild(tr);
    });
    t.appendChild(tb);
    return t;
  }

  /* =====================================================================
     카드 뷰 — 캐릭터 선택형
     ===================================================================== */
  function renderCardView(chars) {
    var box = el("div", "cardview");

    var picker = el("div", "picker");
    chars.forEach(function (c) {
      var b = el("button", c.key === STATE.sel ? "active" : "", esc(c.label || c.profile.name) +
        (c.ok === false ? ' <span class="badge-fail">!</span>' : ""));
      b.addEventListener("click", function () { STATE.sel = c.key; lsSet("aion2.sel", c.key); render(); });
      picker.appendChild(b);
    });
    box.appendChild(picker);

    var c = chars.filter(function (x) { return x.key === STATE.sel; })[0] || chars[0];

    var sub = el("div", "subtabs card-subtabs");
    [["gear", "장비"], ["arcana", "아르카나"]].forEach(function (t) {
      var b = el("button", STATE.cardTab === t[0] ? "active" : "", esc(t[1]));
      b.addEventListener("click", function () { STATE.cardTab = t[0]; lsSet("aion2.cardtab", t[0]); render(); });
      sub.appendChild(b);
    });
    box.appendChild(sub);

    var body = el("div", "card-body" + (STATE.cardTab === "arcana" ? " arcana-mode" : ""));
    body.innerHTML = STATE.cardTab === "arcana" ? cardArcanaTab(c) : cardGearTab(c);
    box.appendChild(body);
    requestAnimationFrame(function () {
      Array.prototype.forEach.call(body.querySelectorAll(".bar > i"), function (i) { i.style.width = i.getAttribute("data-w") + "%"; });
    });
    return box;
  }

  // 방어구 구획: 방어구 7부위 → 허리띠 → 아뮬렛 → 팬던트 → 룬1 → 룬2 순
  var CARD_ARMOR_ORDER = ["Helmet", "Shoulder", "Torso", "Pants", "Gloves", "Boots", "Cape",
    "Belt", "Amulet", "Pendant", "Rune1", "Rune2"];
  var CARD_ARMOR = {};
  CARD_ARMOR_ORDER.forEach(function (s) { CARD_ARMOR[s] = 1; });

  function cheadHtml(c) {
    var p = c.profile || {};
    return '<div class="chead">' +
      '<div class="c-name">' + esc(p.name || c.label) + subLabel(c, p.name) + "</div>" +
      '<div class="c-tags">' +
        tag(p.className) + tag(p.raceName) + (p.guildName ? tag(p.guildName) : "") +
        wingTag(c) +
        (c.ok === false ? '<span class="badge-fail">수집실패</span>' : "") +
      "</div>" +
      '<a class="c-link" href="' + esc(c.officialUrl) + '" target="_blank" rel="noopener">공식 페이지 ↗</a>' +
      "</div>";
  }

  function potLegendHtml() {
    return '<span class="pot-legend">' + ["E", "U"].map(function (g) {
      return '<span class="pl-row"><b>' + POT_G_KO[g] + "</b>" + [0, 1, 2, 3, 4].map(function (n) {
        return '<span class="' + ptClass(g, String(n)) + '">' + (n === 4 ? "✓ 완료" : n + "단계") + "</span>";
      }).join("") + "</span>";
    }).join("") + "</span>";
  }

  function gearRowHtml(c, e) {
    var pp = potInfo(c, e.slot);
    var potBadge = "";
    if (pp.v === "-") {
      potBadge = '<span class="g-pot g-pot-none">잠재 -</span>';
    } else if (pp.v !== "") {
      potBadge = '<span class="g-pot ' + ptClass(pp.g, pp.v) + '" title="' + esc(potTitle(pp)) + '">' +
        (pp.tier ? pp.tier + "티어 " : "잠재 ") + esc(pp.v) + "단계</span>";
    }
    return '<div class="gear ' + gradeCls(e.grade) + '">' +
      '<div class="g-ic">' + (e.icon ? '<img loading="lazy" alt="" src="' + esc(e.icon) + '">' : "") + "</div>" +
      '<div class="g-main">' +
        '<div class="g-slot">' + esc(String(e.slotKo || e.slot).replace("Seal", "인장")) + "</div>" +
        '<div class="g-name">' + esc(e.name || "–") + "</div>" +
      "</div>" +
      '<div class="g-nums">' +
        '<span class="g-en">+' + (e.enchant || 0) + "</span>" +
        (e.exceed ? '<span class="g-ex">' + e.exceed + "돌파</span>" : "") +
        potBadge +
      "</div>" +
      "</div>";
  }

  // ---- 카드: 장비 탭 ----
  function cardGearTab(c) {
    var p = c.profile || {}, ex = c.exceed || {}, d = c.daevanion || {}, dl = c.delta || {};
    function kpiCells(rows) {
      return rows.map(function (r) {
        return '<div class="kpi"><div class="k">' + esc(r[0]) + '</div><div class="v">' + r[1] + (r[2] || "") + "</div></div>";
      }).join("");
    }
    var kpisTop = kpiCells([
      ["아이템 레벨", N(p.itemLevel), deltaHtml(dl.itemLevel)],
      ["전투력", N(p.combatPower) + ' <small>(' + K(p.combatPower) + "k)</small>", deltaHtml(dl.combatPower, { k: true })],
      ["데바니온(기본)", N(daevSum(d, DAEV_BASIC).open) + ' <small>포인트 · 유스 ' + N(d.yustiel) + "노드</small>", deltaHtml(dl.daevanionBasicPoint)],
    ]);
    var kpisBt = kpiCells([
      ["무기 + 가더 돌파", N(ex.weapon.total), deltaHtml(dl.weaponExceed)],
      ["방어구 돌파", N(ex.armor.total), deltaHtml(dl.armorExceed)],
      ["악세서리 돌파", N(ex.accessory.total), deltaHtml(dl.accessoryExceed)],
    ]);

    var gearAll = (c.equipment || []).filter(function (e) { return !e.isArcana; });
    var bySlot = {};
    gearAll.forEach(function (e) { bySlot[e.slot] = e; });
    var armor = CARD_ARMOR_ORDER.map(function (s) { return bySlot[s]; }).filter(Boolean);
    var wacc = gearAll.filter(function (e) { return !CARD_ARMOR[e.slot]; });
    var waHtml = wacc.map(function (e) { return gearRowHtml(c, e); }).join("");
    var arHtml = armor.map(function (e) { return gearRowHtml(c, e); }).join("");

    var stigs = c.stigmaAll || c.stigma || [];   // stigmaAll 은 2026-12-30 부터 수집
    var stigmaChips = stigs.map(function (s) {
      return '<span class="stig' + (!s.level ? " off" : s.level >= STIGMA_MAX ? " maxed" : "") + '">' + esc(s.name) + " <b>" + N(s.level || 0) + "</b></span>";
    }).join("");

    var boards = (d.boards || []).map(function (b) {
      var basic = DAEV_BASIC.indexOf(b.name) >= 0;
      var pt = basic && b.totalPoint;   // 기본 보드는 포인트, 나머지는 노드 수
      var pct = pt ? Math.round((b.openPoint / b.totalPoint) * 100) : b.totalNodeCount ? Math.round((b.openNodeCount / b.totalNodeCount) * 100) : (b.openPercent || 0);
      return '<div class="drow' + (basic ? " basic" : "") + '" title="노드 ' + N(b.openNodeCount) + " / " + N(b.totalNodeCount) + '">' +
        '<span class="dn">' + esc(b.name) + (basic ? ' <em>기본</em>' : "") + "</span>" +
        '<span class="bar"><i data-w="' + pct + '" style="width:0%"></i></span>' +
        '<span class="dc">' + (pt ? N(b.openPoint) + " / " + N(b.totalPoint) + "P" : N(b.openNodeCount) + " / " + N(b.totalNodeCount)) + "</span>" +
        "</div>";
    }).join("");

    return (
      '<section class="cbox">' + cheadHtml(c) +
        '<div class="kpis">' + kpisTop + "</div>" +
        '<div class="kpis-label">분야별 돌파</div>' +
        '<div class="kpis bt">' + kpisBt + "</div>" +
        (dl && dl.sinceDate ? '<div class="since">▲▼ ' + esc(dl.sinceDate) + " 대비 증감</div>" : "") +
      "</section>" +

      '<section class="cbox">' +
        "<h3>무기 · 가더 · 악세서리 <span class=\"cnt\">" + wacc.length + "</span></h3>" +
        '<div class="gear-list">' + (waHtml || '<p class="muted">–</p>') + "</div>" +
      "</section>" +

      '<section class="cbox">' +
        "<h3>방어구 <span class=\"cnt\">" + armor.length + "</span></h3>" +
        '<div class="gear-list">' + (arHtml || '<p class="muted">–</p>') + "</div>" +
      "</section>" +

      '<div class="cbox-stack">' +
        '<section class="cbox">' +
          "<h3>데바니온 <span class=\"cnt\">" + d.openedBoards + " / " + d.totalBoards + "</span> " +
          "<small>기본은 포인트(P), 나머지는 노드 수</small></h3>" +
          '<div class="daev">' + boards + "</div>" +
        "</section>" +
        (stigmaChips
          ? '<section class="cbox"><h3>스티그마 <span class="cnt">' + stigs.length + '</span></h3><div class="stig-list">' + stigmaChips + "</div></section>"
          : "") +
      "</div>" +

      '<section class="cbox">' +
        "<h3>잠재력 <small>장비 칸 배지 색 = 등급, 남은 단계가 많을수록 진함</small></h3>" +
        potLegendHtml() +
      "</section>"
    );
  }

  // ---- 카드: 아르카나 탭 ----
  function cardArcanaTab(c) {
    var arc = c.arcana || [];
    var arcEnchTotal = arc.reduce(function (s, a) { return s + (a.enchant || 0); }, 0);
    var det = STATE.arcana[c.key];
    var detBySlot = {};
    ((det && det.arcana) || []).forEach(function (a) { detBySlot[a.slot] = a; });

    var arcHtml = arc.map(function (a) {
      var dd = detBySlot[a.slot];
      var head = '<div class="a-head">' +
        '<div class="a-ic">' + (a.icon ? '<img loading="lazy" alt="" src="' + esc(a.icon) + '">' : "") + "</div>" +
        '<div class="a-name">' + esc(a.name || a.slotKo) +
          (dd && dd.category ? ' <span class="a-cat">' + esc(dd.category) + "</span>" : "") + "</div>" +
        '<div class="a-en">+' + (a.enchant || 0) + (dd && dd.maxEnchant ? " <small>/ " + dd.maxEnchant + "</small>" : "") + "</div>" +
        "</div>";
      var body = "";
      if (dd) {
        var ms = (dd.mainStats || []).map(function (s) {
          return '<div class="a-stat">' + esc(s.name) + " <b>" + esc(s.value) + "</b>" +
            (s.extra && s.extra !== "0" ? ' <span class="a-extra">(+' + esc(s.extra) + ")</span>" : "") + "</div>";
        }).join("");
        var sk = (dd.subSkills || []).map(function (s) {
          return '<div class="a-skill">' + (s.icon ? '<img alt="" src="' + esc(s.icon) + '">' : "") +
            "<span>" + esc(s.name) + "</span> <b>Lv." + N(s.level) + "</b></div>";
        }).join("");
        body = '<div class="a-detail"><div class="a-stats">' + ms + "</div>" +
          (sk ? '<div class="a-skills">' + sk + "</div>" : "") + "</div>";
      }
      return '<div class="arc ' + gradeCls(a.grade) + (dd ? " has-detail" : "") + '">' + head + body + "</div>";
    }).join("");

    var arcMeta = det && det.updatedAt
      ? '<span class="arc-upd">상세 수집 ' + esc(fmtDateTime(det.updatedAt)) + " (" + esc(timeAgo(det.updatedAt)) + ")</span>"
      : '<span class="arc-upd">상세 미수집 — [상세 갱신] 을 눌러 한 번 수집하세요</span>';

    return (
      '<section class="cbox">' + cheadHtml(c) + "</section>" +
      '<section class="cbox">' +
        '<div class="arc-top">' +
          "<h3>아르카나 <span class=\"cnt\">" + arc.length + "</span> <small>강화 합계 +" + arcEnchTotal + "</small></h3>" +
          '<a class="refresh-btn" href="' + esc(actionsUrl("arcana.yml")) + '" target="_blank" rel="noopener">상세 갱신 ↗</a>' +
        "</div>" +
        '<div class="arc-meta">' + arcMeta + "</div>" +
        '<div class="arc-list grid6">' + (arcHtml || '<p class="muted">착용한 아르카나가 없습니다.</p>') + "</div>" +
      "</section>" +
      skillMatrixSection(det, c.skills || {})
    );
  }

  var SKILL_SRC = ["성배", "양피지", "나침반", "종", "거울", "천칭"];
  // 스킬명 매칭용 정규화 (공백/구두점 차이 흡수)
  function skKey(s) { return String(s || "").replace(/[\s:·]/g, ""); }
  function skillMatrixSection(det, skillTotals) {
    if (!det || !(det.arcana || []).length) return "";
    var totByKey = {};
    Object.keys(skillTotals || {}).forEach(function (n) { totByKey[skKey(n)] = skillTotals[n]; });

    var bySrc = {};
    SKILL_SRC.forEach(function (s) { bySrc[s] = {}; });
    (det.arcana || []).forEach(function (a) {
      if (bySrc[a.category]) (a.subSkills || []).forEach(function (s) { bySrc[a.category][s.name] = s.level || 0; });
    });
    var eqSk = det.equipSkills || {};
    var names = {};
    SKILL_SRC.forEach(function (s) { Object.keys(bySrc[s]).forEach(function (n) { names[n] = 1; }); });
    Object.keys(eqSk).forEach(function (n) { names[n] = 1; });
    var rows = Object.keys(names).map(function (n) {
      var vals = SKILL_SRC.map(function (s) { return bySrc[s][n] || 0; });
      var eq = eqSk[n] || 0;
      var lvl = totByKey[skKey(n)];
      var active = !!(bySrc["양피지"][n] || bySrc["나침반"][n]);
      return {
        name: n, vals: vals, eq: eq, active: active,
        total: vals.reduce(function (a, b) { return a + b; }, 0) + eq,
        lvl: (lvl == null ? null : lvl),
        hi: active && lvl != null && lvl >= 20,
      };
    }).sort(function (a, b) {
      return (b.active - a.active) || (b.lvl || 0) - (a.lvl || 0) || b.total - a.total || a.name.localeCompare(b.name, "ko");
    });
    if (!rows.length) return "";

    var colSpan = 1 + SKILL_SRC.length + 3;
    var head = "<tr><th>스킬</th>" + SKILL_SRC.map(function (s) { return "<th>" + esc(s) + "</th>"; }).join("") +
      "<th>장비</th><th>합계</th><th>총 레벨</th></tr>";
    function grpRow(label) {
      return '<tr class="skill-grp"><td colspan="' + colSpan + '">' + label + "</td></tr>";
    }
    var body = "", prevActive = null;
    rows.forEach(function (r) {
      if (r.active !== prevActive) {
        body += grpRow(r.active ? "액티브 (양피지 · 나침반)" : "패시브 (종 · 거울 등)");
        prevActive = r.active;
      }
      var cells = r.vals.map(function (v) { return '<td class="' + (v ? "" : "z") + '">' + (v || "·") + "</td>"; }).join("");
      body += "<tr><td>" + esc(r.name) + "</td>" + cells +
        '<td class="' + (r.eq ? "" : "z") + '">' + (r.eq || "·") + "</td>" +
        '<td class="tot">' + r.total + "</td>" +
        '<td class="lvl' + (r.hi ? " skill-hi" : "") + '">' + (r.lvl == null ? "·" : r.lvl) + "</td></tr>";
    });

    return '<section class="cbox">' +
      "<h3>아르카나 스킬 현황 <small>종·거울 포함 · 장비=장착장비 영혼각인 스킬 합계 · 총 레벨=공식 스킬 레벨</small></h3>" +
      '<div style="overflow-x:auto"><table class="skill-mat"><thead>' + head + "</thead><tbody>" + body + "</tbody></table></div>" +
      '<p class="muted" style="margin:6px 0 0;font-size:11px">액티브(양피지·나침반) 스킬이 20 이상이면 <b style="color:#2f6ef0">파란색</b>. 종·거울(패시브)은 검정색.</p>' +
      "</section>";
  }

  /* =====================================================================
     시뮬 뷰 — 아이템레벨 시뮬레이터
     템렙 = Σ(기본레벨 + 강화 + 돌파×5 + 마석 + 신석) + 데바니온 노드 + 날개 강화 합 (+ 보정)
     마석/데바니온: 흰1 · 초록2 · 파랑3 · 노랑4 / 신석: 초록1 · 파랑2
     API 등급명: Common=흰 · Rare=초록 · Legend(전승)=파랑 · Unique(유일)=노랑
     상세(기본레벨·마석·노드 등급)는 ilv.json (수동 갱신), 단계 목록은 tiers.json (인벤 DB) + 착용템.
     ===================================================================== */
  var ILV_W = { Common: 1, Rare: 2, Legend: 3, Unique: 4 };
  var GOD_W = { Rare: 1, Legend: 2 };
  var STONE_MID = 2.5; // 시뮬에서 새로 바꾼 아이템의 마석 1줄 = 중간값
  var GRADE_KO = { Epic: "영웅", Unique: "유일", Legend: "전승", Rare: "희귀", Special: "특별", Common: "일반" };
  var SIM_SLOT_KO = { Amulet: "아뮬렛", Seal1: "인장1", Seal2: "인장2" };
  // 등급별 강화/돌파 상한 기본값 (착용템 실측값이 있으면 그걸 우선)
  var EN_DEFAULT = {
    gear: { Epic: [20, 5], Unique: [15, 5], Legend: [15, 5], Rare: [10, 0] },
    belt: { Epic: [10, 0], Unique: [10, 0], Legend: [10, 0], Rare: [10, 0] },
    pendant: { Unique: [20, 0], Legend: [15, 0], Rare: [10, 0] },
    rune: { Special: [10, 0] },
    arcana: { Unique: [5, 0], Epic: [5, 0] },
  };

  function stoneSum(e) { return (e.stones || []).reduce(function (s, g) { return s + (ILV_W[g] || 0); }, 0); }
  function godSum(e) { return (e.godStones || []).reduce(function (s, g) { return s + (GOD_W[g] || 0); }, 0); }
  function itemIlv(e) {
    return (e.baseLevel || 0) + (e.enchant || 0) + 5 * (e.exceed || 0) + stoneSum(e) + godSum(e);
  }
  // 현재 장비(all.json, 매일) + 상세(ilv.json). 상세 수집 이후 아이템이 바뀐 슬롯은 stale.
  function ilvEquip(c) {
    var det = (STATE.ilv[c.key] || {}).items || {};
    return (c.equipment || []).map(function (e) {
      var d = det[e.slot];
      var x = {};
      for (var k in e) x[k] = e[k];
      if (d && d.name === e.name) {
        ["baseLevel", "maxEnchant", "maxExceed", "stones", "stoneSlots", "godStones"].forEach(function (k) { x[k] = d[k]; });
      } else {
        x.stale = true; x.baseLevel = null; x.stones = []; x.godStones = [];
      }
      return x;
    });
  }
  function daevIlv(c) {
    var det = STATE.ilv[c.key];
    if (!det || !det.nodeGrades) return null;
    var g = det.nodeGrades;
    var v = Object.keys(g).reduce(function (s, k) { return s + (ILV_W[k] || 0) * g[k]; }, 0);
    // 상세 수집 이후 새로 연 노드는 흰색(+1)으로 가정
    var extra = ((c.daevanion || {}).openNodeTotal || 0) - (det.openNodeTotal || 0);
    return { value: v + Math.max(0, extra), extra: extra };
  }
  function calcIlv(c, eq) {
    var dv = daevIlv(c);
    var r = { equip: 0, stones: 0, god: 0, daev: dv ? dv.value : 0, daevExtra: dv ? dv.extra : 0, wing: wingTotal(c) };
    eq.forEach(function (e) {
      r.equip += (e.baseLevel || 0) + (e.enchant || 0) + 5 * (e.exceed || 0);
      r.stones += stoneSum(e);
      r.god += godSum(e);
    });
    r.total = r.equip + r.stones + r.god + r.daev + r.wing;
    return r;
  }

  // 단계 그룹: 무기(무기·가더) / 방어구 / 악세(목귀반팔) / 브로치·인장 / 허리띠·아뮬렛 / 펜던트 / 룬 / 아르카나
  function simFamily(slot) {
    if (slot === "MainHand" || slot === "SubHand") return "weapon";
    if (/^(Helmet|Shoulder|Torso|Pants|Gloves|Boots|Cape)$/.test(slot)) return "armor";
    if (/^(Brooch|Seal)/.test(slot)) return "brooch";
    if (/^Arcana/.test(slot)) return "arcana";
    if (/^Rune/.test(slot)) return "rune";
    if (slot === "Belt" || slot === "Amulet") return "belt";
    if (slot === "Pendant") return "pendant";
    return "acc";
  }
  function enFamily(fam) { return EN_DEFAULT[fam] ? fam : "gear"; }
  function tierPrefix(name) {
    var n = String(name || ""), i = n.lastIndexOf("의 ");
    return i > 0 ? n.slice(0, i) : n;
  }
  function tierKey(lv, grade) { return lv + "|" + grade; }
  var TIER_CACHE = null;
  function simTiers(chars) {
    if (TIER_CACHE && TIER_CACHE.src === STATE.data) return TIER_CACHE.t;
    var t = {};
    function add(fam, lv, grade, name, o) {
      var f = t[fam] || (t[fam] = {}), k = tierKey(lv, grade);
      var x = f[k] || (f[k] = { key: k, level: lv, grade: grade, names: {}, maxEnchant: 0, maxExceed: 0, stoneSlots: 0, seen: false });
      if (name) x.names[name] = 1;
      if (o.seen) {
        x.seen = true;
        x.maxEnchant = Math.max(x.maxEnchant, o.maxEnchant || 0);
        x.maxExceed = Math.max(x.maxExceed, o.maxExceed || 0);
      }
      x.stoneSlots = Math.max(x.stoneSlots, o.stoneSlots || 0);
    }
    Object.keys(STATE.tiers || {}).forEach(function (fam) {
      (STATE.tiers[fam] || []).forEach(function (r) {
        (r.names || []).forEach(function (n) { add(fam, r.level, r.grade, n, { stoneSlots: r.stoneSlots }); });
      });
    });
    chars.forEach(function (c) {
      ilvEquip(c).forEach(function (e) {
        if (e.baseLevel == null) return;
        add(simFamily(e.slot), e.baseLevel, e.grade, tierPrefix(e.name), {
          seen: true, maxEnchant: e.maxEnchant, maxExceed: e.maxExceed,
          stoneSlots: e.stoneSlots || (e.stones || []).length });
      });
    });
    Object.keys(t).forEach(function (fam) {
      t[fam] = Object.keys(t[fam]).map(function (k) {
        var x = t[fam][k];
        if (!x.seen) {
          var d = (EN_DEFAULT[enFamily(fam)] || {})[x.grade] || [0, 0];
          x.maxEnchant = d[0]; x.maxExceed = d[1];
        }
        return x;
      }).sort(function (a, b) { return b.level - a.level || String(a.grade).localeCompare(String(b.grade)); });
    });
    TIER_CACHE = { src: STATE.data, t: t };
    return t;
  }
  function tierLabel(x) {
    var names = Object.keys(x.names);
    return x.level + " · " + (GRADE_KO[x.grade] || x.grade) + " · " +
      names.slice(0, 4).join("/") + (names.length > 4 ? " 외" + (names.length - 4) : "");
  }

  // 강화/돌파 예상 비용: 단계별 기댓값 [키나, 재료1, 재료2] 을 구간만큼 합산.
  // 강화 = (등급, 아이템 레벨) 별 / 돌파 = 등급별 (브로치·인장은 따로). 부위 종류는 무관.
  function addCost(acc, tbl, from, to) {
    if (!tbl || !(to > from)) return !!tbl || !(to > from);
    for (var i = from; i < to && i < tbl.stages.length; i++) {
      var st = tbl.stages[i];
      acc.kinah += st[0];
      if (st[1]) acc.mats[tbl.mat1] = (acc.mats[tbl.mat1] || 0) + st[1];
      if (st[2] && tbl.mat2 && tbl.mat2 !== "-") acc.mats[tbl.mat2] = (acc.mats[tbl.mat2] || 0) + st[2];
    }
    return true;
  }
  function slotCost(fam, grade, level, en0, en1, ex0, ex1) {
    var acc = { kinah: 0, mats: {}, known: true };
    var enh = (STATE.enh.enhance || {})[grade + "|" + level];
    var bt = (STATE.enh.breakthrough || {})[grade + (fam === "brooch" ? "|brooch" : "")];
    acc.known = addCost(acc, enh, en0, en1) && addCost(acc, bt, ex0, ex1);
    return acc;
  }
  function man(n) { // 키나 → 만 단위
    var v = Math.round(n / 1000) / 10;
    return v >= 1 ? v.toLocaleString("ko-KR") + "만" : Math.round(n).toLocaleString("ko-KR");
  }
  function matsHtml(m) {
    return Object.keys(m).map(function (k) {
      return esc(k.replace(/\s*\(([^)]+)\)/, "($1)")) + " " + (Math.round(m[k] * 10) / 10).toLocaleString("ko-KR");
    }).join(" · ");
  }

  // 시뮬 입력값 (브라우저 저장, 캐릭터별)
  function simLsKey(charKey) { return "aion2.sim." + charKey; }
  function getSim(charKey) {
    try { return JSON.parse(lsGet(simLsKey(charKey)) || "{}"); } catch (e) { return {}; }
  }
  function saveSim(charKey, s) { lsSet(simLsKey(charKey), JSON.stringify(s)); }

  function simInput(val, min, max, onChange) {
    var i = el("input", "sim-inp");
    i.type = "number"; i.value = val; i.min = min; if (max != null) i.max = max;
    i.addEventListener("change", function () {
      var v = Number(i.value);
      if (isNaN(v)) v = 0;
      if (v < min) v = min;
      if (max != null && v > max) v = max;
      onChange(v);
    });
    return i;
  }

  function simRefreshBar(c) {
    var det = STATE.ilv[c.key];
    var bar = el("div", "detail-bar");
    bar.innerHTML =
      '<a class="refresh-btn" href="' + esc(actionsUrl("ilv.yml")) + '" target="_blank" rel="noopener">' +
        esc(c.label) + " 상세 갱신 ↗</a>" +
      '<span class="arc-upd">' + (det && det.updatedAt
        ? "상세 수집 " + esc(fmtDateTime(det.updatedAt)) + " (" + esc(timeAgo(det.updatedAt)) + ")"
        : "상세 미수집") +
      " · Actions 에서 Run workflow → 캐릭터 <b>" + esc(c.label) + "</b> 선택 → 실행 (1~2분 뒤 새로고침)</span>";
    return bar;
  }

  function renderSimView(chars) {
    var box = el("div", "simview");
    var picker = el("div", "picker");
    chars.forEach(function (c) {
      var b = el("button", c.key === STATE.sel ? "active" : "", esc(c.label || c.profile.name));
      b.addEventListener("click", function () { STATE.sel = c.key; lsSet("aion2.sel", c.key); render(); });
      picker.appendChild(b);
    });
    box.appendChild(picker);

    var c = chars.filter(function (x) { return x.key === STATE.sel; })[0] || chars[0];
    if (!STATE.ilv[c.key]) {
      var emp = el("section", "cbox");
      emp.innerHTML = cheadHtml(c) + '<p class="muted">이 캐릭터는 시뮬 상세(아이템 기본레벨·마석·데바니온 노드)가 아직 없습니다. 아래 버튼으로 한 번 받아주세요.</p>';
      emp.appendChild(simRefreshBar(c));
      box.appendChild(emp);
      return box;
    }

    var tiers = simTiers(chars);
    var eqAll = ilvEquip(c);
    var staleN = eqAll.filter(function (e) { return e.stale; }).length;
    var sim = getSim(c.key);
    sim.slots = sim.slots || {};
    var cur = calcIlv(c, eqAll);
    var actual = c.profile.itemLevel;

    var simEquip = 0, simStones = 0, simGod = 0, estTotal = 0;
    var costSum = { kinah: 0, mats: {}, unknown: 0 };
    var rows = eqAll.map(function (e) {
      var fam = simFamily(e.slot);
      var list = tiers[fam] || [];
      // 상세 없는(바뀐) 아이템은 이름 접두어로 단계 추정
      var guess = e.stale ? list.filter(function (x) { return x.grade === e.grade && x.names[tierPrefix(e.name)]; })[0] : null;
      var curKey = e.stale ? (guess ? guess.key : "") : tierKey(e.baseLevel, e.grade);
      var s = sim.slots[e.slot] || {};
      var k = s.k || curKey;
      var tier = list.filter(function (x) { return x.key === k; })[0];
      var same = k === curKey && !e.stale;
      var maxEn = (same ? e.maxEnchant : tier && tier.maxEnchant) || e.maxEnchant || 20;
      var maxEx = (same ? e.maxExceed : tier && tier.maxExceed) || 0;
      var lv = same ? e.baseLevel : tier ? tier.level : 0;
      var en = Math.min(s.en != null ? s.en : (e.enchant || 0), maxEn);
      var ex = Math.min(s.ex != null ? s.ex : (e.exceed || 0), maxEx);
      if (ex > 0) en = maxEn; // 돌파는 최대 강화 이후
      var lines = same ? null : (tier ? (tier.stoneSlots || { Epic: 5, Unique: 4 }[tier.grade] || 0) : 0);
      var st = same ? stoneSum(e) : lines * STONE_MID;
      var god = godSum(e);
      var val = (lv || 0) + en + 5 * ex + st + god;
      // 시뮬 미변경 기준값 (상세 없는 슬롯은 추정 단계 기준)
      var def = !e.stale ? itemIlv(e) : guess ? guess.level + (e.enchant || 0) + 5 * (e.exceed || 0) +
        (guess.stoneSlots || { Epic: 5, Unique: 4 }[guess.grade] || 0) * STONE_MID + god : 0;
      estTotal += def;
      // 예상 비용: 같은 단계면 현재 강화/돌파 → 목표, 단계 변경이면 새 아이템(0) → 목표
      var g0 = same ? e.grade : (tier ? tier.grade : e.grade);
      var cost = slotCost(fam, g0, lv, same ? (e.enchant || 0) : 0, en, same ? (e.exceed || 0) : 0, ex);
      costSum.kinah += cost.kinah;
      Object.keys(cost.mats).forEach(function (k) { costSum.mats[k] = (costSum.mats[k] || 0) + cost.mats[k]; });
      if (!cost.known) costSum.unknown++;
      simEquip += (lv || 0) + en + 5 * ex; simStones += st; simGod += god;
      return { e: e, fam: fam, k: k, tier: tier, same: same, lv: lv, en: en, ex: ex,
        maxEn: maxEn, maxEx: maxEx, st: st, lines: lines, val: val,
        cur: def, cost: cost, changed: k !== curKey || en !== (e.enchant || 0) || ex !== (e.exceed || 0) };
    });

    var simDaev = sim.daev != null ? sim.daev : cur.daev;
    var simWing = sim.wing != null ? sim.wing : cur.wing;
    var simTotal = simEquip + simStones + simGod + simDaev + simWing;
    estTotal += cur.daev + cur.wing;
    var offset = actual != null ? actual - estTotal : 0;
    var diff = simTotal - estTotal;
    var simIlv = (actual != null ? actual : estTotal) + diff;

    function update(fn) { fn(sim); saveSim(c.key, sim); render(); }

    // ---- 요약 ----
    var top = el("section", "cbox sim-top");
    top.innerHTML = cheadHtml(c) +
      '<div class="kpis">' +
        '<div class="kpi"><div class="k">현재 아이템 레벨</div><div class="v">' + N(actual) + "</div></div>" +
        '<div class="kpi"><div class="k">시뮬 아이템 레벨</div><div class="v">' + N(Math.round(simIlv)) +
          (Math.round(diff * 10) ? ' <span class="delta ' + (diff > 0 ? "up" : "down") + '">' + (diff > 0 ? "▲" : "▼") +
            N(Math.round(Math.abs(diff) * 10) / 10) + "</span>" : "") + "</div></div>" +
        '<div class="kpi"><div class="k">공식 계산 / 보정</div><div class="v">' + N(Math.round(estTotal)) +
          ' <small>' + (offset >= 0 ? "+" : "") + N(Math.round(offset * 10) / 10) + (staleN ? " (추정)" : "") + "</small></div></div>" +
      "</div>";
    var reset = el("button", "refresh-btn", "현재 장비로 초기화");
    reset.addEventListener("click", function () { saveSim(c.key, {}); render(); });
    top.appendChild(reset);
    top.appendChild(simRefreshBar(c));
    if (staleN || cur.daevExtra) {
      top.appendChild(el("p", "sim-warn",
        (staleN ? "상세 수집 이후 바뀐 장비 " + staleN + "개는 이름으로 단계를 추정했습니다(마석 중간값). " : "") +
        (cur.daevExtra ? "데바니온 노드가 상세 수집 이후 " + (cur.daevExtra > 0 ? "+" : "") + cur.daevExtra + "개 달라져 흰색(+1)으로 가정했습니다. " : "") +
        "정확히 하려면 [상세 갱신]."));
    }
    box.appendChild(top);

    // ---- 구성 (장비 외) ----
    var comp = el("section", "cbox");
    var split = el("div", "sim-split");
    var left = el("div", "");
    left.innerHTML = "<h3>구성 <small>현재 → 시뮬</small></h3>";
    var ct = el("table", "sim-comp");
    function compRow(label, a, b, inputEl) {
      var tr = el("tr");
      tr.appendChild(el("td", "l", esc(label)));
      tr.appendChild(el("td", "", N(a)));
      var tdv = el("td", "");
      if (inputEl) tdv.appendChild(inputEl); else tdv.innerHTML = N(Math.round(b * 10) / 10);
      tr.appendChild(tdv);
      var d = Math.round((b - a) * 10) / 10;
      tr.appendChild(el("td", "d", d ? deltaHtml(d) : ""));
      ct.appendChild(tr);
    }
    compRow("장비 (기본+강화+돌파×5)", cur.equip, simEquip);
    compRow("마석", cur.stones, simStones);
    compRow("신석", cur.god, simGod);
    compRow("데바니온 노드", cur.daev, simDaev,
      simInput(simDaev, 0, null, function (v) { update(function (s) { s.daev = v; }); }));
    compRow("날개 강화 합", cur.wing, simWing,
      simInput(simWing, 0, null, function (v) { update(function (s) { s.wing = v; }); }));
    left.appendChild(ct);
    split.appendChild(left);

    // ---- 예상 재화 합계 ----
    var right = el("div", "sim-costbox");
    var changedN = rows.filter(function (r) { return r.changed; }).length;
    right.innerHTML = "<h3>예상 재화 합계 <small>바꾼 부위 " + changedN + "개</small></h3>";
    var mt = el("table", "sim-comp");
    function costRow(label, v) {
      var tr = el("tr");
      tr.appendChild(el("td", "l", esc(label)));
      tr.appendChild(el("td", "", v));
      mt.appendChild(tr);
    }
    costRow("키나", man(costSum.kinah));
    Object.keys(costSum.mats).forEach(function (k) {
      costRow(k, (Math.round(costSum.mats[k] * 10) / 10).toLocaleString("ko-KR"));
    });
    right.appendChild(mt);
    if (!costSum.kinah) right.appendChild(el("p", "muted sim-note", "아래 부위별 표에서 단계·강화·돌파를 바꾸면 합계가 나옵니다."));
    if (costSum.unknown) right.appendChild(el("p", "muted sim-note", "비용 데이터 없는 부위 " + costSum.unknown + "개 제외 (허리띠·아뮬렛·룬·아르카나 등)."));
    split.appendChild(right);
    comp.appendChild(split);
    comp.appendChild(el("p", "muted sim-note",
      "보정 = 실제 템렙 − 공식 계산값 (출처 미확인 항목). 시뮬 템렙 = 현재 템렙 + 증감. " +
      "단계를 바꾼 부위의 마석은 줄 수 × " + STONE_MID + " (중간값). 단계 목록 = 인벤 DB + 우리 캐릭 착용템. " +
      "예상 비용 = aion2tool 강화/돌파 기댓값 (같은 단계는 현재→목표, 단계 변경은 0강→목표)."));
    box.appendChild(comp);

    // ---- 부위별 ----
    var sec = el("section", "cbox sim-slots");
    sec.innerHTML = "<h3>부위별 <small>단계를 고르고 강화·돌파를 입력하세요</small></h3>";
    var scroll = el("div", "table-scroll");
    var t = el("table", "grid sim-grid");
    var cols = [{ label: "부위", cls: "l cls" }, { label: "현재", cls: "l sname" },
      { label: "단계", cls: "l stier" }, { label: "강화", cls: "sm" }, { label: "돌파", cls: "sm" },
      { label: "마석", cls: "sm" }, { label: "템렙", cls: "sm" }, { label: "증감", cls: "sm" },
      { label: "예상 키나", cls: "num" }, { label: "예상 재료", cls: "l smat" }];
    t.appendChild(makeCols(cols));
    var thead = el("thead"); thead.appendChild(headerRow(cols)); t.appendChild(thead);
    var tb = el("tbody");
    rows.forEach(function (r) {
      var e = r.e;
      var tr = el("tr", r.changed ? "sim-changed" : "");
      tr.appendChild(td(esc(SIM_SLOT_KO[e.slot] || e.slotKo || e.slot), "l cls"));
      tr.appendChild(td('<span class="' + gcol(e.grade) + '">' + esc(e.name || "–") + "</span>" +
        ' <small class="muted">' + (e.stale ? "상세없음" : N(e.baseLevel)) + " · +" + (e.enchant || 0) +
        (e.exceed ? " · " + e.exceed + "돌" : "") + "</small>", "l", e.name));

      var tcell = td("", "l");
      var opts = (tiers[r.fam] || []).map(function (x) { return [x.key, tierLabel(x)]; });
      if (!r.tier) opts.unshift([r.k, "– 단계 선택 –"]);
      tcell.appendChild(mkSelect("sim-inp sim-tier", opts, r.k, function (val) {
        update(function (s) { s.slots[e.slot] = { k: val }; });
      }));
      tr.appendChild(tcell);

      var ecell = td("", "sm");
      ecell.appendChild(simInput(r.en, 0, r.maxEn, function (v) {
        update(function (s) { var o = s.slots[e.slot] || (s.slots[e.slot] = { k: r.k }); o.en = v; if (v < r.maxEn) o.ex = 0; });
      }));
      tr.appendChild(ecell);
      var xcell = td("", "sm");
      if (r.maxEx) {
        xcell.appendChild(simInput(r.ex, 0, r.maxEx, function (v) {
          update(function (s) { var o = s.slots[e.slot] || (s.slots[e.slot] = { k: r.k }); o.ex = v; });
        }));
      } else xcell.innerHTML = '<span class="soul-off">·</span>';
      tr.appendChild(xcell);
      tr.appendChild(td(r.same ? N(r.st) : r.lines + "줄≈" + r.st, "num sm", r.same ? (e.stones || []).join(", ") : "중간값"));
      tr.appendChild(td(N(Math.round(r.val * 10) / 10), "num sm"));
      var d = r.cur == null ? null : Math.round((r.val - r.cur) * 10) / 10;
      tr.appendChild(td(d ? deltaHtml(d) : "", "num sm"));
      var cs = r.cost;
      tr.appendChild(td(cs.kinah ? man(cs.kinah) : (cs.known ? "" : '<span class="soul-off">?</span>'), "num",
        cs.known ? "" : "비용 데이터 없음"));
      tr.appendChild(td(matsHtml(cs.mats), "l sm smat", matsHtml(cs.mats)));
      tb.appendChild(tr);
    });
    t.appendChild(tb);
    scroll.appendChild(t);
    sec.appendChild(scroll);
    box.appendChild(sec);
    return box;
  }

  function tag(t) { return t ? '<span class="tag">' + esc(t) + "</span>" : ""; }

  function wingTag(c) {
    var w = c && c.petwing && c.petwing.wing;
    if (!w || !w.name) return "";
    var en = w.enchantLevel ? " +" + w.enchantLevel : "";
    return '<span class="tag tag-wing ' + (gcol(w.grade) || "") + '">' +
      (w.icon ? '<img loading="lazy" alt="" src="' + esc(w.icon) + '">' : "") +
      esc(w.name) + en + "</span>";
  }

  // github.io 주소에서 작업 레포의 Actions 워크플로 URL 을 만듦
  function actionsUrl(workflowFile) {
    try {
      var host = location.hostname; // sydname.github.io
      if (/\.github\.io$/.test(host)) {
        var owner = host.replace(/\.github\.io$/, "");
        var repo = "a2-dev";   // 수집은 비공개 작업 레포에서 돈다
        return "https://github.com/" + owner + "/" + repo + "/actions/workflows/" + workflowFile;
      }
    } catch (e) {}
    return "https://github.com";
  }
})();
