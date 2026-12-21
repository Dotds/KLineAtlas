"""版本化迁移：按文件名顺序执行，记录校验和，重复执行时核对。"""
from __future__ import annotations

import hashlib
from pathlib import Path

import psycopg

MIGRATIONS = Path(__file__).with_name("migrations")
LOCK_ID = 0x4B4C4154


def available() -> list[Path]:
    return sorted(MIGRATIONS.glob("*.sql"))


def apply(owner_url: str) -> list[str]:
    """在 atlas_owner 连接上执行尚未应用的迁移，返回本次应用的版本。"""
    applied: list[str] = []
    with psycopg.connect(owner_url, autocommit=False) as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT pg_advisory_lock(%s)", (LOCK_ID,))
            cur.execute("CREATE SCHEMA IF NOT EXISTS atlas")
            cur.execute(
                "CREATE TABLE IF NOT EXISTS atlas.schema_migrations ("
                "version text PRIMARY KEY, checksum text NOT NULL,"
                " applied_at timestamptz NOT NULL DEFAULT now())")
        conn.commit()
        try:
            for path in available():
                version = path.stem
                checksum = hashlib.sha256(path.read_bytes()).hexdigest()
                with conn.cursor() as cur:
                    cur.execute("SELECT checksum FROM atlas.schema_migrations WHERE version = %s", (version,))
                    row = cur.fetchone()
                    if row:
                        if row[0] != checksum:
                            raise RuntimeError(f"迁移 {version} 已应用且内容已变更")
                        conn.rollback()
                        continue
                    cur.execute(path.read_text(encoding="utf-8"))
                    cur.execute("INSERT INTO atlas.schema_migrations (version, checksum) VALUES (%s, %s)",
                                (version, checksum))
                conn.commit()
                applied.append(version)
        finally:
            with conn.cursor() as cur:
                cur.execute("SELECT pg_advisory_unlock(%s)", (LOCK_ID,))
            conn.commit()
    return applied
