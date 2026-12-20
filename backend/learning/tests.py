import json
import shutil
import tempfile
from unittest.mock import patch

from asgiref.sync import async_to_sync, sync_to_async
from channels.testing import WebsocketCommunicator
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, TransactionTestCase, override_settings

from accounts.models import AuditEvent, Profile
from config.asgi import application
from config.testing import app_client, socket_headers, socket_subprotocols
from learning.models import (
    Course,
    EngagementSample,
    Enrollment,
    Intervention,
    Lesson,
    StudySession,
)

User = get_user_model()
MEDIA_ROOT = tempfile.mkdtemp(prefix="qenilo-test-media-")
# The first bytes of a real MP4 file ("ftyp" box), padded to a playable-looking size.
MP4_BYTES = b"\x00\x00\x00\x18ftypmp42" + b"0123456789" * 10


def make_user(username, role=Profile.Role.STUDENT):
    user = User.objects.create_user(username=username, password=f"{username}-test-password")
    Profile.objects.create(user=user, role=role)
    return user


class ApiClient:
    def __init__(self, user):
        self.client = app_client(user)

    def get(self, path):
        return self.client.get(path)

    def send(self, method, path, data=None):
        return getattr(self.client, method)(path, data=json.dumps(data or {}), content_type="application/json")

    def post(self, path, data=None):
        return self.send("post", path, data)

    def patch(self, path, data=None):
        return self.send("patch", path, data)

    def delete(self, path):
        return self.client.delete(path)


class LearningFixture(TestCase):
    def setUp(self):
        self.teacher = make_user("teacher", Profile.Role.INSTRUCTOR)
        self.student = make_user("student")
        self.outsider = make_user("outsider")
        self.teacher_api = ApiClient(self.teacher)
        self.student_api = ApiClient(self.student)
        self.outsider_api = ApiClient(self.outsider)
        self.course = Course.objects.create(title="Databases", instructor=self.teacher, is_published=True)
        self.lesson = Lesson.objects.create(course=self.course, title="Normalisation", position=1, notes="Full", simplified_notes="Short")
        self.question = self.lesson.questions.create(prompt="What is 1NF?", choices=["Atomic values", "No keys"], correct_index=0, explanation="Atomic.")

    def enrol(self):
        Enrollment.objects.create(course=self.course, student=self.student)

    def start(self, camera=True):
        self.enrol()
        response = self.student_api.post("/api/learning/sessions/", {"lesson": self.lesson.pk, "camera_used": camera, "consent_given": camera})
        self.assertEqual(response.status_code, 201, response.content)
        return response.json()["session"]["id"]


class RoleTests(TestCase):
    def test_registration_stores_role_and_me_reports_it(self):
        client = app_client()
        response = client.post("/api/auth/register/", {
            "username": "lecturer", "email": "lecturer@example.com", "password": "use-a-unique-strong-password-482!", "role": "instructor",
        }, content_type="application/json")
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["user"]["role"], "instructor")
        me = client.get("/api/auth/me/", HTTP_AUTHORIZATION=f"Bearer {response.json()['access']}")
        self.assertEqual(me.json()["user"]["role"], "instructor")

    def test_registration_cannot_claim_admin_role(self):
        response = app_client().post("/api/auth/register/", {
            "username": "sneaky", "email": "sneaky@example.com", "password": "use-a-unique-strong-password-482!", "role": "admin",
        }, content_type="application/json")
        self.assertEqual(response.status_code, 400)

    def test_existing_user_without_profile_defaults_to_student(self):
        user = User.objects.create_user(username="legacy", password="legacy-test-password")
        self.assertEqual(app_client(user).get("/api/auth/me/").json()["user"]["role"], "student")


class CourseApiTests(LearningFixture):
    def test_guest_cannot_create_or_list_teaching_courses(self):
        guest_api = ApiClient(make_user("guest", Profile.Role.GUEST))
        self.assertEqual(guest_api.post("/api/learning/courses/", {"title": "Guest course"}).status_code, 403)
        self.assertEqual(guest_api.get("/api/learning/courses/?scope=teaching").status_code, 403)

    def test_students_can_also_create_and_teach_their_own_courses(self):
        own = self.student_api.post("/api/learning/courses/", {"title": "Peer tutoring", "description": "Taught by a student"})
        self.assertEqual(own.status_code, 201)
        audit = AuditEvent.objects.get(action="post:learning-courses")
        self.assertEqual(audit.actor, self.student)
        self.assertEqual(audit.status_code, 201)
        course_id = own.json()["course"]["id"]
        self.assertEqual(self.student_api.post(f"/api/learning/courses/{course_id}/lessons/", {"title": "Week 1"}).status_code, 201)
        self.assertEqual(self.student_api.get("/api/learning/courses/?scope=teaching").json()["courses"][0]["title"], "Peer tutoring")
        # Teaching your own course never lets you change someone else's.
        self.assertEqual(self.student_api.patch(f"/api/learning/courses/{self.course.pk}/", {"title": "Hijack"}).status_code, 403)
        response = self.teacher_api.post("/api/learning/courses/", {"title": "Networks", "description": "Intro"})
        self.assertEqual(response.status_code, 201)
        self.assertFalse(response.json()["course"]["isPublished"])

    def test_catalog_hides_unpublished_courses(self):
        Course.objects.create(title="Draft", instructor=self.teacher)
        titles = [course["title"] for course in self.student_api.get("/api/learning/courses/").json()["courses"]]
        self.assertEqual(titles, ["Databases"])
        teaching = self.teacher_api.get("/api/learning/courses/?scope=teaching").json()["courses"]
        self.assertEqual({course["title"] for course in teaching}, {"Databases", "Draft"})

    def test_lessons_are_listed_only_after_enrolment(self):
        detail = self.student_api.get(f"/api/learning/courses/{self.course.pk}/").json()["course"]
        self.assertEqual(detail["lessons"], [])
        self.assertEqual(self.student_api.get(f"/api/learning/lessons/{self.lesson.pk}/").status_code, 404)
        self.assertEqual(self.student_api.post(f"/api/learning/courses/{self.course.pk}/enrollment/").status_code, 201)
        detail = self.student_api.get(f"/api/learning/courses/{self.course.pk}/").json()["course"]
        self.assertTrue(detail["enrolled"])
        self.assertEqual(len(detail["lessons"]), 1)

    def test_students_do_not_receive_answers(self):
        self.enrol()
        question = self.student_api.get(f"/api/learning/lessons/{self.lesson.pk}/").json()["lesson"]["questions"][0]
        self.assertNotIn("correctIndex", question)
        question = self.teacher_api.get(f"/api/learning/lessons/{self.lesson.pk}/").json()["lesson"]["questions"][0]
        self.assertEqual(question["correctIndex"], 0)

    def test_only_owner_edits_course_and_lessons(self):
        other = make_user("other-teacher", Profile.Role.INSTRUCTOR)
        other_api = ApiClient(other)
        self.assertEqual(other_api.patch(f"/api/learning/courses/{self.course.pk}/", {"title": "Hijack"}).status_code, 403)
        self.assertEqual(other_api.post(f"/api/learning/courses/{self.course.pk}/lessons/", {"title": "x"}).status_code, 403)
        response = self.teacher_api.post(f"/api/learning/courses/{self.course.pk}/lessons/", {"title": "Joins", "video_url": "https://example.com/v.mp4"})
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["lesson"]["position"], 2)

    def test_video_url_must_be_https(self):
        response = self.teacher_api.post(f"/api/learning/courses/{self.course.pk}/lessons/", {"title": "Joins", "video_url": "http://example.com/v.mp4"})
        self.assertEqual(response.status_code, 400)

    def test_question_needs_valid_correct_index(self):
        response = self.teacher_api.post(f"/api/learning/lessons/{self.lesson.pk}/questions/", {"prompt": "Q", "choices": ["a", "b"], "correct_index": 2})
        self.assertEqual(response.status_code, 400)


@override_settings(MEDIA_ROOT=MEDIA_ROOT)
class VideoTests(LearningFixture):
    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        shutil.rmtree(MEDIA_ROOT, ignore_errors=True)

    def test_uploaded_video_supports_range_requests_for_enrolled_students_only(self):
        content = b"0123456789" * 10
        self.lesson.video_file.save("lesson.mp4", SimpleUploadedFile("lesson.mp4", content))
        self.assertEqual(self.outsider_api.get(f"/api/learning/lessons/{self.lesson.pk}/").status_code, 404)
        self.enrol()
        video_path = self.student_api.get(f"/api/learning/lessons/{self.lesson.pk}/").json()["lesson"]["videoSource"]
        self.assertIn("?sig=", video_path)
        # The signed link works without a bearer token, as a <video> element needs.
        partial = app_client().get(video_path, HTTP_RANGE="bytes=10-19")
        self.assertEqual(partial.status_code, 206)
        self.assertEqual(b"".join(partial.streaming_content), b"0123456789")
        self.assertEqual(partial["Content-Range"], "bytes 10-19/100")
        invalid = app_client().get(video_path, HTTP_RANGE="bytes=500-")
        for malformed in ("bytes=-", "bytes=1-2junk", "bytes=" + "9" * 5000 + "-"):
            with self.subTest(range_length=len(malformed)):
                self.assertEqual(app_client().get(video_path, HTTP_RANGE=malformed).status_code, 416)
        self.assertEqual(invalid.status_code, 416)

    def test_video_links_cannot_be_forged_reused_for_other_lessons_or_kept_after_leaving(self):
        self.lesson.video_file.save("lesson.mp4", SimpleUploadedFile("lesson.mp4", MP4_BYTES))
        other = Lesson.objects.create(course=self.course, title="Other")
        other.video_file.save("other.mp4", SimpleUploadedFile("other.mp4", MP4_BYTES))
        self.enrol()
        link = self.student_api.get(f"/api/learning/lessons/{self.lesson.pk}/").json()["lesson"]["videoSource"]
        signature = link.split("?sig=")[1]
        self.assertEqual(app_client().get(f"/api/learning/lessons/{self.lesson.pk}/video/").status_code, 403)
        self.assertEqual(app_client().get(f"/api/learning/lessons/{self.lesson.pk}/video/?sig=forged").status_code, 403)
        self.assertEqual(app_client().get(f"/api/learning/lessons/{other.pk}/video/?sig={signature}").status_code, 403)
        Enrollment.objects.filter(student=self.student).delete()
        self.assertEqual(app_client().get(link).status_code, 404)

    def test_lesson_created_with_uploaded_video(self):
        upload = SimpleUploadedFile("my secret name.mp4", MP4_BYTES, content_type="video/mp4")
        response = self.teacher_api.client.post(
            f"/api/learning/courses/{self.course.pk}/lessons/",
            data={"title": "Intro", "video_file": upload},
        )
        self.assertEqual(response.status_code, 201, response.content)
        self.assertIn("/video/?sig=", response.json()["lesson"]["videoSource"])
        lesson = Lesson.objects.get(pk=response.json()["lesson"]["id"])
        self.assertNotIn("secret", lesson.video_file.name)
        self.assertTrue(lesson.video_file.name.endswith(".mp4"))

    def test_rejects_renamed_file_that_is_not_a_video(self):
        upload = SimpleUploadedFile("lesson.mp4", b"MZ not really a video", content_type="video/mp4")
        response = self.teacher_api.client.post(
            f"/api/learning/courses/{self.course.pk}/lessons/",
            data={"title": "Fake", "video_file": upload},
        )
        self.assertEqual(response.status_code, 400)

    def test_deleting_a_lesson_removes_its_video_file(self):
        self.lesson.video_file.save("lesson.mp4", SimpleUploadedFile("lesson.mp4", MP4_BYTES))
        storage, name = self.lesson.video_file.storage, self.lesson.video_file.name
        self.assertTrue(storage.exists(name))
        self.assertEqual(self.teacher_api.delete(f"/api/learning/courses/{self.course.pk}/").status_code, 204)
        self.assertFalse(storage.exists(name))

    def test_rejects_non_video_upload(self):
        upload = SimpleUploadedFile("notes.exe", b"bad", content_type="application/octet-stream")
        response = self.teacher_api.client.post(
            f"/api/learning/courses/{self.course.pk}/lessons/",
            data={"title": "Bad", "video_file": upload},
        )
        self.assertEqual(response.status_code, 400)


class StudySessionTests(LearningFixture):
    def test_camera_off_session_rejects_engagement_estimates(self):
        session_id = self.start(camera=False)
        path = f"/api/learning/sessions/{session_id}/samples/"
        self.assertEqual(self.student_api.post(path, {"samples": [{"offset": 0, "video": 0, "state": "engaged", "score": 1}]}).status_code, 400)
        self.assertEqual(self.student_api.post(path, {"samples": [{"offset": 0, "video": 0, "state": "camera_off"}]}).status_code, 201)

    def test_session_requires_enrolment_and_consent_for_camera(self):
        response = self.student_api.post("/api/learning/sessions/", {"lesson": self.lesson.pk, "camera_used": False, "consent_given": False})
        self.assertEqual(response.status_code, 404)
        self.enrol()
        response = self.student_api.post("/api/learning/sessions/", {"lesson": self.lesson.pk, "camera_used": True, "consent_given": False})
        self.assertEqual(response.status_code, 400)

    def test_starting_again_closes_the_previous_open_session(self):
        first = self.start()
        second = self.student_api.post("/api/learning/sessions/", {"lesson": self.lesson.pk, "camera_used": False, "consent_given": False}).json()["session"]["id"]
        self.assertNotEqual(first, second)
        self.assertIsNotNone(StudySession.objects.get(pk=first).ended_at)

    def test_samples_are_validated_and_stored(self):
        session_id = self.start()
        path = f"/api/learning/sessions/{session_id}/samples/"
        self.assertEqual(self.student_api.post(path, {"samples": [{"offset": 0, "video": 0, "state": "sleeping"}]}).status_code, 400)
        self.assertEqual(self.student_api.post(path, {"samples": [{"offset": 0, "video": 0, "state": "engaged", "score": 3}]}).status_code, 400)
        self.assertEqual(self.student_api.post(path, {"samples": [{"offset": i, "video": i, "state": "engaged", "score": 0.9} for i in range(121)]}).status_code, 400)
        response = self.student_api.post(path, {"samples": [
            {"offset": 0, "video": 0, "state": "engaged", "score": 0.9},
            {"offset": 1, "video": 1, "state": "disengaged", "score": 0.1},
        ]})
        self.assertEqual(response.status_code, 201)
        self.assertEqual(EngagementSample.objects.filter(session_id=session_id).count(), 2)

    def test_other_students_cannot_write_to_a_session(self):
        session_id = self.start()
        response = self.outsider_api.post(f"/api/learning/sessions/{session_id}/samples/", {"samples": [{"offset": 0, "video": 0, "state": "engaged"}]})
        self.assertEqual(response.status_code, 404)

    def test_checkpoint_answer_is_checked_on_the_server(self):
        session_id = self.start()
        response = self.student_api.post(f"/api/learning/sessions/{session_id}/interventions/", {
            "kind": "checkpoint", "trigger_state": "disengaged", "video_seconds": 40, "question": self.question.pk,
        })
        self.assertEqual(response.status_code, 201)
        intervention_id = response.json()["intervention"]["id"]
        answer = self.student_api.post(f"/api/learning/interventions/{intervention_id}/answer/", {"choice": 1}).json()
        self.assertFalse(answer["correct"])
        self.assertEqual(answer["correctIndex"], 0)
        self.assertEqual(Intervention.objects.get(pk=intervention_id).outcome, "answered_incorrect")
        self.assertEqual(self.student_api.post(f"/api/learning/interventions/{intervention_id}/answer/", {"choice": 0}).status_code, 400)

    def test_checkpoint_needs_a_question_from_the_same_lesson(self):
        session_id = self.start()
        other_lesson = Lesson.objects.create(course=self.course, title="Other")
        other_question = other_lesson.questions.create(prompt="?", choices=["a", "b"], correct_index=0)
        response = self.student_api.post(f"/api/learning/sessions/{session_id}/interventions/", {
            "kind": "checkpoint", "trigger_state": "disengaged", "video_seconds": 1, "question": other_question.pk,
        })
        self.assertEqual(response.status_code, 400)

    def test_ending_returns_focus_summary_and_closes_pending_interventions(self):
        session_id = self.start()
        self.student_api.post(f"/api/learning/sessions/{session_id}/samples/", {"samples": [
            {"offset": i, "video": i, "state": state} for i, state in enumerate(["engaged"] * 6 + ["partially_engaged"] * 2 + ["disengaged"] * 2)
        ]})
        self.student_api.post(f"/api/learning/sessions/{session_id}/interventions/", {"kind": "break", "trigger_state": "disengaged", "video_seconds": 9})
        self.student_api.post(f"/api/learning/sessions/{session_id}/self-reports/", {"video_seconds": 9, "focus_rating": 4})
        summary = self.student_api.post(f"/api/learning/sessions/{session_id}/end/").json()["summary"]
        self.assertEqual(summary["studySeconds"], 10)
        self.assertEqual(summary["attention"], 0.7)
        self.assertEqual(summary["interventions"]["byKind"]["break"], {"dismissed": 1})
        self.assertEqual(summary["selfReport"], {"average": 4.0, "count": 1})
        self.assertEqual(self.student_api.post(f"/api/learning/sessions/{session_id}/samples/", {"samples": [{"offset": 11, "video": 11, "state": "engaged"}]}).status_code, 403)

    def test_session_sample_storage_is_capped(self):
        session_id = self.start()
        with patch("learning.views.MAX_SAMPLES_PER_SESSION", 3):
            path = f"/api/learning/sessions/{session_id}/samples/"
            self.assertEqual(self.student_api.post(path, {"samples": [{"offset": i, "video": i, "state": "engaged"} for i in range(3)]}).status_code, 201)
            self.assertEqual(self.student_api.post(path, {"samples": [{"offset": 4, "video": 4, "state": "engaged"}]}).status_code, 400)

    def test_numbers_must_be_finite_and_in_range(self):
        session_id = self.start()
        response = self.student_api.client.post(
            f"/api/learning/sessions/{session_id}/samples/",
            data='{"samples": [{"offset": NaN, "video": 0, "state": "engaged"}]}',
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 400)
        response = self.teacher_api.post(f"/api/learning/lessons/{self.lesson.pk}/questions/", {"prompt": "Q", "choices": ["a", "b"], "correct_index": 0, "at_seconds": 10 ** 9})
        self.assertEqual(response.status_code, 400)

    def test_student_can_export_and_delete_their_data(self):
        session_id = self.start()
        self.student_api.post(f"/api/learning/sessions/{session_id}/samples/", {"samples": [{"offset": 0, "video": 0, "state": "engaged"}]})
        export = self.student_api.get("/api/learning/me/data/").json()
        self.assertEqual(len(export["sessions"]), 1)
        self.assertEqual(len(export["sessions"][0]["samples"]), 1)
        self.assertEqual(self.student_api.delete("/api/learning/me/data/").json()["deletedSessions"], 1)
        self.assertFalse(EngagementSample.objects.exists())


class AnalyticsTests(LearningFixture):
    def test_live_broadcast_failure_does_not_lose_study_writes(self):
        with patch("learning.live.get_channel_layer", side_effect=RuntimeError("offline")):
            with self.assertLogs("learning.live", level="ERROR"):
                session_id = self.start()
                response = self.student_api.post(f"/api/learning/sessions/{session_id}/samples/", {
                    "samples": [{"offset": 0, "video": 2, "state": "engaged", "score": 0.9}],
                })
                self.assertEqual(response.status_code, 201)
                self.assertEqual(EngagementSample.objects.filter(session_id=session_id).count(), 1)
                self.assertEqual(self.student_api.post(f"/api/learning/sessions/{session_id}/end/").status_code, 200)

    def test_lesson_analytics_finds_drop_points_and_is_instructor_only(self):
        session_id = self.start()
        samples = [{"offset": i, "video": i, "state": "engaged" if i < 20 else "disengaged"} for i in range(30)]
        self.student_api.post(f"/api/learning/sessions/{session_id}/samples/", {"samples": samples})
        self.assertEqual(self.student_api.get(f"/api/learning/lessons/{self.lesson.pk}/analytics/").status_code, 403)
        data = self.teacher_api.get(f"/api/learning/lessons/{self.lesson.pk}/analytics/").json()["analytics"]
        self.assertEqual(data["studentCount"], 1)
        self.assertEqual(data["studySeconds"], 30)
        self.assertEqual(data["measuredSeconds"], 30)
        self.assertEqual([bucket["start"] for bucket in data["timeline"]], [0, 10, 20])
        self.assertEqual(data["dropPoints"][0]["start"], 20)
        self.assertEqual(data["students"][0]["username"], "student")
        course = self.teacher_api.get(f"/api/learning/courses/{self.course.pk}/analytics/").json()["analytics"]
        self.assertEqual(course["lessons"][0]["studySeconds"], 30)


class LiveClassTests(TransactionTestCase):
    def test_only_course_instructor_receives_live_states(self):
        teacher = make_user("live-teacher", Profile.Role.INSTRUCTOR)
        student = make_user("live-student")
        course = Course.objects.create(title="Live", instructor=teacher, is_published=True)
        lesson = Lesson.objects.create(course=course, title="One")
        Enrollment.objects.create(course=course, student=student)

        student_protocols, teacher_protocols = socket_subprotocols(student), socket_subprotocols(teacher)

        api = ApiClient(student)

        async def scenario():
            denied = WebsocketCommunicator(application, f"/ws/courses/{course.pk}/live/", headers=socket_headers(student), subprotocols=student_protocols)
            connected, _ = await denied.connect()
            self.assertFalse(connected)
            watcher = WebsocketCommunicator(application, f"/ws/courses/{course.pk}/live/", headers=socket_headers(teacher), subprotocols=teacher_protocols)
            connected, _ = await watcher.connect()
            self.assertTrue(connected)
            self.assertEqual(await watcher.receive_json_from(), {"type": "snapshot", "students": []})

            response = await sync_to_async(api.post)("/api/learning/sessions/", {"lesson": lesson.pk, "camera_used": True, "consent_given": True})
            session_id = response.json()["session"]["id"]
            started = await watcher.receive_json_from()
            await sync_to_async(api.post)(f"/api/learning/sessions/{session_id}/samples/", {"samples": [{"offset": 0, "video": 3, "state": "disengaged", "score": 0.2}]})
            update = await watcher.receive_json_from()
            await watcher.disconnect()
            return started, update

        started, update = async_to_sync(scenario)()
        self.assertEqual(started["type"], "student_state")
        self.assertEqual(update["state"], "disengaged")
        self.assertEqual(update["username"], "live-student")


class ThrottleTests(LearningFixture):
    def test_study_writes_are_rate_limited_per_user(self):
        cache.clear()
        session_id = self.start()
        path = f"/api/learning/sessions/{session_id}/self-reports/"
        with patch("learning.throttles.StudyWriteThrottle.get_rate", return_value="2/min"):
            self.assertEqual(self.student_api.post(path, {"video_seconds": 1, "focus_rating": 3}).status_code, 201)
            self.assertEqual(self.student_api.post(path, {"video_seconds": 2, "focus_rating": 3}).status_code, 201)
            self.assertEqual(self.student_api.post(path, {"video_seconds": 3, "focus_rating": 3}).status_code, 429)
            # Reading is never throttled.
            self.assertEqual(self.student_api.get(f"/api/learning/sessions/{session_id}/").status_code, 200)
        cache.clear()


class ProgressTests(LearningFixture):
    def test_everyone_sees_their_own_learning_and_teaching_performance(self):
        session_id = self.start()
        samples = [{"offset": i, "video": i, "state": "engaged" if i < 30 else "disengaged"} for i in range(40)]
        self.assertEqual(self.student_api.post(f"/api/learning/sessions/{session_id}/samples/", {"samples": samples}).status_code, 201)
        self.assertEqual(self.student_api.post(f"/api/learning/sessions/{session_id}/end/", {}).status_code, 200)

        learning = self.student_api.get("/api/learning/me/progress/").json()["learning"]
        self.assertEqual(learning["sessionCount"], 1)
        self.assertEqual(learning["studySeconds"], 40)
        self.assertEqual(learning["attention"], 0.75)
        self.assertEqual(learning["streakDays"], 1)
        self.assertEqual(len(learning["daily"]), 30)
        self.assertEqual(learning["daily"][-1]["studySeconds"], 40)
        self.assertEqual(learning["courses"][0]["title"], "Databases")

        # The student teaches nothing yet; the teacher sees their students' results, not their own previews.
        self.assertEqual(self.student_api.get("/api/learning/me/progress/").json()["teaching"]["courseCount"], 0)
        teaching = self.teacher_api.get("/api/learning/me/progress/").json()["teaching"]
        self.assertEqual(teaching["courseCount"], 1)
        self.assertEqual(teaching["studentCount"], 1)
        self.assertEqual(teaching["studySeconds"], 40)
        self.assertEqual(teaching["weakestLessons"][0]["title"], "Normalisation")
        self.assertEqual(self.outsider_api.get("/api/learning/me/progress/").json()["learning"]["sessionCount"], 0)

    def test_video_uploads_are_limited_per_teacher(self):
        from django.test import override_settings
        from learning.serializers import LessonInputSerializer
        upload = SimpleUploadedFile("clip.mp4", bytes([0, 0, 0, 24]) + b"ftypmp42" + b"0" * 2048, content_type="video/mp4")
        with override_settings(LEARNING_VIDEO_QUOTA_BYTES=1024):
            serializer = LessonInputSerializer(data={"title": "Big", "video_file": upload}, context={"user": self.student})
            self.assertFalse(serializer.is_valid())
            self.assertIn("video storage", str(serializer.errors["video_file"]))

