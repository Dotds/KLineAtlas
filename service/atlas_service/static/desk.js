"use strict";
const $ = (id) => document.getElementById(id),
  main = document.querySelector("main"),
  dialog = $("panel"),
  util = Workbench;
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const fmt = (n) =>
  n == null
    ? "—"
    : Number(n).toLocaleString("en-US", {
        maximumFractionDigits: Math.abs(n) >= 1 ? 4 : 8,
      });
const time = (t) => new Date(t).toLocaleString("zh-CN", { hour12: false });
const query = (p) => new URLSearchParams(p).toString();
const S = {
  me: null,
  groups: [],
  selected: "all",
  version: 0,
  rev: 0,
  epoch: 0,
  panes: [],
  frames: ["15m"],
  manual: true,
  auto: true,
  locked: false,
  params: { ...util.defaults },
  zoom: 65,
  undo: [],
  shapes: [],
  cursor: null,
  current: null,
  scan: 0,
  blind: null,
  results: [],
  focus: null,
};
const mobile = () => matchMedia("(max-width:760px)").matches;
const all = () => [
  ...new Map(S.groups.flatMap((g) => g.items).map((x) => [x.id, x])).values(),
];
const selected = () => S.groups.find((g) => g.id === S.selected);
const api = async (
  path,
  body,
  method = body === undefined ? "GET" : "POST",
  headers = {},
) => {
  if (S.locked) throw new DOMException("locked", "AbortError");
  const response = await window.atlasApi(
    method,
    "/api/v1/" + path,
    body,
    headers,
  );
  const data = response.status === 204 ? {} : await response.json();
  if (S.locked) throw new DOMException("locked", "AbortError");
  if (!response.ok)
    throw Object.assign(Error(data.message || "暂时无法加载"), {
      status: response.status,
      code: data.code,
    });
  return data;
};
const rev = (n) => ({ "If-Match": '"' + n + '"' });
let timer,
  modalID = 0,
  dirty = false,
  changing = false,
  capstamp = "";
function tip(message) {
  if (S.locked) return;
  if (dialog.open) {
    let w = $("warning");
    if (!w) {
      w = document.createElement("div");
      w.id = "warning";
      w.className = "warning";
      $("foot").prepend(w);
    }
    w.textContent = message;
    return;
  }
  $("toast").textContent = message;
  $("toast").hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => {
    if ($("toast")) $("toast").hidden = true;
  }, 2500);
}
async function guard(fn) {
  try {
    await fn();
  } catch (e) {
    if (e.name !== "AbortError") tip(e.message || "请检查连接后重试");
  }
}
function click(id, fn) {
  $(id).onclick = (e) => guard(() => fn(e));
}
function btn(label, fn, style = "") {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  b.className = style;
  b.onclick = () =>
    guard(async () => {
      b.disabled = true;
      try {
        await fn();
      } finally {
        b.disabled = false;
      }
    });
  return b;
}
function buttons(parent, spec) {
  parent.replaceChildren(...spec.filter(Boolean).map((x) => btn(...x)));
}
function closePanel() {
  dialog.close();
  modalID++;
  dirty = false;
}
function panel(title, html, actions = []) {
  if (S.locked) return;
  modalID++;
  dirty = false;
  $("heading").textContent = title;
  $("content").innerHTML = html;
  buttons($("foot"), actions);
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  return modalID;
}
click("close", closePanel);
dialog.addEventListener("cancel", () => {
  modalID++;
  dirty = false;
});
dialog.addEventListener("input", (e) => {
  if (!e.target.closest("#reviewScreen, #radarScreen")) dirty = true;
});
window.addEventListener("beforeunload", (e) => {
  if ((dirty || changing) && !S.locked) {
    e.preventDefault();
    e.returnValue = "";
  }
});
window.addEventListener("atlas-lock", () => {
  disconnect();
  S.locked = true;
  S.scan++;
  S.epoch++;
  dirty = false;
  changing = false;
  dialog.close();
  for (const k of Object.keys(S))
    if (!["locked", "epoch", "scan"].includes(k)) delete S[k];
});
function download(data, name) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
function groupProgress(ids, label) {
  for (const g of S.groups) if (ids.has(g.id)) g.progress = label;
  for (const o of $("group").options) {
    const g = S.groups.find((x) => x.id === o.value);
    if (g) o.textContent = g.name + " · " + (g.progress || "已保存");
  }
  document.querySelectorAll("[data-group-status]").forEach((el) => {
    if (ids.has(el.dataset.groupStatus)) el.textContent = label;
  });
}
function groupOptions(withAll = true) {
  return (
    (withAll ? '<option value="all">全部自选</option>' : "") +
    S.groups
      .map(
        (g) => '<option value="' + esc(g.id) + '">' + esc(g.name) + "</option>",
      )
      .join("")
  );
}
function visibleStocks() {
  return [
    ...$("items").querySelectorAll("button[data-instrument]:not([hidden])"),
  ];
}
function filterList() {
  const term = $("filter").value;
  $("clearFilter").hidden = !term;
  for (const b of $("items").querySelectorAll("[data-instrument]"))
    b.hidden = !util.matchItem(
      {
        code: b.querySelector("strong").textContent,
        name: b.querySelector("small").textContent,
      },
      term,
    );
  $("noMatch").hidden =
    !term.trim() ||
    !!visibleStocks().length ||
    !$("items").querySelector("button");
  document.dispatchEvent(new Event("atlas-list"));
}
$("filter").oninput = filterList;
click("clearFilter", () => {
  $("filter").value = "";
  filterList();
  $("filter").focus();
});
document.addEventListener("keydown", (e) => {
  if (
    !["ArrowUp", "ArrowDown"].includes(e.key) ||
    e.altKey ||
    e.ctrlKey ||
    e.metaKey ||
    e.shiftKey ||
    e.defaultPrevented ||
    e.isComposing ||
    S.locked ||
    S.blind ||
    S.pen ||
    dialog.open ||
    e.target.matches("input,select,textarea,[contenteditable]")
  )
    return;
  const byId = new Map(
    all()
      .filter((x) => x.available)
      .map((x) => [x.id, x]),
  );
  const items = visibleStocks()
    .map((b) => byId.get(b.dataset.instrument))
    .filter(Boolean);
  if (!items.length) return;
  e.preventDefault();
  if (e.repeat) return;
  const i = items.findIndex((x) => x.id === S.current?.id);
  const index =
    e.key === "ArrowDown"
      ? (i + 1) % items.length
      : (i <= 0 ? items.length : i) - 1;
  if (items[index].id === S.current?.id) return;
  guard(async () => {
    await openSymbol(items[index], S.frames, S.line);
    if (!S.locked && !S.blind)
      $("items").querySelector(".on")?.scrollIntoView({ block: "nearest" });
  });
});
function renderList() {
  const curr = selected();
  if (!curr) S.selected = "all";
  $("group").innerHTML = groupOptions();
  $("group").value = S.selected;
  groupProgress(new Set(), "");
  $("items").replaceChildren();
  for (const item of curr?.items ?? all()) {
    const b = btn(
      "",
      () => (item.available ? openSymbol(item) : batch(item.id)),
      "stock" + (item.id === S.current?.id ? " on" : ""),
    );
    b.innerHTML =
      "<span><strong>" +
      esc(item.code) +
      "</strong><small>" +
      esc(item.available ? item.name : "暂无权限") +
      "</small></span><span>" +
      esc(
        item.kind === "perpetual" ? "永续" : item.market?.toUpperCase() || "—",
      ) +
      "<small>" +
      esc(item.quote_ccy) +
      "</small></span>";
    b.dataset.instrument = item.id;
    let press;
    b.onpointerdown = (e) => {
      if (e.pointerType === "touch")
        press = setTimeout(() => batch(item.id), 620);
    };
    b.onpointercancel =
      b.onpointerup =
      b.onpointermove =
        () => clearTimeout(press);
    $("items").append(b);
  }
  if (!$("items").children.length)
    $("items").innerHTML =
      '<p class="card">还没有自选<br>点击「添加」搜索品种</p>';
  filterList();
}
async function refresh() {
  const data = await api("me/watchlists");
  if (data.revision < S.rev) return;
  S.rev = data.revision;
  S.groups = data.groups;
  S.version = data.authz_version;
  renderList();
  $("sync").textContent = "已同步 · " + data.total + " 只";
}
function wipe() {
  RadarUI.reset();
  ConfluenceUI.reset();
  S.cursorEnd = null;
  disconnect();
  S.epoch++;
  S.scan++;
  S.current = null;
  S.quote = null;
  S.pen = null;
  S.offset = null;
  S.cursor = null;
  S.blind = null;
  S.results = [];
  S.undo = [];
  S.shapes = [];
  S.panes = [];
  $("filter").value = "";
  $("active").hidden = true;
  $("empty").hidden = false;
  $("plots").replaceChildren();
  $("evidence").textContent = "选择品种查看走势与结构依据";
  for (const id of ["symbol", "price", "origin", "info"])
    $(id).textContent = "";
  main.classList.remove("full");
  if (S.me && !S.locked) nav();
}
async function sync() {
  if (
    S.locked ||
    document.hidden ||
    !S.me ||
    S.polling ||
    S.me.role === "auditor"
  )
    return;
  S.polling = true;
  try {
    const cap = await api("me/capabilities");
    const stamp = JSON.stringify(cap);
    if (capstamp && stamp !== capstamp) {
      wipe();
      closePanel();
      S.groups = [];
      renderList();
      tip("权限已更新，已清空受限视图");
      await refresh();
    }
    capstamp = stamp;
    if (!S.blind) {
      const c = await api("me/changes?since=" + S.rev);
      if (c.refresh && !changing) {
        if ($("radarScreen")) RadarUI.changed();
        if (dialog.open) {
          $("sync").textContent = "其他设备已更改";
          if (!$("warning")) tip("其他设备已更改，保存前请核对");
        } else await refresh();
      }
    }
  } catch {
    if (!S.locked) {
      wipe();
      closePanel();
      S.groups = [];
      renderList();
      capstamp = "retry";
      $("sync").textContent = "连接中断，等待核对";
    }
  } finally {
    S.polling = false;
  }
}
async function saveGroup(
  body,
  path = "/batch",
  method = "POST",
  id = crypto.randomUUID(),
) {
  if (changing) return;
  changing = true;
  const involved = new Set([
    ...(body.list_ids || []),
    body.source_id,
    body.list_id,
    path.split("/")[1],
  ]);
  if (body.op === "remove_everywhere")
    for (const g of S.groups)
      if (g.items.some((x) => body.instrument_ids.includes(x.id)))
        involved.add(g.id);
  groupProgress(involved, "保存中");
  $("sync").textContent = "保存中…";
  try {
    await api("me/watchlists" + path, body, method, {
      ...rev(S.rev),
      "Idempotency-Key": id,
    });
    await refresh();
    closePanel();
    if (S.current)
      $("star").textContent = all().some((x) => x.id === S.current.id)
        ? "已收藏"
        : "收藏";
    tip("自选已保存");
  } catch (e) {
    if (S.locked) return;
    groupProgress(involved, e.status ? "未保存" : "待重试");
    $("sync").textContent = "尚未保存";
    if (e.status === 412) {
      const before = selected()?.name || "全部自选";
      await refresh();
      panel(
        "其他设备已更改",
        "<h3>本次修改</h3><p>" +
          esc(before) +
          " · " +
          esc(body.name || body.op || "移除分组") +
          "</p><h3>服务器当前分组</h3><p>" +
          S.groups
            .map((g) => esc(g.name) + " · " + g.items.length)
            .join(" / ") +
          "</p>",
        [
          ["保留现状", closePanel],
          [
            "重新编辑",
            () => (body.op === "add" ? addPanel() : manageGroups()),
            "primary",
          ],
        ],
      );
    } else if (!e.status) {
      dirty = true;
      $("foot").append(
        btn("重试本次保存", () => saveGroup(body, path, method, id), "primary"),
      );
      throw Error("连接失败，离开将丢失未保存的修改");
    } else throw e;
  } finally {
    changing = false;
  }
}
function pick(name) {
  return [...dialog.querySelectorAll('input[name="' + name + '"]:checked')].map(
    (x) => x.value,
  );
}
function destinations(exclude = null) {
  const groups = S.groups.filter((g) => g.id !== exclude);
  return (
    '<div class="row wrap">' +
    groups
      .map(
        (g) =>
          '<label><input name="dest" type="checkbox" value="' +
          esc(g.id) +
          '" ' +
          ((selected() || S.groups.find((x) => x.default)).id === g.id
            ? "checked"
            : "") +
          ">" +
          esc(g.name) +
          "</label>",
      )
      .join("") +
    "</div>"
  );
}
function shift(seq, i, j) {
  let out = seq.map((x) => x.id);
  out.splice(j, 0, ...out.splice(i, 1));
  return out;
}
function sortable(parent, seq, make, order) {
  let start;
  seq.forEach((item, i) => {
    let el = document.createElement("div");
    el.className = "cell";
    el.draggable = true;
    el.ondragstart = () => (start = i);
    el.ondragover = (e) => e.preventDefault();
    el.ondrop = (e) => {
      e.preventDefault();
      if (start != null && i !== start)
        guard(() => order(shift(seq, start, i)));
    };
    make(el, item, i);
    if (i > 0) el.append(btn("↑", () => order(shift(seq, i, i - 1))));
    if (i < seq.length - 1)
      el.append(btn("↓", () => order(shift(seq, i, i + 1))));
    parent.append(el);
  });
}
function manageGroups() {
  panel(
    "管理分组",
    '<div class="row"><input id="name" maxlength="20" placeholder="新分组名称"><button class="primary" id="create">创建</button></div><p>拖动或用箭头调整顺序</p><div id="sort"></div>',
  );
  click("create", () => saveGroup({ name: $("name").value }, ""));
  sortable(
    $("sort"),
    S.groups,
    (el, g) => {
      const name = document.createElement("b");
      name.className = "grow";
      name.textContent = g.name;
      const badge = document.createElement("small");
      badge.dataset.groupStatus = g.id;
      badge.textContent = g.progress || "已保存";
      el.append(name, badge);
      if (!g.default)
        el.append(
          btn("改名", () => {
            const name = prompt("分组名称", g.name);
            if (name) return saveGroup({ name }, "/" + g.id, "PATCH");
          }),
          btn("删除", async () => {
            const p = await api("me/watchlists/preview", {
              op: "remove",
              list_id: g.id,
            });
            panel(
              "删除「" + g.name + "」",
              "<p>独有品种 " +
                p.unique.length +
                " 只，关联提醒 " +
                p.alerts +
                " 条。提醒单独保留。</p><p>" +
                esc(p.unique.join("、")) +
                "</p>" +
                (p.over_limit
                  ? "<p>默认组剩余位置不足。请先腾出位置，或确认移除独有项。</p>"
                  : ""),
              [
                !p.over_limit && [
                  "只删除分组并保留独有项",
                  () =>
                    saveGroup(
                      { destination: "default" },
                      "/" + g.id + "/remove",
                    ),
                  "primary",
                ],
                [
                  "同时移除独有项",
                  () =>
                    confirm("确认移除独有项？") &&
                    saveGroup(
                      { destination: "detach" },
                      "/" + g.id + "/remove",
                    ),
                  "danger",
                ],
              ],
            );
          }),
        );
    },
    (list_ids) => saveGroup({ op: "order_lists", list_ids }),
  );
}
function batch(check) {
  const g = selected(),
    items = g?.items ?? all();
  const ids = () => pick("item");
  panel(
    "整理 · " + (g?.name || "全部自选"),
    '<div id="sort"></div><h3>目标分组</h3>' + destinations(g?.id),
    [
      [
        "导出所选",
        () => {
          const codes = items
            .filter((x) => ids().includes(x.id))
            .map((x) => x.code);
          if (!codes.length || codes.length > 50) throw Error("请选择 1–50 项");
          download({ format: "atlas-list/1", codes }, "atlas-list.json");
        },
      ],
      [
        "复制",
        () =>
          saveGroup(
            g
              ? {
                  op: "copy",
                  list_ids: pick("dest"),
                  instrument_ids: ids(),
                  source_id: g.id,
                }
              : { op: "add", list_ids: pick("dest"), instrument_ids: ids() },
          ),
      ],
      g && [
        "移动",
        () =>
          saveGroup({
            op: "move",
            list_ids: pick("dest"),
            instrument_ids: ids(),
            source_id: g.id,
          }),
      ],
      g && [
        "清空组",
        () =>
          confirm("确认清空本组？") &&
          saveGroup({ op: "clear", list_id: g.id }),
        "danger",
      ],
      [
        g ? "移出本组" : "从全部移除",
        () =>
          confirm("移除所选品种？") &&
          saveGroup(
            g
              ? { op: "detach", list_id: g.id, instrument_ids: ids() }
              : { op: "remove_everywhere", instrument_ids: ids() },
          ),
        "danger",
      ],
    ],
  );
  const make = (el, x) =>
    (el.innerHTML =
      '<label class="grow"><input type="checkbox" name="item" value="' +
      esc(x.id) +
      '" ' +
      (x.id === check ? "checked" : "") +
      ">" +
      esc(x.code) +
      " " +
      esc(x.name || "暂无权限") +
      "</label>");
  if (g)
    sortable($("sort"), items, make, (instrument_ids) =>
      saveGroup({ op: "order_items", list_id: g.id, instrument_ids }),
    );
  else
    for (const x of items) {
      let el = document.createElement("div");
      make(el, x);
      $("sort").append(el);
    }
}
function alias(code) {
  const s = code.trim().toUpperCase();
  if (["黄金", "XAU/USD", "XAUUSD", "GOLD/USD"].includes(s)) return "XAUUSDT";
  if (s.endsWith(".US")) return s.slice(0, -3) + "USDT";
  if (/^[0-9]+\.HK$/.test(s)) return s.split(".")[0].padStart(5, "0");
  return s.replace(/\.(P|SH|SZ)$/, "").replace("/USDT", "USDT");
}
function addPanel() {
  const modal = panel(
    "添加品种",
    '<div class="row"><input id="find" placeholder="代码、名称或粘贴多项"><button id="findBtn" class="primary">查找</button></div><label>导入本人代码<input type="file" id="file" accept=".json"></label><h3>添加到</h3>' +
      destinations() +
      '<div id="found"></div>',
    [
      [
        "预览添加",
        async () => {
          const body = {
            op: "add",
            list_ids: pick("dest"),
            instrument_ids: pick("add"),
          };
          if (!body.instrument_ids.length || !body.list_ids.length)
            throw Error("请勾选品种与目标组");
          const r = await api("me/watchlists/preview", body);
          if (modal !== modalID) return;
          panel(
            "核对本次添加",
            "<p>新增 " +
              r.added_distinct +
              " 只 · 新增关联 " +
              r.added_links +
              " · 已有 " +
              r.unchanged_links +
              " · 不可添加 " +
              (r.invalid.length + unmatched) +
              "</p><p>" +
              esc(
                r.valid.map((id) => found.get(id)?.native_symbol).join("、"),
              ) +
              "</p><p>只提交本人确认的有效品种。" +
              (r.over_limit ? "超过容量，请减少数量。" : "") +
              "</p>",
            [
              ["返回选择", addPanel],
              !r.over_limit &&
                r.valid.length && [
                  "确认添加",
                  () => saveGroup({ ...body, instrument_ids: r.valid }),
                  "primary",
                ],
            ],
          );
        },
        "primary",
      ],
    ],
  );
  let found = new Map(),
    unmatched = 0,
    seq = 0;
  async function search() {
    const run = ++seq;
    const raw = $("find")
      .value.trim()
      .split(/[\s,，]+/);
    if (raw.length > 50) throw Error("单批最多 50 项");
    const entries = new Map();
    let missed = 0;
    for (const s of new Set(raw)) {
      const a = alias(s),
        { items } = await api("instruments?" + query({ q: a, limit: 100 }));
      if (modal !== modalID || run !== seq) return;
      const filtered =
        raw.length === 1
          ? items
          : items.filter(
              (x) => x.native_symbol === a || x.native_symbol === a + "USDT",
            );
      if (!filtered.length) missed++;
      filtered.forEach((x) => entries.set(x.id, { ...x, input: s }));
    }
    unmatched = missed;
    found = entries;
    $("found").innerHTML =
      "<p>仅列出获准品种。" +
      (missed ? missed + " 项当前不可添加。" : "") +
      "旧代码映射须手动勾选。</p>";
    for (const x of entries.values()) {
      const row = document.createElement("div");
      row.className = "cell";
      row.innerHTML =
        '<label><input type="checkbox" name="add" value="' +
        esc(x.id) +
        '"><span>' +
        esc(
          x.input && x.input.toUpperCase() !== x.native_symbol
            ? x.input + " → "
            : "",
        ) +
        esc(x.native_symbol) +
        (x.kind === "perpetual" ? " 永续" : " 正股") +
        "<small>" +
        esc(
          x.name + " · " + x.provider + " / " + x.market + " · " + x.quote_ccy,
        ) +
        "</small></span></label>";
      row.append(
        btn("看图", () => {
          closePanel();
          return openSymbol({
            ...x,
            code: x.native_symbol,
            step: x.tick,
            available: true,
          });
        }),
      );
      $("found").append(row);
    }
  }
  click("findBtn", search);
  $("find").onkeydown = (e) => {
    if (e.key === "Enter") guard(search);
  };
  $("file").onchange = () =>
    guard(async () => {
      const file = $("file").files[0];
      if (!file) return;
      if (file.size > 65536) throw Error("最多 64 KB");
      $("find").value = util.exchange(await file.text()).join(" ");
      await search();
    });
  return search();
}

let lastNotification = Date.now(),
  pricing = false;
async function notifyInbox() {
  if (
    S.locked ||
    document.hidden ||
    S.blind ||
    dialog.open ||
    !S.me ||
    S.me.role === "auditor"
  )
    return;
  const epoch = S.epoch;
  const data = await api("me/inbox?summary=1");
  if (epoch !== S.epoch || S.blind || dialog.open) return;
  if (data.last > lastNotification) {
    lastNotification = data.last;
    tip("收到新的行情提醒，请查看收件箱");
  }
  const button = [...$("nav").children].find((b) => b.textContent === "提醒");
  if (button) button.classList.toggle("unread", data.unread > 0);
}
async function quoteList() {
  if (
    pricing ||
    S.locked ||
    document.hidden ||
    S.blind ||
    !$("watch").clientHeight
  )
    return;
  const epoch = S.epoch,
    version = S.version;
  const view = $("watch").getBoundingClientRect();
  const rows = [...$("items").children]
    .filter(
      (b) =>
        !b.hidden &&
        b.dataset.instrument &&
        b.getBoundingClientRect().top < view.bottom &&
        b.getBoundingClientRect().bottom > view.top,
    )
    .slice(0, 12);
  pricing = true;
  const next = async () => {
    while (rows.length && epoch === S.epoch && !S.blind) {
      const b = rows.shift(),
        id = b.dataset.instrument,
        item = all().find((x) => x.id === id);
      if (!item?.actions?.includes("quote")) continue;
      const cell = b.lastElementChild;
      try {
        const data = await api("quotes?" + query({ instrument_id: id }));
        if (
          !b.isConnected ||
          epoch !== S.epoch ||
          S.blind ||
          version !== data.authz_version
        )
          return;
        const q = data.quotes[id];
        cell.innerHTML =
          "<b>" +
          fmt(q.price) +
          "</b><small>" +
          esc(qualities[q.quality] || "待核实") +
          " " +
          esc(new Date(q.t).toLocaleTimeString("zh-CN", { hour12: false })) +
          "</small>";
      } catch {
        if (b.isConnected) cell.textContent = "—";
      }
    }
  };
  try {
    await Promise.all([next(), next()]);
  } finally {
    pricing = false;
  }
}
