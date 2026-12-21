"""分组按所有者整体提交。默认组的标识绑定当前成员。"""

import copy, hashlib, json, unicodedata, uuid
from datetime import datetime, timezone, timedelta
from starlette.responses import JSONResponse
from .private import fields, require, text, version


def ids(values, limit=50):
    require(
        isinstance(values, list)
        and 1 <= len(values) <= limit
        and all(
            isinstance(x, str) and 0 < len(x) <= 128 and "\0" not in x for x in values
        )
    )
    return list(dict.fromkeys(values))


def initial(db):
    return [
        {
            "id": str(
                uuid.uuid5(uuid.NAMESPACE_URL, "atlas:" + str(db.p.membership_id))
            ),
            "name": "我的自选",
            "default": True,
            "items": [],
        }
    ]


def union(groups):
    return {x["id"]: x for g in groups for x in g["items"]}


def group_name(value):
    name = unicodedata.normalize("NFC", text(value, 120))
    require(
        sum(not unicodedata.combining(c) for c in name) <= 20
        and not any(unicodedata.category(c) == "Cc" for c in name),
        422,
        "名称限 1 至 20 字",
    )
    return name


async def view(db, groups, n):
    saved = union(groups)
    catalog = await db.catalog(saved)
    for g in groups:
        for x in g["items"]:
            r = catalog.get(x["id"])
            x["available"] = db.can(r, "discover", "watch")
            if x["available"]:
                x.update(
                    {
                        k: r[k]
                        for k in (
                            "provider",
                            "market",
                            "kind",
                            "name",
                            "quote_ccy",
                            "step",
                        )
                    }
                )
                x["actions"] = [
                    a
                    for a in ("quote", "bars", "derive", "notify", "store", "depth")
                    if db.can(r, a)
                ]
    return JSONResponse(
        {
            "revision": n,
            "authz_version": db.p.authz_version,
            "groups": groups,
            "total": len(saved),
        },
        headers={"ETag": f'"wl-{n}"'},
    )


async def watch(request, db, b):
    n, groups = await db.get("watch", default=initial(db))
    if request.method == "GET":
        return await view(db, groups, n)
    path = request.url.path
    preview = path.endswith("/preview")
    key = request.headers.get("idempotency-key")
    if key and not preview:
        text(key, 128)
        digest = hashlib.sha256(
            (path + json.dumps(b, sort_keys=True)).encode()
        ).hexdigest()
        receipt = await db.one(
            "SELECT payload FROM atlas.private_objects WHERE kind='receipt' AND object_key=%s AND updated_at>now()-interval '24 hours'",
            (key,),
        )
        if receipt:
            record = receipt["payload"]
            require(
                record["digest"] == digest,
                409,
                "请为新操作使用新的请求号",
                "key_reused",
            )
            require(record["auth"] == db.p.authz_version, 403, "权限已变更")
            return record["result"]
    if not preview:
        version(request, n)
    original = copy.deepcopy(groups)
    index = {g["id"]: g for g in groups}

    def at(gid):
        require(isinstance(gid, str) and gid in index, 404, "找不到该分组", "not_found")
        return index[gid]

    def reorder(seq, order):
        mapping = {x["id"]: x for x in seq}
        require(
            isinstance(order, list)
            and len(order) == len(seq)
            and all(isinstance(x, str) for x in order)
            and set(order) == set(mapping),
            404,
            "排序列表不完整或已变更",
            "not_found",
        )
        seq[:] = [mapping[k] for k in order]

    before = union(groups)
    detail = {}
    gid = request.path_params.get("gid")
    if path.endswith("/watchlists"):
        fields(b, "name")
        group = {
            "id": str(uuid.uuid4()),
            "name": group_name(b["name"]),
            "default": False,
            "items": [],
        }
        groups.append(group)
        detail["id"] = group["id"]
    elif request.method == "PATCH":
        fields(b, "name")
        g = at(gid)
        require(not g["default"], 422, "默认组不能改名")
        g["name"] = group_name(b["name"])
    elif path.endswith("/remove") or (preview and b.get("op") == "remove"):
        if preview:
            fields(b, "op list_id", "destination")
        else:
            fields(b, "destination")
        g = at(gid or b.get("list_id"))
        require(
            not g["default"]
            and b.get("destination", "default") in ("default", "detach")
        )
        groups.remove(g)
        others = union(groups)
        only = [x for x in g["items"] if x["id"] not in others]
        detail["unique"] = [x["code"] for x in only]
        detail["alerts"] = sum(
            x["payload"]["instrument"] in {a["id"] for a in only}
            for x in await db.list("alert")
        )
        if b.get("destination", "default") == "default":
            next(x for x in groups if x["default"])["items"].extend(only)
    else:
        op = b.get("op")
        if op == "order_lists":
            fields(b, "op list_ids")
            reorder(groups, b["list_ids"])
        elif op == "order_items":
            fields(b, "op list_id instrument_ids")
            reorder(at(b["list_id"])["items"], b["instrument_ids"])
        elif op in ("remove_everywhere", "detach", "clear"):
            fields(
                b,
                {
                    "remove_everywhere": "op instrument_ids",
                    "detach": "op list_id instrument_ids",
                    "clear": "op list_id",
                }[op],
            )
            targets = groups if op == "remove_everywhere" else [at(b["list_id"])]
            removing = (
                ids(b["instrument_ids"]) if op != "clear" else list(union(targets))
            )
            require(set(removing) <= union(targets).keys(), 404, "找不到自选条目")
            for g in targets:
                g["items"] = [x for x in g["items"] if x["id"] not in removing]
        else:
            require(op in ("add", "copy", "move"))
            fields(
                b, "op list_ids instrument_ids" + (" source_id" if op != "add" else "")
            )
            dest = [at(k) for k in ids(b["list_ids"], 20)]
            keys = ids(b["instrument_ids"])
            if op != "add":
                source = at(b["source_id"])
                require(
                    source not in dest and set(keys) <= union([source]).keys(),
                    404,
                    "来源或目标分组无效",
                )
                if op == "move":
                    source["items"] = [
                        x for x in source["items"] if x["id"] not in keys
                    ]
            catalog = await db.catalog(keys)
            invalid = [
                i for i in keys if not db.can(catalog.get(i), "watch", "discover")
            ]
            require(
                preview or not invalid,
                403,
                "有品种不可添加，请重新预览",
                "not_authorized",
            )
            detail.update(
                invalid=invalid,
                added_links=0,
                unchanged_links=0,
                valid=[k for k in keys if k not in invalid],
            )
            for g in dest:
                for k in detail["valid"]:
                    if k in union([g]):
                        detail["unchanged_links"] += 1
                    else:
                        g["items"].append(
                            {"id": k, "code": catalog[k]["native_symbol"]}
                        )
                        detail["added_links"] += 1
    require(
        len({g["name"].casefold() for g in groups}) == len(groups),
        409,
        "已有同名分组",
        "duplicate",
    )
    over = (
        len(groups) > 20
        or len(union(groups)) > 200
        or any(len(g["items"]) > 100 for g in groups)
    )
    require(
        preview or not over,
        422,
        "超过上限，每人 20 组、200 只，每组 100 只",
        "capacity",
    )
    result = {
        "revision": n,
        "added_distinct": len(union(groups).keys() - before.keys()),
        "over_limit": over,
        **detail,
    }
    if preview:
        return result
    if original != groups:
        result["revision"] = await db.put("watch", "main", groups)
        await db.put(
            "change",
            str(n + 1),
            {"removed": [k for k in index if k not in {g["id"] for g in groups}]},
        )
    if key:
        await db.put(
            "receipt",
            key,
            {"digest": digest, "auth": db.p.authz_version, "result": result},
        )
    return result


async def changes(request, db, b):
    n, _ = await db.get("watch")
    since = request.query_params.get("since", "0")
    require(since.isascii() and since.isdecimal() and len(since) < 19)
    since = int(since)
    if n == since:
        return {"revision": n, "refresh": False, "changes": []}
    rows = await db.all(
        """SELECT object_key::bigint AS n,payload FROM atlas.private_objects
    WHERE kind='change' AND updated_at>now()-interval '30 days' AND CASE WHEN kind='change' THEN object_key::bigint END>%s
    ORDER BY n LIMIT 100""",
        (since,),
    )
    whole = [r["n"] for r in rows] == list(
        range(since + 1, min(since + 101, n + 1))
    ) and 0 < n - since <= 100
    return {
        "revision": n,
        "refresh": True,
        "full": not whole,
        "changes": rows if whole else [],
    }
