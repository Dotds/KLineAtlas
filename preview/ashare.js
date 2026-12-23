/* Optional loopback companion. Hosted pages never probe a local port or request secrets. */
"use strict";
globalThis.AShare = (() => {
  const indices = new Map([
    ["000001.SH", "上证指数"], ["399001.SZ", "深证成指"],
    ["399006.SZ", "创业板指"], ["000688.SH", "科创50"],
  ]);
  const frames = ["line", "1m", "5m", "15m", "30m", "1h", "1d"];
  const local = () => location.origin === "http://127.0.0.1:8765" &&
    document.documentElement.dataset.ashare === "local";
  const active = () => S.current?.provider === "longbridge";
  const errorText = {
    credentials: "未配置长桥凭据，请在本机配置并重启服务。",
    sdk: "未检测到长桥 SDK，请按本机说明安装。",
    busy: "订阅繁忙，正在重连…",
    provider: "订阅失败，请核对代码、网络及长桥行情权限。",
    interrupted: "连接中断，正在重连…",
    invalid: "行情校验失败，已暂停解读。",
  };
  function instrument(input) {
    let s = input.trim().toUpperCase().replace(/^(SH|SZ)(\d{6})$/, "$2.$1");
    if (/^[036]\d{5}$/.test(s)) s += s[0] === "6" ? ".SH" : ".SZ";
    if (!indices.has(s) && !/^((?:60[0135]|68[89])\d{3}\.SH|(?:00[0123]|30[01])\d{3}\.SZ)$/.test(s)) return;
    const index = indices.has(s);
    return {
      id: s, code: s, name: indices.get(s) || s, provider: "longbridge",
      market: "cn", kind: index ? "index" : "stock", available: true,
      quote_ccy: index ? "点" : "CNY", step: 0.01,
      actions: ["quote", "bars", "derive"],
    };
  }
  function open() {
    if (S.locked || S.blind) return;
    const enabled = local();
    panel("沪深行情", '<section class="cn-view"><div class="cn-meta"><b>长桥 OpenAPI</b><span>' +
      (enabled ? "本机只读" : "静态版 · 未连接") +
      '</span></div><div id="cnIndices"></div>' +
      '<label for="cnSymbol">沪深股票代码</label><form id="cnForm" class="row">' +
      '<input id="cnSymbol" placeholder="例如 603728 或 000001.SZ" maxlength="12" autocomplete="off">' +
      '<button type="submit" class="primary">' + (enabled ? "看盘" : "生成地址") + '</button></form>' +
      '<div id="cnNote" role="status"></div>' +
      (enabled ? "" : '<div class="card"><b>在自己的 Mac 上看盘</b>' +
        '<p>下载并解压本机包，按包内说明配置长桥并启动。复制下方地址到同一台电脑的浏览器打开。本站不读取密钥。</p>' +
        '<a href="https://github.com/Dotds/KLineAtlas/raw/refs/heads/feat/account-workspace/preview/KLineAtlas-CN.zip" rel="noreferrer">下载本机包</a>' +
        ' · <a href="https://github.com/Dotds/KLineAtlas/blob/feat/account-workspace/preview/ASHARE.md" target="_blank" rel="noreferrer">配置说明</a>' +
        '<div class="row"><input readonly id="cnUrl" aria-label="本机看盘地址"><button id="cnCopy">复制</button></div></div>') +
      '<p>上证指数用 000001.SH，平安银行用 000001.SZ。行情受账户及地区权限限制，中国大陆以外可能延迟 15 分钟。仅查看，不下单。</p></section>');
    function select(s) {
      const item = instrument(s);
      $("cnNote").textContent = item ? "" : "请核对六位股票代码与市场后缀。";
      if (!enabled) {
        $("cnUrl").value = item ? "http://127.0.0.1:8765/#cn=" + item.code : "";
        for (const b of $("cnIndices").children)
          b.setAttribute("aria-pressed", String(b.dataset.code === item?.code));
        $("cnCopy").disabled = !item;
        $("cnCopy").textContent = "复制";
      } else if (item) {
        closePanel();
        guard(() => openSymbol(item, ["15m"]));
      }
    }
    for (const [id, name] of indices) {
      const b = btn(name, () => select(id));
      b.dataset.code = id;
      const code = document.createElement("small");
      code.textContent = id;
      b.append(code);
      $("cnIndices").append(b);
    }
    $("cnForm").onsubmit = (e) => {
      e.preventDefault();
      select($("cnSymbol").value);
    };
    if (!enabled) {
      select("000001.SH");
      $("cnCopy").onclick = async () => {
        const el = $("cnUrl"), b = $("cnCopy");
        try {
          await navigator.clipboard.writeText(el.value);
          b.textContent = "已复制";
        } catch { el.select(); b.textContent = "请手动复制"; }
      };
    }
  }
  function initial() {
    if (!local()) return;
    const item = instrument(new URLSearchParams(location.hash.slice(1)).get("cn") || "000001.SH");
    return item || instrument("000001.SH");
  }
  function controls() {
    $("star").hidden = true;
    $("symbol").textContent = S.current.name;
    buttons($("frames"), frames.map(f => [
      choices[f], () => openSymbol(S.current, [f === "line" ? "1m" : f], f === "line"),
      (S.line ? "line" : first().frame) === f ? "on" : "",
    ]));
    buttons($("ribbon"), [
      ["切换沪深", open, "on"], ["解读", () => panel("图表解读", $("evidence").innerHTML)],
      ["最新", latest], ["指标", indicators],
      ["放大", () => { S.zoom = Math.max(20, chartSize() - 10); render(); }],
      ["缩小", () => { S.zoom = Math.min(mobile() ? 56 : 160, chartSize() + 10); render(); }],
      ["重连", connectLive],
    ]);
  }
  function status(q, now = Date.now()) {
    if (!q || !q.normal || q.t > now + 5000) return "状态待核";
    const age = now - q.t;
    if (age > 30000)
      return age >= 86400000 ? "历史报价" : age >= 60000 ? "滞后 " + Math.floor(age / 60000) + " 分" : "报价过期";
    return q.pushed ? "推送" : "快照";
  }
  function describe(p) {
    $("connection").hidden = $("day").hidden = true;
    $("origin").textContent = "长桥 · " + (S.current.kind === "index" ? S.current.code : "沪深正股") +
      " · " + (p.note || (S.quote ? status(S.quote) + " · " + time(S.quote.t) : "连接中…")) +
      (p.status === "gap" ? " · 缺柱，暂停解读" : "");
  }
  function validateBar(r, now) {
    if (!r || !Number.isSafeInteger(r.t) || !Number.isSafeInteger(r.end) ||
        r.t <= 0 || r.t > now + 5000 || r.end <= r.t || typeof r.closed !== "boolean" ||
        (r.closed && r.end > now + 5000) || ![r.o,r.h,r.l,r.c,r.v].every(Number.isFinite) ||
        r.v < 0 || r.l <= 0 || r.l > Math.min(r.o,r.c) || r.h < Math.max(r.o,r.c))
      throw Error("bar");
  }
  function gap(rows) {
    // Check only intraday continuity. Never synthesize a calendar or a halt.
    const day = t => Math.floor((t + 28800000) / 86400000);
    return rows.some((r, i) => {
      if (!i) return false;
      const end = rows[i-1].end;
      if (day(end) !== day(r.t) || end === r.t) return false;
      // 11:30 to 13:00 in Shanghai, UTC+8.
      return !(end % 86400000 === 210 * 60000 && r.t - end === 90 * 60000);
    });
  }
  function apply(p, symbol, packet, now = Date.now()) {
    if (packet.symbol !== symbol || packet.frame !== p.frame) throw Error("identity");
    if (packet.rows) {
      const rows = packet.rows;
      if (!Array.isArray(rows) || !rows.length || rows.length > 500) throw Error("window");
      rows.forEach((r,i) => {
        validateBar(r, now);
        if (i && (!rows[i-1].closed || rows[i-1].end > r.t)) throw Error("order");
      });
      p.rows = rows;
      p.gap = gap(rows);
    }
    const r = packet.bar;
    if (r) {
      validateBar(r, now);
      const last = p.rows.at(-1);
      if (!last) throw Error("missing");
      if (r.t === last.t && r.end !== last.end) throw Error("frame");
      if (r.t === last.t && !last.closed) p.rows[p.rows.length-1] = r;
      if (r.t > last.t) {
        if (r.t < last.end) throw Error("overlap");
        last.closed = true;
        p.rows = [...p.rows.slice(-499), r];
        p.gap = gap(p.rows);
      }
    }
    const q = packet.quote;
    if (q) {
      if (!Number.isSafeInteger(q.t) || q.t <= 0 || q.t > now + 5000 ||
          !Number.isFinite(q.price) || q.price <= 0 ||
          typeof q.normal !== "boolean" || typeof q.pushed !== "boolean") throw Error("quote");
      if (!p.quote || q.t >= p.quote.t) p.quote = q;
    }
    const fresh = ["推送", "快照"].includes(status(p.quote, now));
    const tail = p.rows.at(-1);
    p.status = p.gap ? "gap" : fresh && tail && tail.t <= p.quote.t && p.quote.t <= tail.end + 5000 ? "ok" : "stale";
  }
  function connect() {
    if (!local() || S.locked || document.hidden || S.blind) return;
    const p = first(), symbol = S.current.id, epoch = S.epoch;
    const es = new EventSource("/cn/stream?" + query({symbol, frame:p.frame}));
    let timer, last = Date.now();
    const feed = S.feed = { close() { clearInterval(timer); es.close(); } };
    const valid = () => S.feed === feed && epoch === S.epoch && !S.blind && !S.locked && !document.hidden;
    function stop(code) {
      if (!valid()) return;
      disconnect();
      S.quote = p.quote = null;
      p.rows = [];
      p.display = null;
      p.status = "offline";
      p.note = errorText[code] || errorText.provider;
      render();
      if (["interrupted","busy"].includes(code)) S.retry = setTimeout(connectLive, 10000);
    }
    p.rows = [];
    S.quote = p.quote = p.display = p.note = null;
    p.status = "连接中";
    render();
    es.onmessage = e => {
      if (!valid()) return;
      last = Date.now();
      try {
        const msg = JSON.parse(e.data);
        if (msg.error) return stop(msg.error);
        if (msg.loading) return;
        const old = p.status;
        apply(p, symbol, msg, last);
        S.quote = p.quote;
        if (!msg.rows && !msg.bar && !msg.quote && old === p.status) return describe(p);
        if (!S.paint) S.paint = setTimeout(() => {
          S.paint = null;
          if (valid()) render();
        }, 250);
      } catch { stop("invalid"); }
    };
    es.onerror = () => stop("interrupted");
    timer = setInterval(() => {
      if (Date.now() - last > 20000) stop("interrupted");
    }, 2000);
  }
  return { active, initial, open, controls, connect, describe, instrument, apply, status };
})();
