"""Exercise the deployed ASGI entry point with real JWTs and database permissions."""
import json

from asgiref.sync import async_to_sync
from asgiref.testing import ApplicationCommunicator
from channels.testing import WebsocketCommunicator
from django.contrib.auth import get_user_model
from django.test import TransactionTestCase

from config.testing import access_token
from learning.models import Course, Lesson


async def request(app, path, token=None, host="localhost"):
    headers = [(b"host", host.encode())]
    if token:
        headers.append((b"authorization", f"Bearer {token}".encode()))
    scope = {"type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1",
             "method": "GET", "scheme": "http", "path": path, "raw_path": path.encode(),
             "query_string": b"", "headers": headers, "server": ("localhost", 80),
             "client": ("127.0.0.1", 12345), "root_path": ""}
    client = ApplicationCommunicator(app, scope)
    await client.send_input({"type": "http.request", "body": b"", "more_body": False})
    start = await client.receive_output()
    body = b""
    while True:
        part = await client.receive_output()
        body += part.get("body", b"")
        if not part.get("more_body", False):
            break
    await client.wait()
    return start["status"], json.loads(body)


class FastAPIIntegrationTests(TransactionTestCase):
    def setUp(self):
        from config.fastapi_app import application

        self.app = application
        users = get_user_model().objects
        self.teacher = users.create_user(username="api-teacher")
        self.other = users.create_user(username="api-other")
        self.course = Course.objects.create(title="Course", instructor=self.teacher, is_published=True)
        self.lesson = Lesson.objects.create(course=self.course, title="Lesson")

    def test_analytics_requires_owner_and_valid_token(self):
        path = f"/api/learning/courses/{self.course.pk}/analytics/"
        self.assertEqual(async_to_sync(request)(self.app, path)[0], 401)
        self.assertEqual(async_to_sync(request)(self.app, path, access_token(self.other))[0], 403)
        status, data = async_to_sync(request)(self.app, path, access_token(self.teacher))
        self.assertEqual(status, 200)
        self.assertIn("analytics", data)

    def test_rejects_invalid_host_and_tokens(self):
        from rest_framework_simplejwt.tokens import RefreshToken

        path = f"/api/learning/courses/{self.course.pk}/analytics/"
        call = async_to_sync(request)
        self.assertEqual(call(self.app, path, access_token(self.teacher), "evil.example")[0], 400)
        self.assertEqual(call(self.app, path, "invalid' OR 1=1 --")[0], 401)
        self.assertEqual(call(self.app, path, str(RefreshToken.for_user(self.teacher)))[0], 401)
        token = access_token(self.teacher)
        self.teacher.is_active = False
        self.teacher.save(update_fields=["is_active"])
        self.assertEqual(call(self.app, path, token)[0], 401)

    def test_lesson_and_live_routes_and_django_fallback(self):
        token = access_token(self.teacher)
        for path, key in ((f"/api/learning/lessons/{self.lesson.pk}/analytics/", "analytics"),
                          (f"/api/learning/courses/{self.course.pk}/live/", "students"),
                          ("/api/health/", "status")):
            status, data = async_to_sync(request)(self.app, path, token)
            self.assertEqual(status, 200)
            self.assertIn(key, data)

    def test_live_socket_through_fastapi_mount(self):
        token = access_token(self.teacher)

        async def connect():
            socket = WebsocketCommunicator(
                self.app, f"/ws/courses/{self.course.pk}/live/",
                headers=[(b"origin", b"http://localhost:5174")],
                subprotocols=["qenilo.jwt", token],
            )
            accepted, protocol = await socket.connect()
            self.assertTrue(accepted)
            self.assertEqual(protocol, "qenilo.jwt")
            self.assertEqual((await socket.receive_json_from())["type"], "snapshot")
            await socket.disconnect()

        async_to_sync(connect)()
