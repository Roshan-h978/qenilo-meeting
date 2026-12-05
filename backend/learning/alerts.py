"""Rules that tell a teacher when something in their course needs attention.

Alerts are raised as events happen (a study session ends, work is submitted, a question is asked) and
land in the teacher's inbox. Each alert has a dedupe key so the same event never raises it twice.
"""
from collections import Counter

from django.core.cache import cache
from django.db import IntegrityError, transaction
from django.db.models import Avg

from learning import analytics
from learning.models import Intervention, StudySession, TeacherAlert

# A finished lesson counts as "needs help" when any of these holds.
MIN_MEASURED_SECONDS = 60
LOW_ATTENTION = 0.5
LOW_SELF_REPORT = 2
MIN_WRONG_ANSWERS = 2
# A part of a lesson is flagged once enough students studied it and attention there falls well below the rest.
MIN_STUDENTS_FOR_DROP = 3
DROP_ATTENTION = 0.5
DROP_MARGIN = 0.15
# Re-reading a whole lesson's samples after every finished session would slow busy courses down.
DROP_CHECK_INTERVAL_SECONDS = 5 * 60


def raise_alert(*, teacher, course, kind, title, dedupe_key, detail="", lesson=None, student=None, target=None):
    """Creates the alert unless the teacher already has one with this key. Returns it, or None."""
    if student is not None and student.pk == teacher.pk:
        return None  # Teachers previewing their own course don't alert themselves.
    try:
        with transaction.atomic():
            return TeacherAlert.objects.create(
                teacher=teacher, course=course, lesson=lesson, student=student, kind=kind,
                title=title[:200], detail=detail[:600], target=target or {}, dedupe_key=dedupe_key[:120],
            )
    except IntegrityError:
        return None


def _clock(seconds):
    total = int(seconds or 0)
    return f"{total // 60}:{total % 60:02d}"


def needs_help_reasons(session):
    """Plain-language reasons a finished study session suggests the student is struggling."""
    reasons = []
    counter = Counter(session.samples.values_list("state", flat=True))
    measured = sum(count for state, count in counter.items() if state != "camera_off")
    attention = analytics.attention_index(counter)
    if measured >= MIN_MEASURED_SECONDS and attention is not None and attention < LOW_ATTENTION:
        reasons.append(f"focused only {round(attention * 100)}% of the time")
    answers = Counter(session.interventions.filter(kind=Intervention.Kind.CHECKPOINT).values_list("outcome", flat=True))
    wrong, right = answers[Intervention.Outcome.INCORRECT], answers[Intervention.Outcome.CORRECT]
    if wrong >= MIN_WRONG_ANSWERS and wrong > right:
        reasons.append(f"got {wrong} of {wrong + right} checkpoint questions wrong")
    rating = session.self_reports.aggregate(average=Avg("focus_rating"))["average"]
    if rating is not None and rating <= LOW_SELF_REPORT:
        reasons.append(f"rated their own focus {round(rating, 1)} out of 5")
    return reasons


def check_finished_session(session):
    """Called when a student finishes a lesson: flags the student, and the lesson if many students drift."""
    lesson = session.lesson
    course = lesson.course
    teacher = course.instructor
    if session.student_id == teacher.pk:
        return
    reasons = needs_help_reasons(session)
    if reasons:
        raise_alert(
            teacher=teacher, course=course, lesson=lesson, student=session.student,
            kind=TeacherAlert.Kind.NEEDS_HELP,
            title=f"{session.student.username} may need help with “{lesson.title}”",
            detail="They " + ", ".join(reasons) + ".",
            target={"lessonId": lesson.pk, "sessionId": str(session.pk)},
            dedupe_key=f"help:{session.pk}",
        )
    check_lesson_drop(lesson)


def check_lesson_drop(lesson):
    students = (StudySession.objects.filter(lesson=lesson).exclude(student=lesson.course.instructor)
                .values("student").distinct().count())
    if students < MIN_STUDENTS_FOR_DROP:
        return
    if not cache.add(f"lesson-drop-check:{lesson.pk}", 1, DROP_CHECK_INTERVAL_SECONDS):
        return
    report = analytics.lesson_analytics(lesson)
    overall = report["attention"]
    if report["studentCount"] < MIN_STUDENTS_FOR_DROP or overall is None or not report["dropPoints"]:
        return
    worst = report["dropPoints"][0]
    if worst["attention"] >= DROP_ATTENTION or overall - worst["attention"] < DROP_MARGIN:
        return
    start = worst["start"]
    raise_alert(
        teacher=lesson.course.instructor, course=lesson.course, lesson=lesson,
        kind=TeacherAlert.Kind.LESSON_DROP,
        title=f"Students lose focus in “{lesson.title}” around {_clock(start)}",
        detail=(f"Attention falls to {round(worst['attention'] * 100)}% at {_clock(start)}–{_clock(start + analytics.BUCKET_SECONDS)}, "
                f"against {round(overall * 100)}% for the whole lesson. Consider re-recording, shortening or adding a question there."),
        target={"lessonId": lesson.pk, "videoSeconds": start},
        dedupe_key=f"drop:{lesson.pk}:{start}",
    )


def submission_alert(submission, resubmitted=False):
    assignment = submission.assignment
    late = assignment.due_at is not None and submission.updated_at > assignment.due_at
    verb = "resubmitted" if resubmitted else "submitted"
    raise_alert(
        teacher=assignment.course.instructor, course=assignment.course, lesson=assignment.lesson,
        student=submission.student, kind=TeacherAlert.Kind.SUBMISSION,
        title=f"{submission.student.username} {verb} “{assignment.title}”" + (" late" if late else ""),
        detail=submission.text[:300],
        target={"assignmentId": assignment.pk, "courseId": assignment.course_id},
        dedupe_key=f"submission:{submission.pk}:{int(submission.updated_at.timestamp())}",
    )


def question_alert(help_request):
    lesson = help_request.lesson
    at = f" at {_clock(help_request.video_seconds)}" if help_request.video_seconds is not None else ""
    raise_alert(
        teacher=lesson.course.instructor, course=lesson.course, lesson=lesson, student=help_request.student,
        kind=TeacherAlert.Kind.QUESTION,
        title=f"{help_request.student.username} asked about “{lesson.title}”{at}",
        detail=help_request.message[:300],
        target={"lessonId": lesson.pk, "questionId": help_request.pk},
        dedupe_key=f"question:{help_request.pk}",
    )
