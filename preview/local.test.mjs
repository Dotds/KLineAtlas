import { test } from "node:test";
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
  await Trial.poll();
  await Trial.poll();
  const mail = await inbox(),
    [r, other] = await rules();
  // Both pending rules share one fresh set of windows at exactly 60s.
  assert.equal(calls, 9);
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
});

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
