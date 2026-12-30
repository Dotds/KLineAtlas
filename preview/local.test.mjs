import { test } from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import assert from "node:assert/strict";
import "../instruments.js";
import "../feeds.js";
import "../engine.js";
import "../service/atlas_service/static/review.js";
import "../service/atlas_service/static/confluence.js";
import "../service/atlas_service/static/radar.js";
import "../service/atlas_service/static/subscription.js";
import "../perps.js";
import "./local.js";
import "./market.js";
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key),
  setItem: (k, v) => storage.set(k, v),
};
const api = (path, b, rev = 0) =>
  Trial.handle(b ? "POST" : "GET", "/api/v1/" + path, b, {
    "If-Match": '"' + rev + '"',
  });
test("preview has no side effects and old revisions cannot overwrite groups", async () => {
  const path = "me/watchlists";
  const data = await api(path);
  assert.equal(data.total, 14);
  const b = {
    op: "add",
    list_ids: ["home"],
    instrument_ids: ["XAUUSDT", "SOLUSDT", "BAD"],
  };
  const p = await api(path + "/preview", b);
  assert.deepEqual(p.invalid, ["BAD"]);
  assert.equal(p.added_distinct, 1);
  assert.equal((await api(path)).total, 14);
  await api(path + "/batch", b);
  assert.equal((await api(path)).total, 15);
  await assert.rejects(api(path, { name: "stale" }), { status: 412 });
  await api(path, { name: "关注" }, 1);
  assert.equal((await api(path)).groups.length, 2);
});
test("journal is append-only in the trial UI and revisioned", async () => {
  const path = "me/journal",
    { id } = await api(path, {
      instrument: "BTCUSDT",
      observation: "a",
      against: "b",
    });
  await api(path, { id, text: "c" }, 1);
  const n = (await api(path)).entries[0];
  assert.equal(n.observation, "a");
  assert.equal(n.updates[0].text, "c");
  await assert.rejects(api(path, { id, text: "d" }, 1), { status: 412 });
});
test("trial filters future rows from the original response with no replacement data", async (t) => {
  const cutoff = 1700000100000;
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(
      [-1, 0, 1].map((i) => [
        cutoff + 60000 * i,
        2,
        3,
        1,
        2,
        100,
        cutoff + 60000 * (i + 1) - 1,
      ]),
    ),
  );
  const data = await api("me/replay", {
    instrument: "BTCUSDT",
    frame: "1m",
    cutoff,
  });
  assert.equal(data.bars.length, 1);
  assert.equal(data.bars[0].end, cutoff);
});

// A candle that opens before endTime can occupy the last slot in a full page.
function replayPage(t, instrument) {
  const end = Date.UTC(2025, 4, 5, 10, 15), span = 900000;
  const ctx = { end, span, calls: [], revised: -1, now: end + span };
  t.mock.method(Date, "now", () => ctx.now);
  t.mock.method(globalThis, "fetch", async url => {
    const q = new URL(url).searchParams, limit = Number(q.get("limit"));
    const until = Number(q.get("endTime"));
    ctx.calls.push(until);
    const last = Math.floor(until / span) * span;
    return Response.json(Array.from({ length: limit }, (_, i) => {
      const start = last - (limit - i - 1) * span;
      return [start, 10, 12, 9, 11, i === ctx.revised ? 8 : 7, start + span - 1];
    }));
  });
  ctx.read = (cutoff, digest) => api("me/replay", { instrument, frame: "15m", cutoff, digest });
  return ctx;
}

test("a note saved mid-candle reopens at the same close with the same full history", async t => {
  const ctx = replayPage(t, "BTCUSDT");
  const first = await ctx.read(ctx.end + 60000);
  const { id } = await api("me/journal", {
    instrument: "BTCUSDT", frame: "15m", cursor: first.cutoff, digest: first.digest,
    observation: "test", against: "test",
  });
  const notes = await api("me/journal");
  const saved = notes.entries.find(n => n.id === id);
  const reopened = await ctx.read(saved.cursor, saved.digest);
  assert.equal(first.bars.length, 499);
  assert.equal(saved.cursor, ctx.end);
  assert.deepEqual(reopened, first);
  assert.deepEqual(ctx.calls, [ctx.end - 1, ctx.end - 1]);
  assert.deepEqual(await api("me/journal"), notes);
});

test("saved replay rechecks the oldest volume immediately and shares concurrent reads", async t => {
  const ctx = replayPage(t, "SOLUSDT");
  const saved = await ctx.read(ctx.end);
  ctx.revised = 0;
  const check = () => ctx.read(saved.cutoff, saved.digest);
  await Promise.all([assert.rejects(check(), /历史版本已变化/), assert.rejects(check(), /历史版本已变化/)]);
  assert.equal(ctx.calls.length, 2);
  ctx.revised = -1;
  assert.deepEqual(await check(), saved);
});

test("a legacy 498-bar note restores only its exact original rows and rejects a revision", async t => {
  const ctx = replayPage(t, "DOGEUSDT");
  const full = await ctx.read(ctx.end);
  const original = full.bars.slice(1);
  const digest = async rows => Buffer.from(await crypto.subtle.digest(
    "SHA-256", new TextEncoder().encode(JSON.stringify(rows)),
  )).toString("hex");
  const saved = await digest(original);
  const restored = await ctx.read(ctx.end, saved);
  assert.deepEqual(restored, { cutoff: ctx.end, bars: original, digest: saved });
  await assert.rejects(ctx.read(ctx.end, await digest(original.slice(1))), /历史版本已变化/);
  ctx.revised = 1;
  await assert.rejects(ctx.read(ctx.end, saved), /历史版本已变化/);
});

test("a journal saved during the close grace keeps the previous complete page", async t => {
  const ctx = replayPage(t, "BNBUSDT");
  ctx.now = ctx.end + 999;
  const prior = await ctx.read(ctx.end);
  assert.equal(prior.bars.length, 499);
  assert.equal(prior.cutoff, ctx.end - ctx.span);
  ctx.now++;
  const next = await ctx.read(ctx.end);
  assert.equal(next.cutoff, ctx.end);
  assert.deepEqual(await ctx.read(prior.cutoff, prior.digest), prior);
  assert.deepEqual(ctx.calls, [prior.cutoff - 1, ctx.end - 1, prior.cutoff - 1]);
});

test("replay aligns weekly and leap-month requests before fetching", async t => {
  const calls = [];
  const week = Date.UTC(2024, 1, 26), month = Date.UTC(2024, 2, 1);
  t.mock.method(globalThis, "fetch", async url => {
    const q = new URL(url).searchParams, weekly = q.get("interval") === "1w";
    calls.push(Number(q.get("endTime")));
    const start = weekly ? week - 604800000 : Date.UTC(2024, 1, 1);
    return Response.json([[start, 10, 12, 9, 11, 7, (weekly ? week : month) - 1]]);
  });
  for (const [frame, boundary] of [["1w", week], ["1M", month]]) {
    const result = await api("me/replay", {
      instrument: "BTCUSDT", frame, cutoff: boundary + 3 * 86400000,
    });
    assert.equal(result.cutoff, boundary);
  }
  assert.deepEqual(calls, [week - 1, month - 1]);
});

// Each request captures the exchange response before any simulated latency.
function closeWindow(t, instrument, startOffset) {
  const end = Date.UTC(2025, 0, 1), width = 900000;
  const ctx = { end, now: end + startOffset, calls: 0 };
  t.mock.method(Date, "now", () => ctx.now);
  t.mock.method(globalThis, "fetch", async () => {
    const first = ++ctx.calls === 1;
    const rows = [
      [end - 2 * width, 10, 12, 9, 11, 25, end - width - 1],
      [end - width, 10, 12, 9, first ? 10 : 12, first ? 5 : 20, end - 1],
    ];
    if (ctx.wait) await ctx.wait;
    return Response.json(rows);
  });
  ctx.live = () => api("bars?instrument_id=" + instrument + "&frame=15m");
  ctx.replay = () => api("me/replay", { instrument, frame: "15m", cutoff: end });
  return ctx;
}

test("a live read refreshes a cached forming candle at the one-second close boundary", async t => {
  const ctx = closeWindow(t, "ETHUSDT", -100);
  const initial = (await ctx.live()).bars.at(-1);
  assert.equal(initial.closed, false);
  ctx.now = ctx.end + 999;
  assert.equal((await ctx.live()).bars.at(-1).closed, false);
  assert.equal(ctx.calls, 1);
  ctx.now++;
  const [a, b] = await Promise.all([ctx.live(), ctx.live()]);
  assert.equal(ctx.calls, 2);
  assert.deepEqual(a, b);
  const tail = a.bars.at(-1);
  assert.deepEqual([tail.closed, tail.c, tail.v], [true, 12, 20]);
  assert.deepEqual([initial.closed, initial.c, initial.v], [false, 10, 5]);
});

test("blind replay cannot promote a provisional 90-second history cache to confirmed evidence", async t => {
  const ctx = closeWindow(t, "XRPUSDT", 500);
  const partial = await ctx.replay();
  assert.equal(partial.bars.length, 1);
  ctx.now = ctx.end + 1000;
  const final = await ctx.replay();
  assert.equal(final.cutoff, ctx.end);
  assert.equal(final.bars.at(-1).c, 12);
  assert.notEqual(final.digest, partial.digest);
  ctx.now += 89000;
  assert.deepEqual(await ctx.replay(), final);
  assert.equal(ctx.calls, 2);
});

test("a delayed response shared across a close keeps its original observation time", async t => {
  const ctx = closeWindow(t, "BNBUSDT", -500);
  let release;
  ctx.wait = new Promise(resolve => { release = resolve; });
  const early = ctx.live();
  ctx.now = ctx.end + 2000;
  const late = ctx.live();
  release();
  for (const result of await Promise.all([early, late]))
    assert.equal(result.bars.at(-1).closed, false);
  assert.equal(ctx.calls, 1);
  const updated = (await ctx.live()).bars.at(-1);
  assert.deepEqual([updated.closed, updated.c, ctx.calls], [true, 12, 2]);
});

const now = 1800000000000;
const day = {
  symbol: "BTCUSDT",
  openPrice: "10",
  lastPrice: "11",
  highPrice: "12",
  lowPrice: "9",
  quoteVolume: "112.2",
  closeTime: now,
};
const packet = {
  stream: "btcusdt@miniTicker",
  data: {
    e: "24hrMiniTicker",
    E: now,
    s: "BTCUSDT",
    c: "11",
    o: "10",
    h: "12",
    l: "9",
    q: "112.2",
  },
};
test("rolling statistics keep source time and never accept a different stream or invalid price", () => {
  const { decode } = TrialMarket;
  assert.deepEqual(decode(day, now), { ...decode(packet, now), push: false });
  assert.equal(decode(packet, now).percent, 10);
  for (const patch of [
    { openPrice: "0" },
    { quoteVolume: null },
    { quoteVolume: "NaN" },
    { closeTime: now + 5001 },
    { closeTime: now - 90001 },
    { lastPrice: 8 },
    { symbol: "BTCUSDC" },
    { highPrice: 10 },
  ])
    assert.equal(decode({ ...day, ...patch }, now), undefined);
  assert.equal(
    decode({ ...packet, stream: "ethusdt@miniTicker" }, now),
    undefined,
  );
  assert.equal(decode(packet, now + 15001), undefined);
});
test("late snapshots cannot replace newer push or add unselected symbols", () => {
  const { accept, decode } = TrialMarket,
    book = new Map(),
    ids = new Set(["BTCUSDT"]);
  assert.equal(accept(book, decode(packet, now), ids), true);
  for (const patch of [
    { lastPrice: 10 },
    { symbol: "ETHUSDT" },
    { closeTime: now - 1 },
  ])
    assert.equal(accept(book, decode({ ...day, ...patch }, now), ids), false);
  assert.equal(book.get(day.symbol).push, true);
  assert.equal(book.size, 1);
});
test("stable ranking preserves original order on ties and excludes stale, filtered and unavailable quotes", () => {
  const ids = ["b", "a", "c", "d", "e", "f"],
    book = new Map([
      ["a", { percent: 2, t: now }],
      ["b", { percent: 2, t: now }],
      ["c", { percent: 0, t: now }],
      ["d", { percent: 9, t: now - 90001 }],
      ["e", { percent: -1, t: now }],
    ]);
  const order = (k) =>
    TrialMarket.rank(ids, book, k, now)
      .rows.map((x) => x.id)
      .join("");
  assert.equal(order("original"), "bacdef");
  assert.equal(order("gainers"), "bacedf");
  assert.equal(order("losers"), "ecbadf");
  assert.deepEqual(TrialMarket.rank(ids, book, "original", now).count, {
    up: 2,
    flat: 1,
    down: 1,
    missing: 2,
  });
  assert.deepEqual(TrialMarket.rank(["a", "d"], book, "original", now).count, {
    up: 1,
    flat: 0,
    down: 0,
    missing: 1,
  });
  assert.equal(
    TrialMarket.rank(ids, book, "original", now + 90001).count.missing,
    6,
  );
});

test("front-only subscription shares aligned closes, waits on gaps, and pauses once", async (t) => {
  storage.clear();
  const E = 1728000000000,
    span = 900000,
    body = {
      instrument: "BTCUSDT",
      mode: "confluence",
      frame: "15m",
      side: "h",
      change: "loss",
      quiet: [23, 7],
      zone: "UTC",
      repeat: false,
      cooldown: 1,
    };
  let clock = E + 10000,
    missing = false,
    invalidVolume = false,
    calls = 0;
  globalThis.document = { hidden: false };
  globalThis.S = { blind: null };
  t.after(() => {
    delete globalThis.document;
    delete globalThis.S;
    storage.clear();
  });
  t.mock.method(Date, "now", () => clock);
  t.mock.method(globalThis, "fetch", async (url) => {
    const q = new URL(url).searchParams,
      frame = q.get("interval"),
      step = AtlasConfluence.spans[frame],
      end = +q.get("endTime") + 1;
    calls++;
    assert.equal(end % step, 0);
    const rows = Array.from({ length: 210 + (end - E) / step }, (_, i) => {
      const ts = E - (210 - i) * step,
        v = i < 210 ? 100 + Math.sin(i * 0.3) * 2 : 112;
      return [ts, v, v + 1, v - 1, v, 10, ts + step - 1];
    });
    if (invalidVolume && frame === "15m") rows.at(-1)[5] = null;
    return Response.json(missing && frame === "4h" ? rows.slice(0, -1) : rows);
  });
  const path = "me/alerts",
    inbox = async () => (await api("me/inbox")).messages,
    rules = async () => (await api(path)).rules;
  await assert.rejects(api(path, { ...body, frame: "1m" }), { status: 422 });
  await api(path, body);
  await api(path, { ...body, side: "l", repeat: true });
  await Trial.poll();
  await Trial.poll();
  assert.equal(calls, 3);
  assert.equal((await rules())[0].check.end, E);
  assert.deepEqual(await inbox(), []);
  clock += span;
  document.hidden = true;
  await Trial.poll();
  document.hidden = false;
  S.blind = {};
  await Trial.poll();
  S.blind = null;
  assert.equal(calls, 3);
  missing = true;
  await Trial.poll();
  assert.equal((await rules())[0].check.pending, true);
  assert.equal(calls, 6);
  missing = false;
  clock += 20000;
  await Trial.poll();
  assert.equal(calls, 6);
  clock += 39999;
  await Trial.poll();
  assert.equal(calls, 6);
  assert.deepEqual(await inbox(), []);
  clock += 1;
  invalidVolume = true;
  await Trial.poll();
  assert.equal(calls, 9);
  assert.deepEqual(await inbox(), []);
  for (const rule of await rules())
    assert.deepEqual(rule.check, { end: E, pending: true });
  invalidVolume = false;
  clock += 60000;
  await Trial.poll();
  await Trial.poll();
  const mail = await inbox(),
    [r, other] = await rules();
  // Both pending rules share one fresh set of windows at exactly 60s.
  assert.equal(calls, 12);
  assert.deepEqual(other.check, { end: E + span, pending: false });
  assert.equal(mail.length, 1);
  assert.equal(mail[0].sample.from, E);
  assert.equal(mail[0].sample.sources.before["15m"].count, 210);
  assert.equal(mail[0].sample.sources.after["15m"].count, 211);
  assert.deepEqual(
    mail[0].sample.sources.before["4h"],
    mail[0].sample.sources.after["4h"],
  );
  assert.equal(mail[0].sample.t, E + span);
  assert.equal(mail[0].sample.changes[0].kind, "loss");
  assert.equal(mail[0].quiet, true);
  assert.equal(r.enabled, false);
  assert.equal(other.enabled, true);
  await api(path, { id: r.id, enabled: true }, r.revision);
  assert.equal((await rules())[0].check.end, null);
  await Trial.poll();
  assert.equal((await inbox()).length, 1);
  assert.equal((await rules())[0].check.end, E + span);
});

test("pending retries share failures for one poll and keep contracts separate", async (t) => {
  storage.clear();
  const end = 1728086400000;
  let clock = end + 10000;
  globalThis.document = { hidden: false };
  globalThis.S = { blind: null };
  t.after(() => {
    delete globalThis.document;
    delete globalThis.S;
    storage.clear();
  });
  t.mock.method(Date, "now", () => clock);
  const reads = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    const q = new URL(url).searchParams,
      id = q.get("symbol"),
      f = q.get("interval"),
      width = AtlasConfluence.spans[f],
      stop = Number(q.get("endTime")) + 1;
    reads.push(id + "/" + f);
    const gap = f === "1h" && (id === "ETHUSDT" || clock < end + 130000);
    return Response.json(Array.from({ length: gap ? 139 : 140 }, (_, i) => {
      const start = stop - (140 - i) * width;
      return [start, 100, 101, 99, 100, 10, start + width - 1];
    }));
  });
  const path = "me/alerts";
  for (const [instrument, side] of [
    ["BTCUSDT", "l"], ["ETHUSDT", "h"], ["BTCUSDT", "h"],
  ]) {
    await api(path, {
      instrument, side, frame: "15m", mode: "confluence", change: "all",
      quiet: [0, 0], zone: "UTC", repeat: true, cooldown: 1,
    });
  }
  for (let i = 0; i < 3; i++) {
    reads.length = 0;
    await Trial.poll();
    assert.equal(reads.length, 6);
    assert.equal(new Set(reads).size, 6);
    for (const rule of (await api(path)).rules) {
      const pending = i < 2 || rule.instrument === "ETHUSDT";
      assert.deepEqual(rule.check, { pending, end: pending ? null : end });
    }
    assert.deepEqual((await api("me/inbox")).messages, []);
    clock += 60000;
  }
});

async function pairedSubscriptions(t, end, serve, offset = 10000) {
  storage.clear();
  globalThis.document = { hidden: false };
  globalThis.S = { blind: null };
  t.after(() => {
    delete globalThis.document;
    delete globalThis.S;
    storage.clear();
  });
  const ctx = { clock: end + offset, reads: [] };
  t.mock.method(Date, "now", () => ctx.clock);
  t.mock.method(globalThis, "fetch", async url => {
    const q = new URL(url).searchParams, frame = q.get("interval");
    const stop = Number(q.get("endTime")) + 1, width = AtlasConfluence.spans[frame];
    ctx.reads.push([frame, stop]);
    const rows = Array.from({ length: 150 }, (_, i) => {
      const start = stop - (150 - i) * width;
      return [start, 100, 101, 99, 100, 10, start + width - 1];
    });
    return serve(frame, rows, ctx) ?? Response.json(rows);
  });
  for (const side of ["l", "h"])
    await api("me/alerts", {
      instrument: "BTCUSDT", side, frame: "15m", mode: "confluence", change: "all",
      quiet: [0, 0], zone: "UTC", repeat: false, cooldown: 1,
    });
  ctx.checks = async () => (await api("me/alerts")).rules.map(r => r.check);
  return ctx;
}

test("a transient first read failure is shared until both subscriptions can retry", async t => {
  const end = Date.UTC(2024, 8, 20);
  let failed = false;
  const ctx = await pairedSubscriptions(t, end, frame => {
    if (frame === "1h" && !failed) {
      failed = true;
      return new Response(null, { status: 503 });
    }
  });
  await Trial.poll();
  assert.equal(ctx.reads.length, 3);
  const pending = { pending: true, end: null };
  assert.deepEqual(await ctx.checks(), [pending, pending]);
  ctx.clock += 59999;
  await Trial.poll();
  assert.equal(ctx.reads.length, 3);
  ctx.clock++;
  await Trial.poll();
  assert.equal(ctx.reads.length, 6);
  const ready = { pending: false, end };
  assert.deepEqual(await ctx.checks(), [ready, ready]);
  assert.deepEqual((await api("me/inbox")).messages, []);
});

test("a resumed rule listed first shares the pending rule's fresh history", async t => {
  const end = Date.UTC(2024, 8, 21);
  let missing = true;
  const ctx = await pairedSubscriptions(t, end, (frame, rows) => {
    if (frame === "4h" && missing) rows.pop();
  });
  await Trial.poll();
  const [first] = (await api("me/alerts")).rules;
  assert.ok(first.check.pending);
  await api("me/alerts", { id: first.id, enabled: false }, first.revision);
  await api("me/alerts", { id: first.id, enabled: true }, first.revision + 1);
  missing = false;
  ctx.clock += 60000;
  const capture = t.mock.method(AtlasSubscription, "capture");
  await Trial.poll();
  const ready = { pending: false, end };
  assert.deepEqual(await ctx.checks(), [ready, ready]);
  assert.equal(capture.mock.callCount(), 1);
  assert.equal(ctx.reads.length, 6);
  assert.deepEqual((await api("me/inbox")).messages, []);
});

test("a resumed subscription cannot shorten another rule's retry delay", async t => {
  const end = Date.UTC(2024, 8, 23);
  const ctx = await pairedSubscriptions(t, end, (frame, rows, state) => {
    if (frame === "1h" && state.reads.length <= 3)
      return new Response(null, { status: 503 });
  });
  await Trial.poll();
  const [first] = (await api("me/alerts")).rules;
  await api("me/alerts", { id: first.id, enabled: false }, first.revision);
  await api("me/alerts", { id: first.id, enabled: true }, first.revision + 1);
  ctx.clock += 59999;
  await Trial.poll();
  const ready = { pending: false, end };
  assert.deepEqual(await ctx.checks(), [ready, { pending: true, end: null }]);
  assert.equal(ctx.reads.length, 4);
  ctx.clock++;
  await Trial.poll();
  assert.deepEqual(await ctx.checks(), [ready, ready]);
  assert.equal(ctx.reads.length, 7);
  assert.deepEqual((await api("me/inbox")).messages, []);
});

test("crossing a 15m close during a read keeps one cutoff until the next poll", async t => {
  const end = Date.UTC(2024, 8, 22), span = AtlasSubscription.span;
  const ctx = await pairedSubscriptions(t, end, (_frame, _rows, state) => {
    state.clock = end + span + AtlasSubscription.grace;
  }, span - 1);
  await Trial.poll();
  const previous = { pending: false, end };
  assert.deepEqual(await ctx.checks(), [previous, previous]);
  assert.equal(ctx.reads.length, 3);
  await Trial.poll();
  const next = { pending: false, end: end + span };
  assert.deepEqual(await ctx.checks(), [next, next]);
  assert.equal(ctx.reads.length, 4);
  assert.deepEqual(ctx.reads.at(-1), ["15m", end + span]);
});

test("inbox versions ignore invalid volume and gaps strictly beyond each close", async (t) => {
  const item = (await api("me/watchlists")).groups[0].items.find(x => x.id === "BTCUSDT");
  const from = 1728000000000, interval = { from, t: from + 900000 };
  let tail = "clean";
  let calls = 0;
  t.mock.method(globalThis, "fetch", async url => {
    const q = new URL(url).searchParams, frame = q.get("interval");
    const end = Number(q.get("endTime")) + 1, width = AtlasConfluence.spans[frame];
    calls++;
    const bar = (start, volume) => [start, 100, 101, 99, 100, volume, start + width - 1];
    const rows = Array.from({ length: 150 }, (_, i) => bar(end - (150 - i) * width, 10));
    if (tail === "volume") rows.push(bar(end, null));
    if (tail === "gap") rows.push(bar(end + width, 10));
    return Response.json(rows);
  });
  const check = () => AtlasSubscription.history(item, interval, (frame, before) =>
    Trial.handle("GET", "/api/v1/bars?" + new URLSearchParams({
      instrument_id: item.id, frame, before,
    }), undefined, { "Cache-Control": "no-cache" }));
  const original = await check();
  for (tail of ["volume", "gap"]) {
    calls = 0;
    const result = await check();
    assert.equal(calls, 4);
    for (const side of ["before", "after"]) {
      assert.deepEqual(result[side].base, original[side].base);
      for (const part of result[side].parts) {
        assert.equal(part.rows.length, 150);
        assert.equal(part.rows.at(-1).end, part.end);
      }
    }
  }
});

test("blind replay excludes a straddling month but validates timestamps and in-range data", async t => {
  const jan = Date.UTC(2024, 0, 1), feb = Date.UTC(2024, 1, 1), mar = Date.UTC(2024, 2, 1);
  const rows = [[jan, 2, 3, 1, 2, 0, feb - 1], [feb, null, 3, 1, 2, 1, mar - 1]];
  t.mock.method(globalThis, "fetch", async () => Response.json(rows));
  const replay = (cutoff, digest) => api("me/replay", { instrument: "ETHUSDT", frame: "1M", cutoff, digest });
  const exact = await replay(feb);
  assert.equal(exact.cutoff, feb);
  assert.equal(exact.bars.length, 1);
  assert.deepEqual(await replay(feb + 86400000), exact);
  await assert.rejects(replay(mar), /价格/);
  await assert.rejects(replay(jan), /完整柱/);
  rows[1][6] = mar;
  // The whole month now shares a boundary. Reopen the note for a fresh read.
  await assert.rejects(replay(feb, exact.digest), /周期/);
});

test("an invalid historical cutoff never falls back to a live request", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json([]));
  for (const cutoff of [undefined, null, 0, -1, 1.5, NaN, "bad", Date.now() + 60000]) {
    await assert.rejects(api("me/replay", {
      instrument: "ETHUSDT", frame: "15m", cutoff,
    }), /截止时间/);
  }
  for (const before of ["", "0", "bad", "-1", "1.25", "0x10", "1e5", "9007199254740992"])
    await assert.rejects(api("bars?instrument_id=ETHUSDT&frame=15m&before=" + before), /截止时间/);
  assert.equal(fetch.mock.callCount(), 0);
});

test("inbox rechecks see repairs and revisions immediately without duplicating windows", async (t) => {
  const item = (await api("me/watchlists")).groups[0].items.find(x => x.id === "ETHUSDT");
  const from = 1728000000000, interval = { from, t: from + 900000 };
  let gap = true, volume = 10;
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    const q = new URL(url).searchParams, frame = q.get("interval");
    const end = Number(q.get("endTime")) + 1, width = AtlasConfluence.spans[frame];
    calls.push(frame + "/" + end);
    const rows = Array.from({ length: 150 }, (_, i) => {
      const start = end - (150 - i) * width;
      return [start, 100, 101, 99, 100, frame === "4h" ? volume : 10, start + width - 1];
    });
    return Response.json(gap && frame === "4h" ? rows.slice(0, -1) : rows);
  });
  const read = (frame, before, fresh = true) => Trial.handle(
    "GET", "/api/v1/bars?" + new URLSearchParams({ instrument_id: item.id, frame, before }),
    undefined, fresh ? { "Cache-Control": "no-cache" } : {},
  );
  const check = () => AtlasSubscription.history(item, interval, read);
  await assert.rejects(check(), /缺少最近收盘柱/);
  gap = false;
  const repaired = await check();
  assert.equal(repaired.after.parts[2].rows.length, 150);
  volume++;
  const updated = await check();
  assert.notEqual(repaired.before.base.versions["4h"].hash, updated.before.base.versions["4h"].hash);
  assert.equal(calls.length, 12);
  assert.equal(new Set(calls).size, 4);
  assert.equal((await read("4h", from, false)).bars[0].v, volume);
  assert.equal(calls.length, 12);
  // A missing volume must not turn into a revision to zero.
  volume = null;
  await assert.rejects(check(), /成交量/);
  volume = "0";
  const zero = await check();
  assert.equal(zero.after.parts[2].rows.at(-1).v, 0);
  assert.notEqual(zero.after.base.versions["4h"].hash, updated.after.base.versions["4h"].hash);
  assert.equal(calls.length, 20);
});

test("late or duplicate trades cannot re-arm a price crossing in either direction", async (t) => {
  storage.clear();
  globalThis.document = { hidden: false };
  globalThis.S = { blind: null };
  t.after(() => {
    delete globalThis.document;
    delete globalThis.S;
    storage.clear();
  });
  let clock = 1730000000000, trade;
  t.mock.method(Date, "now", () => clock);
  t.mock.method(globalThis, "fetch", async () => Response.json([trade]));
  const inbox = async () => (await api("me/inbox")).messages;
  const tick = async (price, time = clock) => {
    trade = { price: String(price), time };
    await Trial.poll();
    clock += 3000; // Beyond the 2.5 second REST cache.
  };
  for (const mode of ["up_price", "down_price"])
    await api("me/alerts", {
      instrument: "BTCUSDT", mode, price: 100, frame: "15m",
      quiet: [0, 0], zone: "UTC", repeat: false, cooldown: 1,
    });
  const first = clock;
  await tick(101);
  await tick(99, first - 1);
  await tick(101);
  assert.deepEqual(await inbox(), []);
  await tick(99);
  assert.deepEqual((await inbox()).map(m => m.mode), ["down_price"]);
  await tick(101, clock - 3000); // Must not hide the next real crossing.
  assert.equal((await inbox()).length, 1);
  await tick(101);
  assert.deepEqual((await inbox()).map(m => m.mode), ["up_price", "down_price"]);
  assert.ok((await api("me/alerts")).rules.every(r => !r.enabled));
});

test("trade snapshots reject coercion, invalid exchange time and malformed responses", async (t) => {
  let clock = 1730100000000, body;
  t.mock.method(Date, "now", () => clock);
  t.mock.method(globalThis, "fetch", async () => Response.json(body));
  const quote = async (price, time = clock, wrap = x => [x]) => {
    body = wrap({ price, time });
    const data = await api("quotes?instrument_id=ETHUSDT");
    return data.quotes.ETHUSDT;
  };
  for (const bad of [true, [1], "0x20", " 12 ", "1e310", 0, -1]) {
    clock += 3000;
    await assert.rejects(quote(bad), /成交价待核对/);
  }
  for (const invalid of [() => String(clock), () => clock + 0.5, () => clock + 5001]) {
    clock += 3000;
    await assert.rejects(quote("10", invalid()), /成交价待核对/);
  }
  clock += 3000;
  await assert.rejects(quote(10, clock, x => ({0:x})), /成交价待核对/);
  clock += 3000;
  assert.equal((await quote("0.000012", clock - 15000)).price, 0.000012);
  clock += 3000;
  assert.equal((await quote(10, clock - 15001)).quality, "stale");
});

test("an older REST reply cannot refresh a stale push or override a newer one", async (t) => {
  let clock = 1730200000000;
  const start = clock;
  t.mock.method(Date, "now", () => clock);
  t.mock.method(globalThis, "fetch", async () =>
    Response.json([{ price: "21", time: start - 1 }]));
  const { WebSocket, location } = globalThis;
  globalThis.location = { href: "https://test.invalid/" };
  globalThis.WebSocket = class { close() {} };
  t.after(() => {
    globalThis.WebSocket = WebSocket;
    if (location) globalThis.location = location;
    else delete globalThis.location;
  });
  const feed = new Trial.Feed("/live?instrument_id=SOLUSDT&frame=15m");
  t.after(() => feed.close());
  const send = price => feed.socket.onmessage({data:JSON.stringify({
    stream:"solusdt@aggTrade",
    data:{s:"SOLUSDT",e:"aggTrade",E:clock,T:clock,p:price,q:"1",a:1,m:false},
  })});
  const read = async () => (await api("quotes?instrument_id=SOLUSDT")).quotes.SOLUSDT;
  send("22.5");
  clock += 11000;
  assert.equal((await read()).price, 22.5);
  clock = start + 15000;
  assert.equal((await read()).quality, "push");
  clock += 1;
  const stale = await read();
  assert.equal(stale.quality, "stale");
  assert.equal(stale.t, start);
  send("0x20");
  assert.equal((await read()).quality, "stale");
  send("23");
  assert.equal((await read()).price, 23);
});

// Exercise the actual panel actions and trial cache without a browser or network.
function confluencePanel(t, history, end) {
  const C = AtlasConfluence, span = C.spans["15m"];
  let now = end + (history ? 4 * span : 10000), missing = "4h", close = 100;
  const calls = [];
  const rows = (frame, until, price) => {
    const width = C.spans[frame];
    return Array.from({ length: 150 }, (_, i) => {
      const start = until - (150 - i) * width;
      return [start, price, price, price, price, 10, start + width - 1];
    });
  };
  t.mock.method(Date, "now", () => now);
  t.mock.method(globalThis, "fetch", async url => {
    const q = new URL(url).searchParams, f = q.get("interval");
    const until = Number(q.get("endTime")) + 1;
    calls.push([f, until]);
    const data = rows(f, until, close);
    if (f === missing) data.pop();
    return Response.json(data);
  });
  const pane = {
    frame: "15m", status: "ok",
    rows: AtlasFeed.history(rows("15m", end, 98), "15m", now)
      .map(r => ({ ...r, end: r.t + span })),
  };
  const S = { current: { id: "BTCUSDT", code: "BTCUSDT", provider: "binance", step: 0.1 },
    epoch: 1, version: 1, panes: [pane], cursor: history ? end - span : null };
  const el = { append() {}, replaceChildren() {}, addEventListener() {} };
  const dialog = { ...el, open: false };
  let html, recheck;
  const ui = runInNewContext(readFileSync(new URL(
    "../service/atlas_service/static/confluence-ui.js", import.meta.url
  ), "utf8") + "\nConfluenceUI", {
    AtlasConfluence: C, S, Date, dialog, window: el, DOMException,
    document: { ...el, createElement: () => ({}) },
    $: id => ["cfLayer", "cfChart"].includes(id) ? null : el,
    first: () => pane, can: () => true, esc: String, axisTime: String,
    setTimeout() {}, clearTimeout() {}, closePanel() {},
    query: args => new URLSearchParams(args).toString(),
    api: (path, body, method = "GET", headers) =>
      Trial.handle(method, "/api/v1/" + path, body, headers),
    panel(title, content, actions) {
      dialog.open = true;
      html = content;
      recheck = actions.find(a => a?.[0] === "重新核对")?.[1];
    },
  });
  const follow = () => ui.follow(pane.rows, pane.rows.length - 1);
  return {
    S, pane, calls, follow, ui, span,
    get html() { return html; },
    recheck: () => recheck(),
    advance(ms) { now += ms; },
    update(frame, price) { missing = frame; close = price; },
    async repaint(ms) { now += ms; follow(); await ui.open(); },
  };
}

test("a new 15m close does not restart the failed 4h window's cooldown", async t => {
  const end = 1730160000000 + 3 * 86400000;
  const ctx = confluencePanel(t, false, end);
  ctx.advance(ctx.span - 40000); // Start 30 seconds before the next close.
  await ctx.repaint(0);
  ctx.update(null, 107);
  await ctx.repaint(31000); // The new 15m response is already confirmed.
  assert.deepEqual(ctx.calls, [["1h", end], ["4h", end], ["15m", end + ctx.span]]);
  assert.match(ctx.html, /共振标注已暂停/);
  await ctx.repaint(29000);
  assert.deepEqual(ctx.calls.slice(3), [["4h", end]]);
  assert.match(ctx.html, /<strong>107<\/strong>/);
});

test("confluence rechecks a provisional 15m close without delaying the pending 4h retry", async t => {
  const end = Date.UTC(2025, 1, 10);
  const ctx = confluencePanel(t, false, end);
  ctx.advance(ctx.span - 40000);
  await ctx.repaint(0);
  ctx.update(null, 107);
  await ctx.repaint(30000); // The request starts exactly at the new close.
  const recent = ["15m", end + ctx.span];
  assert.deepEqual(ctx.calls, [["1h", end], ["4h", end], recent]);
  assert.match(ctx.html, /共振标注已暂停/);
  ctx.update(null, 109);
  await ctx.repaint(30000);
  assert.deepEqual(ctx.calls.slice(3), [recent, ["4h", end]]);
  assert.match(ctx.html, /<strong>109<\/strong>/);
  assert.doesNotMatch(ctx.html, /<strong>107<\/strong>/);
});

for (const history of [false, true]) {
  const mode = history ? "cursor" : "live";
  test(`automatic confluence repair only retries the failed window (${mode})`, async t => {
    const end = 1730160000000 + (history ? 2 : 1) * 86400000;
    const ctx = confluencePanel(t, history, end);
    await ctx.repaint(0);
    assert.match(ctx.html, /共振标注已暂停/);
    assert.deepEqual(ctx.calls, [["1h", end], ["4h", end]]);
    await ctx.repaint(59999);
    assert.equal(ctx.calls.length, 2);
    await ctx.repaint(1);
    assert.deepEqual(ctx.calls.slice(2), [["4h", end]]);
    assert.match(ctx.html, /共振标注已暂停/);
    ctx.update(null, 104);
    await ctx.repaint(59999);
    assert.equal(ctx.calls.length, 3);
    await ctx.repaint(1);
    assert.deepEqual(ctx.calls.slice(3), [["4h", end]]);
    assert.match(ctx.html, /<strong>98<\/strong>/);
    await ctx.repaint(15001);
    assert.equal(ctx.calls.length, 4);
  });

  test(`manual confluence recheck bypasses pane and REST caches (${mode})`, async t => {
    const C = AtlasConfluence, end = 1730160000000;
    const ctx = confluencePanel(t, history, end);
    const { calls, S, pane, span, follow, ui, recheck } = ctx;
    follow();
    await ui.open();
    assert.match(ctx.html, /共振标注已暂停/);
    assert.deepEqual(calls.map(c => c[0]), ["1h", "4h"]);
    ctx.update(null, 100);
    await recheck();
    assert.match(ctx.html, /<strong>100<\/strong>/);
    assert.deepEqual(calls.slice(2), C.frames.map(f => [f, C.boundary(f, end)]));
    assert.equal(pane.rows.at(-1).c, 98);
    ctx.advance(span);
    ctx.update(null, 103);
    const pending = recheck();
    follow(); // A chart repaint at a new 15m boundary must not supersede the recheck.
    await pending;
    assert.match(ctx.html, /<strong>103<\/strong>/);
    const cutoff = history ? end : end + span;
    assert.deepEqual(calls.slice(5), C.frames.map(f => [f, C.boundary(f, cutoff)]));
    ctx.update("15m", 103);
    await recheck();
    assert.match(ctx.html, /共振标注已暂停/);
    assert.doesNotMatch(ctx.html, /cf-summary/);
    // Never fall back to the loaded pane contradicted by a failed recheck.
    await ctx.repaint(15001);
    assert.match(ctx.html, /共振标注已暂停/);
    assert.equal(calls.length, 11);
    ctx.update(null, 106);
    await ctx.repaint(44999);
    assert.deepEqual(calls.slice(11), [["15m", cutoff]]);
    assert.match(ctx.html, /<strong>106<\/strong>/);
    assert.equal(pane.rows.at(-1).c, 98);
    const late = recheck();
    S.epoch++;
    await late;
    assert.doesNotMatch(ctx.html, /cf-summary/);
  });
}

test("forced history reads share in-flight requests and respect exchange backoff", async (t) => {
  t.mock.method(Date, "now", () => 1728086500000);
  const path = "/api/v1/bars?instrument_id=BTCUSDT&frame=1h&before=1728086400000";
  const read = () => Trial.handle("GET", path, undefined, { "Cache-Control": "no-cache" });
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return new Response(null, { status: 429 });
  });
  const results = await Promise.allSettled([read(), read()]);
  assert.ok(results.every(r => r.status === "rejected" && r.reason.status === 503));
  await assert.rejects(read(), /限制访问/);
  assert.equal(calls, 1);
});

test("Binance history and updates reject coerced OHLCV but keep genuine zero volume", () => {
  const start = 1728000000000, end = start + 900000;
  const row = [start, "1", "2", "1", "2", "0.000", end - 1];
  const history = (i, value) => {
    const input = [...row];
    input[i] = value;
    return AtlasFeed.history([input], "15m", end + 2000);
  };
  const rows = AtlasFeed.history([row], "15m", start);
  const k = { s: "BTCUSDT", i: "15m", t: start, T: end - 1,
    o: "1", h: "2", l: "1", c: "2", v: 0, x: true };
  const push = (patch) => AtlasFeed.update(rows,
    { e: "kline", s: k.s, E: end, k: { ...k, ...patch } }, k.s, k.i);
  for (const bad of [null, false, true, "", "  ", [], [1], "0x10", "-1", "Infinity"]) {
    assert.throws(() => history(5, bad));
    assert.throws(() => push({ v: bad }));
  }
  for (const [i, key] of ["o", "h", "l", "c"].entries()) {
    const coerced = [row[i + 1]];
    assert.throws(() => history(i + 1, coerced));
    assert.throws(() => push({ [key]: coerced }));
  }
  assert.equal(history(5, "0.000")[0].v, 0);
  assert.equal(push({})[0].v, 0);
  assert.equal(push({ v: "0.001" })[0].v, 0.001);
});

test("personal stream discards invalid candles and accepts the next valid close", (t) => {
  const start = 1728000000000, end = start + 900000;
  t.mock.method(Date, "now", () => end);
  const { WebSocket, location } = globalThis;
  globalThis.location = { href: "https://test.invalid/" };
  globalThis.WebSocket = class { close() {} };
  t.after(() => {
    globalThis.WebSocket = WebSocket;
    if (location) globalThis.location = location;
    else delete globalThis.location;
  });
  const feed = new Trial.Feed("/live?instrument_id=BTCUSDT&frame=15m");
  t.after(() => feed.close());
  const bars = [];
  feed.onmessage = e => bars.push(JSON.parse(e.data).bar);
  const send = (patch, E = end) => feed.socket.onmessage({
    data: JSON.stringify({ stream: "btcusdt@kline_15m", data: { e: "kline", s: "BTCUSDT", E,
      k: { s: "BTCUSDT", i: "15m", t: start, T: end - 1, o: 1, h: 2, l: 1,
        c: 2, v: "0", x: true, ...patch } } }),
  });
  for (const patch of [{ v: null }, { v: [] }, { c: true }, { x: "true" }]) send(patch);
  send({}, "bad");
  send({ t: end, T: end + 900000 - 1 });
  assert.equal(bars.length, 0);
  send({});
  assert.equal(bars.length, 1);
  assert.equal(bars[0].v, 0);
  assert.equal(bars[0].closed, true);
});

// Isolate the real discovery, combined stream and quote cache from other tests.
function personalFeed(extra = [], time = 1728000900000) {
  const requests = [], sockets = [], heartbeats = [];
  const instruments = ["BTC", "LINK", "LTC"].map(baseAsset => ({
    baseAsset, symbol: baseAsset + "USDT", pair: baseAsset + "USDT",
    underlyingType: "COIN", contractType: "PERPETUAL", status: "TRADING",
    quoteAsset: "USDT", filters: [{ filterType: "PRICE_FILTER", tickSize: "0.01" }],
  }));
  const env = {
    AtlasInstruments, AtlasFeed, URL, URLSearchParams, Response, AbortController,
    Date: class extends Date { static now() { return time; } },
    location: { href: "https://test.invalid/" },
    window: {}, document: { addEventListener() {} }, $: () => ({}),
    localStorage: { getItem: () => JSON.stringify({ extra }) },
    TrialMarket: { install() {} }, setInterval() {}, clearTimeout() {},
    setTimeout(fn, ms) { if (ms === 25000) heartbeats.push(fn); },
    WebSocket: class { constructor(url) { sockets.push(url); } close() {} },
    async fetch(url) {
      requests.push(url);
      if (!url.endsWith("/exchangeInfo")) throw Error("unexpected request");
      return Response.json({ symbols: instruments });
    },
  };
  const source = path => readFileSync(new URL(path, import.meta.url), "utf8");
  runInNewContext(source("../perps.js") + "\n" + source("./local.js"), env);
  const trial = env.Trial;
  trial.install();
  function open(id, frame = "15m") {
    const feed = new trial.Feed("/live?instrument_id=" + id + "&frame=" + frame);
    const messages = [], receive = feed.socket.onmessage;
    feed.onmessage = e => messages.push(JSON.parse(e.data));
    const send = (stream, data) => receive({ data: JSON.stringify({ stream, data }) });
    const trade = (patch = {}) => send(id.toLowerCase() + "@aggTrade", {
      e: "aggTrade", s: id, E: time, T: time, a: 1, m: false, p: "12.5", q: "1", ...patch,
    });
    const candle = (E, patch = {}) => {
      const t = patch.t ?? time;
      send(id.toLowerCase() + "@kline_" + frame, {
        e: "kline", s: id, E,
        k: { s: id, i: frame, t, T: AtlasFeed.next(t, frame) - 1,
          o: 10, h: 14, l: 9, c: 11, v: "10", x: false, ...patch },
      });
    };
    return { feed, send, trade, candle, messages };
  }
  return { env, open, requests, sockets, heartbeats, time, perps: env.AtlasPerps,
    ready: () => new Promise(resolve => setImmediate(resolve)),
    get: path => trial.handle("GET", "/api/v1/" + path) };
}

test("a searched perpetual gets live trades without enrolling the entire directory", async () => {
  const ctx = personalFeed();
  await ctx.ready();
  const { items } = await ctx.get("instruments?q=LINK");
  assert.equal(items[0].id, "LINKUSDT");
  const { trade, messages, send } = ctx.open(items[0].id);
  send("linkusdt@aggTrade", { e: "other", s: "LINKUSDT", E: ctx.time });
  assert.equal(ctx.perps.has("LINKUSDT.P"), false);
  trade();
  assert.equal(messages.length, 1);
  assert.equal(messages[0].quote.quality, "push");
  assert.equal((await ctx.get("quotes?instrument_id=LINKUSDT")).quotes.LINKUSDT.price, 12.5);
  assert.equal(ctx.perps.has("LTCUSDT.P"), false);
  assert.equal(ctx.requests.length, 1);
  assert.deepEqual(ctx.sockets, [
    "wss://fstream.binance.com/market/stream?streams=linkusdt@aggTrade/linkusdt@kline_15m",
  ]);
});

test("restored contracts wait for live verification and use the same connection afterwards", async () => {
  const ctx = personalFeed([["LINKUSDT.P", {}], ["GONEUSDT.P", {}]]);
  const link = ctx.open("LINKUSDT"), gone = ctx.open("GONEUSDT");
  const bar = (connection, s) => connection.send(s.toLowerCase() + "@kline_15m", {
    e: "kline", s, E: ctx.time, k: {
      s, i: "15m", t: ctx.time - 900000, T: ctx.time - 1, o: 1, h: 2, l: 1, c: 2, v: 0, x: true,
    },
  });
  bar(link, "LINKUSDT");
  link.trade();
  assert.equal(link.messages.length, 0);
  await ctx.ready();
  gone.trade();
  bar(gone, "GONEUSDT");
  assert.equal(gone.messages.length, 0);
  link.trade({ st: "1" });
  bar(link, "LINKUSDT");
  assert.equal(link.messages.length, 2);
  assert.equal(link.messages[1].bar.closed, true);
  assert.equal(ctx.sockets.length, 2);
});

test("wrong stream, invalid contract type and future events never refresh the main feed", () => {
  const { open, time, heartbeats } = personalFeed();
  const { send, trade, messages } = open("BTCUSDT");
  const stream = "btcusdt@kline_15m";
  const data = { e: "kline", s: "BTCUSDT", E: time, k: {
    s: "BTCUSDT", i: "15m", t: time - 900000, T: time - 1,
    o: 1, h: 2, l: 1, c: 2, v: "0", x: true,
  }};
  for (const other of [undefined, "ethusdt@kline_15m", "btcusdt@kline_1h", "btcusdt@aggTrade"])
    send(other, data);
  for (const st of [true, [1], "01", null, 2]) {
    send(stream, { ...data, st });
    trade({ st });
  }
  send(stream, { ...data, E: time + 5001 });
  assert.equal(messages.length, 0);
  assert.equal(heartbeats.length, 1);
  send(stream, { ...data, E: time + 5000, st: 1 });
  trade({ st: "1" });
  assert.equal(messages.length, 2);
  assert.equal(heartbeats.length, 3);
});

test("a forming candle never rolls back on stale, duplicate or shrinking updates", () => {
  const { open, time, heartbeats } = personalFeed();
  const { candle, messages } = open("BTCUSDT");
  candle(time + 100);
  candle(time + 99, { c: 9, v: 12 });
  candle(time + 100, { c: 10, v: 12 });
  candle(time + 300, { c: 12, v: "9.9" });
  candle(time + 400, { c: 12, v: null });
  // Invalid events must not advance the comparison time or the heartbeat.
  candle(time + 200, { c: 13, v: "10.5" });
  assert.deepEqual(messages.map(m => m.bar.c), [11, 13]);
  assert.equal(heartbeats.length, 3);
});

test("live candles must match the selected interval and their event time", () => {
  const { open, time, heartbeats } = personalFeed();
  const { candle, messages } = open("BTCUSDT");
  const t = time - 900000;
  candle(time - 2, { t, x: true }); // Event predates the inclusive close.
  candle(time - 1); // Event predates the open.
  candle(time + 200, { t: time + 1 }); // Correct duration, wrong boundary.
  assert.equal(heartbeats.length, 1);
  candle(time - 1, { t, x: true });
  candle(time, { v: 0 });
  assert.deepEqual(messages.map(m => [m.bar.t, m.bar.closed]), [[t, true], [time, false]]);
});

test("weekly and monthly updates respect UTC calendar boundaries including leap years", () => {
  for (const [frame, start, end] of [
    ["1w", Date.UTC(2024, 1, 26), Date.UTC(2024, 2, 4)],
    ["1M", Date.UTC(2024, 1, 1), Date.UTC(2024, 2, 1)],
  ]) {
    const ctx = personalFeed([], end);
    const { candle, messages } = ctx.open("BTCUSDT", frame);
    candle(end - 2, { t: start + 86400000 });
    candle(end - 1, { t: start + 1 });
    candle(end, { t: start, x: true });
    candle(end, { t: end, v: 0 });
    assert.deepEqual(messages.map(m => m.bar.t), [start, end]);
    assert.equal(messages[0].bar.end, end);
    assert.equal(ctx.heartbeats.length, 3);
  }
});

test("a late preceding close cannot rewind the new candle or reopen the old one", () => {
  const { open, time, heartbeats } = personalFeed();
  const { candle, messages, trade } = open("BTCUSDT");
  const t = time - 900000;
  candle(time - 10, { t });
  candle(time + 80, { v: 1 });
  candle(time - 5, { t, c: 10 });
  candle(time, { t, x: true, c: 12 });
  candle(time, { t, x: true, c: 12 });
  candle(time + 10, { t, x: false, c: 9 });
  candle(time + 20, { v: 2, c: 9 });
  trade();
  candle(time + 90, { v: 3, c: 13 });
  assert.deepEqual(messages.map(m => m.bar?.c ?? m.quote.price), [11, 11, 12, 12.5, 13]);
  assert.equal(heartbeats.length, 6);
});

test("a same-time final close wins, and a later correction still reaches dispute checks", () => {
  const { open, time } = personalFeed();
  const { candle, messages, feed } = open("BTCUSDT");
  const t = time - 900000;
  candle(time - 1, { t });
  candle(time - 1, { t, x: true });
  candle(time, { t, x: true, c: 12 });
  candle(time - 1, { t, x: true, c: 11 });
  assert.deepEqual(messages.map(m => [m.bar.c, m.bar.closed]), [[11, false], [11, true], [12, true]]);
  feed.close();
  const next = open("BTCUSDT");
  next.candle(time - 1, { t, x: true });
  assert.equal(next.messages.length, 1);
});

test("a queued callback from a closed stream cannot replace the active trade or restart timers", async () => {
  const ctx = personalFeed();
  const old = ctx.open("BTCUSDT");
  let errors = 0;
  old.feed.onerror = () => errors++;
  old.feed.close();
  const current = ctx.open("BTCUSDT");
  current.trade();
  ctx.heartbeats[0]();
  old.trade({ p: "99", T: ctx.time + 1 });
  assert.equal(errors, 0);
  assert.equal(old.messages.length, 0);
  assert.equal(ctx.heartbeats.length, 3);
  assert.equal((await ctx.get("quotes?instrument_id=BTCUSDT")).quotes.BTCUSDT.price, 12.5);
});

// Drive the personal watchlist through its real list events and socket callbacks.
function watchMarket(size, snapshots = []) {
  let clock = 1800000000000, tick, requests = 0;
  const links = [], fields = new Map(), handlers = {};
  const ids = Array.from({ length: size }, (_, i) => "T" + String(i).padStart(3, "0") + "USDT");
  const items = ids.map(instrument => ({
    dataset: { instrument }, lastElementChild: { dataset: {} }, hidden: false,
  }));
  const $ = key => {
    if (!fields.has(key)) fields.set(key, {
      dataset: {}, addEventListener() {}, replaceChildren() {},
    });
    return fields.get(key);
  };
  $("items").querySelectorAll = () => items;
  $("dayOrder").value = "original";
  const S = { current: { provider: "binance", id: ids.at(-1) } };
  const document = { addEventListener(name, fn) { handlers[name] = fn; } };
  class Socket {
    constructor(url) {
      this.ids = new URL(url).searchParams.get("streams").split("/")
        .map(s => s.split("@")[0].toUpperCase());
      links.push(this);
    }
    close() { this.closed = true; }
    sendTick(id, price) {
      this.onmessage({data: JSON.stringify({
        stream: id.toLowerCase() + "@miniTicker",
        data: { ...packet.data, s: id, E: clock, c: String(price) },
      })});
    }
  }
  const market = runInNewContext(readFileSync(new URL("./market.js", import.meta.url), "utf8") +
    "\nTrialMarket", {
    $, S, document, window: { addEventListener() {} }, WebSocket: Socket,
    Date: class extends Date { static now() { return clock; } },
    setInterval(fn) { tick = fn; return 1; }, clearInterval() { tick = null; },
    visibleStocks: () => items.filter(i => !i.hidden), fmt: String, esc: String,
  });
  market.install(async () => { requests++; return snapshots; });
  function filter(matches = ids) {
    for (const b of items) b.hidden = !matches.includes(b.dataset.instrument);
    handlers["atlas-list"]();
  }
  filter();
  return { $, S, links, ids, items, filter, requests: () => requests,
    advance(ms) { clock += ms; tick?.(); },
    visibility(hidden) { document.hidden = hidden; handlers.visibilitychange(); },
  };
}

test("a search match beyond the 48 streams gets push priority without dropping the chart", () => {
  const { $, links, ids, items, filter, advance, requests } = watchMarket(100);
  const original = links[0];
  assert.equal(original.ids.length, 48);
  assert.ok(original.ids.includes(ids[99]));
  assert.ok(!original.ids.includes(ids[81]));
  advance(10000);
  filter([ids[81]]);
  const current = links.at(-1);
  assert.ok(current.ids.includes(ids[81]));
  assert.ok(current.ids.includes(ids[99]));
  assert.equal(new Set(current.ids).size, 48);
  assert.equal(original.closed, true);
  current.sendTick(ids[81], 11);
  advance(1000);
  original.sendTick(ids[81], 9);
  advance(1000);
  assert.equal($("count-up").textContent, "1");
  assert.equal($("count-down").textContent, "0");
  assert.equal(requests(), 1);
  assert.deepEqual(items.map(b => b.dataset.instrument), ids);
});

test("rapid filtering keeps common streams until rotation and subscribes only the final selection", () => {
  const { links, ids, filter, advance, visibility } = watchMarket(100);
  filter([ids[67]]);
  filter([ids[92]]);
  advance(9999);
  assert.equal(links.length, 1);
  assert.ok(!links[0].closed);
  advance(1);
  assert.equal(links.length, 2);
  assert.ok(links[0].closed);
  assert.ok(links[1].ids.includes(ids[92]));
  assert.ok(!links[1].ids.includes(ids[67]));
  visibility(true);
  assert.ok(links[1].closed);
  advance(20000);
  assert.equal(links.length, 2);
  visibility(false);
  assert.ok(links[2].ids.includes(ids[92]));
});

test("filter changes within the stream budget never reopen the same subscription", () => {
  const { links, ids, filter, advance } = watchMarket(48);
  advance(10000);
  filter([ids[41]]);
  filter([]);
  filter();
  assert.equal(links.length, 1);
  assert.ok(!links[0].closed);
});

test("a group change drops removed contracts even during reconnect cooldown", () => {
  const { $, S, links, ids, items, filter, advance } = watchMarket(100);
  const old = links[0];
  items.splice(0, 90);
  S.current = { provider: "binance", id: "BTCUSDT" };
  filter();
  assert.ok(old.closed);
  old.sendTick(ids[99], 11);
  advance(10000);
  assert.equal(links.length, 2);
  assert.deepEqual(links[1].ids, ["BTCUSDT", ...ids.slice(90)]);
  assert.equal($("count-up").textContent, "0");
});

test("only active streams update the watchlist or extend the socket heartbeat", () => {
  const { $, ids, links, advance } = watchMarket(100);
  const link = links[0];
  assert.ok(!link.ids.includes(ids[75]));
  advance(29000);
  link.sendTick(ids[75], 11);
  advance(1000);
  assert.equal($("count-missing").textContent, "100");
  assert.ok(link.closed);
  links[1].sendTick(ids[0], 11);
  advance(1000);
  assert.equal($("count-up").textContent, "1");
});

test("a snapshot-shaped socket frame cannot update a subscribed row", () => {
  const { $, ids, links, advance } = watchMarket(1);
  links[0].onmessage({data: JSON.stringify({...day, symbol: ids[0]})});
  advance(1000);
  assert.equal($("count-missing").textContent, "1");
  links[0].sendTick(ids[0], 9);
  advance(1000);
  assert.equal($("count-down").textContent, "1");
});

test("snapshot responses reject nested push data and still cover non-streamed symbols", async () => {
  const symbol = "T075USDT";
  const forged = { symbol, stream: "t075usdt@miniTicker", data: {...packet.data, s: symbol} };
  const { $, links } = watchMarket(100, [forged, {...day, symbol, lastPrice: 9}]);
  assert.ok(!links[0].ids.includes(symbol));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal($("count-down").textContent, "1");
  assert.equal($("count-up").textContent, "0");
});

test("equal-time snapshots keep the first reading until a push or newer snapshot arrives", () => {
  const book = new Map(), wanted = new Set([day.symbol]);
  const put = row => TrialMarket.accept(book, TrialMarket.decode(row, now), wanted);
  assert.ok(put(day));
  assert.equal(put({...day, lastPrice: 9}), false);
  assert.equal(book.get(day.symbol).percent, 10);
  assert.ok(put({...packet, data: {...packet.data, c: "9"}}));
  assert.equal(book.get(day.symbol).percent, -10);
  assert.equal(put(day), false);
  assert.ok(put({...day, closeTime: now + 1}));
});

test("miniTicker contract type does not accept boolean or array coercion", () => {
  for (const st of [true, [1], "01", 2, null])
    assert.equal(TrialMarket.decode({...packet, data: {...packet.data, st}}, now), undefined);
  for (const st of [1, "1"])
    assert.ok(TrialMarket.decode({...packet, data: {...packet.data, st}}, now));
});

// Drive both saved-signal entry points through the real trial history cache.
function storedSignal(t, start = 1740000000000) {
  const minute = 60000, now = start + 220 * minute;
  t.mock.method(Date, "now", () => now);
  const item = { id:"BTCUSDT", code:"BTCUSDT", provider:"binance", step:0.01,
    available:true, actions:["bars", "derive", "store"] };
  const raw = Array.from({length:200}, (_, i) => {
    const price = i < 171 ? 100 + Math.sin(i * 0.3) * 2 : i < 176 ? 108 : 93;
    const at = start + i * minute;
    return [at, price, price+1, price-1, price, 10, at+minute-1];
  });
  const bars = AtlasFeed.history(raw, "1m").map(r => ({...r, end:r.t+minute}));
  const record = AtlasReview.collect(bars, {tick:item.step}).records.find(r=>r.kind==="up" && r.i===171);
  assert.ok(record);
  const S = {version:1, epoch:1, current:item}, calls=[], panels=[];
  t.mock.method(globalThis, "fetch", async url => {
    calls.push(new URL(url).searchParams);
    return Response.json(raw);
  });
  const hooks = {
    api: (path, body, method="GET", headers) =>
      Trial.handle(method, "/api/v1/" + path, body, headers),
    version: AtlasReview.version,
  };
  const events = {addEventListener(){}};
  const env = {
    S, modalID:0, choices:{"1m":"1分"}, Date, window:events, dialog:{...events, open:true},
    AtlasReview:{...AtlasReview, version:(...args)=>hooks.version(...args)},
    all:()=>[item], query:args=>new URLSearchParams(args).toString(),
    api:(...args)=>hooks.api(...args), fmt:String, time:String, esc:String,
    panel(title, html) { panels.push(html); },
    $:id=>id==="reviewScreen" ? null : {lastElementChild:{previousElementSibling:{}}},
    ResizeObserver:class {observe(){} disconnect(){}},
  };
  const ui = runInNewContext(readFileSync(new URL(
    "../service/atlas_service/static/review-ui.js", import.meta.url
  ),"utf8")+"\nSignalReview", env);
  return {env, hooks, calls, panels, bars, raw, record, item,
    open:(origin="档案 v1")=>ui.stored(item.id,"1m",record,origin,()=>{})};
}

test("saved signal rechecks detect an immediate correction, merge pending reads and recover", async t => {
  const {open, calls, panels, raw, record} = storedSignal(t);
  const original = structuredClone(record);
  await open();
  assert.match(panels[0], /档案 v1/);
  assert.equal(+calls[0].get("endTime"), record.confirmed + 12*60000 - 1);
  raw[171][5] = 80; // confirmed volume ratio no longer matches the archived proof
  await assert.rejects(open("提醒"), /历史已变化/);
  assert.equal(panels.length, 1);
  raw[171][5] = 10;
  await Promise.all([open(), open("提醒")]);
  assert.equal(calls.length, 3);
  assert.equal(panels.length, 2);
  assert.match(panels[1], /提醒/);
  assert.deepEqual(record, original);
});

test("saved signal refuses a different response identity before comparing evidence", async t => {
  const {hooks, open, panels, bars} = storedSignal(t);
  for (const wrong of [{instrument_id:"ETHUSDT"},{frame:"1h"}]) {
    hooks.api = async()=>({bars, quality:"ok", authz_version:1, ...wrong});
    await assert.rejects(open(), /标的或周期/);
  }
  assert.equal(panels.length, 0);
});

test("saved signal version stops at the requested end even if more history arrives", async t => {
  const {hooks, open, bars, record, panels} = storedSignal(t);
  hooks.api = async()=>({bars, quality:"ok", authz_version:1});
  let end;
  hooks.version = async rows=>{end=rows.at(-1).end; return "ok";};
  await open();
  assert.equal(end, record.confirmed + 12*60000);
  assert.equal(panels.length, 1);
});

test("saved signal cannot open after authorization changes while computing the version", async t => {
  const {env, hooks, open, panels} = storedSignal(t);
  hooks.version = async()=>{env.S.version++; return "ok";};
  await open();
  assert.equal(panels.length, 0);
});

test("saved signal rejects invalid proof times without fetching and fails closed on missing quality", async t => {
  const {open, hooks, calls, record, panels, bars} = storedSignal(t);
  const {confirmed} = record;
  for (const value of [record.t, String(confirmed), NaN, Date.now()+1]) {
    record.confirmed = value;
    await assert.rejects(open(), /时刻无效/);
  }
  assert.equal(calls.length, 0);
  record.confirmed = confirmed;
  hooks.api = async()=>({bars, authz_version:1});
  await assert.rejects(open(), /尚未核对/);
  assert.equal(panels.length, 0);
});

test("recent saved signals stop at request time and drop responses after action removal", async t => {
  const {open, hooks, record, item, panels, bars} = storedSignal(t);
  const now = record.confirmed + 3*60000;
  t.mock.method(Date, "now", () => now);
  hooks.api = async path=>{
    assert.doesNotMatch(path, /before=/);
    return {bars, quality:"ok", authz_version:1};
  };
  await open();
  assert.match(panels[0], /max="3"/);
  hooks.api = async()=>{
    item.actions = ["bars","store"];
    return {bars, quality:"ok", authz_version:1};
  };
  await open("提醒");
  assert.equal(panels.length, 1);
});

// Each case has a fresh request cache and clock. No exchange traffic.
function limitedReview() {
  const start = Date.UTC(2026, 0, 1), pending = [];
  let now = start;
  const env = {
    AtlasInstruments, AtlasFeed, URLSearchParams, AbortSignal,
    Date: class extends Date { static now() { return now; } },
    localStorage: { getItem: () => null },
    fetch: () => new Promise(resolve => pending.push(resolve)),
  };
  runInNewContext(readFileSync(new URL("./local.js", import.meta.url), "utf8"), env);
  const read = (frame = "15m") => env.Trial.handle("GET",
    "/api/v1/bars?instrument_id=BTCUSDT&frame=" + frame + "&before=" + start,
    undefined, { "Cache-Control": "no-cache" });
  return { start, pending, read, at(ms) { now = start + ms; } };
}

async function checkResume(ctx, ms) {
  const count = ctx.pending.length;
  ctx.at(ms - 1);
  const early = ctx.read("4h");
  assert.equal(ctx.pending.length, count);
  await assert.rejects(early, /限制访问.*1 秒/);
  ctx.at(ms);
  const both = Promise.all([ctx.read(), ctx.read()]);
  assert.equal(ctx.pending.length, count + 1);
  ctx.pending[count](Response.json([[ctx.start - 900000, 2, 3, 1, 2, 5, ctx.start - 1]]));
  for (const result of await both) assert.equal(result.bars[0].end, ctx.start);
}

test("review honors Retry-After seconds from receipt across frames", async () => {
  const ctx = limitedReview(), first = ctx.read();
  ctx.at(2500);
  ctx.pending[0](new Response(null, { status: 429, headers: { "Retry-After": "120" } }));
  await assert.rejects(first, /429.*120 秒/);
  await checkResume(ctx, 122500);
});

test("review honors an HTTP-date ban and a late 429 cannot shorten it", async () => {
  const ctx = limitedReview(), first = ctx.read(), second = ctx.read("1h");
  const date = new Date(ctx.start + 180000).toUTCString();
  ctx.pending[0](new Response(null, { status: 418, headers: { "Retry-After": date } }));
  await assert.rejects(first, { status: 503 });
  ctx.at(5100);
  ctx.pending[1](new Response(null, { status: 429, headers: { "Retry-After": "65" } }));
  await assert.rejects(second, /429.*175 秒/);
  await checkResume(ctx, 180000);
});

test("missing, malformed, expired and short limits keep the one-minute floor", async () => {
  for (const value of [null, "1e5", "-20", "99999999999999999", "12", "Wed, 31 Dec 2025 12:00:00 GMT"]) {
    const ctx = limitedReview(), first = ctx.read();
    ctx.pending[0](new Response(null, { status: 429, headers: value ? { "Retry-After": value } : {} }));
    await assert.rejects(first, { status: 503 });
    await checkResume(ctx, 60000);
  }
});

test("a late regional refusal cannot reset a longer review cooldown", async () => {
  const ctx = limitedReview(), first = ctx.read(), second = ctx.read("1h");
  ctx.pending[0](new Response(null, { status: 429, headers: { "Retry-After": "180" } }));
  await assert.rejects(first, { status: 503 });
  ctx.at(2000);
  ctx.pending[1](new Response(null, { status: 451 }));
  await assert.rejects(second, /地区/);
  await checkResume(ctx, 180000);
});

// Keep exchange cooldowns and subscription state local to each case.
async function limitedSubscriptions() {
  const end = 1728000000000, span = 900000;
  let saved;
  const ctx = { end, span, clock: end + 10000, reads: [], error: null };
  const env = {
    AtlasInstruments, AtlasFeed, AtlasSubscription, AtlasConfluence,
    URLSearchParams, AbortSignal, crypto, document: { hidden: false }, S: {},
    Date: class extends Date { static now() { return ctx.clock; } },
    localStorage: { getItem: () => saved, setItem: (_, value) => { saved = value; } },
    async fetch(url) {
      const q = new URL(url).searchParams, frame = q.get("interval");
      const stop = Number(q.get("endTime")) + 1, width = AtlasConfluence.spans[frame];
      ctx.reads.push([q.get("symbol"), frame, stop]);
      if (ctx.error && frame === "15m") return new Response(null, ctx.error);
      return Response.json(Array.from({ length: 210 + (stop - end) / width }, (_, i) => {
        const start = end - (210 - i) * width;
        const price = i < 210 ? 100 + Math.sin(i * 0.3) * 2 : 112;
        return [start, price, price + 1, price - 1, price, 10, start + width - 1];
      }));
    },
  };
  runInNewContext(readFileSync(new URL("./local.js", import.meta.url), "utf8"), env);
  const api = (path, b) => env.Trial.handle(b ? "POST" : "GET", "/api/v1/" + path, b);
  ctx.add = (instrument, side) => api("me/alerts", {
    instrument, side, frame: "15m", mode: "confluence", change: "loss",
    quiet: [0, 0], zone: "UTC", repeat: false, cooldown: 1,
  });
  ctx.poll = async ms => {
    ctx.clock += ms;
    await env.Trial.poll();
    return JSON.parse(JSON.stringify((await api("me/alerts")).rules));
  };
  ctx.inbox = async () => (await api("me/inbox")).messages;
  ctx.review = () => api("bars?instrument_id=ETHUSDT&frame=15m&before=" + end);
  await ctx.add("BTCUSDT", "h");
  await ctx.add("BTCUSDT", "l");
  return ctx;
}

test("a 75s exchange limit resumes both rules at expiry and delivers the original loss once", async () => {
  const c = await limitedSubscriptions();
  await c.poll(0);
  c.error = { status: 429, headers: { "Retry-After": "75" } };
  await c.poll(c.span);
  c.error = null;
  await c.poll(60000);
  for (const rule of await c.poll(14999))
    assert.deepEqual(rule.check, { end: c.end, pending: true });
  assert.equal(c.reads.length, 6);
  assert.equal((await c.inbox()).length, 0);
  const rules = await c.poll(1);
  assert.equal(c.reads.length, 9);
  assert.deepEqual(rules.map(r => r.enabled), [false, true]);
  await c.poll(12000);
  const mail = await c.inbox();
  assert.equal(mail.length, 1);
  assert.equal(mail[0].sample.from, c.end);
  assert.equal(mail[0].sample.t, c.end + c.span);
  assert.equal(mail[0].sample.changes[0].kind, "loss");
});

test("new rules blocked by a review share its deadline across contracts", async () => {
  const c = await limitedSubscriptions();
  c.error = { status: 418, headers: { "Retry-After": "90" } };
  await assert.rejects(c.review(), { status: 503 });
  c.error = null;
  await c.poll(45000);
  await c.add("ETHUSDT", "h");
  for (const r of await c.poll(44999)) assert.deepEqual(r.check, { pending: true, end: null });
  assert.equal(c.reads.length, 1);
  for (const r of await c.poll(1)) assert.deepEqual(r.check, { pending: false, end: c.end });
  assert.equal(c.reads.length, 7);
  assert.equal((await c.inbox()).length, 0);
});

test("review cooldown overlapping a failed subscription does not reset the next genuine failure timer", async () => {
  const c = await limitedSubscriptions();
  c.error = { status: 503 };
  await c.poll(0);
  c.clock += 20000;
  c.error = { status: 429, headers: { "Retry-After": "65" } };
  await assert.rejects(c.review(), { status: 503 });
  await c.poll(40000);
  c.error = { status: 503 };
  await c.poll(24999);
  assert.equal(c.reads.length, 4);
  await c.poll(1);
  assert.equal(c.reads.length, 7);
  c.error = null;
  await c.poll(59999);
  assert.equal(c.reads.length, 7);
  for (const r of await c.poll(1)) assert.deepEqual(r.check, { pending: false, end: c.end });
  assert.equal(c.reads.length, 10);
});

async function tradeSession() {
  const ctx = personalFeed();
  await ctx.ready();
  let saved;
  ctx.rest = [];
  Object.assign(ctx.env, {
    AbortSignal, crypto, AtlasConfluence, AtlasSubscription, S: {},
    Date: class extends Date { static now() { return ctx.time; } },
    localStorage: { getItem: () => saved, setItem: (_, value) => { saved = value; } },
    fetch: async url => {
      assert.match(url, /trades\?symbol=BTCUSDT&limit=1$/);
      ctx.rest.push(url);
      return Response.json([ctx.row]);
    },
  });
  ctx.quote = async () => (await ctx.get("quotes?instrument_id=BTCUSDT")).quotes.BTCUSDT;
  return ctx;
}

test("a late push cannot roll back a snapshot or extend the connection heartbeat", async () => {
  const c = await tradeSession();
  c.row = { time: c.time, price: "101" };
  const { trade, messages } = c.open("BTCUSDT");
  assert.equal((await c.quote()).price, 101);
  trade({ T: c.time - 1, p: "98" });
  trade({ T: c.time, p: "99", a: 2 });
  assert.equal(messages.length, 0);
  assert.equal(c.heartbeats.length, 1);
  assert.equal((await c.quote()).quality, "snapshot");
  trade({ T: c.time + 1, p: "102", a: 3 });
  assert.equal((await c.quote()).price, 102);
  assert.equal(messages.length, 1);
  assert.equal(c.heartbeats.length, 2);
  assert.equal(c.rest.length, 1);
});

test("an older snapshot cannot replace a newer snapshot or renew its freshness", async () => {
  const c = await tradeSession(), start = c.time;
  c.row = { price: "101", time: start };
  await c.quote();
  c.time += 2501;
  c.row = { price: "102", time: c.time };
  assert.equal((await c.quote()).price, 102);
  c.time += 2501;
  c.row = { price: "98", time: start };
  assert.equal((await c.quote()).price, 102);
  c.time = start + 2501 + 15000;
  assert.equal((await c.quote()).quality, "snapshot");
  c.time++;
  const stale = await c.quote();
  assert.equal(stale.quality, "stale");
  assert.equal(stale.t, start + 2501);
  assert.equal(c.rest.length, 4);
});

for (const mode of ["up_price", "down_price"]) {
  test(mode + " ignores same-millisecond reversals before polling even across reconnects", async () => {
    const c = await tradeSession(), trial = c.env.Trial;
    const [before, after] = mode === "up_price" ? ["99", "101"] : ["101", "99"];
    await trial.handle("POST", "/api/v1/me/alerts", {
      instrument: "BTCUSDT", mode, price: 100, frame: "15m",
      quiet: [0, 0], zone: "UTC", repeat: false, cooldown: 1,
    });
    const first = c.open("BTCUSDT");
    first.trade({ p: before });
    await trial.poll();
    first.trade({ T: c.time + 1, p: before, a: 2 });
    first.feed.close();
    const second = c.open("BTCUSDT", "1h");
    second.trade({ T: c.time + 1, p: after, a: 3 });
    await trial.poll();
    assert.equal((await c.get("me/inbox")).messages.length, 0);
    assert.equal((await c.get("me/alerts")).rules[0].enabled, true);
    second.trade({ T: c.time + 2, p: after, a: 4 });
    await trial.poll();
    await trial.poll();
    const mail = (await c.get("me/inbox")).messages;
    assert.equal(mail.length, 1);
    assert.equal(mail[0].sample.t, c.time + 2);
    assert.equal((await c.get("me/alerts")).rules[0].enabled, false);
    assert.equal(c.rest.length, 0);
  });
}

for (const mode of ["up_price", "down_price"]) {
  test(mode + " uses a fresh trade received while a failing snapshot was in flight", async () => {
    const c = await tradeSession(), trial = c.env.Trial;
    const [before, after] = mode === "up_price" ? ["99", "101"] : ["101", "99"];
    await trial.handle("POST", "/api/v1/me/alerts", {
      instrument: "BTCUSDT", mode, price: 100, frame: "15m",
      quiet: [0, 0], zone: "UTC", repeat: false, cooldown: 1,
    });
    const { trade } = c.open("BTCUSDT");
    trade({ p:before });
    await trial.poll();
    c.time += 12000;
    let finish;
    c.env.fetch = () => new Promise((resolve, reject) => {
      finish = mode === "up_price" ? () => resolve(new Response(null, {status:502}))
        : () => reject(new TypeError("offline"));
    });
    const pending = trial.poll();
    trade({ E:c.time, T:c.time, p:after, a:2 });
    finish();
    await pending;
    await trial.poll();
    const mail = (await c.get("me/inbox")).messages;
    assert.equal(mail.length,1);
    assert.equal(mail[0].sample.t,c.time);
    assert.equal(mail[0].sample.price,+after);
    assert.equal((await c.get("me/alerts")).rules[0].enabled,false);
  });
}

test("failed trade reads never reuse an old, unrelated or expired push or bypass a refusal", async () => {
  for (const kind of ["old","other","expired","limited","denied","malformed"]) {
    const c = await tradeSession(), {trade} = c.open("BTCUSDT");
    trade();
    c.time += 12000;
    let finish;
    c.env.fetch = () => new Promise(resolve => { finish = resolve; });
    const pending = c.quote();
    const send = kind === "other" ? c.open("LTCUSDT").trade : trade;
    if (kind !== "old") send({ E:c.time, T:c.time, p:"13", a:2 });
    if (kind === "expired") c.time += 15001;
    const status = {limited:429, denied:403, malformed:200}[kind] ?? 502;
    finish(Response.json([], {status}));
    await assert.rejects(pending, e => e.status === (kind === "malformed" ? 422 : 503));
  }
});

// Exercise the actual blind replay controls with a fixed exchange clock.
function replayControls(available, frame = "15m", start = Date.UTC(2026, 0, 1)) {
  const source = readFileSync(new URL("../service/atlas_service/static/panels.js", import.meta.url), "utf8");
  const pane = { frame, rows: [{ t: start - 1, end: start }], display: { result: { events: [] } } };
  const S = { epoch: 1, current: { id: "BTCUSDT", provider: "binance" },
    blind: { cutoff: start, digest: "locked", note: "note" } };
  const ctx = { S, pane, start, now: start + available * 900000 + 1000, requests: [], tips: [], panels: [] };
  const env = {
    S, first: () => pane, controls() {}, render() { ctx.paint?.(); }, modalID: 0, esc: String,
    AtlasReview, fmt: n => n.toFixed(2), time: String,
    confirm: () => true, tip: msg => ctx.tips.push(msg),
    panel: (title, html) => ctx.panels.push(title + html),
    Date: class extends Date { static now() { return ctx.now; } },
    async api(path, { cutoff }) {
      assert.equal(path, "me/replay");
      ctx.requests.push(cutoff);
      if (cutoff > ctx.now) throw Error("future cutoff");
      if (ctx.failure) throw ctx.failure;
      if (ctx.page) return { cutoff, digest: String(cutoff), bars: ctx.page(cutoff) };
      return ctx.reply ?? { cutoff, digest: String(cutoff), bars: [{ t: cutoff - 1, end: cutoff }] };
    },
  };
  runInNewContext(source.slice(source.indexOf("async function replayAt("),
    source.indexOf("async function notesPanel(")), env);
  return Object.assign(ctx, { next: env.advanceReplay, reveal: env.reveal, openPanel() { env.modalID++; } });
}

test("blind reveal stops at the last confirmed close and reports partial or empty windows", async () => {
  for (const n of [0, 3, 10, 12]) {
    const c = replayControls(n), count = Math.min(n, 10);
    await c.reveal();
    assert.equal(c.requests.length, count);
    assert.equal(c.S.blind.cutoff, c.start + count * 900000);
    assert.equal(c.panels.length, 1);
    assert.ok(c.panels[0].includes(count + "/10"));
    assert.equal(c.S.blind.note, "note");
  }
});

test("blind step waits for Binance confirmation across leap February without refetching the locked page", async () => {
  const c = replayControls(0, "1M", Date.UTC(2024, 1, 1));
  const next = Date.UTC(2024, 2, 1);
  c.now = next + 999;
  await c.next();
  assert.equal(c.requests.length, 0);
  assert.equal(c.S.blind.digest, "locked");
  assert.equal(c.tips.length, 1);
  c.now++;
  await c.next();
  assert.deepEqual(c.requests, [next]);
});

test("blind step cannot replace a locked page with an unchanged or earlier close", async () => {
  for (const offset of [0, -900000]) {
    const c = replayControls(2), rows = c.pane.rows;
    c.reply = { cutoff: c.start + offset, digest: "revised", bars: [] };
    await c.next();
    assert.equal(c.S.blind.digest, "locked");
    assert.equal(c.pane.rows, rows);
    assert.equal(c.tips.length, 1);
  }
});

test("blind reveal discards a late step after exit or switching to another replay", async () => {
  for (const replacement of [null, { cutoff: Date.UTC(2025, 0, 1), digest: "new" }]) {
    const c = replayControls(12);
    const pending = c.reveal();
    c.S.epoch++;
    c.S.blind = replacement;
    await pending;
    assert.equal(c.S.blind, replacement);
    assert.equal(c.requests.length, 1);
    assert.equal(c.panels.length, 0);
  }
});

test("blind reveal and manual steps cannot run overlapping ten-bar windows", async () => {
  const c = replayControls(20);
  await Promise.all([c.reveal(), c.reveal(), c.next()]);
  assert.equal(c.requests.length, 10);
  assert.equal(c.panels.length, 1);
  await c.next();
  assert.equal(c.S.blind.cutoff, c.start + 11 * 900000);
});

test("blind reveal respects a newly opened panel and releases the controls after a read failure", async () => {
  const c = replayControls(2);
  const pending = c.reveal();
  c.openPanel();
  await pending;
  assert.equal(c.panels.length, 0);
  assert.equal(c.S.blind.digest, "locked");
  c.failure = Error("offline");
  await assert.rejects(c.next(), /offline/);
  c.failure = null;
  await c.next();
  assert.equal(c.S.blind.cutoff, c.start + 900000);
});

// Two zones break on the same close. The page rolls by one row on every step.
function twoZoneReplay(n = 10, down = false) {
  const c = replayControls(n), span = 900000;
  const rows = Array.from({ length: 166 }, (_, i) => {
    const t = c.start + (i - 156) * span;
    const price = i < 155 ? 100 : i === 155 ? 113 : 107;
    const high = [65, 75].includes(i) ? 105 : [95, 105].includes(i) ? 110 : price + 1;
    const close = down ? 200 - price : price;
    return { t, end: t + span, closed: true, o: close, c: close, v: 10,
      h: down ? 201 - price : high, l: down ? 200 - high : price - 1 };
  });
  c.page = cutoff => rows.filter(r => r.end <= cutoff).slice(-156);
  c.paint = () => {
    c.pane.display = { rows: c.pane.rows, result: AtlasEngine.analyse(c.pane.rows, 0.01) };
  };
  c.pane.rows = c.page(c.start);
  c.paint();
  assert.equal(c.pane.display.result.events.filter(e => AtlasReview.direction(e.kind)).length, 2);
  c.rows = rows;
  return c;
}

for (const down of [false, true]) {
  test("blind zones keep separate outcomes across rolling " + (down ? "breakdowns" : "breakouts"), async () => {
    const c = twoZoneReplay(10, down);
    await c.reveal();
    const html = c.panels[0], lines = html.split("</p>");
    const held = lines.find(line => line.includes(down ? "94.36" : "104.36"));
    const lost = lines.find(line => line.includes(down ? "89.18" : "109.18"));
    assert.ok(held?.includes("10 根内未失效"));
    assert.ok(lost?.includes("第 1 根失效"));
    assert.ok(!held.includes("第 1 根失效") && !lost.includes("10 根内未失效"));
    assert.equal(c.requests.length, 10);
  });
}

test("blind zones never attribute a corrected zone's outcome to the original", async () => {
  const c = twoZoneReplay();
  c.rows[95] = { ...c.rows[95], h: 110.25 };
  await c.reveal();
  const html = c.panels[0];
  assert.match(html, /109\.18[^<]*原信号待核/);
  assert.match(html, /104\.36[^<]*10 根内未失效/);
  assert.doesNotMatch(html, /第 1 根失效/);
});

test("blind zones distinguish early failure evidence from a completed window", async () => {
  const c = twoZoneReplay(3);
  await c.reveal();
  assert.match(c.panels[0], /109\.18[^<]*第 1 根失效[^<]*未满窗/);
  assert.match(c.panels[0], /104\.36[^<]*未满窗/);
  assert.doesNotMatch(c.panels[0], /10 根内未失效/);
});

test("blind zones suppress conclusions across a missing Binance candle", async () => {
  const c = twoZoneReplay();
  c.rows.splice(130, 1);
  await c.reveal();
  assert.match(c.panels[0], /历史待核/);
  assert.doesNotMatch(c.panels[0], /第 1 根失效|10 根内未失效/);
});

test("blind zones retain a retest before failure on the tenth close", async () => {
  const c = twoZoneReplay();
  c.rows[156] = { ...c.rows[156], l: 105 };
  c.rows[165] = { ...c.rows[165], c: 103, l: 102 };
  await c.reveal();
  assert.match(c.panels[0], /104\.36[^<]*第 1 根回踩守住[^<]*第 10 根失效/);
  assert.match(c.panels[0], /109\.18[^<]*第 1 根失效/);
  assert.doesNotMatch(c.panels[0], /10 根内未失效/);
});

// Exercise the journal actions with independently controlled response order.
function journalControls() {
  const source = readFileSync(new URL("../service/atlas_service/static/panels.js", import.meta.url), "utf8");
  const entries = ["BTCUSDT", "ETHUSDT"].map((instrument, i) => ({
    id: i + 1, instrument, frame: "15m", cursor: 1000, digest: "saved" + i,
    updates: [], available: true, revision: 1, tag: "", at: 1000,
  }));
  const S = { epoch: 1, current: { id: "BTCUSDT" }, blind: { cutoff: 1000, digest: "saved0" } };
  const pane = { rows: [{ end: 1000, closed: true }], frame: "15m", status: "ok" };
  const calls = [], opened = [], cards = [], titles = [];
  const fields = { notes: { replaceChildren() { cards.length = 0; }, append(row) { cards.push(row); } } };
  const ctx = { S, pane, entries, calls, opened, titles, cards, fields, closed: 0 };
  const env = {
    S, first: () => pane, modalID: 0, esc: String, time: String, localDate: String,
    btn: (label, action) => ({ label, action }), can: () => false, all: () => [],
    query: q => q.q, rev: String, tip() {}, prompt: () => "补充", confirm: () => true,
    $: k => fields[k] ??= { value: "" },
    document: { createElement: () => ({ actions: {}, append(...buttons) {
      for (const button of buttons) if (button.label) this.actions[button.label] = button.action;
    } }) },
    panel(title, html, buttons) {
      titles.push(title);
      ctx.submit = buttons[0]?.[1];
      return ++env.modalID;
    },
    closePanel() { ctx.closed++; env.modalID++; },
    openSymbol(...args) { opened.push(args); S.epoch++; },
    api(path, body) {
      if (path === "me/journal" && !body) return Promise.resolve({ entries });
      return new Promise((resolve, reject) => calls.push({ path, body, resolve, reject }));
    },
  };
  runInNewContext(source.slice(source.indexOf("async function replayAt("),
    source.indexOf("async function init()")), env);
  return Object.assign(ctx, { list: env.notesPanel, save: env.saveNote,
    close: env.closePanel, restore: i => cards[i].actions["恢复回放"]() });
}

test("journal restore honors the last selection even if its lookup finishes second", async () => {
  const c = journalControls();
  await c.list();
  const old = c.restore(0), latest = c.restore(1);
  c.calls[0].resolve({ items: [{ id: "BTCUSDT" }] });
  await old;
  assert.equal(c.opened.length, 0);
  c.calls[1].resolve({ items: [{ id: "ETHUSDT" }] });
  await latest;
  assert.equal(c.opened.length, 1);
  assert.equal(c.opened[0][0].id, "ETHUSDT");
  assert.equal(c.opened[0][3].digest, "saved1");
  assert.equal(c.closed, 1);
});

test("journal restore stops after close, filtering, switching or locking", async () => {
  for (const leave of [c => c.close(), c => c.fields.word.oninput(),
      c => c.S.epoch++, c => c.S.locked = true]) {
    const c = journalControls();
    await c.list();
    const loading = c.restore(0);
    leave(c);
    c.calls[0].resolve({ items: [{ id: "BTCUSDT" }] });
    await loading;
    assert.equal(c.opened.length, 0);
  }
});

test("journal restore needs historical evidence and an available instrument", async () => {
  const c = journalControls();
  delete c.entries[0].digest;
  await c.list();
  assert.equal(c.cards[0].actions["恢复回放"], undefined);
  const loading = c.restore(1);
  c.calls[0].resolve({ items: [{ id: "ETHUSDT", available: false }] });
  await assert.rejects(loading, /原品种/);
  assert.equal(c.opened.length, 0);
});

test("journal save cannot lock an unloaded or mismatched replay from an existing note", () => {
  for (const rows of [[], [{ end: 999, closed: true }], [{ end: 1000, closed: false }]]) {
    const c = journalControls();
    c.pane.rows = rows;
    assert.throws(c.save, /历史/);
    assert.equal(c.titles.length, 0);
  }
});

test("journal save response stays with the original replay and panel", async () => {
  const c = journalControls();
  c.save();
  const pending = c.submit();
  c.S.blind = { cutoff: 2000, digest: "other" };
  c.S.epoch++;
  c.calls[0].resolve({ id: 42 });
  await pending;
  assert.equal(c.S.blind.note, undefined);
  assert.equal(c.closed, 0);
  c.pane.rows = [{ end: 2000, closed: true }];
  c.save();
  const valid = c.submit();
  assert.equal(c.calls[1].body.digest, "other");
  c.calls[1].resolve({ id: 43 });
  await valid;
  assert.equal(c.S.blind.note, 43);
  assert.equal(c.closed, 1);
});

test("journal edits do not reopen the calendar after leaving it", async () => {
  for (const label of ["补记", "删除"]) {
    const c = journalControls();
    await c.list();
    const pending = c.cards[0].actions[label]();
    c.close();
    c.calls[0].resolve({});
    await pending;
    assert.equal(c.titles.length, 1);
  }
});

test("journal restore ignores superseded errors and stops if historical access is gone", async () => {
  const c = journalControls();
  await c.list();
  const old = c.restore(0), latest = c.restore(1);
  c.calls[0].reject(Error("offline"));
  await old;
  c.calls[1].resolve({ items: [{ id: "ETHUSDT", actions: ["quote"] }] });
  await assert.rejects(latest, /历史权限/);
  assert.equal(c.closed, 0);
  assert.equal(c.opened.length, 0);
  const retry = c.restore(1);
  c.calls[2].reject(Error("offline"));
  await assert.rejects(retry, /offline/);
});
