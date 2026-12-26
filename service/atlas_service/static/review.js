/* Structure rule 1. Review the next ten completed candles, once per confirmed zone. */
"use strict";
globalThis.AtlasReview = (() => {
  const warmup = 140,
    horizon = 10;
  const direction = (kind) => kind === "up" || kind === "down";
  function evidence(e, rows) {
    const z = e.zone;
    return {
      kind: e.kind,
      t: e.t,
      confirmed: rows[e.i].end,
      c: e.c,
      low: z.low,
      high: z.high,
      a: rows[z.a].t,
      b: rows[z.b].t,
      ratio: e.ratio,
      atr: e.atr,
    };
  }
  function same(a, b) {
    return (
      !!a &&
      !!b &&
      [
        "kind",
        "t",
        "confirmed",
        "c",
        "low",
        "high",
        "a",
        "b",
        "ratio",
        "atr",
      ].every((k) => a[k] === b[k])
    );
  }
  function assess(rows, e, continuous) {
    const proof = evidence(e, rows),
      trail = rows.slice(e.i + 1, e.i + 1 + horizon);
    let failure = 0,
      retest = 0;
    const inspected = [];
    for (let j = e.i - warmup + 1; j <= e.i + trail.length; j++) {
      const prev = rows[j - 1],
        r = rows[j];
      if (
        !r?.closed ||
        !prev?.closed ||
        prev.end > r.t ||
        (continuous && prev.end !== r.t)
      )
        return {
          ...proof,
          i: e.i,
          state: "unknown",
          steps: [],
          failure: 0,
          retest: 0,
        };
      if (j <= e.i) continue;
      const crossed = e.kind === "up" ? r.c < proof.low : r.c > proof.high;
      const touched = r.h >= proof.low && r.l <= proof.high;
      const defended =
        touched && (e.kind === "up" ? r.c > proof.high : r.c < proof.low);
      if (!failure && crossed) failure = j - e.i;
      if (!failure && !retest && defended) retest = j - e.i;
      inspected.push(crossed ? "crossed" : defended ? "defended" : "closed");
    }
    return {
      ...proof,
      i: e.i,
      steps: inspected,
      failure,
      retest,
      state:
        inspected.length < horizon ? "pending" : failure ? "failed" : "held",
    };
  }
  function collect(
    source,
    { tick, continuous = true, cutoff = Infinity, closedBy = Infinity, quality = "ok" },
  ) {
    if (quality !== "ok") throw Error("行情尚未核对，暂不统计");
    if (closedBy !== Infinity && !Number.isSafeInteger(closedBy))
      throw Error("复盘截止时刻无效");
    const rows = [];
    let unfinished = false;
    for (const r of source) {
      if (r.t > cutoff) break;
      // cutoff limits candle starts. A linked pane may close partway
      // through that candle, before its final OHLC and volume are known.
      if (Number.isSafeInteger(r.end) && r.end > closedBy) break;
      if (!r.closed) {
        unfinished = true;
        continue;
      }
      if (
        unfinished ||
        !Number.isSafeInteger(r.t) ||
        !Number.isSafeInteger(r.end) ||
        !(
          r.end > r.t &&
          r.t > (rows.at(-1)?.t ?? 0) &&
          r.l > 0 &&
          r.l <= Math.min(r.o, r.c) &&
          Math.max(r.o, r.c) <= r.h &&
          Number.isFinite(r.h)
        )
      )
        throw Error("历史柱无效或存在未收盘缺口，暂不统计");
      rows.push(r);
    }
    const records =
      rows.length <= warmup
        ? []
        : AtlasEngine.analyse(rows, tick)
            .events.filter((e) => e.i >= warmup && direction(e.kind))
            .map((e) => assess(rows, e, continuous))
            .reverse();
    return { rows, records };
  }
  function summary(
    records,
    { side = "all", volume = false, state = "all" } = {},
  ) {
    const pool = records.filter(
      (r) => (side === "all" || r.kind === side) && (!volume || r.ratio >= 1.5),
    );
    const count = { held: 0, failed: 0, pending: 0, unknown: 0 };
    for (const r of pool) count[r.state]++;
    const complete = count.held + count.failed;
    return {
      count,
      complete,
      rate: complete ? count.held / complete : null,
      shown: pool.filter((r) => state === "all" || state === r.state),
    };
  }
  // Include exactly the candle prefix shown in this view. No unclosed or later bar
  // participates in the version, even if a new push arrives while the panel is open.
  async function version(rows, item, frame) {
    const data = [
      "structure-1",
      item.id,
      item.provider,
      frame,
      item.step,
      rows.map((r) => [r.t, r.end, r.o, r.h, r.l, r.c, r.v ?? null]),
    ];
    const hash = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(JSON.stringify(data)),
    );
    return Array.from(new Uint8Array(hash), (n) =>
      n.toString(16).padStart(2, "0"),
    ).join("");
  }
  return {
    collect,
    assess,
    summary,
    version,
    evidence,
    same,
    direction,
    warmup,
    horizon,
  };
})();
