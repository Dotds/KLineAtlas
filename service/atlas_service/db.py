"""连接池与事务上下文。上下文只在本事务内有效，事务结束即失效。"""
from __future__ import annotations

from contextlib import asynccontextmanager

from psycopg.rows import dict_row
from psycopg_pool import AsyncConnectionPool

CONTEXT_KEYS = ("site_id", "user_id", "session_token_hash", "auth_state", "member_id", "role")


def create_pool(dsn: str, *, max_size: int = 8) -> AsyncConnectionPool:
    return AsyncConnectionPool(
        conninfo=dsn, min_size=1, max_size=max_size, open=False,
        kwargs={"row_factory": dict_row, "autocommit": False, "connect_timeout": 10},
    )


async def set_context(conn, **values) -> None:
    """写入可信上下文；未给出的键清空，缺失即拒绝。"""
    names = ", ".join(f"set_config('app.{key}', %s::text, true)" for key in CONTEXT_KEYS)
    params = tuple(str(values.get(key) or "") for key in CONTEXT_KEYS)
    await conn.execute(f"SELECT {names}", params)


@asynccontextmanager
async def transaction(pool: AsyncConnectionPool, **context):
    async with pool.connection() as conn:
        async with conn.transaction():
            await set_context(conn, **context)
            yield conn
