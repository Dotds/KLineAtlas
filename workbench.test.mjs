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
