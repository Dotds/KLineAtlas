import { test } from "node:test";
import assert from "node:assert/strict";
import "./service/atlas_service/static/tools.js";
const { merge, locate, studies, exchange } = Workbench;
test("RSI Wilder warmup, flat, gain and loss", () => {
  assert.deepEqual(studies(Array(15).fill(1)).rsi, [
    ...Array(14).fill(null),
    50,
  ]);
  for (const d of [1, -1])
    assert.equal(
      studies(Array.from({ length: 15 }, (_, i) => 100 + i * d)).rsi.at(-1),
      d === 1 ? 100 : 0,
    );
});
test("EMA SMA seed and unscaled MACD", () => {
  const r = studies(Array(36).fill(123));
  assert.equal(r.macd[32], null);
  assert.deepEqual([r.signal[33], r.dif[33], r.macd[33]], [0, 0, 0]);
  assert.equal(
    studies([1, 2, 3, 4], { ...Workbench.defaults, ema: 3 }).ema[3],
    3,
  );
});
test("no selection across a gap and no reopening closed bars", () => {
  const a = { t: 10, end: 20, c: 2, closed: true },
    b = { ...a, t: 30, end: 40 };
  assert.equal(locate([a, b], 25), -1);
  assert.deepEqual(
    merge([b], [a, b, { ...b, c: 3, closed: false }], 0.01).rows,
    [a, b],
  );
  assert.ok(merge([b], [{ ...b, c: 4 }], 0.01).dispute);
});
test("legacy exchange strict allowlist", () => {
  const v = { format: "atlas-list/1", codes: ["NVDA.US", "BTC/USDT"] };
  assert.deepEqual(exchange(JSON.stringify(v)), v.codes);
  assert.throws(() => exchange(JSON.stringify({ ...v, token: "test" })));
});

test("level alerts follow the nearest active zone and the first tradable tick", () => {
  const groups = [
    { side: "h", low: 104, high: 105 },
    { side: "l", low: 97.55, high: 98.78 },
    { side: "h", low: 101.01, high: 102.25 },
  ];
  const [h, l] = Workbench.levels(groups, 100, 0.25);
  assert.equal(h.low, 101.01);
  assert.equal(h.target, 101.25);
  assert.equal(l.target, 98.75);
  assert.equal(l.mode, "down_price");
  assert.ok(Math.abs(h.percent - 1.01) < 1e-10);
  assert.equal(Workbench.levels(groups, 102.25, 0.25)[0].target, 102.5);
  assert.equal(Workbench.levels(groups, 98, 0.25)[1].target, 97.5);
  assert.equal(Workbench.levels(groups, 102.5, 0.25)[0].target, null);
  assert.deepEqual(Workbench.levels(groups, 0, 0.25), []);
  assert.deepEqual(Workbench.levels([], 1, 0.01), []);
  assert.equal(
    Workbench.levels(
      [{ side: "h", low: 0.000003, high: 0.000004 }],
      0.000002,
      1e-8,
    )[0].target,
    0.000003,
  );
});
test("name or symbol search ignores case and extra spaces", () => {
  const x = { name: "英伟达", code: "NVDAUSDT" };
  for (const t of [" nVda ", "伟达", ""])
    assert.equal(Workbench.matchItem(x, t), true);
  assert.equal(Workbench.matchItem(x, "BTC"), false);
});
