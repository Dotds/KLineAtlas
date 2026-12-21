"""持久规则和收件箱。同一会员串行提交，重启后第一笔只建基线。"""

import asyncio, uuid, os, logging
from decimal import Decimal, InvalidOperation
from datetime import datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from types import SimpleNamespace
from .sources import Sources, now, trading
from .market import _markets, ProviderUnavailable, read_data
from .private import require, fields, text, version, Private, Problem
from .research import timeframe, compute, EVENTS, checksum
from .db import create_pool, transaction
from .config import Config

BOOT = str(uuid.uuid4())


def needs(mode):
    return (
        ("notify", "store", "quote")
        if mode in ("up_price", "down_price")
        else ("notify", "store", "bars", "derive")
    )


async def alerts(request, db, b):
    if request.method == "GET":
        rows = await db.list("alert")
        catalog = await db.catalog([x["payload"]["instrument"] for x in rows])
        return {
            "rules": [
                {
                    "id": r["object_key"],
                    "revision": r["revision"],
                    **{k: v for k, v in r["payload"].items() if not k.startswith("_")},
                    "allowed": r["payload"]["_auth"] == db.p.authz_version
                    and db.can(
                        catalog.get(r["payload"]["instrument"]),
                        *needs(r["payload"]["mode"]),
                    ),
                }
                for r in rows
            ]
        }
    if "id" in b:
        fields(b, "id", "enabled")
        key = text(b["id"], 64)
        rev, rule = await db.get("alert", key)
        require(rule, 404, "找不到提醒")
        version(request, rev)
        if request.method == "DELETE":
            await db.drop("alert", key)
            return {"removed": True}
        require(type(b.get("enabled")) is bool)
        if b["enabled"]:
            await db.item(rule["instrument"], *needs(rule["mode"]))
        rule.update(enabled=b["enabled"], _state={}, _auth=db.p.authz_version)
    else:
        require(request.method == "POST")
        fields(b, "instrument mode frame repeat cooldown quiet zone", "price")
        mode = b["mode"]
        require(mode in (*EVENTS, "up_price", "down_price"))
        timeframe(b["frame"])
        r = await db.item(b["instrument"], *needs(mode))
        if mode.endswith("_price"):
            try:
                price = Decimal(text(b.get("price"), 32))
                require(
                    price.is_finite() and 0 < price < 10**15 and price % r["tick"] == 0,
                    422,
                    "价格不符合最小步长",
                )
            except InvalidOperation:
                raise Problem()
        else:
            require("price" not in b)
        require(
            type(b["repeat"]) is bool
            and type(b["cooldown"]) is int
            and 1 <= b["cooldown"] <= 1440
        )
        require(
            isinstance(b["quiet"], list)
            and len(b["quiet"]) == 2
            and all(type(x) is int and 0 <= x < 24 for x in b["quiet"])
        )
        try:
            ZoneInfo(text(b["zone"], 64))
        except (ZoneInfoNotFoundError, ValueError):
            raise Problem()
        key = str(uuid.uuid4())
        rule = {**b, "enabled": True, "_state": {}, "_auth": db.p.authz_version}
    if rule["enabled"]:
        require(
            sum(
                x["payload"]["enabled"] and x["object_key"] != key
                for x in await db.list("alert")
            )
            < 50,
            422,
            "最多 50 条启用提醒",
        )
    return {"id": key, "revision": await db.put("alert", key, rule)}


async def inbox(request, db, b):
    if request.method == "POST":
        fields(b, "id")
        key = text(b["id"], 80)
        _, msg = await db.get("mail", key)
        require(msg, 404, "记录不存在")
        msg["read"] = True
        await db.put("mail", key, msg)
        return {"read": True}
    rows = await db.list("mail")
    catalog = await db.catalog([r["payload"]["instrument"] for r in rows])
    messages = []
    for r in rows:
        m = r["payload"]
        if m["auth"] != db.p.authz_version or not db.can(
            catalog.get(m["instrument"]), *needs(m["mode"])
        ):
            continue
        messages.append({"id": r["object_key"], **m})
    if request.query_params.get("summary") == "1":
        unread = [m for m in messages if not m["read"]]
        return {
            "unread": len(unread),
            "last": max((m["at"] for m in unread if not m["quiet"]), default=0),
        }
    return {"messages": sorted(messages, key=lambda m: -m["at"])}


def advance(rule, sample, ts):
    state = rule["_state"]
    prior = state.get("prev")
    if state.get("boot") == BOOT and sample["t"] <= state["t"]:
        return False
    fresh = state.get("boot") == BOOT and ts - state["seen"] <= 60000
    state.update(boot=BOOT, t=sample["t"], seen=ts, prev=sample.get("price"))
    if not fresh:
        return False
    if "price" in rule:
        target = Decimal(rule["price"])
        prev, current = Decimal(str(prior)), Decimal(str(sample["price"]))
        trigger = (
            prev < target <= current
            if rule["mode"] == "up_price"
            else prev > target >= current
        )
    else:
        trigger = sample["match"]
    if not trigger or (
        "last" in state and ts - state["last"] < rule["cooldown"] * 60000
    ):
        return False
    state["last"] = ts
    rule["enabled"] = rule["repeat"]
    return True


async def observe(db, provider, rule, r):
    if await trading(db, r) not in ("contract", "open"):
        return None
    if "price" in rule:
        q = await read_data(provider, r, "quote")
        if (
            q.get("quality") != "snapshot"
            or q.get("basis") != "last"
            or q.get("clock") != "trade"
        ):
            return None
        return {"t": q["t"], "price": q["price"]}
    data = await read_data(provider, r, "bars", rule["frame"])
    rows = [x for x in data["bars"] if x["closed"]]
    if data.get("quality") != "ok" or len(rows) < 141:
        return None
    if rule["_state"].get("t") == rows[-1]["t"]:
        return {"t": rows[-1]["t"], "match": False}
    events = await compute(rows, r["tick"])
    return {
        "t": rows[-1]["t"],
        "match": any(
            e["i"] == len(rows) - 1 and e["kind"] == rule["mode"] for e in events
        ),
    }


async def cycle(db, provider, key):
    rev, rule = await db.get("alert", key)
    if not rule or not rule["enabled"]:
        return
    row = (await db.catalog([rule["instrument"]])).get(rule["instrument"])
    valid = rule["_auth"] == db.p.authz_version and db.can(row, *needs(rule["mode"]))
    sample = None
    if valid:
        try:
            sample = await observe(db, provider, rule, row)
        except (ProviderUnavailable, TimeoutError):
            sample = None
    await db.lock()
    if rev != (await db.get("alert", key))[0]:
        return
    db.markets, error = await _markets(None, db.p, db.conn)
    row = (await db.catalog([rule["instrument"]])).get(rule["instrument"])
    if not valid or error or not db.can(row, *needs(rule["mode"])):
        rule.update(enabled=False, _state={})
    elif sample is None:
        rule["_state"].pop("boot", None)
    elif advance(rule, sample, now()):
        ts = now()
        a, b = rule["quiet"]
        hour = datetime.fromtimestamp(ts / 1000, ZoneInfo(rule["zone"])).hour
        quiet = a <= hour < b if a <= b else hour >= a or hour < b
        mid = checksum([key, sample["t"]])
        if not (await db.get("mail", mid))[0]:
            await db.put(
                "mail",
                mid,
                {
                    "at": ts,
                    "auth": db.p.authz_version,
                    "read": False,
                    "quiet": quiet,
                    "rule": key,
                    "instrument": row["id"],
                    "symbol": row["native_symbol"],
                    "source": row["provider"],
                    "mode": rule["mode"],
                    "frame": rule["frame"],
                    "sample": sample,
                },
            )
    await db.put("alert", key, rule)


async def tick(pool, provider, slug):
    async with transaction(pool) as conn:
        jobs = await (
            await conn.execute("SELECT * FROM atlas.alert_jobs(%s)", (slug,))
        ).fetchall()
    gate = asyncio.Semaphore(4)

    async def run(job):
        p = SimpleNamespace(**job)
        try:
            async with (
                gate,
                transaction(
                    pool,
                    site_id=p.site_id,
                    user_id=p.user_id,
                    role=p.role,
                    member_id=p.membership_id,
                ) as conn,
            ):
                markets, error = await _markets(None, p, conn)
                if not error:
                    await cycle(Private(conn, p, markets), provider, p.object_key)
        except Problem:
            pass
        except Exception:
            logging.error("单项提醒运行失败，下一轮重试")

    await asyncio.gather(*(run(j) for j in jobs))


async def main():
    config = Config.from_env()
    pool = create_pool(config.database_url)
    provider = Sources()
    await pool.open()
    try:
        while True:
            await tick(pool, provider, config.site_slug)
            await asyncio.sleep(3)
    finally:
        await provider.close()
        await pool.close()


if __name__ == "__main__":
    asyncio.run(main())
