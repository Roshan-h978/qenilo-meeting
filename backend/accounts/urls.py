from django.urls import path

from accounts.views import (
    current_user,
    google_sign_in,
    guest_join,
    refresh_session,
    register,
    sign_in,
    sign_out,
)

urlpatterns = [
    path("register/", register, name="auth-register"),
    path("login/", sign_in, name="auth-login"),
    path("google/", google_sign_in, name="auth-google"),
    path("guest/", guest_join, name="auth-guest"),
    path("token/refresh/", refresh_session, name="auth-refresh"),
    path("logout/", sign_out, name="auth-logout"),
    path("me/", current_user, name="auth-current-user"),
]
