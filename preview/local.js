/* Standalone owner preview. No login emulation, no synthetic quotes, no service credentials. */
"use strict";
globalThis.Trial = (() => {
  const key = "atlas.trial.1",
    actions = [
      "discover",
      "watch",
      "quote",
      "bars",
      "depth",
      "derive",
      "store",
      "notify",
    ];
  const seed = [
    "BTC",
    "ETH",
    "XAU",
    "NVDA",
    "SOXL",
    "PONS",
    "MU",
    "MINIMAX",
    "MON",
    "BTW",
    "MRNA",
    "INTC",
    "ZHIPU",
    "CRCL",
  ].map((x) => x + "USDT");
  const defaults = {
    rev: 0,
    groups: [{ id: "home", name: "我的自选", default: true, items: seed }],
    settings: {},
    notes: [],
    alerts: [],
    mail: [],
    history: {},
    extra: [],
  };
  const read = () =>
    JSON.parse(localStorage.getItem(key) || JSON.stringify(defaults));
  function write(d) {
    localStorage.setItem(key, JSON.stringify(d));
  }
  const fail = (message, status = 422, transient = false) => {
    throw Object.assign(Error(message), { status, transient });
  };
  const check = (n, h) => {
    if (h["If-Match"] !== '"' + n + '"') fail("内容已变更，请重新打开", 412);
  };
  const uid = () => crypto.randomUUID(),
    unique = (arr) => [...new Set(arr)];
  const flat = (gs) => unique(gs.flatMap((g) => g.items));
  const directory = new Map(AtlasInstruments.defaults),
    csvs = new Map(),
    tasks = new Map();
  function obj(id) {
    const m = directory.get(id + ".P");
    if (!m) return csvs.get(id)?.item;
    return {
      code: id,
      id,
      name: m.name,
      native_symbol: id,
      provider: "binance",
      kind: "perpetual",
      market: "perp",
      quote_ccy: "USDT",
      step: m.tick,
      tick: m.tick,
      actions,
      available: true,
    };
  }
  const groupView = (d) => ({
    groups: d.groups.map((g) => ({
      ...g,
      items: g.items.map((x) => obj(x) || { id: x, code: x, available: false }),
    })),
    total: flat(d.groups).length,
    revision: d.rev,
    authz_version: 1,
  });
  const timeMS = () => Date.now();
  const requests = new Map(),
    recent = new Map();
  let blocked = 0;
  function retryDeadline(res, now) {
    const value = res.headers?.get("Retry-After")?.trim() || "";
    if (/^\d+$/.test(value)) {
      const deadline = now + Number(value) * 1000;
      return Number.isSafeInteger(deadline) ? deadline : 0;
    }
    // Date.parse alone accepts non-HTTP values such as signed numbers.
    const date = Date.parse(value);
    return Number.isFinite(date) && new Date(date).toUTCString() === value ? date : 0;
  }
  function limited(now, status) {
    const left = Math.ceil((blocked - now) / 1000);
    const code = status ? "（" + status + "）" : "";
    const message = "币安暂时限制访问" + code + "，请在 " + left + " 秒后重试";
    throw Object.assign(Error(message), { status: 503, retryAt: blocked });
  }
  async function request(path, ttl) {
    return (await requestEntry(path, ttl)).body;
  }
  async function requestEntry(path, ttl = 500, revalidate = false) {
    // A review must not compare the original alert with its own cached response.
    // Keep in-flight deduplication and the exchange cooldown even on retry.
    if (revalidate) recent.delete(path);
    const cached = recent.get(path), started = timeMS();
    if (cached && cached.started <= started && cached.until > started) return cached;
    if (requests.has(path)) return requests.get(path);
    if (blocked > started) limited(started);
    const job = (async () => {
      try {
        const res = await fetch("https://fapi.binance.com/fapi/v1/" + path, {
          credentials: "omit",
          cache: "no-store",
          referrerPolicy: "no-referrer",
          signal: AbortSignal.timeout(8500),
        });
        if (!res.ok) {
          if ([418, 429, 403, 451].includes(res.status)) {
            // Concurrent frame requests may finish in any order.
            const now = timeMS();
            blocked = Math.max(blocked, now + 60000);
            if (res.status === 418 || res.status === 429) {
              blocked = Math.max(blocked, retryDeadline(res, now));
              limited(now, res.status);
            }
          }
          fail(
            [403, 451].includes(res.status)
              ? "当前网络或地区无法访问币安合约行情"
              : "币安暂未返回数据（" + res.status + "）",
            503,
            res.status >= 500,
          );
        }
        const body = await res.json();
        const entry = { body, started, until: timeMS() + ttl };
        if (recent.size > 90) recent.delete(recent.keys().next().value);
        recent.set(path, entry);
        return entry;
      } catch (e) {
        if (e.status) throw e;
        fail("无法连接币安合约行情，请检查网络后重试", 503,
          ["TypeError", "TimeoutError"].includes(e.name));
      }
    })();
    requests.set(path, job);
    try {
      return await job;
    } finally {
      requests.delete(path);
    }
  }
  function valid(id) {
    if (
      !directory.has(id + ".P") ||
      !new RegExp("^[A-Z0-9]{1,24}USDT$").test(id)
    )
      fail("当前合约不可用");
  }
  const trades = new Map();
  // One clock per contract across snapshots, live streams and reconnects.
  // Keep the first observation at a given millisecond, just like price alerts.
  function rememberTrade(id, next, now) {
    const last = trades.get(id);
    if (last && last.t <= now + 5000 && last.t >= next.t) return last;
    trades.set(id, next);
    return next;
  }
  async function quote(id) {
    valid(id);
    const hit = trades.get(id), started = timeMS();
    if (hit?.quality === "push" && hit.t <= started + 5000 && started - hit.t < 10000)
      return hit;
    let rows;
    try {
      rows = await request("trades?symbol=" + id + "&limit=1", 2500);
    } catch (error) {
      // A transport failure must not erase a crossing already observed on
      // the live stream. Never recycle the pre-request sample or a refusal.
      const live = trades.get(id), now = timeMS();
      if (
        error.transient && live?.quality === "push" &&
        live.t > (hit?.t ?? 0) && live.t <= now + 5000 && now - live.t <= 15000
      ) return live;
      throw error;
    }
    const raw = Array.isArray(rows) && rows.length === 1 && rows[0];
    const now = timeMS();
    if (
      !raw ||
      !AtlasPerps.positive(raw.price) ||
      !Number.isSafeInteger(raw.time) ||
      raw.time <= 0 ||
      raw.time > now + 5000
    )
      fail("成交价待核对");
    // A newer push may have arrived while the snapshot was in flight.
    const latest = rememberTrade(id, {
      price: Number(raw.price),
      t: raw.time,
      clock: "trade",
      basis: "last",
      quality: "snapshot",
    }, now);
    return now - latest.t > 15000 ? { ...latest, quality: "stale" } : latest;
  }
  const barLimit = 499, closeGrace = 1000;
  function historyCutoff(ms) {
    if (!Number.isSafeInteger(ms) || ms <= 0 || ms > timeMS())
      fail("请选择有效的历史截止时间");
    return ms;
  }
  // Request only complete periods, so an unfinished candle cannot displace
  // the oldest row when the journal saves the actual close as its cursor.
  function replayBoundary(frame, cutoff) {
    const t = Math.min(cutoff, timeMS() - closeGrace);
    if (frame === "1M") {
      const date = new Date(t);
      return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
    }
    const width = AtlasFeed.next(0, frame);
    const anchor = frame === "1w" ? Date.UTC(1970, 0, 5) : 0; // Monday UTC
    return anchor + Math.floor((t - anchor) / width) * width;
  }
  async function bars(id, frame, before, revalidate = false) {
    if (csvs.has(id)) {
      const file = csvs.get(id);
      if (frame !== file.frame) fail("请重新导入此周期");
      return {
        bars: file.rows.filter((r) => !before || r.end <= before),
        quality: "ok",
        session: "file",
        authz_version: 1,
      };
    }
    valid(id);
    AtlasFeed.next(0, frame);
    const entry = await requestEntry(
      "klines?symbol=" +
        id +
        "&interval=" +
        frame +
        "&limit=" + barLimit +
        (before ? "&endTime=" + (before - 1) : ""),
      before ? 90000 : 4000,
      revalidate,
    );
    const raw = entry.body;
    if (!Array.isArray(raw) || !raw.length) fail("无该时段历史");
    // Binance close times are inclusive. Check both timestamps before
    // excluding a candle, without reading later prices or mutating the cache.
    const windowRows = before
      ? raw.filter((row) => {
          if (!Array.isArray(row)) fail("历史数据不可用");
          const start = row[0], close = row[6];
          if (
            !Number.isSafeInteger(start) || start <= 0 ||
            !Number.isSafeInteger(close) || close < start ||
            close >= 8640000000000000 ||
            close + 1 !== AtlasFeed.next(start, frame)
          ) fail("K 线周期不符");
          return close < before;
        })
      : raw;
    if (!windowRows.length) fail("无更早的完整柱");
    const now = timeMS();
    const data = AtlasFeed.history(windowRows, frame, now)
      .map((r) => ({ ...r, end: AtlasFeed.next(r.t, frame) }));
    // Match AtlasFeed.history's one-second grace. A slow response or cache
    // hit cannot turn an earlier observation into proof of a final close.
    const last = data.at(-1), confirmAt = last.end + closeGrace;
    if (entry.started < confirmAt) {
      last.closed = false;
      entry.until = Math.min(entry.until, confirmAt);
    }
    const quality = !before && last.end < now - 15000 ? "stale" : "ok";
    return { bars: data, quality, session: "contract", authz_version: 1 };
  }
  // The next candle can arrive before the previous one's final update.
  // Keep their event clocks separate and local to this connection.
  function candleSequence(frame) {
    let current, previous;
    function aligned(t, width) {
      if (frame === "1M") return AtlasFeed.next(t - 1, frame) === t;
      if (frame === "1w") return t % 86400000 === 0 && new Date(t).getUTCDay() === 1;
      return t % width === 0;
    }
    return (bar, event) => {
      if (
        !aligned(bar.t, bar.end - bar.t) ||
        event < bar.t ||
        (bar.closed && event < bar.end - 1)
      ) return false;

      const late = current && bar.t < current.t;
      if (late && (!bar.closed || bar.end !== current.t)) return false;
      const prior = late ? previous : current;
      if (prior?.t === bar.t) {
        if (event < prior.event || (prior.closed && !bar.closed)) return false;
        if (event === prior.event && (prior.closed || !bar.closed)) return false;
        if (!prior.closed && bar.v < prior.v) return false;
      }

      const next = { t: bar.t, end: bar.end, closed: bar.closed, v: bar.v, event };
      if (late) previous = next;
      else {
        if (current?.t !== bar.t)
          previous = current?.end === bar.t ? current : undefined;
        current = next;
      }
      return true;
    };
  }
  class Feed {
    constructor(url) {
      const params = new URL(url, location.href).searchParams,
        id = params.get("instrument_id"),
        f = params.get("frame");
      valid(id);
      const key = id + ".P", sym = id.toLowerCase();
      const tradeStream = sym + "@aggTrade", barStream = sym + "@kline_" + f;
      const acceptCandle = candleSequence(f);
      const socket = (this.socket = new WebSocket(
        "wss://fstream.binance.com/market/stream?streams=" +
          tradeStream + "/" + barStream,
      ));
      const lost = () => {
        if (!this.closed) this.onerror?.();
      };
      const heartbeat = () => {
        clearTimeout(this.timer);
        this.timer = setTimeout(lost, 25000);
      };
      heartbeat();
      socket.onerror = socket.onclose = lost;
      socket.onmessage = (ev) => {
        if (this.closed) return;
        try {
          const msg = JSON.parse(ev.data),
            d = msg.data,
            now = timeMS();
          if (
            d?.s !== id ||
            !Number.isSafeInteger(d.E) ||
            now - d.E > 15000 || d.E > now + 5000 ||
            ("st" in d && d.st !== 1 && d.st !== "1")
          )
            return;
          const trade = d.e === "aggTrade" && msg.stream === tradeStream;
          const candle = d.e === "kline" && msg.stream === barStream;
          if (!trade && !candle) return;
          // The watchlist may be restored before exchangeInfo arrives.
          // Only the exchange directory can admit a non-default contract.
          if (!AtlasPerps.has(key)) {
            if (AtlasPerps.lookup(key) !== key) return;
            AtlasPerps.enroll(key);
          }
          if (!AtlasPerps.available(key)) return;
          const out = { version: 1 };
          if (trade) {
            const packet = AtlasPerps.packet(msg, key, now);
            if (
              !packet ||
              packet.kind !== "trade" ||
              now - packet.value.t > 15000
            )
              return;
            out.quote = {
              price: packet.value.price,
              t: packet.value.t,
              clock: "trade",
              basis: "last",
              quality: "push",
            };
            if (rememberTrade(id, out.quote, now) !== out.quote) return;
          } else {
            const x = d.k;
            if (
              x.s !== id ||
              x.i !== f ||
              x.T + 1 !== AtlasFeed.next(x.t, f) ||
              x.t > now + 5000
            )
              return;
            if (x.x && x.T >= now) return;
            out.bar = {
              ...AtlasFeed.binanceBar(x.t, x.o, x.h, x.l, x.c, x.v, x.x),
              end: x.T + 1,
            };
            if (!acceptCandle(out.bar, d.E)) return;
          }
          heartbeat();
          this.onmessage?.({ data: JSON.stringify(out) });
        } catch {}
      };
    }
    close() {
      this.closed = true;
      clearTimeout(this.timer);
      this.socket.onclose = this.socket.onerror = this.socket.onmessage = null;
      this.socket.close();
    }
  }
  function watch(d, path, b, h) {
    const groups = d.groups,
      before = flat(groups),
      preview = path.endsWith("/preview"),
      tail = path.slice("me/watchlists".length).split("/")[1];
    if (!preview) check(d.rev, h);
    const group = (k) =>
      groups.find((g) => g.id === k) || fail("请重新选择分组", 404);
    const result = {
      invalid: [],
      valid: [],
      added_links: 0,
      unchanged_links: 0,
    };
    if (b.name !== undefined) {
      const name = b.name.trim();
      if (
        !name ||
        name.length > 20 ||
        groups.some((g) => g.name === name && g.id !== tail)
      )
        fail("请填写不重复的组名");
      if (tail) {
        if (group(tail).default) fail("默认组不可改名");
        group(tail).name = name;
      } else groups.push({ id: uid(), name, items: [] });
    } else if (b.op === "remove" || path.endsWith("/remove")) {
      const g = group(b.list_id || tail);
      if (g.default) fail("默认组不可删除");
      groups.splice(groups.indexOf(g), 1);
      result.unique = g.items.filter((i) => !flat(groups).includes(i));
      result.alerts = d.alerts.filter((a) =>
        result.unique.includes(a.instrument),
      ).length;
      if (b.destination !== "detach")
        group("home").items.push(...result.unique);
    } else if (b.op === "order_lists") d.groups = b.list_ids.map(group);
    else if (b.op === "order_items") group(b.list_id).items = b.instrument_ids;
    else if (b.op === "clear") group(b.list_id).items = [];
    else {
      const ids = unique(b.instrument_ids || []);
      if (!ids.length) fail("请先选择品种");
      if (["copy", "add", "move"].includes(b.op)) {
        if (!b.list_ids?.length) fail("请选择目标分组");
        result.valid = ids.filter((x) => directory.has(x + ".P"));
        result.invalid = ids.filter((x) => !result.valid.includes(x));
        if (b.op === "move")
          group(b.source_id).items = group(b.source_id).items.filter(
            (x) => !result.valid.includes(x),
          );
        for (const k of b.list_ids)
          for (const x of result.valid) {
            const items = group(k).items;
            if (items.includes(x)) result.unchanged_links++;
            else {
              items.push(x);
              result.added_links++;
            }
          }
      } else if (["remove_everywhere", "detach"].includes(b.op)) {
        for (const g of b.op === "detach" ? [group(b.list_id)] : groups)
          g.items = g.items.filter((x) => !ids.includes(x));
      } else fail("不支持此操作");
    }
    result.added_distinct = flat(groups).filter(
      (x) => !before.includes(x),
    ).length;
    result.over_limit =
      groups.length > 20 ||
      flat(groups).length > 200 ||
      groups.some((g) => g.items.length > 100);
    if (!preview) {
      if (result.over_limit) fail("每人 20 组、200 只，每组最多 100 只");
      d.extra = flat(groups)
        .filter((x) => !AtlasInstruments.defaults.has(x + ".P"))
        .map((x) => [x + ".P", directory.get(x + ".P")])
        .filter((x) => x[1]);
      d.rev++;
      write(d);
    }
    return result;
  }
  function events(rows, id) {
    if (rows.length < 16) return [];
    return AtlasEngine.analyse(rows, obj(id).step).events.map(
      ({ kind, t, c, title, i, zone: z, ratio, atr, origin }) => ({
        kind,
        t,
        c,
        title,
        i,
        ratio,
        atr,
        low: z.low,
        high: z.high,
        side: z.side,
        a: rows[z.a].t,
        b: rows[z.b].t,
        origin: origin == null ? null : rows[origin].t,
        confirmed: rows[i].end,
      }),
    );
  }
  async function history(id, f, before, revalidate = false) {
    const data = await bars(id, f, before, revalidate);
    if (data.quality !== "ok") fail("数据过期，暂停解读");
    const rows = data.bars.filter(
      (r) => r.closed && (!before || r.end <= before),
    );
    if (!rows.length) fail("暂无完整历史");
    return rows;
  }
  async function replayDigest(rows) {
    const bytes = new TextEncoder().encode(JSON.stringify(rows));
    const hash = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, "0")).join("");
  }
  async function handle(method, url, b, h = {}) {
    const d = read(),
      [path, qs] = url.slice(8).split("?"),
      q = new URLSearchParams(qs),
      id = q.get("instrument_id"),
      frame = q.get("frame"),
      get = method === "GET";
    if (path === "me")
      return {
        role: "member",
        user: { display_name: "本机体验" },
        site: { name: "烛图" },
      };
    if (path === "me/preferences") return { reverse_colors: false };
    if (path === "me/capabilities")
      return {
        authz_version: 1,
        markets: [
          {
            provider: "binance",
            market: "perp",
            actions,
            instruments: "ALL",
            denied: [],
          },
        ],
      };
    if (path === "instruments") {
      const s = (q.get("q") || "").toUpperCase();
      return {
        items: Array.from(directory.keys(), (k) => obj(k.slice(0, -2)))
          .filter((x) => x.id.includes(s) || x.name.toUpperCase().includes(s))
          .sort(
            (a, b) =>
              +(b.id === s || b.id === s + "USDT") -
              +(a.id === s || a.id === s + "USDT"),
          )
          .slice(0, 100),
      };
    }
    if (path.startsWith("me/watchlists"))
      return get ? groupView(d) : watch(d, path, b, h);
    if (path === "me/changes")
      return { refresh: d.rev !== Number(q.get("since")) };
    if (path === "quotes")
      return {
        quotes: { [id]: await quote(id) },
        authz_version: 1,
        session: "contract",
      };
    if (path === "bars") {
      const raw = q.get("before");
      if (raw !== null && !/^\d+$/.test(raw)) fail("历史截止时间无效");
      const before = raw === null ? undefined : historyCutoff(Number(raw));
      return bars(id, frame, before, h["Cache-Control"] === "no-cache");
    }
    if (path === "depth") {
      valid(id);
      const book = await request("depth?symbol=" + id + "&limit=5");
      if (
        !book.bids?.length ||
        !book.asks?.length ||
        Math.abs(timeMS() - book.T) > 15000
      )
        fail("盘口过期或不可用");
      return { depth: book };
    }
    if (path.startsWith("me/settings/")) {
      const k = url.slice(8),
        entry = d.settings[k] || {
          revision: 0,
          value: ["me/settings/templates", "me/settings/filters"].includes(path)
            ? []
            : null,
        };
      if (!get) {
        check(entry.revision, h);
        if (
          b.value?.frames &&
          (!b.value.frames.length || b.value.frames.length > 4)
        )
          fail("请选择 1 至 4 个周期");
        if (Array.isArray(b.value) && b.value.length > 10)
          fail("最多保存 10 套");
        if (
          Array.isArray(b.value) &&
          new Set(b.value.map((x) => x.name)).size !== b.value.length
        )
          fail("名称不能重复");
        entry.value = b.value;
        entry.revision++;
        d.settings[k] = entry;
        write(d);
      }
      return entry;
    }
    if (path === "me/replay") {
      const cutoff = historyCutoff(b.cutoff);
      const file = csvs.has(b.instrument);
      const before = file ? cutoff : replayBoundary(b.frame, cutoff);
      if (before <= 0) fail("暂无完整历史");
      const rows = await history(b.instrument, b.frame, before, !!b.digest);
      if (b.digest && rows.at(-1).end !== cutoff)
        fail("历史版本已变化，仅能查看原文");
      const digest = await replayDigest(rows);
      if (b.digest && digest !== b.digest) {
        // Earlier full pages could contain 498 completed bars plus one
        // forming bar. Restore exactly those 498 only on an exact match.
        if (!file && rows.length === barLimit) {
          const original = rows.slice(1);
          if (await replayDigest(original) === b.digest)
            return { bars: original, digest: b.digest, cutoff };
        }
        fail("历史版本已变化，仅能查看原文");
      }
      return { bars: rows, digest, cutoff: rows.at(-1).end };
    }
    if (path === "me/journal") {
      if (get)
        return {
          entries: d.notes.map((n) => ({
            ...n,
            available: !!obj(n.instrument),
          })),
        };
      const note = d.notes.find((x) => x.id === b.id);
      if (b.id) {
        if (!note) fail("笔记已删除");
        check(note.revision, h);
        if (method === "DELETE") d.notes.splice(d.notes.indexOf(note), 1);
        else {
          if (!b.text.trim() || b.text.length > 1000)
            fail("请填写 1 至 1000 字");
          note.updates.push({ at: timeMS(), text: b.text });
          note.revision++;
        }
      } else {
        if (!b.observation.trim() || !b.against.trim())
          fail("请填好判断与反证");
        b.id = uid();
        d.notes.unshift({ ...b, at: timeMS(), updates: [], revision: 1 });
      }
      write(d);
      return { id: b.id };
    }
    if (path === "me/events") {
      const k = id + "/" + frame;
      if (!get) {
        const rows = await history(id, frame),
          log = events(rows, id).filter((e) => e.i >= 140),
          fresh = read(),
          list = fresh.history[k] || [],
          current = new Map(list.map((x) => [x.id, x])),
          at = timeMS(),
          seen = new Set();
        for (const e of log) {
          const tag = [e.kind, e.t, e.a, e.b, e.origin].join("/"),
            prior = current.get(tag);
          seen.add(tag);
          delete e.i;
          if (JSON.stringify(prior?.data) !== JSON.stringify(e))
            list.push({
              id: tag,
              at,
              t: e.t,
              revision: (prior?.revision || 0) + 1,
              status: prior ? "修订" : "确认",
              data: e,
            });
        }
        for (const x of current.values())
          if (
            x.data &&
            x.t >= rows[140]?.t &&
            x.t <= rows.at(-1).t &&
            !seen.has(x.id)
          )
            list.push({
              id: x.id,
              t: x.t,
              revision: x.revision + 1,
              at,
              status: "撤回",
              data: null,
            });
        fresh.history[k] = list.slice(-300);
        write(fresh);
      }
      return { rule: "结构 1", history: read().history[k] || [] };
    }
    if (path === "me/scans") {
      const items = flat(
        d.groups.filter((g) => b.group === "all" || b.group === g.id),
      );
      if (
        !items.length ||
        items.length > 100 ||
        !b.events.length ||
        b.recent < 1 ||
        b.recent > 30
      )
        fail("需选择有效分组、事件与最近 1 至 30 根收盘柱");
      const id = uid();
      tasks.clear();
      tasks.set(id, { ...b, items, t: timeMS() });
      return { id, items };
    }
    if (path === "me/scans/cancel") {
      tasks.delete(b.id);
      return {};
    }
    if (path === "me/scans/evaluate") {
      const task = tasks.get(q.get("id")),
        x = q.get("instrument");
      if (!task?.items.includes(x)) fail("任务已取消");
      const rows = (await history(x, task.frame)).filter(
        (e) => e.end <= task.t,
      );
      if (rows.length < 141) fail("预热数据不足");
      const match = events(rows, x).findLast(
        (e) =>
          e.i >= rows.length - task.recent &&
          task.events.includes(e.kind) &&
          (!task.volume || e.ratio >= 1.5),
      );
      return { match, frame: task.frame, quality: "ok" };
    }
    if (path === "me/alerts") {
      if (get)
        return {
          rules: d.alerts.map((a) => {
            const last = previous(a);
            return {
              ...a,
              allowed: !!obj(a.instrument),
              ...(a.mode === "confluence"
                ? {
                    check: {
                      end: last?.base?.end ?? null,
                      pending: !!last?.pending,
                    },
                  }
                : {}),
            };
          }),
        };
      if (b.id) {
        const a = d.alerts.find((a) => a.id === b.id);
        if (!a) fail("规则不存在");
        check(a.revision, h);
        prior.delete(a.id);
        if (method === "DELETE") d.alerts.splice(d.alerts.indexOf(a), 1);
        else {
          a.revision++;
          a.enabled = b.enabled;
        }
      } else {
        if (
          !obj(b.instrument) ||
          d.alerts.length >= 50 ||
          !(b.cooldown >= 1 && b.cooldown <= 1440) ||
          b.quiet.some((x) => x < 0 || x > 23)
        )
          fail("请检查品种、冷却时间与静默时段");
        if (
          b.mode === "confluence" &&
          (!AtlasSubscription.accepts(b) ||
            obj(b.instrument)?.provider !== "binance" ||
            obj(b.instrument)?.market !== "perp")
        )
          fail("请选择币安永续及有效的共振条件");
        if (
          "price" in b &&
          (!(b.price > 0) ||
            Math.abs(
              b.price / obj(b.instrument).step -
                Math.round(b.price / obj(b.instrument).step),
            ) > 1e-6)
        )
          fail("价格不符合合约步长");
        new Intl.DateTimeFormat("en", { timeZone: b.zone });
        d.alerts.push({ ...b, id: uid(), revision: 1, enabled: true });
      }
      write(d);
      return {};
    }
    if (path === "me/inbox") {
      if (!get) {
        const m = d.mail.find((x) => x.id === b.id);
        if (m) m.read = true;
        write(d);
      }
      const unread = d.mail.filter((x) => !x.read);
      return q.has("summary")
        ? {
            unread: unread.length,
            last: Math.max(
              0,
              ...unread.filter((x) => !x.quiet).map((x) => x.at),
            ),
          }
        : { messages: d.mail };
    }
    fail("此功能需要正式账户服务");
  }
  const prior = new Map();
  let polling = false,
    generation = 0;
  function forget() {
    generation++;
    prior.clear();
  }
  function previous(rule) {
    const entry = prior.get(rule.id);
    return entry?.revision === rule.revision ? entry : null;
  }
  function planSubscriptions(rules) {
    const ts = timeMS(), cut = AtlasConfluence.boundary("15m", ts);
    const contracts = new Map(), due = new Map();
    if (ts < cut + AtlasSubscription.grace) return due;
    // Plan before the first read. A retry must bypass the 90s cache even
    // when a newly enabled rule occurs first in the list.
    for (const rule of rules) {
      if (rule.mode !== "confluence") continue;
      const old = previous(rule);
      if (old?.base?.end >= cut || old?.retry > ts) continue;
      const batch = contracts.get(rule.instrument) ?? { cut, fresh: false };
      if (old?.pending) batch.fresh = true;
      contracts.set(rule.instrument, batch);
      due.set(rule.id, batch);
    }
    return due;
  }
  async function snapshot(id, cut, fresh) {
    const C = AtlasConfluence;
    const data = await Promise.all(
      C.frames.map(async (f) => [
        f,
        await bars(id, f, C.boundary(f, cut), fresh),
      ]),
    );
    const { base } = await AtlasSubscription.capture(
      obj(id),
      Object.fromEntries(data),
      cut,
    );
    return base;
  }
  async function observe(a, old, seq, batch) {
    if (!batch) return;
    try {
      // Start lazily to preserve the request rate. Share even rejected reads.
      batch.read ??= snapshot(a.instrument, batch.cut, batch.fresh);
      return AtlasSubscription.evaluate(a, old?.base, await batch.read);
    } catch (error) {
      if (seq === generation && !S.blind && !document.hidden) {
        // A local refusal during an existing cooldown isn't another failed
        // exchange read. Keep the deadline even for newly enabled rules.
        batch.retry ??= error?.retryAt ?? timeMS() + 60000;
        prior.set(a.id, {
          revision: a.revision,
          base: old?.base,
          pending: true,
          retry: batch.retry,
        });
      }
    }
  }
  async function poll() {
    if (polling || document.hidden || S.blind) return;
    polling = true;
    const seq = generation;
    try {
      const rules = read().alerts.filter((x) => x.enabled);
      const due = planSubscriptions(rules);
      for (const a of rules) {
        if (seq !== generation || S.blind || document.hidden) break;
        try {
          const old = previous(a);
          let sample, hit, result;
          if (a.mode === "confluence") {
            result = await observe(a, old, seq, due.get(a.id));
            if (!result) continue;
            sample = result.sample;
          } else if ("price" in a) {
            const t = await quote(a.instrument);
            if (t.quality === "stale") throw Error();
            // Do not let duplicate or delayed trades move the crossing baseline.
            if (old && t.t <= old.t) continue;
            sample = { price: t.price, t: t.t };
            hit =
              a.mode === "up_price"
                ? old?.price < +a.price && t.price >= +a.price
                : old?.price > +a.price && t.price <= +a.price;
          } else {
            const rows = await history(a.instrument, a.frame);
            sample = { t: rows.at(-1).t };
            const matching =
              rows.length < 141
                ? []
                : events(rows, a.instrument).filter(
                    (e) => e.i === rows.length - 1 && a.mode === e.kind,
                  );
            hit = matching.length > 0;
            if (hit && AtlasReview.direction(a.mode)) sample.signals = matching;
          }
          if (seq !== generation || S.blind || document.hidden) break;
          const at = timeMS();
          if (result) {
            prior.set(a.id, { base: result.base, revision: a.revision });
            if (!sample) continue;
          } else {
            prior.set(a.id, { ...sample, revision: a.revision, at });
            if (!old || !hit || sample.t <= old.t || at - old.at > 45000)
              continue;
          }
          const d = read(),
            rule = d.alerts.find(
              (x) => x.id === a.id && x.revision === a.revision && x.enabled,
            );
          if (
            !rule ||
            d.mail.some(
              (m) =>
                m.rule === a.id &&
                (at - m.at < a.cooldown * 60000 ||
                  (result && m.sample?.t === sample.t)),
            )
          )
            continue;
          const [l, h] = a.quiet,
            hr = +new Intl.DateTimeFormat("en-GB", {
              hour: "2-digit",
              hourCycle: "h23",
              timeZone: a.zone,
            }).format(new Date(at));
          d.mail.unshift({
            rule: a.id,
            id: uid(),
            mode: a.mode,
            symbol: a.instrument,
            frame: a.frame,
            at,
            quiet: l <= h ? l <= hr && hr < h : hr >= l || hr < h,
            read: false,
            source: "币安永续",
            sample,
          });
          d.mail = d.mail.slice(0, 300);
          if (!a.repeat) {
            rule.enabled = false;
            rule.revision++;
            if (result)
              prior.set(a.id, { base: result.base, revision: rule.revision });
          }
          write(d);
        } catch {
          prior.delete(a.id);
        }
      }
    } finally {
      polling = false;
    }
  }
  function importFile() {
    panel(
      "导入本人已收盘 K 线",
      "<p>仅在内存里读取，刷新后清除。请输入原始周期，最多 5,000 根，时间采用带时区的 ISO 日期或 13 位毫秒数。</p><pre>time,open,high,low,close,volume</pre><label>周期" +
        frameSelect() +
        '</label><input type="file" id="csvdata" accept=".csv,text/csv">',
      [
        [
          "打开图表",
          async () => {
            const f = $("csvdata").files[0];
            if (!f || f.size > 1500000) fail("请选取 1.5 MB 内的 CSV");
            const frame = $("tf").value,
              rows = AtlasFeed.parseCSV(await f.text()).map((x) => ({
                ...x,
                end: AtlasFeed.next(x.t, frame),
              }));
            if (
              rows.length < 2 ||
              rows.at(-1).end > timeMS() ||
              rows.some((x, i) => i && rows[i - 1].end > x.t)
            )
              fail("请核对文件周期和已收盘时间");
            const places = Math.min(
              8,
              Math.max(
                0,
                ...rows.map((x) => String(x.c).split(".")[1]?.length || 0),
              ),
            );
            const item = {
              id: "csv-" + uid(),
              code: f.name.slice(0, 28),
              name: "本机文件",
              provider: "csv",
              kind: "csv",
              market: "csv",
              quote_ccy: "",
              step: 10 ** -places,
              actions: ["bars", "derive"],
              available: true,
            };
            csvs.set(item.id, { item, rows, frame });
            closePanel();
            await openSymbol(item, [frame]);
          },
          "primary",
        ],
      ],
    );
  }
  function profile() {
    panel(
      "个人体验 · 0.10.0-alpha.40",
      '<div class="card tint"><strong>仅保存在这台设备</strong><p>自选、画线、提醒和笔记保存在当前浏览器。没有连接多人账户服务。清理站点数据会移除本机记录。</p></div><p>BTC、黄金和美股相关代码对应币安 USDT 永续合约。无法连接时保留空图，不替换行情。前台提醒依赖网络和当前页面。</p><p>按 ↑ ↓ 切换筛选后的自选。涨跌幅来自合约 24 小时统计，更新时点可能与最新成交不同。鼠标停在榜单上时先固定顺序。</p><p>点「解读」查看关键位，回到「最新」可预填提醒。先核对触发价，再点保存。盲盘期间会暂停行情与提醒。</p><p>用「信号复盘」按区域核查突破、跌破。选择「回看确认」，拖动进度条逐根检查。只统计完整的 10 根收盘柱。</p><p>打开「多周期共振」，对照 15 分钟、1 小时、4 小时的支撑和压力。点价格区间可看两个触点。三周期数据不齐时暂停标注，CSV 与盲盘不参与。</p><p>「共振雷达」可扫描整个自选组，按收盘对比变化。前台跟踪在关闭面板后停止。展开某一行可核对来源、查看 K 线或预填价格提醒。</p><p>点「订阅共振」并保存后，可关闭雷达继续前台核对。切到后台、进入盲盘或刷新后，恢复时从新基准开始。到「提醒」展开站内消息，点「共振复盘」对照变化前后的历史 K 线、周期和触点。点「重新核对」可刷新历史，检查新消息发出后有无修订。</p>',
      [
        ["导入 CSV", importFile],
        [
          "导出本机资料",
          () => {
            const { groups, settings, notes } = read();
            download({ groups, settings, notes }, "KLineAtlas-local.json");
          },
          "primary",
        ],
      ],
    );
  }
  function connection(p, blind) {
    if (blind) forget();
    document.dispatchEvent(new Event("atlas-trade"));
    const el = $("connection");
    el.hidden = !!blind || p.status !== "offline" || p.rows.length > 0;
    if (el.hidden) return;
    el.replaceChildren();
    const message = document.createElement("div");
    message.textContent = p.note || "当前网络无法连接币安，请稍后再试。";
    el.append(
      message,
      btn("重新连接", () => openSymbol(S.current, S.frames, S.line), "primary"),
      btn("导入本人 CSV", importFile),
    );
  }
  function install() {
    for (const [k, v] of read().extra) directory.set(k, v);
    $("user").onclick = (e) => {
      e.preventDefault();
      profile();
    };
    $("localImport").onclick = importFile;
    TrialMarket.install(request);
    window.atlasApi = async (method, url, b, h) => {
      try {
        return Response.json(await handle(method, url, b, h));
      } catch (e) {
        return Response.json(
          { message: e.message || "请稍后再试" },
          { status: e.status || 422 },
        );
      }
    };
    const ctrl = new AbortController();
    AtlasPerps.discover(ctrl.signal)
      .then((map) => {
        for (const [k, v] of map) directory.set(k, v);
      })
      .catch(() => {});
    setInterval(poll, 12000);
    document.addEventListener("visibilitychange", forget);
  }
  return { install, handle, Feed, profile, connection, importFile, poll };
})();
