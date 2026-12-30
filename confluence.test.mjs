import { test } from "node:test";
import assert from "node:assert/strict";
import "./engine.js";
import "./service/atlas_service/static/confluence.js";
const C = AtlasConfluence;
const zone = (frame, low, high, side = "l", confirmed = 5) => ({
  frame,
  low,
  high,
  side,
  confirmed,
});
const compact = (result) =>
  result.map((x) => [x.low, x.high, x.members.map((m) => m.frame).join("/")]);
test("tick segments give credit only to cycles that overlap at that price", () => {
  const z = [
    zone("15m", 95, 108),
    zone("1h", 100, 111),
    zone("4h", 105, 116, "l", 13),
  ];
  const out = C.bands(z, 1);
  assert.deepEqual(compact(out), [
    [100, 104, "15m/1h"],
    [105, 108, "15m/1h/4h"],
    [109, 111, "1h/4h"],
  ]);
  assert.equal(out[1].confirmed, 13);
  assert.deepEqual(compact(C.bands(z.slice().reverse(), 1)), compact(out));
});
test("opposite sides, disjoint chains and duplicate frames cannot inflate the count", () => {
  const z = zone("15m", 1, 3);
  assert.deepEqual(C.bands([z, z, zone("1h", 2, 3, "h")], 1), []);
  assert.deepEqual(
    compact(C.bands([z, z, zone("1h", 3, 5), zone("4h", 5, 6)], 1)),
    [
      [3, 3, "15m/1h"],
      [5, 5, "1h/4h"],
    ],
  );
  assert.throws(() =>
    C.combine([{ frame: "1h" }, { frame: "1h" }, { frame: "15m" }], 1),
  );
});
test("price grids handle legal single ticks, decimals, micro contracts and off-grid gaps", () => {
  const overlap = (l, h, t) =>
    compact(C.bands([zone("4h", l, h), zone("15m", l, h)], t));
  assert.deepEqual(overlap(0.1 + 0.2, 0.39, 0.1), [[0.3, 0.3, "15m/4h"]]);
  assert.deepEqual(overlap(1.01, 1.24, 0.25), []);
  assert.deepEqual(overlap(0.000000111, 0.00000014, 1e-8), [
    [1.2e-7, 1.4e-7, "15m/4h"],
  ]);
  assert.throws(() => C.bands([], 0));
});
test("a deterministic sweep agrees with direct per-tick voting", () => {
  for (let seed = 1; seed <= 80; seed++) {
    const zs = C.frames.map((frame, i) => {
      const start = 1 + ((seed * (i + 2)) % 10);
      return zone(frame, start, start + (seed % (i + 6)));
    });
    const result = C.bands(zs, 1);
    for (let i = 1; i <= 19; i++) {
      const covering = zs.filter((z) => z.low <= i && i <= z.high);
      const actual = result.filter((z) => z.low <= i && i <= z.high);
      assert.deepEqual(
        actual.flatMap((z) => z.members),
        covering.length > 1 ? covering : [],
      );
    }
  }
});
const cutoff = 1800000000000 + 37 * 60000;
function data(f) {
  const span = C.spans[f],
    end = C.boundary(f, cutoff);
  return Array.from({ length: 205 }, (_, i) => {
    const c = 100 + Math.sin(i * 0.3) * 2;
    return {
      t: end + (i - 200) * span,
      end: end + (i - 199) * span,
      o: c,
      h: c + 1,
      l: c - 1,
      c,
      v: 3,
      closed: true,
    };
  });
}
const options = { step: 0.01, cutoff, quality: "ok" };
test("common cutoff, independent closes, real zone anchors and no changes from future candles", () => {
  const parts = C.frames.map((f) => {
    const rows = data(f),
      initial = C.inspect(f, rows, options);
    assert.equal(initial.end, C.boundary(f, cutoff));
    assert.equal(initial.rows.length, 200);
    for (const b of rows.slice(200)) {
      b.h = 10000;
      b.l = 1;
      b.closed = false;
      b.c = 5000;
    }
    assert.deepEqual(C.inspect(f, rows, options), initial);
    return initial;
  });
  const summary = C.combine(parts, 0.01);
  assert.equal(summary.nearest.length, 2);
  for (const b of summary.all) {
    assert.equal(b.members.length, 3);
    for (const z of b.members) {
      assert.ok(
        z.touches[0].t < z.touches[1].t &&
          z.touches[1].t < z.confirmed &&
          z.confirmed <= cutoff,
      );
    }
  }
  assert.equal(
    C.anchor(parts[0].rows, 199, cutoff, cutoff - 10000000),
    cutoff - 10000000,
  );
  assert.equal(
    C.anchor(parts[0].rows, 199, cutoff - 5000000),
    cutoff - 5000000,
  );
});
test("bad quality, warmup, dropped, open, stale and wrongly spaced candles fail closed", () => {
  const rows = data("1h").slice(0, 200);
  const read = (r, o = options) => C.inspect("1h", r, o);
  for (const r of [
    rows.slice(61),
    rows.filter((_, i) => i !== 186),
    rows.slice(0, -1),
    rows.map((x, i) => (i === 199 ? { ...x, closed: false } : x)),
    rows.map((x, i) => (i === 3 ? { ...x, end: x.end - 10 } : x)),
  ])
    assert.throws(() => read(r));
  assert.throws(() => read(rows, { ...options, quality: "delayed" }));
  const sessions = rows.filter((_, i) => i !== 180);
  assert.equal(
    read(sessions, { ...options, continuous: false }).rows.length,
    199,
  );
});
test("distance is measured against the latest completed 15-minute close", () => {
  const parts = C.frames.map((frame) => ({
    frame,
    price: frame === "15m" ? 99 : 150,
    zones: [
      zone(frame, 85, 92),
      zone(frame, 98, 100),
      zone(frame, 101, 105, "h"),
    ],
  }));
  const out = C.combine(parts, 0.1);
  assert.deepEqual(
    out.nearest.map((x) => x.low),
    [98, 101],
  );
  assert.equal(out.price, 99);
  assert.equal(C.distance(out.nearest[0], 99), 0);
});

test("perpetual confluence rejects absent, coerced or out-of-range volume", () => {
  const rows = data("1h");
  for (const v of [undefined, null, false, true, [], [3], {}, "", " ", "0x03",
    "1e2", -1, NaN, Infinity, "9".repeat(400), "0." + "0".repeat(350) + "1"]) {
    rows[35].v = v;
    assert.throws(() => C.inspect("1h", rows, options), /成交量/);
  }
  rows[35].v = null;
  assert.equal(C.inspect("1h", rows, { ...options, continuous:false }).rows[35].v, null);
});

test("perpetual OHLC must not pass through implicit comparisons", () => {
  const rows = data("15m");
  for (const key of ["o", "h", "l", "c"]) {
    const n = rows[199][key];
    rows[199][key] = [n];
    assert.throws(() => C.inspect("15m", rows, options), /价格/);
    rows[199][key] = n;
  }
});

test("only the retained closed window is validated and decimal inputs stay immutable", () => {
  const rows = data("4h"), first = rows[0], span = C.spans["4h"];
  const older = Array.from({length:300}, (_, i) => ({
    ...first, t:first.t-(300-i)*span, end:first.end-(300-i)*span,
  }));
  rows[199] = Object.freeze({ ...rows[199], v:"0.000", c:String(rows[199].c) });
  const source = [...older, ...rows];
  for (const r of [source[0], rows[200]])
    Object.defineProperty(r, "v", { get() { throw Error("outside window"); } });
  const part = C.inspect("4h", source, options);
  assert.equal(part.rows.length, 499);
  assert.equal(part.rows.at(-1).v, 0);
  assert.equal(part.price, Number(rows[199].c));
  assert.equal(rows[199].v, "0.000");
});
