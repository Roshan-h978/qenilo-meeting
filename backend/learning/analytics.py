"""Engagement summaries for students (focus summary) and instructors (lesson and course analytics).

Each engagement sample covers one second of study time, so counts of samples are seconds.
"""
from collections import Counter, defaultdict
from datetime import timedelta

from django.db.models import Avg, Count
from django.utils import timezone

from learning.models import (
    Course,
    EngagementSample,
    Enrollment,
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
        "measuredSeconds": sum(count for state, count in counter.items() if state != EngagementState.CAMERA_OFF),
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


PROGRESS_DAYS = 30


def _session_counters(sessions):
    """State counts per session, counted in the database rather than by loading every sample."""
    counters = defaultdict(Counter)
    rows = EngagementSample.objects.filter(session__in=sessions).values("session_id", "state").annotate(seconds=Count("id"))
    for row in rows:
        counters[row["session_id"]][row["state"]] += row["seconds"]
    return counters


def _study_streak(dates, today):
    """Days in a row, ending today or yesterday, with at least one finished lesson."""
    days = set(dates)
    day = today if today in days else today - timedelta(days=1)
    streak = 0
    while day in days:
        streak += 1
        day -= timedelta(days=1)
    return streak


def learner_progress(user):
    sessions = list(StudySession.objects.select_related("lesson", "lesson__course").filter(student=user, ended_at__isnull=False))
    counters = _session_counters(sessions)
    total = Counter()
    for counter in counters.values():
        total.update(counter)

    today = timezone.localdate()
    first_day = today - timedelta(days=PROGRESS_DAYS - 1)
    daily = {first_day + timedelta(days=offset): Counter() for offset in range(PROGRESS_DAYS)}
    courses = {}
    session_dates = []
    for session in sessions:
        day = timezone.localdate(session.ended_at)
        session_dates.append(day)
        counter = counters.get(session.pk, Counter())
        if day in daily:
            daily[day].update(counter)
        course = session.lesson.course
        entry = courses.setdefault(course.pk, {"id": course.pk, "title": course.title, "sessions": 0, "lessons": set(), "counter": Counter(), "lastStudiedAt": session.ended_at})
        entry["sessions"] += 1
        entry["lessons"].add(session.lesson_id)
        entry["counter"].update(counter)
        entry["lastStudiedAt"] = max(entry["lastStudiedAt"], session.ended_at)

    def window_attention(start, end):
        counter = Counter()
        for day, day_counter in daily.items():
            if start <= day <= end:
                counter.update(day_counter)
        return attention_index(counter)

    this_week = window_attention(today - timedelta(days=6), today)
    last_week = window_attention(today - timedelta(days=13), today - timedelta(days=7))
    interventions = list(Intervention.objects.filter(session__in=sessions).values_list("kind", "outcome"))
    outcomes = Counter(outcome for _, outcome in interventions)
    reports = SelfReport.objects.filter(session__in=sessions).aggregate(average=Avg("focus_rating"), count=Count("id"))
    return {
        "sessionCount": len(sessions),
        "lessonCount": len({session.lesson_id for session in sessions}),
        "courseCount": len(courses),
        "enrolledCourses": Enrollment.objects.filter(student=user).count(),
        "studySeconds": sum(total.values()),
        "attention": attention_index(total),
        "states": state_shares(total),
        "cameraSessions": sum(1 for session in sessions if session.camera_used),
        "streakDays": _study_streak(session_dates, today),
        "attentionThisWeek": this_week,
        "attentionLastWeek": last_week,
        "daily": [
            {"date": day.isoformat(), "studySeconds": sum(counter.values()), "attention": attention_index(counter)}
            for day, counter in sorted(daily.items())
        ],
        "courses": sorted((
            {
                "id": entry["id"], "title": entry["title"], "sessions": entry["sessions"], "lessons": len(entry["lessons"]),
                "studySeconds": sum(entry["counter"].values()), "attention": attention_index(entry["counter"]),
                "lastStudiedAt": entry["lastStudiedAt"].isoformat(),
            } for entry in courses.values()
        ), key=lambda item: item["lastStudiedAt"], reverse=True),
        "checkpoints": {"correct": outcomes.get(Intervention.Outcome.CORRECT, 0), "incorrect": outcomes.get(Intervention.Outcome.INCORRECT, 0)},
        "interventions": {"total": len(interventions), "byKind": intervention_breakdown(interventions)},
        "selfReport": {"average": round(reports["average"], 2) if reports["average"] else None, "count": reports["count"]},
    }


def teaching_progress(user):
    courses = list(Course.objects.filter(instructor=user).annotate(student_count=Count("enrollments", distinct=True), lesson_count=Count("lessons", distinct=True)))
    if not courses:
        return {"courseCount": 0, "publishedCount": 0, "lessonCount": 0, "studentCount": 0, "sessionCount": 0, "studySeconds": 0, "attention": None, "courses": [], "weakestLessons": []}
    # The instructor's own previews are not student data.
    sessions = list(StudySession.objects.select_related("lesson").filter(lesson__course__in=courses).exclude(student=user))
    counters = _session_counters(sessions)
    by_course = defaultdict(Counter)
    by_lesson = defaultdict(Counter)
    lesson_titles = {}
    for session in sessions:
        counter = counters.get(session.pk, Counter())
        by_course[session.lesson.course_id].update(counter)
        by_lesson[session.lesson_id].update(counter)
        lesson_titles[session.lesson_id] = (session.lesson.title, session.lesson.course_id)
    total = Counter()
    for counter in by_course.values():
        total.update(counter)
    course_titles = {course.pk: course.title for course in courses}
    weakest = sorted(
        (
            {"id": lesson_id, "title": lesson_titles[lesson_id][0], "courseTitle": course_titles[lesson_titles[lesson_id][1]],
             "attention": attention_index(counter), "studySeconds": sum(counter.values())}
            for lesson_id, counter in by_lesson.items()
            if attention_index(counter) is not None and sum(counter.values()) >= 30
        ),
        key=lambda item: item["attention"],
    )[:5]
    return {
        "courseCount": len(courses),
        "publishedCount": sum(1 for course in courses if course.is_published),
        "lessonCount": sum(course.lesson_count for course in courses),
        "studentCount": Enrollment.objects.filter(course__in=courses).values("student").distinct().count(),
        "sessionCount": len(sessions),
        "studySeconds": sum(total.values()),
        "attention": attention_index(total),
        "courses": [
            {"id": course.pk, "title": course.title, "isPublished": course.is_published, "students": course.student_count,
             "lessons": course.lesson_count, "studySeconds": sum(by_course[course.pk].values()), "attention": attention_index(by_course[course.pk])}
            for course in courses
        ],
        "weakestLessons": weakest,
    }
