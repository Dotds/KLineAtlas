"use strict";
const types = {
  up_price: "成交价上穿",
  down_price: "成交价下穿",
  confluence: "共振变化",
  ...AtlasEngine.titles,
};
const roles = {
  owner: "站主",
  admin: "管理员",
  member: "成员",
  auditor: "审计员",
};
const actionLabels = {
  discover: "发现",
  watch: "自选",
  quote: "报价",
  bars: "历史",
  depth: "盘口",
  derive: "分析",
  store: "存储",
  notify: "提醒",
  export: "导出",
};
const options = (pairs, current) =>
  Object.entries(pairs)
    .map(
      ([k, n]) =>
        '<option value="' +
        esc(k) +
        '" ' +
        (k === current ? "selected" : "") +
        ">" +
        esc(n) +
        "</option>",
    )
    .join("");
const frameSelect = () =>
  '<select id="tf" aria-label="周期">' +
  options(
    Object.fromEntries(Object.entries(choices).slice(1)),
    first()?.frame || "15m",
  ) +
  "</select>";
const localDate = (t) =>
  new Date(t - new Date(t).getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function personal() {
  panel(
    "我的账户",
    '<div class="card"><strong>' +
      esc(S.me.user.display_name) +
      "</strong>" +
      roles[S.me.role] +
      " · " +
      esc(S.me.site.name) +
      '</div><p><a href="/">个人首页与退出</a><a href="/sessions">设备与会话</a></p><p>导出本人自选、图层、条件和笔记。下载入口 15 分钟内有效。</p><p>申请注销后将退出全部设备。7 天内重新登录可撤回，之后清理个人内容。</p>',
    [
      [
        "我的权限",
        async () => {
          const data = await api("me/capabilities");
          panel(
            "我的权限",
            data.markets
              .map(
                (m) =>
                  '<div class="card">' +
                  esc(m.provider + " · " + m.market) +
                  "<p>" +
                  esc(m.actions.map((k) => actionLabels[k]).join(" / ")) +
                  "</p>" +
                  esc(
                    m.instruments === "ALL"
                      ? "市场内全部"
                      : m.instruments.join("、"),
                  ) +
                  m.denied
                    .map(
                      (d) =>
                        "<p>排除 " +
                        esc(d.instrument) +
                        " · " +
                        esc(d.actions.join("、")) +
                        "</p>",
                    )
                    .join("") +
                  "</div>",
              )
              .join("") || "未开通行情",
          );
        },
      ],
      [
        "导出本人数据",
        async () => {
          const job = await api("me/privacy", { action: "export" });
          const data = await api(job.url.slice(8));
          download(data, "atlas-personal.json");
        },
      ],
      S.me.role !== "owner" && [
        "注销账户",
        async () => {
          if (prompt("将停用账户与提醒，输入「确认注销」继续") !== "确认注销")
            return;
          await api("me/privacy", { action: "erase" });
          closePanel();
          wipe();
          location.replace("/login");
        },
        "danger",
      ],
    ],
  );
}
async function adminPanel() {
  const ticket = ++modalID,
    epoch = S.epoch;
  const status = await api("admin/status"),
    owner = S.me.role === "owner",
    audit = S.me.role === "auditor";
  const list = audit ? [] : (await api("admin/members")).members;
  const action = async (path, body, method = "POST", headers) => {
    await api("admin/" + path, body, method, headers);
    return adminPanel();
  };
  if (ticket !== modalID || epoch !== S.epoch) return;
  panel(
    "成员与权限",
    '<div id="members"></div><h3>后台提醒</h3><p>' +
      (status.worker?.recent
        ? "最近一分钟内已完成轮询"
        : "未收到近期轮询，请检查提醒进程") +
      (status.worker ? " · " + esc(status.worker.completed) : "") +
      "</p><h3>来源许可</h3>" +
      status.licenses
        .map(
          (x) =>
            '<div class="card">' +
            esc(x.provider + " / " + x.market + " · " + x.state) +
            "<p>" +
            esc(x.actions.map((k) => actionLabels[k]).join("、")) +
            "</p><p>核验 " +
            esc(x.verified) +
            "<br>到期 " +
            esc(x.expires) +
            "</p></div>",
        )
        .join("") +
      "<h3>最近请求质量</h3><p>服务进程内最近 2,000 个请求，耗时为请求 P50 / P95 / P99，单位毫秒。</p>" +
      status.quality
        .map(
          (x) =>
            "<p>" +
            esc(
              [
                x.provider,
                x.market,
                x.action,
                x.samples + " 次",
                x.request_ms.join(" / "),
                "缺失 " + x.missing,
                "健康分钟 " + x.healthy_minutes + "/" + x.observed_minutes,
              ].join(" · "),
            ) +
            "</p>",
        )
        .join("") +
      '<div id="transfers"></div>',
    [
      !audit && [
        "邀请成员",
        () =>
          panel(
            "邀请成员",
            '<label>邮箱<input type="email" id="email"></label><label>角色<select id="role">' +
              options(
                owner
                  ? { member: "成员", admin: "管理员", auditor: "审计员" }
                  : { member: "成员" },
              ) +
              '</select></label><input id="reason" placeholder="说明邀请理由">',
            [
              [
                "生成一次性链接",
                async () => {
                  const r = await api("admin/invitations", {
                    email: $("email").value,
                    role: $("role").value,
                    reason: $("reason").value,
                  });
                  panel(
                    "仅交给受邀人",
                    "<textarea readonly>" + esc(r.invite_url) + "</textarea>",
                  );
                },
                "primary",
              ],
            ],
          ),
      ],
      [
        "审计记录",
        async () => {
          const a = await api("admin/audit");
          panel(
            "管理审计",
            a.entries
              .map(
                (x) =>
                  '<div class="card"><strong>' +
                  esc(x.action) +
                  "</strong>" +
                  esc(x.reason) +
                  "<p>" +
                  esc(x.target) +
                  "<br>" +
                  esc(JSON.stringify(x.diff)) +
                  "</p><small>" +
                  time(x.at) +
                  " · " +
                  esc(x.trace) +
                  "</small></div>",
              )
              .join("") || "暂无记录",
          );
        },
      ],
    ],
  );
  list.forEach((m) => {
    const row = document.createElement("div");
    row.className = "cell wrap";
    const path = "members/" + m.id;
    row.innerHTML =
      '<div class="grow"><b>' +
      esc(m.display_name) +
      "</b> · " +
      roles[m.role] +
      "<small>" +
      esc(m.email_masked) +
      " · " +
      (m.status === "active" ? "启用" : "已暂停") +
      " · 授权 " +
      m.allow_grants +
      " 项</small></div>";
    if (m.role !== "auditor")
      row.append(btn("授权", () => editPolicy(m, false)));
    if (m.role !== "owner")
      row.append(
        btn(m.status === "active" ? "暂停" : "恢复", async () => {
          const reason = prompt("请说明变更理由");
          if (reason)
            return action(
              path,
              {
                reason,
                status: m.status === "active" ? "suspended" : "active",
              },
              "PATCH",
              rev(m.authz_version),
            );
        }),
      );
    if (owner && m.role !== "owner")
      row.append(
        btn("角色", () =>
          panel(
            "更改角色",
            '<p>变更后撤销原有会话、授权和委派。</p><select id="role">' +
              options(
                { member: "成员", admin: "管理员", auditor: "审计员" },
                m.role,
              ) +
              '</select><input id="reason" placeholder="变更理由">',
            [
              [
                "确认变更",
                () =>
                  action(
                    path + "/govern",
                    { role: $("role").value, reason: $("reason").value },
                    "PUT",
                    rev(m.authz_version),
                  ),
                "primary",
              ],
            ],
          ),
        ),
      );
    if (owner && m.role === "admin") {
      row.append(
        btn("委派", () => editPolicy(m, true)),
        btn("交接", () => {
          const reason = prompt(
            "向 " + m.display_name + " 交接站主，请说明理由",
          );
          if (reason)
            return action("transfers", { reason, to_member_id: m.id });
        }),
      );
    }
    if (m.role !== "owner")
      row.append(
        btn("撤销会话", () => {
          const reason = prompt("退出该成员所有设备的理由");
          if (reason)
            return action(
              path + "/revoke",
              { reason },
              "POST",
              rev(m.authz_version),
            );
        }),
      );
    $("members").append(row);
  });
  if (!audit)
    status.transfers.forEach((t) =>
      $("transfers").append(
        btn(owner ? "撤销待确认交接" : "接受站主交接", async () => {
          if (!confirm("确认操作？")) return;
          await api(
            "admin/transfers/" + t.id + (owner ? "" : "/accept"),
            {},
            owner ? "DELETE" : "POST",
          );
          if (!owner) location.replace("/login");
          else await adminPanel();
        }),
      ),
    );
}
async function editPolicy(m, delegating) {
  const ticket = ++modalID,
    epoch = S.epoch;
  const path = "admin/members/" + m.id + "/",
    policy = await api(path + "policy"),
    key = delegating ? "delegations" : "grants",
    rules = policy[key];
  const renderRules = () => {
    $("rules").replaceChildren();
    for (const [i, r] of rules.entries()) {
      const row = document.createElement("div");
      row.className = "cell";
      row.innerHTML =
        "<span>" +
        esc(
          [
            r.effect === "allow" ? "允许" : "拒绝",
            r.provider,
            r.market,
            r.instruments.join(", "),
            r.actions.map((k) => actionLabels[k]).join(" / "),
            r.valid_from,
            r.valid_to,
          ].join(" · "),
        ) +
        "</span>";
      row.append(
        btn("移除", () => {
          rules.splice(i, 1);
          dirty = true;
          renderRules();
        }),
      );
      $("rules").append(row);
    }
  };
  if (ticket !== modalID || epoch !== S.epoch) return;
  panel(
    (delegating ? "委派给 " : "授权给 ") + m.display_name,
    '<div id="rules"></div><h3>新增规则</h3><div class="row"><input id="provider" placeholder="来源 binance"><input id="market" placeholder="市场 perp"></div><label>范围<input id="scope" placeholder="完整品种 ID，逗号分隔或 ALL"></label><div class="row wrap">' +
      Object.entries(actionLabels)
        .map(
          ([k, v]) =>
            '<label><input type="checkbox" name="act" value="' +
            k +
            '">' +
            v +
            "</label>",
        )
        .join("") +
      '</div><div class="row"><select id="effect"><option value="allow">允许</option>' +
      (delegating ? "" : '<option value="deny">拒绝</option>') +
      '</select><input id="basis" placeholder="许可依据编号"></div>' +
      (delegating
        ? ""
        : '<label>可选生效时间<input type="datetime-local" id="starts"></label><label>可选截止时间<input type="datetime-local" id="until"></label>') +
      '<div class="row"><button id="newRule">＋ 加入变更清单</button></div><label>理由<input id="reason" placeholder="请勿填写私人内容"></label>',
    [
      [
        "核对并保存清单",
        async () => {
          if (
            !confirm(
              "将替换为页面上方清单中的 " +
                rules.length +
                " 条规则，确认后生效。",
            )
          )
            return;
          await api(
            path + (delegating ? "govern" : "grants"),
            { [key]: rules, reason: $("reason").value },
            "PUT",
            rev(policy.authz_version),
          );
          await adminPanel();
        },
        "primary",
      ],
    ],
  );
  $("rules").insertAdjacentHTML(
    "afterend",
    '<div class="row"><input id="lookup" placeholder="按名称或代码查找许可目录"><button id="lookupGo">查目录</button></div><div id="matches"></div>',
  );
  click("lookupGo", async () => {
    const id = modalID;
    const match = await api(
      "admin/directory?" + query({ q: $("lookup").value }),
    );
    if (id !== modalID) return;
    const list = $("matches");
    list.replaceChildren();
    if (!match.items.length) list.textContent = "无可分配的匹配品种";
    for (const item of match.items)
      list.append(
        btn(
          item.native_symbol + " · " + item.provider + " / " + item.market,
          () => {
            const scope = $("scope");
            if (
              $("provider").value !== item.provider ||
              $("market").value !== item.market ||
              scope.value === "ALL"
            )
              scope.value = "";
            $("provider").value = item.provider;
            $("market").value = item.market;
            scope.value = [
              ...new Set([...scope.value.split(",").filter(Boolean), item.id]),
            ].join(",");
          },
        ),
      );
  });
  click("newRule", () => {
    const actions = pick("act");
    if (!actions.length || !$("scope").value.trim())
      throw Error("请选择动作并指定范围");
    rules.push({
      provider: $("provider").value.trim(),
      market: $("market").value.trim(),
      instruments: $("scope")
        .value.trim()
        .split(/[,，\s]+/),
      actions,
      effect: $("effect").value,
      basis_ref: $("basis").value,
      valid_from: $("starts")?.value
        ? new Date($("starts").value).toISOString()
        : null,
      valid_to: $("until")?.value
        ? new Date($("until").value).toISOString()
        : null,
    });
    renderRules();
  });
  renderRules();
}
async function depth() {
  const ticket = ++modalID,
    epoch = S.epoch;
  const d = await api("depth?" + query({ instrument_id: S.current.id }));
  if (ticket !== modalID || epoch !== S.epoch) return;
  panel(
    "五档盘口",
    ["asks", "bids"]
      .map(
        (side) =>
          "<h3>" +
          (side === "asks" ? "卖盘" : "买盘") +
          "</h3>" +
          d.depth[side]
            .map(
              ([p, v]) =>
                '<div class="row"><b class="grow">' +
                fmt(p) +
                "</b>" +
                fmt(v) +
                "</div>",
            )
            .join(""),
      )
      .join(""),
  );
}
async function archive() {
  const path =
    "me/events?" + query({ instrument_id: S.current.id, frame: first().frame });
  const showHistory = async (save) => {
    const ticket = ++modalID,
      epoch = S.epoch;
    const d = await api(path, save ? {} : undefined);
    if (ticket !== modalID || epoch !== S.epoch) return;
    panel(
      "结构档案 · " + d.rule,
      '<p>当前品种和周期。保存时由服务重新计算，保留历史版本。</p><div class="row"><select id="history"><option>现行记录</option><option>当时记录</option><option>修订</option><option>撤回</option></select><input id="asOf" type="datetime-local" aria-label="查询截止时间"></div><div id="log"></div>',
      [["核对并归档", () => showHistory(true), "primary"]],
    );
    function filter() {
      const mode = $("history").value,
        at = $("asOf").value
          ? new Date($("asOf").value).getTime()
          : Date.now() + 60000;
      const filtered = d.history.filter((x) => x.at <= at),
        versions = new Map(filtered.map((x) => [x.id, x]));
      const result =
        mode === "现行记录"
          ? [...versions.values()].filter((x) => x.data)
          : filtered.filter((x) => mode === "当时记录" || mode === x.status);
      const modeDate = $("asOf").value;
      $("log").innerHTML =
        result
          .reverse()
          .map(
            (x) =>
              "<h3>" +
              x.status +
              " · v" +
              x.revision +
              " · " +
              time(x.at) +
              "</h3>" +
              (x.data ? evidence(x.data) : "原信号已撤回 · " + time(x.t)) +
              (AtlasReview.direction(x.data?.kind) && !modeDate
                ? '<div class="archive-review"></div>'
                : ""),
          )
          .join("") || "没有符合条件的记录";
      const hits = result.filter((x) => AtlasReview.direction(x.data?.kind));
      $("log")
        .querySelectorAll(".archive-review")
        .forEach((host, i) => {
          const x = hits[i];
          host.append(
            btn(
              "回看确认",
              () =>
                SignalReview.stored(
                  S.current.id,
                  first().frame,
                  x.data,
                  "档案 v" + x.revision + " · ",
                  async () => {
                    await showHistory(false);
                    if ($("history")) {
                      $("history").value = mode;
                      $("history").onchange();
                    }
                  },
                ),
              "review-action",
            ),
          );
        });
    }
    $("history").onchange = $("asOf").onchange = filter;
    filter();
  };
  return showHistory(false);
}
async function scanPanel() {
  const ticket = ++modalID,
    epoch = S.epoch;
  const path = "me/settings/filters",
    templates = await api(path);
  if (ticket !== modalID || epoch !== S.epoch) return;
  panel(
    "自选筛选",
    '<label>分组<select id="sg">' +
      groupOptions() +
      "</select></label><label>周期" +
      frameSelect() +
      '</label><label>最近收盘根数<input type="number" value="3" min="1" max="30" id="recent"></label><div class="row wrap">' +
      Object.entries(AtlasEngine.titles)
        .map(
          ([k, v]) =>
            '<label><input name="event" type="checkbox" value="' +
            k +
            '" ' +
            (k === "up" ? "checked" : "") +
            ">" +
            v +
            "</label>",
        )
        .join("") +
      '</div><label><input type="checkbox" id="volume">同时放量 ≥ 1.5 倍</label><div id="saved"></div><div id="progress"></div><div id="results"></div>',
    [
      [
        "保存条件",
        async () => {
          const name = prompt("条件名称");
          if (name) {
            await api(
              path,
              { value: [...templates.value, { name, value: read() }] },
              "PUT",
              rev(templates.revision),
            );
            await scanPanel();
          }
        },
      ],
      [
        "共振雷达",
        () => {
          const group = $("sg").value;
          guard(cancelScan);
          RadarUI.open(group);
        },
        "cf-secondary",
      ],
      ["取消任务", cancelScan],
      ["开始扫描", () => scan(read()), "primary"],
    ],
  );
  $("sg").value = S.selected;
  function read() {
    return {
      group: $("sg").value,
      frame: $("tf").value,
      recent: +$("recent").value,
      events: pick("event"),
      volume: $("volume").checked,
    };
  }
  for (const x of templates.value)
    $("saved").append(
      btn(x.name, () => {
        const v = x.value;
        $("sg").value = v.group;
        if (!$("sg").value) throw Error("分组已删除，请重选");
        $("tf").value = v.frame;
        $("recent").value = v.recent;
        $("volume").checked = v.volume;
        dialog
          .querySelectorAll("[name=event]")
          .forEach((e) => (e.checked = v.events.includes(e.value)));
      }),
    );
  if (S.results.length) {
    renderResults();
    dialog.scrollTop = S.returnScroll || 0;
  }
}
async function cancelScan() {
  S.scan++;
  if (S.run) {
    const id = S.run;
    S.run = null;
    await api("me/scans/cancel", { id });
    if ($("progress")) $("progress").textContent = "已停止 · 保留已完成的结果";
  }
}
function renderResults() {
  if (!$("results")) return;
  const sorted = [...S.results].sort(
    (a, b) => (b.match?.t || 0) - (a.match?.t || 0) || a.id.localeCompare(b.id),
  );
  const matched = sorted.filter((x) => x.match).length,
    excluded = sorted.filter((x) => x.reason).length;
  $("results").innerHTML =
    "<h3>匹配 " +
    matched +
    " · 未匹配 " +
    (sorted.length - matched - excluded) +
    " · 排除 " +
    excluded +
    "</h3>";
  for (const r of sorted) {
    const x = all().find((x) => x.id === r.id);
    const el = document.createElement("div");
    el.className = "card";
    el.textContent =
      (x?.code || "已移出") +
      " · " +
      (r.reason || r.match?.title || "未匹配") +
      (r.frame
        ? " · " + choices[r.frame] + " · " + (qualities[r.quality] || "待核实")
        : "") +
      (r.match ? " · 确认 " + time(r.match.confirmed) : "");
    if (r.match) {
      el.insertAdjacentHTML("beforeend", evidence(r.match));
      el.append(
        btn("查看当时走势", async () => {
          if (!x?.available) throw Error("权限已变更");
          S.returnScroll = dialog.scrollTop;
          closePanel();
          await openSymbol(x, [r.frame], false, { cutoff: r.match.confirmed });
        }),
      );
    }
    $("results").append(el);
  }
}
async function scan(body) {
  await cancelScan();
  const seq = ++S.scan,
    task = await api("me/scans", body);
  if (seq !== S.scan || !$("progress")) return;
  S.results = [];
  S.run = task.id;
  const valid = () => S.scan === seq && $("progress") && !S.blind;
  const queue = [...task.items];
  async function next() {
    while (valid() && queue.length) {
      const id = queue.shift();
      let result;
      try {
        result = await api(
          "me/scans/evaluate?" + query({ id: task.id, instrument: id }),
        );
      } catch (e) {
        if (e.status === 503) await wait(1200);
        result = { reason: e.message };
      }
      if (!valid()) return;
      S.results.push({ id, ...result });
      $("progress").textContent =
        "已处理 " +
        S.results.length +
        " · 剩余 " +
        (task.items.length - S.results.length);
      renderResults();
    }
  }
  await Promise.all(Array.from({ length: 4 }, next));
}
async function alertPanel(draft) {
  const ticket = ++modalID,
    epoch = S.epoch;
  const loadAlerts = () => Promise.all([api("me/alerts"), api("me/inbox")]);
  let [{ rules }, { messages }] = await loadAlerts(),
    seq = 0;
  const items = all().filter((x) => x.available);
  if (ticket !== modalID || epoch !== S.epoch) return;
  if (draft && !items.some((x) => x.id === draft.id))
    throw Error("请先加入自选");
  const view = panel(
    "提醒与收件箱",
    '<p>以最新成交价或已收盘的结构变化为准。需要服务端提醒进程在线。</p><div id="rules"></div><h3>新建提醒</h3><div class="alert-editor"><label>自选<select id="instrument">' +
      options(
        Object.fromEntries(items.map((x) => [x.id, x.code])),
        S.current?.id,
      ) +
      '</select></label><div class="row"><select id="mode" aria-label="提醒条件">' +
      options(types) +
      "</select>" +
      frameSelect() +
      "</div>" +
      SubscriptionUI.fields() +
      '<label id="priceLine">价格<input id="target" type="number" step="any"></label><div class="alert-frequency"><label><input type="checkbox" id="repeat">重复提醒</label><label>冷却<input type="number" id="cooldown" min="1" max="1440" value="15">分钟</label></div><div class="alert-hours">静默时段<input aria-label="静默开始小时" type="number" id="from" min="0" max="23" value="22">时 至<input aria-label="静默结束小时" type="number" id="to" min="0" max="23" value="7">时</div><label>时区<input id="zone" value="' +
      esc(Intl.DateTimeFormat().resolvedOptions().timeZone) +
      '"></label></div><h3>站内消息</h3><div class="row"><select id="which" aria-label="按规则筛选"></select><input id="inboxDay" type="date" aria-label="消息日期"></div><div id="mail"></div>',
    [
      ["刷新提醒", () => refresh()],
      [
        "保存提醒",
        async () => {
          const mode = $("mode").value;
          const sub = mode === "confluence";
          if (
            ["cooldown", "from", "to"].some(
              (k) => !$(k).value || !$(k).checkValidity(),
            )
          )
            throw Error("冷却时间填 1 至 1440 分钟，静默小时填 0 至 23 的整数");
          if (
            sub &&
            !SubscriptionUI.allowed(
              items.find((x) => x.id === $("instrument").value),
            )
          )
            throw Error($("subHint").textContent);
          await api("me/alerts", {
            instrument: $("instrument").value,
            mode,
            frame: sub ? "15m" : $("tf").value,
            ...(sub
              ? { side: $("subSide").value, change: $("subChange").value }
              : {}),
            repeat: $("repeat").checked,
            cooldown: +$("cooldown").value,
            quiet: [+$("from").value, +$("to").value],
            zone: $("zone").value,
            ...(mode.endsWith("_price") ? { price: $("target").value } : {}),
          });
          if (active()) await alertPanel();
        },
        "primary",
      ],
    ],
  );
  if (draft) {
    $("instrument").value = draft.id;
    $("mode").value = draft.mode;
    $("tf").value = draft.frame;
    if (draft.target != null) $("target").value = draft.target;
    const context = document.createElement("p");
    context.className = "pill";
    context.textContent =
      draft.label +
      (draft.mode === "confluence"
        ? " · 核对订阅条件后保存"
        : " · 预填价格，核对后保存");
    $("rules").after(context);
  }
  SubscriptionUI.bind(items);
  if (draft) {
    const focus = $(draft.mode === "confluence" ? "subSide" : "target");
    focus.focus({ preventScroll: true });
    focus.scrollIntoView({ block: "center" });
  }
  function active() {
    return view === modalID && epoch === S.epoch && !S.locked && dialog.open;
  }
  async function refresh() {
    if (!active()) return;
    const current = ++seq;
    const data = await loadAlerts();
    if (!active() || current !== seq) return;
    [{ rules }, { messages }] = data;
    renderRules();
    mailbox();
  }
  function renderRules() {
    const filter = $("which"),
      current = filter.value;
    filter.replaceChildren(new Option("全部规则", ""));
    $("rules").replaceChildren();
    for (const r of rules) {
      const row = document.createElement("div");
      row.className = "cell";
      const name = items.find((x) => x.id === r.instrument)?.code || "已移出";
      const title =
        types[r.mode] +
        " · " +
        name +
        (r.mode === "confluence" ? " · " + SubscriptionUI.label(r) : "");
      filter.append(new Option(title, r.id, false, current === r.id));
      if (r.mode === "confluence") row.append(SubscriptionUI.rule(r, name));
      else
        row.textContent =
          name + " · " + types[r.mode] + " " + (r.price || r.frame);
      const toggle = async (remove) => {
        try {
          await api(
            "me/alerts",
            remove
              ? { id: r.id }
              : { id: r.id, enabled: !(r.enabled && r.allowed) },
            remove ? "DELETE" : "POST",
            rev(r.revision),
          );
        } catch (e) {
          if (e.status !== 412) throw e;
          await refresh();
          if (active()) tip("规则已更新，请核对后重新操作");
          return;
        }
        await refresh();
      };
      row.append(
        btn(r.enabled && r.allowed ? "暂停" : "恢复", () => toggle(false)),
        btn("删除", () => toggle(true)),
      );
      $("rules").append(row);
    }
  }
  function mailbox() {
    $("mail").replaceChildren();
    for (const m of messages.filter(
      (m) =>
        (!$("which").value || m.rule === $("which").value) &&
        (!$("inboxDay").value ||
          localDate(m.at).startsWith($("inboxDay").value)),
    )) {
      const row = document.createElement("div");
      row.className = "card";
      row.textContent = [
        m.symbol,
        types[m.mode],
        m.sample.price != null ? "最新成交价 " + fmt(m.sample.price) : m.frame,
        m.source,
        time(m.at),
        m.quiet ? "静默" : "",
        m.read ? "已读" : "未读",
      ].join(" · ");
      if (m.mode === "confluence" && m.sample.changes)
        row.append(SubscriptionUI.evidence(m));
      if (!m.read)
        row.append(
          btn("标已读", async () => {
            await api("me/inbox", { id: m.id });
            if (active()) await refresh();
          }),
        );
      if (AtlasReview.direction(m.mode)) {
        const proofs = m.sample.signals || [];
        if (!proofs.length)
          row.append(document.createTextNode(" · 旧记录缺少区域证据"));
        for (const [index, proof] of proofs.entries()) {
          if (proof.kind !== m.mode || proof.t !== m.sample.t) continue;
          row.append(
            btn(
              "回看确认" + (proofs.length > 1 ? " " + (index + 1) : ""),
              () =>
                SignalReview.stored(
                  m.instrument || m.symbol,
                  m.frame,
                  proof,
                  "提醒 · " + time(m.at) + " · ",
                  alertPanel,
                ),
              "review-action",
            ),
          );
        }
      }
      $("mail").append(row);
    }
    if (!$("mail").childElementCount) {
      const empty = document.createElement("p");
      empty.textContent = messages.length
        ? "没有符合条件的消息"
        : "暂无消息 · 提醒触发后会保存在这里";
      $("mail").append(empty);
    }
  }
  renderRules();
  $("inboxDay").onchange = $("which").onchange = mailbox;
  mailbox();
}
function startReplay() {
  panel(
    "进入盲盘",
    '<p>冻结行情、自选和提醒。只加载指定时刻前的完整柱。</p><input type="datetime-local" id="cutoff" value="' +
      localDate(Date.now() - 86400000) +
      '">',
    [
      [
        "开始",
        () => {
          const cutoff = new Date($("cutoff").value).getTime();
          if (!cutoff || cutoff > Date.now()) throw Error("请选择历史时刻");
          closePanel();
          return openSymbol(S.current, [first().frame], false, { cutoff });
        },
        "primary",
      ],
    ],
  );
}
async function replayAt(cutoff, digest, stepping = false) {
  const e = S.epoch, blind = S.blind, ticket = modalID;
  const data = await api("me/replay", {
    instrument: S.current.id,
    frame: first().frame,
    cutoff,
    ...(digest ? { digest } : {}),
  });
  if (S.epoch !== e || !blind || S.blind !== blind || S.locked) return;
  if (stepping) {
    if (ticket !== modalID) return;
    // An incomplete window must not replace a locked page or move it back.
    if (!(data.cutoff > blind.cutoff && data.cutoff <= cutoff)) return false;
  }
  S.blind = { ...blind, digest: data.digest, cutoff: data.cutoff };
  first().rows = data.bars;
  first().status = "ok";
  S.cursor = null;
  controls();
  render();
  return true;
}
function nextReplayEnd(at, f) {
  const d = new Date(at);
  if (f === "1M") d.setUTCMonth(d.getUTCMonth() + 1);
  else
    d.setTime(
      at +
        {
          "1m": 1,
          "5m": 5,
          "15m": 15,
          "30m": 30,
          "1h": 60,
          "4h": 240,
          "1d": 1440,
          "1w": 10080,
        }[f] *
          60000,
    );
  return d.getTime();
}
// Controls are rebuilt after each render, so disabling one button alone
// cannot prevent a second reveal from starting between steps.
let advancingEpoch = null;
async function advanceReplay(count = 1) {
  const epoch = S.epoch, ticket = modalID;
  if (advancingEpoch === epoch || !S.blind || !first().rows.length) return;
  advancingEpoch = epoch;
  try {
    const grace = S.current.provider === "binance" ? 1000 : 0;
    let completed = 0;
    while (completed < count) {
      const next = nextReplayEnd(S.blind.cutoff, first().frame);
      if (next + grace > Date.now()) break;
      const moved = await replayAt(next, undefined, true);
      if (moved == null || epoch !== S.epoch || !S.blind || ticket !== modalID) return;
      if (!moved) break;
      completed++;
    }
    if (count === 1 && !completed) tip("下一时段暂无完整柱");
    return completed;
  } finally {
    if (advancingEpoch === epoch) advancingEpoch = null;
  }
}
function saveNote() {
  const blind = S.blind, epoch = S.epoch, pane = first();
  const last = pane?.rows.at(-1);
  if (!blind?.digest || pane?.status !== "ok" || !last?.closed || last.end !== blind.cutoff)
    throw Error("尚未核对历史版本，请等待回放加载完成");
  const current = () => !S.locked && S.epoch === epoch && S.blind === blind &&
    first() === pane && modalID === ticket;
  const ticket = panel(
    "锁定当时判断",
    "<p>" +
      time(S.blind.cutoff) +
      ' · 原稿保存后仅允许追加。</p><textarea id="thought" maxlength="1000" placeholder="我的判断"></textarea><textarea id="against" maxlength="1000" placeholder="什么情况会推翻判断"></textarea><input id="tag" maxlength="32" placeholder="标签">',
    [
      [
        "锁定原稿",
        async () => {
          if (!current()) return;
          const d = await api("me/journal", {
            instrument: S.current.id,
            frame: pane.frame,
            cursor: blind.cutoff,
            digest: blind.digest,
            tag: $("tag").value,
            observation: $("thought").value,
            against: $("against").value,
          });
          if (!current()) return;
          blind.note = d.id;
          closePanel();
          tip("已锁定原稿");
        },
        "primary",
      ],
    ],
  );
}
// A single candle can confirm several zones. Indices shift when the
// replay window rolls, so match the original evidence, not the bar alone.
function replaySignals(pane) {
  const { rows, result } = pane.display;
  const last = result.events.findLast(e => AtlasReview.direction(e.kind));
  if (!last || rows !== pane.rows) return [];
  return result.events
    .filter(e => e.t === last.t && AtlasReview.direction(e.kind))
    .map(e => AtlasReview.evidence(e, rows));
}
function revealZones(signals, pane, continuous) {
  const { rows, result } = pane.display;
  const entries = rows === pane.rows
    ? result.events.filter(e => e.t === signals[0].t && AtlasReview.direction(e.kind))
    : [];
  const lines = signals.map(signal => {
    const direction = signal.kind === "up" ? "突破" : "跌破";
    const label = direction + " " + fmt(signal.low) + "–" + fmt(signal.high) + " · ";
    const event = entries.find(e => AtlasReview.same(signal, AtlasReview.evidence(e, rows)));
    if (!event) return label + "原信号待核";
    const r = AtlasReview.assess(rows, event, continuous);
    if (r.state === "unknown") return label + "历史待核";
    const steps = [];
    if (r.retest)
      steps.push("第 " + r.retest + " 根" + (signal.kind === "up" ? "回踩守住" : "反抽受阻"));
    if (r.failure) steps.push("第 " + r.failure + " 根失效");
    if (r.state === "pending") steps.push("未满窗 " + r.steps.length + "/" + AtlasReview.horizon);
    if (r.state === "held") steps.push(AtlasReview.horizon + " 根内未失效");
    return label + steps.join(" · ");
  });
  return ["确认于 " + time(signals[0].confirmed) + "，从确认后第一根起算", ...lines];
}
async function reveal() {
  if (!S.blind || !first().rows.length || advancingEpoch === S.epoch) return;
  if (!S.blind.note) return saveNote();
  if (!first().display) return tip("请等待图表加载后再揭晓");
  if (!confirm("确认揭晓后续走势？")) return;
  const signals = replaySignals(first());
  const epoch = S.epoch, ticket = modalID;
  const completed = await advanceReplay(10);
  if (completed == null || epoch !== S.epoch || !S.blind || ticket !== modalID) return;
  const lines = !completed
    ? ["暂无后续完整柱"]
    : !signals.length
      ? ["原时点没有确认突破或跌破"]
      : revealZones(signals, first(), S.current.provider === "binance");
  panel(
    "揭晓 · 后续收盘 " + completed + "/10",
    lines.map(line => "<p>" + esc(line) + "</p>").join(""),
    [
      [
        "返回实盘",
        async () => {
          closePanel();
          await openSymbol(S.current);
        },
      ],
    ],
  );
}
async function notesPanel() {
  const ticket = ++modalID,
    epoch = S.epoch;
  const { entries } = await api("me/journal");
  if (ticket !== modalID || epoch !== S.epoch || S.locked) return;
  const calendar = panel(
    "复盘日历",
    '<div class="row"><input id="date" type="date"><input id="word" placeholder="品种或标签"></div><div id="notes"></div>',
    [
      !S.blind &&
        can("bars") &&
        can("derive") && ["信号复盘", SignalReview.open, "review-action"],
      [
        "导出文字",
        () =>
          download(
            entries.map(
              ({ observation, against, tag, at, cursor, updates }) => ({
                observation,
                against,
                tag,
                at,
                cursor,
                updates,
              }),
            ),
            "atlas-notes.json",
          ),
      ],
    ],
  );
  const current = () => !S.locked && calendar === modalID && epoch === S.epoch;
  let selection = 0;
  function show() {
    selection++;
    $("notes").replaceChildren();
    const filtered = entries.filter(
      (n) =>
        localDate(n.at).startsWith($("date").value) &&
        (n.instrument + " " + n.tag)
          .toLowerCase()
          .includes($("word").value.toLowerCase()),
    );
    for (const n of filtered) {
      const row = document.createElement("div");
      row.className = "card";
      row.innerHTML =
        "<b>" +
        esc(n.tag) +
        " · " +
        esc(n.instrument) +
        " · " +
        esc(n.frame) +
        "</b><p>" +
        time(n.at) +
        " · 截止 " +
        time(n.cursor) +
        "</p><p>原稿 " +
        esc(n.observation) +
        "</p><p>反证 " +
        esc(n.against) +
        "</p>" +
        n.updates
          .map((u) => "<p>补记 " + time(u.at) + " · " + esc(u.text) + "</p>")
          .join("");
      if (n.available && n.digest)
        row.append(
          btn("恢复回放", async () => {
            const request = ++selection;
            let item = all().find((x) => x.id === n.instrument);
            if (!item) {
              try {
                const data = await api("instruments?" + query({ q: n.instrument }));
                item = data.items.find((x) => x.id === n.instrument);
              } catch (error) {
                if (current() && request === selection) throw error;
                return;
              }
            }
            if (!current() || request !== selection) return;
            if (!item || item.available === false || (item.actions && !item.actions.includes("bars")))
              throw Error("未能确认原品种或历史权限，保留文字");
            closePanel();
            await openSymbol(
              {
                ...item,
                code: item.code || item.native_symbol,
                step: item.step || item.tick,
              },
              [n.frame],
              false,
              { cutoff: n.cursor, digest: n.digest, note: n.id },
            );
          }),
        );
      else row.append(n.available ? "缺少历史版本，仅可查看文字" : "暂无历史权限，仅可查看文字");
      row.append(
        btn("补记", async () => {
          const text = prompt("补充复盘");
          if (text) {
            const request = ++selection;
            await api(
              "me/journal",
              { id: n.id, text },
              "POST",
              rev(n.revision),
            );
            if (current() && request === selection) await notesPanel();
          }
        }),
        btn(
          "删除",
          async () => {
            if (confirm("删除此笔记及其全部补记？")) {
              const request = ++selection;
              await api("me/journal", { id: n.id }, "DELETE", rev(n.revision));
              if (current() && request === selection) await notesPanel();
            }
          },
          "danger",
        ),
      );
      $("notes").append(row);
    }
    if (!filtered.length) $("notes").textContent = "没有符合条件的笔记";
  }
  $("date").onchange = $("word").oninput = show;
  show();
}
async function init() {
  S.me = await api("me");
  $("user").textContent = S.me.user.display_name;
  nav();
  $("hint").textContent = "还没有自选";
  if (S.me.role === "auditor") {
    $("hint").textContent = "管理审计";
    main.classList.add("full");
    return adminPanel();
  }
  await refresh();
  const cap = await api("me/capabilities");
  capstamp = JSON.stringify(cap);
  const layout = await api(layoutPath());
  if (layout.value) Object.assign(S, layout.value);
  const pref = await api("me/preferences");
  if (pref.reverse_colors) {
    const s = document.documentElement.style;
    s.setProperty("--candle-up", "#24a586");
    s.setProperty("--candle-down", "#df4649");
  }
  $("start").hidden = false;
  $("subtitle").textContent = "从获准的市场选择品种，分组与笔记仅本人可见。";
  if (!cap.markets.length) $("hint").textContent = "当前账号尚未开通行情";
  const x = all().find((x) => x.available);
  if (x) await openSymbol(x);
  else if (mobile() && S.groups.length) main.classList.add("list");
  if (all().length) $("hint").textContent = "从自选中选择品种";
  setInterval(sync, 2500);
  setInterval(() => guard(notifyInbox), 8000);
  setInterval(() => guard(quoteList), 12000);
  guard(quoteList);
  setInterval(() => guard(update), 5000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden)
      guard(async () => {
        await sync();
        await update();
      });
  });
}
click("start", addPanel);
click("add", addPanel);
click("groups", manageGroups);
click("batch", () => batch());
click("expand", () => main.classList.toggle("full"));
click("star", () =>
  all().some((x) => x.id === S.current.id)
    ? batch(S.current.id)
    : saveGroup({
        op: "add",
        instrument_ids: [S.current.id],
        list_ids: [(selected() || S.groups.find((g) => g.default)).id],
      }),
);
$("group").onchange = (e) => {
  S.selected = e.target.value;
  $("filter").value = "";
  renderList();
};
guard(init);
