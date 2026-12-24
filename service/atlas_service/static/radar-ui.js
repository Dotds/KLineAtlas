/* Session-only, foreground watchlist scan. Uses the existing authorized API. */
"use strict";
const RadarUI = (() => {
  const R = AtlasRadar,
    C = AtlasConfluence,
    interval = C.spans["15m"];
  const money = (n) => n.toLocaleString("en-US", { maximumFractionDigits: 12 });
  const range = (z) =>
    money(z.low) + (z.low === z.high ? "" : " – " + money(z.high));
  const distance = (z, p) => (C.distance(z, p) / p) * 100;
  const frames = (z) =>
    z ? z.members.map((m) => choices[m.frame]).join(" + ") : "无";
  const side = (z) => (z.side === "l" ? "支撑" : "压力");
  const clock = (t) => axisTime(t).slice(5);
  const distText = (d) =>
    d === 0 ? "区间内" : d < 0.01 ? "<0.01%" : d.toFixed(2) + "%";
  let active;
  function valid(s) {
    return (
      s === active &&
      !!s &&
      dialog.open &&
      !!$("radarScreen") &&
      !document.hidden &&
      !S.blind &&
      !S.locked &&
      S.epoch === s.epoch &&
      S.version === s.version &&
      S.rev === s.rev
    );
  }
  function stop(s) {
    clearTimeout(s.timer);
    s.run++;
    s.busy = false;
    s.auto = false;
    s.baseline.clear();
  }
  function reset() {
    if (active) stop(active);
    active = null;
    if ($("radarScreen")) {
      if (dialog.open) closePanel();
      $("content").replaceChildren();
      $("foot").replaceChildren();
    }
  }
  dialog.addEventListener("close", () => {
    if (!dialog.open) reset();
  });
  window.addEventListener("atlas-lock", reset);
  window.addEventListener("pagehide", reset);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) reset();
  });
  function changed() {
    if (!active) return;
    reset();
    tip("自选已变化，请刷新分组后重新扫描");
  }
  function scope(s) {
    const group = S.groups.find((g) => g.id === s.group);
    const items = s.group === "all" ? all() : group?.items || [];
    return [...new Map(items.map((i) => [i.id, i])).values()];
  }
  function open(group = S.selected) {
    if (
      S.locked ||
      S.blind ||
      !S.me ||
      S.me.role === "auditor" ||
      document.hidden
    )
      return;
    reset();
    const s = (active = {
      group,
      epoch: S.epoch,
      version: S.version,
      rev: S.rev,
      rows: [],
      log: [],
      baseline: new Map(),
      pending: new Set(),
      run: 0,
      filter: "all",
      expanded: new Set(),
    });
    panel(
      "自选共振雷达",
      '<div id="radarScreen">' +
        '<div class="rd-inputs"><label>分组<select id="rdGroup">' +
        groupOptions() +
        "</select></label>" +
        '<label>对比<select id="rdWindow" aria-label="比较窗口"><option value="1">前 1 根</option><option value="4" selected>前 4 根</option><option value="16">前 16 根</option></select></label></div>' +
        '<div class="rd-caption">以 15 分钟收盘为准 · 核对 15 分、1 时、4 时</div>' +
        '<div class="rd-counts" id="rdStats"></div><progress id="rdBar" max="1" value="0" aria-label="扫描进度"></progress>' +
        '<div id="rdStatus" role="status"></div><div id="rdFilters"></div>' +
        '<div id="rdUpdates" aria-live="polite"></div><div id="rdList"></div>' +
        '<details class="cf-explain"><summary>如何对照和跟踪</summary><p>对照最近完整的 15 分钟柱与选定根数之前的收盘。休市时段不计入根数。只比较两端，期间短暂的变化可能看不到。距离取收盘价到最近区域边缘的比例。</p>' +
        "<p>同一侧、同一报价保留原有触点并增加一个周期才算增强。组成区域变化会标为来源更换。未通过核对的品种不会被判定为解除。</p>" +
        "<p>开启跟踪会重新核对基线。每逢 15 分钟收盘后再查一次，面板内只提示有通知权限的品种。缺数据时等待下次有效结果。关闭面板、进入后台或离开雷达即停止。价格提醒须另行保存。</p></details></div>",
    );
    $("rdGroup").value = s.group;
    $("rdGroup").onchange = $("rdWindow").onchange = () => {
      stop(s);
      s.group = $("rdGroup").value;
      s.rows = [];
      s.log = [];
      s.expanded.clear();
      s.pending.clear();
      s.message = "";
      draw(s);
      actions(s);
    };
    draw(s);
    actions(s);
  }
  function actions(s) {
    if (!valid(s)) return;
    buttons($("foot"), [
      ["返回看盘", reset],
      s.auto || s.busy
        ? [
            "停止" + (s.auto ? "跟踪" : "扫描"),
            () => {
              stop(s);
              s.message = "已停止 · 保留本次已核对结果";
              draw(s);
              actions(s);
            },
            "cf-secondary",
          ]
        : ["开启跟踪", () => scan(s, true), "cf-secondary"],
      !s.busy && [
        s.rows.length ? "重新扫描" : "扫描自选",
        () => scan(s, s.auto),
        "primary",
      ],
    ]);
  }
  function authorize(s, data) {
    if (data.authz_version !== s.version) {
      wipe();
      guard(sync);
      throw new DOMException("changed", "AbortError");
    }
  }
  async function inspect(s, item, cut, lookback, alive) {
    if (!R.allowed(item)) return { item, error: "无历史或分析权限" };
    // Only previously failed contracts bypass completed history requests.
    const headers = s.pending.has(item.id) ? { "Cache-Control": "no-cache" } : {};
    // One instrument at a time, with at most three simultaneous history reads.
    const results = await Promise.allSettled(
      C.frames.map(async (frame) => {
        const args = { instrument_id: item.id, frame };
        if (item.provider === "binance") args.before = C.boundary(frame, cut);
        let data;
        try {
          data = await api("bars?" + query(args), undefined, "GET", headers);
        } catch (error) {
          // Do not wait for other frames or mask a denial behind a network error.
          if (alive() && [401, 403].includes(error?.status)) {
            wipe();
            guard(sync);
          }
          throw error;
        }
        if (!alive()) throw new DOMException("changed", "AbortError");
        authorize(s, data);
        return data;
      }),
    );
    if (!alive()) return;
    for (const [i, res] of results.entries())
      if (res.status === "rejected")
        return { item, error: choices[C.frames[i]] + " · 行情暂不可用" };
    try {
      const pack = Object.fromEntries(
        results.map((r, i) => [C.frames[i], r.value]),
      );
      const sample = R.snapshot(item, pack, cut, lookback);
      if (s.auto && R.allowed(item, "notify")) {
        const next = R.advance(s.baseline.get(item.id), sample);
        if (next.pending) return { item, error: "收盘时间回退" };
        s.baseline.set(item.id, next.last);
        if (next.notify) {
          const summary = [
            ...new Set(next.delta.map((z) => side(z) + R.labels[z.kind])),
          ].join("、");
          s.log.unshift({
            code: item.code,
            from: next.from,
            to: sample.now.end,
            summary,
          });
          s.log.length = Math.min(30, s.log.length);
        }
      }
      return { item, ...sample };
    } catch (e) {
      return { item, error: e.message || "无法核对" };
    }
  }
  async function scan(s, auto = false) {
    if (!valid(s) || s.busy) return;
    const items = scope(s);
    if (!items.length || items.length > 100)
      return tip("请选择含 1 至 100 个品种的分组");
    if (auto && !items.some((i) => R.allowed(i, "notify")))
      return tip("当前分组没有可跟踪的品种");
    clearTimeout(s.timer);
    const run = ++s.run,
      alive = () => valid(s) && s.run === run;
    const cut = Date.now(),
      lookback = +$("rdWindow").value;
    s.rows = [];
    s.busy = true;
    s.auto = auto;
    s.message = "";
    if (!auto) s.log = [];
    actions(s);
    draw(s);
    try {
      const check = await api("me/changes?since=" + s.rev);
      if (!alive()) return;
      if (check.refresh) {
        changed();
        guard(refresh);
        return;
      }
      for (const item of items) {
        if (!alive()) return;
        const row = await inspect(s, item, cut, lookback, alive);
        if (!alive()) return;
        if (item.provider === "binance" && R.allowed(item)) {
          if (row.error) s.pending.add(item.id);
          else s.pending.delete(item.id);
        }
        s.rows.push(row);
        stats(s, items.length);
        // Avoid shifting actionable rows while the group is loading.
        if (items.length > 1) await new Promise((r) => setTimeout(r, 90));
      }
      if (!alive()) return;
      const verify = await api("me/changes?since=" + s.rev);
      if (!alive()) return;
      if (verify.refresh) {
        changed();
        guard(refresh);
        return;
      }
      s.busy = false;
      s.message = (s.auto ? "跟踪中 · " : "已完成 · ") + clock(cut) + " 核对";
      if (s.auto) {
        const boundary = C.boundary("15m", cut) + interval + 8000;
        s.message += " · 下次 " + clock(boundary);
        s.timer = setTimeout(
          () => {
            if (alive()) guard(() => scan(s, true));
          },
          Math.max(1000, boundary - Date.now()),
        );
      }
      draw(s);
      actions(s);
    } catch (e) {
      if (alive()) {
        reset();
        tip("未能核对自选，请稍后重新扫描");
      }
    }
  }
  function stats(s, count) {
    const ok = s.rows.filter((r) => r.now),
      changed = ok.filter((r) => r.delta.length).length;
    $("rdStats").innerHTML = [
      ["有变化", changed],
      ["有共振", ok.filter((r) => r.now.all.length).length],
      ["待核", s.rows.length - ok.length],
    ]
      .map(([k, v]) => "<div><span>" + k + "</span><b>" + v + "</b></div>")
      .join("");
    $("rdBar").max = count || 1;
    $("rdBar").value = s.rows.length;
    $("rdStatus").textContent =
      (s.busy ? "正在核对" : s.message || "就绪") +
      " · " +
      s.rows.length +
      " / " +
      count;
  }
  const filters = {
    all: ["全部", () => true],
    changed: ["有变化", (r) => r.delta?.length],
    triple: ["三周期", (r) => r.near],
    near: ["距 ≤ 1%", (r) => r.min <= 1],
    pending: ["待核", (r) => r.error],
  };
  function draw(s) {
    if (!valid(s)) return;
    const n = scope(s).length;
    stats(s, n);
    const list = $("rdList");
    list.replaceChildren();
    buttons(
      $("rdFilters"),
      Object.entries(filters).map(([k, [label]]) => [
        label,
        () => {
          s.filter = k;
          draw(s);
        },
        s.filter === k ? "on" : "",
      ]),
    );
    $("rdUpdates").innerHTML = s.log.length
      ? "<details open><summary>跟踪变化 · 最近 " +
        s.log.length +
        " 条</summary>" +
        s.log
          .map(
            (r) =>
              "<p><b>" +
              esc(r.code) +
              "</b> " +
              esc(r.summary) +
              "<br><small>" +
              clock(r.from) +
              " → " +
              clock(r.to) +
              "</small></p>",
          )
          .join("") +
        "</details>"
      : "";
    if (s.busy || !s.rows.length) {
      const msg = document.createElement("p");
      msg.className = "rd-empty";
      msg.textContent = s.busy
        ? "正在逐个核对，完成后按距离排列"
        : !n
          ? "分组里还没有品种"
          : n > 100
            ? "请选择不超过 100 个品种的分组"
            : "选好分组后点「扫描自选」查看变化。开启跟踪仅在当前面板前台生效。";
      list.append(msg);
      return;
    }
    const rows = s.rows
      .map((r) =>
        r.now ? { ...r, ...R.focus(r.now, s.filter === "triple") } : r,
      )
      .filter(filters[s.filter][1])
      .sort(
        (a, b) =>
          Number(!!a.error) - Number(!!b.error) ||
          a.min - b.min ||
          String(a.item.code).localeCompare(String(b.item.code)),
      );
    if (!rows.length)
      list.innerHTML = '<p class="rd-empty">当前条件没有匹配品种</p>';
    for (const r of rows) list.append(card(s, r));
  }
  function card(s, r) {
    const { item, now, then, delta } = r;
    const el = document.createElement("details");
    el.className = "rd-row";
    const header = document.createElement("summary");
    const title = item.available ? item.code : "不可用品种";
    const near = r.near;
    const status = r.error
      ? "待核"
      : delta.length
        ? delta.length + " 段变化"
        : near
          ? "无变化"
          : "无共振";
    header.innerHTML =
      '<div class="rd-pair"><b>' +
      esc(title) +
      '</b><small class="' +
      (delta?.length ? "rd-delta" : "") +
      '">' +
      status +
      "</small></div>" +
      '<div class="rd-pair"><span class="' +
      (near ? "cf-" + near.side : "") +
      '">' +
      (r.error
        ? esc(r.error)
        : near
          ? near.members.length + "周期" + side(near) + " · " + range(near)
          : "暂无重合区域") +
      "</span><strong>" +
      (near ? esc(distText(r.min)) : "") +
      "</strong></div>";
    el.append(header);
    const body = document.createElement("div");
    body.className = "rd-body";
    el.append(body);
    if (now) {
      const t = document.createElement("small");
      t.textContent =
        clock(then.end) +
        " → " +
        clock(now.end) +
        " · 收盘 " +
        money(now.price) +
        " " +
        item.quote_ccy;
      body.append(t);
      if (delta.length) {
        const block = document.createElement("div");
        block.className = "rd-diff";
        for (const z of delta) {
          const l = document.createElement("div");
          l.innerHTML =
            "<b>" +
            side(z) +
            R.labels[z.kind] +
            "</b> " +
            range(z) +
            "<small>" +
            frames(z.before) +
            " → " +
            frames(z.after) +
            "</small>";
          if (z.kind === "replace") {
            const detail = document.createElement("details");
            detail.innerHTML = "<summary>对照触点</summary>";
            for (const [label, part] of [
              ["前", z.before],
              ["现", z.after],
            ]) {
              for (const m of part.members) {
                const note = document.createElement("small");
                note.textContent =
                  label +
                  " · " +
                  choices[m.frame] +
                  " · " +
                  m.touches.map((t) => clock(t.t)).join(" / ");
                detail.append(note);
              }
            }
            l.append(detail);
          }
          block.append(l);
        }
        body.append(block);
      } else if (!r.error)
        body.append(document.createTextNode("两次收盘间没有共振变化"));
      for (const z of r.levels) {
        const line = document.createElement("div");
        line.className = "rd-level";
        line.innerHTML =
          '<span class="cf-' +
          z.side +
          '">' +
          side(z) +
          " " +
          range(z) +
          "<small>" +
          frames(z) +
          " · " +
          esc(distText(distance(z, now.price))) +
          "</small></span>";
        if (R.allowed(item, "quote", "notify", "store"))
          line.append(
            btn("设" + side(z) + "提醒", () => draft(s, r, z), "cf-secondary"),
          );
        body.append(line);
      }
    }
    if (now && SubscriptionUI.allowed(item))
      body.append(
        btn(
          "订阅共振",
          () =>
            present(s, {
              id: item.id,
              mode: "confluence",
              frame: "15m",
              label: title,
            }),
          "cf-secondary",
        ),
      );
    if (item.available)
      body.append(
        btn(
          "查看 K 线",
          () => {
            if (valid(s)) {
              reset();
              return openSymbol(item, ["15m"]);
            }
          },
          "rd-go",
        ),
      );
    el.open = s.expanded.has(item.id);
    el.ontoggle = () => {
      if (el.isConnected)
        el.open ? s.expanded.add(item.id) : s.expanded.delete(item.id);
    };
    return el;
  }
  async function draft(s, r, z) {
    const run = s.run,
      filter = s.filter;
    const usable = () =>
      valid(s) &&
      !s.busy &&
      s.run === run &&
      s.filter === filter &&
      s.rows.some((row) => row.now === r.now);
    if (!usable()) return;
    const item = r.item;
    let data;
    try {
      data = await api("quotes?" + query({ instrument_id: item.id }));
    } catch (e) {
      if (!usable()) return;
      if ([401, 403].includes(e.status)) {
        wipe();
        guard(sync);
        return;
      }
      throw e;
    }
    if (!usable()) return;
    authorize(s, data);
    const info = R.draft(item, r.now, z, data.quotes?.[item.id], Date.now());
    info.label = z.members.length + "周期" + side(z) + " · " + range(z);
    return present(s, info);
  }
  async function present(s, info) {
    if (!valid(s)) return;
    stop(s);
    try {
      await alertPanel(info);
    } finally {
      if (!$("radarScreen") && active === s) reset();
      else if (valid(s)) {
        s.message = "跟踪已停止";
        actions(s);
        draw(s);
      }
    }
  }
  return { open, reset, changed };
})();
