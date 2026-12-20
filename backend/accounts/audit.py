"""Middleware that records successful API mutations without request payloads."""

from django.utils.deprecation import MiddlewareMixin

from accounts.models import AuditEvent


class AuditEventMiddleware(MiddlewareMixin):
    SAFE_ID_NAMES = frozenset(
        {"id", "course_id", "lesson_id", "question_id", "assignment_id", "session_id", "submission_id"}
    )

    def process_response(self, request, response):
        if (
            request.method not in {"POST", "PUT", "PATCH", "DELETE"}
            or not 200 <= response.status_code < 400
            or not request.path_info.startswith("/api/")
        ):
            return response

        match = getattr(request, "resolver_match", None)
        route_name = getattr(match, "view_name", None) or "api.unknown"
        kwargs = getattr(match, "kwargs", {}) or {}
        resource_id = next(
            (str(value)[:80] for key, value in kwargs.items() if key in self.SAFE_ID_NAMES and value is not None),
            "",
        )
        user = getattr(request, "user", None)
        actor = user if getattr(user, "is_authenticated", False) else None
        AuditEvent.objects.create(
            actor=actor,
            action=f"{request.method.lower()}:{route_name}"[:80],
            resource_type=route_name.rsplit("-", 1)[0][:80],
            resource_id=resource_id,
            status_code=response.status_code,
        )
        return response
