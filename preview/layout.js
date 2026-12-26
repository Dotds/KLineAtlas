/* Browser-only layout. Keep original button handlers, permissions and market clocks. */
"use strict";
const AtlasLayout = (() => {
  const paths = {
    看盘: "M5 4v16m7-18v16m7-13v17M3 8h4v7H3zM10 5h4v6h-4zM17 10h4v7h-4z",
    自选: "M12 3l3 6 6.5 1-4.8 4.6 1.1 6.5L12 18 6.2 21l1.1-6.4L2.5 10 9 9Z",
    "A 股": "M3 20h18M5 17v-4m6 4V9m6 8v-6M3 9l7-6 6 4 5-4",
    筛选: "M3 5h18l-7 8v6l-4 2v-8Z",
    提醒: "M5 10a7 7 0 1 1 14 0v4l2 3H3l2-3zM10 20q2 3 4 0",
    复盘: "M3 5v5h5M3 10a9 9 0 1 1 2 8M12 7v5l4 2",
    本机: "M3 4h18v13H3zM12 17v4m-4 0h8",
    自选栏: "M3 4h18v16H3zM9 4v16",
    解读栏: "M3 4h18v16H3zM15 4v16",
    解读: "M4 3h16v18H4zM8 8h8m-8 4h8m-8 4h5",
    多周期共振: "M2 12h5l3-9 4 18 3-9h5",
    共振雷达: "M16 4a9 9 0 1 0 4 5M13 7a5 5 0 1 0 4 5M12 12l9-9",
    画线: "M4 16l12-12 4 4L8 20H4zm9-9 4 4",
    指标: "M3 4v16h18M6 15l5-7 4 4 6-8",
    最新: "M4 12h12m-5-6 6 6-6 6m10-13v14",
    更多: "M3 5h6v6H3zM15 5h6v6h-6zM3 15h6v6H3zM15 15h6v6h-6z",
    大图: "M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6",
    还原: "M9 3v6H3m18 0h-6V3M3 15h6v6m6 0v-6h6",
    导入: "M12 16V3m-6 6 6-6 6 6M3 15v6h18v-6",
  };
  function icon(button, key) {
    if (!paths[key]) return;
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", "glyph");
    const path = document.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", paths[key]);
    svg.append(path);
    button.prepend(svg);
  }

  const desktop = matchMedia("(min-width:761px)");
  const wide = matchMedia("(min-width:1121px)");
  let list = true, reading = wide.matches;
  const extra = $("extraTools"), more = $("moreTools"), frames = $("frames");
  function tools(open) {
    more.setAttribute("aria-expanded", String(open));
    extra.hidden = !open;
  }
  more.onclick = () => tools(extra.hidden);
  extra.addEventListener("click", () => tools(false));
  document.addEventListener("pointerdown", e => {
    if (!extra.hidden && !$("toolRow").contains(e.target)) tools(false);
  });
  document.addEventListener("focusin", e => {
    if (!$("toolRow").contains(e.target)) tools(false);
  });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && !extra.hidden) {
      tools(false);
      more.focus();
    }
    if (e.key !== "/" || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey ||
        e.isComposing || e.defaultPrevented || !desktop.matches || S.blind ||
        S.locked || S.pen || dialog.open || $("watch").hidden ||
        e.target.closest("input,textarea,select,[contenteditable]")) return;
    e.preventDefault();
    main.classList.remove("full");
    list = true;
    if (!wide.matches) reading = false;
    sync();
    $("filter").focus();
    $("filter").select();
  });
  function fitTools() {
    const row = $("ribbon");
    const dest = $("toolRow").clientWidth < 640 ? extra : row;
    for (const b of $("toolRow").querySelectorAll(".secondaryTool"))
      if (b.parentElement !== dest) dest.append(b);
    more.hidden = !extra.children.length;
  }
  new ResizeObserver(fitTools).observe($("toolRow"));
  function sync() {
    const full = main.classList.contains("full");
    const enabled = desktop.matches && !full && !S.locked && !S.blind && !$("watch").hidden;
    $("sideTools").hidden = !enabled;
    main.classList.toggle("withoutList", enabled && !list);
    main.classList.toggle("withoutRead", enabled && !reading);
    main.classList.toggle("withRead", enabled && reading);
    $("showWatch").setAttribute("aria-expanded", String(list));
    $("showRead").setAttribute("aria-expanded", String(reading));
    const label = full ? "还原" : "大图";
    const expand = $("expand");
    if (expand.title !== label) {
      expand.title = expand.textContent = label;
      icon(expand, label);
    }
    const inList = !desktop.matches && main.classList.contains("list");
    for (const b of $("nav").children) {
      if (["看盘","自选"].includes(b.textContent))
        b.classList.toggle("on", b.textContent === (inList ? "自选" : "看盘"));
    }
  }
  $("showWatch").onclick = () => {
    list = !list;
    if (list && !wide.matches) reading = false;
    sync();
  };
  $("showRead").onclick = () => {
    reading = !reading;
    if (reading && !wide.matches) list = false;
    sync();
  };
  wide.addEventListener("change", () => {
    reading = wide.matches;
    sync();
  });
  desktop.addEventListener("change", sync);
  const observer = new MutationObserver(sync);
  observer.observe(main, {attributes:true, attributeFilter:["class"]});
  observer.observe($("watch"), {attributes:true, attributeFilter:["hidden"]});
  window.addEventListener("atlas-lock", () => {
    tools(false);
    extra.replaceChildren();
    resetInspect();
    $("asset").hidden = true;
    $("analysisFor").textContent = "";
    sync();
  });

  const range = $("rangeBox"), toggle = $("rangeToggle");
  function detail(open) {
    range.classList.toggle("showRange", open);
    toggle.setAttribute("aria-expanded", String(open));
    toggle.textContent = open ? "收起" : "详情";
  }
  toggle.onclick = () => detail(!range.classList.contains("showRange"));
  function barInfo([date, status, o, h, l, c, volume]) {
    function line(...values) {
      const group = document.createElement("span");
      group.className = "barLine";
      for (const value of values) {
        const span = document.createElement("span");
        span.textContent = value;
        group.append(span);
      }
      return group;
    }
    $("info").replaceChildren(line(date, status, volume), line(o, h, l, c));
  }
  // Keep the capture target mounted when a market update redraws the SVG.
  function preparePanes(root) {
    const enabled = can("bars");
    if (root.children.length !== S.panes.length)
      root.replaceChildren(...S.panes.map(() => document.createElement("div")));
    for (const [i, pane] of S.panes.entries()) {
      const el = root.children[i];
      if (!enabled || !pane.rows.length || (i === 0 && S.offset != null && pane.rows[0].t > S.offset)) {
        pane.drag = pane.display = null;
        el.onpointerdown = el.onpointermove = el.onpointerup = null;
      }
      el.onlostpointercapture = el.onpointercancel = () => { pane.drag = null; };
    }
  }
  function beginDrag(pane, e) {
    pane.drag = { id:e.pointerId, x:e.clientX, start:e.timeStamp, mode:null };
    pane.swipe = false;
  }
  function tracing(pane, e) {
    const drag = pane.drag;
    if (!drag || drag.id !== e.pointerId) return false;
    if (!drag.mode) {
      if (e.timeStamp - drag.start >= 300) drag.mode = "trace";
      else if (Math.abs(e.clientX - drag.x) > 8) drag.mode = "pan";
    }
    return drag.mode === "trace";
  }
  function endDrag(pane, e) {
    const drag = pane.drag;
    if (!drag || drag.id !== e.pointerId) return null;
    pane.swipe = !tracing(pane, e);
    pane.drag = null;
    return e.clientX - drag.x;
  }
  // Use the chart's loaded candles only. A selected bar is never a live quote.
  const inspectBar = $("inspectBar"), previous = $("prevBar"), next = $("nextBar");
  let jumpVersion = 0;
  function cancelJump() { jumpVersion++; }
  function pendingJump() {
    const version = jumpVersion, cursor = S.cursor, offset = S.offset;
    return () => version !== jumpVersion || S.cursor !== cursor || S.offset !== offset;
  }
  function panTo(t) {
    cancelJump();
    S.cursor = S.cursorEnd = null;
    S.offset = t ?? null;
  }
  function resetInspect() {
    inspectBar.hidden = true;
    for (const id of ["inspectLabel","inspectPrice","inspectChange"]) $(id).textContent = "";
    previous.disabled = next.disabled = true;
  }
  function selection() {
    if (S.locked || S.blind || !S.current || !can("bars")) return;
    const pane = first(), view = pane?.display;
    if (!view?.rows.length || !pane.rows.length) return;
    const rows = pane.rows;
    const at = S.cursor ?? view.rows.at(-1).t;
    const index = util.locate(view.rows, at) < 0 ? -1 : util.locate(rows, at);
    const start = util.locate(rows, view.rows[view.plot.start].t);
    const end = util.locate(rows, view.rows.at(-1).t);
    if (start < 0 || end < start) return;
    return {rows, index, start, end};
  }
  function inspect() {
    if (S.cursor == null && S.offset == null) {
      if (!inspectBar.hidden) resetInspect();
      return;
    }
    const sel = selection();
    if (!sel) return resetInspect();
    const {rows, index, start} = sel;
    const selected = rows[index];
    const pending = util.linkedPending(selected, S.cursor, S.cursorEnd);
    const bar = pending ? null : selected;
    if (inspectBar.hidden) detail(false);
    inspectBar.hidden = false;
    previous.disabled = !selected || index <= (S.line ? start : 0);
    next.disabled = !selected || index >= rows.length - 1;
    const change = $("inspectChange");
    $("inspectLabel").textContent = bar
      ? "选中柱 · " + (bar.closed ? "已收盘" : "未收盘")
      : pending ? "主图 · 当时未收盘" : "所选时段无数据";
    $("inspectPrice").textContent = bar ? fmt(bar.c) : "—";
    const pct = bar?.o > 0 ? 100 * (bar.c - bar.o) / bar.o : NaN;
    change.className = pct > 0 ? "up" : pct < 0 ? "down" : "flat";
    change.textContent = Number.isFinite(pct)
      ? (pct > 0 ? "+" : pct < 0 ? "−" : "") +
        (pct !== 0 && Math.abs(pct) < 0.005 ? "<0.01" : Math.abs(pct).toFixed(2)) + "%"
      : "";
  }
  function step(delta) {
    if (dialog.open || S.pen || document.hidden) return;
    const view = selection();
    if (!view || view.index < 0) return;
    const {rows, index, start, end} = view;
    const target = index + delta, bar = rows[target];
    if (!bar || (S.line && target < start)) return;
    cancelJump();
    // Shift the chart only at its edges. Do not resume live mode implicitly.
    if (target < start || target > end) {
      const edge = target < start ? target + chartSize() - 1 : target;
      S.offset = rows[Math.min(edge, rows.length - 1)].t;
      S.cursor = bar.t;
      S.cursorEnd = bar.end;
      render();
    } else {
      locate(bar.t, bar.end);
    }
  }
  previous.onclick = () => step(-1);
  next.onclick = () => step(1);
  $("resumeBars").onclick = () => {
    if (!S.locked && !S.blind && !inspectBar.hidden) latest();
  };
  function reveal() {
    const tab = frames.querySelector(".on");
    if (!tab) return;
    const a = tab.getBoundingClientRect(), b = frames.getBoundingClientRect();
    if (a.left < b.left || a.right > b.right)
      frames.scrollLeft += (a.left + a.right - b.left - b.right) / 2;
  }
  new ResizeObserver(reveal).observe(frames);
  function decorate(parent) {
    if (parent === $("nav")) {
      for (const b of parent.children) icon(b, b.textContent);
      sync();
    } else if (parent === frames) {
      const asset = S.current.provider === "binance" ? S.current.id.slice(0, -4) : "";
      detail(false);
      $("asset").dataset.asset = asset.slice(0,4);
      $("asset").hidden = !asset;
      $("analysisFor").textContent = S.current.code + "  /  " +
        (S.blind ? "盲盘回放" : S.line ? "分时" : choices[S.frames[0]]);
      requestAnimationFrame(reveal);
    } else if (parent === $("ribbon")) {
      tools(false);
      extra.replaceChildren();
      const primary = ["解读","多周期共振","画线","指标","切换沪深"];
      for (const b of [...parent.children]) {
        const name = b.textContent;
        if (!primary.includes(name) && !["共振雷达","最新"].includes(name))
          extra.append(b);
        else {
          if (!primary.includes(name)) b.classList.add("secondaryTool");
          icon(b, name);
        }
      }
      fitTools();
    }
  }
  for (const [id, key] of Object.entries({
    showWatch:"自选栏", showRead:"解读栏", moreTools:"更多", localImport:"导入",
  })) icon($(id), key);
  icon(document.querySelector("#reading h2"), "解读");
  sync();
  return {
    decorate, barInfo, inspect, resetInspect, step, panTo, pendingJump, cancelJump,
    preparePanes, beginDrag, tracing, endDrag,
  };
})();
