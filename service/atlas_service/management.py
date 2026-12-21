"""成员管理、行情授权、站主交接与审计。管理写入要求再次认证，并与审计同事务提交。"""
from __future__ import annotations

import hashlib
import json
import uuid
from datetime import datetime, timezone

import psycopg
from starlette.responses import JSONResponse, Response

from .authz import ACTIONS
from .security import mask_email, new_token, token_hash
from .web import api_error, csrf_ok, if_match, json_object, trace_of

MANAGE = ("admin", "owner")
GRANT_FIELDS = {"provider", "market", "instruments", "actions", "effect", "valid_to", "basis_ref"}


def _iso(value):
    return value.isoformat() if value else None


def _guard(request, principal, *, write: bool, roles=MANAGE):
    """管理入口的统一校验。返回错误响应；通过时返回 None。"""
    if principal.role not in roles:
        return api_error(request, 403, "forbidden", "没有管理权限。")
    if write:
        if not csrf_ok(request, principal):
            return api_error(request, 403, "csrf_failed", "请求来源或令牌无效。")
        if not principal.step_up_fresh:
            return api_error(request, 401, "step_up_required", "请再次确认身份后再执行管理操作。",
                             {"reauth_url": "/auth/step-up?return_to=/"})
    return None


async def _audit(conn, request, principal, target_ref, action, reason, diff, result="ok"):
    await conn.execute(
        "INSERT INTO atlas.audit_log (site_id, actor_member_id, target_ref, action, reason, diff, result, trace)"
        " VALUES (%s, %s, %s, %s, %s, %s, %s, %s)",
        (principal.site_id, principal.membership_id, target_ref, action, reason,
         json.dumps(diff, ensure_ascii=False), result, trace_of(request)))


async def _target(request, principal, conn, member_id):
    """读取可管理的目标成员；不可管理与不存在返回相同的 404。"""
    try:
        uuid.UUID(member_id)
    except ValueError:
        return None, api_error(request, 404, "not_found", "找不到该成员。")
    cur = await conn.execute(
        "SELECT id, role, status, authz_version FROM atlas.memberships WHERE site_id = %s AND id = %s",
        (principal.site_id, member_id))
    row = await cur.fetchone()
    manageable = row is not None and (
        principal.role == "owner"
        or (principal.role == "admin" and row["role"] == "member"
            and str(row["id"]) != principal.membership_id))
    if not manageable:
        return None, api_error(request, 404, "not_found", "找不到该成员。")
    return row, None


def _version(request, target):
    """核对 If-Match 与目标当前授权版本。"""
    expected = if_match(request)
    if expected is None:
        return api_error(request, 428, "precondition_required", "请带上 If-Match 授权版本。")
    if expected != target["authz_version"]:
        return api_error(request, 412, "version_mismatch", "授权版本已变化，请重新读取。",
                         {"authz_version": target["authz_version"]})
    return None


async def list_members(request, principal, conn):
    error = _guard(request, principal, write=False)
    if error:
        return error
    cur = await conn.execute(
        "SELECT m.id, m.role, m.status, m.authz_version, m.updated_at, u.display_name, u.email,"
        " (SELECT count(*) FROM atlas.grants g WHERE g.site_id = m.site_id AND g.member_id = m.id"
        "  AND g.revoked_at IS NULL AND g.effect = 'allow') AS allow_count"
        " FROM atlas.memberships m JOIN atlas.users u ON u.id = m.user_id"
        " WHERE m.site_id = %(site)s AND (%(owner)s OR m.role = 'member')"
        " ORDER BY m.created_at", {"site": principal.site_id, "owner": principal.role == "owner"})
    rows = await cur.fetchall()
    return JSONResponse({"members": [{
        "id": str(r["id"]), "display_name": r["display_name"], "email_masked": mask_email(r["email"]),
        "role": r["role"], "status": r["status"], "authz_version": r["authz_version"],
        "allow_grants": r["allow_count"], "updated_at": _iso(r["updated_at"]),
    } for r in rows]})


async def create_invitation(request, principal, conn):
    error = _guard(request, principal, write=True)
    if error:
        return error
    body = await json_object(request)
    if body is None:
        return api_error(request, 400, "invalid_body", "请求体需为 JSON 对象。")
    email, role, reason = body.get("email"), body.get("role", "member"), body.get("reason")
    if (not isinstance(email, str) or "@" not in email or role not in ("member", "admin")
            or not isinstance(reason, str) or not reason.strip() or set(body) - {"email", "role", "reason"}):
        return api_error(request, 422, "invalid_field", "需要邮箱、角色与理由。",
                         {"fields": ["email", "role", "reason"]})
    if role != "member" and principal.role != "owner":
        return api_error(request, 403, "forbidden", "管理员只能邀请普通成员。")
    email = email.strip().lower()
    token = new_token()
    ttl = request.app.state.config.invite_ttl_seconds
    await conn.execute(
        "UPDATE atlas.invitations SET revoked_at = now()"
        " WHERE site_id = %s AND invited_email = %s AND consumed_at IS NULL AND revoked_at IS NULL",
        (principal.site_id, email))
    await conn.execute(
        "INSERT INTO atlas.invitations (site_id, invited_email, role, token_hash, invited_by, expires_at)"
        " VALUES (%s, %s, %s, %s, %s, now() + make_interval(secs => %s))",
        (principal.site_id, email, role, token_hash(token), principal.membership_id, ttl))
    await _audit(conn, request, principal, "invitation:" + hashlib.sha256(email.encode()).hexdigest()[:12],
                 "invitation.create", reason.strip(), {"role": role})
    return JSONResponse({"invite_url": request.app.state.config.origin + "/auth/start?invite=" + token,
                        "expires_in": ttl}, status_code=201)


async def set_member_status(request, principal, conn):
    error = _guard(request, principal, write=True)
    if error:
        return error
    body = await json_object(request)
    if body is None:
        return api_error(request, 400, "invalid_body", "请求体需为 JSON 对象。")
    status, reason = body.get("status"), body.get("reason")
    if (status not in ("active", "suspended") or not isinstance(reason, str) or not reason.strip()
            or set(body) - {"status", "reason"}):
        return api_error(request, 422, "invalid_field", "需要状态与理由。", {"fields": ["status", "reason"]})
    target, error = await _target(request, principal, conn, request.path_params["member_id"])
    if error:
        return error
    if str(target["id"]) == principal.membership_id:
        return api_error(request, 403, "forbidden", "不能停用或恢复自己。")
    error = _version(request, target)
    if error:
        return error
    cur = await conn.execute(
        "UPDATE atlas.memberships SET status = %s, authz_version = authz_version + 1, updated_at = now()"
        " WHERE site_id = %s AND id = %s AND authz_version = %s RETURNING authz_version",
        (status, principal.site_id, target["id"], target["authz_version"]))
    row = await cur.fetchone()
    if not row:
        return api_error(request, 412, "version_mismatch", "授权版本已变化，请重新读取。")
    if status == "suspended":
        cur = await conn.execute("SELECT atlas.admin_revoke_sessions(%s, %s) AS revoked",
                                   (principal.site_id, target["id"]))
        if (await cur.fetchone())["revoked"] < 0:
            return api_error(request, 403, "forbidden", "不能撤销该成员的会话。")
    await _audit(conn, request, principal, "member:" + str(target["id"]), "member.status", reason.strip(),
                 {"status": {"from": target["status"], "to": status}})
    return JSONResponse({"authz_version": row["authz_version"], "status": status})


def _validate_grants(raw):
    """校验授权列表，返回可直接入库的元组；格式不符返回 None。"""
    if not isinstance(raw, list) or len(raw) > 50:
        return None
    out = []
    for item in raw:
        if not isinstance(item, dict) or set(item) - GRANT_FIELDS or not {"provider", "market", "effect", "basis_ref"} <= set(item):
            return None
        provider, market, effect, basis = (item[k] for k in ("provider", "market", "effect", "basis_ref"))
        instruments, actions, valid_to = item.get("instruments", []), item.get("actions", []), item.get("valid_to")
        if not all(isinstance(v, str) and v.strip() for v in (provider, market, basis)) or effect not in ("allow", "deny"):
            return None
        if not isinstance(instruments, list) or not all(isinstance(v, str) and v for v in instruments):
            return None
        if not isinstance(actions, list) or not all(a in ACTIONS for a in actions):
            return None
        if valid_to is not None:
            try:
                valid_to = datetime.fromisoformat(valid_to)
            except (TypeError, ValueError):
                return None
            if valid_to.tzinfo is None or valid_to <= datetime.now(timezone.utc):
                return None
        out.append((provider.strip(), market.strip(), instruments, actions, effect, valid_to, basis.strip()))
    return out


async def put_grants(request, principal, conn):
    error = _guard(request, principal, write=True)
    if error:
        return error
    body = await json_object(request)
    if body is None:
        return api_error(request, 400, "invalid_body", "请求体需为 JSON 对象。")
    reason, grants = body.get("reason"), _validate_grants(body.get("grants"))
    if not isinstance(reason, str) or not reason.strip() or grants is None or set(body) - {"grants", "reason"}:
        return api_error(request, 422, "invalid_field", "授权格式不正确。", {"fields": ["grants", "reason"]})
    target, error = await _target(request, principal, conn, request.path_params["member_id"])
    if error:
        return error
    error = _version(request, target)
    if error:
        return error
    cur = await conn.execute(
        "UPDATE atlas.grants SET revoked_at = now()"
        " WHERE site_id = %s AND member_id = %s AND revoked_at IS NULL RETURNING id",
        (principal.site_id, target["id"]))
    before = len(await cur.fetchall())
    for provider, market, instruments, actions, effect, valid_to, basis in grants:
        await conn.execute(
            "INSERT INTO atlas.grants (site_id, member_id, provider, market, instrument_scope, actions,"
            " effect, valid_to, basis_ref, created_by) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
            (principal.site_id, target["id"], provider, market, instruments, actions, effect, valid_to,
             basis, principal.membership_id))
    cur = await conn.execute(
        "UPDATE atlas.memberships SET authz_version = authz_version + 1, updated_at = now()"
        " WHERE site_id = %s AND id = %s AND authz_version = %s RETURNING authz_version",
        (principal.site_id, target["id"], target["authz_version"]))
    row = await cur.fetchone()
    if not row:
        return api_error(request, 412, "version_mismatch", "授权版本已变化，请重新读取。")
    await _audit(conn, request, principal, "member:" + str(target["id"]), "grants.replace", reason.strip(),
                 {"before": before, "after": len(grants),
                  "markets": sorted({provider + "/" + market for provider, market, *_ in grants})})
    return JSONResponse({"authz_version": row["authz_version"], "grants": len(grants)})


async def create_transfer(request, principal, conn):
    error = _guard(request, principal, write=True, roles=("owner",))
    if error:
        return error
    body = await json_object(request)
    if body is None:
        return api_error(request, 400, "invalid_body", "请求体需为 JSON 对象。")
    to_member, reason = body.get("to_member_id"), body.get("reason")
    if not isinstance(to_member, str) or not isinstance(reason, str) or not reason.strip() or set(body) - {"to_member_id", "reason"}:
        return api_error(request, 422, "invalid_field", "需要接收人与理由。", {"fields": ["to_member_id", "reason"]})
    try:
        uuid.UUID(to_member)
    except ValueError:
        return api_error(request, 404, "not_found", "找不到该成员。")
    cur = await conn.execute(
        "SELECT id FROM atlas.memberships WHERE site_id = %s AND id = %s AND role = 'admin' AND status = 'active'",
        (principal.site_id, to_member))
    if not await cur.fetchone():
        return api_error(request, 404, "not_found", "找不到该成员。")
    try:
        cur = await conn.execute(
            "INSERT INTO atlas.transfers (site_id, from_member_id, to_member_id, expires_at)"
            " VALUES (%s, %s, %s, now() + interval '24 hours') RETURNING id, expires_at",
            (principal.site_id, principal.membership_id, to_member))
        row = await cur.fetchone()
    except psycopg.errors.UniqueViolation:
        return api_error(request, 409, "transfer_open", "已有未完成的交接。")
    await _audit(conn, request, principal, "member:" + to_member, "transfer.create", reason.strip(),
                 {"expires_in_hours": 24})
    return JSONResponse({"id": str(row["id"]), "expires_at": _iso(row["expires_at"])}, status_code=201)


async def accept_transfer(request, principal, conn):
    error = _guard(request, principal, write=True, roles=("admin",))
    if error:
        return error
    transfer_id = request.path_params["transfer_id"]
    try:
        uuid.UUID(transfer_id)
    except ValueError:
        return api_error(request, 404, "not_found", "找不到该交接。")
    cur = await conn.execute(
        "SELECT atlas.admin_accept_transfer(%s, %s, %s) AS outcome",
        (principal.site_id, transfer_id, trace_of(request)))
    outcome = (await cur.fetchone())["outcome"]
    if outcome == "ok":
        return JSONResponse({"role": "owner", "message": "已接受站主交接，双方旧会话已撤销。"})
    if outcome == "not_found":
        return api_error(request, 404, "not_found", "找不到该交接。")
    return api_error(request, 409, "transfer_" + outcome, "该交接已失效：" + outcome)


async def cancel_transfer(request, principal, conn):
    error = _guard(request, principal, write=True, roles=("owner",))
    if error:
        return error
    cur = await conn.execute(
        "UPDATE atlas.transfers SET cancelled_at = now()"
        " WHERE id = %s AND site_id = %s AND from_member_id = %s"
        " AND accepted_at IS NULL AND cancelled_at IS NULL RETURNING id",
        (request.path_params["transfer_id"], principal.site_id, principal.membership_id))
    if not await cur.fetchone():
        return api_error(request, 404, "not_found", "找不到该交接。")
    await _audit(conn, request, principal, "transfer:" + request.path_params["transfer_id"],
                 "transfer.cancel", "站主取消交接", {})
    return Response(status_code=204)


async def list_audit(request, principal, conn):
    if principal.role not in ("admin", "owner", "auditor"):
        return api_error(request, 403, "forbidden", "没有审计权限。")
    try:
        limit = min(100, max(1, int(request.query_params.get("limit", "50"))))
    except ValueError:
        return api_error(request, 400, "invalid_query", "limit 需为整数。")
    cur = await conn.execute(
        "SELECT id, at, actor_member_id, target_ref, action, reason, diff, result, trace"
        " FROM atlas.audit_log WHERE site_id = %s ORDER BY id DESC LIMIT %s",
        (principal.site_id, limit))
    return JSONResponse({"entries": [{
        "id": r["id"], "at": _iso(r["at"]), "actor": str(r["actor_member_id"]), "target": r["target_ref"],
        "action": r["action"], "reason": r["reason"], "diff": r["diff"], "result": r["result"], "trace": r["trace"],
    } for r in await cur.fetchall()]})
