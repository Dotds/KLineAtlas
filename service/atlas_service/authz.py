"""按每个动作求许可交集。只有品种集合相同的动作可以合并展示。"""

from collections import defaultdict

ACTIONS = (
    "discover",
    "watch",
    "quote",
    "bars",
    "depth",
    "derive",
    "store",
    "notify",
    "export",
)


def _valid(row, now):
    return row["valid_from"] <= now and (
        row["valid_to"] is None or now < row["valid_to"]
    )


def effective(licenses, grants, now):
    permitted = {
        (r["provider"], r["market"], a)
        for r in licenses
        if _valid(r, now)
        for a in r["actions"]
        if a in ACTIONS and str(r.get("basis_ref", "ok")).strip()
    }
    positive, negative = defaultdict(set), defaultdict(set)
    for rule in grants:
        if not _valid(rule, now):
            continue
        target = positive if rule["effect"] == "allow" else negative
        for action in rule["actions"]:
            key = (rule["provider"], rule["market"], action)
            if key in permitted:
                target[key].update(rule["instrument_scope"])
    rows = {}
    for key, scope in sorted(positive.items()):
        provider, market, action = key
        excluded = negative[key]
        if "ALL" in excluded or not scope:
            continue
        scope = ("ALL",) if "ALL" in scope else tuple(sorted(scope))
        entry = rows.setdefault(
            (provider, market, scope),
            {
                "provider": provider,
                "market": market,
                "actions": [],
                "instruments": "ALL" if scope == ("ALL",) else list(scope),
                "denied": defaultdict(list),
            },
        )
        entry["actions"].append(action)
        for item in excluded:
            entry["denied"][item].append(action)
    for entry in rows.values():
        entry["denied"] = [
            {"instrument": i, "actions": actions}
            for i, actions in sorted(entry["denied"].items())
        ]
    return list(rows.values())


def allows(markets, provider, market, action, instrument=None):
    for row in markets:
        if (provider, market) != (row["provider"], row["market"]) or action not in row[
            "actions"
        ]:
            continue
        scope = row["instruments"]
        denied = {d["instrument"] for d in row["denied"] if action in d["actions"]}
        if instrument is None:
            return scope == "ALL" or bool(set(scope) - denied)
        return (scope == "ALL" or instrument in scope) and instrument not in denied
    return False
