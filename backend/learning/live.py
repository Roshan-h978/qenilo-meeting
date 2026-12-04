"""Live class view: pushes each student's latest engagement state to the course instructor."""
from datetime import timedelta

from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django.utils import timezone

from learning.models import Course, StudySession

ACTIVE_WINDOW = timedelta(minutes=2)


def course_group(course_id):
    return f"course_live_{course_id}"


def live_entry(session, sample=None):
    return {
        "sessionId": str(session.pk),
        "studentId": session.student_id,
        "username": session.student.username,
        "lessonId": session.lesson_id,
        "lessonTitle": session.lesson.title,
        "cameraUsed": session.camera_used,
        "state": sample.state if sample else ("camera_off" if not session.camera_used else None),
        "score": sample.score if sample else None,
        "videoSeconds": sample.video_seconds if sample else 0,
        "updatedAt": session.last_activity_at.isoformat(),
    }


def active_sessions(course_id):
    since = timezone.now() - ACTIVE_WINDOW
    sessions = (
        StudySession.objects.select_related("student", "lesson")
        .filter(lesson__course_id=course_id, ended_at__isnull=True, last_activity_at__gte=since)
        .exclude(student__in=Course.objects.filter(pk=course_id).values("instructor_id"))
    )
    return [live_entry(session, session.samples.order_by("-offset_seconds", "-id").first()) for session in sessions]


def broadcast(course_id, event):
    layer = get_channel_layer()
    if layer is not None:
        async_to_sync(layer.group_send)(course_group(course_id), {"type": "live.event", "event": event})
