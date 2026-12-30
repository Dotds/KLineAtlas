"use strict";
const choices = {
  line: "分时",
  "1m": "1分",
  "5m": "5分",
  "15m": "15分",
  "30m": "30分",
  "1h": "1时",
  "4h": "4时",
  "1d": "日K",
  "1w": "周K",
  "1M": "月K",
};
const qualities = {
  push: "推送",
  stale: "过期",
  snapshot: "快照",
  cached: "缓存",
  gap: "缺口",
  disputed: "数据争议",
  delayed: "固定延迟",
  offline: "中断",
  unknown: "待核实",
  ok: "已核对",
};
const first = () => S.panes[0];
const axisTime = (t) => localDate(t).replace("T", " ");
const device = () => (mobile() ? "mobile" : "desktop");
const layoutPath = () => "me/settings/layout?device=" + device();
const drawingPath = () =>
  "me/settings/drawing?" +
  query({ instrument_id: S.current.id, frame: first().frame });
const can = (a) => S.current?.actions?.includes(a);
const barVersion = (x) => (x.closed ? "收盘" : "未收盘");
const chartSize = () => Math.min(S.zoom, mobile() ? 56 : 160);
function nav() {
  const normal = S.me.role !== "auditor",
    admin = S.me.role !== "member";
  buttons(
    $("nav"),
    S.blind
      ? [
          ["盲盘回放", () => {}, "on"],
          ["退出回放", () => openSymbol(S.current)],
        ]
      : [
          normal && ["看盘", () => main.classList.remove("list"), "on"],
          normal && [
            "自选",
            () => {
              main.classList.remove("full");
              main.classList.toggle("list");
              if (!mobile()) manageGroups();
            },
          ],
          normal && ["筛选", scanPanel],
          normal && ["提醒", alertPanel],
          normal && ["复盘", notesPanel],
          admin && ["管理", adminPanel],
          ["我的", personal],
        ],
  );
  $("watch").hidden = !!S.blind || !normal;
}
async function openSymbol(item, frames = S.frames, line = false, blind = null) {
  if (!item) return;
  RadarUI.reset();
  ConfluenceUI.reset();
  S.cursorEnd = null;
  disconnect();
  const id = ++S.epoch;
  S.current = item;
  S.frames = frames;
  S.line = line;
  S.blind = blind;
  S.cursor = null;
  S.quote = null;
  S.shapes = [];
  S.undo = [];
  S.pen = null;
  S.offset = null;
  S.drawRev = 0;
  S.canDraw = false;
  S.scan++;
  if (!item.actions) {
    const cap = await api("me/capabilities");
    if (id !== S.epoch) return;
    item.actions = cap.markets
      .filter(
        (g) =>
          g.market === item.market &&
          g.provider === item.provider &&
          (g.instruments === "ALL" || g.instruments.includes(item.id)),
      )
      .flatMap((g) =>
        g.actions.filter(
          (a) =>
            !g.denied.some(
              (d) => d.instrument === item.id && d.actions.includes(a),
            ),
        ),
      );
  }
  nav();
  main.classList.remove("list");
  if (blind) main.classList.add("full");
  else main.classList.remove("full");
  $("active").hidden = false;
  $("empty").hidden = true;
  $("symbol").textContent =
    item.code + (item.kind === "perpetual" ? " 永续" : " 正股");
  $("price").textContent = "—";
  $("origin").textContent = "正在加载…";
  $("info").textContent = "";
  $("evidence").textContent = "核对历史…";
  $("star").hidden = !!blind;
  $("star").textContent = all().some((x) => x.id === item.id)
    ? "已收藏"
    : "收藏";
  $("plots").replaceChildren();
  S.panes = frames.map((frame) => ({ frame, rows: [], status: "加载中" }));
  controls();
  renderList();
  if (!blind && can("bars"))
    guard(async () => {
      const data = await api(drawingPath());
      if (id === S.epoch) {
        S.drawRev = data.revision;
        S.shapes = data.value?.shapes || [];
        S.canDraw = true;
        render();
      }
    });
  if (blind) return replayAt(blind.cutoff, blind.digest);
  await update();
  if (id === S.epoch) connectLive();
}
function controls() {
  const replay = !!S.blind;
  buttons(
    $("frames"),
    replay
      ? [
          ["返回", () => openSymbol(S.current)],
          ["截止 " + time(S.blind.cutoff), () => {}, "on"],
          ["推进一根", advanceReplay],
          ["锁定判断", saveNote],
          ["揭晓", reveal],
        ]
      : Object.entries(choices).map(([f, name]) => [
          name,
          () => openSymbol(S.current, [f === "line" ? "1m" : f], f === "line"),
          (S.line ? "line" : S.frames[0]) === f ? "on" : "",
        ]),
  );
  buttons($("ribbon"), [
    ["解读", () => panel("图表解读", $("evidence").innerHTML)],
    ConfluenceUI.eligible() && ["多周期共振", ConfluenceUI.open, "cf-entry"],
    !replay && ["共振雷达", () => RadarUI.open(), "rd-entry"],
    !replay &&
      can("bars") &&
      can("derive") && ["信号复盘", SignalReview.open, "review-entry"],
    ["最新", latest],
    !replay && ["更早", older],
    [
      "放大",
      () => {
        S.zoom = Math.max(20, chartSize() - 10);
        render();
      },
    ],
    [
      "缩小",
      () => {
        S.zoom = Math.min(mobile() ? 56 : 160, chartSize() + 10);
        render();
      },
    ],
    !replay && ["联动", layoutPanel],
    !replay && ["画线", drawingPanel, S.pen ? "on" : ""],
    ["指标", indicators],
    !replay && ["档案", archive],
    !replay && ["盲盘", startReplay],
    !replay && ["盘口", depth],
  ]);
}
function latest() {
  S.historyJump = null;
  S.cursor = null;
  S.offset = null;
  render();
}
// A continuous timestamp sequence is insufficient if the previous candle's
// final update was lost. Backfill up to the first unverified boundary.
function firstGap(rows) {
  return rows.findIndex((r, i) => i > 0 && (!rows[i - 1].closed || rows[i - 1].end !== r.t));
}
async function load(p, earlier = false) {
  const epoch = S.epoch,
    version = S.version,
    queryArgs = { instrument_id: S.current.id, frame: p.frame };
  if (earlier && p.rows.length) queryArgs.before = p.rows[0].t;
  if (p.loading) return;
  const active = () =>
    epoch === S.epoch && !S.locked && !S.blind &&
    S.current?.id === queryArgs.instrument_id && p.frame === queryArgs.frame;
  function revoke() {
    wipe();
    if (dialog.open) closePanel();
    guard(sync);
  }
  // Both the initial read and any repair belong to the same authorization
  // snapshot. Never let an old response discard a newer chart.
  function accept(data) {
    if (!active()) return false;
    if (S.version !== version || data.authz_version !== version || !can("bars")) {
      revoke();
      return false;
    }
    if (
      (data.instrument_id != null && data.instrument_id !== queryArgs.instrument_id) ||
      (data.frame != null && data.frame !== queryArgs.frame)
    ) {
      p.status = "unknown";
      return false;
    }
    return true;
  }
  p.loading = true;
  try {
    const data = await api("bars?" + query(queryArgs));
    if (!accept(data)) return;
    // A history response may overlap newer trades already on the chart.
    const bars = queryArgs.before == null ? data.bars : data.bars.filter(
      (r) => r?.closed === true && Number.isSafeInteger(r.t) &&
        Number.isSafeInteger(r.end) && r.t < r.end && r.end <= queryArgs.before,
    );
    if (earlier && !bars.length) return;
    const { step, provider } = S.current;
    const merged = util.merge(p.rows, bars, step, provider);
    const gap = provider === "binance" ? firstGap(merged.rows) : -1;
    p.rows = merged.rows;
    p.status = merged.dispute
      ? "disputed"
      : gap > 0
        ? "gap"
        : (data.quality ?? "unknown");
    p.session = data.session;
    if (gap > 0 && !merged.dispute && !earlier && data.quality === "ok") {
      const before = p.rows[gap].t;
      const back = await api("bars?" + query({ ...queryArgs, before }));
      if (
        !accept(back) ||
        p.status !== "gap" ||
        back.quality !== "ok" ||
        !Array.isArray(back.bars) ||
        back.bars.some((r) =>
          r?.closed !== true ||
          !Number.isSafeInteger(r.t) ||
          !Number.isSafeInteger(r.end) ||
          r.t >= r.end ||
          r.end > before
        )
      )
        return;
      const fix = util.merge(p.rows, back.bars, step, provider);
      if (!fix.dispute && firstGap(fix.rows) === -1) {
        p.rows = fix.rows;
        p.status = "ok";
      }
    }
  } catch (e) {
    if (!active()) return;
    if (e.status === 401 || e.status === 403) revoke();
    else if (earlier) tip(e.message);
    else p.status = "offline";
  } finally {
    p.loading = false;
  }
}
async function update() {
  if (
    S.locked ||
    !S.current ||
    S.blind ||
    document.hidden ||
    S.busy === S.epoch
  )
    return;
  const epoch = (S.busy = S.epoch);
  const jobs = [];
  if (
    can("quote") &&
    !(S.quote?.quality === "push" && Date.now() - S.quote.t < 12000)
  )
    jobs.push(
      (async () => {
        try {
          const d = await api(
            "quotes?" + query({ instrument_id: S.current.id }),
          );
          if (epoch !== S.epoch || d.authz_version !== S.version) return;
          const next = d.quotes[S.current.id];
          if (!Number.isSafeInteger(next.t) || next.t <= 0 || next.t < (S.quote?.t || 0)) return;
          // A poll can echo a trade from a now-closed socket. Only the
          // current feed's message handler may restore live status.
          if (S.current.provider === "binance" && next.quality === "push") {
            if (next.t === S.quote?.t) return;
            S.quote = { ...next, quality: "cached", session: d.session };
          } else {
            S.quote = { ...next, session: d.session };
          }
        } catch {
          if (epoch === S.epoch && S.quote?.quality !== "push") S.quote = null;
        }
      })(),
    );
  if (can("bars")) {
    const lower = S.slow && Date.now() - (S.refreshAll || 0) < 15000;
    jobs.push(
      ...S.panes
        .filter((p, i) => !i || !lower || !p.rows.length)
        .map((p) => load(p)),
    );
    if (!lower) S.refreshAll = Date.now();
  } else S.panes.forEach((p) => (p.status = "暂无历史权限"));
  try {
    await Promise.all(jobs);
    if (epoch === S.epoch) render();
  } finally {
    if (epoch === S.epoch) S.busy = null;
  }
}
async function older() {
  const p = first();
  if (!p || p.loading || !p.rows.length || S.blind) return;
  const anchor = p.rows[0].t,
    jumpCancelled = util.pendingJump(S);
  await load(p, true);
  if (first() !== p || jumpCancelled()) return;
  // The live tail can grow or roll over while history is loading.
  const added = p.rows.findIndex((x) => x.t >= anchor);
  if (added > 0) {
    tip("已补入 " + added + " 根，可向左翻页");
    const edge = Math.min(p.rows.length - 1, added + Math.floor(chartSize() / 2));
    S.cursor = S.cursorEnd = null;
    S.offset = p.rows[edge].t;
  }
  render();
}
function overlay(plot, rows, ind) {
  const points = (x) => {
    const i = rows.findIndex((r) => r.t === x[0]);
    return i < 0 ? null : [plot.x(i), plot.y(x[1])];
  };
  let lines = "";
  if (!S.line)
    for (const [key, color] of [
      ["sma", "#c98016"],
      ["ema", "#7955b8"],
    ]) {
      const values = ind[key]
        .map((v, i) =>
          v != null && i >= plot.start ? plot.x(i) + "," + plot.y(v) : "",
        )
        .filter(Boolean);
      lines +=
        '<polyline points="' +
        values.join(" ") +
        '" fill="none" stroke="' +
        color +
        '" stroke-width="1.3"/>';
    }
  if (!S.blind && S.manual)
    for (const d of S.shapes) {
      const [a, b] = d.points.map(points);
      if (!a || (d.points.length > 1 && !b)) continue;
      const [x, y] = a;
      lines +=
        '<g stroke="#3658ad" stroke-dasharray="5 4" stroke-width="1.5" fill="none">';
      if (d.type === "box")
        lines +=
          '<rect x="' +
          Math.min(x, b[0]) +
          '" y="' +
          Math.min(y, b[1]) +
          '" width="' +
          Math.abs(x - b[0]) +
          '" height="' +
          Math.abs(y - b[1]) +
          '"/>';
      else
        lines +=
          '<line x1="' +
          (b ? x : plot.left) +
          '" x2="' +
          (b ? b[0] : plot.right) +
          '" y1="' +
          y +
          '" y2="' +
          (b ? b[1] : y) +
          '"/>';
      lines +=
        '</g><text fill="#3658ad" x="' +
        Math.max(plot.left, x) +
        '" y="' +
        (y - 5) +
        '">本人</text>';
    }
  return '<svg class="overlay" width="100%" height="100%">' + lines + "</svg>";
}
function render() {
  if (S.locked || !S.current || document.hidden || !first()) return;
  const start = performance.now(),
    q = S.quote,
    p = first();
  if (
    S.current.provider === "binance" &&
    ["push", "snapshot", "cached"].includes(q?.quality) &&
    Date.now() - q.t > 15000
  )
    q.quality = "stale";
  $("price").textContent = fmt(S.blind ? p.rows.at(-1)?.c : q?.price);
  $("origin").textContent = [
    S.current.provider,
    S.current.quote_ccy,
    S.blind
      ? "回放收盘"
      : q
        ? (qualities[q.quality] || "待核实") +
          " · " +
          (q.clock === "batch" ? "批次" : "成交") +
          " " +
          time(q.t)
        : "暂无可核对报价",
    {
      closed: "休市",
      unknown: "时段待核实",
      auction: "集合竞价",
      break: "午休",
      halted: "停牌",
    }[p.session || q?.session] || "",
    qualities[p.status] || p.status,
  ]
    .filter(Boolean)
    .join(" · ");
  const root = $("plots");
  root.classList.toggle("multiple", S.panes.length > 1);
  root.replaceChildren(...S.panes.map(() => document.createElement("div")));
  $("info").textContent = "";
  if (!p.rows.length || !can("bars")) {
    ConfluenceUI.reset();
    $("evidence").textContent = "暂无可分析的历史";
  }
  S.panes.forEach((pane, k) => {
    const el = root.children[k],
      rows =
        !k && S.offset ? pane.rows.filter((x) => x.t <= S.offset) : pane.rows;
    if (!rows.length || !can("bars")) {
      el.textContent =
        choices[pane.frame] + " · " + (qualities[pane.status] || pane.status);
      return;
    }
    if (el.clientHeight < 100) return;
    const derived = can("derive") && pane.status === "ok";
    const result = derived
      ? AtlasEngine.analyse(rows, S.current.step)
      : { events: [], zones: [], tracking: [], atr: 0 };
    const study = AtlasStudies.inspect(rows, result, {
      line: S.line,
      market: S.current.market,
    });
    const auto = derived && S.auto;
    const plot = AtlasChart.draw({
      timeLabel: axisTime,
      rows,
      result,
      width: el.clientWidth,
      height: el.clientHeight,
      study,
      limit: chartSize(),
      line: S.line,
      visible: [auto, auto, auto, derived && S.line, auto],
      mini: k > 0,
    });
    const ind = util.studies(
      rows.map((r) => r.c),
      S.params,
    );
    pane.display = { plot, rows, result, ind, derived, study };
    el.innerHTML =
      plot.svg +
      (!k && derived ? overlay(plot, rows, ind) : "") +
      '<span class="paneltag"></span>';
    el.onpointerdown = (e) => {
      S.historyJump = null;
      pane.down = e.clientX;
      pane.when = Date.now();
      el.setPointerCapture(e.pointerId);
    };
    el.onpointermove = (e) => {
      if (e.buttons && !S.pen && Date.now() - pane.when > 200) {
        const touched = rows[plot.at(e.offsetX)];
        locate(touched.t, touched.end);
      }
    };
    el.onpointerup = (e) =>
      guard(async () => {
        const bounds = el.getBoundingClientRect(),
          i = plot.at(e.clientX - bounds.left),
          row = rows[i],
          dx = e.clientX - pane.down;
        if (S.pen && !k) {
          const lo = rows[plot.start].c,
            dy = plot.y(lo + 1) - plot.y(lo);
          const value = lo + (e.clientY - bounds.top - plot.y(lo)) / dy;
          if (!(value > 0)) return;
          S.pen.points.push([row.t, +value.toPrecision(10)]);
          if (S.pen.points.length === (S.pen.type === "line" ? 1 : 2)) {
            const d = S.pen;
            S.pen = null;
            controls();
            if (confirm("保存本人画线？")) await saveShapes([...S.shapes, d]);
          } else tip("请点第二个锚点");
        } else if (
          !k &&
          Math.abs(dx) > 35 &&
          Date.now() - pane.when < 900 &&
          !S.blind &&
          !S.line
        ) {
          const j = pane.rows.findIndex((x) => x.t === rows.at(-1).t);
          const next = Math.min(
            pane.rows.length - 1,
            Math.max(chartSize() - 1, j - Math.round(dx / 5)),
          );
          S.offset = pane.rows[next]?.t;
          render();
          if (next <= chartSize() && dx > 0 && !p.loading) {
            await load(p, true);
            if (first() === p) render();
          }
        } else locate(row.t, row.end);
      });
  });
  locate(S.cursor, S.cursorEnd);
  if (performance.now() - start > 120 && S.panes.length > 1) {
    S.slow = true;
    tip("绘制耗时较高，已降低刷新频率，可切回单图");
  }
}
function locate(t, end) {
  S.cursor = t;
  S.cursorEnd = t == null ? null : (end ?? null);
  S.panes.forEach((pane, k) => {
    const { plot, rows, result, ind, derived, study } = pane.display || {},
      el = $("plots").children[k];
    if (!plot || !el?.querySelector(".guide")) return;
    const i = t == null ? rows.length - 1 : util.locate(rows, t),
      r = rows[i],
      pending = util.linkedPending(r, t, end);
    el.querySelector(".guide").innerHTML =
      t == null || pending ? "" : plot.guide(i);
    const label = el.querySelector(".paneltag");
    if (S.panes.length > 1) {
      const value = !r ? "空档" : pending ? "当时未收盘" : fmt(r.c) + " " + barVersion(r);
      label.textContent = choices[pane.frame] + "  " + value;
    } else {
      label.textContent = r ? "" : "空档";
    }
    if (k) return;
    const validTime = t == null || (Number.isSafeInteger(end) && end > t);
    ConfluenceUI.follow(rows, validTime ? i : -1);
    if (pending) {
      $("info").textContent = "所选时刻，主图这根 K 线尚未收盘";
      $("evidence").textContent = "请选择前一根已收盘的主图 K 线查看解读";
      return;
    }
    if (!r) {
      $("info").textContent = "当前时段没有可核对的柱";
      $("evidence").textContent = "请选择有行情的时段";
      return;
    }
    $("info").textContent = [
      time(r.t),
      barVersion(r),
      "开 " + fmt(r.o),
      "高 " + fmt(r.h),
      "低 " + fmt(r.l),
      "收 " + fmt(r.c),
      "量 " + fmt(r.v),
    ].join("  ");
    if (!derived) {
      $("evidence").textContent = "暂无分析授权或行情质量待核实，暂停确认";
      return;
    }
    const events = result.events
      .filter((e) => e.i <= i)
      .slice(-8)
      .reverse();
    const prefix = i === rows.length - 1 ? rows : rows.slice(0, i + 1);
    const active =
      prefix === rows ? result : AtlasEngine.analyse(prefix, S.current.step);
    const info =
      prefix === rows
        ? study
        : AtlasStudies.inspect(prefix, active, {
            line: S.line,
            market: S.current.market,
          });
    const levels = util.levels(active.zones, r.c, S.current.step);
    const html =
      '<div class="card tint"><strong>' +
      esc((r.closed ? "" : "暂 · ") + info.title) +
      "</strong>" +
      esc(info.notes.join(" · ")) +
      "</div>" +
      levelCard(levels, r) +
      '<div class="card">' +
      ["sma", "ema", "macd", "dif", "signal", "rsi"]
        .map(
          (x) =>
            '<div class="row"><span class="grow">' +
            x.toUpperCase() +
            "</span><b>" +
            fmt(ind[x][i]) +
            "</b></div>",
        )
        .join("") +
      "</div><h3>收盘事件 · 规则 1</h3>" +
      events.map((e) => evidence(e)).join("");
    if ($("evidence").innerHTML !== html) $("evidence").innerHTML = html;
  });
}
function liveLevels() {
  return (
    !S.blind &&
    S.cursor == null &&
    S.offset == null &&
    first()?.status === "ok" &&
    ["notify", "store", "quote", "derive"].every(can) &&
    all().some((x) => x.id === S.current.id && x.available)
  );
}
function levelCard(levels, r) {
  const live = liveLevels();
  const parts = ["h", "l"].map((side) => {
    const z = levels.find((v) => v.side === side),
      high = side === "h";
    const label = high ? "压力" : "支撑";
    const start =
      '<div class="zone ' +
      (high ? "resistance" : "support") +
      '"><div class="row"><span class="grow">' +
      label +
      "</span>";
    if (!z) return start + "<small>暂无确认区域</small></div></div>";
    const state = z.beyond
      ? "越界待确认"
      : z.gap === 0
        ? "区间内"
        : "距离 " +
          (z.percent < 0.01 ? "&lt;0.01" : z.percent.toFixed(2)) +
          "%";
    const action =
      live && z.target
        ? '<button type="button" data-side="' +
          side +
          '" data-target="' +
          z.target +
          '" data-epoch="' +
          S.epoch +
          '" aria-label="' +
          label +
          '位提醒">设提醒</button>'
        : "";
    return (
      start +
      "<small>" +
      state +
      "</small>" +
      action +
      "</div><b>" +
      fmt(z.low) +
      " – " +
      fmt(z.high) +
      "</b></div>"
    );
  });
  return (
    '<section class="levels"><h3>最近关键位 · ' +
    choices[first().frame] +
    "</h3><small>" +
    (S.cursor != null || S.offset != null || S.blind ? "历史 · " : "") +
    (r.closed ? "收盘价 " : "未收盘价 ") +
    fmt(r.c) +
    "</small>" +
    parts.join("") +
    "</section>"
  );
}
function draftLevel(e) {
  const b = e.target.closest("button[data-side]");
  if (!b) return;
  const data = b.dataset,
    pane = first(),
    display = pane?.display;
  const current = pane?.rows.at(-1);
  const level =
    current &&
    display &&
    liveLevels() &&
    util
      .levels(
        AtlasEngine.analyse(pane.rows, S.current.step).zones,
        current.c,
        S.current.step,
      )
      .find((z) => z.side === data.side);
  if (
    !liveLevels() ||
    +data.epoch !== S.epoch ||
    !level?.target ||
    level.target !== +data.target
  ) {
    tip("图表已变化，请回到最新行情重新查看关键位");
    return;
  }
  guard(() =>
    alertPanel({
      id: S.current.id,
      frame: pane.frame,
      mode: level.mode,
      target: level.target,
      label:
        (level.side === "h" ? "压力" : "支撑") +
        (level.gap ? "区边缘" : "区外一档") +
        " · " +
        fmt(level.low) +
        " – " +
        fmt(level.high),
    }),
  );
}
$("evidence").addEventListener("click", draftLevel);
$("content").addEventListener("click", draftLevel);
function evidence(e) {
  const z = e.zone || e,
    high = z.side === "h";
  return (
    '<div class="card"><strong>' +
    esc(e.title) +
    "</strong><small>" +
    time(e.t) +
    "</small><p>" +
    fmt(z.low) +
    " – " +
    fmt(z.high) +
    "</p><p>触点 " +
    (e.zone
      ? [z.a, z.b].map((j) => time(first().display.rows[j].t)).join(" / ")
      : [z.a, z.b].map(time).join(" / ")) +
    "</p><p>缓冲 " +
    fmt(e.atr * 0.1) +
    " · 量比 " +
    (e.ratio == null
      ? "不可比"
      : fmt(e.ratio) + (e.ratio >= 1.5 ? " 放量" : "")) +
    "</p><p>越界后 10 根内，收盘" +
    (high ? "低于 " + fmt(z.low) : "高于 " + fmt(z.high)) +
    " 为反证。</p></div>"
  );
}
$("plots").onkeydown = (e) => {
  if (
    !["ArrowLeft", "ArrowRight", "Escape"].includes(e.key) ||
    !first()?.display
  )
    return;
  e.preventDefault();
  if (e.key === "Escape") return latest();
  const { rows, plot } = first().display;
  let i = S.cursor == null ? rows.length - 1 : util.locate(rows, S.cursor);
  i = Math.max(
    plot.start,
    Math.min(rows.length - 1, i + (e.key === "ArrowLeft" ? -1 : 1)),
  );
  locate(rows[i].t, rows[i].end);
};
new ResizeObserver(() => {
  if (!S.locked && S.current) render();
}).observe($("plots"));
async function layoutPanel() {
  const revData = await api(layoutPath());
  panel(
    "多周期联动",
    '<p>最多四个周期，点击一根柱后核对同一时点。</p><div class="row wrap">' +
      Object.entries(choices)
        .slice(1)
        .map(
          ([f, l]) =>
            '<label><input type="checkbox" name="frame" value="' +
            f +
            '" ' +
            (S.frames.includes(f) ? "checked" : "") +
            ">" +
            l +
            "</label>",
        )
        .join("") +
      '</div><label><input type="checkbox" id="manual" ' +
      (S.manual ? "checked" : "") +
      '>本人画线</label><label><input type="checkbox" id="automatic" ' +
      (S.auto ? "checked" : "") +
      ">结构标注</label>",
    [
      [
        "保存到本设备类型",
        async () => {
          const value = {
            frames: pick("frame"),
            manual: $("manual").checked,
            auto: $("automatic").checked,
          };
          await api(layoutPath(), { value }, "PUT", rev(revData.revision));
          Object.assign(S, value);
          closePanel();
          await openSymbol(S.current, value.frames);
        },
        "primary",
      ],
    ],
  );
}
async function saveShapes(shapes, undo = false) {
  const e = S.epoch;
  try {
    const out = await api(
      drawingPath(),
      { value: { shapes } },
      "PUT",
      rev(S.drawRev),
    );
    if (e !== S.epoch) return;
    if (!undo) S.undo = [...S.undo.slice(-19), S.shapes];
    else S.undo.pop();
    S.shapes = shapes;
    S.drawRev = out.revision;
    closePanel();
    render();
  } catch (err) {
    if (err.status === 412 && confirm("另一台设备修改了图层，重新读取？")) {
      closePanel();
      await openSymbol(S.current);
    } else throw err;
  }
}
function drawingPanel() {
  if (!S.canDraw || !can("derive") || S.line)
    throw Error("请在获准的 K 线图上画线");
  panel(
    "本人画线",
    '<p>选择工具，在图中点选锚点。画线独立保存，不参与系统信号。</p><div class="row" id="pen"></div><div id="layers"></div>',
    [
      S.undo.length && ["撤销上一步", () => saveShapes(S.undo.at(-1), true)],
      [
        "取消工具",
        () => {
          S.pen = null;
          closePanel();
          controls();
        },
      ],
    ],
  );
  for (const [k, n] of Object.entries({
    line: "水平线",
    trend: "趋势线",
    box: "矩形",
  }))
    $("pen").append(
      btn(n, () => {
        S.manual = true;
        S.pen = { type: k, points: [], locked: false };
        closePanel();
        controls();
        tip("点击图表定位");
      }),
    );
  S.shapes.forEach((d, i) => {
    const row = document.createElement("div");
    row.className = "cell";
    row.textContent = fmt(d.points[0][1]);
    const patch = (change) =>
      saveShapes(S.shapes.map((x, j) => (j === i ? { ...x, ...change } : x)));
    row.append(
      btn(d.locked ? "解锁" : "锁定", () => patch({ locked: !d.locked })),
    );
    if (!d.locked)
      row.append(
        btn("编辑", () => {
          const next = prompt(
            "锚点价格，以逗号分隔",
            d.points.map((p) => p[1]).join(","),
          );
          if (next)
            return patch({
              points: d.points.map(([t], j) => [t, +next.split(",")[j]]),
            });
        }),
        btn("删除", () => saveShapes(S.shapes.filter((_, j) => j !== i))),
      );
    $("layers").append(row);
  });
}
async function indicators() {
  const path = "me/settings/templates",
    data = await api(path);
  const save = async (value) => {
    await api(path, { value }, "PUT", rev(data.revision));
    return indicators();
  };
  function read() {
    return Object.fromEntries(
      Object.keys(util.defaults).map((k) => [k, Number($("param" + k).value)]),
    );
  }
  panel(
    "指标与模板",
    Object.keys(util.defaults)
      .map(
        (k) =>
          "<label>" +
          k.toUpperCase() +
          '<input type="number" min="2" max="250" id="param' +
          k +
          '" value="' +
          S.params[k] +
          '"></label>',
      )
      .join("") + '<div id="templates"></div>',
    [
      [
        "恢复默认",
        () => {
          S.params = { ...util.defaults };
          closePanel();
          render();
        },
      ],
      [
        "另存模板",
        () => {
          const name = prompt("模板名称");
          if (name) return save([...data.value, { name, value: read() }]);
        },
      ],
      [
        "应用",
        () => {
          const p = read();
          if (
            p.fast >= p.slow ||
            Object.values(p).some(
              (n) => !Number.isInteger(n) || n < 2 || n > 250,
            )
          )
            throw Error("检查参数范围和快慢线");
          S.params = p;
          closePanel();
          render();
        },
        "primary",
      ],
    ],
  );
  data.value.forEach((v, i) => {
    const row = document.createElement("div");
    row.className = "cell";
    row.append(
      btn(v.name, () => {
        S.params = v.value;
        closePanel();
        render();
      }),
      btn("改名", () => {
        const name = prompt("模板名称", v.name);
        if (name)
          return save(data.value.map((x, j) => (i === j ? { ...v, name } : x)));
      }),
      btn("删除", () => save(data.value.filter((x, j) => j !== i))),
    );
    $("templates").append(row);
  });
}

// A single connection follows the selected contract. Snapshot fallback keeps its own clock.
function disconnect() {
  S.feed?.close();
  S.feed = null;
  if (S.current?.provider === "binance" && S.quote?.quality === "push")
    S.quote.quality = "offline";
  clearTimeout(S.retry);
  clearTimeout(S.paint);
  S.paint = S.retry = null;
}
function connectLive() {
  disconnect();
  if (
    S.locked ||
    document.hidden ||
    S.blind ||
    S.current?.provider !== "binance" ||
    !can("quote") ||
    !window.EventSource
  )
    return;
  const epoch = S.epoch,
    p = first();
  const feed = (S.feed = new EventSource(
    "/api/v1/live?" + query({ instrument_id: S.current.id, frame: p.frame }),
  ));
  feed.onmessage = (event) => {
    if (feed !== S.feed || epoch !== S.epoch || S.blind) return;
    const { version, quote, bar } = JSON.parse(event.data);
    if (version !== S.version) {
      wipe();
      guard(sync);
      return;
    }
    if (quote && quote.t >= (S.quote?.t || 0)) S.quote = quote;
    if (bar && can("bars") && p.rows.length) {
      const combined = util.merge(p.rows, [bar], S.current.step, S.current.provider);
      const prev = p.rows.at(-1);
      if (combined.dispute) p.status = "disputed";
      if (bar.t > prev.end || (bar.t === prev.end && !prev.closed))
        p.status = "gap";
      p.rows = combined.rows.slice(-4000);
    }
    if (!S.paint)
      S.paint = setTimeout(
        () => {
          S.paint = null;
          if (S.epoch === epoch) render();
        },
        S.slow ? 1500 : 450,
      );
  };
  feed.onerror = () => {
    if (feed !== S.feed) return;
    disconnect();
    if (!S.locked) {
      render();
      S.retry = setTimeout(connectLive, 10000);
    }
  };
}
window.addEventListener("atlas-lock", disconnect);
window.addEventListener("pagehide", disconnect);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return disconnect();
  if (S.current && !S.locked) render();
  connectLive();
});
