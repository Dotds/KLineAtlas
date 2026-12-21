import { test } from "node:test";
import assert from "node:assert/strict";
import "../instruments.js";
import "../feeds.js";
import "../perps.js";
import "./local.js";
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
