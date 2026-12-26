import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import "../instruments.js";
import "../feeds.js";
import "../engine.js";
import "../service/atlas_service/static/confluence.js";
import "../service/atlas_service/static/radar.js";
import "../perps.js";
import "./local.js";

const source = readFileSync(new URL(
  "../service/atlas_service/static/radar-ui.js", import.meta.url
), "utf8");
const C = AtlasConfluence;
const request = (path, body, method = "GET", headers) =>
  Trial.handle(method, "/api/v1/" + path, body, headers);

// Keep the real panel actions, authorization checks and trial history cache.
async function radar(t, api = request) {
  globalThis.localStorage = { getItem: () => null };
  t.after(() => { delete globalThis.localStorage; });
  const lists = await request("me/watchlists");
  const [btc, eth] = ["BTCUSDT", "ETHUSDT"].map(id =>
    lists.groups.flatMap(g => g.items).find(i => i.id === id));
  const item = { ...btc, id: "blocked", actions: [] };
  const group = { id: "watch", items: [btc, eth, btc, item] };
  const S = { me: { role: "member" }, groups: [group], rev: lists.revision,
    version: lists.authz_version, epoch: 1 };
  const node = () => ({ append() {}, replaceChildren() {}, addEventListener() {} });
  const dialog = node(), nodes = new Map();
  const $ = id => {
    if (!nodes.has(id)) nodes.set(id, node());
    return nodes.get(id);
  };
  $("rdWindow").value = 4;
  const ui = runInNewContext(source + "\nRadarUI", {
    AtlasRadar, AtlasConfluence, S, dialog, Date, DOMException, api, $,
    document: { ...node(), createElement: node, createTextNode: String },
    window: node(), groupOptions: () => "", esc: String, axisTime: String,
    panel() { dialog.open = true; }, closePanel() { dialog.open = false; },
    query: args => new URLSearchParams(args).toString(),
    buttons(el, actions) { el.actions = new Map(actions.filter(Boolean)); },
    btn: node, choices: {}, SubscriptionUI: { allowed: () => false },
    setTimeout(fn, ms) { if (ms === 90) fn(); }, clearTimeout() {},
    guard: fn => fn(), sync() {}, wipe() { ui.reset(); },
  });
  ui.open(group.id);
  return { click: label => $("foot").actions.get(label)(), dialog, $ };
}

test("radar rechecks only pending contracts, then returns to normal caching", async t => {
  t.mock.method(Date, "now", () => 1730419209000);
  let gap = true;
  const calls = [];
  t.mock.method(globalThis, "fetch", async url => {
    const q = new URL(url).searchParams, frame = q.get("interval");
    const id = q.get("symbol"), end = Number(q.get("endTime")) + 1;
    calls.push(id + "/" + frame);
    const width = C.spans[frame];
    const rows = Array.from({ length: 160 }, (_, i) => {
      const ts = end - (160 - i) * width;
      return [ts, 100, 101, 99, 100, 10, ts + width - 1];
    });
    if (gap && frame === "4h" && id === "BTCUSDT") rows.pop();
    return Response.json(rows);
  });
  const { click, $ } = await radar(t);
  await click("扫描自选");
  assert.equal(calls.length, 6);
  assert.match($("rdStats").innerHTML, /待核<\/span><b>2</);
  const retry = C.frames.map(f => "BTCUSDT/" + f);
  await click("重新扫描");
  assert.deepEqual(calls.slice(6), retry);
  gap = false;
  await click("开启跟踪");
  assert.deepEqual(calls.slice(9), retry);
  assert.match($("rdStats").innerHTML, /待核<\/span><b>1</);
  await click("重新扫描");
  assert.equal(calls.length, 12);
  assert.equal($("rdUpdates").innerHTML, "");
});

test("a failed first frame cannot mask a later permission denial", async t => {
  let reads = 0;
  const { click, dialog } = await radar(t, async path => {
    if (!path.startsWith("bars?")) return request(path);
    reads++;
    const frame = new URLSearchParams(path.split("?")[1]).get("frame");
    throw Object.assign(Error("unavailable"), { status: frame === "4h" ? 403 : 503 });
  });
  await click("扫描自选");
  assert.equal(reads, 3);
  assert.equal(dialog.open, false);
});

test("a late denial from a stopped scan cannot close a replacement scan", async t => {
  let release, started;
  const waiting = new Promise(resolve => { started = resolve; });
  const pending = new Promise(resolve => { release = resolve; });
  let first = true;
  const { click, dialog, $ } = await radar(t, async path => {
    if (!path.startsWith("bars?")) return request(path);
    if (first) {
      first = false;
      started();
      await pending;
      throw Object.assign(Error("late"), { status: 401 });
    }
    throw Object.assign(Error("unavailable"), { status: 503 });
  });
  const old = click("扫描自选");
  await waiting;
  click("停止扫描");
  await click("扫描自选");
  release();
  await old;
  assert.equal(dialog.open, true);
  assert.match($("rdStatus").textContent, /已完成.*3 \/ 3/);
});

test("radar retries respect Binance backoff and resume requests when it expires", async t => {
  let clock = 1731283209000, calls = 0;
  t.mock.method(Date, "now", () => clock);
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return new Response(null, { status: 429 });
  });
  const { click } = await radar(t);
  await click("扫描自选");
  assert.equal(calls, 3);
  clock += 59999;
  await click("重新扫描");
  assert.equal(calls, 3);
  clock++;
  await click("重新扫描");
  assert.equal(calls, 6);
});
