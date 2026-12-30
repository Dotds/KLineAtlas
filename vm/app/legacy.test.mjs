// Synthetic Binance-shaped responses only. Never use the network in these tests.
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeRules, checkRules } from "./legacy.mjs";

const T = Date.UTC(2026, 11, 29, 16, 15); // 00:15 in Shanghai
const minute = 60000, quarter = 15 * minute, hour = 4 * quarter;
const rule = {
  id: "r-1", revision: 1, enabled: true, instrument: "BTCUSDT", frame: "15m",
  tick: 0.1, mode: "up_price", price: "100.0", repeat: true, cooldown: 1,
  quiet: [22, 7], zone: "Asia/Shanghai",
};
const { price, ...common } = rule;
const up = { ...common, mode: "up" };
const sub = { ...common, mode: "confluence", side: "h", change: "add" };
const roundTrip = value => JSON.parse(JSON.stringify(value));

function poll(rules, prior, now, response) {
  return checkRules(rules, roundTrip(prior), {
    now, fetchImpl: async (url, options) => {
      const target = new URL(url);
      assert.equal(target.origin, "https://fapi.binance.com");
      assert.equal(options.credentials, "omit");
      assert.equal(options.redirect, "error");
      assert.ok(options.signal instanceof AbortSignal);
      return response(target);
    },
  });
}

const quote = (price, time) => url => {
  assert.equal(url.pathname, "/fapi/v1/trades");
  assert.equal(url.searchParams.get("symbol"), rule.instrument);
  assert.equal(url.searchParams.get("limit"), "1");
  return Response.json([{ price: String(price), time }]);
};
const trade = (prior, offset, value, rules = [rule], stamp = offset) =>
  poll(rules, prior, T + offset, quote(value, T + stamp));

test("normalizeRules strips external fields, accepts UI price strings and validates each mode", () => {
  const input = { ...rule, url: "unused", allowed: true, check: {}, extra: 42 };
  const [result] = normalizeRules([input]);
  assert.deepEqual(result, { ...rule, price: 100 });
  assert.notEqual(result.quiet, rule.quiet);
  assert.deepEqual(normalizeRules([sub]), [sub]);
  for (const mode of ["support", "resistance", "up", "down", "hold", "reject", "fail", "recover", "expire"])
    assert.deepEqual(normalizeRules([{ ...common, mode }]), [{ ...common, mode }]);
  for (const patch of [
    { id: "__proto__" }, { id: "a/b" }, { enabled: 1 }, { revision: 0 }, { repeat: "true" },
    { instrument: "BTCUSDT&x=1" }, { instrument: "ETHUSDC" }, { instrument: "csv-1" },
    { frame: "line" }, { frame: ["1h"] }, { mode: "constructor" }, { mode: "up" },
    { price: "0x12" }, { price: [] }, { price: "" }, { price: "1e999" }, { price: -1 },
    { price: 100.05 }, { price: 1e-15 }, { tick: "0.1" }, { tick: 0 }, { tick: Infinity },
    { cooldown: 1.5 }, { cooldown: 1441 }, { quiet: [7] }, { quiet: [12, 24] },
    { quiet: [0.1, 9] }, { quiet: ["1", 9] }, { zone: "No/Such_Zone" },
  ]) assert.throws(() => normalizeRules([{ ...rule, ...patch }]));
  for (const patch of [{ frame: "4h" }, { side: "x" }, { change: "test" }, { price: 2 }])
    assert.throws(() => normalizeRules([{ ...sub, ...patch }]));
  for (const input of [null, {}, [null], [rule, rule], new Array(2),
    Array.from({ length: 51 }, (_, i) => ({ ...rule, id: String(i) }))])
    assert.throws(() => normalizeRules(input));
});

test("crossing, quiet delivery, deterministic inbox ID, replay and cooldown", async () => {
  const first = await trade({}, 0, 99);
  assert.equal(first.errors, 0);
  assert.deepEqual(first.events, []);
  const crossed = await trade(first.prior, 10000, 100);
  const [event] = crossed.events;
  assert.deepEqual(crossed, await trade(first.prior, 10000, 100));
  assert.equal(event.key, "legacy:r-1:1:" + (T + 10000));
  assert.equal(event.at, T + 10000);
  assert.equal(event.message.quiet, true);
  assert.equal(event.message.read, false);
  assert.deepEqual(event.message.sample, { price: 100, t: T + 10000 });
  assert.match(event.title, /BTCUSDT.*上穿.*100/);
  assert.match(event.body, /99 → 100.*USDT/);
  assert.match(event.body, /静默时段/);
  let state = crossed;
  for (const [at, p] of [[10000, 100], [20000, 98], [30000, 101], [40000, 99], [60000, 99]]) {
    state = await trade(state.prior, at, p);
    assert.deepEqual(state.events, []);
  }
  const next = await trade(state.prior, 70000, 101);
  assert.equal(next.events.length, 1);
  assert.notEqual(next.events[0].message.id, event.message.id);
});

test("one-shot down-cross stays disabled until revision changes; pausing retains cooldown", async () => {
  const down = { ...rule, mode: "down_price", repeat: false, quiet: [0, 0] };
  let state = await trade({}, 0, 101, [down]);
  state = await trade(state.prior, 10000, 100, [down]);
  assert.equal(state.events[0].message.quiet, false);
  assert.equal(state.prior[rule.id].done, true);
  let requests = 0;
  for (const item of [down, { ...down, enabled: false, revision: 2 }]) {
    state = await poll([item], state.prior, T + 12000, () => requests++);
    assert.equal(state.events.length, 0);
  }
  assert.equal(requests, 0);
  const resumed = [{ ...down, revision: 3 }];
  state = await trade(state.prior, 20000, 110, resumed);
  state = await trade(state.prior, 30000, 90, resumed);
  assert.equal(state.events.length, 0);
  assert.equal(state.prior[rule.id].lastSent, T + 10000);
  assert.deepEqual((await poll([], state.prior, T + 40000, () => requests++)).prior, {});
});

test("trade baselines ignore delayed duplicates and reset on stale data, polling gaps or edits", async () => {
  const initial = (await trade({}, 0, 99)).prior;
  for (const stamp of [-1, 0]) {
    const duplicate = await trade(initial, 4000, 101, [rule], stamp);
    assert.equal(duplicate.events.length, 0);
    assert.deepEqual(duplicate.prior, initial);
    assert.equal((await trade(duplicate.prior, 8000, 101)).events.length, 1);
  }
  for (const stamp of [-5001, 15001]) {
    const bad = await trade(initial, 10000, 101, [rule], stamp);
    assert.equal(bad.errors, 1);
    assert.equal((await trade(bad.prior, 18000, 101)).events.length, 0);
  }
  assert.equal((await trade(initial, 45001, 102)).events.length, 0);
  for (const patch of [{ price: 101 }, { revision: 2 }])
    assert.equal((await trade(initial, 10000, 102, [{ ...rule, ...patch }])).events.length, 0);
});

test("a fresh worker does not bridge even a short restart with persisted quotes", async () => {
  const first = await trade({}, 0, 99);
  const restored = await import("./legacy.mjs?new-worker");
  const result = await restored.checkRules([rule], roundTrip(first.prior), {
    now: T + 12000, fetchImpl: url => quote(101, T + 12000)(new URL(url)),
  });
  assert.equal(result.errors, 0);
  assert.equal(result.prior[rule.id].price, 101);
  assert.deepEqual(result.events, []);
});

test("rules share a public read and observe exchange rate-limit cooldown", async () => {
  const rules = [rule, { ...rule, id: "two" }];
  let requests = 0;
  const limited = await poll(rules, {}, T, () => {
    requests++;
    return new Response(null, { status: 429, headers: { "Retry-After": "120" } });
  });
  assert.equal(requests, 1);
  assert.equal(limited.errors, 2);
  assert.equal(limited.prior.$blockedUntil, T + 120000);
  const paused = await poll(rules, limited.prior, T + 90000, () => requests++);
  assert.equal(requests, 1);
  const ready = await trade(paused.prior, 120000, 99, rules);
  assert.equal(ready.errors, 0);
  assert.equal(ready.events.length, 0);
  assert.equal((await trade(ready.prior, 130000, 100, rules)).events.length, 2);
});

// A second 15m peak confirms resistance at T in the subscription fixture.
// In the breakout fixture the zone already exists, and T closes above it.
function series(url, subscription = false) {
  assert.equal(url.pathname, "/fapi/v1/klines");
  const params = url.searchParams;
  assert.equal(params.get("limit"), "499");
  const frame = params.get("interval");
  const span = { "15m": quarter, "1h": hour, "4h": 4 * hour }[frame];
  const end = Number(params.get("endTime")) + 1;
  assert.equal(end % span, 0);
  const anchor = Math.floor(T / span) * span;
  return Array.from({ length: 160 }, (_, i) => {
    const start = end - (160 - i) * span;
    const position = (anchor - start) / span;
    const pivot = frame !== "4h" && [18, subscription && frame === "15m" ? 3 : 8].includes(position);
    const breakout = !subscription && start === T - quarter;
    return [start, "100", breakout ? "109" : pivot ? "105" : "101", "99",
      breakout ? "108" : "100", "10", start + span - 1];
  });
}

test("only a new closed breakout produces the exact review evidence; no startup replay", async () => {
  const data = url => Response.json(series(url));
  const initial = await poll([up], {}, T - 12000, data);
  assert.equal(initial.errors, 0);
  assert.deepEqual((await poll([up], {}, T + 1000, data)).events, []);
  const justStarted = await poll([up], {}, T + 999, data);
  assert.deepEqual((await poll([up], justStarted.prior, T + 11000, data)).events, []);
  const forming = await poll([up], initial.prior, T + 999, data);
  assert.equal(forming.events.length, 0);
  const fired = await poll([up], forming.prior, T + 1000, data);
  assert.equal(fired.errors, 0);
  const [event] = fired.events, [proof] = event.message.sample.signals;
  assert.equal(proof.confirmed, T);
  assert.equal(proof.t, T - quarter);
  assert.equal(proof.a, T - 18 * quarter);
  assert.equal(proof.b, T - 8 * quarter);
  assert.equal(proof.c, 108);
  assert.equal(proof.kind, "up");
  assert.equal(proof.side, "h");
  assert.match(event.body, /收盘价 108 USDT，压力/);
  const again = await poll([up], fired.prior, T + 12000, data);
  assert.deepEqual(again.events, []);
  assert.equal((await poll([up], initial.prior, T + 40000, data)).events.length, 0);
});

test("reject missing, shifted, stale, malformed or insufficient K lines before evaluating a breakout", async () => {
  const initial = await poll([up], {}, T - 5000, url => Response.json(series(url)));
  for (const mutate of [
    rows => rows.splice(12, 1), rows => rows.pop(), rows => rows.splice(0, 20),
    rows => rows.forEach(row => { row[0]++; row[6]++; }), rows => rows[4][3] = "200",
    rows => rows[3][5] = null,
  ]) {
    const bad = await poll([up], initial.prior, T + 3000, url => {
      const rows = series(url);
      mutate(rows);
      return Response.json(rows);
    });
    assert.equal(bad.errors, 1);
    assert.deepEqual(bad.events, []);
    const recovered = await poll([up], bad.prior, T + 14000, url => Response.json(series(url)));
    assert.equal(recovered.events.length, 0);
  }
});

test("confluence respects 8s grace, exact close, side filtering and review provenance", async () => {
  const rules = [sub, { ...sub, id: "other", side: "l" }];
  let count = 0;
  const load = url => { count++; return Response.json(series(url, true)); };
  const initial = await poll(rules, {}, T - 12000, load);
  assert.equal(initial.errors, 0);
  assert.equal(initial.events.length, 0);
  assert.equal(initial.prior[sub.id].base.end, T - quarter);
  assert.equal(count, 3);
  const early = await poll(rules, initial.prior, T + 7999, load);
  assert.equal(count, 3);
  const fired = await poll(rules, early.prior, T + 8000, load);
  assert.equal(fired.errors, 0);
  assert.equal(fired.events.length, 1);
  assert.equal(count, 6);
  const { message, body } = fired.events[0];
  assert.equal(message.rule, sub.id);
  assert.equal(message.sample.from, T - quarter);
  assert.equal(message.sample.t, T);
  assert.equal(message.sample.changes[0].kind, "add");
  assert.deepEqual(message.sample.changes[0].after.map(row => row.frame), ["15m", "1h"]);
  assert.match(body, /新增/);
  for (const when of ["before", "after"])
    for (const frame of ["15m", "1h", "4h"])
      assert.match(message.sample.sources[when][frame].hash, /^[0-9a-f]{64}$/);
  assert.equal((await poll(rules, fired.prior, T + 20000, load)).events.length, 0);
  assert.equal(count, 6);
  const restarted = await poll(rules, initial.prior, T + 60000, load);
  assert.equal(restarted.events.length, 0);
});

test("incomplete confluence keeps its baseline pending and never reports a partial signal", async () => {
  const initial = await poll([sub], {}, T - 12000, url => Response.json(series(url, true)));
  const failed = await poll([sub], initial.prior, T + 8000, url => {
    const rows = series(url, true);
    if (url.searchParams.get("interval") === "4h") rows.pop();
    return Response.json(rows);
  });
  assert.deepEqual(failed.events, []);
  assert.equal(failed.errors, 1);
  assert.equal(failed.prior[sub.id].pending, true);
  assert.equal(failed.prior[sub.id].base.end, T - quarter);
  let requests = 0;
  const pending = await poll([sub], failed.prior, T + 30000, () => requests++);
  assert.equal(requests, 0);
  assert.equal(pending.prior[sub.id].pending, true);
  assert.equal(pending.errors, 1);
});
