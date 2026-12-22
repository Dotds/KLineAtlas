/* Two as-of snapshots of one instrument. No account state or timers here. */
"use strict";
globalThis.AtlasRadar = (() => {
  const C = AtlasConfluence,
    span = C.spans["15m"];
  const labels = Object.freeze({
    add: "新增",
    gain: "增强",
    loss: "减弱",
    drop: "解除",
    replace: "来源更换",
  });
  const source = (m) =>
    [m.frame, m.confirmed, ...m.touches.map((t) => t.t)].join("/");
  function classify(a, b) {
    if (!a) return "add";
    if (!b) return "drop";
    const old = a.members.map(source),
      now = b.members.map(source);
    if (old.every((id) => now.includes(id)))
      return old.length === now.length ? null : "gain";
    return now.every((id) => old.includes(id)) ? "loss" : "replace";
  }
  function changes(before, after, step) {
    if (!(Number.isFinite(step) && step > 0)) throw Error("无效价格精度");
    // C.bands already snapped inwards. Sweep both disjoint partitions together.
    const tick = (n) => {
      const i = Math.round(n / step);
      if (!Number.isSafeInteger(i + 1) || i < 0) throw Error("超出报价精度");
      return i;
    };
    const price = (i) => Number((i * step).toPrecision(15)),
      out = [];
    for (const side of ["l", "h"]) {
      const parts = [before, after].map((arr) =>
        arr
          .filter((z) => z.side === side)
          .map((z) => ({ z, l: tick(z.low), h: tick(z.high) }))
          .sort((a, b) => a.l - b.l),
      );
      const bounds = [
        ...new Set(parts.flat().flatMap((z) => [z.l, z.h + 1])),
      ].sort((a, b) => a - b);
      const pointers = [0, 0];
      for (let j = 0; j + 1 < bounds.length; j++) {
        const l = bounds[j],
          h = bounds[j + 1] - 1;
        const [a, b] = parts.map((list, k) => {
          while (pointers[k] < list.length && list[pointers[k]].h < l)
            pointers[k]++;
          const v = list[pointers[k]];
          return v && v.l <= l ? v.z : null;
        });
        if (!a && !b) continue;
        const kind = classify(a, b);
        if (!kind) continue;
        out.push({
          side,
          low: price(l),
          high: price(h),
          kind,
          before: a,
          after: b,
        });
      }
    }
    return out;
  }
  function snapshot(item, pack, cutoff, lookback = 4) {
    if (![1, 4, 16].includes(lookback)) throw Error("比较窗口无效");
    const step = item.step,
      continuous = item.provider === "binance";
    const inspect = (frame, time) => {
      const data = pack[frame];
      if (
        !data ||
        (data.instrument_id != null && data.instrument_id !== item.id) ||
        (data.frame != null && data.frame !== frame)
      )
        throw Error("返回品种或周期不符");
      try {
        return C.inspect(frame, data.bars, {
          cutoff: time,
          step,
          continuous,
          quality: data.quality,
        });
      } catch (e) {
        throw Error(frame + " · " + e.message);
      }
    };
    const first = inspect("15m", cutoff),
      end = first.end;
    const at = first.rows.at(-1 - lookback)?.end;
    if (!at) throw Error("无对照收盘");
    const make = (time) => {
      const parts = C.frames.map((f) =>
        f === "15m" && time === end ? first : inspect(f, time),
      );
      const result = C.combine(parts, step);
      return {
        id: item.id,
        step,
        end: time,
        price: result.price,
        all: result.all,
        nearest: result.nearest,
      };
    };
    const now = make(end),
      then = make(at);
    return { now, then, delta: changes(then.all, now.all, step) };
  }
  // A failed request never replaces the last good observation. A duplicate close
  // cannot generate another alert, even if the supplier revised the OHLC.
  function advance(last, current) {
    if (!current) return { last, pending: true };
    const { now } = current;
    if (last && (last.id !== now.id || last.step !== now.step))
      throw Error("品种或精度已变更");
    if (last && last.end > now.end) return { last, pending: true };
    if (last && last.end === now.end) return { last, duplicate: true };
    const delta = last ? changes(last.all, now.all, now.step) : [];
    return { last: now, delta, from: last?.end, notify: delta.length > 0 };
  }
  const allowed = (item, ...actions) =>
    item?.available === true &&
    item.provider !== "csv" &&
    ["bars", "derive", ...actions].every((a) => item.actions?.includes(a));
  function focus(now, triple = false) {
    // combine() already sorted the full set by absolute distance.
    const bands = triple
      ? now.all.filter((z) => z.members.length === 3)
      : now.all;
    const near = bands[0];
    return {
      near,
      min: near ? (100 * C.distance(near, now.price)) / now.price : Infinity,
      levels: ["l", "h"]
        .map((side) => bands.find((z) => z.side === side))
        .filter(Boolean),
    };
  }
  function draft(item, now, z, quote, time) {
    if (
      !allowed(item, "notify", "quote", "store") ||
      item.id !== now.id ||
      item.step !== now.step ||
      !now.all.includes(z)
    )
      throw Error("提醒权限或区域已变化");
    if (
      !(now.end <= time && time - now.end < span) ||
      (item.provider === "binance" && C.boundary("15m", time) !== now.end)
    )
      throw Error("已跨过收盘，请重新扫描");
    if (
      !Number.isSafeInteger(quote?.t) ||
      quote.t > time + 5000 ||
      time - quote.t > 15000 ||
      !["push", "snapshot"].includes(quote.quality) ||
      quote.clock !== "trade" ||
      !(Number.isFinite(quote.price) && quote.price > 0)
    )
      throw Error("缺少新鲜成交，暂不预填");
    const level = Workbench.levels([z], quote.price, item.step)[0];
    if (!level?.target) throw Error("成交已越过该区域，请核对最新行情");
    return {
      id: item.id,
      frame: "15m",
      mode: level.mode,
      target: level.target,
    };
  }
  return { labels, changes, snapshot, advance, allowed, draft, focus };
})();
