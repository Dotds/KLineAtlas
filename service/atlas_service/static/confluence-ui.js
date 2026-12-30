/* One in-memory comparison per active instrument and permission epoch. */
"use strict";
const ConfluenceUI = (() => {
  const C = AtlasConfluence,
    cache = new Map();
  const name = { "15m": "15 分钟", "1h": "1 小时", "4h": "4 小时" };
  const side = (z) => (z.side === "l" ? "支撑" : "压力");
  const color = (z) => (z.side === "l" ? "#068875" : "#c67b12");
  const range = (z) =>
    z.low === z.high ? money(z.low) : money(z.low) + " – " + money(z.high);
  const money = (n) =>
    n.toLocaleString("en-US", {
      maximumFractionDigits: Math.min(
        12,
        Math.max(2, Math.ceil(-Math.log10(S.current.step)) + 1),
      ),
    });
  const stamp = (t) => axisTime(t).slice(5);
  const eligible = () =>
    !S.locked &&
    !S.blind &&
    !!S.current &&
    S.current.provider !== "csv" &&
    can("bars") &&
    can("derive");
  const live = (slot) =>
    slot === active &&
    !document.hidden &&
    eligible() &&
    S.epoch === slot.epoch &&
    S.version === slot.version &&
    S.current.id === slot.id;
  let active,
    timer,
    observer,
    showBands = true;
  function clearDialog() {
    observer?.disconnect();
    observer = null;
    if ($("cfScreen")) {
      $("content").replaceChildren();
      $("foot").replaceChildren();
    }
  }
  function reset() {
    clearTimeout(timer);
    active = null;
    cache.clear();
    $("cfLayer")?.remove();
    const card = $("cfBrief");
    if (card) {
      card.hidden = true;
      card.replaceChildren();
    }
    if ($("cfScreen")) {
      if (dialog.open) closePanel();
      clearDialog();
    }
  }
  dialog.addEventListener("close", () => {
    if (!dialog.open) clearDialog();
  });
  window.addEventListener("atlas-lock", reset);
  window.addEventListener("pagehide", reset);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) reset();
  });
  function inspect(slot, frame, source, quality) {
    return C.inspect(frame, source, {
      step: slot.step,
      cutoff: slot.cutoff,
      continuous: slot.continuous,
      quality,
    });
  }
  async function read(slot, frame) {
    const end = slot.continuous ? C.boundary(frame, slot.cutoff) : slot.cutoff;
    const pane = S.panes.find((p) => p.frame === frame);
    if (pane && pane.status !== "ok" && !slot.history) {
      cache.delete(frame);
      throw Error(qualities[pane.status] || "行情待核对");
    }
    const prior = cache.get(frame);
    const sameWindow = prior?.end === end;
    if (sameWindow && prior.part && Date.now() < prior.until) return prior.part;
    let part;
    // Keep a failed recheck pending until this window is verified by the
    // source. Otherwise the next automatic retry can revive the old chart.
    const pending = sameWindow && prior.pending;
    const requireSource = slot.recheck || pending;
    if (!requireSource && pane?.status === "ok" && pane.rows.length >= C.warmup) {
      if (slot.continuous || !slot.history) {
        try {
          part = inspect(slot, frame, pane.rows, "ok");
        } catch {
          /* Ask the authorized source to fill the exact window. */
        }
      }
    }
    if (!part) {
      const args = { instrument_id: slot.id, frame };
      if (slot.continuous || slot.history) args.before = end;
      // The trial keeps raw history for 90s. Revalidate it normally (a
      // just-closed candle can still be provisional), but bypass it after
      // 60s if this exact window is still incomplete. Success replaces this
      // marker below. No background timer or extra request for other frames.
      const refreshSource = slot.recheck || (pending && Date.now() >= prior.retryAt);
      if (slot.continuous && (!pending || refreshSource))
        cache.set(frame, { end, pending: true, retryAt: Date.now() + 60000 });
      let data;
      try {
        data = await api(
          "bars?" + query(args),
          undefined,
          "GET",
          refreshSource ? { "Cache-Control": "no-cache" } : {},
        );
      } catch (error) {
        if (live(slot) && (error.status === 401 || error.status === 403)) {
          wipe();
          guard(sync);
        }
        throw error;
      }
      if (!live(slot)) throw new DOMException("changed", "AbortError");
      if (data.authz_version !== slot.version) {
        wipe();
        guard(sync);
        throw new DOMException("changed", "AbortError");
      }
      if (
        (data.instrument_id != null && data.instrument_id !== slot.id) ||
        (data.frame != null && data.frame !== frame)
      )
        throw Error("返回标的或周期不符");
      part = inspect(slot, frame, data.bars, data.quality);
    }
    if (live(slot))
      cache.set(frame, {
        end,
        part,
        until: Date.now() + (slot.continuous ? 180000 : 60000),
      });
    return part;
  }
  async function loadAll(slot) {
    if (!live(slot) || slot.started) return;
    slot.started = true;
    const settled = await Promise.allSettled(
      C.frames.map((f) => read(slot, f)),
    );
    if (!live(slot)) return;
    slot.parts = settled.map((v, i) =>
      v.status === "fulfilled"
        ? v.value
        : {
            frame: C.frames[i],
            error: v.reason?.status
              ? "暂不可用"
              : v.reason?.message || "连接中断",
          },
    );
    slot.waiting = false;
    if (!slot.parts.some((p) => p.error)) {
      try {
        slot.result = C.combine(slot.parts, slot.step);
      } catch {
        slot.parts = slot.parts.map((p) => ({
          frame: p.frame,
          error: "无法按报价精度核对",
        }));
      }
    }
    const now = Date.now();
    slot.expires = slot.result
      ? now + (slot.continuous ? 180000 : 60000)
      : Math.min(
          now + 15000,
          ...slot.parts.map(({ frame }) => cache.get(frame)?.retryAt ?? Infinity),
        );
    display(slot);
  }
  function windowKey(history, continuous, cutoff) {
    return [
      S.epoch,
      S.version,
      history,
      continuous
        ? C.boundary("15m", cutoff)
        : history
          ? cutoff
          : Math.floor(cutoff / 60000),
      ...S.panes.filter((p) => C.frames.includes(p.frame)).map((p) => p.status),
    ].join("/");
  }
  function follow(rows, index) {
    if (
      !eligible() ||
      document.hidden ||
      !rows[index] ||
      first()?.status !== "ok"
    ) {
      if (active) reset();
      return;
    }
    const now = Date.now(),
      history = S.cursor != null || S.offset != null;
    const cutoff = history ? C.anchor(rows, index, now, S.cursorEnd) : now;
    const continuous = S.current.provider === "binance";
    const key = windowKey(history, continuous, cutoff);
    if (
      active?.key === key &&
      (active.waiting || active.expires > now || (dialog.open && $("cfChart")))
    ) {
      // Preserve the timestamp of the last check across intrabar trade updates.
      if (history) active.cutoff = cutoff;
      paint(active);
      return;
    }
    clearTimeout(timer);
    const slot = (active = {
      key,
      cutoff,
      continuous,
      history,
      id: S.current.id,
      step: S.current.step,
      epoch: S.epoch,
      version: S.version,
      waiting: true,
    });
    display(slot);
    timer = setTimeout(() => guard(() => loadAll(slot)), history ? 210 : 310);
  }
  function display(slot) {
    if (!live(slot)) return;
    const result = slot.result,
      card = $("cfBrief");
    card.hidden = false;
    card.innerHTML =
      '<span class="cf-heading"><b>多周期共振</b><span>' +
      (slot.history ? "历史 · " : "") +
      (result ? result.all.length + " 区" : "核对") +
      " ›</span></span>" +
      (result?.nearest.length
        ? result.nearest
            .map(
              (z) =>
                '<span class="cf-row"><em class="cf-' +
                z.side +
                '">' +
                z.members.length +
                "周期" +
                side(z) +
                "</em><b>" +
                range(z) +
                "</b></span>",
            )
            .join("")
        : '<span class="cf-note">' +
          (slot.waiting
            ? "核对 15 分 · 1 时 · 4 时…"
            : !result
              ? "周期数据不齐 · 查看原因"
              : "当前无重合 · 查看三个周期") +
          "</span>");
    paint(slot);
    if (dialog.open && $("cfScreen")) overview(slot);
  }
  function bandSVG(plot, rows, z, to, occupied) {
    if (to < plot.start || rows[to].end < z.confirmed) return "";
    const high = Math.max(plot.top, plot.y(z.high)),
      low = Math.min(plot.bottom, plot.y(z.low));
    if (low < high) return "";
    const i = rows.findIndex((r) => r.end >= z.confirmed);
    if (i < 0 || i > to) return "";
    const half = (plot.x(1) - plot.x(0)) / 2;
    const start =
      i < plot.start ? plot.left : Math.min(plot.right, plot.x(i) + half);
    const end = Math.min(plot.right, plot.x(to) + half);
    const tint = color(z),
      y = (high + low) / 2,
      w = Math.max(0, end - start);
    const text = z.members.length + "周期" + side(z);
    const tagY = Math.min(plot.bottom - 17, Math.max(plot.top, y - 9));
    // Reserve label space without covering engine captions or candle wicks.
    let tagX;
    for (let x = start + 2; x + 66 < end; x += 14) {
      if (
        occupied.some(
          (t) =>
            t.l < x + 68 &&
            x < t.l + t.w + 3 &&
            t.h < tagY + 21 &&
            tagY < t.h + t.height + 3,
        )
      )
        continue;
      let clear = true;
      for (let k = plot.at(x); k <= plot.at(x + 65); k++) {
        if (plot.y(rows[k].h) < tagY + 20 && plot.y(rows[k].l) > tagY - 2) {
          clear = false;
          break;
        }
      }
      if (clear) {
        tagX = x;
        occupied.push({ l: x, h: tagY, w: 65, height: 18 });
        break;
      }
    }
    const tag =
      tagX != null
        ? '<rect x="' +
          tagX +
          '" y="' +
          tagY +
          '" rx="4" width="65" height="18" fill="' +
          tint +
          '"/><text x="' +
          (tagX + 32) +
          '" y="' +
          (tagY + 13) +
          '" text-anchor="middle" fill="white" font-weight="600">' +
          text +
          "</text>"
        : "";
    return (
      "<g><title>" +
      text +
      " " +
      range(z) +
      '</title><rect x="' +
      start +
      '" y="' +
      high +
      '" width="' +
      w +
      '" height="' +
      Math.max(1, low - high) +
      '" fill="' +
      tint +
      '" fill-opacity=".13"/><path d="M' +
      start +
      " " +
      high +
      " H" +
      end +
      " M" +
      start +
      " " +
      low +
      " H" +
      end +
      '" fill="none" stroke="' +
      tint +
      '" stroke-dasharray="6 3" stroke-width="1.4"/><circle cx="' +
      start +
      '" cy="' +
      y +
      '" r="3" fill="' +
      tint +
      '"/>' +
      tag +
      "</g>"
    );
  }
  function paint(slot) {
    $("cfLayer")?.remove();
    const display = first()?.display,
      el = $("plots").firstElementChild;
    if (
      !display?.derived ||
      !el ||
      !slot.result ||
      !S.auto ||
      !showBands ||
      S.line ||
      !live(slot)
    )
      return;
    const { rows, plot } = display;
    const to = S.cursor == null ? plot.end : util.locate(rows, S.cursor);
    const occupied = plot.labels.slice();
    const svg = slot.result.nearest
      .map((z) => bandSVG(plot, rows, z, to, occupied))
      .join("");
    if (svg)
      el.insertAdjacentHTML(
        "beforeend",
        '<svg id="cfLayer" class="overlay" aria-hidden="true" width="100%" height="100%">' +
          svg +
          "</svg>",
      );
  }
  function open() {
    if (!eligible() || !active) throw Error("请等待主图行情核对完成");
    overview(active);
    if (active.waiting) return loadAll(active);
  }
  function refresh() {
    if (!active || !live(active) || active.waiting) return;
    const slot = active;
    const cutoff = slot.history ? slot.cutoff : Date.now();
    cache.clear();
    active = {
      ...slot,
      cutoff,
      key: windowKey(slot.history, slot.continuous, cutoff),
      recheck: slot.continuous,
      waiting: true,
      started: false,
      parts: null,
      result: null,
    };
    display(active);
    return loadAll(active);
  }
  function show(title, body, actions) {
    clearDialog();
    panel(title, '<div id="cfScreen">' + body + "</div>", actions);
  }
  function heading(slot) {
    return (
      '<div class="cf-heading"><b>' +
      esc(S.current.code) +
      "</b><span>" +
      (slot.history ? "历史截止" : "核对时间") +
      " · " +
      axisTime(slot.cutoff) +
      "</span></div>"
    );
  }
  function overview(slot) {
    if (!live(slot)) return;
    const data = slot.result;
    const actions = [
      data &&
        !S.line &&
        S.auto && [
          showBands ? "隐藏共振带" : "显示共振带",
          () => {
            showBands = !showBands;
            paint(slot);
            overview(slot);
          },
        ],
      !slot.history && ["共振雷达", () => RadarUI.open(), "cf-secondary"],
      !slot.waiting && ["重新核对", refresh, "cf-secondary"],
      ["返回看盘", closePanel, "primary"],
    ];
    if (!data) {
      const state = slot.waiting
        ? "正在核对三个周期的已收盘 K 线…"
        : "部分周期无法核对，共振标注已暂停。";
      show(
        "多周期共振",
        heading(slot) +
          '<p class="cf-message">' +
          state +
          "</p>" +
          (slot.parts || [])
            .map(
              (p) =>
                '<div class="cf-status"><b>' +
                name[p.frame] +
                "</b><span>" +
                esc(p.error || "已收盘 · " + stamp(p.end)) +
                "</span></div>",
            )
            .join(""),
        actions,
      );
      return;
    }
    const hint = data.all.length
      ? "各区域按距基准价从近到远排列"
      : "三个周期已核对，当前没有同向重合的有效价位。";
    show(
      "多周期共振",
      heading(slot) +
        '<div class="cf-summary"><div><span>15 分钟收盘价</span><strong>' +
        money(data.price) +
        "</strong></div>" +
        "<div><span>双周期</span><strong>" +
        data.all.filter((z) => z.members.length === 2).length +
        "</strong></div>" +
        "<div><span>三周期</span><strong>" +
        data.all.filter((z) => z.members.length === 3).length +
        "</strong></div></div>" +
        '<h3>各周期最近关键位</h3><div class="cf-table" id="cfPeriods"><span>周期 · 已收盘</span><span class="cf-l">支撑区</span><span class="cf-h">压力区</span></div>' +
        '<h3>重合区域</h3><p class="cf-hint">' +
        hint +
        '</p><div id="cfBands"></div>' +
        '<details class="cf-explain"><summary>如何识别共振</summary><p>只使用截止时刻前已经收盘的柱，分别计算每个周期的支撑和压力。报价按最小变动单位向区间内侧对齐，同一侧至少两个周期包含同一报价才算重合。确认时刻取参与区域中最晚一次确认。</p><p>基准为最近已完成的 15 分钟收盘价。主图每侧只标最近一段，超出可视范围的区域仍列在这里。双周期与三周期只表示重合数量。时间为设备本地时间。</p></details>',
      actions,
    );
    for (const part of data.parts) {
      const cell = document.createElement("div");
      cell.innerHTML =
        "<b>" + name[part.frame] + "</b><small>" + stamp(part.end) + "</small>";
      $("cfPeriods").append(cell);
      for (const s of ["l", "h"]) {
        const z = part.zones
          .filter((z) => z.side === s)
          .sort(C.byDistance(data.price))[0];
        if (z) {
          const b = btn(range(z), () => detail(slot, z), "cf-cell cf-" + s);
          b.setAttribute(
            "aria-label",
            name[part.frame] + side(z) + " " + range(z) + " 查看触点",
          );
          $("cfPeriods").append(b);
        } else {
          const span = document.createElement("small");
          span.textContent = "暂无确认";
          $("cfPeriods").append(span);
        }
      }
    }
    for (const z of data.all) {
      const box = document.createElement("article");
      box.className = "cf-band";
      const d = (C.distance(z, data.price) / data.price) * 100;
      const distance =
        d > 0 ? "距 " + (d < 0.01 ? "<0.01" : d.toFixed(2)) + "%" : "区间内";
      box.innerHTML =
        '<div class="cf-heading"><b class="cf-' +
        z.side +
        '">' +
        z.members.length +
        "周期" +
        side(z) +
        "</b><strong>" +
        range(z) +
        "</strong><span>" +
        esc(distance) +
        "</span></div>" +
        '<div class="cf-members"><small>' +
        stamp(z.confirmed) +
        " 确认</small></div>";
      for (const m of z.members)
        box.lastElementChild.append(
          btn(name[m.frame] + " ›", () => detail(slot, m, z), "cf-secondary"),
        );
      $("cfBands").append(box);
    }
  }
  function detail(slot, z, band) {
    if (!live(slot)) return;
    const part = slot.result.parts.find((p) => p.frame === z.frame);
    const { rows, result } = part;
    const att = z.touches
      .map(
        (x, i) =>
          '<div class="cf-touch"><b>' +
          (i + 1) +
          "</b><span>" +
          axisTime(x.t) +
          "</span><strong>" +
          money(x.price) +
          "</strong></div>",
      )
      .join("");
    show(
      name[z.frame] + " · " + side(z) + "依据",
      heading(slot) +
        '<div class="cf-original"><b class="cf-' +
        z.side +
        '">' +
        side(z) +
        "区 " +
        range(z) +
        "</b><span>" +
        stamp(z.confirmed) +
        " 确认</span></div>" +
        (band
          ? '<p class="cf-hint">' +
            band.members.map((m) => name[m.frame]).join(" / ") +
            " 重合于 " +
            range(band) +
            "</p>"
          : "") +
        '<div id="cfChart" role="img" aria-label="已收盘 K 线与双触点"></div><h3>两个原始触点</h3>' +
        att +
        '<p class="cf-hint">触点取柱的开盘时间，确认取收盘时间。最后收盘 ' +
        axisTime(part.end) +
        "。</p>",
      [
        ["返回共振", () => overview(slot), "cf-secondary"],
        ["返回看盘", closePanel, "primary"],
      ],
    );
    const el = $("cfChart");
    function draw() {
      if (!live(slot) || !el.isConnected || !el.clientWidth) return;
      const plot = AtlasChart.draw({
        rows,
        result,
        timeLabel: axisTime,
        mini: true,
        width: el.clientWidth,
        height: el.clientHeight,
        limit: Math.max(
          rows.length - z.touches[0].i + 3,
          el.clientWidth < 500 ? 36 : 58,
        ),
        // This panel shows only the selected zone and its two numbered contacts.
        visible: [false, false, false, false, false],
      });
      const x = plot.x(z.zone.at) + (plot.x(1) - plot.x(0)) / 2,
        lo = plot.y(z.low),
        hi = plot.y(z.high),
        tint = color(z);
      const area =
        '<rect x="' +
        x +
        '" y="' +
        Math.max(hi, plot.top) +
        '" width="' +
        Math.max(0, plot.right - x) +
        '" height="' +
        Math.max(0, Math.min(lo, plot.bottom) - Math.max(hi, plot.top)) +
        '" fill="' +
        tint +
        '" fill-opacity=".12" stroke="' +
        tint +
        '" stroke-dasharray="4 3"/>';
      const x1 = Math.min(
        plot.right - 34,
        Math.max(plot.left + 10, plot.x(z.touches[0].i)),
      );
      const x2 = Math.min(
        plot.right - 10,
        Math.max(x1 + 24, plot.x(z.touches[1].i)),
      );
      const dots = z.touches
        .map((a, i) => {
          const cx = i === 0 ? x1 : x2,
            origin = plot.x(a.i),
            y = plot.y(a.price),
            cy = Math.min(
              plot.bottom - 11,
              Math.max(plot.top + 11, y + (z.side === "h" ? -21 : 21)),
            );
          return (
            '<circle cx="' +
            origin +
            '" cy="' +
            y +
            '" r="3.2" fill="white" stroke="' +
            tint +
            '" stroke-width="1.6"/><path d="M' +
            origin +
            " " +
            y +
            " L" +
            cx +
            " " +
            cy +
            '" stroke="' +
            tint +
            '"/><circle cx="' +
            cx +
            '" cy="' +
            cy +
            '" r="10" fill="' +
            tint +
            '"/><text x="' +
            cx +
            '" y="' +
            (cy + 4) +
            '" fill="white" text-anchor="middle" font-weight="700">' +
            (i + 1) +
            "</text>"
          );
        })
        .join("");
      el.innerHTML = plot.svg.replace("</svg>", area + dots + "</svg>");
    }
    observer = new ResizeObserver(draw);
    observer.observe(el);
    draw();
  }
  $("cfBrief").onclick = () => guard(open);
  return { eligible, follow, reset, open };
})();
