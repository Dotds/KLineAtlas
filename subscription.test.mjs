import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import "./engine.js";
import "./service/atlas_service/static/review.js";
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

const item = { id, step, provider: "binance", market: "perp" };
function history(frame, end) {
  const width = AtlasConfluence.spans[frame];
  const bars = Array.from({ length: 210 + (end - now) / width }, (_, i) => {
    const t = now - (210 - i) * width,
      v = i < 210 ? 100 + Math.sin(0.3 * i) * 2 : 112;
    return {
      t,
      end: t + width,
      o: v,
      h: v + 1,
      l: v - 1,
      c: v,
      v: 10,
      closed: true,
    };
  });
  return { instrument_id: id, frame, quality: "ok", bars };
}
const interval = { from: now, t: now + S.span };
async function setup() {
  const replay = await S.history(item, interval, history);
  const { sample: outgoing } = S.evaluate(
    { ...rule, side: "h", change: "loss" },
    replay.before.base,
    replay.after.base,
  );
  const sample = structuredClone(outgoing);
  return { sample, replay, d: sample.changes[0] };
}
test("two cutoffs load four distinct windows, with reproducible digests", async () => {
  const { sample, d } = await setup(),
    calls = new Set();
  const result = await S.history(item, sample, async (f, end) => {
    const key = f + end;
    assert.ok(!calls.has(key));
    calls.add(key);
    const data = history(f, end);
    data.bars.push({
      t: end,
      end: end + AtlasConfluence.spans[f],
      c: 100000,
      closed: true,
    });
    return data;
  });
  assert.equal(calls.size, 4);
  const check = S.compare(sample, d, result);
  assert.equal(check.status, "same");
  assert.ok(check.agrees);
  for (const side of ["before", "after"])
    for (const part of result[side].parts)
      assert.equal(
        part.rows.at(-1).end,
        AtlasConfluence.boundary(part.frame, result[side].base.end),
      );
  assert.equal(sample.sources.before["15m"].count, 210);
  assert.equal(sample.sources.after["15m"].count, 211);
  assert.ok(!JSON.stringify(sample).includes('"bars"'));
});
test("even a volume-only correction is detected without mutating the alert", async () => {
  const { sample, d } = await setup(),
    source = JSON.stringify(sample);
  const revised = await S.history(item, sample, (f, t) => {
    const data = history(f, t);
    if (f === "15m" && t === sample.t) data.bars[5].v++;
    return data;
  });
  const check = S.compare(sample, d, revised);
  assert.equal(check.status, "revised");
  assert.equal(check.results.before["15m"], "same");
  assert.equal(check.results.after["15m"], "revised");
  assert.equal(check.agrees, true);
  assert.equal(JSON.stringify(sample), source);
});
test("legacy messages compare trigger evidence only; window differences are inconclusive", async () => {
  const { sample, d, replay } = await setup();
  delete sample.sources;
  const r = S.compare(sample, d, replay);
  assert.equal(r.status, "legacy");
  assert.equal(r.agrees, true);
  assert.equal(S.compare({ ...sample, close: 12 }, d, replay).agrees, false);
  d.before[0].touches[0].t += 1;
  assert.equal(S.compare(sample, d, replay).agrees, false);
  const fresh = await setup();
  const shifted = await S.history(item, fresh.sample, (f, end) => {
    const data = history(f, end);
    data.bars.shift();
    return data;
  });
  assert.equal(S.compare(fresh.sample, fresh.d, shifted).status, "coverage");
});
test("reject bad history, gap, missing period, wrong symbol and invalid times", async () => {
  for (const patch of [
    { frame: "5m" },
    { instrument_id: "other" },
    { quality: "gap" },
    { bars: [] },
  ]) {
    await assert.rejects(
      S.history(item, interval, (f, e) => ({ ...history(f, e), ...patch })),
    );
  }
  for (const t of [now - 1, now, now + 1, now + 5 * S.span, NaN])
    await assert.rejects(S.history(item, { ...interval, t }, history));
  await assert.rejects(S.history(item, interval, history, now));
});
test("a full hour across both higher-period closes fetches six correct histories", async () => {
  const calls = [];
  const from = now - S.span;
  await S.history(item, { from, t: from + 4 * S.span }, (f, e) => {
    calls.push(f + e);
    const data = history(f, now);
    for (const bar of data.bars) {
      bar.t += e - now;
      bar.end += e - now;
    }
    return data;
  });
  assert.equal(new Set(calls).size, 6);
});
test("replay keeps each chart close separate from the 15m message basis", async () => {
  // Cross the next hourly close, but not the 4h close.
  const t = now + 4 * S.span;
  const sample = { from: t - S.span, t };
  const calls = [];
  const replay = await S.history(item, sample, (frame, end) => {
    calls.push([frame, end]);
    const data = history(frame, end);
    const close = { "15m": 100, "1h": 110, "4h": 120 }[frame] + Number(end === t);
    Object.assign(data.bars.at(-1), { o: close, h: close, l: close, c: close });
    return data;
  }, t);
  const closes = (snap) => snap.parts.map((p) => [p.frame, p.end, p.price]);
  assert.equal(calls.length, 5);
  assert.equal(replay.before.base.price, 100);
  assert.equal(replay.after.base.price, 101);
  assert.deepEqual(closes(replay.before), [
    ["15m", sample.from, 100], ["1h", now, 110], ["4h", now, 120],
  ]);
  assert.deepEqual(closes(replay.after), [
    ["15m", t, 101], ["1h", t, 111], ["4h", now, 120],
  ]);
});

const nextTurn = () => new Promise(resolve => setImmediate(resolve));
for (const status of [401, 403]) {
  test(`review prioritizes HTTP ${status} over earlier failures on the other cutoff`, async () => {
    const denied = Object.assign(Error("denied"), { status });
    const calls = [];
    let release;
    const slow = new Promise(resolve => { release = resolve; });
    const replay = S.history(item, interval, async (frame, end) => {
      calls.push([frame, end]);
      if (frame === "1h") return slow;
      if (frame === "4h") return history(frame, end);
      if (end === interval.from) throw Object.assign(Error("offline"), { status: 503 });
      await nextTurn();
      throw denied;
    });
    try {
      // Do not delay revocation until a hung, unrelated request completes.
      const outcome = await Promise.race([
        replay.catch(e => e),
        nextTurn().then(nextTurn).then(() => "still waiting"),
      ]);
      assert.equal(outcome, denied);
      assert.equal(calls.length, 4);
    } finally {
      release(history("1h", now));
    }
  });
}

test("missing bars on one side cannot mask a late authorization version change", async () => {
  const changed = Object.assign(Error("permissions changed"), { status: 403 });
  await assert.rejects(S.history(item, interval, async (frame, end) => {
    if (frame === "15m" && end === interval.t) {
      await nextTurn();
      throw changed;
    }
    return { ...history(frame, end), quality: "gap" };
  }), e => e === changed);
});

test("a plain history failure retains its reason and a retry uses fresh windows", async () => {
  const failure = Object.assign(Error("rate limited"), { status: 429 });
  await assert.rejects(S.history(item, interval, (frame, end) => {
    if (frame === "4h") throw failure;
    return history(frame, end);
  }), e => e === failure);
  const replay = await S.history(item, interval, history);
  assert.equal(replay.after.base.end, interval.t);
});

// Mount only the dialog boundary. Use the real review controller and history loader.
for (const replaced of [false, true]) {
  test(`late permission version mismatch clears only its own review (replaced=${replaced})`, async () => {
    const state = { epoch: 1, version: 1, me: { role: "member" } };
    let wipes = 0, syncs = 0, release, first = true;
    const held = new Promise(resolve => { release = resolve; });
    const element = () => ({
      isConnected: true, append() {}, setAttribute() {}, focus() {},
      addEventListener() {}, replaceChildren() {}, remove() { this.isConnected = false; },
    });
    const dialog = { ...element(), open: true };
    const ui = runInNewContext(readFileSync(new URL(
      "./service/atlas_service/static/subscription-review.js", import.meta.url
    ), "utf8") + "\nSubscriptionReview", {
      S: state, AtlasSubscription, AtlasConfluence, dialog, modalID: 0,
      window: element(), document: { createElement: element }, $: element,
      btn: element, fmt: String, DOMException, SubscriptionUI: { allowed: () => true },
      query: params => new URLSearchParams(params).toString(),
      closePanel() { dialog.open = false; },
      wipe() { wipes++; }, guard: fn => fn(), sync() { syncs++; },
      async api(path) {
        if (path === "me/watchlists")
          return { authz_version: 1, groups: [{ items: [item] }] };
        const args = new URLSearchParams(path.split("?")[1]);
        if (first && args.get("frame") === "4h") {
          first = false;
          await held;
          return { authz_version: 2 };
        }
        throw Object.assign(Error("offline"), { status: 503 });
      },
    });
    const msg = { instrument: id, symbol: id, sample: interval };
    const change = { side: "h", kind: "loss", low: 10, high: 11 };
    const old = ui.open(msg, change, element());
    await nextTurn();
    assert.equal(first, false);
    if (replaced) await ui.open(msg, change, element());
    release();
    await old;
    assert.equal(dialog.open, replaced);
    assert.equal(wipes, replaced ? 0 : 1);
    assert.equal(syncs, replaced ? 0 : 1);
  });
}

test("a missing volume cannot create a subscription baseline or a replay revision", async () => {
  const { sample, d } = await setup();
  const saved = structuredClone(sample);
  const pack = Object.fromEntries(AtlasConfluence.frames.map(f => [f, history(f, now)]));
  pack["4h"].bars[12].v = null;
  await assert.rejects(S.capture(item, pack, now), /成交量/);
  await assert.rejects(S.history(item, sample, (f, end) => {
    const data = history(f, end);
    if (f === "15m" && end === sample.t) data.bars.at(-1).v = false;
    return data;
  }), /成交量/);
  const repaired = await S.history(item, sample, history);
  assert.equal(S.compare(sample, d, repaired).status, "same");
  assert.deepEqual(sample, saved);
});

test("equivalent decimal forms including zero share the numeric version", async () => {
  const read = (asText) => S.history(item, interval, (f, end) => {
    const data = history(f, end);
    data.bars[5].v = 0;
    if (asText) for (const r of data.bars) r.v = r.v.toFixed(3);
    return data;
  });
  const numeric = await read(false), decimal = await read(true);
  for (const side of ["before", "after"]) {
    assert.ok(numeric[side].base.versions["4h"].hash);
    assert.deepEqual(decimal[side].base, numeric[side].base);
  }
});
