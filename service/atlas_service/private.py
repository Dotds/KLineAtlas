"""受行策略保护的私人数据。每次提交首先串行化同一人的修改。"""

import copy
import json
from psycopg.types.json import Jsonb
from starlette.responses import JSONResponse
from .market import _markets
from .authz import allows
from .web import api_error, csrf_ok, json_object


class Problem(Exception):
    def __init__(self, status=422, message="请核对输入内容", code="invalid"):
        self.status, self.message, self.code = status, message, code


def require(value, *args):
    if not value:
        raise Problem(*args)


def fields(body, keys, optional=""):
    require(
        isinstance(body, dict)
        and set(keys.split()) <= body.keys() <= set((keys + " " + optional).split())
    )


def text(value, size=1000):
    require(
        isinstance(value, str) and 0 < len(value.strip()) <= size and "\0" not in value
    )
    return value.strip()


def version(request, n):
    tag = request.headers.get("if-match", "")
    require(tag, 428, "请带上版本号", "version_required")
    require(
        tag in (f'"{n}"', f'"wl-{n}"'),
        412,
        "其他设备已更改，请核对后再提交",
        "conflict",
    )


class Private:
    def __init__(self, conn, p, markets):
        self.conn, self.p, self.markets = conn, p, markets
        self.ids = (p.site_id, p.user_id)

    async def one(self, query, params=()):
        return await (await self.conn.execute(query, params)).fetchone()

    async def all(self, query, params=()):
        return await (await self.conn.execute(query, params)).fetchall()

    async def lock(self):
        await self.conn.execute(
            "SELECT pg_advisory_xact_lock(hashtextextended(%s,0))",
            (":".join(map(str, self.ids)),),
        )
        require(
            (
                await self.one(
                    "SELECT atlas.check_member_version(%s) AS ok",
                    (self.p.authz_version,),
                )
            )["ok"],
            403,
            "权限已变化，请重新加载",
            "changed",
        )

    async def get(self, kind, key="main", default=None):
        r = await self.one(
            "SELECT revision,payload FROM atlas.private_objects WHERE kind=%s AND object_key=%s",
            (kind, key),
        )
        return (r["revision"], r["payload"]) if r else (0, copy.deepcopy(default))

    async def put(self, kind, key, data):
        row = await self.one(
            """INSERT INTO atlas.private_objects(site_id,owner_id,kind,object_key,revision,payload)
        VALUES(%s,%s,%s,%s,1,%s) ON CONFLICT(site_id,owner_id,kind,object_key)
        DO UPDATE SET payload=excluded.payload,revision=private_objects.revision+1,updated_at=now() RETURNING revision""",
            (*self.ids, kind, key, Jsonb(data)),
        )
        return row["revision"]

    async def drop(self, kind, key):
        await self.conn.execute(
            "DELETE FROM atlas.private_objects WHERE kind=%s AND object_key=%s",
            (kind, key),
        )

    async def list(self, kind):
        return await self.all(
            "SELECT object_key,revision,payload,updated_at FROM atlas.private_objects "
            "WHERE kind=%s ORDER BY updated_at DESC,object_key",
            (kind,),
        )

    def can(self, item, *actions):
        return bool(
            item
            and item["status"] == "active"
            and all(
                allows(self.markets, item["provider"], item["market"], a, item["id"])
                for a in actions
            )
        )

    async def catalog(self, ids):
        return {
            r["id"]: r
            for r in await self.all(
                "SELECT *,tick::float8 AS step FROM atlas.instruments WHERE id=ANY(%s)",
                (list(ids),),
            )
        }

    async def item(self, code, *actions):
        r = (await self.catalog([text(code, 128)])).get(code)
        require(self.can(r, *actions), 403, "当前品种不可用", "not_authorized")
        return r


def endpoint(handler):
    async def run(request, principal, conn):
        try:
            async with conn.transaction():
                require(
                    principal.role != "auditor" or handler.__name__ == "privacy",
                    403,
                    "只读审计身份",
                    "forbidden",
                )
                db = Private(conn, principal, [])
                body = {}
                if request.method != "GET":
                    require(
                        csrf_ok(request, principal), 403, "请刷新身份", "csrf_failed"
                    )
                    require(len(await request.body()) <= 65536, 413, "文件或请求过大")
                    body = await json_object(request)
                    require(body is not None)
                    try:
                        json.dumps(body, allow_nan=False, ensure_ascii=False).encode()
                    except (ValueError, UnicodeError):
                        raise Problem()
                    if handler.__name__ not in ("archive", "replay"):
                        await db.lock()
                db.markets, error = await _markets(request, principal, conn)
                if error:
                    return error
                res = await handler(request, db, body)
                return JSONResponse(res) if isinstance(res, dict) else res
        except Problem as e:
            return api_error(request, e.status, e.code, e.message)

    return run
