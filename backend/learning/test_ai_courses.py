import json
from unittest.mock import patch
from urllib.error import HTTPError, URLError

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase, override_settings

from accounts.models import Profile
from config.testing import app_client
from learning.ai_courses import draft_schema, generate_with_grok
from learning.models import Course, Lesson


def sample_draft():
    return {"title": "Database basics", "description": "Learn relational tables.", "lessons": [
        {"title": "Tables", "notes": "Rows hold records.", "simplified_notes": "A table holds rows.", "questions": [
            {"prompt": "What holds a record?", "choices": ["A row", "A title"], "correct_index": 0, "explanation": "A row holds a record."}]}]}


@override_settings(XAI_API_KEY="test-key", XAI_MODEL="test-model")
class CourseAITests(TestCase):
    def setUp(self):
        cache.clear()
        user = get_user_model()
        self.owner = user.objects.create_user(username="owner")
        self.other = user.objects.create_user(username="other")
        self.client_owner = app_client(self.owner)
        self.client_other = app_client(self.other)
        self.spec = {"topic": "Databases", "audience": "Students", "level": "beginner", "lesson_count": 1}

    def post(self, client, path, data):
        return client.post(path, data, content_type="application/json")

    def test_generation_is_authenticated_validated_and_never_saves(self):
        self.assertEqual(app_client().get("/api/learning/courses/ai/").status_code, 401)
        self.assertEqual(self.client_owner.get("/api/learning/courses/ai/").json(), {"available": True})
        with patch("learning.ai_courses.generate_with_grok", return_value=sample_draft()) as generate:
            response = self.post(self.client_owner, "/api/learning/courses/ai/", self.spec)
            self.assertEqual(response.status_code, 200, response.content)
            self.assertEqual(response.json()["draft"], sample_draft())
            generate.assert_called_once()
        self.assertFalse(Course.objects.exists())

    def test_guest_cannot_generate_or_save(self):
        guest = get_user_model().objects.create_user(username="guest")
        Profile.objects.create(user=guest, role=Profile.Role.GUEST)
        client = app_client(guest)
        with patch("learning.ai_courses.generate_with_grok") as generate:
            self.assertEqual(self.post(client, "/api/learning/courses/ai/", self.spec).status_code, 403)
            self.assertEqual(self.post(client, "/api/learning/courses/ai/save/", sample_draft()).status_code, 403)
            generate.assert_not_called()

    def test_generation_is_rate_limited(self):
        with patch("learning.throttles.CourseAIThrottle.get_rate", return_value="1/min"), \
             patch("learning.ai_courses.generate_with_grok", return_value=sample_draft()) as generate:
            self.assertEqual(self.post(self.client_owner, "/api/learning/courses/ai/", self.spec).status_code, 200)
            self.assertEqual(self.post(self.client_owner, "/api/learning/courses/ai/", self.spec).status_code, 429)
            generate.assert_called_once()

    @override_settings(XAI_API_KEY="")
    def test_unconfigured_and_provider_errors(self):
        self.assertEqual(self.client_owner.get("/api/learning/courses/ai/").json(), {"available": False})
        self.assertEqual(self.post(self.client_owner, "/api/learning/courses/ai/", self.spec).status_code, 503)

    def test_provider_failure_and_invalid_output(self):
        for value, expected in ((URLError("private details"), 504), (TimeoutError(), 504),
                                (HTTPError("https://api.x.ai", 429, "private details", {}, None), 503),
                                (HTTPError("https://api.x.ai", 401, "private details", {}, None), 503),
                                (HTTPError("https://api.x.ai", 500, "private details", {}, None), 502),
                                ({"lessons": []}, 502)):
            cache.clear()
            with patch("learning.ai_courses.generate_with_grok", **({"side_effect": value} if isinstance(value, Exception) else {"return_value": value})):
                response = self.post(self.client_owner, "/api/learning/courses/ai/", self.spec)
                self.assertEqual(response.status_code, expected)
                self.assertNotIn("private details", response.content.decode())

    def test_save_and_append_are_owned_and_atomic(self):
        response = self.post(self.client_owner, "/api/learning/courses/ai/save/", sample_draft())
        self.assertEqual(response.status_code, 201, response.content)
        course = Course.objects.get(pk=response.json()["course"]["id"])
        self.assertFalse(course.is_published)
        self.assertEqual(course.instructor, self.owner)
        self.assertEqual(course.lessons.get().questions.count(), 1)
        path = f"/api/learning/courses/{course.pk}/ai/save/"
        self.assertIn(self.post(self.client_other, path, sample_draft()).status_code, (403, 404))
        self.assertEqual(self.post(self.client_owner, path, sample_draft()).status_code, 201)
        self.assertEqual(list(course.lessons.values_list("position", flat=True)), [1, 2])
        invalid = sample_draft()
        invalid["lessons"][0]["questions"][0]["correct_index"] = 5
        self.assertEqual(self.post(self.client_owner, path, invalid).status_code, 400)
        self.assertEqual(Lesson.objects.count(), 2)

    def test_provider_request_uses_schema_and_never_stores(self):
        payload = {"status": "completed", "output": [{"type": "message", "content": [{"type": "output_text", "text": json.dumps(sample_draft())}]}]}
        with patch("learning.ai_courses.build_opener") as opener:
            opener.return_value.open.return_value.__enter__.return_value.read.return_value = json.dumps(payload).encode()
            self.assertEqual(generate_with_grok(self.spec), sample_draft())
            request = opener.return_value.open.call_args.args[0]
            body = json.loads(request.data)
            self.assertEqual(request.full_url, "https://api.x.ai/v1/responses")
            self.assertFalse(body["store"])
            self.assertEqual(body["text"]["format"]["schema"], draft_schema(1))
