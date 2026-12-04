from django.http import JsonResponse

HEALTH_PATH = "/api/health/"


class HealthCheckMiddleware:
    """Answers the hosting platform's health check before host validation and the HTTPS redirect,
    which internal probes (plain HTTP, internal host name) would otherwise fail. It reveals nothing."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if request.path == HEALTH_PATH and request.method in {"GET", "HEAD"}:
            return JsonResponse({"status": "ok", "service": "qenilo-api"})
        return self.get_response(request)
