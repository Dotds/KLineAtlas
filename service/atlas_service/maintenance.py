"""离线维护。删除台账需独立备份，恢复时在启动服务和工作进程前应用。"""

import os, sys, psycopg


def cleanup(conn):
    conn.execute("DELETE FROM atlas.auth_requests WHERE expires_at <= now()")
    conn.execute("""DELETE FROM atlas.private_objects WHERE
     (kind IN ('receipt','export') AND updated_at<=now()-interval '24 hours') OR
     (kind='change' AND updated_at<=now()-interval '30 days') OR
     (kind='scan' AND updated_at<=now()-interval '15 minutes')""")
    conn.execute("""INSERT INTO atlas.deletion_ledger(site_id,owner_id)
      SELECT p.site_id,p.owner_id FROM atlas.private_objects p JOIN atlas.memberships m
      ON m.user_id=p.owner_id AND m.site_id=p.site_id
      WHERE p.kind='erase' AND to_timestamp((payload->>'until')::bigint/1000.0)<=now() AND m.role<>'owner'
      ON CONFLICT DO NOTHING""")
    for site, user in conn.execute(
        "SELECT site_id,owner_id FROM atlas.deletion_ledger"
    ):
        row = conn.execute(
            "SELECT id,role FROM atlas.memberships WHERE site_id=%s AND user_id=%s FOR UPDATE",
            (site, user),
        ).fetchone()
        if not row:
            continue
        mid, role = row
        if role == "owner":
            raise RuntimeError("恢复存在站主冲突，保持隔离并人工完成交接")
        for table in ("private_objects", "preferences"):
            conn.execute(
                f"DELETE FROM atlas.{table} WHERE site_id=%s AND owner_id=%s",
                (site, user),
            )
        conn.execute(
            "DELETE FROM atlas.sessions WHERE site_id=%s AND user_id=%s", (site, user)
        )
        conn.execute(
            "UPDATE atlas.invitations SET invited_email='erased@invalid',revoked_at=now() WHERE site_id=%s AND consumed_by=%s",
            (site, user),
        )
        conn.execute(
            "DELETE FROM atlas.grants WHERE site_id=%s AND member_id=%s", (site, mid)
        )
        conn.execute(
            "DELETE FROM atlas.delegations WHERE site_id=%s AND member_id=%s",
            (site, mid),
        )
        conn.execute(
            "UPDATE atlas.memberships SET status='suspended',role='member' WHERE id=%s AND status='active'",
            (mid,),
        )
        other = conn.execute(
            "SELECT 1 FROM atlas.memberships WHERE user_id=%s AND site_id<>%s AND status='active'",
            (user, site),
        ).fetchone()
        if not other:
            conn.execute("DELETE FROM atlas.identities WHERE user_id=%s", (user,))
            conn.execute(
                "UPDATE atlas.users SET display_name='已注销',email='erased@invalid' WHERE id=%s",
                (user,),
            )


def restore(conn, ledger):
    for site, user in ledger:
        conn.execute(
            "INSERT INTO atlas.deletion_ledger(site_id,owner_id) VALUES(%s,%s) ON CONFLICT DO NOTHING",
            (site, user),
        )
    cleanup(conn)
    conn.execute("UPDATE atlas.sessions SET revoked_at=now() WHERE revoked_at IS NULL")
    conn.execute("DELETE FROM atlas.auth_requests")
    conn.execute("DELETE FROM atlas.worker_health")
    conn.execute(
        "UPDATE atlas.invitations SET revoked_at=now() WHERE revoked_at IS NULL AND consumed_at IS NULL"
    )
    conn.execute(
        "DELETE FROM atlas.private_objects WHERE kind IN ('export','scan','receipt')"
    )
    conn.execute("""UPDATE atlas.private_objects SET payload=payload||'{"enabled":false,"_state":{}}'::jsonb
      WHERE kind='alert'""")
    conn.execute("UPDATE atlas.site_licenses SET audience='personal'")
    if conn.execute("""SELECT s.id FROM atlas.sites s LEFT JOIN atlas.memberships m
      ON m.site_id=s.id AND m.role='owner' AND m.status='active' GROUP BY s.id HAVING count(m.id)<>1""").fetchone():
        raise RuntimeError("站主约束异常，禁止上线")


if __name__ == "__main__":
    import json

    with psycopg.connect(os.environ["ATLAS_OWNER_DATABASE_URL"]) as conn:
        if sys.argv[1:] == ["cleanup"]:
            cleanup(conn)
        elif sys.argv[1:] == ["ledger"]:
            print(
                json.dumps(
                    conn.execute(
                        "SELECT site_id::text,owner_id::text FROM atlas.deletion_ledger"
                    ).fetchall()
                )
            )
        elif (
            sys.argv[1:] == ["restore-isolated"]
            and os.environ.get("ATLAS_ISOLATED") == "1"
        ):
            restore(conn, json.load(sys.stdin))
        else:
            raise SystemExit("cleanup / ledger / restore-isolated")
