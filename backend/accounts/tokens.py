"""JWT sign-in.

- The short-lived access token is returned in the JSON body. The browser keeps it in memory only
  (never localStorage) and sends it as "Authorization: Bearer <token>".
- The long-lived refresh token lives in an HttpOnly, Secure, SameSite=Strict cookie that JavaScript
  cannot read and that is only sent to /api/auth/. It is rotated on every use and blacklisted on
  sign-out, so a stolen refresh token stops working as soon as the real owner refreshes or signs out.
- Endpoints that read or set that cookie also require the X-Requested-With header. A plain HTML form
  on another site cannot send it, which blocks cross-site request forgery against sign-in and refresh.
"""
from django.conf import settings
from rest_framework.exceptions import PermissionDenied
from rest_framework_simplejwt.tokens import RefreshToken

REFRESH_COOKIE = "qenilo_refresh"
REFRESH_COOKIE_PATH = "/api/auth/"
CLIENT_HEADER = "X-Requested-With"
CLIENT_HEADER_VALUE = "qenilo"


def require_client_header(request):
    if request.headers.get(CLIENT_HEADER) != CLIENT_HEADER_VALUE:
        raise PermissionDenied("This request must come from the QENILO app.")


def set_refresh_cookie(response, refresh):
    response.set_cookie(
        REFRESH_COOKIE,
        str(refresh),
        max_age=int(settings.SIMPLE_JWT["REFRESH_TOKEN_LIFETIME"].total_seconds()),
        path=REFRESH_COOKIE_PATH,
        secure=not settings.DEBUG,
        httponly=True,
        samesite="Strict",
    )


def clear_refresh_cookie(response):
    response.delete_cookie(REFRESH_COOKIE, path=REFRESH_COOKIE_PATH, samesite="Strict")


def access_payload(refresh):
    access = refresh.access_token
    return {"access": str(access), "accessExpiresIn": int(settings.SIMPLE_JWT["ACCESS_TOKEN_LIFETIME"].total_seconds())}


def issue_tokens(response, user):
    """Signs the user in: access token in the body, refresh token in the cookie."""
    refresh = RefreshToken.for_user(user)
    response.data.update(access_payload(refresh))
    set_refresh_cookie(response, refresh)
    return response
