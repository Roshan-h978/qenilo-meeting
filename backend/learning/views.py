import mimetypes
import os
import re

from django.contrib.auth import get_user_model
from django.db import transaction
from django.db.models import Count, Exists, OuterRef
from django.http import FileResponse, Http404, HttpResponse, StreamingHttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import (
    api_view,
    authentication_classes,
    parser_classes,
    permission_classes,
    throttle_classes,
)
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

import logging

from learning import alerts, analytics, live
from learning.models import (
    CheckpointQuestion,
    Course,
    EngagementSample,
    Enrollment,
    Intervention,
    SelfReport,
    StudySession,
)
from learning.permissions import (
    can_manage_course,
    get_course_for_viewer,
    get_lesson_for_viewer,
    get_managed_course,
    get_managed_lesson,
    get_own_session,
    is_enrolled,
    require_instructor,
)
from learning.serializers import (
    AnswerSerializer,
    CalibrationSerializer,
    CourseInputSerializer,
    InterventionCreateSerializer,
    InterventionResolveSerializer,
    LessonInputSerializer,
    QuestionInputSerializer,
    SampleBatchSerializer,
    SelfReportSerializer,
    StartSessionSerializer,
    course_data,
    intervention_data,
    lesson_data,
    lesson_summary,
    question_data,
    read_video_link,
)
from learning.throttles import (
    ContentWriteThrottle,
    DataExportThrottle,
    SessionStartThrottle,
    StudyWriteThrottle,
    UploadThrottle,
)

User = get_user_model()
logger = logging.getLogger(__name__)

# One sample per second; six hours is far longer than any lesson.
MAX_SAMPLES_PER_SESSION = 6 * 60 * 60
MAX_INTERVENTIONS_PER_SESSION = 500
MAX_SELF_REPORTS_PER_SESSION = 200


# ---------- Courses ----------

@api_view(["GET", "POST"])
@throttle_classes([ContentWriteThrottle])
def courses(request):
    user = request.user
    if request.method == "POST":
        require_instructor(user)
        serializer = CourseInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        course = serializer.save(instructor=user)
        return Response({"course": course_data(course, lesson_count=0, student_count=0)}, status=status.HTTP_201_CREATED)

    scope = request.query_params.get("scope", "catalog")
    queryset = Course.objects.select_related("instructor").annotate(
        lesson_count=Count("lessons", distinct=True),
        student_count=Count("enrollments", distinct=True),
        is_enrolled=Exists(Enrollment.objects.filter(course=OuterRef("pk"), student=user)),
    )
    if scope == "teaching":
        require_instructor(user)
        queryset = queryset.filter(instructor=user)
    elif scope == "enrolled":
        queryset = queryset.filter(is_published=True, is_enrolled=True)
    else:
        queryset = queryset.filter(is_published=True)
    return Response({"courses": [
        course_data(course, enrolled=course.is_enrolled, lesson_count=course.lesson_count, student_count=course.student_count)
        for course in queryset
    ]})


@api_view(["GET", "PATCH", "DELETE"])
@throttle_classes([ContentWriteThrottle])
def course_detail(request, course_id):
    user = request.user
    if request.method == "GET":
        course = get_course_for_viewer(user, course_id)
        manages = can_manage_course(user, course)
        enrolled = is_enrolled(user, course)
        lessons = course.lessons.annotate(question_count=Count("questions"))
        data = course_data(course, enrolled=enrolled, lesson_count=len(lessons), student_count=course.enrollments.count())
        data["canManage"] = manages
        data["lessons"] = [lesson_summary(lesson) for lesson in lessons] if (manages or enrolled) else []
        return Response({"course": data})

    course = get_managed_course(user, course_id)
    if request.method == "DELETE":
        course.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
    serializer = CourseInputSerializer(course, data=request.data, partial=True)
    serializer.is_valid(raise_exception=True)
    serializer.save()
    return Response({"course": course_data(course)})


@api_view(["POST", "DELETE"])
@throttle_classes([ContentWriteThrottle])
def enrollment(request, course_id):
    course = get_course_for_viewer(request.user, course_id)
    if can_manage_course(request.user, course):
        raise PermissionDenied("Instructors cannot enrol in their own course.")
    if not course.is_published:
        raise NotFound("Course not found.")
    if request.method == "DELETE":
        Enrollment.objects.filter(course=course, student=request.user).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
    Enrollment.objects.get_or_create(course=course, student=request.user)
    return Response({"enrolled": True}, status=status.HTTP_201_CREATED)


# ---------- Lessons ----------

@api_view(["POST"])
@throttle_classes([UploadThrottle])
@parser_classes([MultiPartParser, FormParser, JSONParser])
def create_lesson(request, course_id):
    course = get_managed_course(request.user, course_id)
    serializer = LessonInputSerializer(data=request.data, context={"user": request.user})
    serializer.is_valid(raise_exception=True)
    serializer.validated_data.pop("remove_video", None)
    if "position" not in request.data:
        serializer.validated_data["position"] = course.lessons.count() + 1
    lesson = serializer.save(course=course)
    return Response({"lesson": lesson_data(lesson, include_answers=True, user=request.user)}, status=status.HTTP_201_CREATED)


@api_view(["GET", "PATCH", "DELETE"])
@throttle_classes([UploadThrottle])
@parser_classes([MultiPartParser, FormParser, JSONParser])
def lesson_detail(request, lesson_id):
    if request.method == "GET":
        lesson = get_lesson_for_viewer(request.user, lesson_id)
        manages = can_manage_course(request.user, lesson.course)
        data = lesson_data(lesson, include_answers=manages, user=request.user)
        data["canManage"] = manages
        siblings = list(lesson.course.lessons.values_list("id", flat=True))
        index = siblings.index(lesson.pk)
        data["previousLessonId"] = siblings[index - 1] if index > 0 else None
        data["nextLessonId"] = siblings[index + 1] if index + 1 < len(siblings) else None
        return Response({"lesson": data})

    lesson = get_managed_lesson(request.user, lesson_id)
    if request.method == "DELETE":
        if lesson.video_file:
            lesson.video_file.delete(save=False)
        lesson.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

    serializer = LessonInputSerializer(lesson, data=request.data, partial=True, context={"user": request.user})
    serializer.is_valid(raise_exception=True)
    remove_video = serializer.validated_data.pop("remove_video", False)
    old_file = lesson.video_file.name if lesson.video_file else None
    if remove_video and "video_file" not in serializer.validated_data:
        serializer.validated_data["video_file"] = None
    lesson = serializer.save()
    if old_file and old_file != (lesson.video_file.name if lesson.video_file else None):
        lesson.video_file.storage.delete(old_file)
    return Response({"lesson": lesson_data(lesson, include_answers=True, user=request.user)})


RANGE_PATTERN = re.compile(r"bytes=([0-9]{0,20})-([0-9]{0,20})")


def _file_chunks(handle, start, length, chunk_size=1024 * 512):
    handle.seek(start)
    remaining = length
    try:
        while remaining > 0:
            data = handle.read(min(chunk_size, remaining))
            if not data:
                break
            remaining -= len(data)
            yield data
    finally:
        handle.close()


@api_view(["GET"])
@authentication_classes([])
@permission_classes([AllowAny])
def lesson_video(request, lesson_id):
    """Streams an uploaded lesson video with HTTP range support so the player can seek and rewind.
    Access needs a link signed for this user and lesson; enrolment is checked again on every request."""
    user_id = read_video_link(request.query_params.get("sig", ""), lesson_id)
    viewer = User.objects.filter(pk=user_id, is_active=True).first() if user_id else None
    if viewer is None:
        raise PermissionDenied("This video link is invalid or has expired. Reload the lesson.")
    lesson = get_lesson_for_viewer(viewer, lesson_id)
    if not lesson.video_file:
        raise Http404("This lesson has no uploaded video.")
    path = lesson.video_file.path
    if not os.path.exists(path):
        raise Http404("The video file is missing.")
    size = os.path.getsize(path)
    content_type = mimetypes.guess_type(path)[0] or "application/octet-stream"
    range_header = request.headers.get("Range", "").strip()
    match = RANGE_PATTERN.fullmatch(range_header)
    if range_header and (not match or not any(match.groups())):
        response = HttpResponse(status=416)
        response["Content-Range"] = f"bytes */{size}"
        return response
    if not range_header:
        response = FileResponse(open(path, "rb"), content_type=content_type)
        response["Accept-Ranges"] = "bytes"
        response["Content-Length"] = str(size)
        return response

    first, last = match.groups()
    if first:
        start = int(first)
        end = min(int(last), size - 1) if last else size - 1
    else:
        suffix = int(last or 0)
        start, end = max(size - suffix, 0), size - 1
    if start >= size or start > end:
        response = HttpResponse(status=416)
        response["Content-Range"] = f"bytes */{size}"
        return response
    length = end - start + 1
    response = StreamingHttpResponse(_file_chunks(open(path, "rb"), start, length), status=206, content_type=content_type)
    response["Content-Range"] = f"bytes {start}-{end}/{size}"
    response["Content-Length"] = str(length)
    response["Accept-Ranges"] = "bytes"
    return response


# ---------- Checkpoint questions ----------

@api_view(["POST"])
@throttle_classes([ContentWriteThrottle])
def create_question(request, lesson_id):
    lesson = get_managed_lesson(request.user, lesson_id)
    serializer = QuestionInputSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    question = serializer.save(lesson=lesson)
    return Response({"question": question_data(question, include_answer=True)}, status=status.HTTP_201_CREATED)


@api_view(["PATCH", "DELETE"])
@throttle_classes([ContentWriteThrottle])
def question_detail(request, question_id):
    question = get_object_or_404(CheckpointQuestion.objects.select_related("lesson__course"), pk=question_id)
    if not can_manage_course(request.user, question.lesson.course):
        raise NotFound("Question not found.")
    if request.method == "DELETE":
        question.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
    serializer = QuestionInputSerializer(question, data=request.data, partial=True)
    serializer.is_valid(raise_exception=True)
    serializer.save()
    return Response({"question": question_data(question, include_answer=True)})


# ---------- Study sessions (student side) ----------

@api_view(["POST"])
@throttle_classes([SessionStartThrottle])
def start_session(request):
    serializer = StartSessionSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    data = serializer.validated_data
    lesson = get_lesson_for_viewer(request.user, data["lesson"])
    if not is_enrolled(request.user, lesson.course):
        raise PermissionDenied("Enrol in this course to record a study session.")
    # Close any session the student left open for this lesson (for example, a closed browser tab).
    StudySession.objects.filter(student=request.user, lesson=lesson, ended_at__isnull=True).update(ended_at=timezone.now())
    session = StudySession.objects.create(
        lesson=lesson,
        student=request.user,
        camera_used=data["camera_used"],
        consent_given=data["consent_given"],
        detector=data["detector"],
    )
    live.broadcast(lesson.course_id, {"type": "student_state", **live.live_entry(session)})
    return Response({"session": {"id": str(session.pk), "lessonId": lesson.pk, "cameraUsed": session.camera_used}}, status=status.HTTP_201_CREATED)


@api_view(["GET"])
def session_detail(request, session_id):
    session = get_own_session(request.user, session_id)
    return Response({"summary": analytics.session_summary(session)})


@api_view(["POST"])
@throttle_classes([StudyWriteThrottle])
def session_calibration(request, session_id):
    session = get_own_session(request.user, session_id, active=True)
    if not session.camera_used:
        raise ValidationError("Calibration needs the camera.")
    serializer = CalibrationSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    session.calibration = serializer.validated_data["baseline"]
    session.detector = serializer.validated_data.get("detector") or session.detector
    session.save(update_fields=("calibration", "detector"))
    return Response(status=status.HTTP_204_NO_CONTENT)


@api_view(["POST"])
@throttle_classes([StudyWriteThrottle])
def session_samples(request, session_id):
    session = get_own_session(request.user, session_id, active=True)
    serializer = SampleBatchSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    samples = serializer.validated_data["samples"]
    if not session.camera_used and any(item["state"] != "camera_off" or item.get("score") is not None for item in samples):
        raise ValidationError("Camera-based engagement requires a session with camera consent.")
    if session.samples.count() + len(samples) > MAX_SAMPLES_PER_SESSION:
        raise ValidationError("This study session has reached its time limit. Finish it and start a new one.")
    created = EngagementSample.objects.bulk_create([
        EngagementSample(
            session=session,
            offset_seconds=item["offset"],
            video_seconds=item["video"],
            state=item["state"],
            score=item.get("score"),
        )
        for item in samples
    ])
    session.last_activity_at = timezone.now()
    session.save(update_fields=("last_activity_at",))
    latest = max(created, key=lambda sample: sample.offset_seconds)
    live.broadcast(session.lesson.course_id, {"type": "student_state", **live.live_entry(session, latest)})
    return Response({"stored": len(created)}, status=status.HTTP_201_CREATED)


@api_view(["POST"])
@throttle_classes([StudyWriteThrottle])
def session_end(request, session_id):
    session = get_own_session(request.user, session_id)
    if session.is_active:
        session.ended_at = timezone.now()
        session.save(update_fields=("ended_at",))
        Intervention.objects.filter(session=session, outcome=Intervention.Outcome.PENDING).update(
            outcome=Intervention.Outcome.DISMISSED, resolved_at=session.ended_at
        )
        live.broadcast(session.lesson.course_id, {"type": "session_ended", "sessionId": str(session.pk)})
        try:
            alerts.check_finished_session(session)
        except Exception:  # An alert must never stop a student from finishing a lesson.
            logger.exception("Could not check session %s for teacher alerts", session.pk)
    return Response({"summary": analytics.session_summary(session)})


@api_view(["POST"])
@throttle_classes([StudyWriteThrottle])
def create_intervention(request, session_id):
    session = get_own_session(request.user, session_id, active=True)
    serializer = InterventionCreateSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    data = serializer.validated_data
    if session.interventions.count() >= MAX_INTERVENTIONS_PER_SESSION:
        raise ValidationError("This study session has reached its intervention limit.")
    question = None
    if data.get("question"):
        question = CheckpointQuestion.objects.filter(pk=data["question"], lesson=session.lesson).first()
        if question is None:
            raise ValidationError({"question": "That question does not belong to this lesson."})
    if data["kind"] == Intervention.Kind.CHECKPOINT and question is None:
        raise ValidationError({"question": "A checkpoint intervention needs a question."})
    intervention = Intervention.objects.create(
        session=session,
        kind=data["kind"],
        trigger_state=data["trigger_state"],
        video_seconds=data["video_seconds"],
        question=question,
    )
    return Response({"intervention": intervention_data(intervention)}, status=status.HTTP_201_CREATED)


def _pending_intervention(user, intervention_id):
    intervention = Intervention.objects.select_related("session", "question").filter(pk=intervention_id, session__student=user).first()
    if intervention is None:
        raise NotFound("Intervention not found.")
    if intervention.outcome != Intervention.Outcome.PENDING:
        raise ValidationError("This intervention has already been resolved.")
    return intervention


@api_view(["POST"])
@throttle_classes([StudyWriteThrottle])
def resolve_intervention(request, intervention_id):
    intervention = _pending_intervention(request.user, intervention_id)
    serializer = InterventionResolveSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    intervention.outcome = serializer.validated_data["outcome"]
    intervention.resolved_at = timezone.now()
    intervention.save(update_fields=("outcome", "resolved_at"))
    return Response({"intervention": intervention_data(intervention)})


@api_view(["POST"])
@throttle_classes([StudyWriteThrottle])
def answer_intervention(request, intervention_id):
    intervention = _pending_intervention(request.user, intervention_id)
    if intervention.question is None:
        raise ValidationError("This intervention has no question to answer.")
    serializer = AnswerSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    correct = serializer.validated_data["choice"] == intervention.question.correct_index
    intervention.outcome = Intervention.Outcome.CORRECT if correct else Intervention.Outcome.INCORRECT
    intervention.resolved_at = timezone.now()
    intervention.save(update_fields=("outcome", "resolved_at"))
    return Response({
        "correct": correct,
        "correctIndex": intervention.question.correct_index,
        "explanation": intervention.question.explanation,
    })


@api_view(["POST"])
@throttle_classes([StudyWriteThrottle])
def create_self_report(request, session_id):
    session = get_own_session(request.user, session_id, active=True)
    serializer = SelfReportSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    if session.self_reports.count() >= MAX_SELF_REPORTS_PER_SESSION:
        raise ValidationError("This study session has reached its check-in limit.")
    SelfReport.objects.create(session=session, **serializer.validated_data)
    return Response(status=status.HTTP_201_CREATED)


@api_view(["GET"])
def my_sessions(request):
    sessions = StudySession.objects.select_related("lesson", "lesson__course").filter(student=request.user, ended_at__isnull=False)[:50]
    return Response({"sessions": [
        {**analytics.session_summary(session), "courseId": session.lesson.course_id, "courseTitle": session.lesson.course.title}
        for session in sessions
    ]})


@api_view(["GET"])
def my_progress(request):
    """Everyone's own performance: how they learn and, for courses they teach, how their students do."""
    return Response({"learning": analytics.learner_progress(request.user), "teaching": analytics.teaching_progress(request.user)})


@api_view(["GET", "DELETE"])
@throttle_classes([DataExportThrottle])
def my_data(request):
    """Lets a student export or erase every engagement record held about them (FR13)."""
    sessions = StudySession.objects.filter(student=request.user)
    if request.method == "DELETE":
        with transaction.atomic():
            deleted = sessions.count()
            sessions.delete()
        return Response({"deletedSessions": deleted})
    export = []
    for session in sessions.select_related("lesson"):
        export.append({
            "session": analytics.session_summary(session),
            "samples": list(session.samples.values("offset_seconds", "video_seconds", "state", "score")),
            "interventions": [intervention_data(item) for item in session.interventions.all()],
            "selfReports": list(session.self_reports.values("video_seconds", "focus_rating", "created_at")),
        })
    questions = list(request.user.help_requests.values("lesson_id", "message", "video_seconds", "created_at", "reply", "replied_at"))
    submissions = list(request.user.submissions.values("assignment_id", "assignment__title", "text", "link", "submitted_at", "updated_at", "feedback", "grade"))
    response = Response({"exportedAt": timezone.now().isoformat(), "user": request.user.username, "sessions": export, "questions": questions, "submissions": submissions})
    response["Content-Disposition"] = 'attachment; filename="qenilo-engagement-data.json"'
    return response


# ---------- Instructor analytics ----------

@api_view(["GET"])
def course_analytics(request, course_id):
    course = get_managed_course(request.user, course_id)
    return Response({"analytics": analytics.course_analytics(course)})


@api_view(["GET"])
def lesson_analytics(request, lesson_id):
    lesson = get_managed_lesson(request.user, lesson_id)
    return Response({"analytics": analytics.lesson_analytics(lesson)})


@api_view(["GET"])
def course_live(request, course_id):
    get_managed_course(request.user, course_id)
    return Response({"students": live.active_sessions(course_id)})
