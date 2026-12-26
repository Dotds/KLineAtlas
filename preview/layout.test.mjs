import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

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
  const layout = runInNewContext(source+"\nAtlasLayout", {
    $, S, document, window:document, dialog:{}, main:$("main"), choices:{"15m":"15分"},
    requestAnimationFrame:f=>f(),
    matchMedia:q=>({matches:width>=parseInt(q.match(/\d+/)[0]),addEventListener(){}}),
    MutationObserver:class {observe(){}},
    ResizeObserver:class {constructor(f){this.f=f;} observe(e){observers.set(e,this.f);}},
  });
  return { $, S, layout, element, events, resize:()=>observers.get($("toolRow"))() };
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
