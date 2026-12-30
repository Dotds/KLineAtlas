"use strict";
globalThis.Workbench = (() => {
  function sma(values, n) {
    let sum = 0;
    return values.map((v, i) => {
      sum += v;
      if (i >= n) sum -= values[i - n];
      return i < n - 1 ? null : sum / n;
    });
  }
  function ema(values, n) {
    let sum = 0,
      avg = null,
      count = 0;
    return values.map((v) => {
      if (v == null) return null;
      if (count < n) {
        count++;
        sum += v;
        if (count === n) avg = sum / n;
      } else avg += ((v - avg) * 2) / (n + 1);
      return avg;
    });
  }
  function rsi(values, n) {
    let gain = 0,
      loss = 0;
    return values.map((v, i) => {
      if (!i) return null;
      const delta = v - values[i - 1],
        a = Math.max(0, delta),
        b = Math.max(0, -delta);
      if (i <= n) {
        gain += a / n;
        loss += b / n;
      } else {
        gain = (gain * (n - 1) + a) / n;
        loss = (loss * (n - 1) + b) / n;
      }
      return i < n
        ? null
        : !loss
          ? gain
            ? 100
            : 50
          : 100 - 100 / (1 + gain / loss);
    });
  }
  const defaults = { sma: 10, ema: 20, fast: 12, slow: 26, signal: 9, rsi: 14 };
  function studies(values, p = defaults) {
    const a = ema(values, p.fast),
      b = ema(values, p.slow);
    const dif = a.map((x, i) => (b[i] == null ? null : x - b[i])),
      signal = ema(dif, p.signal);
    return {
      sma: sma(values, p.sma),
      ema: ema(values, p.ema),
      dif,
      signal,
      macd: dif.map((x, i) => (signal[i] == null ? null : x - signal[i])),
      rsi: rsi(values, p.rsi),
    };
  }
  function merge(a, b, step, provider) {
    const map = new Map(a.map((r) => [r.t, r]));
    let dispute = false;
    for (const x of b) {
      const prev = map.get(x.t);
      if (prev?.closed && !x.closed) continue;
      // The live stream and REST have no shared event clock. For a forming
      // Binance candle, cumulative volume orders updates across reconnects.
      // Equal volume cannot prove a new trade. Always process final closes.
      if (
        provider === "binance" && prev && !x.closed &&
        Number.isFinite(prev.v) && (!Number.isFinite(x.v) || x.v <= prev.v)
      ) continue;
      if (prev?.closed && Math.abs(prev.c - x.c) > step + 1e-10) dispute = true;
      map.set(x.t, x);
    }
    return { rows: [...map.values()].sort((a, b) => a.t - b.t), dispute };
  }
  function exchange(file) {
    if (new TextEncoder().encode(file).length > 65536)
      throw Error("最多 64 KB");
    const data = JSON.parse(file);
    if (
      Object.keys(data).sort().join() !== "codes,format" ||
      data.format !== "atlas-list/1" ||
      !Array.isArray(data.codes) ||
      data.codes.length > 50 ||
      !data.codes.every(
        (s) => typeof s === "string" && /^[a-z0-9_./-]{1,32}$/i.test(s),
      )
    )
      throw Error("文件仅可包含格式和代码，请重新导出");
    return data.codes;
  }
  // Direct inspection can follow a forming bar. A linked pane has no
  // historical snapshot of its unfinished OHLC at the selected close.
  function linkedPending(row, t, end) {
    if (!row || t == null) return false;
    if (!Number.isSafeInteger(end) || end <= t) return true;
    if (row.t === t && row.end === end) return false;
    return !row.closed || row.end > Math.min(end, Date.now());
  }
  const locate = (rows, t) => rows.findIndex((r) => r.t <= t && t < r.end);
  // Nearest active zone per side. A wick or a forming close never retires a zone.
  function levels(zones, price, tick) {
    if (!(
      Number.isFinite(price) &&
      price > 0 &&
      Number.isFinite(tick) &&
      tick > 0
    ))
      return [];
    return ["h", "l"].flatMap((side) => {
      const up = side === "h";
      let best;
      for (const z of zones) {
        if (
          z.side !== side ||
          !(z.high >= z.low && z.low > 0 && Number.isFinite(z.high))
        )
          continue;
        const gap =
          price < z.low ? z.low - price : price > z.high ? price - z.high : 0;
        if (best && best.gap <= gap) continue;
        const beyond = up ? price > z.high : price < z.low;
        const edge = gap === 0 ? (up ? z.high : z.low) : up ? z.low : z.high;
        // Enter the zone from outside, or take the first tick outside it from within.
        const ticks = +(edge / tick).toPrecision(14);
        const n =
          gap === 0
            ? up
              ? Math.floor(ticks) + 1
              : Math.ceil(ticks) - 1
            : up
              ? Math.ceil(ticks)
              : Math.floor(ticks);
        const target = +(n * tick).toPrecision(14);
        best = {
          ...z,
          gap,
          percent: (100 * gap) / price,
          beyond,
          mode: up ? "up_price" : "down_price",
          target:
            !beyond &&
            target > 0 &&
            Number.isSafeInteger(n) &&
            (up ? target > price : target < price)
              ? target
              : null,
        };
      }
      return best ? [best] : [];
    });
  }
  // Repainting the same cursor is harmless. A gesture or a different
  // linked closing time must keep the current view when the read finishes.
  function pendingJump(state) {
    const { cursor, cursorEnd, offset } = state;
    const token = (state.historyJump = {});
    return () => state.historyJump !== token || state.cursor !== cursor ||
      state.cursorEnd !== cursorEnd || state.offset !== offset;
  }
  function matchItem(x, term) {
    return [x.code, x.name].some((v) =>
      String(v ?? "")
        .toUpperCase()
        .includes(term.trim().toUpperCase()),
    );
  }
  return { studies, defaults, merge, locate, linkedPending, pendingJump, exchange, levels, matchItem };
})();
