import { test } from "node:test";
import assert from "node:assert/strict";
import "./engine.js";
import "./service/atlas_service/static/tools.js";
import "./service/atlas_service/static/confluence.js";
import "./service/atlas_service/static/radar.js";
const R = AtlasRadar,
  C = AtlasConfluence;
const band = (low, high, n = 2, side = "l", t = 1) => ({
  side,
  low,
  high,
  members: C.frames
    .slice(0, n)
    .map((frame) => ({ frame, confirmed: 99, touches: [{ t }, { t: 3 }] })),
});
const compact = (a, b, t = 0.1) =>
  R.changes(a, b, t).map((z) => [z.low, z.high, z.kind]);
test("only matching quotes and retained source contacts count toward an upgrade", () => {
  const old = [band(1, 2)],
    next = [band(1.3, 1.7, 3), band(1, 1.2), band(1.8, 2)];
  assert.deepEqual(compact(old, next), [[1.3, 1.7, "gain"]]);
  assert.deepEqual(compact(next, old), [[1.3, 1.7, "loss"]]);
  assert.deepEqual(compact(old, [band(1, 2, 3, "l", 2)]), [[1, 2, "replace"]]);
  assert.deepEqual(compact(old, [band(1, 2, 2, "h")]), [
    [1, 2, "drop"],
    [1, 2, "add"],
  ]);
  assert.deepEqual(compact(old, [band(2.1, 3, 3)]), [
    [1, 2, "drop"],
    [2.1, 3, "add"],
  ]);
});
test("shared ticks, gaps, partial removals and micro quotes remain exact", () => {
  assert.deepEqual(compact([band(0.1, 0.3)], [band(0.3, 0.5, 3)]), [
    [0.1, 0.2, "drop"],
    [0.3, 0.3, "gain"],
    [0.4, 0.5, "add"],
  ]);
  assert.deepEqual(compact([band(1e-8, 5e-8)], [band(1e-8, 3e-8)], 1e-8), [
    [4e-8, 5e-8, "drop"],
  ]);
  assert.deepEqual(compact([band(2, 4)], [band(2, 2), band(3, 4)], 1), []);
  assert.deepEqual(compact([band(2, 4)], [band(2, 2), band(4, 4)], 1), [
    [3, 3, "drop"],
  ]);
});
test("a consecutive comparison never alerts on initial, repeated, incomplete or older snapshots", () => {
  const now = { id: "one", step: 0.1, end: 1, all: [band(2, 3)] },
    first = R.advance(null, { now });
  assert.equal(first.notify, false);
  const gap = R.advance(first.last, null);
  assert.equal(gap.pending, true);
  const after = R.advance(gap.last, {
    now: { ...now, end: 4, all: [band(2, 3, 3)] },
  });
  assert.equal(after.from, 1);
  assert.equal(after.notify, true);
  assert.equal(after.delta[0].kind, "gain");
  assert.equal(
    R.advance(after.last, { now: { ...now, end: 4 } }).duplicate,
    true,
  );
  assert.equal(R.advance(after.last, { now }).last.end, 4);
  assert.throws(() => R.advance(after.last, { now: { ...now, id: "two" } }));
});
const item = {
  available: true,
  id: "x",
  step: 0.01,
  provider: "binance",
  actions: ["bars", "derive", "quote", "notify", "store"],
};
const end = 1728000000000 + 3 * 900000;
function pack() {
  return Object.fromEntries(
    C.frames.map((frame) => {
      const step = C.spans[frame],
        at = C.boundary(frame, end);
      return [
        frame,
        {
          frame,
          quality: "ok",
          bars: Array.from({ length: 211 }, (_, i) => {
            const t = at - (210 - i) * step,
              v = 100 + Math.sin(i * 0.3) * 2;
            return {
              t,
              end: t + step,
              o: v,
              c: v,
              h: v + 1,
              l: v - 1,
              closed: true,
              v: 10,
            };
          }),
        },
      ];
    }),
  );
}
test("both endpoints are causal, all cycles aligned to completed 15m bars", () => {
  const p = pack(),
    s = R.snapshot(item, p, end + 1000, 4);
  assert.equal(s.then.end, end - 3600000);
  assert.equal(s.now.end, end);
  assert.ok(s.now.all.length);
  for (const f of C.frames) p[f].bars.at(-1).c = 999;
  assert.deepEqual(R.snapshot(item, p, end + 1000, 4), s);
  p["15m"].bars.at(-2).c = 10000;
  assert.throws(() => R.snapshot(item, p, end));
});
test("bad quality, symbol mix-up, wrong frame, missing history and invalid windows fail closed", () => {
  for (const change of [
    { quality: "gap" },
    { instrument_id: "bad" },
    { frame: "1h" },
    { bars: [] },
  ]) {
    const p = pack();
    Object.assign(p["4h"], change);
    assert.throws(() => R.snapshot(item, p, end));
  }
  const p = pack();
  p["15m"].bars.splice(150, 1);
  assert.throws(() => R.snapshot(item, p, end));
  assert.throws(() => R.snapshot(item, pack(), end, 0));
});
test("shares use actual trading bars across a break", () => {
  const p = pack();
  p["15m"].bars.splice(204, 4);
  assert.equal(
    R.snapshot({ ...item, provider: "gateway" }, p, end, 4).then.end,
    end - 8 * 900000,
  );
});
test("fixed alerts use fresh trades, exact inward edges and first outside ticks", () => {
  const z = band(10, 11),
    h = band(13, 14, 2, "h"),
    now = { ...item, end, all: [z, h] };
  const draft = (b, price, patch = {}, time = end + 500) =>
    R.draft(
      item,
      now,
      b,
      { quality: "snapshot", clock: "trade", t: end, price, ...patch },
      time,
    );
  assert.equal(draft(z, 12).target, 11);
  assert.equal(draft(z, 10).target, 9.99);
  assert.equal(draft(h, 12).target, 13);
  assert.equal(draft(h, 14).target, 14.01);
  assert.throws(() => draft(h, 15));
  assert.throws(() => draft(z, 12, { clock: "batch" }));
  assert.throws(() => draft(z, 12, { t: end - 16000 }));
  assert.throws(() => draft(z, 12, { t: end + 900000 }, end + 900000));
  assert.throws(() => draft({ ...z }, 12));
});
test("hidden, CSV and unavailable instruments are never monitored", () => {
  for (const patch of [
    { provider: "csv" },
    { available: false },
    { actions: ["bars"] },
    { actions: ["derive"] },
  ])
    assert.equal(R.allowed({ ...item, ...patch }), false);
  assert.equal(
    R.allowed({ ...item, actions: ["bars", "derive"] }, "notify"),
    false,
  );
});

test("three-cycle filtering aligns displayed quote, sort distance and available actions", () => {
  const a = band(99, 100),
    b = band(97, 98, 3),
    c = band(102, 105, 3, "h");
  const sample = { price: 100, all: [a, b, c] };
  assert.equal(R.focus(sample).near, a);
  const filtered = R.focus(sample, true);
  assert.equal(filtered.near, b);
  assert.equal(filtered.min, 2);
  assert.deepEqual(filtered.levels, [b, c]);
  assert.equal(R.focus({ price: 100, all: [a] }, true).min, Infinity);
  assert.deepEqual(sample.all, [a, b, c]);
});
