from .helpers import login


def test_invited_member_can_join(service, stub):
    client = service.client()
    token = service.invite("lin.an@example.test")
    response = login(client, stub, "alice", invite=token)
    assert response.status_code == 200, response.text
    assert "林安" in response.text
    me = client.get("/api/v1/me").json()
    assert me["user"]["display_name"] == "林安"
    assert me["user"]["email_masked"] == "l***@example.test"
    assert me["role"] == "member"
    assert "csrf" not in me and "token" not in me
    with service.owner() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT count(*) AS n FROM atlas.memberships")
            assert cur.fetchone()["n"] == 1
