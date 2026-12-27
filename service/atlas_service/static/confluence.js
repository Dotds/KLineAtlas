/* Cross-timeframe confluence for one instrument. All timestamps are in milliseconds. */
"use strict";
globalThis.AtlasConfluence = (() => {
  const spans = Object.freeze({ "15m": 900000, "1h": 3600000, "4h": 14400000 });
  const frames = Object.freeze(Object.keys(spans));
  const warmup = 140;
  const boundary = (frame, t) => Math.floor(t / spans[frame]) * spans[frame];
  const distance = (zone, price) =>
    Math.max(0, zone.low - price, price - zone.high);
  function byDistance(price) {
    return (a, b) =>
      distance(a, price) - distance(b, price) ||
      (b.members?.length || 1) - (a.members?.length || 1) ||
      b.confirmed - a.confirmed ||
      a.low - b.low;
  }
  // The account worker and browser can receive bars without going through
  // the exchange adapter. Normalize before comparisons and versioning.
  function perpetualBar(row) {
    let bar = row;
    for (const key of ["o", "h", "l", "c", "v"]) {
      const raw = row[key];
      let n = raw;
      if (typeof raw === "string" && /^\d+(?:\.\d+)?$/.test(raw)) {
        n = Number(raw);
        if (n === 0 && /[1-9]/.test(raw)) n = NaN;
      }
      if (!Number.isFinite(n) || (key === "v" ? n < 0 : n <= 0))
        throw Error(key === "v" ? "收盘成交量无效" : "收盘价格无效");
      if (n !== raw) {
        if (bar === row) bar = { ...row };
        bar[key] = n;
      }
    }
    return bar;
  }
  function inspect(
    frame,
    source,
    { step, cutoff, continuous = true, quality },
  ) {
    const span = spans[frame];
    if (
      !span ||
      !Number.isSafeInteger(cutoff) ||
      cutoff <= 0 ||
      quality !== "ok" ||
      !Array.isArray(source)
    )
      throw Error("行情待核对");
    const end = continuous ? boundary(frame, cutoff) : cutoff;
    // Ignore every future candle before reading its price, volume or finality.
    const rows = source.filter((b) => b.end <= end).slice(-499);
    if (rows.length < warmup) throw Error("已收盘不足 " + warmup + " 根");
    if (continuous && rows.at(-1).end !== end) throw Error("缺少最近收盘柱");
    for (let i = 0; i < rows.length; i++) {
      if (continuous) rows[i] = perpetualBar(rows[i]);
      const r = rows[i],
        prior = rows[i - 1];
      if (
        r.closed !== true ||
        !Number.isSafeInteger(r.t) ||
        !Number.isSafeInteger(r.end) ||
        !(
          r.t > 0 &&
          r.t < r.end &&
          r.l > 0 &&
          r.l <= Math.min(r.o, r.c) &&
          r.h >= Math.max(r.o, r.c) &&
          Number.isFinite(r.h)
        ) ||
        (prior && prior.end > r.t)
      )
        throw Error("收盘数据无效");
      if (
        continuous &&
        (r.t % span || r.end - r.t !== span || (prior && prior.end !== r.t))
      )
        throw Error("周期缺柱或错位");
    }
    const result = AtlasEngine.analyse(rows, step);
    const zones = result.zones.map((z) => ({
      frame,
      side: z.side,
      low: z.low,
      high: z.high,
      confirmed: rows[z.at].end,
      touches: [z.a, z.b].map((i) => ({
        t: rows[i].t,
        price: rows[i][z.side],
        i,
      })),
      zone: z,
    }));
    return {
      frame,
      rows,
      result,
      zones,
      end: rows.at(-1).end,
      price: rows.at(-1).c,
    };
  }
  // Boundaries are integer tick indices. Correct only floating-point roundoff
  // next to an exact tick, and never round the band's outside edges outwards.
  function units(n, step) {
    const value = n / step,
      nearest = Math.round(value);
    return Math.abs(nearest - value) <=
      Number.EPSILON * Math.max(1, Math.abs(value)) * 4
      ? nearest
      : value;
  }
  function bands(zones, step) {
    if (!Number.isFinite(step) || step <= 0) throw Error("价格步长无效");
    const price = (i) => Number((i * step).toPrecision(15));
    const out = [];
    for (const side of ["l", "h"]) {
      const changes = new Map();
      function at(key) {
        if (!changes.has(key)) changes.set(key, { start: [], stop: [] });
        return changes.get(key);
      }
      for (const z of zones) {
        if (
          z.side !== side ||
          !frames.includes(z.frame) ||
          !(z.low > 0 && z.low <= z.high && Number.isFinite(z.high))
        )
          continue;
        const lo = Math.ceil(units(z.low, step)),
          hi = Math.floor(units(z.high, step));
        if (!Number.isSafeInteger(lo) || !Number.isSafeInteger(hi + 1))
          throw Error("价格精度不足");
        if (lo > hi) continue;
        at(lo).start.push(z);
        at(hi + 1).stop.push(z);
      }
      const keys = [...changes.keys()].sort((a, b) => a - b);
      const active = new Set();
      for (let i = 0; i + 1 < keys.length; i++) {
        const change = changes.get(keys[i]);
        for (const z of change.stop) active.delete(z);
        for (const z of change.start) active.add(z);
        // A frame contributes at most one vote, even if a source repeats a zone.
        const members = frames
          .map((f) => [...active].find((z) => z.frame === f))
          .filter(Boolean);
        if (members.length < 2) continue;
        const high = price(keys[i + 1] - 1),
          last = out.at(-1);
        if (
          last?.side === side &&
          last.next === keys[i] &&
          members.length === last.members.length &&
          members.every((z, j) => z === last.members[j])
        ) {
          last.high = high;
          last.next = keys[i + 1];
          continue;
        }
        out.push({
          side,
          low: price(keys[i]),
          high,
          confirmed: Math.max(...members.map((z) => z.confirmed)),
          members,
          next: keys[i + 1],
        });
      }
    }
    return out.map(({ next, ...zone }) => zone);
  }
  function combine(parts, step) {
    if (
      parts.length !== frames.length ||
      !frames.every((f) => parts.some((p) => p.frame === f))
    )
      throw Error("周期不完整");
    const price = parts.find((p) => p.frame === "15m").price;
    const all = bands(
      parts.flatMap((p) => p.zones),
      step,
    ).sort(byDistance(price));
    return {
      parts,
      price,
      all,
      nearest: ["l", "h"]
        .map((s) => all.find((z) => z.side === s))
        .filter(Boolean),
    };
  }
  function anchor(rows, index, now, linkedEnd) {
    return Math.min(now, rows[index]?.end ?? 0, linkedEnd ?? Infinity);
  }
  return {
    frames,
    spans,
    warmup,
    boundary,
    inspect,
    bands,
    combine,
    distance,
    byDistance,
    anchor,
  };
})();
