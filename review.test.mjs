import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { test } from "node:test";
import assert from "node:assert/strict";
import "./engine.js";
import "./service/atlas_service/static/review.js";
const R = AtlasReview;
const candle = (i, c = 100) => ({
  t: 1000 + i * 60,
  end: 1060 + i * 60,
  o: c,
  c,
  h: c + 1,
  l: c - 1,
  closed: true,
  v: 10,
});
function fixture(kind = "up", n = 10) {
  const rows = Array.from({ length: 141 + n }, (_, i) =>
    candle(i, i < 140 ? 100 : kind === "up" ? 106 : 94),
  );
  const e = {
    kind,
    i: 140,
    t: rows[140].t,
    c: rows[140].c,
    zone: {
      side: kind === "up" ? "h" : "l",
      low: 99,
      high: 101,
      a: 111,
      b: 123,
    },
    atr: 1,
    ratio: 1.5,
  };
  return { rows, e };
}
for (const kind of ["up", "down"]) {
  test(
    kind +
      " only strict opposite closes within 1–10 count, including after a retest",
    () => {
      const { rows, e } = fixture(kind, 11);
      const fail = kind === "up" ? 98 : 102;
      rows[141] = candle(141, kind === "up" ? 102 : 98);
      rows[142] = candle(142, kind === "up" ? 99 : 101);
      rows[151] = candle(151, fail);
      const held = R.assess(rows, e, true);
      assert.equal(held.state, "held");
      assert.equal(held.retest, 1);
      assert.equal(held.steps.length, 10);
      rows[150] = candle(150, fail);
      assert.equal(R.assess(rows, e, true).failure, 10);
      rows[143] = candle(143, fail);
      const lost = R.assess(rows, e, true);
      assert.equal(lost.state, "failed");
      assert.equal(lost.failure, 3);
      assert.equal(lost.retest, 1);
      assert.equal(lost.confirmed, rows[140].end);
      assert.equal(lost.a, rows[111].t);
    },
  );
}
test("incomplete failures, gaps in observation or warmup, zero denominator", () => {
  const { rows, e } = fixture("up", 7);
  rows[141] = candle(141, 96);
  const r = R.assess(rows, e, true);
  assert.equal(r.state, "pending");
  assert.equal(r.failure, 1);
  rows[142].t++;
  const missing = R.assess(rows, e, true);
  assert.equal(missing.state, "unknown");
  assert.equal(missing.failure, 0);
  assert.equal(R.assess(rows, e, false).state, "pending");
  rows[142].t--;
  rows[14].end--;
  assert.equal(R.assess(rows, e, true).state, "unknown");
  assert.equal(R.summary([r, missing]).rate, null);
  assert.throws(() => R.collect(rows, { tick: 0.1, quality: "disputed" }));
});
test("filters do not select the denominator by outcome, missing volume is excluded", () => {
  const list = [
    { state: "held", kind: "up", ratio: 2 },
    { state: "failed", kind: "up", ratio: 1.5 },
    { state: "pending", kind: "up", ratio: null },
    { state: "held", kind: "down", ratio: 1.3 },
  ];
  const r = R.summary(list, { side: "up", volume: true, state: "failed" });
  assert.equal(r.complete, 2);
  assert.equal(r.rate, 0.5);
  assert.equal(r.shown.length, 1);
  assert.equal(r.count.pending, 0);
  assert.equal(R.summary(list).rate, 2 / 3);
});
test("persistent evidence disambiguates concurrent breaks and rejects corrections", () => {
  const { rows, e } = fixture();
  const a = R.evidence(e, rows);
  assert.equal(R.same(a, { ...a, title: "突破确认" }), true);
  for (const k of [
    "a",
    "b",
    "confirmed",
    "high",
    "low",
    "c",
    "atr",
    "ratio",
    "t",
  ])
    assert.equal(R.same(a, { ...a, [k]: a[k] + 1 }), false);
  assert.equal(R.same(a, { ...a, kind: "down" }), false);
  const other = R.assess(rows, { ...e, zone: { ...e.zone, low: 94 } }, true);
  rows[142] = candle(142, 95);
  assert.notEqual(R.assess(rows, e, true).state, other.state);
});
function signalBars() {
  return Array.from({ length: 200 }, (_, i) => {
    const c = i < 171 ? 100 + Math.sin(i * 0.3) * 2 : i < 176 ? 108 : 93;
    return candle(i, c);
  });
}
test("the real engine confirms after warmup, no lookahead from future or unfinished candles", async () => {
  const rows = signalBars(),
    item = { id: "one", provider: "csv", step: 0.01 };
  const all = R.collect(rows, { tick: 0.01 });
  const e = all.records.find((e) => e.kind === "up" && e.i === 171);
  assert.ok(e);
  assert.equal(e.failure, 5);
  const prefix = () => R.collect(rows, { tick: 0.01, cutoff: rows[174].t });
  const early = prefix(),
    ver = await R.version(early.rows, item, "1m");
  assert.equal(early.records[0].state, "pending");
  assert.equal(early.records[0].steps.length, 3);
  rows[176] = candle(176, 110);
  assert.deepEqual(prefix(), early);
  assert.equal(await R.version(prefix().rows, item, "1m"), ver);
  assert.notEqual(await R.version(prefix().rows, item, "1h"), ver);
  rows[173] = candle(173, 109);
  assert.notEqual(await R.version(prefix().rows, item, "1m"), ver);
  const preview = rows.slice(0, 175);
  preview.at(-1).closed = false;
  assert.equal(R.collect(preview, { tick: 0.01 }).records[0].steps.length, 2);
  assert.throws(() => R.collect([...preview, rows[175]], { tick: 0.01 }));
  assert.equal(R.collect(rows.slice(0, 140), { tick: 0.01 }).records.length, 0);
});

test("linked close excludes a later failure from review evidence and the version", async () => {
  const rows = signalBars(), item = { id: "test", provider: "binance", step: 0.01 };
  const selected = rows[176];
  const inspect = () => R.collect(rows, {
    tick: item.step, cutoff: selected.t + 15, closedBy: selected.t + 30,
  });
  const early = inspect();
  assert.equal(early.rows.at(-1).end, selected.t);
  assert.equal(early.records[0].state, "pending");
  assert.equal(early.records[0].steps.length, 4);
  const hash = await R.version(early.rows, item, "1h");
  const exact = R.collect(rows, {tick:item.step, cutoff:selected.t + 45, closedBy:selected.end});
  assert.equal(exact.records.find(e => e.i === 171 && e.kind === "up").failure, 5);
  rows[176] = candle(176, 110);
  assert.deepEqual(inspect(), early);
  assert.equal(await R.version(inspect().rows, item, "1h"), hash);
});

test("the close ceiling never overrides an earlier visible right edge or an open candle", () => {
  const rows = [candle(0),candle(1),candle(2)];
  const collect = (cutoff,closedBy) => R.collect(rows, {tick:1,cutoff,closedBy}).rows;
  assert.equal(collect(rows[0].t, rows[2].end).length, 1);
  assert.equal(collect(rows[2].t, rows[0].t+15).length, 0);
  rows[2].closed = false;
  assert.equal(collect(rows[2].t, rows[2].end).length, 2);
  assert.throws(() => collect(rows[1].t, NaN));
  assert.throws(() => collect(rows[1].t, "1120"));
});

// Drive the UI through opening the panel, stopping before list rendering.
function linkedReview() {
  const S = { current:{id:"test",provider:"binance",step:1}, epoch:3 };
  const pane = {frame:"1h",rows:[candle(0),candle(1),candle(2)],status:"ok"};
  const source = readFileSync(new URL("./service/atlas_service/static/review-ui.js",import.meta.url),"utf8");
  const stop = new Error("snapshot captured");
  let snapshot, now = 1180;
  const review = runInNewContext(source + "\nSignalReview", {
    S, first:()=>pane, can:()=>true, modalID:0, Date:{now:()=>now},
    dialog:{addEventListener(){}}, window:{addEventListener(){}},
    AtlasReview:{...R,version:async rows=>{snapshot=rows; throw stop;}},
  });
  async function open() {
    snapshot = null;
    try { await review.open(); } catch (e) { if (e !== stop) throw e; }
    return snapshot.map(r=>r.end);
  }
  return { S, open, setNow:t=>{now=t;} };
}

test("review UI honors the linked pane end, clock, offset and return to live", async () => {
  const {S,open,setNow} = linkedReview();
  S.cursor = 1075; S.cursorEnd = 1090;
  assert.deepEqual(await open(),[1060]);
  S.cursor = 1105; S.cursorEnd = 1120;
  assert.deepEqual(await open(),[1060,1120]);
  setNow(1119);
  assert.deepEqual(await open(),[1060]);
  setNow(1180);
  S.offset = 1000;
  assert.deepEqual(await open(),[1060]);
  S.cursor = S.offset = null;
  assert.deepEqual(await open(),[1060,1120,1180]);
});

test("review UI fails closed for an empty prefix, malformed linked time or replay", async () => {
  const {S,open} = linkedReview();
  S.cursor = 1000; S.cursorEnd = 1015;
  await assert.rejects(open(),/没有已收盘/);
  S.cursor = 1075; S.cursorEnd = 1075;
  await assert.rejects(open(),/时刻/);
  S.cursorEnd = 1090; S.blind = true;
  await assert.rejects(open(),/无法读取/);
});
