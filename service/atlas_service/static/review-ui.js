/* Shared account / local UI. Keep a read-only snapshot while the live chart moves. */
"use strict";
const SignalReview = (() => {
  const rule = AtlasReview;
  const names = {
    held: "未失效",
    failed: "已失效",
    pending: "观察中",
    unknown: "无法评价",
  };
  const label = (r) => (r.kind === "up" ? "突破" : "跌破");
  const volume = (r) =>
    r.ratio == null ? "量比缺失" : "量比 " + r.ratio.toFixed(2) + "×";
  const zone = (r) =>
    (r.kind === "up" ? "压力" : "支撑") +
    " " +
    fmt(r.low) +
    " – " +
    fmt(r.high);
  const header = (ctx) =>
    '<div class="review-meta"><b>' +
    esc(ctx.item.code) +
    " · " +
    choices[ctx.frame] +
    "</b><span>本地时间 · 截至 " +
    time(ctx.rows.at(-1).end) +
    "</span></div>";
  const version = (ctx) =>
    '<div class="review-source" title="' +
    ctx.hash +
    '">结构 1 · 数据版本 ' +
    ctx.hash.slice(0, 12) +
    " · " +
    ctx.rows.length +
    " 根收盘柱</div>";
  const allowed = () => !S.locked && !S.blind && S.me?.role !== "auditor";
  let observer;
  function cleanup() {
    observer?.disconnect();
    observer = null;
    if ($("reviewScreen")) {
      $("content").replaceChildren();
      $("foot").replaceChildren();
    }
  }
  dialog.addEventListener("close", () => {
    if (!dialog.open) cleanup();
  });
  window.addEventListener("atlas-lock", cleanup);
  function show(title, html, actions = []) {
    cleanup();
    return panel(title, '<div id="reviewScreen">' + html + "</div>", actions);
  }
  async function capture(item, frame, source, quality, limits, epoch, ticket) {
    const result = rule.collect(source, {
      quality,
      ...limits,
      tick: item.step,
      continuous: ["binance", "csv"].includes(item.provider),
    });
    if (!result.rows.length) throw Error("当前时点还没有已收盘 K 线");
    const hash = await rule.version(result.rows, item, frame);
    if (epoch !== S.epoch || ticket !== modalID || !allowed()) return;
    return {
      ...result,
      hash,
      item,
      frame,
      epoch,
      filters: { side: "all", volume: false, state: "all" },
    };
  }
  async function open() {
    const pane = first();
    if (!allowed() || !S.current || !pane || !can("bars") || !can("derive"))
      throw Error("当前无法读取复盘数据");
    const cutoff = Math.min(S.cursor ?? Infinity, S.offset ?? Infinity);
    const end = S.cursor == null ? null : S.cursorEnd;
    if (end != null && (!Number.isSafeInteger(end) || end <= S.cursor))
      throw Error("联动收盘时刻无效，请重新选择 K 线");
    const ctx = await capture(
      S.current,
      pane.frame,
      pane.rows,
      pane.status,
      { cutoff, closedBy: end == null ? Infinity : Math.min(end, Date.now()) },
      S.epoch,
      ++modalID,
    );
    if (ctx) list(ctx);
  }
  function list(ctx) {
    if (!allowed() || ctx.epoch !== S.epoch) return;
    const f = ctx.filters;
    show(
      "信号复盘",
      header(ctx) +
        '<div class="review-filter"><select id="reviewSide" aria-label="信号方向">' +
        options({ all: "全部方向", up: "向上突破", down: "向下跌破" }, f.side) +
        "</select>" +
        '<label><input type="checkbox" id="reviewVolume" ' +
        (f.volume ? "checked" : "") +
        ">仅放量 ≥ 1.5×</label></div>" +
        '<div id="reviewStats" aria-live="polite"></div>' +
        '<details class="review-help"><summary>如何判定失效</summary><p>突破后收盘低于原压力区下沿，或跌破后收盘高于原支撑区上沿，记为失效。触边、影线越界不计。回踩后仍会跟踪至第 10 根。</p><p>只统计预热 140 根后的确认信号，每个区域单独计数。观察未满 10 根或数据不全时不进分母。量比取确认柱成交量除以前 20 根成交量中位数。统计仅描述历史结构，不能用作交易胜率。</p></details>' +
        '<div class="row review-result"><strong id="reviewCount"></strong><select id="reviewState" aria-label="筛选明细">' +
        options({ all: "全部结果", ...names }, f.state) +
        "</select></div>" +
        '<div id="reviewList"></div>' +
        version(ctx),
    );
    const update = () => {
      f.side = $("reviewSide").value;
      f.volume = $("reviewVolume").checked;
      f.state = $("reviewState").value;
      const { count, rate, complete, shown } = rule.summary(ctx.records, f);
      const stats = $("reviewStats");
      stats.innerHTML =
        '<div class="review-score"><span>10 根内未失效率</span><strong>' +
        (rate == null ? "—" : (rate * 100).toFixed(1) + "%") +
        "</strong><span>" +
        count.held +
        " / " +
        complete +
        " 个完整样本" +
        (complete > 0 && complete < 20 ? " · 样本少" : "") +
        "</span></div>" +
        '<div class="review-bars">' +
        Object.entries(count)
          .map(
            ([key, n]) =>
              '<div class="review-metric ' +
              key +
              '"><span>' +
              names[key] +
              "</span><b>" +
              n +
              "</b></div>",
          )
          .join("") +
        "</div>";
      $("reviewCount").textContent = "信号明细 · " + shown.length;
      const host = $("reviewList");
      host.replaceChildren();
      if (!shown.length) {
        const n = rule.warmup + 1 - ctx.rows.length;
        host.innerHTML =
          '<p class="review-empty">' +
          (n > 0
            ? "还需 " + n + " 根收盘柱完成预热，可在主图点「更早」。"
            : ctx.records.length
              ? "当前条件没有匹配的信号"
              : "当前范围没有已确认的突破或跌破，可加载更早的 K 线。") +
          "</p>";
        return;
      }
      let cursor = 0;
      function addPage() {
        for (const r of shown.slice(cursor, cursor + 20)) {
          const el = document.createElement("article");
          el.className = "review-item";
          const title = r.failure
            ? "第 " + r.failure + " 根失效"
            : r.retest
              ? "第 " +
                r.retest +
                " 根" +
                (r.kind === "up" ? "回踩守住" : "反抽受阻")
              : r.state === "unknown"
                ? "数据不连续"
                : r.steps.length + " / 10 根";
          el.innerHTML =
            '<div class="review-meta"><div><b class="review-direction ' +
            r.kind +
            '">' +
            label(r) +
            "</b> " +
            time(r.confirmed) +
            '</div><span class="review-status ' +
            r.state +
            '">' +
            names[r.state] +
            "</span></div>" +
            '<div class="review-evidence"><b>确认价 ' +
            fmt(r.c) +
            "</b><span>" +
            zone(r) +
            "</span><span>" +
            volume(r) +
            "</span></div>" +
            '<div class="review-bottom"><div class="review-track" aria-hidden="true">' +
            Array.from(
              { length: rule.horizon },
              (_, j) =>
                '<i class="' +
                (r.steps[j]
                  ? r.failure && r.failure <= j + 1
                    ? "crossed"
                    : r.steps[j]
                  : "") +
                '"></i>',
            ).join("") +
            "</div><span>" +
            title +
            "</span></div>";
          if (r.state !== "unknown") {
            const button = btn(
              "回看确认",
              () => {
                ctx.scroll = dialog.scrollTop;
                ctx.pages = Math.ceil(cursor / 20);
                detail(ctx, r, () => list(ctx));
              },
              "review-action",
            );
            el.lastElementChild.append(button);
          }
          host.append(el);
        }
        cursor += 20;
        if (cursor < shown.length)
          host.append(
            btn(
              "显示更多",
              () => {
                host.lastElementChild.remove();
                addPage();
              },
              "review-action",
            ),
          );
      }
      for (let k = 0; k < (ctx.pages || 1) && cursor < shown.length; k++)
        addPage();
    };
    $("reviewSide").onchange =
      $("reviewVolume").onchange =
      $("reviewState").onchange =
        () => {
          ctx.pages = 1;
          ctx.scroll = 0;
          update();
        };
    update();
    dialog.scrollTop = ctx.scroll || 0;
  }
  function detail(ctx, r, back, origin = "") {
    if (!allowed() || ctx.epoch !== S.epoch || r.state === "unknown") return;
    let step = 0;
    const max = r.steps.length;
    const ticket = show(
      label(r) + "确认 · 逐根回看",
      '<div class="review-meta"><b>' +
        esc(ctx.item.code) +
        " · " +
        choices[ctx.frame] +
        "</b><span>" +
        time(r.confirmed) +
        " 确认</span></div>" +
        '<div class="review-evidence"><b>确认价 ' +
        fmt(r.c) +
        "</b><span>" +
        zone(r) +
        "</span><span>" +
        volume(r) +
        "</span></div>" +
        '<div id="reviewPlot" role="img" aria-label="截至所选收盘柱的历史 K 线"></div>' +
        '<div id="reviewStep" aria-live="polite"></div>' +
        '<div class="review-slider"><span>确认</span><input id="reviewRange" type="range" min="0" max="' +
        max +
        '" value="0" aria-label="确认后根数" ' +
        (max ? "" : "disabled") +
        "><span>" +
        max +
        " 根</span></div>" +
        '<div class="review-source">' +
        esc(origin) +
        " 本地时间 · 横轴为开盘时间 · 触点 " +
        time(r.a) +
        " / " +
        time(r.b) +
        "</div>" +
        version(ctx),
      [
        [origin ? "返回记录" : "返回明细", back],
        max > 0 && [
          r.failure ? "定位失效" : "观察末尾",
          () => seek(r.failure || max),
          "review-action",
        ],
        ["上一根", () => seek(step - 1)],
        ["下一根", () => seek(step + 1), "primary"],
      ],
    );
    const plot = $("reviewPlot"),
      range = $("reviewRange");
    const next = $("foot").lastElementChild,
      previous = next.previousElementSibling;
    next.onclick = () => seek(step + 1);
    previous.onclick = () => seek(step - 1);
    function draw() {
      if (
        ticket !== modalID ||
        !allowed() ||
        !plot.isConnected ||
        !plot.clientWidth
      )
        return;
      next.disabled = step >= max;
      previous.disabled = step === 0;
      const rows = ctx.rows.slice(0, r.i + step + 1),
        result = AtlasEngine.analyse(rows, ctx.item.step);
      const focus = result.events.find(
        (e) =>
          e.i === r.i &&
          e.kind === r.kind &&
          rule.same(r, rule.evidence(e, rows)),
      );
      if (!focus) {
        plot.textContent = "无法匹配原始区域";
        return;
      }
      const chart = AtlasChart.draw({
        timeLabel: axisTime,
        rows,
        result,
        focus,
        mini: true,
        width: plot.clientWidth,
        height: plot.clientHeight,
        limit: plot.clientWidth < 480 ? 32 : 58,
      });
      if (step) {
        const x = chart.x(r.i),
          y = chart.y(r.kind === "up" ? r.low : r.high);
        if (y >= chart.top && y <= chart.bottom) {
          const guide =
            '<path d="M' +
            x +
            " " +
            y +
            " H" +
            chart.right +
            '" fill="none" stroke="#bf7a2f" stroke-width="1.5" stroke-dasharray="4 3"/>';
          chart.svg = chart.svg.replace("</svg>", guide + "</svg>");
        }
      }
      plot.innerHTML = chart.svg;
      const last = rows.at(-1);
      const note = !step
        ? "确认柱"
        : r.failure && r.failure <= step
          ? "第 " + r.failure + " 根已失效"
          : step === rule.horizon
            ? "10 根内未失效"
            : r.retest === step
              ? r.kind === "up"
                ? "回踩守住"
                : "反抽受阻"
              : "观察中";
      $("reviewStep").innerHTML =
        '<div class="review-meta"><b>' +
        (step ? "第 " + step + " / 10 根 · " : "") +
        note +
        "</b><span>收 " +
        fmt(last.c) +
        "</span></div><p>" +
        time(last.t) +
        " 开盘 · " +
        time(last.end) +
        " 收盘 · 失效条件为收盘" +
        (r.kind === "up" ? "低于 " + fmt(r.low) : "高于 " + fmt(r.high)) +
        (step === max && max < 10 ? " · 尚未满 10 根" : "") +
        "</p>";
    }
    function seek(n) {
      step = Math.max(0, Math.min(max, n));
      range.value = String(step);
      draw();
    }
    range.oninput = () => seek(+range.value);
    observer = new ResizeObserver(draw);
    observer.observe(plot);
    draw();
  }
  async function stored(id, frame, record, origin, back) {
    if (
      !allowed() ||
      !rule.direction(record?.kind) ||
      !Object.hasOwn(choices, frame) ||
      frame === "line"
    )
      return;
    const resolveItem = () =>
      id === S.current?.id ? S.current : all().find((x) => x.id === id);
    const permitted = (x) =>
      x?.available && ["bars", "derive", "store"].every((a) => x.actions?.includes(a));
    const item = resolveItem();
    if (!permitted(item)) throw Error("请先核对当前权限与自选品种");
    const now = Date.now();
    if (
      !Number.isSafeInteger(record.t) ||
      !Number.isSafeInteger(record.confirmed) ||
      record.t <= 0 ||
      record.confirmed <= record.t ||
      record.confirmed > now
    )
      throw Error("原始收盘时刻无效，无法核对");
    const epoch = S.epoch,
      version = S.version,
      ticket = ++modalID,
      step = item.step,
      provider = item.provider;
    const active = () => {
      const current = resolveItem();
      return allowed() && epoch === S.epoch && ticket === modalID &&
        version === S.version && permitted(current) &&
        current.provider === provider && current.step === step;
    };
    const args = { instrument_id: item.id, frame };
    const duration = record.confirmed - record.t;
    // Anchor both the request and the resulting version to the same window.
    // Equity breaks include weekends. Never reuse the alert's cached candles.
    const before = record.confirmed + duration * (provider === "binance" ? 12 : 60);
    if (before < now) args.before = before;
    const data = await api(
      "bars?" + query(args),
      undefined,
      "GET",
      provider === "binance" ? { "Cache-Control": "no-cache" } : {},
    );
    if (!active()) return;
    if (data.authz_version !== version) throw Error("权限已变化，请重新加载");
    if (
      (data.instrument_id != null && data.instrument_id !== id) ||
      (data.frame != null && data.frame !== frame)
    )
      throw Error("返回标的或周期不符，保留原记录");
    const ctx = await capture(
      item,
      frame,
      data.bars,
      data.quality ?? "unknown",
      { closedBy: args.before ?? now },
      epoch,
      ticket,
    );
    if (!ctx || !active()) return;
    const hit = ctx.records.find((x) => rule.same(x, record));
    if (!hit || hit.state === "unknown")
      throw Error("历史已变化或覆盖不足，保留原记录，不推断结果");
    detail(ctx, hit, back, origin);
  }
  return { open, stored };
})();
