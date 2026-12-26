"""Build a private, browser-only trial from the account workspace. No server credentials."""

import sys
from pathlib import Path
from shutil import copyfile

root = Path(__file__).resolve().parents[1]
src = root / "service/atlas_service/static"
out = Path(sys.argv[1]).resolve()
out.mkdir(parents=True, exist_ok=True)
for name in [
    "chart.js",
    "studies.js",
    "engine.js",
    "feeds.js",
    "perps.js",
    "instruments.js",
    "LICENSE",
]:
    copyfile(root / name, out / name)
for name in ["tools.js", "desk.css", "review.js", "review-ui.js", "confluence.js", "confluence-ui.js", "radar.js", "radar-ui.js", "subscription.js", "subscription-ui.js", "subscription-review.js"]:
    copyfile(src / name, out / name)
for name in ["local.js", "market.js", "ashare.js", "trial.css", "layout.js", "layout.css"]:
    copyfile(root / "preview" / name, out / name)


def patch(name, edits):
    text = (src / name).read_text()
    for a, b in edits:
        assert a in text, a
        text = text.replace(a, b)
    (out / ("index.html" if name == "desk.html" else name)).write_text(text)


patch(
    "desk.html",
    [
        (
            '<meta name="csrf-token" content="{{csrf}}" />',
            '<meta name="referrer" content="no-referrer" />',
        ),
        ("看盘 · 烛图", "KLineAtlas · 烛图工作台"),
        ('</head>', '<link rel="stylesheet" href="./trial.css" /><link rel="stylesheet" href="./layout.css" />\n  </head>'),
        ('<script src="/desk-assets/panels.js"></script>', '<script src="./layout.js"></script><script src="./panels.js"></script>'),
        ('>烛图</a', '>KLineAtlas</a'),
        ('<nav id="nav"></nav>', """<nav id="nav" aria-label="工作台"></nav>
        <div id="sideTools" role="group" aria-label="侧栏布局" hidden>
          <button id="showWatch" aria-label="自选栏" aria-controls="watch" title="自选栏"></button>
          <button id="showRead" aria-label="解读栏" aria-controls="reading" title="解读栏"></button>
        </div>"""),
        ('<strong id="symbol"></strong>', '<span id="asset" aria-hidden="true"></span><strong id="symbol"></strong>'),
        ('<div id="frames" class="row"></div>', """<div id="inspectBar" role="group" aria-label="逐柱查看" hidden>
            <div class="inspectQuote">
              <span id="inspectLabel"></span>
              <div><strong id="inspectPrice"></strong><span id="inspectChange" title="相对本柱开盘价的涨跌幅"></span></div>
            </div>
            <button id="prevBar" aria-label="上一根" title="上一根">‹</button>
            <button id="nextBar" aria-label="下一根" title="下一根">›</button>
            <button id="resumeBars">回最新</button>
          </div>
          <div id="frames" class="row"></div>"""),
        ('<div class="row ribbon" id="ribbon"></div>', """<div id="toolRow">
            <div class="row ribbon" id="ribbon"></div>
            <button id="moreTools" aria-expanded="false" aria-controls="extraTools">更多</button>
            <div id="extraTools" aria-label="更多图表工具" role="group" hidden></div>
          </div>"""),
        ('<h2>图表解读</h2>', '<h2>图表解读</h2><div id="analysisFor"></div>'),
        ("/desk-assets/", "./"),
        ('href="/desk"', 'href="./"'),
        (
            '<span id="sync"',
            '<button id="localImport" title="载入本人历史 K 线">导入 CSV</button><span id="sync"',
        ),
        ('href="/" id="user"', 'href="#profile" id="user"'),
        (
            '<script src="/static/account.js"></script>',
            '<script src="./instruments.js"></script><script src="./feeds.js"></script><script src="./perps.js"></script><script src="./market.js"></script><script src="./ashare.js"></script><script src="./local.js"></script>',
        ),
        (
            '<div id="origin"></div>',
            '<div id="origin"></div><div id="rangeBox"><div id="day" hidden></div><button id="rangeToggle" aria-expanded="false" aria-controls="day">详情</button></div><div id="connection" hidden></div>',
        ),
        (
            '<div id="items"></div>',
            (
                '<div class="row ranking"><span>自选 · 24h</span><select id="dayOrder" aria-label="自选排序">'
                '<option value="original">自选顺序</option><option value="gainers">涨幅优先</option>'
                '<option value="losers">跌幅优先</option></select></div>'
                '<div id="breadth" hidden><span class="up">涨 <b id="count-up"></b></span>'
                '<span>平 <b id="count-flat"></b></span><span class="down">跌 <b id="count-down"></b></span>'
                '<span>待核 <b id="count-missing"></b></span></div><div id="items"></div>'
            ),
        ),
    ],
)
patch(
    "desk.js",
    [
        ("已同步 · ", "本机 · "),
        ('b.dataset.instrument = item.id;', 'b.dataset.instrument = item.id;\n    if (item.provider === "binance") b.dataset.asset = item.id.slice(0, -4).slice(0, 4);'),
        ("其他设备", "其他标签页"),
        ('parent.replaceChildren(...spec.filter(Boolean).map((x) => btn(...x)));',
         'parent.replaceChildren(...spec.filter(Boolean).map((x) => btn(...x)));\n  AtlasLayout.decorate(parent);'),
    ],
)
patch(
    "confluence-ui.js",
    [('S.current.provider !== "csv"', 'S.current.provider === "binance"')],
)
patch(
    "plot.js",
    [
        ('normal && ["筛选", scanPanel]', 'normal && ["A 股", AShare.open], normal && ["筛选", scanPanel]'),
        ('$("info").textContent = [\n      time(r.t),', 'AtlasLayout.barInfo([\n      time(r.t),'),
        ('].join("  ");\n    if (!derived)', ']);\n    if (!derived)'),
        ("  S.cursorEnd = t == null ? null : (end ?? null);",
         "  S.cursorEnd = t == null ? null : (end ?? null);\n  AtlasLayout.inspect();"),
        ('  root.replaceChildren(...S.panes.map(() => document.createElement("div")));',
         "  AtlasLayout.preparePanes(root);"),
        ("      pane.down = e.clientX;\n      pane.when = Date.now();",
         "      AtlasLayout.beginDrag(pane, e);"),
        ("      if (e.buttons && !S.pen && Date.now() - pane.when > 200) {",
         "      if (e.buttons && !S.pen && AtlasLayout.tracing(pane, e)) {"),
        ("          dx = e.clientX - pane.down;",
         "          dx = AtlasLayout.endDrag(pane, e);\n        if (dx == null) return;"),
        ("          Date.now() - pane.when < 900 &&", "          pane.swipe &&"),
        ("j - Math.round(dx / 5)", "j - Math.round(dx * (plot.end - plot.start + 1) / (plot.right - plot.left))"),
        ("          S.offset = pane.rows[next]?.t;",
         "          AtlasLayout.panTo(pane.rows[next]?.t);"),
        ("  if (!S.offset) S.offset = p.rows.at(-1).t;\n  await load(p, true);\n  if (first() !== p) return;",
         """  const jumpCancelled = AtlasLayout.pendingJump();
  await load(p, true);
  if (first() !== p || jumpCancelled()) return;"""),
        ('    S.offset =\n      p.rows[', '    AtlasLayout.panTo(\n      p.rows['),
        ('].t;\n  }\n  render();\n}\nfunction overlay', '].t);\n  }\n  render();\n}\nfunction overlay'),
        ('  if (e.key === "Escape") return latest();',
         """  if (e.key === "Escape") return latest();
  if (!S.blind) return AtlasLayout.step(e.key === "ArrowLeft" ? -1 : 1);"""),
        ("function latest() {", "function latest() {\n  AtlasLayout.cancelJump();"),
        ('  $("plots").replaceChildren();', '  AtlasLayout.resetInspect();\n  $("plots").replaceChildren();'),
        ("function controls() {", "function controls() {\n  if (AShare.active()) return AShare.controls();"),
        ("async function update() {", "async function update() {\n  if (AShare.active()) return;"),
        ("async function load(p, earlier = false) {", "async function load(p, earlier = false) {\n  if (AShare.active()) return;"),
        ("function connectLive() {\n  disconnect();", "function connectLive() {\n  disconnect();\n  if (AShare.active()) return AShare.connect();"),
        ("new EventSource(", "new Trial.Feed("),
        (
            'item.kind === "perpetual" ? " 永续" : " 正股"',
            'item.kind === "perpetual" ? " 永续" : " · CSV"',
        ),
        (
            "    S.current.provider,",
            '    S.current.provider==="binance" ? "币安永续" : "本机历史",',
        ),
        (
            '  const root = $("plots");',
            '  if (AShare.active()) AShare.describe(p); else Trial.connection(p, S.blind);\n  const root = $("plots");',
        ),
        (
            '    else p.status = "offline";',
            '    else {p.status = "offline";p.note=e.message;}',
        ),
        ("另一台设备", "其他标签页"),
        ('!replay && ["盘口", depth]', '!replay && can("depth") && ["盘口", depth]'),
        (
            '!replay && ["联动", layoutPanel]',
            '!replay && S.current.provider==="binance" && ["联动", layoutPanel]',
        ),
        (
            '!replay && ["档案", archive]',
            '!replay && S.current.provider==="binance" && ["档案", archive]',
        ),
        ('["我的", personal]', '["本机", personal]'),
        (
            '  buttons($("ribbon"), [',
            '  if(S.current.provider==="csv"&&!replay)buttons($("frames"),[[choices[first().frame],()=>{},"on"],["导入 CSV",Trial.importFile]]);\n  buttons($("ribbon"), [',
        ),
    ],
)
panels = (src / "panels.js").read_text()
panels = (
    panels[: panels.index("function personal()")]
    + """function personal(){Trial.profile()}
"""
    + panels[panels.index("async function depth()") :]
)
panels = (
    panels.replace(
        "需要服务端提醒进程在线。",
        "仅在前台打开此页时轮询，切换至盲盘、后台或关闭页面会暂停。",
    )
    .replace("保存时由服务重新计算", "在本机重新计算")
    .replace(
        "从获准的市场选择品种，分组与笔记仅本人可见。",
        "分组、画线和复盘仅保存在此浏览器。",
    )
    .replace("guard(init);", "Trial.install();guard(init);")
    .replace("  setInterval(() => guard(quoteList), 12000);", "")
    .replace("  guard(quoteList);", "")
    .replace("if (x) await openSymbol(x);", "const cn = AShare.initial();\n  if (cn) await openSymbol(cn, ['15m']);\n  else if (x) await openSymbol(x);")
    .replace("  setInterval(sync, 2500);", "  setInterval(sync, 3000);")
    .replace(
        "  setInterval(() => guard(update), 5000);",
        "  setInterval(() => guard(update), 12000);",
    )
)
assert "guard(quoteList)" not in panels and "Trial.install()" in panels and "AShare.initial()" in panels
(out / "panels.js").write_text(panels)
