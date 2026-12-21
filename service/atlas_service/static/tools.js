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
  function merge(a, b, step) {
    const map = new Map(a.map((r) => [r.t, r]));
    let dispute = false;
    for (const x of b) {
      const prev = map.get(x.t);
      if (prev?.closed && !x.closed) continue;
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
  const locate = (rows, t) => rows.findIndex((r) => r.t <= t && t < r.end);
  return { studies, defaults, merge, locate, exchange };
})();
