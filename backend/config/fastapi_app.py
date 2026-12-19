"""FastAPI entry point for learning analytics and the existing ASGI application.

The Django application continues to serve accounts, authoring, study writes,
and authenticated Channels sockets while routes are migrated incrementally.
"""
import os

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")

# Initialize Django before importing models or authentication helpers.
from config.asgi import application as django_application  # noqa: E402
from django.conf import settings  # noqa: E402
from django.core.exceptions import DisallowedHost  # noqa: E402
from django.http import HttpRequest  # noqa: E402
from fastapi import Depends, FastAPI, HTTPException, Request, Response  # noqa: E402
from fastapi.responses import JSONResponse  # noqa: E402
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer  # noqa: E402
from rest_framework.exceptions import APIException  # noqa: E402
from rest_framework_simplejwt.authentication import JWTAuthentication  # noqa: E402

from config.permissions import is_guest  # noqa: E402
from learning import analytics, live  # noqa: E402
from learning.permissions import get_managed_course, get_managed_lesson  # noqa: E402

application = FastAPI(
    title="QENILO learning API",
    docs_url="/api/docs/" if settings.DEBUG else None,
    redoc_url=None,
    openapi_url="/api/openapi.json" if settings.DEBUG else None,
)
bearer = HTTPBearer(auto_error=False)


def learning_user(request: Request, response: Response, credentials: HTTPAuthorizationCredentials | None = Depends(bearer)):
    """Use the same JWT validation and guest restrictions as the existing API."""
    # These routes bypass Django's middleware, including its host validation.
    if not request.headers.get("host"):
        raise HTTPException(400, "Missing host.")
    host_check = HttpRequest()
    host_check.META["HTTP_HOST"] = request.headers.get("host", "")
    try:
        host_check.get_host()
    except DisallowedHost as error:
        raise HTTPException(400, "Invalid host.") from error
    if credentials is None:
        raise HTTPException(401, "Authentication required.", headers={"WWW-Authenticate": "Bearer"})
    auth = JWTAuthentication()
    try:
        user = auth.get_user(auth.get_validated_token(credentials.credentials))
    except APIException as error:
        raise HTTPException(401, "Invalid or expired access token.", headers={"WWW-Authenticate": "Bearer"}) from error
    if is_guest(user):
        raise HTTPException(403, "Guest accounts cannot access learning reports.")
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return user


@application.exception_handler(APIException)
async def handle_api_exception(request, error):
    detail = error.detail
    return JSONResponse(status_code=error.status_code, content={"detail": str(detail)})


@application.get("/api/learning/courses/{course_id}/analytics/")
def course_analytics(course_id: int, user=Depends(learning_user)):
    course = get_managed_course(user, course_id)
    return {"analytics": analytics.course_analytics(course)}


@application.get("/api/learning/lessons/{lesson_id}/analytics/")
def lesson_analytics(lesson_id: int, user=Depends(learning_user)):
    lesson = get_managed_lesson(user, lesson_id)
    return {"analytics": analytics.lesson_analytics(lesson)}


@application.get("/api/learning/courses/{course_id}/live/")
def course_live(course_id: int, user=Depends(learning_user)):
    get_managed_course(user, course_id)
    return {"students": live.active_sessions(course_id)}


# Keep existing HTTP and WebSocket behavior for all other routes.
application.mount("/", django_application)
