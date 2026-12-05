import re
import secrets

from django.conf import settings
from django.contrib.auth import authenticate, get_user_model
from django.core.cache import cache
from django.db import transaction
from google.auth.exceptions import GoogleAuthError
from google.auth.transport.requests import Request as GoogleRequest
from google.oauth2 import id_token
from rest_framework import serializers, status
from rest_framework.decorators import (
    api_view,
    authentication_classes,
    parser_classes,
    permission_classes,
    throttle_classes,
)
from rest_framework.exceptions import ValidationError
from rest_framework.parsers import JSONParser
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle
from rest_framework_simplejwt.exceptions import InvalidToken, TokenError
from rest_framework_simplejwt.serializers import TokenRefreshSerializer
from rest_framework_simplejwt.tokens import RefreshToken

from accounts.models import ExternalIdentity, Profile, user_role
from accounts.serializers import RegistrationSerializer
from accounts.tokens import (
    REFRESH_COOKIE,
    clear_refresh_cookie,
    issue_tokens,
    require_client_header,
    set_refresh_cookie,
)

User = get_user_model()
MAX_FAILED_SIGN_INS = 10
FAILED_SIGN_IN_WINDOW = 15 * 60


class AuthRateThrottle(SimpleRateThrottle):
    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": self.get_ident(request)}


class LoginRateThrottle(AuthRateThrottle):
    scope = "auth_login"


class RegistrationRateThrottle(AuthRateThrottle):
    scope = "auth_register"


class GoogleRateThrottle(AuthRateThrottle):
    scope = "auth_google"


class RefreshRateThrottle(AuthRateThrottle):
    scope = "auth_refresh"


class GuestRateThrottle(AuthRateThrottle):
    scope = "auth_guest"


class GuestSerializer(serializers.Serializer):
    name = serializers.CharField(min_length=1, max_length=40, trim_whitespace=True)
    code = serializers.RegexField(r"^[A-Za-z0-9]{12}$")


class GoogleCredentialSerializer(serializers.Serializer):
    credential = serializers.CharField(max_length=10000, trim_whitespace=True)


class SignInSerializer(serializers.Serializer):
    identifier = serializers.CharField(max_length=254, trim_whitespace=True)
    password = serializers.CharField(max_length=128, trim_whitespace=False, write_only=True)


def user_data(user):
    return {"id": user.pk, "username": user.username, "email": user.email, "role": user_role(user)}


# Sign-in endpoints accept JSON only and need no prior token.
public_json = (authentication_classes([]), permission_classes([AllowAny]), parser_classes([JSONParser]))


def public_endpoint(view):
    for decorator in reversed(public_json):
        view = decorator(view)
    return view


@api_view(["POST"])
@public_endpoint
@throttle_classes([RegistrationRateThrottle])
def register(request):
    require_client_header(request)
    serializer = RegistrationSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    user = serializer.save()
    return issue_tokens(Response({"user": user_data(user)}, status=status.HTTP_201_CREATED), user)


@api_view(["POST"])
@public_endpoint
@throttle_classes([LoginRateThrottle])
def sign_in(request):
    require_client_header(request)
    serializer = SignInSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    identifier = serializer.validated_data["identifier"]
    password = serializer.validated_data["password"]
    if not identifier:
        return Response({"detail": "Enter your username or email and password."}, status=status.HTTP_400_BAD_REQUEST)

    # Besides the per-address limit, lock an account name after repeated wrong passwords, so
    # guessing from many addresses does not help either.
    failures_key = f"auth-failures:{identifier.lower()}"
    if cache.get(failures_key, 0) >= MAX_FAILED_SIGN_INS:
        return Response({"detail": "Too many failed attempts for this account. Try again in 15 minutes."}, status=status.HTTP_429_TOO_MANY_REQUESTS)

    user = User.objects.filter(username__iexact=identifier).first()
    if user is None and "@" in identifier:
        user = User.objects.filter(email__iexact=identifier).first()
    authenticated_user = authenticate(request, username=user.username if user else identifier, password=password)
    if authenticated_user is None:
        cache.set(failures_key, cache.get(failures_key, 0) + 1, FAILED_SIGN_IN_WINDOW)
        return Response({"detail": "Invalid credentials."}, status=status.HTTP_401_UNAUTHORIZED)
    cache.delete(failures_key)

    return issue_tokens(Response({"user": user_data(authenticated_user)}), authenticated_user)


def google_username(email, subject):
    stem = re.sub(r"[^a-zA-Z0-9_]+", "_", email.split("@", 1)[0]).strip("_")[:120] or "google_user"
    candidate = stem
    suffix = 1
    while User.objects.filter(username__iexact=candidate).exists():
        candidate = f"{stem[:130]}_{subject[-8:]}" if suffix == 1 else f"{stem[:125]}_{subject[-6:]}_{suffix}"
        suffix += 1
    return candidate


@api_view(["POST"])
@public_endpoint
@throttle_classes([GoogleRateThrottle])
def google_sign_in(request):
    require_client_header(request)
    if not settings.GOOGLE_OAUTH_CLIENT_ID:
        return Response({"detail": "Google sign-in is not configured on this server."}, status=status.HTTP_503_SERVICE_UNAVAILABLE)

    serializer = GoogleCredentialSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    try:
        claims = id_token.verify_oauth2_token(
            serializer.validated_data["credential"],
            GoogleRequest(),
            audience=settings.GOOGLE_OAUTH_CLIENT_ID,
        )
    except (ValueError, GoogleAuthError):
        return Response({"detail": "Google could not verify this sign-in. Please try again."}, status=status.HTTP_401_UNAUTHORIZED)

    subject = claims.get("sub")
    email = (claims.get("email") or "").strip().lower()
    if not subject or not email or claims.get("email_verified") is not True:
        return Response({"detail": "Use a Google account with a verified email address."}, status=status.HTTP_400_BAD_REQUEST)

    with transaction.atomic():
        identity = ExternalIdentity.objects.select_related("user").filter(provider="google", subject=subject).first()
        if identity:
            user = identity.user
            if user.email.lower() != email:
                user.email = email
                user.save(update_fields=("email",))
                identity.email = email
                identity.save(update_fields=("email",))
        else:
            if User.objects.filter(email__iexact=email).exists():
                return Response(
                    {"detail": "An account already uses this email. Sign in with its password first; account linking is not available yet."},
                    status=status.HTTP_409_CONFLICT,
                )
            user = User.objects.create_user(
                username=google_username(email, subject),
                email=email,
                password=None,
            )
            ExternalIdentity.objects.create(provider="google", subject=subject, user=user, email=email)

    if not user.is_active:
        return Response({"detail": "This account has been disabled."}, status=status.HTTP_403_FORBIDDEN)
    return issue_tokens(Response({"user": user_data(user)}), user)


@api_view(["POST"])
@public_endpoint
@throttle_classes([RefreshRateThrottle])
def refresh_session(request):
    """Swaps the refresh cookie for a new access token, rotating the refresh token as it goes."""
    require_client_header(request)
    serializer = TokenRefreshSerializer(data={"refresh": request.COOKIES.get(REFRESH_COOKIE, "")})
    try:
        serializer.is_valid(raise_exception=True)
        tokens = serializer.validated_data
        user = User.objects.get(pk=RefreshToken(tokens["refresh"])["user_id"], is_active=True)
    except (TokenError, InvalidToken, ValidationError, User.DoesNotExist, KeyError):
        response = Response({"detail": "Your session has ended. Sign in again."}, status=status.HTTP_401_UNAUTHORIZED)
        clear_refresh_cookie(response)
        return response
    response = Response({"user": user_data(user), "access": tokens["access"], "accessExpiresIn": int(settings.SIMPLE_JWT["ACCESS_TOKEN_LIFETIME"].total_seconds())})
    set_refresh_cookie(response, tokens["refresh"])
    return response


@api_view(["GET"])
def current_user(request):
    return Response({"user": user_data(request.user)})


@api_view(["POST"])
@public_endpoint
def sign_out(request):
    """Blacklists the refresh token so it can never be used again, and removes the cookie."""
    require_client_header(request)
    token = request.COOKIES.get(REFRESH_COOKIE)
    if token:
        try:
            RefreshToken(token).blacklist()
        except TokenError:
            pass
    response = Response(status=status.HTTP_204_NO_CONTENT)
    clear_refresh_cookie(response)
    return response


def guest_username(name):
    base = re.sub(r"[^A-Za-z0-9_.-]+", "-", name).strip("-.")[:24] or "Guest"
    if not User.objects.filter(username__iexact=base).exists():
        return base
    for _ in range(10):
        candidate = f"{base}-{secrets.token_hex(2)}"
        if not User.objects.filter(username__iexact=candidate).exists():
            return candidate
    return f"guest-{secrets.token_hex(6)}"


@api_view(["POST"])
@public_endpoint
@throttle_classes([GuestRateThrottle])
def guest_join(request):
    """Lets someone with a meeting link join with just their name, without making an account first.
    A guest account is created only for an open meeting that exists, and it has no password."""
    from meetings.models import MeetingRoom

    require_client_header(request)
    serializer = GuestSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    room = MeetingRoom.objects.filter(code=serializer.validated_data["code"].upper()).first()
    if room is None:
        return Response({"detail": "Check your meeting link. This meeting doesn’t exist."}, status=status.HTTP_404_NOT_FOUND)
    if not room.is_active:
        return Response({"detail": "This meeting has ended."}, status=status.HTTP_410_GONE)
    if room.is_locked:
        return Response({"detail": "The host has locked this meeting."}, status=status.HTTP_403_FORBIDDEN)
    name = serializer.validated_data["name"]
    with transaction.atomic():
        user = User(username=guest_username(name), first_name=name[:40])
        user.set_unusable_password()
        user.save()
        Profile.objects.update_or_create(user=user, defaults={"role": Profile.Role.GUEST})
    return issue_tokens(Response({"user": user_data(user)}, status=status.HTTP_201_CREATED), user)
