"""Test helpers: API clients that sign in with JWT the way the browser does."""
from django.test import Client

APP_HEADERS = {"HTTP_X_REQUESTED_WITH": "qenilo", "HTTP_ORIGIN": "http://localhost:5174"}


def access_token(user):
    from rest_framework_simplejwt.tokens import AccessToken
    # AccessToken.for_user writes nothing to the database, so it is safe inside async socket tests.
    return str(AccessToken.for_user(user))


def app_client(user=None):
    """A test client that sends the app's header and, for a user, their bearer access token."""
    client = Client(**APP_HEADERS)
    if user is not None:
        client.defaults["HTTP_AUTHORIZATION"] = f"Bearer {access_token(user)}"
    return client


def socket_headers(user):
    """Origin header for a WebSocket handshake; the token travels as a subprotocol."""
    return [(b"origin", b"http://localhost:5174")]


def socket_subprotocols(user):
    return ["qenilo.jwt", access_token(user)]
