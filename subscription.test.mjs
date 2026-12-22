import { test } from "node:test";
import assert from "node:assert/strict";
import "./engine.js";
import "./service/atlas_service/static/confluence.js";
import "./service/atlas_service/static/radar.js";
import "./service/atlas_service/static/subscription.js";
const S = AtlasSubscription,
  now = 1728000000000,
  step = 0.1,
  id = "BTCUSDT";
const rule = {
  mode: "confluence",
  instrument: id,
  frame: "15m",
  side: "all",
  change: "all",
};
const member = (frame) => ({
  frame,
  confirmed: now - 1,
  touches: [{ t: 10 }, { t: 11 }],
});
const z = (count = 3, side = "h", low = 101) => ({
  side,
  low,
  high: low + 0.5,
  members: AtlasConfluence.frames.slice(0, count).map(member),
});
const prev = { id, end: now, price: 100, step, all: [z(2), z(3, "l", 88)] };
const next = { ...prev, end: now + S.span, all: [z(), z(2, "l", 88)] };
test("only matching side and change type are delivered, with start/end evidence", () => {
  const r = S.evaluate(rule, prev, next);
  assert.equal(r.sample.total, 2);
  assert.deepEqual(
    r.sample.changes.map((v) => v.kind),
    ["gain", "loss"],
  );
  assert.deepEqual(r.sample.changes[0].before, prev.all[0].members);
  assert.equal(
    S.evaluate({ ...rule, side: "l", change: "gain" }, prev, next).sample,
    undefined,
  );
  assert.equal(
    S.evaluate({ ...rule, change: "loss" }, prev, next).sample.total,
    1,
  );
  assert.equal(S.evaluate({ ...rule, side: "h" }, prev, next).sample.total, 1);
});
test("duplicate, older and initial observation do not send mail", () => {
  assert.deepEqual(S.evaluate(rule, null, next), { base: next });
  assert.deepEqual(S.evaluate(rule, next, next), { base: next });
  assert.deepEqual(S.evaluate(rule, next, prev), { base: next });
  assert.equal(S.evaluate(rule, { ...prev, step: 1 }, next).sample, undefined);
});
test("recovery retains the true interval for four closes then starts over", () => {
  const r = S.evaluate(rule, prev, { ...next, end: now + 4 * S.span });
  assert.equal(r.sample.from, now);
  assert.equal(r.sample.t, now + 4 * S.span);
  assert.equal(
    S.evaluate(rule, prev, { ...next, end: now + 5 * S.span }).sample,
    undefined,
  );
});
test("one close produces one bounded message, with the nearest segments first", () => {
  const r = S.evaluate(
    rule,
    { ...prev, all: [] },
    { ...next, all: Array.from({ length: 18 }, (_, i) => z(2, "h", 150 - i)) },
  );
  assert.equal(r.sample.total, 18);
  assert.equal(r.sample.changes.length, 12);
  assert.equal(r.sample.changes[0].low, 133);
  assert.deepEqual(r.sample.changes[0].before, []);
});
test("malformed options, unsupported instruments and missing data fail closed", () => {
  for (const patch of [
    { price: 1 },
    { change: "bad" },
    { frame: "1m" },
    { side: "__proto__" },
    { change: null },
  ])
    assert.ok(!S.accepts({ ...rule, ...patch }));
  assert.throws(() => S.evaluate({ ...rule, instrument: "other" }, prev, next));
  assert.throws(() => S.observe({ provider: "csv" }, {}, now));
  assert.throws(() =>
    S.observe(
      { provider: "binance", market: "perp", id, step },
      { "15m": { instrument_id: "other" } },
      now,
    ),
  );
});
