"""受控测试环境里的最小 OpenID Connect 提供方。不用于生产。"""
from __future__ import annotations

import base64
import hashlib
import secrets
import threading
import time
from dataclasses import dataclass, field
from urllib.parse import quote, urlencode

from joserfc import jwk, jwt
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import HTMLResponse, JSONResponse, RedirectResponse
from starlette.routing import Route

KID = "stub-key"


@dataclass
class Identity:
    subject: str
    email: str
    name: str
    email_verified: bool = True
    overrides: dict = field(default_factory=dict)

    def claims(self, issuer: str, client_id: str, nonce: str, access_token: str) -> dict:
        now = int(time.time())
        digest = hashlib.sha256(access_token.encode()).digest()
        claims = {
            "iss": issuer,
            "sub": self.subject,
            "aud": client_id,
            "iat": now, "auth_time":now, "amr":["mfa"],
            "exp": now + 300,
            "nonce": nonce,
            "email": self.email,
            "email_verified": self.email_verified,
            "name": self.name,
            "at_hash": base64.urlsafe_b64encode(digest[: len(digest) // 2]).rstrip(b"=").decode(),
        }
        for key, value in self.overrides.items():
            if value is None:
                claims.pop(key, None)
            else:
                claims[key] = value
        return claims


def default_identities() -> dict[str, Identity]:
    return {
        "alice": Identity("alice-sub", "lin.an@example.test", "林安"),
        "bob": Identity("bob-sub", "gu.ning@example.test", "顾宁"),
        "carol": Identity("carol-sub", "zhou.lan@example.test", "周岚"),
        "unverified": Identity("unverified-sub", "lin.an@example.test", "林安", email_verified=False),
        "wrong-aud": Identity("wrong-aud-sub", "lin.an@example.test", "林安", overrides={"aud": "other-client"}),
        "wrong-nonce": Identity("wrong-nonce-sub", "lin.an@example.test", "林安", overrides={"nonce": "tampered"}),
        "expired": Identity("expired-sub", "lin.an@example.test", "林安",
                            overrides={"exp": int(time.time()) - 600, "iat": int(time.time()) - 1200}),
        "wrong-issuer": Identity("wrong-issuer-sub", "lin.an@example.test", "林安",
                                 overrides={"iss": "https://issuer.invalid"}),
        "no-email": Identity("no-email-sub", "lin.an@example.test", "林安", overrides={"email": None}),
    }


class Stub:
    def __init__(self, issuer: str, client_id: str, client_secret: str):
        self.issuer = issuer.rstrip("/")
        self.client_id, self.client_secret = client_id, client_secret
        self.identities = default_identities()
        self._codes: dict[str, dict] = {}
        self._lock = threading.Lock()
        self._key = jwk.RSAKey.generate_key(2048, parameters={"kid": KID, "use": "sig", "alg": "RS256"})

    def _metadata(self, request: Request) -> JSONResponse:
        base = self.issuer
        return JSONResponse({
            "issuer": base,
            "authorization_endpoint": base + "/authorize",
            "token_endpoint": base + "/token",
            "jwks_uri": base + "/jwks.json",
            "response_types_supported": ["code"],
            "subject_types_supported": ["public"],
            "id_token_signing_alg_values_supported": ["RS256"],
            "scopes_supported": ["openid", "email", "profile"],
            "token_endpoint_auth_methods_supported": ["client_secret_basic", "client_secret_post", "none"],
            "code_challenge_methods_supported": ["S256"],
        })

    def _jwks(self, request: Request) -> JSONResponse:
        return JSONResponse({"keys": [self._key.as_dict(private=False)]})

    def _select(self, request: Request) -> RedirectResponse:
        identity = request.query_params.get("identity", "")
        target = request.query_params.get("next") or "/"
        if identity not in self.identities:
            return RedirectResponse("/", status_code=303)
        response = RedirectResponse(target, status_code=303)
        response.set_cookie("stub_identity", identity, path="/", httponly=True, samesite="lax")
        return response

    def _authorize(self, request: Request) -> RedirectResponse | HTMLResponse:
        query = request.query_params
        redirect_uri, state = query.get("redirect_uri", ""), query.get("state", "")
        if query.get("response_type") != "code" or not redirect_uri or not state:
            return HTMLResponse("invalid authorization request", status_code=400)
        identity = request.cookies.get("stub_identity", "")
        if identity not in self.identities:
            target = quote("/authorize?" + request.url.query, safe="")
            links = "".join(f'<li><a href="/select?identity={name}&next={target}">{name}</a></li>'
                            for name in ("alice", "bob", "carol"))
            return HTMLResponse(f"<h1>选择测试身份</h1><ul>{links}</ul>", status_code=200)
        code = secrets.token_urlsafe(24)
        with self._lock:
            self._codes[code] = {
                "identity": identity, "nonce": query.get("nonce", ""),
                "challenge": query.get("code_challenge", ""),
                "method": query.get("code_challenge_method", ""),
                "redirect_uri": redirect_uri, "client_id": query.get("client_id", ""),
            }
        separator = "&" if "?" in redirect_uri else "?"
        return RedirectResponse(f"{redirect_uri}{separator}{urlencode({'code': code, 'state': state})}",
                                status_code=302)

    async def _token(self, request: Request) -> JSONResponse:
        form = await request.form()
        client_id, client_secret = form.get("client_id", ""), form.get("client_secret", "")
        header = request.headers.get("authorization", "")
        if header.startswith("Basic "):
            client_id, _, client_secret = base64.b64decode(header[6:]).decode().partition(":")
        if client_id != self.client_id or client_secret != self.client_secret:
            return JSONResponse({"error": "invalid_client"}, status_code=401)
        with self._lock:
            record = self._codes.pop(form.get("code", ""), None)
        if not record or form.get("redirect_uri") != record["redirect_uri"]:
            return JSONResponse({"error": "invalid_grant"}, status_code=400)
        verifier = form.get("code_verifier", "")
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
        if record["method"] != "S256" or not verifier or challenge != record["challenge"]:
            return JSONResponse({"error": "invalid_grant", "error_description": "PKCE"}, status_code=400)
        access_token = secrets.token_urlsafe(24)
        claims = self.identities[record["identity"]].claims(self.issuer, client_id, record["nonce"], access_token)
        id_token = jwt.encode({"alg": "RS256", "kid": KID}, claims, self._key)
        return JSONResponse({"access_token": access_token, "token_type": "Bearer",
                             "expires_in": 300, "id_token": id_token})


def create_stub(issuer: str, client_id: str = "atlas-test", client_secret: str = "stub-secret") -> tuple[Starlette, Stub]:
    stub = Stub(issuer, client_id, client_secret)
    app = Starlette(routes=[
        Route("/.well-known/openid-configuration", stub._metadata),
        Route("/jwks.json", stub._jwks),
        Route("/select", stub._select),
        Route("/authorize", stub._authorize),
        Route("/token", stub._token, methods=["POST"]),
    ])
    return app, stub
