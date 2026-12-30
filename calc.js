/* 계산기 (사이트1 의 "계산기" 보기): 이해도 / 마석 / 영혼각인.
   app.js 가 CALC.render(box, { el, esc, chars, arcana }) 로 부른다. 입력은 이 브라우저(localStorage aion2.calc)에만 저장.
   숫자를 고칠 곳: 직업 비중 JOBS, 스탯 효율 EFF, 직업별 패시브 PASSIVE, 부위별 공격력 최대 SLOTS, 마석 STONES.
   효율(%)은 모두 "최종 딜이 몇 % 오르나" 로 봄. EFF 와 PASSIVE 는 고스펙 기준으로 조사한 값 (2026-12-30). */
(function () {
  "use strict";
  // main = 주로 치는 방향이 정해진 직업, 없으면 직접 고름. r = 그 방향의 비율 (기타 타격은 주 방향에 합침)
  var JOBS = {
    "검성": { c: "#75bfd1", main: "f", r: .95 }, "수호성": { c: "#6d89d1", main: "f", r: .95 }, "권성": { c: "#d93a3a", main: "f", r: .95 },
    "살성": { c: "#8ece85", main: "b", r: .95 },
    "궁성": { c: "#5ea787", r: .75 }, "마도성": { c: "#a17dd3", r: .75 }, "정령성": { c: "#b8349c", r: .75 }, "치유성": { c: "#c9b570", r: .75 }, "호법성": { c: "#e5852a", r: .75 },
  };
  // [이름, 단위, 그 단위의 효율 최소, 최대]. 단위에 숫자가 있으면 그만큼 올렸을 때
  // cdmg: 스탯표에는 0.6~0.65 였지만 안 씀. 치명타 = 1.5배 + 치피증(합연산)이라 치명타 100% 에 치피증 4~17% 일 때나 나오는 값. 패시브 표에서 쓴 0.38~0.47 로 넣음
  var EFF = {
    atk: ["공격력", 10, "", .17, .17], matk: ["최대 공격력", 20, "", .16, .16], aatk: ["추가 공격력", 16, "", .15, .15],
    inc: ["공격력 증가", 1, "%", .38, .38], dmg: ["피해 증폭", 1, "%", .35, .35], weap: ["무기 피해 증폭", 1, "%", .5, .55],
    cdmg: ["치명타 피해 증폭", 1, "%", .38, .47], dir: ["전후방 피해 증폭", 1, "%", .57, .65], hard: ["강타", 1, "%", .6, .65],
    perf: ["완벽", 1, "%", .1, .1], pve: ["PVE 피해 증폭", 1, "%", .6, .6],
  };
  // 마석 1개의 수치 [유일, 전승, 희귀]. 내 캐릭터들이 낀 마석 중 가장 높은 것. 게임의 피해 증폭 +100 = 1% 로 봄
  var STONES = { atk: [10, 8, 4], dir: [1, .3, .1], cdmg: [1, .3, .1], weap: [1, .3, null], dmg: [1, .3, .1] };
  // 패시브 1레벨: [스킬 이름, 효과, 딜 %]. 버프와 가동률까지 넣은 값. 치유성 둘은 줄임말(주은·대은)에서 추정한 이름
  var HIT = ["충격 적중", "강타 0.3", .18];
  var PASSIVE = {
    "검성": [["노련한 반격", "피증 0.6 + 전방 0.6", .5466], ["살기 파열", "치피 0.75", .3075], HIT, ["공격 준비", "피증 0.5", .155], ["약점 파악", "완벽 0.75", .075]],
    "수호성": [["격앙", "전피 0.45 + 피증 0.75", .534], ["모욕의 포효", "공증 0.75", .285], HIT],
    "호법성": [["바람의 약속", "치피 1.05", .399], HIT, ["공격 준비", "피증 0.5", .17], ["고취의 주문", "완벽 0.5", .05]],
    "치유성": [["주신의 은총", "강타 0.25", .15], ["대지의 은총", "치피 0.625", .29375]],
    "살성": [["배후 강타", "후방 0.65 + 피증 0.65", .6045], ["강습 자세", "치피 1.3", .533], ["빈틈 노리기", "공증 0.65", .247], HIT],
    "마도성": [["불꽃의 로브", "피증 1.5 + 강타 0.3", .615]],
    "궁성": [["집중의 눈", "피증 1.5 + 강타 0.3", .63], ["사냥꾼의 결의", "치피 1", .4]],
    "정령성": [["정령 타격", "피증 1 + 완벽 0.4", .36], ["정신 집중", "강타 0.3", .18], ["원소 결집", "치피 0.5", .225]],
    "권성": [["위세", "전피 0.6 + 피증 0.6", .546], ["폭주 증폭", "공증 0.6", .228], HIT],
  };
  // 영혼각인 공격력 한 줄의 최대 (각인율 100% 일 때). 장비 티어(기본 레벨|등급)와 부위로 정해짐. 내 캐릭터들의 장비에서 읽은 값 (2026-12-30)
  // GUESS = 각인율 100% 인 것을 못 보고 그 아래에서 본 가장 높은 값. 표에 없는 칸은 모르는 값
  // 148 의 견갑·망토·반지는 사용자가 게임에서 확인 (하의·목걸이는 용암 심장의 28·30 에 다른 부위의 평균 증가율 약 1.09 를 곱한 추정값). Ring 은 패시브가 아니라 액티브 스킬이 붙어서 값만 갖고 있고 화면에는 안 나옴
  var SLOTS = [["Helmet", "투구"], ["Shoulder", "견갑"], ["Torso", "상의"], ["Pants", "하의"], ["Gloves", "장갑"], ["Boots", "신발"], ["Cape", "망토"], ["Necklace", "목걸이"], ["Earring1", "귀걸이1"], ["Earring2", "귀걸이2"]];
  var TIERS = [
    ["148|Epic", "영웅 148 (해방된 백야)", { Helmet: 25, Shoulder: 25, Torso: 35, Pants: 30, Gloves: 23, Boots: 23, Cape: 19, Necklace: 33, Earring: 28, Ring: 23 }],
    ["128|Epic", "영웅 128 (용암 심장)", { Helmet: 23, Shoulder: 23, Torso: 32, Pants: 28, Gloves: 22, Boots: 22, Cape: 17, Necklace: 30, Earring: 25, Ring: 22 }],
    ["108|Epic", "영웅 108 (침식된 잔영)", { Helmet: 22, Torso: 29, Pants: 25, Gloves: 20, Boots: 20, Cape: 16, Necklace: 28, Earring: 24 }],
    ["100|Unique", "유일 100 (비상하는 데바)", { Helmet: 20, Shoulder: 20, Torso: 25, Pants: 23, Cape: 15, Necklace: 24, Earring: 21, Ring: 17 }],
    ["92|Unique", "유일 92 (두르바티)", { Helmet: 19, Earring: 20 }],
  ];
  var GUESS = { "148|Epic": ["Pants", "Necklace"], "128|Epic": ["Helmet", "Shoulder", "Torso", "Earring"], "108|Epic": ["Torso", "Pants", "Necklace", "Earring"], "100|Unique": ["Shoulder"], "92|Unique": ["Helmet"] };
  var CLOSE = .02;   // 딜 차이가 이보다 작으면 "비슷"
  var TABS = [["mastery", "이해도"], ["stone", "마석"], ["soul", "영혼각인"]];

  /* ---------- 이해도 계산 ---------- */
  var SET = { total: 10, crit: 2.4, dir: 3, syn: 10, res: 40 };
  var SET_LABEL = [["crit", "강타 1칸"], ["dir", "전후피증 1칸"], ["syn", "파티 시너지 강타"], ["res", "보스 강타 저항"]];
  var STAT_LABEL = [["crit", "강타"], ["both", "전후피증"], ["back", "후피증"], ["front", "전피증"]];
  var SHARES = [100, 95, 90, 85, 80, 75];
  // s = 이해도 뺀 스탯, w = 앞뒤로 맞힌 비중(0~1), back = 그중 후방 비율, k = 강타에 넣은 칸. v = 100대 기댓값, eh·ed = 강타·전후피증을 1% 더 올릴 때 딜 %
  function value(s, w, back, k, set) {
    var crit = s.crit + set.crit * k, both = s.both + set.dir * (set.total - k), raw = crit + set.syn - set.res, eff = Math.min(100, Math.max(0, raw));
    var d = 1 + (w * both + w * back * s.back + w * (1 - back) * s.front) / 100;
    return { k: k, crit: crit, both: both, v: 100 * (1 + eff / 100) * d, eh: raw < 0 || raw >= 100 ? 0 : 1 / (1 + eff / 100), ed: w / d };
  }
  function solve(s, w, back, set) {
    var list = [], best;
    for (var k = 0; k <= set.total; k++) { var r = value(s, w, back, k, set); list.push(r); if (!best || r.v > best.v + 1e-9) best = r; }
    var none = {}; Object.keys(set).forEach(function (x) { none[x] = set[x]; }); none.total = 0;
    return { list: list, best: best, zero: value(s, w, back, 0, none).v };
  }

  /* ---------- 저장·표시 ---------- */
  var MEM = null;
  function load() { try { return JSON.parse(localStorage.getItem("aion2.calc")) || {}; } catch (e) { return {}; } }
  function keep() { try { localStorage.setItem("aion2.calc", JSON.stringify(MEM)); } catch (e) {} }
  function num(v, d) { var n = parseFloat(String(v == null ? "" : v).replace(",", ".")); return isFinite(n) && n >= 0 ? n : d; }
  function f1(v) { return (Math.round(v * 10) / 10).toFixed(1); }
  function trim(v, n) { return String(Number(v.toFixed(n))); }
  function pct(v) { return (v > 0 ? "+" : "") + v.toFixed(2) + "%"; }
  function per(D, k) {   // 1 만큼 올릴 때의 효율 [최소, 최대, 가운데]
    var e = EFF[k], o = num(D.eff[k], null), a = o == null ? e[3] : o, b = o == null ? e[4] : o;
    return [a / e[1], b / e[1], (a + b) / 2 / e[1]];
  }
  function range(p, n) { var a = (p[0] * n).toFixed(3), b = (p[1] * n).toFixed(3); return (a === b ? a : a + "~" + b) + "%"; }

  function render(box, H) {
    var el = H.el, esc = H.esc, D = MEM = MEM || load();
    ["by", "set", "eff", "atk"].forEach(function (k) { D[k] = D[k] || {}; });
    var tab = TABS.some(function (t) { return t[0] === D.tab; }) ? D.tab : "mastery";
    // 내 캐릭터 + 캐릭터가 없는 직업
    var who = H.chars.filter(function (c) { return c.profile && JOBS[c.profile.className]; }).map(function (c) { return { id: c.key, job: c.profile.className, name: c.profile.name, c: c }; });
    Object.keys(JOBS).forEach(function (j) { if (!who.some(function (w) { return w.job === j; })) who.push({ id: j, job: j, name: "" }); });
    var me = who.filter(function (w) { return w.id === D.who; })[0] || who[0], job = JOBS[me.job], out = el("div");
    function redraw() { box.innerHTML = ""; render(box, H); }
    function panel(title, sub) { var s = el("section", "cbox ca-sec"); s.appendChild(el("h3", "", title + (sub ? " <small>" + sub + "</small>" : ""))); return s; }
    function table(html) { return el("div", "table-scroll", '<table class="grid ca-t">' + html + "</table>"); }
    function input(o, k, ph, label, done) {
      var i = el("input", "ca-inp"); i.type = "text"; i.inputMode = "decimal"; i.autocomplete = "off"; i.placeholder = ph; i.value = o[k] == null ? "" : o[k];
      i.setAttribute("aria-label", label);
      i.addEventListener("input", function () { if (i.value.trim() === "") delete o[k]; else o[k] = i.value.trim(); keep(); done(); });
      return i;
    }
    function field(o, k, label, ph, done) {
      var l = el("label", "ca-f", "<span>" + label + "</span>"); l.appendChild(input(o, k, ph, label, done)); l.appendChild(el("i", "", "%")); return l;
    }

    var tabs = el("div", "subtabs");
    TABS.forEach(function (t) {
      var b = el("button", tab === t[0] ? "active" : "", t[1]); b.addEventListener("click", function () { D.tab = t[0]; keep(); redraw(); }); tabs.appendChild(b);
    });
    box.appendChild(tabs);
    if (tab !== "stone") {
      var wr = el("div", "ca-row ca-who");
      who.forEach(function (w) {
        var b = el("button", "ca-job" + (w === me ? " on" : ""), '<i style="background:' + JOBS[w.job].c + '"></i>' + (w.name ? esc(w.name) + " <small>" + w.job + "</small>" : w.job));
        b.setAttribute("aria-pressed", w === me); b.addEventListener("click", function () { D.who = w.id; keep(); redraw(); }); wr.appendChild(b);
      });
      box.appendChild(wr);
    }
    ({ mastery: mastery, stone: stone, soul: soul })[tab]();

    /* ----- 이해도 ----- */
    function mastery() {
      var S = D.by[me.id] = D.by[me.id] || {}, s1 = panel("내 스탯", "이해도를 모두 뺀 상태로, 마을에서 본 값"), ir = el("div", "ca-row");
      STAT_LABEL.forEach(function (x) { ir.appendChild(field(S, x[0], x[1], "0", result)); });
      var nl = el("label", "ca-f", "<span>지금 비율 (선택)</span>"), ns = el("select", "ca-inp"), h = '<option value="">비교 안 함</option>';
      for (var k = 0; k <= SET.total; k++) h += '<option value="' + k + '">전후 ' + (SET.total - k) + " : 강타 " + k + "</option>";
      ns.innerHTML = h; ns.value = S.now == null ? "" : S.now;
      ns.addEventListener("change", function () { if (ns.value === "") delete S.now; else S.now = ns.value; keep(); result(); });
      nl.appendChild(ns); ir.appendChild(nl); s1.appendChild(ir);
      var dr = el("div", "ca-row");
      if (job.main) dr.appendChild(el("span", "muted", me.job + ": " + (job.main === "f" ? "전방 95 : 후방 5" : "후방 95 : 전방 5") + " 로 계산"));
      else {
        var tg = el("div", "toggle");
        [["b", "후방 위주 (75 : 25)"], ["f", "전방 위주 (75 : 25)"]].forEach(function (x) {
          var b = el("button", (S.main || "b") === x[0] ? "active" : "", x[1]); b.addEventListener("click", function () { S.main = x[0]; keep(); redraw(); }); tg.appendChild(b);
        });
        dr.appendChild(tg);
      }
      s1.appendChild(dr);
      var dt = el("details", "ca-set"), sr = el("div", "ca-row"); dt.open = !!D.open;
      dt.appendChild(el("summary", "", "계산 기준 바꾸기"));
      dt.addEventListener("toggle", function () { D.open = dt.open; keep(); });
      SET_LABEL.forEach(function (x) { sr.appendChild(field(D.set, x[0], x[1], String(SET[x[0]]), result)); });
      dt.appendChild(sr); s1.appendChild(dt); box.appendChild(s1); box.appendChild(out); result();

      function result() {
        out.innerHTML = "";
        if (S.crit == null) { out.appendChild(el("div", "empty", "강타를 입력하면 결과가 나옵니다. 비워 둔 칸은 0으로 계산합니다.")); return; }
        var s = {}, set = { total: SET.total }, now = S.now == null ? null : Number(S.now);
        STAT_LABEL.forEach(function (x) { s[x[0]] = num(S[x[0]], 0); });
        SET_LABEL.forEach(function (x) { set[x[0]] = num(D.set[x[0]], SET[x[0]]); });
        var back = (job.main || S.main || "b") === "b" ? job.r : 1 - job.r;
        var R = SHARES.map(function (p) { return { p: p, r: solve(s, p / 100, back, set) }; });
        var a = panel("추천 비율", "전후방으로 맞힌 비중에 따라");
        if (s.crit + set.syn < set.res) a.appendChild(el("p", "ca-warn", "<b>강타가 저항보다 낮습니다.</b> 시너지를 더해도 " + f1(set.res - s.crit - set.syn) + "% 모자라서, 그만큼은 강타를 올려도 효과가 없는 것으로 계산합니다."));
        a.appendChild(table("<thead><tr><th>전후방 비중</th><th>전후피증 : 강타</th><th>바뀐 전후피증</th><th>바뀐 강타</th><th title=\"강타·전후방 피증이 없을 때 100대 = 100\">100대 기댓값</th><th title=\"이해도를 하나도 안 넣었을 때보다 오른 기댓값 ÷ 10\">1칸당 상승</th>" +
          (now == null ? "" : "<th>지금보다</th>") + '<th title="추천대로 바꾼 뒤 강타를 1% 더 올리면 오르는 딜">강타 1%</th><th title="추천대로 바꾼 뒤 전후피증을 1% 더 올리면 오르는 딜">전후피증 1%</th></tr></thead><tbody>' + R.map(function (x) {
          var b = x.r.best;
          return "<tr><td><b>" + x.p + '%</b></td><td class="ca-best">' + (set.total - b.k) + " : " + b.k + "</td><td>" + f1(b.both) + "%</td><td>" + f1(b.crit) + "%</td><td><b>" + b.v.toFixed(2) + "</b></td><td>+" + ((b.v - x.r.zero) / set.total).toFixed(2) + "</td>" +
            (now == null ? "" : b.k === now ? '<td class="ca-mut">지금이 최적</td>' : '<td class="ca-up">' + pct((b.v / x.r.list[now].v - 1) * 100) + "</td>") +
            "<td>" + b.eh.toFixed(2) + "%</td><td>" + b.ed.toFixed(2) + "%</td></tr>";
        }).join("") + "</tbody>"));
        out.appendChild(a);
        var m = panel("비율별 손해", "추천 비율보다 얼마나 약한지"), g = "";
        for (var k = 0; k <= set.total; k++) {
          g += "<tr" + (k === now ? ' class="ca-now"' : "") + "><td><b>" + (set.total - k) + " : " + k + "</b>" + (k === now ? " <small>지금</small>" : "") + "</td>" + R.map(function (x) {
            var d = (x.r.list[k].v / x.r.best.v - 1) * 100;
            return x.r.best.k === k ? '<td class="ca-best">최적</td>' : "<td>" + (d > -.005 ? "0.00%" : pct(d)) + "</td>";
          }).join("") + "</tr>";
        }
        m.appendChild(table("<thead><tr><th>전후피증 : 강타</th>" + R.map(function (x) { return "<th>" + x.p + "%</th>"; }).join("") + "</tr></thead><tbody>" + g + "</tbody>")); out.appendChild(m);
        out.appendChild(el("p", "tbl-note", "기댓값 = 100 × (1 + (강타 + 시너지 " + set.syn + " - 저항 " + set.res + ") ÷ 100) × (1 + 비중 × (전후피증 + 후방 비율 × 후피증 + 전방 비율 × 전피증) ÷ 100). " +
          "<b>강타 1% · 전후피증 1%</b> 는 추천대로 바꾼 뒤 1% 를 더 올렸을 때 오르는 딜입니다. 입력값은 이 브라우저에만 캐릭터별로 저장됩니다."));
      }
    }

    /* ----- 마석 ----- */
    function stone() {
      box.appendChild(out);
      var s2 = panel("스탯 효율", "고스펙 기준으로 조사한 값. 고치면 마석·영혼각인 계산에 바로 반영"), w = table("<thead><tr><th class=\"l\">스탯</th><th>올린 양</th><th>오르는 딜</th><th>직접 입력 (%)</th></tr></thead><tbody></tbody>"), tb = w.querySelector("tbody");
      Object.keys(EFF).forEach(function (k) {
        var e = EFF[k], tr = el("tr", "", '<td class="l"><b>' + e[0] + "</b></td><td>" + e[1] + e[2] + "</td><td>" + (e[3] === e[4] ? e[3] : e[3] + "~" + e[4]) + "%</td>"), c = el("td");
        c.appendChild(input(D.eff, k, trim((e[3] + e[4]) / 2, 3), e[0] + " 효율", result)); tr.appendChild(c); tb.appendChild(tr);
      });
      s2.appendChild(w); box.appendChild(s2);
      box.appendChild(el("p", "tbl-note", "딜 % 는 최종 딜 상승률로 추정한 값입니다. <b>공격력 증가</b> 0.38 은 패시브 표(공증 0.75 = 0.285%)에서 거꾸로 계산했고, <b>치명타 피해 증폭</b>도 패시브 표에서 쓴 값입니다 (호법성 0.38, 검성·살성 0.41, 정령성 0.45, 치유성 0.47). " +
        "영혼각인·마석·강화의 공격력은 장비 공격력이라 공격력 증가와 무기 피해 증폭의 영향을 받아서, 추가 공격력이 아닌 <b>공격력</b> 효율을 씁니다."));
      result();
      function result() {
        out.innerHTML = "";
        var ks = Object.keys(STONES).sort(function (a, b) { return per(D, b)[2] * STONES[b][0] - per(D, a)[2] * STONES[a][0]; }), best = [0, 1, 2].map(function (g) {
          return Math.max.apply(null, ks.map(function (k) { return per(D, k)[2] * (STONES[k][g] || 0); }));
        });
        var a = panel("마석 1개로 오르는 딜", "유일 마석에서 좋은 순");
        a.appendChild(table('<thead><tr><th class="l">마석</th><th>유일</th><th>전승</th><th>희귀</th></tr></thead><tbody>' + ks.map(function (k) {
          return '<tr><td class="l"><b>' + EFF[k][0] + "</b></td>" + STONES[k].map(function (n, g) {
            return n == null ? '<td class="ca-mut">–</td>' : '<td class="' + (per(D, k)[2] * n > best[g] - 1e-9 ? "ca-best" : "") + '"><b>' + range(per(D, k), n) + '</b> <small>+' + n + EFF[k][2] + "</small></td>";
          }).join("") + "</tr>";
        }).join("") + "</tbody>")); out.appendChild(a);
      }
    }

    /* ----- 영혼각인 ----- */
    function soul() {
      var P = PASSIVE[me.job].slice().sort(function (a, b) { return b[2] - a[2]; }), at = per(D, "atk")[2], lv = (me.c && me.c.skills) || {}, now = {};
      (((H.arcana || {})[me.id] || {}).soul || []).forEach(function (x) { now[x.slot] = x; });
      var a = panel("패시브 1레벨의 가치", "각인 공격력이 이 숫자보다 낮으면 패시브가 이득");
      a.appendChild(table('<thead><tr><th class="l">패시브</th><th>1레벨 효과 (%)</th><th>오르는 딜</th><th>공격력으로 치면</th><th>지금 레벨</th></tr></thead><tbody>' + P.map(function (p) {
        return '<tr><td class="l"><b>' + p[0] + "</b></td><td>" + p[1] + "</td><td>" + trim(p[2], 3) + '%</td><td class="ca-best">' + (at ? f1(p[2] / at) : "–") + "</td><td>" + (lv[p[0]] || "–") + "</td></tr>";
      }).join("") + "</tbody>")); box.appendChild(a);

      var b = panel("부위별 비교", "각인율 100% 일 때 공격력 한 줄 vs 패시브 한 줄(+1레벨)"), sr = el("div", "ca-row"), sl = el("label", "ca-f", "<span>장비 티어</span>"), ts = el("select", "ca-inp");
      ts.innerHTML = (me.c ? '<option value="">지금 낀 장비대로</option>' : "") + TIERS.map(function (t) { return '<option value="' + t[0] + '">' + t[1] + "</option>"; }).join("");
      var pick = TIERS.some(function (t) { return t[0] === D.tier; }) ? D.tier : me.c ? "" : TIERS[0][0];
      ts.value = pick; ts.addEventListener("change", function () { D.tier = ts.value; keep(); redraw(); });
      sl.appendChild(ts); sr.appendChild(sl); b.appendChild(sr);
      var w = table('<thead><tr><th class="l">부위</th>' + (pick ? "" : '<th class="l">장비</th>') + "<th>공격력 최대</th><th>오르는 딜</th>" + P.map(function (p) { return "<th>" + p[0] + "</th>"; }).join("") + (me.c ? '<th>각인율</th><th class="l">지금 각인</th>' : "") + "</tr></thead><tbody></tbody>"), tb = w.querySelector("tbody");
      SLOTS.forEach(function (x) {
        var n = now[x[0]] || {}, tk = pick || (n.level ? n.level + "|" + n.grade : ""), fam = x[0].replace(/\d$/, ""), T = TIERS.filter(function (t) { return t[0] === tk; })[0];
        var max = T && T[2][fam], guess = (GUESS[tk] || []).indexOf(fam) >= 0, id = tk + "|" + fam;
        if (max == null && !pick && num(n.bind, 0) >= 80) (n.subStats || []).forEach(function (s) {   // 표에 없는 티어: 각인율이 높으면 지금 붙은 값으로
          if (s.name === "공격력") { max = num(s.value, null); guess = num(n.bind, 0) < 100; }
        });
        var tr = el("tr", "", '<td class="l"><b>' + x[1] + "</b></td>" + (pick ? "" : '<td class="l">' + (n.name ? esc(n.name) + " <small>" + (n.level || "") + "</small>" : "–") + "</td>")), c = el("td"), fixed = tr.children.length + 1;
        var open = max == null || guess;   // 확인된 값(각인율 100%)은 고칠 수 없고, 추정이거나 모르는 칸만 입력
        function fill() {
          while (tr.children.length > fixed) tr.removeChild(tr.lastChild);
          var a = open ? num(D.atk[id], max == null ? null : max) : max, v = a == null ? null : a * at;
          tr.appendChild(el("td", v == null ? "ca-mut" : "", v == null ? "모름" : "<b>" + v.toFixed(3) + "%</b>"));
          P.forEach(function (p) {
            if (v == null) { tr.appendChild(el("td", "ca-mut", "–")); return; }
            var d = p[2] - v;
            tr.appendChild(Math.abs(d) < CLOSE ? el("td", "ca-mut", "비슷") : el("td", d > 0 ? "ca-up" : "ca-atk", (d > 0 ? "패시브 +" : "공격력 +") + Math.abs(d).toFixed(2)));
          });
          if (!me.c) return;
          var rest = [];
          (n.subStats || []).forEach(function (s) { if (s.name === "공격력") rest.push("공격력 <b>" + esc(s.value) + "</b>"); });
          (n.skills || []).forEach(function (s) { rest.push(esc(s.name)); });
          tr.appendChild(el("td", "", n.bind == null ? "–" : esc(n.bind) + "%"));
          tr.appendChild(el("td", "l", rest.join(" · ") || '<span class="ca-mut">없음</span>'));
        }
        if (open) c.appendChild(input(D.atk, id, max == null ? "?" : String(max), x[1] + " 공격력 최대", fill));
        else c.innerHTML = "<b>" + max + "</b>";
        if (guess) { c.appendChild(el("small", "ca-q", "?")); c.title = "각인율 100% 인 장비에서 확인하지 못했거나 추정한 값"; }
        tr.appendChild(c); fill(); tb.appendChild(tr);
      });
      b.appendChild(w); box.appendChild(b);
      box.appendChild(el("p", "tbl-note", '<b class="ca-up">패시브 +0.10</b> = 패시브를 넣는 쪽이 딜 0.10%p 높음, <b class="ca-atk">공격력 +0.10</b> = 공격력 쪽이 높음. 차이가 ' + CLOSE + " 미만이면 비슷. " +
        "공격력 최대는 <b>각인율 100% 기준</b>이고 장비 티어와 부위마다 다릅니다. 입력 칸은 <b>추정값(?)이거나 모르는 곳</b>에만 있으니, 게임에서 확인하면 적으세요 (티어별로 저장). " +
        "공격력 효율은 마석 탭의 스탯 효율에서 고칩니다. 패시브 값은 버프와 가동률까지 넣고 조사한 값입니다. 지금 각인과 각인율은 [표 > 영혼각인 > 상세 갱신] 때의 값입니다."));
    }
  }

  window.CALC = { render: render, solve: solve, SET: SET, PASSIVE: PASSIVE };
})();
