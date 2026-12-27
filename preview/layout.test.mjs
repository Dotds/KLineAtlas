import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import "../service/atlas_service/static/tools.js";

const source = readFileSync(new URL("./layout.js", import.meta.url), "utf8");
function setup(width = 1366) {
  const events = {}, observers = new Map(), nodes = new Map();
  function element(textContent = "") {
    const classes = new Set();
    return {
      textContent, dataset:{}, children:[], clientWidth:width, attrs:{}, scrollLeft:0,
      classList:{
        contains:k=>classes.has(k), add:k=>classes.add(k), remove:k=>classes.delete(k),
        toggle(k,on) { if (on) classes.add(k); else classes.delete(k); },
      },
      append(...items) {
        for (const b of items) {
          if (b.parent) b.parent.children = b.parent.children.filter(x => x !== b);
          this.children.push(b);
          b.parent = this;
        }
      },
      replaceChildren(...items) { this.children = []; this.append(...items); },
      prepend() {}, setAttribute(k,v) { this.attrs[k]=v; },
      addEventListener(k,f) { this[k]=f; },
      focus() { this.focused = true; }, select() {},
    };
  }
  function $(id) {
    if (!nodes.has(id)) nodes.set(id, element());
    return nodes.get(id);
  }
  $("toolRow").querySelectorAll = () => [...$("ribbon").children,...$("extraTools").children]
    .filter(x => x.classList.contains("secondaryTool"));
  $("frames").querySelector = () => null;
  const S = { current:{id:"BTCUSDT",code:"BTCUSDT",provider:"binance"}, frames:["15m"] };
  const document = {
    addEventListener:(k,f)=>{ events[k]=f; }, querySelector:$,
    createElement:()=>element(), createElementNS:()=>element(),
  };
  const chart = {
    can: () => !S.denied,
    first: () => S.panes[0],
    chartSize: () => 4, fmt: String,
    util: Workbench,
    render() {
      const pane = S.panes[0];
      const rows = pane.rows.filter(r => S.offset == null || r.t <= S.offset);
      pane.display = {rows, plot:{start:Math.max(0,rows.length-4)}};
      layout.inspect();
    },
    locate(t,end) { S.cursor=t; S.cursorEnd=end; layout.inspect(); },
    latest() { S.historyJump=null; S.cursor=S.cursorEnd=S.offset=null; chart.render(); },
  };
  $("inspectBar").hidden = true;
  const layout = runInNewContext(source+"\nAtlasLayout", {
    ...chart, $, S, document, window:document, dialog:{}, main:$("main"), choices:{"15m":"15分"},
    requestAnimationFrame:f=>f(),
    matchMedia:q=>({matches:width>=parseInt(q.match(/\d+/)[0]),addEventListener(){}}),
    MutationObserver:class {observe(){}},
    ResizeObserver:class {constructor(f){this.f=f;} observe(e){observers.set(e,this.f);}},
  });
  return { $, S, layout, element, events, chart, resize:()=>observers.get($("toolRow"))() };
}

test("compact charts retain all original tool buttons and clear obsolete actions", () => {
  const { $, layout, element, events, resize } = setup(390);
  const row = $("ribbon"), extra = $("extraTools");
  const items = ["解读","多周期共振","共振雷达","画线","指标","最新","联动"].map(element);
  row.append(...items);
  layout.decorate(row);
  assert.deepEqual(row.children.map(b=>b.textContent), ["解读","多周期共振","画线","指标"]);
  $("moreTools").onclick();
  assert.equal(extra.hidden,false);
  events.keydown({key:"Escape"});
  assert.ok(extra.hidden && $("moreTools").focused);
  $("toolRow").clientWidth = 800;
  resize();
  assert.deepEqual(extra.children.map(b=>b.textContent),["联动"]);
  assert.deepEqual(new Set([...row.children,...extra.children]),new Set(items));
  row.replaceChildren(element("解读"));
  layout.decorate(row);
  assert.equal(extra.children.length,0);
  assert.ok($("moreTools").hidden);
});

test("a new period closes statistics, reveals the active tab and separates OHLC from time", () => {
  const { $, layout } = setup(360);
  $("rangeToggle").onclick();
  assert.equal($("rangeToggle").attrs["aria-expanded"],"true");
  const strip = $("frames");
  strip.getBoundingClientRect = () => ({left:0,right:340});
  strip.querySelector = () => ({getBoundingClientRect:()=>({left:380,right:420})});
  layout.decorate(strip);
  assert.equal(strip.scrollLeft,230);
  assert.equal($("rangeToggle").attrs["aria-expanded"],"false");
  assert.equal($("asset").dataset.asset,"BTC");
  layout.barInfo(["时间","状态","开","高","低","收","量"]);
  assert.deepEqual($("info").children.map(x=>x.children.map(b=>b.textContent).join("")),["时间状态量","开高低收"]);
});

test("tablet panes are exclusive and search never intercepts typing, replay or a lock", () => {
  const { $, events, S } = setup(900);
  $("showRead").onclick();
  assert.equal($("showWatch").attrs["aria-expanded"],"false");
  let intercepted = 0;
  const slash = (editing=false) => events.keydown({key:"/",target:{closest:()=>editing},preventDefault(){intercepted++;}});
  slash(true);
  S.blind = true; slash(); S.blind = false;
  S.locked = true; slash(); S.locked = false;
  assert.equal(intercepted,0);
  slash();
  assert.equal(intercepted,1);
  assert.ok($("filter").focused);
  assert.equal($("showRead").attrs["aria-expanded"],"false");
  assert.equal($("showWatch").attrs["aria-expanded"],"true");
});

function inspection() {
  const ctx = setup(360);
  ctx.S.panes = [{rows:Array.from({length:9}, (_,i) =>
    ({t:10+i*10, end:20+i*10, o:100, c:96+i, closed:i<8}))}];
  ctx.chart.render();
  return ctx;
}

test("history steps across both viewport edges and stays in inspection until resume", () => {
  const { $, S, chart, layout } = inspection();
  chart.locate(60,70);
  assert.equal($("inspectPrice").textContent,"101");
  assert.equal($("inspectChange").textContent,"+1.00%");
  $("prevBar").onclick();
  assert.deepEqual([S.cursor,S.cursorEnd,S.offset],[50,60,80]);
  for (let i=0;i<6;i++) layout.step(-1);
  assert.equal(S.cursor,10);
  assert.ok($("prevBar").disabled);
  assert.equal($("inspectChange").textContent,"−4.00%");
  for (let i=0;i<9;i++) $("nextBar").onclick();
  assert.equal(S.cursor,90);
  assert.ok($("nextBar").disabled);
  assert.match($("inspectLabel").textContent,/未收盘/);
  assert.equal($("inspectBar").hidden,false);
  $("resumeBars").onclick();
  assert.equal(S.cursor,null);
  assert.equal(S.offset,null);
  assert.equal($("inspectBar").hidden,true);
});

test("panning clears a stale linked cursor and late history cannot pull the chart back", () => {
  const { $, S, chart, layout } = inspection();
  chart.locate(85,90);
  const cancelled = Workbench.pendingJump(S);
  layout.panTo(50);
  chart.render();
  assert.ok(cancelled());
  assert.equal(S.cursor,null);
  assert.equal(S.cursorEnd,null);
  assert.equal($("inspectPrice").textContent,"100");
  $("nextBar").onclick();
  assert.equal(S.cursor,60);
  const pending = Workbench.pendingJump(S);
  $("resumeBars").onclick();
  assert.ok(pending());
  const whileLive = Workbench.pendingJump(S);
  chart.latest();
  assert.ok(whileLive());
});

test("missing candles, replay, lock and revoked history cannot use stale inspection prices", () => {
  const { $, S, chart, layout, events } = inspection();
  chart.locate(100,110);
  assert.equal($("inspectPrice").textContent,"—");
  assert.ok($("prevBar").disabled && $("nextBar").disabled);
  for (const flag of ["blind","locked","denied"]) {
    chart.locate(60,70);
    S[flag] = true;
    layout.inspect();
    layout.step(1);
    assert.equal(S.cursor,60);
    assert.ok($("inspectBar").hidden);
    assert.equal($("inspectPrice").textContent,"");
    S[flag] = false;
  }
  chart.locate(70,80);
  events["atlas-lock"]();
  assert.equal($("inspectPrice").textContent,"");
});

test("time line does not step before today's visible session or past its last minute", () => {
  const { $, S, chart, layout } = inspection();
  S.line = true;
  chart.locate(60,70);
  assert.ok($("prevBar").disabled);
  layout.step(-1);
  assert.equal(S.cursor,60);
  chart.locate(90,100);
  layout.step(1);
  assert.equal(S.cursor,90);
  assert.ok($("nextBar").disabled);
});

test("market redraw preserves drag target, long press traces and cancellation drops input", () => {
  const { $, S, layout } = inspection();
  const pane = S.panes[0], root = $("plots");
  const event = (x,t) => ({clientX:x,timeStamp:t,pointerId:1});
  layout.preparePanes(root);
  const target = root.children[0];
  layout.beginDrag(pane,event(10,0));
  assert.equal(layout.tracing(pane,event(30,50)),false);
  layout.preparePanes(root);
  assert.equal(root.children[0],target);
  assert.equal(layout.endDrag(pane,event(100,1050)),90);
  assert.ok(pane.swipe);
  layout.beginDrag(pane,event(10,1100));
  assert.ok(layout.tracing(pane,event(40,1500)));
  layout.endDrag(pane,event(100,1650));
  assert.equal(pane.swipe,false);
  layout.beginDrag(pane,event(20,2000));
  target.onpointercancel();
  assert.equal(layout.endDrag(pane,event(90,2110)),null);
  S.denied = true;
  layout.preparePanes(root);
  assert.equal(pane.display,null);
});

// Use the actual cursor renderer in both the source and the packaged desk.
function linkedChart(width) {
  const { $, S, layout } = setup(width);
  const row = (t, end, c) => ({ t, end, o:100, h:c+1, l:99, c, v:300, closed:true });
  const pane = (frame, rows) => ({ frame, rows, display: {
    rows, derived:false, plot:{start:0, guide:i => i < 0 ? "" : "price " + rows[i].c},
  }});
  const hour = row(1000, 1060, 137);
  S.panes = [
    pane("1h", [row(940,1000,108), hour]),
    pane("15m", [row(1015,1030,104), row(1045,1060,111)]),
  ];
  const [main, child] = $("plots").children = S.panes.map(() => ({
    ".guide": {}, ".paneltag": {}, querySelector(selector) { return this[selector]; },
  }));
  const events = { addEventListener() {} };
  let anchor;
  const locate = runInNewContext(readFileSync(new URL(
    "../service/atlas_service/static/plot.js", import.meta.url
  ), "utf8") + "\nlocate", {
    $, S, util:Workbench, fmt:String, time:String, document:events, window:events,
    ResizeObserver:class { observe() {} },
    ConfluenceUI:{follow(rows, i) { anchor = [rows[i]?.end, S.cursorEnd]; }},
    AtlasLayout:{inspect(){}, barInfo(parts) { $("info").textContent = parts.join(" "); }},
  });
  function select(t, end) {
    locate(t, end);
    layout.inspect();
    return anchor;
  }
  return { $, S, layout, select, hour, main, child };
}

for (const width of [360, 390, 1366]) {
  test("linked inspection hides later closes and clears stale values at " + width, () => {
    const { $, select, hour, main, child, layout, S } = linkedChart(width);
    select(1045,1060);
    assert.equal($("inspectPrice").textContent, "137");
    assert.match($("info").textContent, /收 137/);
    assert.equal(main[".guide"].innerHTML, "price 137");
    for (const price of [137,189]) {
      hour.c = price;
      $("evidence").textContent = "旧解读";
      assert.deepEqual(select(1015,1030), [1060,1030]);
      assert.equal($("inspectPrice").textContent, "—");
      assert.equal($("inspectChange").textContent, "");
      assert.match($("inspectLabel").textContent, /当时未收盘/);
      assert.match($("info").textContent, /未收盘/);
      assert.doesNotMatch($("info").textContent, /137|189|量/);
      assert.doesNotMatch($("evidence").textContent, /旧解读/);
      assert.equal(main[".guide"].innerHTML, "");
      assert.match(main[".paneltag"].textContent, /未收盘/);
      assert.equal(child[".guide"].innerHTML, "price 104");
      assert.match(child[".paneltag"].textContent, /104/);
    }
    layout.step(-1);
    assert.equal(S.cursor, 940);
    assert.equal($("inspectPrice").textContent, "108");
    select(null,null);
    assert.ok($("inspectBar").hidden);
    assert.match($("info").textContent, /收 189/);
  });
}

test("a longer secondary pane also respects the selected close, direct live prices still update", () => {
  const { $, S, select, hour, main } = linkedChart(390);
  S.panes.reverse();
  $("plots").children.reverse();
  select(1015,1030);
  assert.equal($("inspectPrice").textContent, "104");
  assert.equal(main[".guide"].innerHTML, "");
  assert.match(main[".paneltag"].textContent, /当时未收盘/);
  hour.closed = false;
  select(1000,1060);
  assert.match(main[".paneltag"].textContent, /137 未收盘/);
  hour.c = 145;
  select(1000,1060);
  assert.equal(main[".guide"].innerHTML, "price 145");
});

test("same closing boundary requires a confirmed linked bar and a valid cutoff", () => {
  const { $, select, hour, main } = linkedChart(360);
  hour.closed = false;
  select(1045,1060);
  assert.equal($("inspectPrice").textContent, "—");
  hour.closed = true;
  for (const end of [NaN, "1060", 1045]) {
    assert.equal(select(1045,end)[0], undefined);
    assert.equal(main[".guide"].innerHTML, "");
    assert.equal($("inspectPrice").textContent, "—");
  }
  select(1045,1060);
  assert.equal($("inspectPrice").textContent, "137");
  assert.equal(Workbench.linkedPending({ ...hour, end:Date.now()+60000 },
    1045, Date.now()+120000), true);
});

test("a shorter linked close at the same opening cancels an earlier-page jump", () => {
  const {S, chart} = inspection();
  chart.locate(60,70);
  const pending = Workbench.pendingJump(S);
  chart.render();
  assert.equal(pending(),false);
  chart.locate(60,65);
  assert.equal(pending(),true);
});

test("a fresh pointer gesture takes precedence over a pending earlier-page jump", () => {
  const {S, layout} = inspection();
  const pending = Workbench.pendingJump(S);
  layout.beginDrag(S.panes[0],{clientX:30,timeStamp:100,pointerId:1});
  assert.equal(pending(),true);
});
