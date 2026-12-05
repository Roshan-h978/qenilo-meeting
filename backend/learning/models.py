import uuid

from django.conf import settings
from django.core.validators import (
    FileExtensionValidator,
    MaxValueValidator,
    MinValueValidator,
)
from django.db import models


class Course(models.Model):
    title = models.CharField(max_length=120)
    description = models.TextField(blank=True, max_length=2000)
    instructor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="taught_courses")
    is_published = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("-created_at",)

    def __str__(self):
        return self.title


class Enrollment(models.Model):
    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name="enrollments")
    student = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="enrollments")
    enrolled_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=("course", "student"), name="unique_enrollment")]


VIDEO_EXTENSIONS = ["mp4", "webm", "ogg", "mov"]


def lesson_video_path(instance, filename):
    # A random name: the uploader's original file name is never stored or exposed.
    extension = filename.rsplit(".", 1)[-1].lower() if "." in filename else "mp4"
    if extension not in VIDEO_EXTENSIONS:
        extension = "mp4"
    return f"lesson-videos/{uuid.uuid4().hex}.{extension}"


class Lesson(models.Model):
    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name="lessons")
    title = models.CharField(max_length=120)
    position = models.PositiveIntegerField(default=0, validators=[MaxValueValidator(10000)])
    video_file = models.FileField(
        upload_to=lesson_video_path,
        blank=True,
        validators=[FileExtensionValidator(VIDEO_EXTENSIONS)],
    )
    video_url = models.URLField(blank=True, max_length=500)
    notes = models.TextField(blank=True, max_length=20000)
    simplified_notes = models.TextField(blank=True, max_length=10000)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("position", "id")

    def __str__(self):
        return self.title


class CheckpointQuestion(models.Model):
    lesson = models.ForeignKey(Lesson, on_delete=models.CASCADE, related_name="questions")
    prompt = models.CharField(max_length=300)
    choices = models.JSONField(default=list)
    correct_index = models.PositiveSmallIntegerField()
    explanation = models.CharField(max_length=600, blank=True)
    # Optional point in the video the question covers; the engine prefers questions near the current time.
    at_seconds = models.PositiveIntegerField(null=True, blank=True, validators=[MaxValueValidator(12 * 60 * 60)])

    class Meta:
        ordering = ("at_seconds", "id")


class EngagementState(models.TextChoices):
    ENGAGED = "engaged", "Engaged"
    PARTIAL = "partially_engaged", "Partially engaged"
    DISENGAGED = "disengaged", "Disengaged"
    NO_FACE = "face_not_visible", "Face not visible"
    AWAY = "tab_away", "Away from the lesson tab"
    CAMERA_OFF = "camera_off", "Camera off"


class StudySession(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    lesson = models.ForeignKey(Lesson, on_delete=models.CASCADE, related_name="sessions")
    student = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="study_sessions")
    camera_used = models.BooleanField(default=False)
    consent_given = models.BooleanField(default=False)
    detector = models.CharField(max_length=40, blank=True)
    calibration = models.JSONField(default=dict, blank=True)
    started_at = models.DateTimeField(auto_now_add=True)
    last_activity_at = models.DateTimeField(auto_now_add=True)
    ended_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("-started_at",)

    @property
    def is_active(self):
        return self.ended_at is None


class EngagementSample(models.Model):
    session = models.ForeignKey(StudySession, on_delete=models.CASCADE, related_name="samples")
    offset_seconds = models.FloatField(validators=[MinValueValidator(0)])
    video_seconds = models.FloatField(validators=[MinValueValidator(0)])
    state = models.CharField(max_length=20, choices=EngagementState.choices)
    score = models.FloatField(null=True, blank=True, validators=[MinValueValidator(0), MaxValueValidator(1)])

    class Meta:
        ordering = ("offset_seconds", "id")
        indexes = [models.Index(fields=("session", "offset_seconds"))]


class Intervention(models.Model):
    class Kind(models.TextChoices):
        CHECKPOINT = "checkpoint", "Checkpoint question"
        SIMPLIFY = "simplify", "Simpler explanation"
        REWIND = "rewind", "Rewind offer"
        BREAK = "break", "Break reminder"

    class Outcome(models.TextChoices):
        PENDING = "pending", "Pending"
        ACCEPTED = "accepted", "Accepted"
        DISMISSED = "dismissed", "Dismissed"
        CORRECT = "answered_correct", "Answered correctly"
        INCORRECT = "answered_incorrect", "Answered incorrectly"

    session = models.ForeignKey(StudySession, on_delete=models.CASCADE, related_name="interventions")
    kind = models.CharField(max_length=20, choices=Kind.choices)
    trigger_state = models.CharField(max_length=20, choices=EngagementState.choices)
    video_seconds = models.FloatField(validators=[MinValueValidator(0)])
    question = models.ForeignKey(CheckpointQuestion, on_delete=models.SET_NULL, null=True, blank=True)
    outcome = models.CharField(max_length=20, choices=Outcome.choices, default=Outcome.PENDING)
    triggered_at = models.DateTimeField(auto_now_add=True)
    resolved_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("triggered_at", "id")


class SelfReport(models.Model):
    session = models.ForeignKey(StudySession, on_delete=models.CASCADE, related_name="self_reports")
    video_seconds = models.FloatField(validators=[MinValueValidator(0)])
    focus_rating = models.PositiveSmallIntegerField(validators=[MinValueValidator(1), MaxValueValidator(5)])
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("created_at", "id")


class Assignment(models.Model):
    """Work a teacher sets for a course, optionally tied to one lesson and a due date."""
    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name="assignments")
    lesson = models.ForeignKey(Lesson, on_delete=models.SET_NULL, null=True, blank=True, related_name="assignments")
    title = models.CharField(max_length=120)
    instructions = models.TextField(max_length=5000)
    due_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("due_at", "-created_at")

    def __str__(self):
        return self.title


class Submission(models.Model):
    assignment = models.ForeignKey(Assignment, on_delete=models.CASCADE, related_name="submissions")
    student = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="submissions")
    text = models.TextField(max_length=10000)
    link = models.URLField(blank=True, max_length=500)
    submitted_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    feedback = models.TextField(blank=True, max_length=5000)
    grade = models.PositiveSmallIntegerField(null=True, blank=True, validators=[MaxValueValidator(100)])
    reviewed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("-updated_at",)
        constraints = [models.UniqueConstraint(fields=("assignment", "student"), name="unique_submission")]


class HelpRequest(models.Model):
    """A student's question to the teacher about a lesson, optionally at a point in the video."""
    lesson = models.ForeignKey(Lesson, on_delete=models.CASCADE, related_name="help_requests")
    student = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="help_requests")
    message = models.TextField(max_length=2000)
    video_seconds = models.FloatField(null=True, blank=True, validators=[MinValueValidator(0)])
    created_at = models.DateTimeField(auto_now_add=True)
    reply = models.TextField(blank=True, max_length=4000)
    replied_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("-created_at",)


class TeacherAlert(models.Model):
    """Something a teacher should know about: a student who needs help, a weak part of a lesson,
    new or late work, or a student's question. Shown in the teacher's inbox."""

    class Kind(models.TextChoices):
        NEEDS_HELP = "needs_help", "Student needs help"
        LESSON_DROP = "lesson_drop", "Lesson loses attention"
        SUBMISSION = "submission", "New submission"
        QUESTION = "question", "Student question"

    teacher = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="teacher_alerts")
    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name="alerts")
    lesson = models.ForeignKey(Lesson, on_delete=models.CASCADE, null=True, blank=True, related_name="alerts")
    student = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, null=True, blank=True, related_name="+")
    kind = models.CharField(max_length=20, choices=Kind.choices)
    title = models.CharField(max_length=200)
    detail = models.CharField(max_length=600, blank=True)
    target = models.JSONField(default=dict, blank=True)
    # Stops the same event from raising the same alert twice (for example one drop point per lesson).
    dedupe_key = models.CharField(max_length=120)
    created_at = models.DateTimeField(auto_now_add=True)
    read_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("-created_at",)
        constraints = [models.UniqueConstraint(fields=("teacher", "dedupe_key"), name="unique_teacher_alert")]
        indexes = [models.Index(fields=("teacher", "read_at"))]
