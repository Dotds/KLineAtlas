"""只接受本人编辑的参数、线段与文字。事件证据从服务取得的原序列计算。"""

import asyncio, hashlib, json, math, uuid
from datetime import datetime, timezone
from pathlib import Path
from .private import require, fields, text, version, Problem
from .market import read_data, ProviderUnavailable
from .sources import FRAMES, now, trading
from .watch import union, initial, group_name

EVENTS = (
    "support",
    "resistance",
    "up",
    "down",
    "hold",
    "reject",
    "fail",
    "recover",
    "expire",
)
RULE = "structure/1"


def checksum(data):
    return hashlib.sha256(
        json.dumps(data, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()


async def compute(rows, tick):
    if len(rows) < 16:
        return []
    return await run_engine({"rows": rows, "tick": float(tick)})


async def run_engine(payload, *, subscription=False):
    script = "subscription.cjs" if subscription else "structure.cjs"
    proc = await asyncio.create_subprocess_exec(
        "node",
        str(Path(__file__).with_name(script)),
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL,
    )
    try:
        output, _ = await asyncio.wait_for(
            proc.communicate(json.dumps(payload, allow_nan=False).encode()),
            4,
        )
        if proc.returncode:
            raise ProviderUnavailable("结构计算暂不可用")
        return json.loads(output)
    finally:
        if proc.returncode is None:
            proc.kill()
            await proc.wait()


def params(v):
    fields(v, "sma ema fast slow signal rsi")
    require(
        all(type(n) is int and 2 <= n <= 250 for n in v.values())
        and v["fast"] < v["slow"],
        422,
        "参数需为 2–250，快线须小于慢线",
    )


def timeframe(f):
    require(isinstance(f, str) and f in FRAMES)
    return f


def filters(v):
    fields(v, "group frame events recent volume")
    text(v["group"], 128)
    timeframe(v["frame"])
    require(
        type(v["recent"]) is int
        and 1 <= v["recent"] <= 30
        and type(v["volume"]) is bool
    )
    require(
        isinstance(v["events"], list)
        and 0 < len(v["events"]) <= len(EVENTS)
        and all(a in EVENTS for a in v["events"])
    )


def validate(kind, v):
    if kind == "layout":
        fields(v, "frames manual auto")
        require(isinstance(v["frames"], list) and 1 <= len(v["frames"]) <= 4)
        for f in v["frames"]:
            timeframe(f)
        require(type(v["manual"]) is bool and type(v["auto"]) is bool)
    elif kind == "drawing":
        fields(v, "shapes")
        require(isinstance(v["shapes"], list) and len(v["shapes"]) <= 100)
        for shape in v["shapes"]:
            fields(shape, "type points locked")
            require(
                shape["type"] in ("line", "trend", "box")
                and type(shape["locked"]) is bool
            )
            pts = shape["points"]
            require(
                isinstance(pts, list)
                and len(pts) == (1 if shape["type"] == "line" else 2)
            )
            for point in pts:
                require(
                    isinstance(point, list)
                    and len(point) == 2
                    and type(point[0]) is int
                    and 0 < point[0] < 1e14
                    and type(point[1]) in (int, float)
                    and 0 < point[1] < 1e15
                )
    else:
        require(isinstance(v, list) and len(v) <= 10, 422, "最多 10 套")
        for row in v:
            fields(row, "name value")
            row["name"] = group_name(row["name"])
            (params if kind == "templates" else filters)(row["value"])
        require(len({r["name"].casefold() for r in v}) == len(v), 409, "名称重复")


async def settings(request, db, b):
    kind = request.path_params["kind"]
    require(kind in ("layout", "drawing", "templates", "filters"), 404)
    key = "main"
    if kind == "drawing":
        item = await db.item(request.query_params.get("instrument_id"), "bars")
        key = item["id"] + ":" + timeframe(request.query_params.get("frame"))
    if kind == "layout":
        key = request.query_params.get("device")
        require(key in ("mobile", "desktop"))
    rev, data = await db.get(
        kind, key, [] if kind in ("templates", "filters") else None
    )
    if request.method == "PUT":
        version(request, rev)
        fields(b, "value")
        data = b["value"]
        validate(kind, data)
        rev = await db.put(kind, key, data)
    return {"revision": rev, "value": data}


async def journal(request, db, b):
    if request.method == "GET":
        entries = []
        for row in await db.list("journal"):
            doc = row["payload"]
            visible = db.can(
                (await db.catalog([doc["instrument"]])).get(doc["instrument"]), "bars"
            )
            entries.append(
                {
                    "id": row["object_key"],
                    "revision": row["revision"],
                    "available": visible,
                    **doc,
                }
            )
        return {"entries": entries}
    if "id" in b:
        key = text(b["id"], 64)
        n, doc = await db.get("journal", key)
        require(doc, 404, "找不到笔记")
        version(request, n)
        if request.method == "DELETE":
            fields(b, "id")
            await db.drop("journal", key)
            return {"removed": True}
        fields(b, "id text")
        doc["updates"].append({"at": now(), "text": text(b["text"])})
    else:
        require(request.method == "POST")
        fields(b, "instrument frame cursor observation against tag digest")
        await db.item(b["instrument"], "bars")
        timeframe(b["frame"])
        require(
            type(b["cursor"]) is int
            and 0 < b["cursor"] <= now()
            and isinstance(b["tag"], str)
            and len(b["tag"]) <= 32
        )
        text(b["observation"])
        text(b["against"])
        text(b["digest"], 128)
        key = str(uuid.uuid4())
        doc = {**b, "at": now(), "updates": []}
    rev = await db.put("journal", key, doc)
    return {"id": key, "revision": rev}


async def current(request, db, r, *actions):
    from .app import authenticate, AuthFailure
    from .market import _markets

    try:
        p = await authenticate(db.conn, request)
    except AuthFailure:
        raise Problem(401, "登录已过期")
    require(
        p.authz_version == db.p.authz_version and p.session_id == db.p.session_id,
        403,
        "权限已变更",
    )
    db.markets, error = await _markets(request, p, db.conn)
    require(
        not error and db.can(await db.item(r["id"], *actions), *actions),
        403,
        "权限已变更",
    )


async def series(request, db, r, f, before=None):
    try:
        data = await read_data(request.app.state.market, r, "bars", f, before)
        require(
            data.get("quality") == "ok",
            409,
            "数据有缺口、过期或待核实，暂停解读",
            "quality",
        )
        return [
            x
            for x in data["bars"]
            if x.get("closed") and (not before or x["end"] <= before)
        ]
    except ProviderUnavailable as e:
        raise Problem(503, str(e), "offline")


async def replay(request, db, b):
    fields(b, "instrument frame cutoff", "digest")
    r = await db.item(b["instrument"], "bars")
    f = timeframe(b["frame"])
    cutoff = b["cutoff"]
    require(type(cutoff) is int and 0 < cutoff <= now())
    rows = await series(request, db, r, f, cutoff)
    require(rows, 404, "暂无可复核历史")
    digest = checksum(rows)
    if b.get("digest"):
        require(digest == b["digest"], 409, "原始版本已变更，仅可阅读文字", "revised")
    await current(request, db, r, "bars")
    return {"bars": rows, "digest": digest, "cutoff": rows[-1]["end"]}


async def archive(request, db, b):
    q = request.query_params
    r = await db.item(q.get("instrument_id"), "bars", "derive", "store")
    f = timeframe(q.get("frame"))
    key = r["id"] + ":" + f + ":" + RULE
    n, history = await db.get("events", key, [])
    if request.method == "POST":
        fields(b, "")
        rows = await series(request, db, r, f)
        require(len(rows) > 140, 409, "预热数据不足")
        try:
            events = await compute(rows, r["tick"])
        except ProviderUnavailable as e:
            raise Problem(503, str(e))
        await current(request, db, r, "bars", "derive", "store")
        await db.lock()
        require(n == (await db.get("events", key))[0], 409, "记录已更新，请重试")
        if reconcile(history, rows, events):
            n = await db.put("events", key, history)
    return {"rule": RULE, "revision": n, "history": history}


def reconcile(history, rows, events):
    # 稳定标识以时刻、双触点及连带事件为键。滚出窗口的旧事件保留。
    latest = {x["id"]: x for x in history}
    fresh = {}
    for e in events:
        if e["i"] < 140:
            continue
        data = {k: v for k, v in e.items() if k != "i"}
        key = ":".join(str(e[k]) for k in ("kind", "t", "a", "b", "origin"))
        fresh[key] = data
    changed = False
    for key in sorted(latest.keys() | fresh.keys()):
        prev = latest.get(key)
        data = fresh.get(key)
        if prev and data == prev["data"]:
            continue
        if not data and not rows[140]["t"] <= prev["t"] <= rows[-1]["t"]:
            continue
        history.append(
            {
                "id": key,
                "revision": prev["revision"] + 1 if prev else 1,
                "data": data,
                "t": (data or prev)["t"],
                "at": now(),
                "status": "撤回" if not data else "修订" if prev else "确认",
            }
        )
        changed = True
    return changed


async def candidates(request, db, b):
    filters(b)
    n, groups = await db.get("watch", default=initial(db))
    scope = [g for g in groups if g["id"] == b["group"] or b["group"] == "all"]
    require(scope, 404, "分组已删除，请重新选择")
    items = list(union(scope))
    require(0 < len(items) <= 100, 422, "请选含 1–100 个品种的分组")
    key = str(uuid.uuid4())
    cutoff = now()
    await db.put(
        "scan",
        key,
        {"items": items, "filters": b, "cutoff": cutoff, "auth": db.p.authz_version},
    )
    return {
        "id": key,
        "items": items,
        "revision": n,
        "cutoff": cutoff,
        "auth": db.p.authz_version,
    }


async def evaluate(request, db, b):
    q = request.query_params
    key = text(q.get("id"), 64)
    n, run = await db.get("scan", key)
    require(
        run and now() - run["cutoff"] < 900000 and db.p.authz_version == run["auth"],
        409,
        "扫描已失效",
    )
    item = q.get("instrument")
    require(item in run["items"], 404)
    r = await db.item(item, "watch", "discover", "bars", "derive")
    v = run["filters"]
    require(await trading(db, r) in ("contract", "open"), 409, "休市或时段待核实")
    rows = await series(request, db, r, v["frame"])
    rows = [x for x in rows if x["end"] <= run["cutoff"]]
    require(len(rows) > 140, 409, "预热不足")
    try:
        events = await compute(rows, r["tick"])
    except ProviderUnavailable as e:
        raise Problem(503, str(e))
    await current(request, db, r, "watch", "discover", "bars", "derive")
    require(
        (await db.get("scan", key))[0] == n and now() - run["cutoff"] < 900000,
        409,
        "扫描已取消",
    )
    match = next(
        (
            e
            for e in reversed(events)
            if e["i"] >= len(rows) - v["recent"]
            and e["kind"] in v["events"]
            and (not v["volume"] or (e["ratio"] or 0) >= 1.5)
        ),
        None,
    )
    return {"match": match, "frame": v["frame"], "rule": RULE, "quality": "ok"}


async def cancel(request, db, b):
    fields(b, "id")
    await db.drop("scan", text(b["id"], 64))
    return {"cancelled": True}
