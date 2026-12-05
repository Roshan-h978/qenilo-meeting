"""Teacher inbox, assignments and student questions."""
from django.db import transaction
from django.db.models import Count, Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers, status
from rest_framework.decorators import api_view, throttle_classes
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.response import Response

from learning import alerts
from learning.models import Assignment, Enrollment, HelpRequest, Lesson, Submission, TeacherAlert
from learning.permissions import can_manage_course, get_course_for_viewer, get_lesson_for_viewer, is_enrolled
from learning.throttles import ContentWriteThrottle

INBOX_LIMIT = 100


def _iso(value):
    return value.isoformat() if value else None


# ---------- Inbox ----------

def alert_data(alert):
    return {
        "id": alert.pk,
        "kind": alert.kind,
        "title": alert.title,
        "detail": alert.detail,
        "target": alert.target,
        "courseId": alert.course_id,
        "courseTitle": alert.course.title,
        "student": alert.student.username if alert.student_id else None,
        "createdAt": _iso(alert.created_at),
        "read": alert.read_at is not None,
    }


@api_view(["GET"])
def inbox(request):
    unread_only = TeacherAlert.objects.filter(teacher=request.user, read_at__isnull=True)
    if request.query_params.get("count") == "1":
        return Response({"unreadCount": unread_only.count()})
    alerts_qs = TeacherAlert.objects.filter(teacher=request.user).select_related("course", "student")
    if request.query_params.get("unread") == "1":
        alerts_qs = alerts_qs.filter(read_at__isnull=True)
    return Response({"alerts": [alert_data(alert) for alert in alerts_qs[:INBOX_LIMIT]], "unreadCount": unread_only.count()})


class MarkReadSerializer(serializers.Serializer):
    ids = serializers.ListField(child=serializers.IntegerField(min_value=1), required=False, max_length=500)


@api_view(["POST"])
@throttle_classes([ContentWriteThrottle])
def inbox_read(request):
    """Marks the given alerts (or every alert when no ids are sent) as read."""
    payload = MarkReadSerializer(data=request.data)
    payload.is_valid(raise_exception=True)
    alerts_qs = TeacherAlert.objects.filter(teacher=request.user, read_at__isnull=True)
    if "ids" in payload.validated_data:
        alerts_qs = alerts_qs.filter(pk__in=payload.validated_data["ids"])
    updated = alerts_qs.update(read_at=timezone.now())
    return Response({"updated": updated, "unreadCount": TeacherAlert.objects.filter(teacher=request.user, read_at__isnull=True).count()})


# ---------- Assignments ----------

class AssignmentInputSerializer(serializers.Serializer):
    title = serializers.CharField(max_length=120)
    instructions = serializers.CharField(max_length=5000)
    dueAt = serializers.DateTimeField(required=False, allow_null=True, source="due_at")
    lessonId = serializers.IntegerField(required=False, allow_null=True, source="lesson_id")

    def validate_lessonId(self, value):
        if value is not None and not Lesson.objects.filter(pk=value, course=self.context["course"]).exists():
            raise serializers.ValidationError("Pick a lesson from this course.")
        return value


class SubmissionInputSerializer(serializers.Serializer):
    text = serializers.CharField(max_length=10000)
    link = serializers.URLField(max_length=500, required=False, allow_blank=True)

    def validate_link(self, value):
        if value and not value.lower().startswith("https://"):
            raise serializers.ValidationError("Use a secure https:// link.")
        return value


class ReviewSerializer(serializers.Serializer):
    feedback = serializers.CharField(max_length=5000, allow_blank=True)
    grade = serializers.IntegerField(min_value=0, max_value=100, required=False, allow_null=True)


def submission_data(submission, include_student=False):
    data = {
        "id": submission.pk,
        "text": submission.text,
        "link": submission.link,
        "submittedAt": _iso(submission.submitted_at),
        "updatedAt": _iso(submission.updated_at),
        "late": submission.assignment.due_at is not None and submission.updated_at > submission.assignment.due_at,
        "feedback": submission.feedback,
        "grade": submission.grade,
        "reviewedAt": _iso(submission.reviewed_at),
    }
    if include_student:
        data["student"] = submission.student.username
    return data


def assignment_data(assignment, user, manages, student_count=None, own_submissions=None):
    data = {
        "id": assignment.pk,
        "courseId": assignment.course_id,
        "title": assignment.title,
        "instructions": assignment.instructions,
        "dueAt": _iso(assignment.due_at),
        "lessonId": assignment.lesson_id,
        "lessonTitle": assignment.lesson.title if assignment.lesson_id else None,
        "createdAt": _iso(assignment.created_at),
        "overdue": assignment.due_at is not None and assignment.due_at < timezone.now(),
    }
    if manages:
        # The course list annotates these counts in one query; a single assignment counts them here.
        submitted = getattr(assignment, "submitted_count", None)
        if submitted is None:
            submitted = assignment.submissions.count()
        reviewed = getattr(assignment, "reviewed_count", None)
        if reviewed is None:
            reviewed = assignment.submissions.filter(reviewed_at__isnull=False).count()
        students = student_count if student_count is not None else assignment.course.enrollments.exclude(student=assignment.course.instructor).count()
        data.update({
            "studentCount": students,
            "submittedCount": submitted,
            "reviewedCount": reviewed,
            "missingCount": max(students - submitted, 0),
        })
    else:
        own = own_submissions.get(assignment.pk) if own_submissions is not None else assignment.submissions.filter(student=user).first()
        data["submission"] = submission_data(own) if own else None
    return data


def _course_for_assignments(user, course_id):
    course = get_course_for_viewer(user, course_id)
    manages = can_manage_course(user, course)
    if not manages and not (course.is_published and is_enrolled(user, course)):
        raise NotFound("Course not found.")
    return course, manages


def _assignment_for(user, assignment_id):
    assignment = get_object_or_404(Assignment.objects.select_related("course", "course__instructor", "lesson"), pk=assignment_id)
    _, manages = _course_for_assignments(user, assignment.course_id)
    return assignment, manages


@api_view(["GET", "POST"])
@throttle_classes([ContentWriteThrottle])
def course_assignments(request, course_id):
    course, manages = _course_for_assignments(request.user, course_id)
    if request.method == "POST":
        if not manages:
            raise PermissionDenied("Only the course instructor can set assignments.")
        payload = AssignmentInputSerializer(data=request.data, context={"course": course})
        payload.is_valid(raise_exception=True)
        assignment = Assignment.objects.create(course=course, **payload.validated_data)
        return Response({"assignment": assignment_data(assignment, request.user, True)}, status=status.HTTP_201_CREATED)
    items = course.assignments.select_related("course", "course__instructor", "lesson")
    if manages:
        items = items.annotate(
            submitted_count=Count("submissions", distinct=True),
            reviewed_count=Count("submissions", filter=Q(submissions__reviewed_at__isnull=False), distinct=True),
        )
        students = course.enrollments.exclude(student=course.instructor).count()
        data = [assignment_data(item, request.user, True, student_count=students) for item in items]
    else:
        own = {item.assignment_id: item for item in Submission.objects.select_related("assignment").filter(assignment__course=course, student=request.user)}
        data = [assignment_data(item, request.user, False, own_submissions=own) for item in items]
    return Response({"assignments": data, "canManage": manages})


@api_view(["GET", "PATCH", "DELETE"])
@throttle_classes([ContentWriteThrottle])
def assignment_detail(request, assignment_id):
    assignment, manages = _assignment_for(request.user, assignment_id)
    if request.method in ("PATCH", "DELETE") and not manages:
        raise PermissionDenied("Only the course instructor can change this assignment.")
    if request.method == "DELETE":
        assignment.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
    if request.method == "PATCH":
        payload = AssignmentInputSerializer(data=request.data, partial=True, context={"course": assignment.course})
        payload.is_valid(raise_exception=True)
        for field, value in payload.validated_data.items():
            setattr(assignment, field, value)
        assignment.save()
        assignment.refresh_from_db()
    data = assignment_data(assignment, request.user, manages)
    if manages:
        submissions = assignment.submissions.select_related("student", "assignment").order_by("student__username")
        submitted_ids = {item.student_id for item in submissions}
        missing = (Enrollment.objects.filter(course=assignment.course)
                   .exclude(student=assignment.course.instructor).exclude(student_id__in=submitted_ids)
                   .values_list("student__username", flat=True).order_by("student__username"))
        data["submissions"] = [submission_data(item, include_student=True) for item in submissions]
        data["missing"] = list(missing)
    return Response({"assignment": data})


@api_view(["POST"])
@throttle_classes([ContentWriteThrottle])
def submit_assignment(request, assignment_id):
    assignment, manages = _assignment_for(request.user, assignment_id)
    if manages:
        raise PermissionDenied("Teachers can’t submit work to their own assignment.")
    payload = SubmissionInputSerializer(data=request.data)
    payload.is_valid(raise_exception=True)
    with transaction.atomic():
        submission = Submission.objects.select_for_update().filter(assignment=assignment, student=request.user).first()
        resubmitted = submission is not None
        if submission is None:
            submission = Submission(assignment=assignment, student=request.user)
        submission.text = payload.validated_data["text"]
        submission.link = payload.validated_data.get("link", "")
        submission.save()
    alerts.submission_alert(submission, resubmitted=resubmitted)
    return Response({"submission": submission_data(submission)}, status=status.HTTP_200_OK if resubmitted else status.HTTP_201_CREATED)


@api_view(["POST"])
@throttle_classes([ContentWriteThrottle])
def review_submission(request, submission_id):
    submission = get_object_or_404(Submission.objects.select_related("assignment", "assignment__course", "student"), pk=submission_id)
    if not can_manage_course(request.user, submission.assignment.course):
        raise NotFound("Submission not found.")
    payload = ReviewSerializer(data=request.data)
    payload.is_valid(raise_exception=True)
    submission.feedback = payload.validated_data["feedback"]
    submission.grade = payload.validated_data.get("grade")
    submission.reviewed_at = timezone.now()
    # Keep updated_at as the student's own last change, so "late" stays accurate.
    Submission.objects.filter(pk=submission.pk).update(feedback=submission.feedback, grade=submission.grade, reviewed_at=submission.reviewed_at)
    return Response({"submission": submission_data(submission, include_student=True)})


# ---------- Questions to the teacher ----------

class HelpRequestInputSerializer(serializers.Serializer):
    message = serializers.CharField(max_length=2000)
    videoSeconds = serializers.FloatField(min_value=0, max_value=12 * 60 * 60, required=False, allow_null=True, source="video_seconds")


class ReplySerializer(serializers.Serializer):
    reply = serializers.CharField(max_length=4000)


def help_request_data(item, include_student=False):
    data = {
        "id": item.pk,
        "lessonId": item.lesson_id,
        "message": item.message,
        "videoSeconds": item.video_seconds,
        "createdAt": _iso(item.created_at),
        "reply": item.reply,
        "repliedAt": _iso(item.replied_at),
    }
    if include_student:
        data["student"] = item.student.username
    return data


MAX_OPEN_QUESTIONS_PER_LESSON = 20


@api_view(["GET", "POST"])
@throttle_classes([ContentWriteThrottle])
def lesson_questions(request, lesson_id):
    """Students see and ask their own questions on a lesson; the teacher sees everyone's."""
    lesson = get_lesson_for_viewer(request.user, lesson_id)
    manages = can_manage_course(request.user, lesson.course)
    if request.method == "POST":
        if manages:
            raise PermissionDenied("Answer students’ questions from your inbox.")
        payload = HelpRequestInputSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        if HelpRequest.objects.filter(lesson=lesson, student=request.user, replied_at__isnull=True).count() >= MAX_OPEN_QUESTIONS_PER_LESSON:
            raise PermissionDenied("Wait for the teacher to answer your earlier questions first.")
        item = HelpRequest.objects.create(lesson=lesson, student=request.user, **payload.validated_data)
        alerts.question_alert(item)
        return Response({"question": help_request_data(item)}, status=status.HTTP_201_CREATED)
    items = HelpRequest.objects.filter(lesson=lesson).select_related("student")
    if not manages:
        items = items.filter(student=request.user)
    return Response({"questions": [help_request_data(item, include_student=manages) for item in items[:200]], "canManage": manages})


@api_view(["POST"])
@throttle_classes([ContentWriteThrottle])
def reply_question(request, question_id):
    item = get_object_or_404(HelpRequest.objects.select_related("lesson", "lesson__course", "student"), pk=question_id)
    if not can_manage_course(request.user, item.lesson.course):
        raise NotFound("Question not found.")
    payload = ReplySerializer(data=request.data)
    payload.is_valid(raise_exception=True)
    item.reply = payload.validated_data["reply"]
    item.replied_at = timezone.now()
    item.save(update_fields=("reply", "replied_at"))
    TeacherAlert.objects.filter(teacher=request.user, dedupe_key=f"question:{item.pk}", read_at__isnull=True).update(read_at=item.replied_at)
    return Response({"question": help_request_data(item, include_student=True)})
