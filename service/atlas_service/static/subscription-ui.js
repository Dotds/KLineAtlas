/* Subscription drafts never create rules until the user saves the alert. */
"use strict";
const SubscriptionUI = (() => {
  const U = AtlasSubscription;
  const allowed = (item) =>
    item?.provider === "binance" &&
    item.market === "perp" &&
    AtlasRadar.allowed(item, "notify", "store");
  const fields = () =>
    '<section id="subFields" hidden><div><label>区域<select id="subSide">' +
    options(U.sides) +
    '</select></label><label>变化<select id="subChange">' +
    options(U.changes) +
    '</select></label></div><p id="subHint"></p></section>';
  function bind(items) {
    const mode = $("mode"),
      frame = $("tf");
    let restore = frame.value;
    function sync() {
      const sub = mode.value === "confluence";
      if (sub && !frame.disabled) restore = frame.value;
      if (!sub && frame.disabled) frame.value = restore;
      frame.disabled = sub;
      if (sub) frame.value = "15m";
      $("subFields").hidden = !sub;
      $("priceLine").hidden = !mode.value.endsWith("_price");
      const valid = allowed(items.find((x) => x.id === $("instrument").value));
      $("subHint").textContent = valid
        ? "每 15 分钟收盘后核对 15 分钟、1 小时和 4 小时。首次仅记录基准，未勾选重复时命中一次即暂停。"
        : "请选择有分析、存储和提醒权限的币安永续合约。";
      return !sub || valid;
    }
    mode.onchange = $("instrument").onchange = sync;
    sync();
  }
  const label = (r) => U.sides[r.side] + " · " + U.changes[r.change];
  function rule(r, code) {
    const title = document.createElement("div"),
      status = document.createElement("small");
    title.textContent = code + " · " + label(r);
    const last = r.check?.end;
    const state = !r.allowed
      ? "权限已变更"
      : !r.enabled
        ? "已暂停"
        : r.check?.pending
          ? "数据待核"
          : last
            ? "订阅中"
            : "等待首次核对";
    status.textContent = state + (last ? " · 上次收盘 " + axisTime(last) : "");
    title.append(status);
    return title;
  }
  function evidence(message) {
    const sample = message.sample;
    const root = document.createElement("section");
    root.className = "sub-proof";
    const summary = document.createElement("strong");
    summary.textContent =
      sample.total +
      " 段变化" +
      (sample.total > sample.changes.length
        ? " · 展示最近的 " + sample.changes.length + " 段"
        : "");
    const subtitle = document.createElement("p");
    subtitle.textContent =
      axisTime(sample.from) +
      " → " +
      axisTime(sample.t) +
      "（" +
      (sample.t - sample.from) / 60000 +
      " 分钟） · 收盘 " +
      fmt(sample.basis) +
      " → " +
      fmt(sample.close);
    root.append(summary, subtitle);
    const periods = (rows) =>
      rows.map((r) => choices[r.frame]).join(" / ") || "无共振";
    for (const d of sample.changes) {
      const el = document.createElement("details"),
        name = document.createElement("summary"),
        tag = document.createElement("b"),
        change = document.createElement("small");
      tag.className = d.side === "l" ? "sub-support" : "sub-resistance";
      tag.textContent = (d.side === "l" ? "支撑" : "压力") + U.changes[d.kind];
      change.textContent = periods(d.before) + " → " + periods(d.after);
      name.append(
        tag,
        " " + fmt(d.low) + (d.high === d.low ? "" : " – " + fmt(d.high)),
        change,
      );
      el.append(name);
      for (const [when, rows] of [
        ["变化前", d.before],
        ["变化后", d.after],
      ])
        for (const r of rows) {
          const p = document.createElement("p");
          p.textContent =
            when +
            " · " +
            choices[r.frame] +
            " · 确认 " +
            axisTime(r.confirmed) +
            " · 触点 " +
            r.touches.map((x) => axisTime(x.t)).join("、");
          el.append(p);
        }
      const open = btn(
        "共振复盘",
        () => SubscriptionReview.open(message, d, open),
        "cf-secondary",
      );
      el.append(open);
      root.append(el);
    }
    return root;
  }
  return { allowed, fields, bind, label, rule, evidence };
})();
