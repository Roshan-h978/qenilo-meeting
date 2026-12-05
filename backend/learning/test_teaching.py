from datetime import timedelta

from django.core.cache import cache
from django.utils import timezone

from learning.models import Assignment, EngagementSample, Enrollment, Intervention, StudySession, TeacherAlert
from learning.tests import ApiClient, LearningFixture, make_user


def finish_session(api, lesson_id, states):
    """Starts a camera session, sends one sample per state (one per second) and finishes it."""
    session_id = api.post("/api/learning/sessions/", {"lesson": lesson_id, "camera_used": True, "consent_given": True}).json()["session"]["id"]
    session = StudySession.objects.get(pk=session_id)
    EngagementSample.objects.bulk_create([
        EngagementSample(session=session, offset_seconds=index, video_seconds=index, state=state) for index, state in enumerate(states)
    ])
    return session, api.post(f"/api/learning/sessions/{session_id}/end/")


class TeacherAlertTests(LearningFixture):
    def setUp(self):
        super().setUp()
        cache.clear()

    def test_teacher_is_told_when_a_student_struggles(self):
        self.enrol()
        session, response = finish_session(self.student_api, self.lesson.pk, ["disengaged"] * 50 + ["engaged"] * 20)
        self.assertEqual(response.status_code, 200)
        alert = TeacherAlert.objects.get(teacher=self.teacher, kind=TeacherAlert.Kind.NEEDS_HELP)
        self.assertEqual(alert.student, self.student)
        self.assertIn("focused only 29%", alert.detail)
        inbox = self.teacher_api.get("/api/learning/inbox/").json()
        self.assertEqual(inbox["unreadCount"], 1)
        self.assertEqual(inbox["alerts"][0]["target"]["sessionId"], str(session.pk))

    def test_focused_students_and_teacher_previews_raise_no_alert(self):
        self.enrol()
        finish_session(self.student_api, self.lesson.pk, ["engaged"] * 90)
        # The teacher's own preview of the lesson (teachers aren't enrolled, so it is created directly).
        preview = StudySession.objects.create(lesson=self.lesson, student=self.teacher, camera_used=True, consent_given=True)
        EngagementSample.objects.bulk_create([EngagementSample(session=preview, offset_seconds=i, video_seconds=i, state="disengaged") for i in range(90)])
        self.teacher_api.post(f"/api/learning/sessions/{preview.pk}/end/")
        self.assertFalse(TeacherAlert.objects.exists())

    def test_wrong_checkpoint_answers_raise_an_alert(self):
        self.enrol()
        session_id = self.student_api.post("/api/learning/sessions/", {"lesson": self.lesson.pk, "camera_used": False, "consent_given": False}).json()["session"]["id"]
        session = StudySession.objects.get(pk=session_id)
        for _ in range(2):
            Intervention.objects.create(session=session, kind="checkpoint", trigger_state="disengaged", video_seconds=5, outcome="answered_incorrect")
        self.student_api.post(f"/api/learning/sessions/{session_id}/end/")
        self.assertIn("got 2 of 2 checkpoint questions wrong", TeacherAlert.objects.get().detail)

    def test_a_part_of_the_lesson_many_students_drift_in_is_flagged_once(self):
        for index in range(3):
            student = make_user(f"learner{index}")
            Enrollment.objects.create(course=self.course, student=student)
            # Focused for the first 60 seconds, lost from 60 to 70.
            finish_session(ApiClient(student), self.lesson.pk, ["engaged"] * 60 + ["tab_away"] * 10)
        drops = TeacherAlert.objects.filter(kind=TeacherAlert.Kind.LESSON_DROP)
        self.assertEqual(drops.count(), 1)
        self.assertEqual(drops.get().target, {"lessonId": self.lesson.pk, "videoSeconds": 60})

    def test_marking_alerts_read(self):
        self.enrol()
        finish_session(self.student_api, self.lesson.pk, ["disengaged"] * 80)
        self.assertEqual(self.teacher_api.post("/api/learning/inbox/read/").json()["unreadCount"], 0)
        self.assertEqual(self.student_api.get("/api/learning/inbox/").json()["alerts"], [])


class AssignmentTests(LearningFixture):
    def create_assignment(self, **extra):
        payload = {"title": "Normalise a table", "instructions": "Bring the orders table to 3NF.", **extra}
        return self.teacher_api.post(f"/api/learning/courses/{self.course.pk}/assignments/", payload)

    def test_teacher_sets_work_students_submit_and_the_teacher_is_notified(self):
        self.enrol()
        response = self.create_assignment(lessonId=self.lesson.pk)
        self.assertEqual(response.status_code, 201)
        assignment_id = response.json()["assignment"]["id"]
        listed = self.student_api.get(f"/api/learning/courses/{self.course.pk}/assignments/").json()
        self.assertIsNone(listed["assignments"][0]["submission"])
        submitted = self.student_api.post(f"/api/learning/assignments/{assignment_id}/submission/", {"text": "Split into orders and items."})
        self.assertEqual(submitted.status_code, 201)
        alert = TeacherAlert.objects.get(kind=TeacherAlert.Kind.SUBMISSION)
        self.assertEqual(alert.target["assignmentId"], assignment_id)
        detail = self.teacher_api.get(f"/api/learning/assignments/{assignment_id}/").json()["assignment"]
        self.assertEqual(detail["submittedCount"], 1)
        self.assertEqual(detail["missing"], [])
        review = self.teacher_api.post(f"/api/learning/submissions/{detail['submissions'][0]['id']}/review/", {"feedback": "Good split.", "grade": 90})
        self.assertEqual(review.status_code, 200)
        mine = self.student_api.get(f"/api/learning/assignments/{assignment_id}/").json()["assignment"]["submission"]
        self.assertEqual((mine["grade"], mine["feedback"]), (90, "Good split."))

    def test_missing_and_late_work_is_shown(self):
        self.enrol()
        late_student = make_user("late")
        Enrollment.objects.create(course=self.course, student=late_student)
        assignment = Assignment.objects.create(course=self.course, title="Old", instructions="Do it", due_at=timezone.now() - timedelta(days=1))
        ApiClient(late_student).post(f"/api/learning/assignments/{assignment.pk}/submission/", {"text": "Sorry"})
        detail = self.teacher_api.get(f"/api/learning/assignments/{assignment.pk}/").json()["assignment"]
        self.assertEqual(detail["missing"], ["student"])
        self.assertTrue(detail["submissions"][0]["late"])
        self.assertIn("late", TeacherAlert.objects.get().title)

    def test_only_the_teacher_sets_and_reviews_and_outsiders_see_nothing(self):
        self.enrol()
        denied = self.student_api.post(f"/api/learning/courses/{self.course.pk}/assignments/", {"title": "x", "instructions": "y"})
        self.assertEqual(denied.status_code, 403)
        assignment_id = self.create_assignment().json()["assignment"]["id"]
        self.assertEqual(self.outsider_api.get(f"/api/learning/assignments/{assignment_id}/").status_code, 404)
        self.assertEqual(self.outsider_api.post(f"/api/learning/assignments/{assignment_id}/submission/", {"text": "hi"}).status_code, 404)
        submission_id = self.student_api.post(f"/api/learning/assignments/{assignment_id}/submission/", {"text": "Mine"}).json()["submission"]["id"]
        self.assertEqual(self.outsider_api.post(f"/api/learning/submissions/{submission_id}/review/", {"feedback": "x"}).status_code, 404)
        self.assertEqual(self.student_api.post(f"/api/learning/submissions/{submission_id}/review/", {"feedback": "x"}).status_code, 404)

    def test_links_must_be_https(self):
        self.enrol()
        assignment_id = self.create_assignment().json()["assignment"]["id"]
        response = self.student_api.post(f"/api/learning/assignments/{assignment_id}/submission/", {"text": "x", "link": "http://example.com"})
        self.assertEqual(response.status_code, 400)


class StudentQuestionTests(LearningFixture):
    def test_student_asks_teacher_is_notified_and_replies(self):
        self.enrol()
        asked = self.student_api.post(f"/api/learning/lessons/{self.lesson.pk}/ask/", {"message": "What is a partial dependency?", "videoSeconds": 75})
        self.assertEqual(asked.status_code, 201)
        alert = TeacherAlert.objects.get(kind=TeacherAlert.Kind.QUESTION)
        self.assertIn("at 1:15", alert.title)
        question_id = asked.json()["question"]["id"]
        self.assertEqual(self.teacher_api.post(f"/api/learning/asks/{question_id}/reply/", {"reply": "One that depends on part of a key."}).status_code, 200)
        alert.refresh_from_db()
        self.assertIsNotNone(alert.read_at)
        mine = self.student_api.get(f"/api/learning/lessons/{self.lesson.pk}/ask/").json()["questions"]
        self.assertEqual(mine[0]["reply"], "One that depends on part of a key.")

    def test_students_see_only_their_own_questions_and_outsiders_cannot_ask(self):
        self.enrol()
        other = make_user("other")
        Enrollment.objects.create(course=self.course, student=other)
        ApiClient(other).post(f"/api/learning/lessons/{self.lesson.pk}/ask/", {"message": "Mine"})
        self.assertEqual(self.student_api.get(f"/api/learning/lessons/{self.lesson.pk}/ask/").json()["questions"], [])
        self.assertEqual(len(self.teacher_api.get(f"/api/learning/lessons/{self.lesson.pk}/ask/").json()["questions"]), 1)
        self.assertEqual(self.outsider_api.post(f"/api/learning/lessons/{self.lesson.pk}/ask/", {"message": "x"}).status_code, 404)
        self.assertEqual(self.student_api.post(f"/api/learning/asks/1/reply/", {"reply": "x"}).status_code, 404)
