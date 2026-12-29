/* 제작 탭: 무엇을 만들지 고르면 필요한 재료 - 보유 = 부족분, 부족분 × 시세 + 제작비 = 총 소요 금액.
   레시피는 recipes.js. 저장은 party/<사용자키>/plan/_craft { make: { 부위: { 단계: 개수 } }, have: { 재료: 개수 }, price: { 재료: 키나 } }
   party.js 가 CRAFT.render(box, state, save, helpers) 로 부른다. save(경로, 값|null). */
(function () {
  "use strict";
  var R = window.RECIPES;
  if (!R) return;
  var ORDER = Object.keys(R.mats), VIEW = null, OPEN = false, SHOWN = false, TOP = 0, REDRAW = null;   // OPEN = 오른쪽 장비 고르기 메뉴
  var STAGE = {}; R.stages.forEach(function (s) { STAGE[s.id] = s; });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && OPEN && REDRAW) { OPEN = false; REDRAW(); } });
  function num(o, k) { return o && o[k] != null ? Number(o[k]) || 0 : 0; }
  function sameKey(r) { return r.kina + "|" + ORDER.map(function (k) { return r.mats[k] || 0; }).join(","); }
  // 레시피 표에서 한 칸으로 합치는 재료 (부위에 따라 종류만 다르고 역할이 같음)
  var FAMILY = [
    ["진기운", /기운: \[진\]/], ["기운", /기운: [^\[]/], ["광석류", /오리하르콘 광석|아스바타 나무|원석/],
    ["강고한 재료", /강고한 용족/], ["환락", /^환락/], ["이전 장비", /적룡왕|^달인의 빛나는/],
  ];
  function famOf(k) {
    var f = FAMILY.filter(function (x) { return x[1].test(R.mats[k][0]); })[0];
    return f ? f[0] : R.mats[k][1];
  }
  // 수치가 같은 부위끼리 묶음 → [{ names, kina, n: { 칸: 개수 }, full: [부위별 실제 재료] }]
  function groupOf(st) {
    var by = {}, out = [];
    R.parts.forEach(function (p) {
      var r = p.r[st], n = {}, full = {};
      ORDER.forEach(function (k) { if (r.mats[k]) { var f = famOf(k); n[f] = (n[f] || 0) + r.mats[k]; full[f] = p.n + " = " + R.mats[k][0]; } });
      var key = r.kina + JSON.stringify(n);
      if (!by[key]) out.push(by[key] = { names: [], kina: r.kina, n: n, full: [] });
      by[key].names.push(p.n); by[key].full.push(full);
    });
    return out;
  }

  function calc(S) {
    var c = { need: {}, by: {}, fee: 0, feeBy: {}, matCost: 0, noPrice: [], bound: [], lack: [], any: false, stages: [] };
    R.stages.forEach(function (s) {
      var by = c.by[s.id] = {}, n = 0; c.feeBy[s.id] = 0;
      R.parts.forEach(function (p) {
        var q = num((S.make || {})[p.id], s.id);
        if (!q) return;
        n += q;
        Object.keys(p.r[s.id].mats).forEach(function (k) {
          by[k] = (by[k] || 0) + q * p.r[s.id].mats[k]; c.need[k] = (c.need[k] || 0) + q * p.r[s.id].mats[k];
        });
        c.feeBy[s.id] += q * p.r[s.id].kina;
        if (s.prev) {   // 앞 단계를 같이 만들지 않으면 이미 갖고 있는 것으로 봄
          var had = s.prev === "g" ? num(S.make[p.id], "g1") + num(S.make[p.id], "g2") : num(S.make[p.id], s.prev);
          if (had < q) c.lack.push((s.prev === "g" ? "기룡왕" : STAGE[s.prev].n) + "의 " + p.n + (q - had > 1 ? " " + (q - had) + "개" : ""));
        }
      });
      c.fee += c.feeBy[s.id];
      if (n) { c.any = true; c.stages.push(s); }
    });
    c.keys = ORDER.filter(function (k) { return c.need[k]; });
    c.keys.forEach(function (k) {
      var short = Math.max(0, c.need[k] - num(S.have, k)), pr = (S.price || {})[k];
      if (!short) return;
      if (R.mats[k][2]) c.bound.push(R.mats[k][1] + " " + short);
      else if (pr == null) c.noPrice.push(R.mats[k][1]);
      else c.matCost += short * Number(pr);
    });
    return c;
  }
  function pieceCost(S, r) {   // 1개를 재료를 모두 사서 만들 때 (시세를 넣은 재료만)
    var miss = false, v = r.kina;
    Object.keys(r.mats).forEach(function (k) {
      var pr = (S.price || {})[k];
      if (pr != null) v += r.mats[k] * Number(pr); else if (!R.mats[k][2]) miss = true;
    });
    return { v: v, miss: miss };
  }

  function render(box, S, save, H) {
    var el = H.el, esc = H.esc, N = H.N, F = H.kinaFmt, td = H.td, c = calc(S);
    function group(tr, label, span, cls) { var th = el("th", cls || "", label); th.colSpan = span; tr.appendChild(th); }
    function title(name, sub) {
      var h = el("div", "uhead"); h.appendChild(el("span", "uname", name)); h.appendChild(el("span", "ukey", sub)); return h;
    }
    function table(cols, cls) {
      var t = el("table", "grid " + (cls || "")), th = el("thead");
      t.appendChild(H.makeCols(cols)); th.appendChild(H.headerRow(cols)); t.appendChild(th); return t;
    }
    function put(sec, t) { var w = el("div", "table-scroll"); w.appendChild(t); sec.appendChild(w); }

    // 1. 만들 것 고르기 (오른쪽 메뉴)
    function open(v) { OPEN = v; H.redraw(); }
    var s1 = el("aside", "cr-drawer" + (SHOWN ? "" : " in")), h1 = title("만들 장비", "누를 때마다 개수가 바뀝니다");
    if (c.any) {
      var clr = el("button", "ord-reset", "모두 지우기");
      clr.addEventListener("click", function () { save("make", null); });
      h1.appendChild(clr);
    }
    s1.appendChild(h1);
    var t1 = table([{ label: "부위", cls: "l cr-part" }].concat(R.stages.map(function (s) { return { label: s.s, cls: "cr-st", title: s.n + (s.tip ? " · " + s.tip : "") }; })), "cr-pick");
    var b1 = el("tbody"), last = null;
    R.parts.forEach(function (p) {
      var key = sameKey(p.r.m), tr = el("tr", last !== null && key !== last ? "cr-sep" : ""); last = key;
      tr.appendChild(td("<b>" + p.n + "</b>" + (p.max > 1 ? ' <small class="cr-mut">최대 ' + p.max + "</small>" : ""), "l"));
      R.stages.forEach(function (s) {
        var q = num((S.make || {})[p.id], s.id), pc = pieceCost(S, p.r[s.id]);
        var cell = td("", "cr-st"), b = el("button", "cr-btn" + (q ? " on" : ""),
          (q ? "<b>" + (p.max > 1 ? q + "개" : "✓") + "</b>" : "<b>+</b>") + (pc.v ? "<small>" + F(pc.v) + (pc.miss ? "~" : "") + "</small>" : ""));
        b.title = s.n + "의 " + p.n + "\n" + ORDER.filter(function (k) { return p.r[s.id].mats[k]; }).map(function (k) { return R.mats[k][1] + " " + p.r[s.id].mats[k]; })
          .concat(p.r[s.id].kina ? ["제작비 " + F(p.r[s.id].kina)] : []).join("\n");
        b.setAttribute("data-f", "make/" + p.id + "/" + s.id);
        b.addEventListener("click", function () { TOP = s1.scrollTop; save("make/" + p.id + "/" + s.id, q >= p.max ? null : q + 1); });
        cell.appendChild(b); tr.appendChild(cell);
      });
      b1.appendChild(tr);
    });
    t1.appendChild(b1); put(s1, t1);
    var x1 = el("button", "cr-x", "✕"); x1.title = "닫기 (Esc)"; x1.setAttribute("aria-label", "닫기");
    x1.addEventListener("click", function () { open(false); });
    h1.appendChild(x1);
    if (c.any) s1.appendChild(el("div", "cr-foot", "총 소요 금액 <b>" + F(c.matCost + c.fee) + (c.noPrice.length ? " +α" : "") + "</b>"));

    // 고른 장비 요약 + 메뉴 여는 버튼
    var bar = el("div", "cr-bar"), ob = el("button", "cr-open", c.any ? "장비 바꾸기" : "만들 장비 고르기");
    ob.addEventListener("click", function () { open(true); });
    R.parts.forEach(function (p) {
      var m = (S.make || {})[p.id] || {}, l = R.stages.filter(function (s) { return num(m, s.id); });
      if (!l.length) return;
      var chip = el("span", "cr-chip", "<b>" + p.n + "</b> " + l.map(function (s) { return s.s + (num(m, s.id) > 1 ? " " + num(m, s.id) + "개" : ""); }).join(" → "));
      var d = el("button", "", "✕"); d.title = p.n + " 빼기"; d.setAttribute("aria-label", p.n + " 빼기");
      d.addEventListener("click", function () { save("make/" + p.id, null); });
      chip.appendChild(d); bar.appendChild(chip);
    });
    bar.appendChild(ob); box.appendChild(bar);

    // 2. 필요 재료 · 금액
    var s2 = el("section", "usec");
    s2.appendChild(title("필요한 재료와 금액", "보유와 시세를 적으면 바로 계산됩니다"));
    if (!c.any) { s2.appendChild(el("div", "empty", "[만들 장비 고르기]를 눌러 장비를 먼저 골라 주세요.")); box.appendChild(s2); }
    else {
      var sum = el("div", "cr-sum");
      [["살 재료", c.matCost, ""], ["제작비 (키나)", c.fee, ""], ["총 소요 금액", c.matCost + c.fee, " tot"]].forEach(function (x) {
        var d = el("div", "cr-kpi" + x[2], "<span>" + x[0] + "</span><b>" + F(x[1]) + (c.noPrice.length && x[0] !== "제작비 (키나)" ? "<i>+α</i>" : "") + "</b>");
        d.title = N(x[1]) + " 키나"; sum.appendChild(d);
      });
      s2.appendChild(sum);
      [[c.noPrice, "시세를 안 적어서 금액에서 빠진 재료"], [c.bound, "살 수 없어서 직접 모아야 하는 재료 (각인)"], [c.lack, "이미 갖고 있는 것으로 계산한 장비"]].forEach(function (x, i) {
        if (x[0].length) s2.appendChild(el("div", "cr-warn" + (i ? "" : " hot"), "<b>" + x[1] + "</b> " + esc(x[0].join(", "))));
      });
      var cols = [{ label: "재료", cls: "l cr-mat" }, { label: "보유", cls: "cr-in" }]
        .concat(c.stages.map(function (s) { return { label: s.s, cls: "num cr-n", title: s.n }; }))
        .concat([{ label: "필요", cls: "num cr-n" }, { label: "남음/부족", cls: "num cr-n", title: "보유 - 필요" }, { label: "시세 (만)", cls: "cr-in", title: "1개 가격. 만 키나 단위 (30 = 30만)" }, { label: "살 금액", cls: "num cr-cost" }]);
      var t2 = table(cols, "cr-need"), b2 = el("tbody");
      function input(kind, k, unit) {
        var i = el("input"), v = (S[kind] || {})[k], cur = v == null ? "" : String(Number(v) / unit), cell = td("", "cr-in");
        i.type = "text"; i.inputMode = "decimal"; i.value = cur; i.placeholder = kind === "have" ? "0" : "–";
        i.setAttribute("data-f", kind + "/" + k); i.setAttribute("aria-label", R.mats[k][0] + (kind === "have" ? " 보유" : " 시세"));
        i.addEventListener("blur", function () {
          var raw = i.value.replace(/,/g, "").trim(), n = Number(raw);
          if (raw === cur) return;
          if (raw !== "" && (isNaN(n) || n < 0)) { i.value = cur; return; }
          cur = raw;
          setTimeout(function () { save(kind + "/" + k, raw === "" ? null : Math.round(n * unit)); }, 0);   // 다음 칸으로 넘어간 뒤 다시 그림
        });
        i.addEventListener("keydown", function (e) {   // 엔터 = 아래 칸
          if (e.key !== "Enter") return;
          var all = Array.prototype.slice.call(t2.querySelectorAll('input[data-f^="' + kind + '/"]')), nx = all[all.indexOf(i) + 1];
          if (nx) { nx.focus(); nx.select(); } else i.blur();
        });
        cell.appendChild(i); return cell;
      }
      c.keys.forEach(function (k) {
        var m = R.mats[k], tr = el("tr"), left = num(S.have, k) - c.need[k], pr = (S.price || {})[k];
        tr.appendChild(td(esc(m[1]) + (m[2] ? ' <span class="cr-tag">각인</span>' : ""), "l", m[0] + (m[3] ? "\n만드는 법: " + m[3] : "")));
        tr.appendChild(input("have", k, 1));
        c.stages.forEach(function (s) { tr.appendChild(td(c.by[s.id][k] ? N(c.by[s.id][k]) : "", "num cr-by")); });
        tr.appendChild(td("<b>" + N(c.need[k]) + "</b>", "num"));
        tr.appendChild(td(left < 0 ? "<b>" + N(left) + "</b>" : left ? "+" + N(left) : "✓", "num " + (left < 0 ? "cr-short" : "cr-ok")));
        if (m[2]) tr.appendChild(td("–", "cr-in cr-mut", "각인이라 살 수 없음")); else tr.appendChild(input("price", k, 10000));
        var cost = left < 0 && pr != null && !m[2] ? -left * Number(pr) : null;
        tr.appendChild(td(cost == null ? (left < 0 && !m[2] ? '<span class="cr-ask">시세 입력</span>' : "") : F(cost), "num", cost == null ? "" : N(cost)));
        b2.appendChild(tr);
      });
      if (c.fee) {
        var kr = el("tr"); kr.appendChild(td("제작비 (키나)", "l")); kr.appendChild(td("", ""));
        c.stages.forEach(function (s) { kr.appendChild(td(c.feeBy[s.id] ? F(c.feeBy[s.id]) : "", "num cr-by")); });
        kr.appendChild(td("<b>" + F(c.fee) + "</b>", "num")); kr.appendChild(td("", "")); kr.appendChild(td("", "")); kr.appendChild(td(F(c.fee), "num", N(c.fee)));
        b2.appendChild(kr);
      }
      var tot = el("tr", "sumrow"), lab = td("<b>합계</b>", "l"); lab.colSpan = cols.length - 1;
      tot.appendChild(lab); tot.appendChild(td("<b>" + F(c.matCost + c.fee) + (c.noPrice.length ? "+α" : "") + "</b>", "num", N(c.matCost + c.fee)));
      b2.appendChild(tot); t2.appendChild(b2); put(s2, t2); box.appendChild(s2);
    }

    // 3. 레시피 (수치가 같은 부위는 한 줄)
    VIEW = VIEW || (c.stages.length ? c.stages[c.stages.length - 1].id : "j");
    var s3 = el("section", "usec"), h3 = title("단계별 레시피", "재료 수치가 같은 부위는 한 칸으로 묶음"), tg = el("div", "toggle cr-tg");
    R.stages.forEach(function (s) {
      var b = el("button", VIEW === s.id ? "active" : "", s.s);
      b.addEventListener("click", function () { VIEW = s.id; H.redraw(); });
      tg.appendChild(b);
    });
    h3.appendChild(tg); s3.appendChild(h3);
    var gs = groupOf(VIEW), ks = [];
    ORDER.forEach(function (k) { var f = famOf(k); if (ks.indexOf(f) < 0 && gs.some(function (g) { return g.n[f]; })) ks.push(f); });
    // 세로 = 재료, 가로 = 부위
    var t3 = table([{ label: "재료", cls: "l cr-mat" }].concat(gs.map(function (g) { return { label: g.names.join(" · "), cls: "cr-r" }; })), "cr-recipe");
    var b3 = el("tbody"), none = '<span class="cr-mut">·</span>';
    ks.forEach(function (k) {
      var tr = el("tr"); tr.appendChild(td("<b>" + k + "</b>", "l"));
      gs.forEach(function (g) {
        tr.appendChild(td(g.n[k] ? N(g.n[k]) : none, "cr-r", g.n[k] ? g.full.map(function (f) { return f[k]; }).join("\n") : ""));
      });
      b3.appendChild(tr);
    });
    if (gs.some(function (g) { return g.kina; })) {
      var fr = el("tr"); fr.appendChild(td("<b>제작비 (키나)</b>", "l"));
      gs.forEach(function (g) { fr.appendChild(td(g.kina ? F(g.kina) : none, "cr-r")); });
      b3.appendChild(fr);
    }
    t3.appendChild(b3); put(s3, t3);
    s3.appendChild(el("p", "tbl-note", "<b>광석류</b>: 법봉 아스바타 나무 · 가더와 방어구 오리하르콘 · 목걸이 루비 · 귀걸이 다이아몬드 · 반지 사파이어 (모두 찬란한). " +
      "<b>기운</b>은 무기 · 방어구 · 장신구용이 따로 있습니다. 칸에 마우스를 올리면 정확한 재료 이름이 나옵니다."));
    box.appendChild(s3);
    REDRAW = H.redraw;
    if (OPEN) {
      var bg = el("div", "cr-bg"); bg.addEventListener("click", function () { open(false); });
      box.appendChild(bg); box.appendChild(s1);
      s1.scrollTop = SHOWN ? TOP : 0;
      s1.addEventListener("scroll", function () { TOP = s1.scrollTop; });
    }
    SHOWN = OPEN;
  }

  window.CRAFT = { render: render, calc: calc, groupOf: groupOf };
})();
