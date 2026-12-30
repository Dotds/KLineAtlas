import { test } from "node:test";
import assert from "node:assert/strict";
import "./t-market.js";

const { validate, parse, fetchBars } = globalThis.TMarket;
const instId = "BTC-USDT-SWAP", frame = "5m", step = 300000;
const boundary = Date.parse("2026-03-20T00:00:00Z");
const now = boundary + 120000;
const opts = { instId, frame, now };
const clock = () => now;
function sample(count = 60, live = true, span = step) {
  const data = Array.from({ length: count + Number(live) }, (_, i) => [
    String(boundary + (i - count) * span),
    "7.01", "8.100", "6", "7.0", "123", "0.12345678", "1.01", i === count ? "0" : "1",
  ]);
  return { code: "0", data };
}

test("only supported swap symbols and four exact frame names", () => {
  for (const s of ["BTC", "1INCH", "A.B", "T_X2", "1000PEPE"])
    assert.ok(validate(s + "-USDT-SWAP", frame));
  for (const s of ["", null, 42, [instId], "btc-USDT-SWAP", "BTC-USDT",
    "BTC-USD-SWAP", "A.-USDT-SWAP", "_A-USDT-SWAP", instId + "&bar=1m",
    instId + "\n", "../" + instId, "A-B-USDT-SWAP"]) {
    assert.equal(validate(s, frame), false);
    assert.throws(() => parse(sample(), { ...opts, instId: s }), /合约/);
  }
  for (const f of ["5M", "1h", "1m", "toString", 5, null, ["5m"]])
    assert.equal(validate(instId, f), false);
});

test("ascending and descending candles return identical chronological rows", () => {
  for (const [f, span] of [["5m", step], ["15m", 900000], ["1H", 3600000], ["4H", 14400000]]) {
    const payload = sample(199, true, span);
    payload.data[0][3] = "6.00010";
    const options = { ...opts, frame: f };
    const result = parse(payload, options);
    assert.equal(result.step, span);
    assert.equal(result.precision, 5);
    assert.equal(result.rows.length, 200);
    assert.equal(result.asOf, boundary);
    assert.deepEqual(result.rows.at(-1), {
      t: boundary, o: 7.01, h: 8.1, l: 6, c: 7, v: 123, closed: false,
    });
    assert.equal(result.rows.at(-2).closed, true);
    payload.data.reverse();
    assert.deepEqual(parse(payload, options), result);
    assert.equal(payload.data[0][0], String(boundary));
  }
  const long = sample();
  long.data[12][4] = "7.123456789123456";
  assert.equal(parse(long, opts).precision, 12);
});

test("60 completed candles required, current live candle optional", () => {
  assert.throws(() => parse(sample(59), opts), /不足 60/);
  const data = sample(60, false);
  data.data[4].splice(1, 7, "7", "7", "7", "7", "0", "0", "0");
  const result = parse(data, opts);
  assert.equal(result.rows.length, 60);
  assert.equal(result.asOf, boundary);
  assert.equal(result.precision, 3);
  assert.ok(result.rows.every((row) => row.closed));
});

test("rejects malformed response, OHLC, volume or confirmation fields", () => {
  for (const payload of [null, {}, { code: "1", data: sample().data }, { code: "0", data: {} }])
    assert.throws(() => parse(payload, opts), /有效行情/);
  for (const [index, value] of [[1, ""], [2, "1e6"], [3, "-7"], [3, "0"], [2, "7"],
    [4, "9"], [1, "5"], [4, "NaN"], [5, "-1"], [6, "1 "], [7, null],
    [8, true], [8, "true"], [8, "2"], [8, "0"]]) {
    const payload = sample();
    payload.data[10][index] = value;
    assert.throws(() => parse(payload, opts), /字段|高低价|收盘/);
  }
  const payload = sample();
  payload.data.at(-1).pop();
  assert.throws(() => parse(payload, opts), /字段/);
});

test("rejects duplicate, misaligned, missing, unordered and future rows", () => {
  for (const [change, reason] of [
    [(d) => d.splice(4, 0, d[4]), /重复/],
    [(d) => { d[3][0] = String(+d[3][0] + 1); }, /周期/],
    [(d) => d.splice(4, 1), /缺口/],
    [(d) => { [d[2], d[3]] = [d[3], d[2]]; }, /顺序|缺口/],
    [(d) => { d.at(-1)[8] = "1"; }, /超前/],
    [(d) => { d.at(-1)[0] = String(boundary + step); }, /超前/],
  ]) {
    const payload = sample();
    change(payload.data);
    assert.throws(() => parse(payload, opts), reason);
  }
  assert.throws(() => parse(sample(), { ...opts, now: NaN }), /本地时间/);
});

test("confirmation lag allowed for less than 15 seconds only", () => {
  for (const live of [true, false]) {
    const payload = sample(60, live);
    const read = (delay) => parse(payload, { ...opts, now: boundary + step + delay });
    assert.equal(read(14999).asOf, boundary);
    assert.throws(() => read(15000), /过期/);
    assert.throws(() => read(2 * step), /过期/);
  }
});

test("fixed public GET, no credentials, clock read after JSON", async () => {
  let decoded = false;
  const fetchImpl = async (url, init) => {
    assert.equal(url, "https://www.okx.com/api/v5/market/candles?instId=BTC-USDT-SWAP&bar=5m&limit=200");
    assert.equal(init.method, "GET");
    assert.equal(init.credentials, "omit");
    assert.equal(init.redirect, "error");
    assert.equal(init.cache, "no-store");
    assert.ok(init.signal instanceof AbortSignal);
    return { ok: true, json: async () => { decoded = true; return sample(); } };
  };
  const result = await fetchBars(instId, frame, {
    fetchImpl, clock: () => { assert.ok(decoded); return now; },
  });
  assert.deepEqual(result, parse(sample(), opts));
});

test("invalid inputs and early abort skip fetch, unsafe messages never forwarded", async () => {
  let count = 0;
  const fetchImpl = async () => { count++; throw new Error("private details"); };
  await assert.rejects(fetchBars("bad", frame, { fetchImpl, clock }), /合约/);
  await assert.rejects(fetchBars(instId, frame, {
    fetchImpl, clock, signal: AbortSignal.abort(),
  }), { name: "AbortError" });
  assert.equal(count, 0);
  await assert.rejects(fetchBars(instId, frame, { fetchImpl, clock }),
    { message: "无法连接 OKX 公共行情" });
  for (const [response, reason] of [
    [{ ok: false }, /请求失败/],
    [{ ok: true, json: () => { throw new Error("private details"); } }, /格式异常/],
    [{ ok: true, json: () => ({ code: "50011", msg: "private details" }) }, /有效行情/],
  ]) {
    await assert.rejects(fetchBars(instId, frame, { fetchImpl: async () => response, clock }), reason);
  }
});

test("external cancellation aborts an outstanding fetch", async () => {
  const abort = new AbortController();
  let pending;
  const fetchImpl = (_, { signal }) => { pending = signal; return new Promise(() => {}); };
  const task = fetchBars(instId, frame, { fetchImpl, clock, signal: abort.signal });
  abort.abort();
  await assert.rejects(task, { name: "AbortError", message: "行情请求已取消" });
  assert.ok(pending.aborted);
});

test("timeout also covers a stalled body", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let pending, reading = false;
  const fetchImpl = async (_, { signal }) => {
    pending = signal;
    return { ok: true, json: () => { reading = true; return new Promise(() => {}); } };
  };
  const task = fetchBars(instId, frame, { fetchImpl, clock });
  await Promise.resolve();
  assert.ok(reading);
  t.mock.timers.tick(10000);
  await assert.rejects(task, /超时/);
  assert.ok(pending.aborted);
});
