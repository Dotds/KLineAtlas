"""导出引用限本人、限时。注销等待期内只允许重新认证后撤回。"""

import uuid
from starlette.responses import JSONResponse
from .private import require, fields
from .sources import now
from .web import api_error

DAY = 86400000


async def privacy(request, db, b):
    if not db.p.step_up_fresh:
        return api_error(
            request,
            401,
            "step_up_required",
            "请再次确认身份",
            {"reauth_url": "/auth/step-up?return_to=/"},
        )
    if request.method == "GET":
        key = request.path_params["key"]
        _, job = await db.get("export", key)
        require(job and now() < job["until"], 404, "下载入口已过期")
        return JSONResponse(
            job["data"],
            headers={
                "Content-Disposition": 'attachment; filename="atlas-personal.json"'
            },
        )
    fields(b, "action")
    require(
        (request.url.path.endswith("/withdraw")) == (b["action"] == "withdraw"), 403
    )
    if b["action"] == "export":
        key = str(uuid.uuid4())
        data = {"format": "atlas-personal/1", "created": now()}
        for kind in ("watch", "drawing", "layout", "templates", "filters", "journal"):
            data[kind] = [
                {"key": x["object_key"], "value": x["payload"]}
                for x in await db.list(kind)
            ]
        await db.put("export", key, {"until": now() + 900000, "data": data})
        return {"url": "/api/v1/me/export/" + key}
    if b["action"] == "withdraw":
        _, pending = await db.get("erase")
        require(pending and pending["until"] > now(), 409, "撤回期已结束")
        await db.drop("erase", "main")
    else:
        require(b["action"] == "erase" and db.p.role != "owner", 403, "站主须先交接")
        await db.put("erase", "main", {"until": now() + 7 * DAY})
        for row in await db.list("alert"):
            rule = row["payload"]
            rule.update(enabled=False, _state={})
            await db.put("alert", row["object_key"], rule)
    await db.conn.execute(
        "UPDATE atlas.sessions SET revoked_at=now() WHERE site_id=%s AND user_id=%s AND revoked_at IS NULL",
        db.ids,
    )
    return {"locked": True}
