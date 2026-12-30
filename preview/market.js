/* Rolling 24h statistics for the personal trial only. Never feed these into price alerts. */
"use strict";
globalThis.TrialMarket = (() => {
  const fresh = (t, now) =>
    Number.isSafeInteger(t) && t > 0 && now - t >= -5000 && now - t <= 90000;
  const contract = (id) =>
    typeof id === "string" && /^[A-Z0-9]{1,24}USDT$/.test(id);
  const numeric = (v) =>
    (typeof v === "number" ||
      (typeof v === "string" && /^\d+(\.\d+)?$/.test(v))) &&
    Number.isFinite(+v);
  function decode(row, now = Date.now()) {
    if (!row || typeof row !== "object") return;
    const d = row.data;
    if (
      "data" in row &&
      (!d ||
        d.e !== "24hrMiniTicker" ||
        !contract(d.s) ||
        row.stream !== d.s.toLowerCase() + "@miniTicker" ||
        ("st" in d && d.st !== 1 && d.st !== "1") ||
        now - d.E > 15000)
    )
      return;
    const [id, t, o, c, h, l, q] = d
      ? [d.s, d.E, d.o, d.c, d.h, d.l, d.q]
      : [
          row.symbol,
          row.closeTime,
          row.openPrice,
          row.lastPrice,
          row.highPrice,
          row.lowPrice,
          row.quoteVolume,
        ];
    if (
      !contract(id) ||
      !fresh(t, now) ||
      ![o, c, h, l, q].every(numeric) ||
      +l <= 0 ||
      +q < 0 ||
      +c < +l ||
      +c > +h ||
      +o <= 0
    )
      return;
    const percent = (100 * (+c - +o)) / +o;
    if (!Number.isFinite(percent)) return;
    return {
      id,
      t,
      price: +c,
      open: +o,
      high: +h,
      low: +l,
      amount: +q,
      percent,
      push: !!d,
    };
  }
  function accept(book, next, wanted) {
    if (!next || !wanted.has(next.id)) return false;
    const prev = book.get(next.id);
    // A push can upgrade a snapshot at the same time. Otherwise keep the
    // first observation so the row, heading and rank always agree.
    if (
      prev &&
      (prev.t > next.t || (prev.t === next.t && (prev.push || !next.push)))
    )
      return false;
    book.set(next.id, next);
    return true;
  }
  function rank(ids, book, order, now = Date.now()) {
    const count = { up: 0, flat: 0, down: 0, missing: 0 };
    const rows = ids.map((id) => {
      const item = book.get(id);
      const quote = item && fresh(item.t, now) ? item : null;
      const status = !quote
        ? "missing"
        : quote.percent > 0
          ? "up"
          : quote.percent < 0
            ? "down"
            : "flat";
      count[status]++;
      return { id, quote, status };
    });
    if (order !== "original")
      rows.sort((a, b) => {
        if (!a.quote || !b.quote) return +!!b.quote - +!!a.quote;
        return (
          (order === "gainers" ? -1 : 1) * (a.quote.percent - b.quote.percent)
        );
      });
    return { count, rows };
  }
  const pct = (n) =>
    n === 0
      ? "0.00%"
      : (n > 0 ? "+" : "−") +
        (Math.abs(n) < 0.005 ? "<0.01" : Math.abs(n).toFixed(2)) +
        "%";
  const clock = (t) =>
    new Date(t).toLocaleTimeString("zh-CN", { hour12: false });
  const amount = (n) =>
    n >= 1e8
      ? (n / 1e8).toFixed(2) + " 亿"
      : n >= 1e4
        ? (n / 1e4).toFixed(2) + " 万"
        : fmt(n);
  function install(request) {
    let socket,
      reconnect = 0,
      after = 0,
      lastPacket = 0,
      sourceKey = "",
      generation = 0,
      task,
      timer,
      selectedTrade,
      alive = true;
    const book = new Map(),
      board = $("items"),
      heading = $("day"),
      order = $("dayOrder"),
      counts = $("breadth");
    let wanted = new Set(),
      nodes = new Map(),
      sequence = [],
      ranked = "",
      held = false;
    const eligible = () =>
      alive && !S.locked && !document.hidden && !S.blind && !$("watch").hidden;
    // Only this row receives the same trade as the chart. The 24h percentage
    // and rank always belong to the rolling statistics, even during a spike.
    function writeRow(id, q, status, now) {
      const cell = nodes.get(id).lastElementChild;
      const trade =
        selectedTrade?.id === id &&
        S.current?.id === id &&
        now - selectedTrade.t <= 15000
          ? selectedTrade
          : null;
      const stamp = [
        q?.t,
        q?.price,
        q?.push,
        trade?.price,
        trade?.t,
        book.has(id),
      ].join(":");
      if (cell.dataset.stamp === stamp) return;
      cell.dataset.stamp = stamp;
      cell.className = "movement " + status;
      const price = trade?.price ?? q?.price;
      const change = q ? pct(q.percent) : book.has(id) ? "已过期" : "待核对";
      cell.innerHTML =
        "<b>" + fmt(price) + "</b><small>" + esc(change) + "</small>";
      cell.title =
        (trade ? "成交 " + clock(trade.t) + " · " : "") +
        (q
          ? "24h " + (q.push ? "推送" : "快照") + " · " + clock(q.t)
          : "未计入涨跌");
    }
    document.addEventListener("atlas-trade", () => {
      const id = S.current?.id,
        q = S.quote;
      if (!eligible() || !nodes.has(id)) return;
      selectedTrade =
        ["push", "snapshot"].includes(q?.quality) && q.clock === "trade"
          ? { id, t: q.t, price: q.price }
          : null;
      const {
        rows: [row],
      } = rank([id], book, "original");
      writeRow(id, row.quote, row.status, Date.now());
    });
    function paint(force = false) {
      if (!eligible()) return;
      const now = Date.now();
      const { rows, count } = rank(
        sequence.filter((id) => !nodes.get(id).hidden),
        book,
        order.value,
        now,
      );
      for (const key of Object.keys(count)) {
        const field = $("count-" + key),
          value = String(count[key]);
        if (field.textContent !== value) field.textContent = value;
      }
      counts.hidden = !rows.length;
      for (const { id, quote, status } of rows)
        writeRow(id, quote, status, now);
      const key = rows.map((x) => x.id).join("/");
      if ((force || !held) && key !== ranked) {
        ranked = key;
        const before = visibleStocks();
        if (before.some((b, i) => b.dataset.instrument !== rows[i].id)) {
          const anchor = board.parentElement.scrollTop;
          for (const r of rows) board.append(nodes.get(r.id));
          board.parentElement.scrollTop = anchor;
        }
      }
      const id = S.current?.provider === "binance" && S.current.id;
      const q = book.get(id);
      heading.hidden = !id;
      const stamp =
        id + ":" + (q && fresh(q.t, now) ? q.t + ":" + q.push : "none");
      if (heading.dataset.stamp === stamp) return;
      heading.dataset.stamp = stamp;
      if (!id) {
        heading.replaceChildren();
        return;
      }
      if (!q || !fresh(q.t, now)) {
        heading.textContent = "24h · 等待有效行情";
        return;
      }
      heading.innerHTML =
        '<b class="' +
        (q.percent > 0 ? "up" : q.percent < 0 ? "down" : "flat") +
        '">24h ' +
        esc(pct(q.percent)) +
        "</b>" +
        "<span>高 <strong>" +
        fmt(q.high) +
        "</strong></span><span>低 <strong>" +
        fmt(q.low) +
        "</strong></span>" +
        "<span>成交额 <strong>" +
        amount(q.amount) +
        " USDT</strong></span><span>" +
        (q.push ? "推送" : "快照") +
        " " +
        clock(q.t) +
        "</span>";
    }
    function closeSocket() {
      const old = socket;
      socket = null;
      old?.close();
    }
    function stop() {
      generation++;
      closeSocket();
      clearInterval(timer);
      timer = null;
      sourceKey = "";
      selectedTrade = null;
      book.clear();
      wanted.clear();
      heading.hidden = counts.hidden = true;
      heading.replaceChildren();
      delete heading.dataset.stamp;
      for (const b of nodes.values()) {
        const cell = b.lastElementChild;
        cell.textContent = "—";
        cell.className = cell.title = "";
        delete cell.dataset.stamp;
      }
    }
    function listen(ids) {
      const key = ids.join("/");
      if (key === sourceKey && socket && Date.now() - lastPacket < 30000)
        return;
      // Keep the working stream during rapid searches, but retire a connection
      // immediately if a group change removed any of its contracts.
      if (Date.now() < reconnect) {
        if (socket && !sourceKey.split("/").every(id => wanted.has(id)))
          closeSocket();
        return;
      }
      closeSocket();
      if (!key) return;
      sourceKey = key;
      reconnect = Date.now() + 10000;
      lastPacket = Date.now();
      try {
        const link = (socket = new WebSocket(
          "wss://fstream.binance.com/market/stream?streams=" +
            ids.map((id) => id.toLowerCase() + "@miniTicker").join("/"),
        ));
        link.onerror = link.onclose = () => {
          if (link !== socket) return;
          reconnect = Date.now() + 15000;
          closeSocket();
        };
        const subscribed = new Set(ids);
        link.onmessage = (e) => {
          if (link !== socket || !eligible()) return;
          try {
            const next = decode(JSON.parse(e.data));
            if (
              next?.push &&
              subscribed.has(next.id) &&
              accept(book, next, wanted)
            )
              lastPacket = Date.now();
          } catch {
            /* Skip malformed events. */
          }
        };
      } catch {
        reconnect = Date.now() + 30000;
      }
    }
    async function snapshot() {
      if (task || Date.now() < after) return;
      const at = generation;
      after = Date.now() + 45000;
      try {
        task = request("ticker/24hr", 30000);
        const data = await task;
        if (at !== generation || !eligible() || !Array.isArray(data)) return;
        for (const x of data)
          if (wanted.has(x?.symbol) && !("data" in x) && !("stream" in x))
            accept(book, decode(x), wanted);
        paint();
      } catch {
        /* Keep fresh values only. */
      } finally {
        task = null;
      }
    }
    function tick() {
      if (!eligible()) return stop();
      const selected = S.current?.id;
      const symbols = [...wanted];
      // Use saved order, not the moving gain/loss ranking. Fill spare slots
      // with other group members so small groups keep the same connection.
      if (symbols.length <= 48) {
        listen(symbols.sort());
      } else {
        const priority = new Set();
        if (wanted.has(selected)) priority.add(selected);
        for (const id of symbols)
          if (!nodes.get(id)?.hidden) priority.add(id);
        for (const id of symbols) priority.add(id);
        listen([...priority].slice(0, 48).sort());
      }
      if (symbols.some((id) => Date.now() - (book.get(id)?.t || 0) > 20000))
        snapshot();
      paint();
    }
    function refresh() {
      if (!eligible()) return stop();
      if (!S.quote || selectedTrade?.id !== S.current?.id) selectedTrade = null;
      const list = [...board.querySelectorAll("button[data-instrument]")];
      if (
        list.length !== nodes.size ||
        list.some((b) => nodes.get(b.dataset.instrument) !== b)
      ) {
        nodes = new Map(list.map((b) => [b.dataset.instrument, b]));
        sequence = [...nodes.keys()];
        ranked = "";
      }
      const ids = sequence.filter((id) => contract(id));
      if (S.current?.provider === "binance" && contract(S.current.id))
        ids.push(S.current.id);
      wanted = new Set(ids);
      for (const id of book.keys()) if (!wanted.has(id)) book.delete(id);
      if (!wanted.size) return stop();
      if (!timer) timer = setInterval(tick, 1000);
      tick();
      paint(true);
    }
    board.addEventListener("pointerenter", (e) => {
      if (e.pointerType === "mouse") held = true;
    });
    board.addEventListener("pointerleave", () => {
      held = false;
      paint();
    });
    board.addEventListener("pointerdown", () => {
      held = true;
    });
    for (const name of ["pointercancel", "pointerup"])
      board.addEventListener(name, (e) => {
        if (e.pointerType !== "mouse") held = false;
      });
    order.onchange = () => paint(true);
    document.addEventListener("atlas-list", refresh);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pagehide", () => {
      alive = false;
      stop();
    });
    window.addEventListener("pageshow", () => {
      (selectedTrade, (alive = true));
      refresh();
    });
    window.addEventListener("atlas-lock", () => {
      alive = false;
      stop();
    });
  }
  return { decode, accept, rank, install };
})();
