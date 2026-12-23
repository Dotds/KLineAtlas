/* Read-only comparison over the open inbox. No candle cache survives closing the view. */
"use strict";
const SubscriptionReview = (() => {
  const U = AtlasSubscription,
    C = AtlasConfluence;
  const states = {
    same: "行情版本一致",
    revised: "行情有修订",
    coverage: "覆盖或步长不同",
    legacy: "缺少版本，限核对证据",
  };
  const names = { "15m": "15 分钟", "1h": "1 小时", "4h": "4 小时" };
  let active;
  function div(cls, text, tag = "div") {
    const el = document.createElement(tag);
    el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  }
  function clear() {
    if (!active) return;
    active.observer?.disconnect();
    active.root.remove();
    active = null;
  }
  function discard() {
    clear();
    if ($("mail")) {
      $("content").replaceChildren();
      $("foot").replaceChildren();
    }
  }
  dialog.addEventListener("close", () => {
    if (!dialog.open) discard();
  });
  window.addEventListener("atlas-lock", discard);
  function valid(s) {
    return (
      active === s &&
      s.root.isConnected &&
      dialog.open &&
      !S.locked &&
      !S.blind &&
      S.me?.role !== "auditor" &&
      s.modal === modalID &&
      s.epoch === S.epoch &&
      s.version === S.version
    );
  }
  function denied() {
    return Object.assign(Error("请重新核对数据权限"), { status: 403 });
  }
  async function authorize(s) {
    const lists = await api("me/watchlists");
    if (!valid(s)) throw new DOMException("closed", "AbortError");
    if (lists.authz_version !== s.version) throw denied();
    const item = lists.groups
      .flatMap((g) => g.items)
      .find((x) => x.id === s.id);
    if (!item) throw Error("该合约已移出自选，请先加入自选后核对");
    if (!SubscriptionUI.allowed(item)) throw denied();
    return item;
  }
  async function open(message, d, origin, frame) {
    if (S.locked || S.blind || !dialog.open || S.me?.role === "auditor") return;
    clear();
    const root = div("sub-compare"),
      body = div("sr-body"),
      scroll = dialog.scrollTop;
    root.id = "subComparison";
    const s = (active = {
      root,
      frame,
      id: message.instrument || message.symbol,
      version: S.version,
      modal: modalID,
      epoch: S.epoch,
    });
    const back = btn(
      "返回收件箱",
      () => {
        if (!valid(s)) return;
        clear();
        dialog.scrollTop = scroll;
        origin.focus({ preventScroll: true });
      },
      "cf-secondary",
    );
    const retry = btn(
      "重新核对",
      () => {
        if (!valid(s)) return;
        clear();
        dialog.scrollTop = scroll;
        return open(message, d, origin, s.frame);
      },
      "cf-secondary",
    );
    const head = div("sr-head");
    head.append(back, div("sr-symbol", message.symbol + " · 共振复盘", "b"));
    const label = (d.side === "l" ? "支撑" : "压力") + U.changes[d.kind];
    const intro = div("sr-intro");
    intro.append(
      div(d.side === "l" ? "sub-support" : "sub-resistance", label, "b"),
      div("", fmt(d.low) + (d.low === d.high ? "" : " – " + fmt(d.high)), "b"),
      div(
        "sr-note",
        "原消息 · " +
          (message.sample.t - message.sample.from) / 60000 +
          " 分钟",
      ),
    );
    body.setAttribute("aria-live", "polite");
    body.textContent = "核对两次收盘的三周期历史…";
    root.append(head, intro, body);
    $("content").append(root);
    dialog.scrollTop = 0;
    back.focus({ preventScroll: true });
    try {
      const item = await authorize(s);
      const replay = await U.history(
        item,
        message.sample,
        async (frame, before) => {
          const data = await api(
            "bars?" + query({ instrument_id: s.id, frame, before }),
            undefined,
            "GET",
            { "Cache-Control": "no-cache" },
          );
          if (!valid(s)) throw new DOMException("closed", "AbortError");
          if (data.authz_version !== s.version) throw denied();
          return data;
        },
      );
      if (!valid(s)) return;
      const current = await authorize(s);
      if (current.step !== item.step) throw Error("合约报价步长已变化");
      if (valid(s)) {
        show(s, body, replay, message.sample, d);
        head.append(retry);
      }
    } catch (e) {
      if (!valid(s)) return;
      if (e.status === 401 || e.status === 403) {
        discard();
        closePanel();
        wipe();
        guard(sync);
        return;
      }
      s.observer?.disconnect();
      body.replaceChildren(
        div("sr-status sr-coverage", "历史待核 · " + e.message),
        div("sr-note", "保留原消息，本次无法判断历史是否修订。"),
        retry,
      );
    }
  }
  function show(s, body, replay, sample, d) {
    const check = U.compare(sample, d, replay);
    const status = div(
      "sr-status sr-" + (check.agrees ? check.status : "coverage"),
      states[check.status] +
        " · " +
        (check.agrees ? "收盘与变化证据吻合" : "未能复现原变化"),
    );
    const tabs = div("sr-tabs"),
      note = div("sr-note"),
      grid = div("sr-grid");
    body.replaceChildren(
      status,
      tabs,
      note,
      grid,
      div(
        "sr-note",
        "按本机时区显示。色带是原消息区间，①② 按原始触点时间定位，价格取自本次历史。",
      ),
    );
    const controls = new Map();
    function select(f) {
      if (!valid(s)) return;
      s.frame = f;
      s.observer?.disconnect();
      s.observer = new ResizeObserver((entries) => {
        for (const { target } of entries)
          if (valid(s) && target.isConnected && target.clientWidth)
            target.paint();
      });
      for (const [k, b] of controls)
        b.setAttribute("aria-pressed", String(k === f));
      const same = C.boundary(f, sample.from) === C.boundary(f, sample.t);
      note.textContent = same
        ? "两次核对使用同一根 " + names[f] + " 收盘柱。"
        : "两图分别截止于当时最后一根完整的 " + names[f] + " K 线。";
      grid.replaceChildren();
      for (const side of ["before", "after"]) {
        const first = side === "before",
          snap = replay[side],
          part = snap.parts.find((p) => p.frame === f);
        const card = div("sr-snapshot"),
          meta = div("sr-meta");
        meta.append(
          div("", first ? "变化前" : "变化后", "b"),
          div("sr-stamp", axisTime(part.end), "time"),
        );
        // The message records 15m prices only. Match the chart to its own close.
        const price = div("sr-price", names[f] + "收盘 " + fmt(part.price));
        const basis = div("sr-note sr-basis");
        const original = "原消息 " + fmt(first ? sample.basis : sample.close);
        if (f === "15m") basis.textContent = original;
        else
          basis.append(
            div("", "15 分钟基准 · " + axisTime(snap.base.end)),
            div("", original + " · 本次 " + fmt(snap.base.price)),
          );
        const member = d[side].find((x) => x.frame === f);
        const source =
          d[side].map((x) => choices[x.frame]).join(" / ") || "无共振";
        const canvas = div("sr-plot");
        canvas.setAttribute("role", "img");
        canvas.setAttribute(
          "aria-label",
          meta.textContent + " · " + price.textContent + " · 历史 K 线",
        );
        const frameStatus = check.results[side][f];
        const stamp = div(
          "sr-frame sr-" + frameStatus,
          names[f] + " · " + states[frameStatus],
        );
        const points = (member?.touches || []).map((x) =>
          part.rows.findIndex((r) => r.t === x.t),
        );
        const details = div("sr-touches");
        if (member) {
          details.append(div("", "原确认 " + axisTime(member.confirmed)));
          points.forEach((i, n) =>
            details.append(
              div(
                "",
                (n ? "② " : "① ") +
                  axisTime(member.touches[n].t) +
                  " · " +
                  (i < 0 ? "超出历史" : fmt(part.rows[i][d.side])),
              ),
            ),
          );
        } else details.textContent = "原记录中，该周期未参与这段共振。";
        card.append(
          meta,
          price,
          basis,
          div("sr-note", "原来源 · " + source),
          canvas,
          stamp,
          details,
        );
        grid.append(card);
        canvas.paint = () => draw(canvas, part, member, d, points);
        canvas.paint();
        s.observer.observe(canvas);
      }
    }
    for (const f of C.frames) {
      const changed =
        check.results.before[f] === "revised" ||
        check.results.after[f] === "revised";
      const button = btn(names[f] + (changed ? " · 修订" : ""), () =>
        select(f),
      );
      tabs.append(button);
      controls.set(f, button);
    }
    const involved = (f) =>
      d.before.some((x) => x.frame === f) || d.after.some((x) => x.frame === f);
    const altered = (f) =>
      d.before.some((x) => x.frame === f) !==
      d.after.some((x) => x.frame === f);
    select(s.frame || C.frames.find(altered) || C.frames.find(involved) || "15m");
  }
  function draw(el, part, member, d, indices) {
    const rows = part.rows,
      small = el.clientWidth < 380;
    const points = indices.filter((i) => i >= 0);
    const limit = Math.max(
      small ? 35 : 55,
      ...points.map((i) => rows.length - i + 2),
    );
    const p = AtlasChart.draw({
      rows,
      result: part.result,
      timeLabel: axisTime,
      mini: true,
      format: fmt,
      width: el.clientWidth,
      height: el.clientHeight,
      limit,
      visible: [false, false, false, false, false],
    });
    const tint = d.side === "l" ? "#047d69" : "#ad6308";
    let overlay = "";
    if (member) {
      const start = rows.findIndex((r) => r.end === member.confirmed);
      const x = start < p.start ? p.left : p.x(start);
      const y = Math.max(p.top, p.y(d.high)),
        bottom = Math.min(p.bottom, p.y(d.low));
      if (start >= 0 && y <= bottom)
        overlay +=
          '<rect x="' +
          x +
          '" y="' +
          y +
          '" width="' +
          Math.max(0, p.right - x) +
          '" height="' +
          Math.max(1, bottom - y) +
          '" fill="' +
          tint +
          '" fill-opacity=".13" stroke="' +
          tint +
          '" stroke-dasharray="4 3"/>';
      indices.forEach((i, n) => {
        if (i < 0) return;
        const cx = p.x(i),
          cy = p.y(rows[i][d.side]);
        const tx = Math.max(
          p.left + 9,
          Math.min(p.right - 9, cx + (n ? 11 : -11)),
        );
        const ty = Math.min(
          p.bottom - 10,
          Math.max(p.top + 10, cy + (d.side === "l" ? 21 : -21)),
        );
        overlay +=
          '<g stroke="' +
          tint +
          '"><line x1="' +
          cx +
          '" y1="' +
          cy +
          '" x2="' +
          tx +
          '" y2="' +
          ty +
          '"/><circle cx="' +
          cx +
          '" cy="' +
          cy +
          '" r="3" fill="white"/><circle cx="' +
          tx +
          '" cy="' +
          ty +
          '" r="9" fill="' +
          tint +
          '"/></g><text x="' +
          tx +
          '" y="' +
          (ty + 4) +
          '" font-size="12" text-anchor="middle" fill="white">' +
          (n + 1) +
          "</text>";
      });
    }
    el.innerHTML = p.svg.replace("</svg>", overlay + "</svg>");
  }
  return { open };
})();
