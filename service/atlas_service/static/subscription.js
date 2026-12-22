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
  function observe(item, pack, cutoff) {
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
    return {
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
  return { sides, changes, span, grace, accepts, observe, evaluate };
})();
