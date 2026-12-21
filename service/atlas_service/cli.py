"""部署期命令行：建库、迁移、初始化站点与签发邀请。不对请求开放。"""
from __future__ import annotations

import argparse
import os
import sys

import psycopg
from psycopg import sql
from psycopg.conninfo import make_conninfo

from . import admin, migrate


def _env(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise SystemExit(f"缺少环境变量 {name}")
    return value


def bootstrap_database(admin_url: str, *, db_name: str, owner_role: str, app_role: str,
                       owner_password: str, app_password: str) -> None:
    """用超级用户建立两个角色与数据库。应用角色不拥有表，也没有绕过行级安全的权限。"""
    with psycopg.connect(admin_url, autocommit=True) as conn:
        with conn.cursor() as cur:
            for role, password, bypass in ((owner_role, owner_password, True),
                                           (app_role, app_password, False)):
                cur.execute("SELECT 1 FROM pg_roles WHERE rolname = %s", (role,))
                if not cur.fetchone():
                    cur.execute(sql.SQL("CREATE ROLE {} LOGIN PASSWORD {}").format(
                        sql.Identifier(role), sql.Literal(password)))
                cur.execute(sql.SQL("ALTER ROLE {} NOSUPERUSER NOCREATEDB NOCREATEROLE {}").format(
                    sql.Identifier(role), sql.SQL("BYPASSRLS") if bypass else sql.SQL("NOBYPASSRLS")))
            cur.execute("SELECT 1 FROM pg_database WHERE datname = %s", (db_name,))
            if not cur.fetchone():
                cur.execute(sql.SQL("CREATE DATABASE {} OWNER {}").format(
                    sql.Identifier(db_name), sql.Identifier(owner_role)))
            cur.execute(sql.SQL("REVOKE ALL ON DATABASE {} FROM PUBLIC").format(sql.Identifier(db_name)))
            cur.execute(sql.SQL("GRANT CONNECT ON DATABASE {} TO {}").format(
                sql.Identifier(db_name), sql.Identifier(app_role)))
    with psycopg.connect(make_conninfo(admin_url, dbname=db_name), autocommit=True) as conn:
        with conn.cursor() as cur:
            cur.execute("REVOKE CREATE ON SCHEMA public FROM PUBLIC")


def _site(conn, slug: str) -> dict:
    with conn.cursor() as cur:
        cur.execute("SELECT id, slug, name FROM atlas.sites WHERE slug = %s", (slug,))
        row = cur.fetchone()
    if not row:
        raise SystemExit("站点不存在，请先执行 init-site")
    return row


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m atlas_service.cli")
    commands = parser.add_subparsers(dest="command", required=True)

    boot = commands.add_parser("bootstrap-db", help="建立角色与数据库")
    boot.add_argument("--admin-url", default=os.environ.get("ATLAS_ADMIN_DATABASE_URL"))
    boot.add_argument("--database", default=os.environ.get("ATLAS_DB_NAME", "atlas"))
    boot.add_argument("--owner-role", default="atlas_owner")
    boot.add_argument("--app-role", default="atlas_app")

    commands.add_parser("migrate", help="执行尚未应用的迁移")

    init = commands.add_parser("init-site", help="创建站点，已存在时不改动")
    init.add_argument("--name", default=os.environ.get("ATLAS_SITE_NAME"))

    owner = commands.add_parser("bootstrap-owner", help="签发首站主的一次性邀请")
    owner.add_argument("--email", required=True)

    invite = commands.add_parser("invite", help="签发一次性邀请并作废同一地址的旧邀请")
    invite.add_argument("--email", required=True)
    invite.add_argument("--role", choices=("member", "admin"), default="member")

    args = parser.parse_args(argv)
    owner_url = _env("ATLAS_OWNER_DATABASE_URL")

    if args.command == "bootstrap-db":
        if not args.admin_url:
            raise SystemExit("缺少 --admin-url 或 ATLAS_ADMIN_DATABASE_URL")
        bootstrap_database(
            args.admin_url, db_name=args.database, owner_role=args.owner_role, app_role=args.app_role,
            owner_password=_env("ATLAS_DB_OWNER_PASSWORD"), app_password=_env("ATLAS_DB_APP_PASSWORD"))
        print("bootstrap ok:", args.database)
        return 0

    if args.command == "migrate":
        applied = migrate.apply(owner_url)
        print("applied:", ", ".join(applied) if applied else "无新增")
        return 0

    with psycopg.connect(owner_url, autocommit=False) as conn:
        if args.command == "init-site":
            if not args.name:
                raise SystemExit("缺少 --name 或 ATLAS_SITE_NAME")
            site = admin.create_site(conn, _env("ATLAS_SITE_SLUG"), args.name)
            print("site:", site)
        else:
            site = _site(conn, _env("ATLAS_SITE_SLUG"))
            ttl = int(os.environ.get("ATLAS_INVITE_TTL_SECONDS") or 86400)
            try:
                if args.command == "bootstrap-owner":
                    token = admin.bootstrap_owner_invite(conn, site_id=site[0], email=args.email, ttl_seconds=ttl)
                else:
                    token = admin.issue_invite(conn, site_id=site[0], email=args.email, role=args.role, ttl_seconds=ttl)
            except admin.AdminError as error:
                raise SystemExit(str(error)) from error
            print(f"{_env('ATLAS_ORIGIN')}/auth/start?invite={token}")
        conn.commit()
    return 0


if __name__ == "__main__":
    sys.exit(main())
