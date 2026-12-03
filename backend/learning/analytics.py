"""Engagement summaries for students (focus summary) and instructors (lesson and course analytics).

Each engagement sample covers one second of study time, so counts of samples are seconds.
"""
from collections import Counter, defaultdict

from django.db.models import Avg, Count

from learning.models import (
    EngagementSample,
    EngagementState,
    Intervention,
    SelfReport,
    StudySession,
)

STATES = [choice for choice, _ in EngagementState.choices]
ATTENTIVE_WEIGHT = {
    EngagementState.ENGAGED: 1.0,
    EngagementState.PARTIAL: 0.5,
}
BUCKET_SECONDS = 10
MIN_BUCKET_SAMPLES = 5


def attention_index(counter):
    """Share of measured time spent attentive: engaged counts fully, partially engaged counts half."""
    measured = sum(count for state, count in counter.items() if state != EngagementState.CAMERA_OFF)
    if not measured:
        return None
    attentive = sum(ATTENTIVE_WEIGHT.get(state, 0) * count for state, count in counter.items())
    return round(attentive / measured, 3)


def state_shares(counter):
    total = sum(counter.values())
    return {state: round(counter.get(state, 0) / total, 3) if total else 0 for state in STATES}


def intervention_breakdown(interventions):
    breakdown = defaultdict(Counter)
    for kind, outcome in interventions:
        breakdown[kind][outcome] += 1
    return {kind: dict(outcomes) for kind, outcomes in breakdown.items()}


def timeline(samples, bucket_seconds=BUCKET_SECONDS, key="video_seconds"):
    buckets = defaultdict(Counter)
    for sample in samples:
        buckets[int(sample[key] // bucket_seconds) * bucket_seconds][sample["state"]] += 1
    return [
        {"start": start, "seconds": sum(counter.values()), "attention": attention_index(counter), "states": state_shares(counter)}
        for start, counter in sorted(buckets.items())
    ]


def session_summary(session):
    samples = list(session.samples.values("offset_seconds", "video_seconds", "state"))
    counter = Counter(sample["state"] for sample in samples)
    interventions = list(session.interventions.values_list("kind", "outcome"))
    reports = session.self_reports.aggregate(average=Avg("focus_rating"), count=Count("id"))
    return {
        "sessionId": str(session.pk),
        "lessonId": session.lesson_id,
        "lessonTitle": session.lesson.title,
        "cameraUsed": session.camera_used,
        "startedAt": session.started_at.isoformat(),
        "endedAt": session.ended_at.isoformat() if session.ended_at else None,
        "studySeconds": len(samples),
        "attention": attention_index(counter),
        "states": state_shares(counter),
        "timeline": timeline(samples, bucket_seconds=30, key="offset_seconds"),
        "interventions": {"total": len(interventions), "byKind": intervention_breakdown(interventions)},
        "selfReport": {"average": round(reports["average"], 2) if reports["average"] else None, "count": reports["count"]},
    }


def lesson_analytics(lesson):
    sessions = StudySession.objects.filter(lesson=lesson).exclude(student=lesson.course.instructor)
    samples = list(EngagementSample.objects.filter(session__in=sessions).values("session__student_id", "video_seconds", "state"))
    counter = Counter(sample["state"] for sample in samples)
    buckets = timeline(samples)
    overall = attention_index(counter)
    # Drop points: the least attentive parts of the video that fall below the lesson's own average, worst first.
    below_average = [
        bucket for bucket in buckets
        if bucket["seconds"] >= MIN_BUCKET_SAMPLES and bucket["attention"] is not None and overall is not None and bucket["attention"] < overall
    ]
    drop_points = sorted(below_average, key=lambda bucket: (bucket["attention"], bucket["start"]))[:3]

    per_student = defaultdict(Counter)
    for sample in samples:
        per_student[sample["session__student_id"]][sample["state"]] += 1
    students = []
    for row in sessions.values("student_id", "student__username").annotate(session_count=Count("id")).order_by("student__username"):
        student_counter = per_student.get(row["student_id"], Counter())
        students.append({
            "id": row["student_id"],
            "username": row["student__username"],
            "sessions": row["session_count"],
            "studySeconds": sum(student_counter.values()),
            "attention": attention_index(student_counter),
        })

    interventions = list(Intervention.objects.filter(session__in=sessions).values_list("kind", "outcome"))
    reports = SelfReport.objects.filter(session__in=sessions).aggregate(average=Avg("focus_rating"), count=Count("id"))
    return {
        "lessonId": lesson.pk,
        "lessonTitle": lesson.title,
        "sessionCount": sessions.count(),
        "studentCount": len(students),
        "studySeconds": len(samples),
        "attention": overall,
        "states": state_shares(counter),
        "timeline": buckets,
        "dropPoints": [{"start": bucket["start"], "attention": bucket["attention"]} for bucket in drop_points],
        "interventions": {"total": len(interventions), "byKind": intervention_breakdown(interventions)},
        "selfReport": {"average": round(reports["average"], 2) if reports["average"] else None, "count": reports["count"]},
        "students": students,
    }


def course_analytics(course):
    lessons = []
    for lesson in course.lessons.all():
        sessions = StudySession.objects.filter(lesson=lesson).exclude(student=course.instructor)
        counter = Counter(EngagementSample.objects.filter(session__in=sessions).values_list("state", flat=True))
        lessons.append({
            "id": lesson.pk,
            "title": lesson.title,
            "sessionCount": sessions.count(),
            "studySeconds": sum(counter.values()),
            "attention": attention_index(counter),
            "interventions": Intervention.objects.filter(session__in=sessions).count(),
        })
    return {"courseId": course.pk, "courseTitle": course.title, "studentCount": course.enrollments.count(), "lessons": lessons}
