from datetime import timedelta
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import Client, TestCase, override_settings

from accounts.tokens import REFRESH_COOKIE
from config.testing import access_token, app_client

User = get_user_model()
PASSWORD = "use-a-unique-strong-password-482!"


class AuthenticationApiTests(TestCase):
    def setUp(self):
        cache.clear()
        self.client = app_client()

    def post(self, path, data=None):
        return self.client.post(path, data or {}, content_type="application/json")

    def test_register_hashes_with_argon2_and_returns_tokens(self):
        response = self.post("/api/auth/register/", {"username": "test-user", "email": "user@example.com", "password": PASSWORD})
        self.assertEqual(response.status_code, 201)
        user = User.objects.get(username="test-user")
        self.assertTrue(user.password.startswith("argon2$"))
        self.assertIn("access", response.json())
        cookie = response.cookies[REFRESH_COOKIE]
        self.assertTrue(cookie["httponly"])
        self.assertEqual(cookie["samesite"], "Strict")
        self.assertEqual(cookie["path"], "/api/auth/")
        me = self.client.get("/api/auth/me/", HTTP_AUTHORIZATION=f"Bearer {response.json()['access']}")
        self.assertEqual(me.status_code, 200)

    def test_refresh_token_is_never_in_the_response_body(self):
        response = self.post("/api/auth/register/", {"username": "test-user", "email": "user@example.com", "password": PASSWORD})
        self.assertNotIn("refresh", response.json())

    def test_weak_passwords_are_rejected(self):
        response = self.post("/api/auth/register/", {"username": "test-user", "email": "user@example.com", "password": "password1234"})
        self.assertEqual(response.status_code, 400)

    def test_login_rejects_non_string_identifier_without_server_error(self):
        self.assertEqual(self.post("/api/auth/login/", {"identifier": ["unexpected", "list"], "password": "example-password"}).status_code, 400)

    def test_login_is_rate_limited_per_address(self):
        credentials = {"identifier": "missing-user", "password": "wrong-password"}
        for _ in range(5):
            self.assertEqual(self.post("/api/auth/login/", credentials).status_code, 401)
        self.assertEqual(self.post("/api/auth/login/", credentials).status_code, 429)

    @patch("accounts.views.LoginRateThrottle.get_rate", return_value="1000/min")
    def test_account_locks_after_repeated_wrong_passwords(self, _rate):
        User.objects.create_user(username="target", password=PASSWORD)
        for _ in range(10):
            self.assertEqual(self.post("/api/auth/login/", {"identifier": "target", "password": "wrong-password"}).status_code, 401)
        # Even the right password is refused while the lock lasts.
        self.assertEqual(self.post("/api/auth/login/", {"identifier": "target", "password": PASSWORD}).status_code, 429)

    def test_requests_without_the_app_header_are_refused(self):
        bare = Client()
        response = bare.post("/api/auth/login/", {"identifier": "x", "password": "y"}, content_type="application/json")
        self.assertEqual(response.status_code, 403)

    def test_form_posts_are_refused(self):
        response = self.client.post("/api/auth/login/", {"identifier": "x", "password": "y"})
        self.assertEqual(response.status_code, 415)

    def test_user_endpoint_requires_a_valid_token(self):
        self.assertEqual(self.client.get("/api/auth/me/").status_code, 401)
        self.assertEqual(self.client.get("/api/auth/me/", HTTP_AUTHORIZATION="Bearer not-a-token").status_code, 401)

    def test_tampered_token_is_rejected(self):
        user = User.objects.create_user(username="test-user", password=PASSWORD)
        token = access_token(user)
        header, payload, signature = token.split(".")
        forged = ".".join([header, payload, signature[::-1]])
        self.assertEqual(self.client.get("/api/auth/me/", HTTP_AUTHORIZATION=f"Bearer {forged}").status_code, 401)

    def test_expired_token_is_rejected(self):
        user = User.objects.create_user(username="test-user", password=PASSWORD)
        from rest_framework_simplejwt.tokens import AccessToken

        token = AccessToken.for_user(user)
        token.set_exp(lifetime=-timedelta(minutes=5))
        self.assertEqual(self.client.get("/api/auth/me/", HTTP_AUTHORIZATION=f"Bearer {token}").status_code, 401)

    def test_disabled_account_token_stops_working(self):
        user = User.objects.create_user(username="test-user", password=PASSWORD)
        token = access_token(user)
        user.is_active = False
        user.save()
        self.assertEqual(self.client.get("/api/auth/me/", HTTP_AUTHORIZATION=f"Bearer {token}").status_code, 401)

    def test_login_refresh_rotation_and_logout(self):
        User.objects.create_user(username="test-user", email="user@example.com", password=PASSWORD)
        login = self.post("/api/auth/login/", {"identifier": "user@example.com", "password": PASSWORD})
        self.assertEqual(login.status_code, 200)
        first_refresh = login.cookies[REFRESH_COOKIE].value

        refreshed = self.post("/api/auth/token/refresh/")
        self.assertEqual(refreshed.status_code, 200)
        self.assertIn("access", refreshed.json())
        self.assertNotEqual(refreshed.cookies[REFRESH_COOKIE].value, first_refresh)

        # The old refresh token was blacklisted when it was rotated.
        replay = app_client()
        replay.cookies[REFRESH_COOKIE] = first_refresh
        self.assertEqual(replay.post("/api/auth/token/refresh/", content_type="application/json").status_code, 401)

        self.assertEqual(self.post("/api/auth/logout/").status_code, 204)
        self.assertEqual(self.post("/api/auth/token/refresh/").status_code, 401)

    def test_refresh_without_cookie_fails_cleanly(self):
        self.assertEqual(self.post("/api/auth/token/refresh/").status_code, 401)


@override_settings(GOOGLE_OAUTH_CLIENT_ID="qenilo-google-client-id.apps.googleusercontent.com")
class GoogleSignInApiTests(TestCase):
    def setUp(self):
        cache.clear()
        self.client = app_client()

    def sign_in(self, credential="test-google-id-token"):
        return self.client.post("/api/auth/google/", {"credential": credential}, content_type="application/json")

    @patch("accounts.views.id_token.verify_oauth2_token")
    def test_google_sign_in_creates_and_reuses_verified_identity(self, verify_token):
        verify_token.return_value = {"sub": "google-subject-123456789", "email": "person@example.com", "email_verified": True}
        first_response = self.sign_in()
        second_response = self.sign_in()
        self.assertEqual(first_response.status_code, 200)
        self.assertEqual(second_response.status_code, 200)
        self.assertIn("access", first_response.json())
        self.assertEqual(first_response.json()["user"]["id"], second_response.json()["user"]["id"])
        self.assertEqual(User.objects.filter(email="person@example.com").count(), 1)
        self.assertFalse(User.objects.get(email="person@example.com").has_usable_password())
        self.assertEqual(verify_token.call_args.args[0], "test-google-id-token")
        self.assertEqual(verify_token.call_args.kwargs["audience"], "qenilo-google-client-id.apps.googleusercontent.com")

    @patch("accounts.views.id_token.verify_oauth2_token")
    def test_google_sign_in_rejects_unverified_email(self, verify_token):
        verify_token.return_value = {"sub": "google-subject-unverified", "email": "person@example.com", "email_verified": False}
        self.assertEqual(self.sign_in().status_code, 400)
        self.assertFalse(User.objects.filter(email="person@example.com").exists())

    @patch("accounts.views.id_token.verify_oauth2_token")
    def test_google_sign_in_rejects_invalid_credential(self, verify_token):
        verify_token.side_effect = ValueError("Invalid token")
        self.assertEqual(self.sign_in().status_code, 401)

    @patch("accounts.views.id_token.verify_oauth2_token")
    def test_google_sign_in_does_not_silently_link_existing_email(self, verify_token):
        User.objects.create_user(username="existing", email="person@example.com", password="local-password")
        verify_token.return_value = {"sub": "google-subject-existing-email", "email": "person@example.com", "email_verified": True}
        self.assertEqual(self.sign_in().status_code, 409)
        self.assertEqual(User.objects.count(), 1)

    def test_google_sign_in_requires_the_app_header(self):
        response = Client().post("/api/auth/google/", {"credential": "x"}, content_type="application/json")
        self.assertEqual(response.status_code, 403)



class EnsureAdminCommandTests(TestCase):
    def test_creates_admin_once_and_rejects_weak_passwords(self):
        from io import StringIO

        from django.core.management import call_command

        env = {"DJANGO_SUPERUSER_USERNAME": "chief", "DJANGO_SUPERUSER_EMAIL": "chief@example.com", "DJANGO_SUPERUSER_PASSWORD": "short"}
        with patch.dict("os.environ", env):
            # A weak password is reported, nothing is created, and the command still succeeds.
            call_command("ensure_admin", stderr=StringIO())
        self.assertFalse(User.objects.filter(username="chief").exists())
        env["DJANGO_SUPERUSER_PASSWORD"] = "Granite-harbour-71-lantern"
        with patch.dict("os.environ", env):
            call_command("ensure_admin")
            call_command("ensure_admin")
        admin = User.objects.get(username="chief")
        self.assertTrue(admin.is_superuser and admin.password.startswith("argon2$"))
        self.assertEqual(User.objects.filter(username="chief").count(), 1)
