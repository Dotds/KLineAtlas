import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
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

test("level alerts follow the nearest active zone and the first tradable tick", () => {
  const groups = [
    { side: "h", low: 104, high: 105 },
    { side: "l", low: 97.55, high: 98.78 },
    { side: "h", low: 101.01, high: 102.25 },
  ];
  const [h, l] = Workbench.levels(groups, 100, 0.25);
  assert.equal(h.low, 101.01);
  assert.equal(h.target, 101.25);
  assert.equal(l.target, 98.75);
  assert.equal(l.mode, "down_price");
  assert.ok(Math.abs(h.percent - 1.01) < 1e-10);
  assert.equal(Workbench.levels(groups, 102.25, 0.25)[0].target, 102.5);
  assert.equal(Workbench.levels(groups, 98, 0.25)[1].target, 97.5);
  assert.equal(Workbench.levels(groups, 102.5, 0.25)[0].target, null);
  assert.deepEqual(Workbench.levels(groups, 0, 0.25), []);
  assert.deepEqual(Workbench.levels([], 1, 0.01), []);
  assert.equal(
    Workbench.levels(
      [{ side: "h", low: 0.000003, high: 0.000004 }],
      0.000002,
      1e-8,
    )[0].target,
    0.000003,
  );
});
test("name or symbol search ignores case and extra spaces", () => {
  const x = { name: "英伟达", code: "NVDAUSDT" };
  for (const t of [" nVda ", "伟达", ""])
    assert.equal(Workbench.matchItem(x, t), true);
  assert.equal(Workbench.matchItem(x, "BTC"), false);
});

// Exercise load() in both the account source and the generated personal desk.
const plotSource = readFileSync(new URL("./service/atlas_service/static/plot.js", import.meta.url), "utf8");
function gapChart() {
  const row = t => ({ t, end:t+60, o:10, h:11, l:9, c:10, v:1, closed:true });
  const pane = {frame:"1m", rows:[row(60)], status:"ok"};
  const S = {epoch:3, version:7, panes:[pane],
    current:{id:"BTCUSDT", provider:"binance", step:0.1, actions:["bars"]}};
  const calls = [], events = {addEventListener(){}};
  const source = {
    primary:{bars:[row(180)]}, repair:{bars:[row(120)]},
    wipes:0, syncs:0,
  };
  const tips = [];
  const Feed = class { close() {} };
  const {load, older, connectLive, update, disconnect} = runInNewContext(
    plotSource+"\nrender = () => {}; ({load, older, connectLive, update, disconnect})", {
    mobile:()=>true,
    S, util:Workbench, $:()=>events, document:events, window:{...events, EventSource:Feed},
    EventSource:Feed, Trial:{Feed}, JSON, setTimeout:()=>1, clearTimeout(){},
    dialog:{open:false}, AShare:{active:()=>false}, ResizeObserver:class{observe(){}},
    query:args=>new URLSearchParams(args).toString(),
    async api(path) {
      if (path.startsWith("quotes?"))
        return {authz_version:7, quotes:{BTCUSDT:source.quote}, session:"contract"};
      const q = new URLSearchParams(path.split("?")[1]);
      calls.push(q);
      const answer = q.has("before") ? source.repair : source.primary;
      return {authz_version:7, quality:"ok", ...await (typeof answer==="function" ? answer() : answer)};
    },
    wipe() { source.wipes++; S.epoch++; S.panes=[]; S.current=null; },
    guard:fn=>fn(), sync(){source.syncs++;}, tip:msg=>tips.push(msg),
  });
  function connect() {
    S.current.actions = ["bars","quote"];
    connectLive();
    const feed = S.feed;
    return bar => feed.onmessage({ data:JSON.stringify({ version:7, bar }) });
  }
  return {pane, S, source, row, calls, older, tips, connect, disconnect, update, refresh:()=>load(pane)};
}

test("polling cannot promote a cached trade to live before the next stream delivers", async () => {
  for (const reason of ["error", "hidden"]) {
    const {S, source, row, connect, disconnect, update} = gapChart();
    source.primary = {bars:[row(60)]};
    const last = {quality:"push", clock:"trade", price:11, t:Date.now()};
    source.quote = last;
    connect();
    const send = (feed, quote) => feed.onmessage({data:JSON.stringify({version:7,quote})});
    const old = S.feed;
    send(old, last);
    assert.equal(S.quote.quality,"push");
    if (reason === "error") old.onerror();
    else disconnect();
    await update();
    assert.equal(S.quote.quality,"offline");
    connect();
    send(old, {...last,t:last.t+1});
    assert.equal(S.quote.quality,"offline");
    source.quote = {...last,quality:"snapshot",t:last.t+2};
    await update();
    assert.equal(S.quote.quality,"snapshot");
    send(S.feed, {...last,t:last.t+3});
    assert.equal(S.quote.quality,"push");
  }
});

test("switching back to a contract labels its cached trade without inventing a new timestamp", async () => {
  const {S, source, update} = gapChart();
  S.current.actions.push("quote");
  source.quote = {quality:"push", clock:"trade", price:11, t:Date.now()};
  await update();
  assert.equal(S.quote.quality,"cached");
  assert.equal(S.quote.price,11);
  assert.equal(S.quote.t,source.quote.t);
});

test("a delayed snapshot cannot undo a live bar while still filling history", async () => {
  const {pane, row, source, refresh, connect} = gapChart();
  const push = connect();
  const partial = {...row(180), closed:false, v:55};
  const newer = {...partial, h:13, c:13, v:80};
  pane.rows = [row(60), partial];
  source.primary = {bars:[row(120), partial]};
  const pending = refresh();
  push(newer);
  await pending;
  assert.deepEqual(pane.rows.map(r=>r.t),[60,120,180]);
  assert.deepEqual(pane.rows.at(-1),newer);
  assert.equal(pane.status,"ok");
  source.primary = {bars:[{...newer, v:82, c:12}]};
  await refresh();
  assert.equal(pane.rows.at(-1).c,12);
});

test("reconnect keeps the forming candle until volume advances or a final arrives", () => {
  const {pane, row, connect} = gapChart();
  const current = {...row(120), closed:false, c:11, v:80};
  connect()(current);
  const push = connect();
  for (const v of [55, 80]) {
    push({...current, c:10, v});
    assert.deepEqual(pane.rows.at(-1),current);
  }
  push({...current, c:9, v:81});
  assert.equal(pane.rows.at(-1).c,9);
  const final = {...current, closed:true, c:10, v:81};
  push(final);
  push({...current, v:85});
  assert.deepEqual(pane.rows.at(-1),final);
  push({...final,c:11});
  assert.equal(pane.status,"disputed");
});

test("unfinished interior bars block analysis until confirmed by a valid backfill", async () => {
  const {pane, row, source, refresh, calls} = gapChart();
  pane.rows.push({...row(120), closed:false});
  source.repair = {bars:[row(60)]};
  await refresh();
  assert.equal(pane.status,"gap");
  assert.equal(calls[1].get("before"),"180");
  source.repair = {bars:[row(120)]};
  await refresh();
  assert.equal(pane.status,"ok");
  assert.equal(pane.rows[1].closed,true);
});

test("volume ordering is per open Binance candle and leaves other sources unchanged", () => {
  const bar = {t:60,end:120,o:10,h:11,l:9,c:10,v:8,closed:false};
  const revision = {...bar,c:9,v:4};
  assert.equal(merge([bar],[revision],0.1,"binance").rows[0],bar);
  for (const source of ["csv","longbridge",undefined])
    assert.equal(merge([bar],[revision],0.1,source).rows[0],revision);
  assert.equal(merge([bar],[{...revision,t:120,end:180,v:0}],0.1,"binance").rows.length,2);
});

test("gap repair rechecks the authorization version from the start of the request", async () => {
  for (const changeLocal of [false,true]) {
    const {source, S, pane, refresh, row} = gapChart();
    source.repair = () => {
      if (changeLocal) S.version++;
      return {authz_version:changeLocal ? 7 : 8, bars:[row(120)]};
    };
    await refresh();
    assert.equal(source.wipes, 1);
    assert.equal(source.syncs, 1);
    assert.equal(S.current, null);
    assert.equal(pane.loading, false);
    assert.deepEqual(pane.rows.map(r=>r.t), [60,180]);
  }
});

test("wrong contract or frame cannot enter the chart on either read", async () => {
  for (const key of ["primary", "repair"]) {
    for (const patch of [{instrument_id:"ETHUSDT"}, {frame:"15m"}]) {
      const {source,pane,refresh} = gapChart();
      Object.assign(source[key],patch);
      await refresh();
      assert.notEqual(pane.status, "ok");
      assert.deepEqual(pane.rows.map(r=>r.t), key==="primary" ? [60] : [60,180]);
    }
  }
});

test("unverified history cannot restore analysis even when timestamps fit", async () => {
  for (const key of ["primary","repair"]) {
    for (const quality of [undefined, "delayed", "disputed", "stale", "gap"]) {
      const {source,pane,refresh} = gapChart();
      source[key].quality = quality;
      await refresh();
      assert.notEqual(pane.status, "ok");
      assert.ok(!pane.rows.some(r=>r.t===120));
    }
  }
});

test("automatic repair excludes unfinished or out-of-window bars and preserves new disputes", async () => {
  for (const reason of ["open","late","dispute"]) {
    const {source,pane,refresh,row} = gapChart();
    source.repair = () => {
      if (reason==="dispute") pane.status="disputed";
      return {bars:reason==="late" ? [row(120),row(240)] : [{...row(120), closed:reason!=="open"}]};
    };
    await refresh();
    assert.equal(pane.status, reason==="dispute" ? "disputed" : "gap");
    assert.deepEqual(pane.rows.map(r=>r.t), [60,180]);
  }
});

test("a late rejection cannot clear the next instrument, an active rejection clears the view", async () => {
  for (const stale of [true,false]) for (const status of [401,403]) {
    const {source,S,pane,refresh} = gapChart();
    source.repair = () => {
      if (stale) { S.epoch++; S.current={id:"ETHUSDT"}; }
      throw Object.assign(Error("denied"),{status});
    };
    await refresh();
    assert.equal(source.wipes, stale ? 0 : 1);
    assert.equal(source.syncs, stale ? 0 : 1);
    if (stale) assert.equal(S.current.id, "ETHUSDT");
    assert.equal(pane.loading, false);
  }
});

test("one valid backfill restores a continuous window at the exact boundary", async () => {
  const {pane,calls,refresh,source} = gapChart();
  Object.assign(source.repair,{instrument_id:"BTCUSDT", frame:"1m"});
  await refresh();
  assert.deepEqual(calls.map(q=>q.get("before")), [null,"180"]);
  assert.equal(pane.status,"ok");
  assert.deepEqual(pane.rows.map(r=>r.t), [60,120,180]);
});

test("backfill cannot restore a locked, replaced, replaying or unauthorized chart", async () => {
  for (const change of ["locked","blind","replaced","revoked"]) {
    const {source,S,pane,refresh,row} = gapChart();
    source.repair = () => {
      if (change==="replaced") S.epoch++;
      else if (change==="revoked") S.current.actions=[];
      else S[change]=true;
      return {bars:[row(120)]};
    };
    await refresh();
    assert.deepEqual(pane.rows.map(r=>r.t), [60,180]);
    assert.equal(source.wipes, change==="revoked" ? 1 : 0);
    assert.equal(pane.loading, false);
  }
});

function historyChart() {
  const chart = gapChart();
  chart.S.zoom = 4;
  chart.pane.rows = [180,240,300,360,420,480].map(chart.row);
  return chart;
}

test("a live close during an empty or failed history read never counts as backfill", async () => {
  for (const failed of [true,false]) {
    const {pane, S, source, row, tips, older} = historyChart();
    source.repair = () => {
      pane.rows.push(row(540));
      if (failed) throw Error("历史暂不可用");
      return {bars:[]};
    };
    await older();
    assert.ok(S.offset == null);
    assert.ok(!tips.some(s=>s.includes("已补入")));
    assert.equal(pane.rows.at(-1).t,540);
  }
});

test("earlier count ignores the live tail, duplicate bars and out-of-window corrections", async () => {
  const {pane, S, source, row, calls, tips, older} = historyChart();
  S.cursor=420;
  S.cursorEnd=480;
  source.repair = () => {
    pane.rows.push(row(540));
    return {bars:[row(60),row(120),row(120),{...row(540),c:11}]};
  };
  await older();
  assert.equal(calls[0].get("before"),"180");
  assert.deepEqual(tips,["已补入 2 根，可向左翻页"]);
  assert.equal(pane.rows.at(-1).c,10);
  assert.equal(S.offset,300);
  assert.equal(S.cursor,null);
  assert.equal(S.cursorEnd,null);
});

test("a short history page clamps its right edge to the last available bar", async () => {
  const {pane, S, source, row, older} = historyChart();
  pane.rows = [row(180)];
  S.zoom=56;
  source.repair={bars:[row(120)]};
  await older();
  assert.equal(S.offset,180);
  assert.equal(pane.loading,false);
});

test("older keeps a changed linked close but retains successfully loaded candles", async () => {
  const {pane,S,source,row,tips,older} = historyChart();
  S.cursor=420;
  S.cursorEnd=480;
  source.repair = () => {
    S.cursorEnd=435;
    return {bars:[row(120)]};
  };
  await older();
  assert.equal(pane.rows[0].t,120);
  assert.equal(S.cursor,420);
  assert.equal(S.cursorEnd,435);
  assert.ok(S.offset == null);
  assert.equal(tips.length,0);
});
