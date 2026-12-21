from .test_authz import org, allow, grant
from .org import write
from .helpers import csrf_of

URL = "/api/v1/me/watchlists"
A = "i_xshg_603728"
B = "i_xshg_600519"


def read(c):
    r = c.get(URL)
    assert r.status_code == 200, r.text
    return r.json()


def edit(c, data, path="/batch", method="POST", rev=None, key=None, expected=200):
    v = read(c)["revision"] if rev is None else rev
    headers = {"If-Match": f'"wl-{v}"', "X-CSRF-Token": csrf_of(c)}
    if key:
        headers["Idempotency-Key"] = key
    r = c.request(method, URL + path, json=data, headers=headers)
    assert r.status_code == expected, r.text
    return r.json()


def group(c, name):
    return edit(c, {"name": name}, "")["id"]


def test_private_groups_and_conflicts(org):
    c = org.alice
    for member in (org.alice_id, org.dave_id):
        grant(org, member, [allow(["ALL"], ["discover", "watch"])])
    home = read(c)["groups"][0]["id"]
    x = group(c, "芯片")
    y = group(org.dave, "芯片")
    assert x != y and home != read(org.dave)["groups"][0]["id"]
    add = {"op": "add", "list_ids": [home, x], "instrument_ids": [A, A]}
    assert edit(c, add, "/preview")["added_links"] == 2 and read(c)["total"] == 0
    first = edit(c, add, key="operation1")
    assert first == edit(c, add, rev=1, key="operation1")
    edit(c, {**add, "list_ids": [x]}, key="operation1", expected=409)
    assert read(c)["total"] == 1 and read(org.dave)["total"] == 0
    edit(org.dave, {**add, "list_ids": [y]})
    edit(c, {**add, "list_ids": [home, y]}, expected=404)
    edit(c, {"op": "detach", "list_id": x, "instrument_ids": [A]})
    assert read(c)["total"] == 1 and read(org.dave)["total"] == 1
    edit(c, {"name": "冲突"}, "/" + x, "PATCH", rev=1, expected=412)
    edit(c, {"name": "禁止"}, "/" + home, "PATCH", expected=422)
    edit(c, {**add, "list_ids": [x], "instrument_ids": [A, B]})
    preview = edit(c, {"op": "remove", "list_id": x}, "/preview")
    assert preview["unique"] == ["600519"]
    edit(c, {"destination": "default"}, "/" + x + "/remove")
    assert [i["id"] for i in read(c)["groups"][0]["items"]] == [A, B]
    edit(c, {"op": "order_items", "list_id": home, "instrument_ids": [B, A]})
    edit(c, {"op": "order_items", "list_id": home, "instrument_ids": [B]}, expected=404)
    delta = c.get("/api/v1/me/changes?since=1").json()
    assert delta["refresh"] and not delta["full"]
    assert read(org.owner)["total"] == read(org.admin)["total"] == 0


def test_revoke_watch(org):
    c = org.alice
    grant(org, org.alice_id, [allow([A], ["discover", "watch"])])
    x = group(c, "自选一")
    y = group(c, "自选二")
    data = {"op": "add", "list_ids": [x], "instrument_ids": [A, B]}
    assert edit(c, data, "/preview")["invalid"] == [B]
    edit(c, data, expected=403)
    assert read(c)["total"] == 0
    edit(c, {**data, "instrument_ids": [A]})
    edit(c, {"op": "copy", "list_ids": [y], "source_id": x, "instrument_ids": [A]})
    edit(c, {"op": "move", "list_ids": [x], "source_id": y, "instrument_ids": [A]})
    grant(org, org.alice_id, [])
    assert read(c)["groups"][1]["items"] == [
        {"id": A, "code": "603728", "available": False}
    ]
    edit(
        c,
        {"op": "copy", "list_ids": [y], "source_id": x, "instrument_ids": [A]},
        expected=403,
    )
    edit(c, {"op": "remove_everywhere", "instrument_ids": [A]})
    assert read(c)["total"] == 0
