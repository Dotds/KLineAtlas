"""OpenID Connect 授权码流程（PKCE）。令牌校验交给维护中的 Authlib。"""

from __future__ import annotations

# Authlib 优先使用 httpx2，它的异常类型与 httpx 不同，按实际使用的库捕获。
try:
    import httpx2 as http
except ImportError:  # pragma: no cover
    import httpx as http

from authlib.integrations.base_client import OAuthError
from authlib.integrations.starlette_client import OAuth
from joserfc.errors import JoseError


class OidcUnavailable(Exception):
    """身份服务暂时不可用，不允许回落到访客或旧值。"""


class OidcError(Exception):
    """身份确认失败。"""


class OidcAdapter:
    def __init__(
        self,
        *,
        issuer: str,
        client_id: str,
        client_secret: str | None,
        scopes: str,
        redirect_uri: str,
    ):
        self.issuer = issuer.rstrip("/")
        self.client_id = client_id
        self.redirect_uri = redirect_uri
        self._oauth = OAuth()
        self._oauth.register(
            name="idp",
            client_id=client_id,
            client_secret=client_secret,
            server_metadata_url=self.issuer + "/.well-known/openid-configuration",
            client_kwargs={
                "scope": scopes,
                "code_challenge_method": "S256",
                "timeout": 10.0,
            },
        )

    async def _client(self):
        client = self._oauth.create_client("idp")
        metadata = await client.load_server_metadata()
        # 发现文档里的签发方必须与部署配置一致，避免把令牌交给别的签发方。
        if metadata.get("issuer") != self.issuer:
            raise OidcError("身份提供方签发方与配置不符")
        return client

    async def authorization_url(
        self, *, state: str, nonce: str, code_verifier: str
    ) -> str:
        try:
            client = await self._client()
            result = await client.create_authorization_url(
                self.redirect_uri,
                max_age=0,
                prompt="login",
                state=state,
                nonce=nonce,
                code_verifier=code_verifier,
            )
        except http.HTTPError as error:
            raise OidcUnavailable from error
        return result["url"]

    async def exchange(self, *, code: str, code_verifier: str, nonce: str) -> dict:
        """用授权码换取身份。返回签发方、主体、邮箱与显示名。"""
        try:
            client = await self._client()
            token = await client.fetch_access_token(
                self.redirect_uri, code=code, code_verifier=code_verifier
            )
            claims = await client.parse_id_token(token, nonce=nonce, leeway=60)
        except http.HTTPError as error:
            raise OidcUnavailable from error
        except (OAuthError, JoseError, ValueError, KeyError) as error:
            raise OidcError from error
        if claims is None:
            raise OidcError("身份提供方未返回 ID 令牌")
        data = dict(claims)
        if data.get("azp") not in (None, self.client_id):
            raise OidcError("ID 令牌的受托方不符")
        subject, email = data.get("sub"), data.get("email")
        if not subject or not email:
            raise OidcError("身份提供方未返回主体或邮箱")
        return {
            "issuer": self.issuer,
            "auth_time": data.get("auth_time"),
            "mfa": isinstance(data.get("amr"), list) and "mfa" in data["amr"],
            "subject": str(subject),
            "email": str(email),
            # 是否已验证由登录事务判断，只接受严格的布尔真值。
            "email_verified": data.get("email_verified") is True,
            "display_name": str(data.get("name") or ""),
        }
