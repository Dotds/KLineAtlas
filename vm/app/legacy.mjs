// Reuse the same DOM-free calculators and evidence format as the workbench.
import { createHash, randomUUID, webcrypto } from "node:crypto";
import "./web/feeds.js";
import "./web/engine.js";
import "./web/review.js";
import "./web/confluence.js";
import "./web/radar.js";
import "./web/subscription.js";

// Node 18 doesn't always expose Web Crypto globally. Capture needs it to let
// the browser verify both historical windows when reviewing a subscription.
globalThis.crypto ??= webcrypto;
const { AtlasFeed: feed, AtlasEngine: engine, AtlasReview: review,
  AtlasConfluence: confluence, AtlasSubscription: subscription } = globalThis;
const titles = { up_price: "成交价上穿", down_price: "成交价下穿",
  confluence: "共振变化", ...engine.titles };
const priceMode = mode => mode === "up_price" || mode === "down_price";
const decimal = value => typeof value === "number" ||
  (typeof value === "string" && value.length <= 64 &&
   /^(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?$/.test(value));
const digest = text => createHash("sha256").update(text).digest("hex");
// A restart inside the polling tolerance still invalidates crossing baselines.
// Delivery cooldown and one-shot completion survive the restart.
const session = randomUUID();

export function normalizeRules(rules) {
  if (!Array.isArray(rules) || rules.length > 50) throw Error("最多保存 50 条提醒");
  const ids = new Set();
  return Array.from(rules, raw => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw Error("提醒格式无效");
    const { id, revision, enabled, instrument, frame, tick, mode, repeat, cooldown, quiet, zone } = raw;
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(id) ||
        Object.hasOwn(Object.prototype, id) || ids.has(id) ||
        !Number.isSafeInteger(revision) || revision < 1 ||
        typeof enabled !== "boolean" || typeof repeat !== "boolean")
      throw Error("提醒标识、版本或开关无效");
    ids.add(id);
    if (typeof instrument !== "string" || !/^[A-Z0-9]{1,24}USDT$/.test(instrument) ||
        !Number.isFinite(tick) || tick < 1e-12 || tick > 1000 ||
        typeof frame !== "string" || typeof mode !== "string" || !Object.hasOwn(titles, mode))
      throw Error("币安永续合约、价格步长或提醒条件无效");
    feed.next(0, frame);
    if (!Number.isInteger(cooldown) || cooldown < 1 || cooldown > 1440 ||
        !Array.isArray(quiet) || quiet.length !== 2 ||
        ![...quiet].every(n => Number.isInteger(n) && n >= 0 && n <= 23) ||
        typeof zone !== "string" || !/^[A-Za-z0-9_+./-]{1,80}$/.test(zone))
      throw Error("冷却、静默时段或时区无效");
    new Intl.DateTimeFormat("zh-CN", { timeZone: zone });
    const rule = { id, revision, enabled, instrument, frame, tick, mode, repeat,
      cooldown, quiet: [...quiet], zone };
    if (mode === "confluence") {
      if (!subscription.accepts(raw)) throw Error("共振订阅条件无效");
      return { ...rule, side: raw.side, change: raw.change };
    }
    if ("side" in raw || "change" in raw) throw Error("仅共振订阅可指定区域和变化");
    if (priceMode(mode)) {
      if (!decimal(raw.price)) throw Error("提醒价格无效");
      const price = Number(raw.price), units = price / tick, rounded = Math.round(units);
      if (!Number.isSafeInteger(rounded) || rounded <= 0 || Math.abs(units - rounded) > 1e-6)
        throw Error("提醒价格不符合合约步长");
      return { ...rule, price };
    }
    if ("price" in raw) throw Error("结构提醒不接受价格条件");
    return rule;
  });
}

// Binance timestamps are UTC. A close is represented by its exclusive end.
function boundary(frame, time) {
  if (frame === "1M") {
    const date = new Date(time);
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
  }
  const anchor = frame === "1w" ? Date.UTC(1970, 0, 5) : 0;
  const width = feed.next(0, frame);
  return anchor + Math.floor((time - anchor) / width) * width;
}

// A poll shares reads (including failures), a timeout and the exchange's
// backoff window. No cookies, user-selected host, redirection or private API.
function market(now, fetchImpl, blockedUntil) {
  const requests = new Map(), signal = AbortSignal.timeout(8500);
  async function read(path) {
    if (blockedUntil > now) throw Error("币安访问暂停");
    signal.throwIfAborted();
    const response = await fetchImpl("https://fapi.binance.com/fapi/v1/" + path, {
      signal, credentials: "omit", cache: "no-store", redirect: "error",
    });
    if (!response.ok) {
      if ([403, 418, 429, 451].includes(response.status)) {
        const header = response.headers?.get?.("Retry-After")?.trim() || "";
        const until = /^\d+$/.test(header) ? now + Number(header) * 1000 : Date.parse(header);
        blockedUntil = Math.max(blockedUntil, now + 60000, Number.isSafeInteger(until) ? until : 0);
      }
      throw Error("币安行情暂不可用");
    }
    return response.json();
  }
  function once(key, load) {
    if (!requests.has(key)) requests.set(key, load());
    return requests.get(key);
  }
  function trade(symbol) {
    const path = "trades?symbol=" + symbol + "&limit=1";
    return once(path, async () => {
      const data = await read(path);
      const row = Array.isArray(data) && data.length === 1 && data[0];
      if (!row || !decimal(row.price) || !(Number(row.price) > 0) || !Number.isFinite(+row.price) ||
          !Number.isSafeInteger(row.time) || row.time <= 0 || row.time > now + 5000 ||
          now - row.time > 15000 || (row.symbol != null && row.symbol !== symbol))
        throw Error("缺少新鲜成交");
      return { t: row.time, price: Number(row.price) };
    });
  }
  function bars(symbol, frame, cut) {
    const path = "klines?symbol=" + symbol + "&interval=" + frame + "&limit=499&endTime=" + (cut - 1);
    return once(path, async () => {
      const data = await read(path);
      if (!Array.isArray(data) || data.length > 499) throw Error("K 线格式无效");
      // Exclude a forming candle before examining its prices. Reject shifted
      // grids even if an entire series happened to be internally continuous.
      const complete = data.filter(row => {
        if (!Array.isArray(row) || !Number.isSafeInteger(row[0]) ||
            row[0] !== boundary(frame, row[0]) || row[6] + 1 !== feed.next(row[0], frame))
          throw Error("K 线周期错位");
        return row[6] < cut;
      });
      const rows = feed.history(complete, frame, now).map(b => ({ ...b, end: feed.next(b.t, frame) }));
      if (!rows.at(-1).closed || rows.at(-1).end !== cut) throw Error("缺少最近收盘柱");
      return rows;
    });
  }
  function snapshot(rule, cut) {
    const { instrument: id, tick: step } = rule;
    return once(["snapshot", id, step, cut].join("/"), async () => {
      const parts = await Promise.all(confluence.frames.map(async frame => [
        frame, { quality: "ok", bars: await bars(id, frame, boundary(frame, cut)) },
      ]));
      const item = { id, step, provider: "binance", market: "perp" };
      return (await subscription.capture(item, Object.fromEntries(parts), cut)).base;
    });
  }
  return { trade, bars, snapshot, get blockedUntil() { return blockedUntil; } };
}

function proof(event, rows) {
  const { title, i, zone, origin } = event;
  return { ...review.evidence(event, rows), title, i, side: zone.side,
    origin: origin == null ? null : rows[origin].t };
}

function notification(rule, sample, at, confirmed, detail) {
  const [from, to] = rule.quiet;
  const hour = +new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit", hourCycle: "h23", timeZone: rule.zone,
  }).format(at);
  const quiet = from <= to ? hour >= from && hour < to : hour >= from || hour < to;
  const key = ["legacy", rule.id, rule.revision, sample.t].join(":");
  const message = { rule: rule.id, id: digest(key).slice(0, 32), mode: rule.mode,
    symbol: rule.instrument, frame: rule.frame, at, quiet, read: false, source: "币安永续", sample };
  const title = rule.instrument + " · " + titles[rule.mode] +
    (priceMode(rule.mode) ? " " + rule.price : " · " + rule.frame);
  const when = new Intl.DateTimeFormat("zh-CN", {
    timeZone: rule.zone, dateStyle: "short", timeStyle: "medium", hourCycle: "h23",
  }).format(confirmed);
  const body = [title, detail, message.source + " · " + when + " " + rule.zone +
    (quiet ? " · 静默时段" : "")].join("\n");
  return { key, title, body, at, message };
}

function band(zone) {
  const label = zone.side === "l" ? "支撑" : "压力";
  const range = zone.low === zone.high ? zone.low :
    Number(zone.low.toPrecision(12)) + "–" + Number(zone.high.toPrecision(12));
  return label + " " + range;
}

export async function checkRules(rules, prior = {}, { now = Date.now(), fetchImpl = globalThis.fetch } = {}) {
  rules = normalizeRules(rules);
  const next = {}, events = [];
  const source = market(now, fetchImpl, prior.$blockedUntil || 0);
  let errors = 0;
  async function check(rule) {
    const { id, revision, instrument, mode, frame } = rule;
    const saved = prior[id], signature = digest(JSON.stringify(rule));
    const lastSent = saved?.lastSent ?? null;
    const initial = { revision, signature, lastSent, session };
    const known = saved?.signature === signature ? saved : null;
    if (!rule.enabled || known?.done) {
      next[id] = known ?? initial;
      return;
    }
    // Never bridge a stopped worker, an edited rule or a backwards clock.
    const old = known?.session === session && known.at <= now && now - known.at <= 45000 ? known : null;
    const state = next[id] = { ...initial, at: now };
    let sample, detail, confirmed;
    try {
      if (priceMode(mode)) {
        sample = await source.trade(instrument);
        if (old && sample.t <= old.t) {
          next[id] = old;
          return;
        }
        Object.assign(state, sample);
        if (!old || sample.t - old.t > 45000) return;
        const hit = mode === "up_price" ? old.price < rule.price && sample.price >= rule.price
          : old.price > rule.price && sample.price <= rule.price;
        if (!hit) return;
        confirmed = sample.t;
        detail = "最新成交价 " + old.price + " → " + sample.price + " USDT";
      } else if (mode === "confluence") {
        const cut = boundary(frame, now);
        if (now < cut + subscription.grace || old?.base?.end >= cut || old?.retry > now) {
          next[id] = { ...(old ?? initial), at: now };
          if (old?.pending) errors++;
          return;
        }
        const base = await source.snapshot(rule, cut);
        state.base = base;
        if (old?.base?.end !== cut - subscription.span) return;
        ({ sample } = subscription.evaluate(rule, old.base, base));
        if (!sample) return;
        confirmed = sample.t;
        const first = sample.changes[0];
        detail = "收盘 " + sample.basis + " → " + sample.close + " USDT，" +
          sample.total + " 段变化，最近一段为" + band(first) + "（" + subscription.changes[first.kind] + "）";
      } else {
        const cut = boundary(frame, now - 1000);
        // A first read in the one-second finalization window must not seed
        // the preceding close and send a signal from before activation.
        if (!old?.end && cut !== boundary(frame, now)) return;
        if (old?.end === cut) {
          next[id] = { ...old, at: now };
          return;
        }
        const rows = await source.bars(instrument, frame, cut);
        if (rows.length <= review.warmup) throw Error("预热数据不足");
        const last = rows.at(-1);
        state.t = last.t;
        state.end = last.end;
        if (old?.end !== last.t) return;
        const matching = engine.analyse(rows, rule.tick).events
          .filter(e => e.i === rows.length - 1 && e.kind === mode);
        if (!matching.length) return;
        sample = { t: last.t };
        if (review.direction(mode)) sample.signals = matching.map(e => proof(e, rows));
        confirmed = last.end;
        detail = "收盘价 " + last.c + " USDT，" + band(matching[0].zone);
      }
      if (lastSent != null && now - lastSent < rule.cooldown * 60000) return;
      events.push(notification(rule, sample, now, confirmed, detail));
      state.lastSent = now;
      if (!rule.repeat) state.done = true;
    } catch {
      errors++;
      // An unavailable quote or invalid bar series breaks continuity.
      // The subscription UI also needs a pending marker for a failed read.
      next[id] = { ...initial, at: now };
      if (mode === "confluence") {
        Object.assign(next[id], { pending: true, retry: Math.max(now + 60000, source.blockedUntil) });
        if (old?.base) next[id].base = old.base;
      }
    }
  }
  let cursor = 0;
  async function worker() {
    while (cursor < rules.length) await check(rules[cursor++]);
  }
  await Promise.all(Array.from({ length: Math.min(rules.length, 4) }, worker));
  if (source.blockedUntil > now) next.$blockedUntil = source.blockedUntil;
  return { prior: next, events: events.sort((a, b) => a.key.localeCompare(b.key)), errors };
}
