from rest_framework.permissions import BasePermission

from accounts.models import Profile

# Guests (people who joined from a meeting link with only a name) may use their session and the meeting
# they were invited to, but not start meetings, teach, upload or study. That stops password-less accounts
# from being used to store files or spam others.
GUEST_ALLOWED_PREFIXES = ("/api/auth/", "/api/rooms/")


def is_guest(user):
    if not user or not user.is_authenticated or user.is_superuser:
        return False
    cached = getattr(user, "_qenilo_is_guest", None)
    if cached is None:
        cached = Profile.objects.filter(user=user, role=Profile.Role.GUEST).exists()
        user._qenilo_is_guest = cached
    return cached


class GuestLimits(BasePermission):
    message = "Create a free account to use this. Guests can only join the meeting they were invited to."

    def has_permission(self, request, view):
        path = request.path
        if path.startswith("/api/auth/"):
            return True
        if path.startswith("/api/rooms/") and not (request.method == "POST" and path == "/api/rooms/"):
            return True
        return not is_guest(request.user)
