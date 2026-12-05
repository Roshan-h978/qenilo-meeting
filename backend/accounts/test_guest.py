import json

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase

from accounts.models import Profile
from config.testing import app_client
from meetings.models import MeetingRoom

User = get_user_model()


class GuestJoinTests(TestCase):
    def setUp(self):
        cache.clear()
        self.host = User.objects.create_user(username="host", password="host-test-password")
        self.room = MeetingRoom.objects.create(host=self.host, title="Study group")
        self.client = app_client()

    def guest(self, **data):
        return self.client.post("/api/auth/guest/", data=json.dumps({"name": "Priya S", "code": self.room.code, **data}), content_type="application/json")

    def test_anyone_with_the_link_can_preview_and_join_as_a_guest(self):
        preview = self.client.get(f"/api/rooms/{self.room.code}/preview/")
        self.assertEqual(preview.status_code, 200)
        self.assertEqual(preview.json()["title"], "Study group")
        response = self.guest()
        self.assertEqual(response.status_code, 201)
        user = User.objects.get(pk=response.json()["user"]["id"])
        self.assertEqual(user.username, "Priya-S")
        self.assertTrue(self.guest().json()["user"]["username"].startswith("Priya-S-"))
        self.assertFalse(user.has_usable_password())
        self.assertEqual(user.profile.role, Profile.Role.GUEST)
        self.assertIn("access", response.json())
        joined = app_client(user).post(f"/api/rooms/{self.room.code}/join/", content_type="application/json")
        self.assertEqual(joined.status_code, 200)

    def test_guests_can_only_use_the_meeting_they_were_invited_to(self):
        guest = User.objects.get(pk=self.guest().json()["user"]["id"])
        client = app_client(guest)
        self.assertEqual(client.get(f"/api/rooms/{self.room.code}/preview/").status_code, 200)
        self.assertEqual(client.get("/api/auth/me/").status_code, 200)
        blocked = [
            client.post("/api/rooms/", data=json.dumps({"title": "Spam"}), content_type="application/json"),
            client.post("/api/learning/courses/", data=json.dumps({"title": "Spam"}), content_type="application/json"),
            client.get("/api/learning/courses/"),
            client.get("/api/learning/inbox/?count=1"),
        ]
        self.assertEqual([response.status_code for response in blocked], [403, 403, 403, 403])

    def test_guests_cannot_join_missing_locked_or_ended_meetings(self):
        self.assertEqual(self.guest(code="AAAAAAAAAAAA").status_code, 404)
        self.room.is_locked = True
        self.room.save()
        self.assertEqual(self.guest().status_code, 403)
        self.room.is_locked = False
        self.room.is_active = False
        self.room.save()
        self.assertEqual(self.guest().status_code, 410)
        self.assertFalse(User.objects.filter(profile__role=Profile.Role.GUEST).exists())

    def test_guest_join_needs_the_app_header(self):
        from django.test import Client
        response = Client().post("/api/auth/guest/", data=json.dumps({"name": "x", "code": self.room.code}), content_type="application/json")
        self.assertEqual(response.status_code, 403)
