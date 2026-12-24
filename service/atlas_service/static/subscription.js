/* Same closed-bar subscription evaluator in the browser and account worker. */
"use strict";
globalThis.AtlasSubscription = (() => {
  const C = AtlasConfluence,
    R = AtlasRadar,
    span = C.spans["15m"],
    grace = 8000;
  const sides = Object.freeze({ all: "支撑和压力", l: "仅支撑", h: "仅压力" });
  const changes = Object.freeze({ all: "全部变化", ...R.labels });
  function accepts(rule) {
    return (
      rule.mode === "confluence" &&
      rule.frame === "15m" &&
      typeof rule.side === "string" &&
      Object.hasOwn(sides, rule.side) &&
      typeof rule.change === "string" &&
      Object.hasOwn(changes, rule.change) &&
      !("price" in rule)
    );
  }
  // Retain only band provenance, never a raw candle history or user metadata.
  function inspect(item, pack, cutoff) {
    if (item.provider !== "binance" || item.market !== "perp")
      throw Error("仅支持币安永续");
    const parts = C.frames.map((f) => {
      const d = pack[f];
      if (
        !d ||
        (d.frame != null && d.frame !== f) ||
        (d.instrument_id != null && d.instrument_id !== item.id)
      )
        throw Error("品种或周期不符");
      return C.inspect(f, d.bars, {
        step: item.step,
        cutoff,
        continuous: true,
        quality: d.quality,
      });
    });
    const { price, all } = C.combine(parts, item.step);
    const base = {
      id: item.id,
      step: item.step,
      end: parts[0].end,
      price,
      all: all.map(({ side, low, high, members }) => ({
        side,
        low,
        high,
        members: members.map(({ frame, confirmed, touches }) => ({
          frame,
          confirmed,
          touches: touches.map(({ t }) => ({ t })),
        })),
      })),
    };
    return { base, parts };
  }
  function observe(item, pack, cutoff) {
    return inspect(item, pack, cutoff).base;
  }
  // Only the digest and coverage leave this transient window. Older and
  // non-secure browser sessions can still compare the recorded evidence.
  async function capture(item, pack, cutoff) {
    const { base, parts } = inspect(item, pack, cutoff);
    if (globalThis.crypto?.subtle) {
      base.versions = Object.fromEntries(
        await Promise.all(
          parts.map(async ({ frame, rows }) => [
            frame,
            {
              start: rows[0].t,
              count: rows.length,
              hash: await AtlasReview.version(rows, item, frame),
            },
          ]),
        ),
      );
    }
    return { base, parts };
  }
  function evaluate(rule, previous, current) {
    if (!accepts(rule) || rule.instrument !== current.id)
      throw Error("订阅条件无效");
    if (
      !previous ||
      previous.id !== current.id ||
      previous.step !== current.step ||
      current.end - previous.end > 4 * span
    )
      return { base: current };
    if (current.end <= previous.end) return { base: previous };
    const diff = R.changes(previous.all, current.all, current.step)
      .filter(
        (d) =>
          (rule.side === "all" || rule.side === d.side) &&
          (rule.change === "all" || rule.change === d.kind),
      )
      .sort(
        (a, b) => C.distance(a, current.price) - C.distance(b, current.price),
      );
    if (!diff.length) return { base: current };
    const evidence = (z) => z?.members ?? [];
    // One inbox message per rule/close. Bound its storage and make truncation explicit.
    return {
      base: current,
      sample: {
        t: current.end,
        from: previous.end,
        close: current.price,
        basis: previous.price,
        total: diff.length,
        sources: {
          step: current.step,
          before: previous.versions,
          after: current.versions,
        },
        changes: diff
          .slice(0, 12)
          .map(({ side, low, high, kind, before, after }) => ({
            side,
            low,
            high,
            kind,
            before: evidence(before),
            after: evidence(after),
          })),
      },
    };
  }
  // Each side gets its own aligned history. The same 4h window commonly
  // participates on both sides, even when one 15m candle has changed.
  async function history(item, sample, read, now = Date.now()) {
    const { from, t } = sample;
    if (
      item.provider !== "binance" ||
      item.market !== "perp" ||
      ![from, t].every(
        (x) => Number.isSafeInteger(x) && x > 0 && x % span === 0,
      ) ||
      from >= t ||
      t - from > 4 * span ||
      t > now
    )
      throw Error("无法核对原始收盘时间");
    const pending = new Map();
    // A network failure or incomplete first cutoff must not hide revocation
    // on another window. Only access errors short-circuit the parallel reads.
    let failure;
    async function load(frame, limit) {
      try {
        return await read(frame, limit);
      } catch (error) {
        if (error?.status === 401 || error?.status === 403) throw error;
        failure ??= error ?? Error("历史数据不可用");
      }
    }
    async function at(end) {
      const values = await Promise.all(
        C.frames.map(async (f) => {
          const limit = C.boundary(f, end),
            key = f + "/" + limit;
          if (!pending.has(key)) pending.set(key, load(f, limit));
          return [f, await pending.get(key)];
        }),
      );
      return Object.fromEntries(values);
    }
    const [start, finish] = await Promise.all([at(from), at(t)]);
    if (failure != null) throw failure;
    const [before, after] = await Promise.all([
      capture(item, start, from),
      capture(item, finish, t),
    ]);
    const delta = R.changes(before.base.all, after.base.all, item.step);
    return { before, after, delta };
  }
  function compare(sample, change, replay) {
    const sources = sample.sources;
    const match = replay.delta.find(
      (d) =>
        d.side === change.side &&
        d.kind === change.kind &&
        d.low === change.low &&
        d.high === change.high,
    );
    const signature = (rows) =>
      JSON.stringify(
        rows.map((r) => [r.frame, r.confirmed, ...r.touches.map((x) => x.t)]),
      );
    let agrees = !!match;
    const results = {};
    for (const side of ["before", "after"]) {
      const base = replay[side].base,
        original = sources?.[side];
      if (
        base.price !== (side === "before" ? sample.basis : sample.close) ||
        signature(change[side]) !== signature(match?.[side]?.members ?? [])
      )
        agrees = false;
      results[side] = Object.fromEntries(
        C.frames.map((f) => {
          const a = original?.[f],
            b = base.versions?.[f];
          let state = "legacy";
          if (a?.hash && b?.hash)
            state =
              sources.step !== base.step ||
              a.start !== b.start ||
              a.count !== b.count
                ? "coverage"
                : a.hash === b.hash
                  ? "same"
                  : "revised";
          return [f, state];
        }),
      );
    }
    const states = Object.values(results).flatMap((x) => Object.values(x));
    const status = ["revised", "coverage", "legacy", "same"].find((k) =>
      states.includes(k),
    );
    return { agrees, status, results };
  }
  return {
    sides,
    changes,
    span,
    grace,
    accepts,
    observe,
    evaluate,
    capture,
    history,
    compare,
  };
})();
