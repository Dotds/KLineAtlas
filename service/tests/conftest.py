"""测试夹具：真实 PostgreSQL、真实 HTTP 服务与受控身份提供方。"""
from __future__ import annotations

import copy
import os
import uuid

import psycopg
import pytest
from psycopg import sql
from psycopg.conninfo import make_conninfo

from atlas_service import admin as admin_ops
from atlas_service import migrate
from atlas_service.cli import bootstrap_database

from .helpers import Server, Service, free_port
from .oidc_stub import create_stub

ADMIN_URL = os.environ.get("ATLAS_TEST_ADMIN_URL")
OWNER_PASSWORD = os.environ.get("ATLAS_DB_OWNER_PASSWORD", "owner_test_pw")
APP_PASSWORD = os.environ.get("ATLAS_DB_APP_PASSWORD", "app_test_pw")
TABLES = ("worker_health", "calendar", "deletion_ledger", "grants", "audit_log", "transfers", "preferences", "sessions", "auth_requests",
          "invitations", "memberships", "identities", "users", "site_licenses", "instruments")

@pytest.fixture(scope="session")
def database():
    if not ADMIN_URL:
        pytest.skip("需要 ATLAS_TEST_ADMIN_URL 指向 PostgreSQL 超级用户连接")
    name = "atlas_test_" + uuid.uuid4().hex[:12]
    bootstrap_database(ADMIN_URL, db_name=name, owner_role="atlas_owner", app_role="atlas_app",
                       owner_password=OWNER_PASSWORD, app_password=APP_PASSWORD)
    owner_url = make_conninfo(ADMIN_URL, dbname=name, user="atlas_owner", password=OWNER_PASSWORD)
    app_url = make_conninfo(ADMIN_URL, dbname=name, user="atlas_app", password=APP_PASSWORD)
    migrate.apply(owner_url)
    with psycopg.connect(owner_url) as conn:
        site = admin_ops.create_site(conn, "test-site", "烛图测试站")
        conn.commit()
    yield {"name": name, "owner_url": owner_url, "app_url": app_url, "site_id": site[0]}
    with psycopg.connect(ADMIN_URL, autocommit=True) as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = %s AND pid <> pg_backend_pid()", (name,))
            cur.execute(sql.SQL("DROP DATABASE IF EXISTS {}").format(sql.Identifier(name)))


@pytest.fixture(autouse=True)
def clean_tables(database, stub, stub_b):
    """每个用例从空表和默认测试身份开始，结束后恢复身份提供方的改动。"""
    saved = (copy.deepcopy(stub.identities), copy.deepcopy(stub_b.identities))
    with psycopg.connect(database["owner_url"]) as conn:
        with conn.cursor() as cur:
            cur.execute("TRUNCATE " + ", ".join(f"atlas.{t}" for t in TABLES) + " CASCADE")
        conn.commit()
    yield
    stub.identities, stub_b.identities = saved


def _stub():
    port = free_port()
    app, stub = create_stub(f"http://127.0.0.1:{port}")
    stub.server = Server(app, port).start()
    return stub


@pytest.fixture(scope="session")
def stub():
    stub = _stub()
    yield stub
    stub.server.stop()


@pytest.fixture(scope="session")
def stub_b():
    stub = _stub()
    yield stub
    stub.server.stop()


@pytest.fixture
def service(database, stub):
    service = Service(app_url=database["app_url"], owner_url=database["owner_url"],
                      site_id=database["site_id"], stub=stub, port=free_port())
    yield service
    service.stop()


@pytest.fixture
def service_b(database, stub_b):
    service = Service(app_url=database["app_url"], owner_url=database["owner_url"],
                      site_id=database["site_id"], stub=stub_b, port=free_port())
    yield service
    service.stop()
