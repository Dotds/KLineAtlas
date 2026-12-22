import { test } from "node:test";
import assert from "node:assert/strict";
import "../instruments.js";
import "../feeds.js";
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
