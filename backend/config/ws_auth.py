"""WebSocket sign-in with the same JWT access token the API uses.

Browsers cannot add an Authorization header to a WebSocket, and putting a token in the URL leaks it into
proxy logs. The app therefore sends it as the second WebSocket subprotocol:
    new WebSocket(url, ["qenilo.jwt", accessToken])
The server answers with the "qenilo.jwt" subprotocol only, so the token is never echoed back.
"""
from channels.db import database_sync_to_async
from django.contrib.auth import get_user_model
from django.contrib.auth.models import AnonymousUser
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.tokens import AccessToken

SUBPROTOCOL = "qenilo.jwt"


@database_sync_to_async
def user_for_token(raw):
    try:
        token = AccessToken(raw)
        return get_user_model().objects.get(pk=token["user_id"], is_active=True), int(token["exp"])
    except (TokenError, KeyError, TypeError, ValueError, get_user_model().DoesNotExist):
        return AnonymousUser(), None


class JWTAuthMiddleware:
    def __init__(self, inner):
        self.inner = inner

    async def __call__(self, scope, receive, send):
        protocols = scope.get("subprotocols") or []
        user = AnonymousUser()
        expires_at = None
        if len(protocols) == 2 and protocols[0] == SUBPROTOCOL:
            user, expires_at = await user_for_token(protocols[1])
        scope = {**scope, "user": user, "token_expires_at": expires_at,
                 "accepted_subprotocol": SUBPROTOCOL if protocols[:1] == [SUBPROTOCOL] else None}
        return await self.inner(scope, receive, send)
