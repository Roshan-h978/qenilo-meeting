"""Live class view: pushes each student's latest engagement state to the course instructor."""
from datetime import timedelta
import logging
from types import SimpleNamespace

from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django.utils import timezone
from django.db.models import OuterRef, Subquery

from learning.models import Course, EngagementSample, StudySession

ACTIVE_WINDOW = timedelta(minutes=2)
logger = logging.getLogger(__name__)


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
    latest = EngagementSample.objects.filter(session_id=OuterRef("pk")).order_by("-offset_seconds", "-id")
    sessions = (
        StudySession.objects.select_related("student", "lesson")
        .filter(lesson__course_id=course_id, ended_at__isnull=True, last_activity_at__gte=since)
        .exclude(student__in=Course.objects.filter(pk=course_id).values("instructor_id"))
        .annotate(latest_state=Subquery(latest.values("state")[:1]),
                  latest_score=Subquery(latest.values("score")[:1]),
                  latest_seconds=Subquery(latest.values("video_seconds")[:1]))
    )
    return [live_entry(session, SimpleNamespace(state=session.latest_state, score=session.latest_score,
                                               video_seconds=session.latest_seconds) if session.latest_state is not None else None)
            for session in sessions]


def broadcast(course_id, event):
    try:
        layer = get_channel_layer()
        if layer is not None:
            async_to_sync(layer.group_send)(course_group(course_id), {"type": "live.event", "event": event})
    except Exception:
        # A live dashboard outage must not turn a successful study write into a failed request.
        logger.exception("Could not broadcast live engagement for course %s", course_id)
