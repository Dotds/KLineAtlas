"""行情授权：站点许可、成员授权与有效能力。默认拒绝。"""
from __future__ import annotations

ACTIONS = ("discover", "watch", "quote", "bars", "depth", "derive", "store", "notify", "export")


def _valid(row, now) -> bool:
    return row["valid_from"] <= now and (row["valid_to"] is None or now < row["valid_to"])


def effective(licenses, grants, now) -> list[dict]:
    """站点许可与成员授权合并成有效能力。

    允许项相加；拒绝项优先，且只作用于它写明的品种（写明 ALL 才是整个市场）。
    超出站点许可的动作不算。
    """
    site: dict[tuple[str, str], set[str]] = {}
    for lic in licenses:
        if _valid(lic, now):
            site.setdefault((lic["provider"], lic["market"]), set()).update(lic["actions"])
    entries: dict[tuple[str, str], dict] = {}
    for grant in grants:
        if not _valid(grant, now):
            continue
        key = (grant["provider"], grant["market"])
        entry = entries.setdefault(key, {"allow": set(), "deny_all": set(), "scope": set(),
                                         "denied": {}, "all": False})
        scope, actions = set(grant["instrument_scope"]), set(grant["actions"])
        if grant["effect"] == "allow":
            entry["allow"].update(a for a in actions if a in site.get(key, set()))
            if "ALL" in scope:
                entry["all"] = True
            else:
                entry["scope"].update(scope)
        elif "ALL" in scope:
            entry["deny_all"].update(actions)
        else:
            for instrument in scope:
                entry["denied"].setdefault(instrument, set()).update(actions)
    markets = []
    for (provider, market), entry in sorted(entries.items()):
        actions = sorted(entry["allow"] - entry["deny_all"])
        if not actions:
            continue
        markets.append({
            "provider": provider, "market": market, "actions": actions,
            "instruments": "ALL" if entry["all"] else sorted(entry["scope"]),
            "denied": [{"instrument": i, "actions": sorted(a)} for i, a in sorted(entry["denied"].items())],
        })
    return markets


def allows(markets, provider: str, market: str, action: str, instrument: str | None = None) -> bool:
    for entry in markets:
        if entry["provider"] != provider or entry["market"] != market or action not in entry["actions"]:
            continue
        if instrument is None:
            return True
        if entry["instruments"] != "ALL" and instrument not in entry["instruments"]:
            continue
        denied = next((d["actions"] for d in entry["denied"] if d["instrument"] == instrument), ())
        return action not in denied
    return False
