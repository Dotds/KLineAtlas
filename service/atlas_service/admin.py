"""部署期管理操作。只在 atlas_owner 连接上执行，不对请求开放。"""
from __future__ import annotations

from .security import new_token, token_hash


class AdminError(RuntimeError):
    pass


def create_site(conn, slug: str, name: str) -> dict:
    with conn.cursor() as cur:
        cur.execute(
            "INSERT INTO atlas.sites (slug, name) VALUES (%s, %s)"
            " ON CONFLICT (slug) DO NOTHING RETURNING id, slug, name", (slug, name))
        row = cur.fetchone()
        if row:
            return row
        cur.execute("SELECT id, slug, name FROM atlas.sites WHERE slug = %s", (slug,))
        return cur.fetchone()


def issue_invite(conn, *, site_id, email: str, role: str = "member",
                 ttl_seconds: int = 86400, invited_by=None) -> str:
    """签发一次性邀请。同一地址的旧邀请在同一事务内作废。"""
    if role not in ("member", "admin", "owner"):
        raise AdminError("角色无效")
    address = email.strip().lower()
    token = new_token()
    with conn.cursor() as cur:
        cur.execute(
            "UPDATE atlas.invitations SET revoked_at = now()"
            " WHERE site_id = %s AND invited_email = %s"
            " AND consumed_at IS NULL AND revoked_at IS NULL", (site_id, address))
        cur.execute(
            "INSERT INTO atlas.invitations (site_id, invited_email, role, token_hash, invited_by, expires_at)"
            " VALUES (%s, %s, %s, %s, %s, now() + make_interval(secs => %s))",
            (site_id, address, role, token_hash(token), invited_by, ttl_seconds))
    return token


def bootstrap_owner_invite(conn, *, site_id, email: str, ttl_seconds: int = 86400) -> str:
    """首站主一次性初始化：已有站主或未过期的站主邀请时拒绝。"""
    with conn.cursor() as cur:
        cur.execute("SELECT 1 FROM atlas.memberships WHERE site_id = %s AND role = 'owner'", (site_id,))
        if cur.fetchone():
            raise AdminError("本站已有站主，不能重复初始化")
        cur.execute(
            "SELECT 1 FROM atlas.invitations WHERE site_id = %s AND role = 'owner'"
            " AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > now()", (site_id,))
        if cur.fetchone():
            raise AdminError("已有未过期的站主邀请")
    return issue_invite(conn, site_id=site_id, email=email, role="owner", ttl_seconds=ttl_seconds)
