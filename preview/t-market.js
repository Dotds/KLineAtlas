"use strict";

globalThis.TMarket = (() => {
  const steps = new Map([
    ["5m", 300000], ["15m", 900000], ["1H", 3600000], ["4H", 14400000],
  ]);
  const endpoint = "https://www.okx.com/api/v5/market/candles";
  const decimal = (s) =>
    typeof s === "string" && /^\d+(?:\.\d+)?$/.test(s) && Number.isFinite(+s);

  function validate(instId, frame) {
    return typeof instId === "string" &&
      /^[A-Z0-9]+(?:[._][A-Z0-9]+)*-USDT-SWAP$/.test(instId) && steps.has(frame);
  }

  function parse(payload, { instId, frame, now = Date.now() } = {}) {
    if (!validate(instId, frame)) throw new Error("合约或周期无效");
    if (!Number.isSafeInteger(now) || now <= 0) throw new Error("本地时间无效");
    if (payload?.code !== "0" || !Array.isArray(payload.data))
      throw new Error("OKX 未返回有效行情");
    const step = steps.get(frame);
    let precision = 0;
    const rows = Array.from(payload.data, (raw) => {
      // OKX candles: ts, o, h, l, c, vol (contracts), volCcy, volCcyQuote, confirm.
      if (!Array.isArray(raw) || raw.length !== 9 ||
          typeof raw[0] !== "string" || !/^\d+$/.test(raw[0]) ||
          !Array.from(raw).slice(1, 8).every(decimal))
        throw new Error("K 线字段无效");
      if (raw[8] !== "0" && raw[8] !== "1") throw new Error("收盘标记无效");
      const [t, o, h, l, c, v] = raw.slice(0, 6).map(Number);
      const closed = raw[8] === "1";
      if (!Number.isSafeInteger(t) || t <= 0 || t % step)
        throw new Error("K 线时间与周期不符");
      if (t > now || (closed && t + step > now))
        throw new Error("K 线时间超前，请检查本地时间");
      if (l <= 0 || l > Math.min(o, c) || h < Math.max(o, c))
        throw new Error("K 线高低价异常");
      for (const s of raw.slice(1, 5)) {
        const dot = s.indexOf(".");
        if (dot >= 0) precision = Math.min(12, Math.max(precision, s.length - dot - 1));
      }
      return { t, o, h, l, c, v, closed };
    });

    // Reverse a newest-first feed without sorting away ordering faults.
    if (rows.length && rows[0].t > rows.at(-1).t) rows.reverse();
    let asOf = 0, confirmed = 0;
    for (const [i, row] of rows.entries()) {
      if (i) {
        const delta = row.t - rows[i - 1].t;
        if (!delta) throw new Error("K 线时间重复");
        if (delta < 0) throw new Error("K 线顺序异常");
        if (delta !== step) throw new Error("K 线存在缺口");
      }
      if (row.closed) {
        confirmed++;
        asOf = row.t + step;
      } else if (i !== rows.length - 1) {
        throw new Error("历史 K 线未确认收盘");
      }
    }
    if (confirmed < 60) throw new Error("已收盘 K 线不足 60 根");
    // A just-ended candle may still be flagged open during OKX confirmation.
    if (now - asOf >= step + 15000) throw new Error("K 线已过期，请刷新");
    return { rows, step, asOf, precision };
  }

  async function fetchBars(instId, frame, {
    fetchImpl = globalThis.fetch, signal, clock = Date.now,
  } = {}) {
    if (!validate(instId, frame)) throw new Error("合约或周期无效");
    const url = new URL(endpoint);
    url.search = new URLSearchParams({ instId, bar: frame, limit: "200" });
    const controller = new AbortController();
    const cancelled = () => Object.assign(new Error("行情请求已取消"), { name: "AbortError" });
    if (signal?.aborted) throw cancelled();
    let cancel, timer;
    const stopped = new Promise((_, reject) => {
      cancel = () => {
        reject(cancelled());
        controller.abort();
      };
      signal?.addEventListener("abort", cancel, { once: true });
      timer = setTimeout(() => {
        reject(new Error("行情请求超时，请重试"));
        controller.abort();
      }, 10000);
    });
    async function request() {
      let response;
      try {
        response = await fetchImpl(url.href, {
          method: "GET", credentials: "omit", cache: "no-store", redirect: "error",
          referrerPolicy: "no-referrer", signal: controller.signal,
        });
      } catch {
        throw new Error("无法连接 OKX 公共行情");
      }
      if (!response?.ok) throw new Error("OKX 行情请求失败，请稍后重试");
      try {
        return await response.json();
      } catch {
        throw new Error("OKX 行情格式异常");
      }
    }
    try {
      const payload = await Promise.race([request(), stopped]);
      return parse(payload, { instId, frame, now: clock() });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
    }
  }

  return Object.freeze({ validate, parse, fetchBars });
})();
