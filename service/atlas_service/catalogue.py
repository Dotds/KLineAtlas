"""由部署方运行，导入有证据的许可、市场日历和目录。无默认授权。"""

import json, os, sys, psycopg
from datetime import datetime, timezone
from psycopg.types.json import Jsonb
from .sources import http, FAPI


def main(path):
    config = json.load(open(path, encoding="utf8"))
    items = config.get("stocks", [])
    if config.get("binance"):
        r = http.get(FAPI + "exchangeInfo", timeout=10)
        r.raise_for_status()
        for x in r.json()["symbols"]:
            if (
                x["status"] != "TRADING"
                or x["quoteAsset"] != "USDT"
                or x["contractType"] not in ("PERPETUAL", "TRADIFI_PERPETUAL")
            ):
                continue
            symbol = x["symbol"]
            if config["binance"] != "ALL" and symbol not in config["binance"]:
                continue
            items.append(
                dict(
                    id=f"binance.{symbol}.{x['onboardDate']}",
                    provider="binance",
                    market="perp",
                    kind="perpetual",
                    native_symbol=symbol,
                    venue="Binance",
                    name=x["baseAsset"] + " 永续",
                    quote_ccy="USDT",
                    source_epoch=str(x["onboardDate"]),
                    tick=next(
                        f["tickSize"]
                        for f in x["filters"]
                        if f["filterType"] == "PRICE_FILTER"
                    ),
                )
            )
    with psycopg.connect(os.environ["ATLAS_OWNER_DATABASE_URL"]) as conn:
        site = conn.execute(
            "SELECT id FROM atlas.sites WHERE slug=%s", (os.environ["ATLAS_SITE_SLUG"],)
        ).fetchone()[0]
        for x in items:
            if x["market"] not in ("cn", "hk", "perp") or not x["source_epoch"]:
                raise ValueError("market or epoch")
            conn.execute(
                """INSERT INTO atlas.instruments(id,provider,market,kind,native_symbol,name,quote_ccy,tick,venue,source_epoch,listing_epoch)
                VALUES(%(id)s,%(provider)s,%(market)s,%(kind)s,%(native_symbol)s,%(name)s,%(quote_ccy)s,%(tick)s,%(venue)s,%(source_epoch)s,%(listing_epoch)s)
                ON CONFLICT(id) DO UPDATE SET tick=excluded.tick,name=excluded.name WHERE instruments.source_epoch=excluded.source_epoch
                AND instruments.native_symbol=excluded.native_symbol AND instruments.provider=excluded.provider""",
                {**x, "listing_epoch": x.get("listing_epoch", 1)},
            )
        for day in config.get("calendar", []):
            conn.execute(
                """INSERT INTO atlas.calendar VALUES(%s,%s,%s,%s) ON CONFLICT(venue,day)
             DO UPDATE SET sessions=excluded.sessions,basis_ref=excluded.basis_ref""",
                (day["venue"], day["day"], Jsonb(day["sessions"]), day["basis_ref"]),
            )
        for l in config.get("licenses", []):
            if (
                l.get("audience") != "site"
                or not l["basis_ref"].strip()
                or not l["valid_to"]
                or not l["verified_at"]
            ):
                raise ValueError("site license")
            conn.execute(
                """INSERT INTO atlas.site_licenses(site_id,provider,market,actions,valid_to,basis_ref,audience,verified_at)
             VALUES(%s,%s,%s,%s,%s,%s,'site',%s) ON CONFLICT(site_id,provider,market,basis_ref)
             DO UPDATE SET valid_to=excluded.valid_to,verified_at=excluded.verified_at,actions=excluded.actions,audience='site'""",
                (
                    site,
                    l["provider"],
                    l["market"],
                    l["actions"],
                    l["valid_to"],
                    l["basis_ref"],
                    l["verified_at"],
                ),
            )
    print("已处理目录", len(items))


if __name__ == "__main__":
    main(sys.argv[1])
