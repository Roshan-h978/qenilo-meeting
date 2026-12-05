import math
from urllib.parse import urlencode

from django.conf import settings
from django.core import signing
from rest_framework import serializers

from learning.models import (
    CheckpointQuestion,
    Course,
    EngagementState,
    Intervention,
    Lesson,
)

MAX_VIDEO_BYTES = 500 * 1024 * 1024
MAX_SAMPLES_PER_BATCH = 120
MAX_CHOICES = 6


# ---------- Output ----------

def course_data(course, *, enrolled=None, lesson_count=None, student_count=None):
    data = {
        "id": course.pk,
        "title": course.title,
        "description": course.description,
        "isPublished": course.is_published,
        "instructor": {"id": course.instructor_id, "username": course.instructor.username},
        "createdAt": course.created_at.isoformat(),
    }
    if enrolled is not None:
        data["enrolled"] = enrolled
    if lesson_count is not None:
        data["lessonCount"] = lesson_count
    if student_count is not None:
        data["studentCount"] = student_count
    return data


VIDEO_LINK_SALT = "qenilo.lesson-video"
VIDEO_LINK_MAX_AGE = 6 * 60 * 60


def signed_video_link(lesson, user):
    """A <video> element cannot send a bearer token, so uploaded videos are served through a link
    signed for one user and one lesson that expires after six hours."""
    signature = signing.dumps({"lesson": lesson.pk, "user": user.pk}, salt=VIDEO_LINK_SALT, compress=True)
    return f"/api/learning/lessons/{lesson.pk}/video/?{urlencode({'sig': signature})}"


def read_video_link(signature, lesson_id):
    """Returns the user id a video link was signed for, or None when it is forged, altered or expired."""
    try:
        data = signing.loads(signature, salt=VIDEO_LINK_SALT, max_age=VIDEO_LINK_MAX_AGE)
    except signing.BadSignature:
        return None
    return data.get("user") if data.get("lesson") == lesson_id else None


def lesson_video_source(lesson, user):
    if lesson.video_file:
        return signed_video_link(lesson, user)
    return lesson.video_url or None


def question_data(question, *, include_answer):
    data = {"id": question.pk, "prompt": question.prompt, "choices": question.choices, "atSeconds": question.at_seconds}
    if include_answer:
        data.update({"correctIndex": question.correct_index, "explanation": question.explanation})
    return data


def lesson_summary(lesson):
    return {
        "id": lesson.pk,
        "title": lesson.title,
        "position": lesson.position,
        "hasVideo": bool(lesson.video_file or lesson.video_url),
        "questionCount": getattr(lesson, "question_count", None),
    }


def lesson_data(lesson, *, include_answers, user):
    return {
        "id": lesson.pk,
        "courseId": lesson.course_id,
        "courseTitle": lesson.course.title,
        "title": lesson.title,
        "position": lesson.position,
        "videoSource": lesson_video_source(lesson, user),
        "videoUrl": lesson.video_url if include_answers else None,
        "hasUploadedVideo": bool(lesson.video_file),
        "notes": lesson.notes,
        "simplifiedNotes": lesson.simplified_notes,
        "questions": [question_data(q, include_answer=include_answers) for q in lesson.questions.all()],
    }


def intervention_data(intervention):
    return {
        "id": intervention.pk,
        "kind": intervention.kind,
        "triggerState": intervention.trigger_state,
        "videoSeconds": intervention.video_seconds,
        "questionId": intervention.question_id,
        "outcome": intervention.outcome,
        "triggeredAt": intervention.triggered_at.isoformat(),
    }


# ---------- Input ----------

def looks_like_video(upload):
    """Checks the file's first bytes, so a renamed file of another type is rejected."""
    position = upload.tell()
    header = upload.read(12)
    upload.seek(position)
    return (
        header[4:8] in {b"ftyp", b"moov", b"mdat", b"wide", b"free", b"skip"}  # MP4 / MOV (ISO base media)
        or header.startswith(b"\x1aE\xdf\xa3")  # WebM (Matroska)
        or header.startswith(b"OggS")  # Ogg
    )


class CourseInputSerializer(serializers.ModelSerializer):
    title = serializers.CharField(max_length=120, trim_whitespace=True)

    class Meta:
        model = Course
        fields = ("title", "description", "is_published")


def uploaded_video_bytes(user, exclude_lesson=None):
    """Total size of the videos this teacher has uploaded, skipping a lesson whose video is being replaced."""
    lessons = Lesson.objects.filter(course__instructor=user).exclude(video_file="")
    if exclude_lesson is not None:
        lessons = lessons.exclude(pk=exclude_lesson.pk)
    total = 0
    for lesson in lessons.only("video_file"):
        try:
            total += lesson.video_file.size
        except (OSError, ValueError):
            continue  # A missing file takes no space.
    return total


class LessonInputSerializer(serializers.ModelSerializer):
    title = serializers.CharField(max_length=120, trim_whitespace=True)
    remove_video = serializers.BooleanField(required=False, default=False, write_only=True)

    class Meta:
        model = Lesson
        fields = ("title", "position", "video_file", "video_url", "notes", "simplified_notes", "remove_video")

    def validate_video_file(self, value):
        if not value:
            return value
        if value.size > MAX_VIDEO_BYTES:
            raise serializers.ValidationError("Videos must be 500 MB or smaller.")
        if not looks_like_video(value):
            raise serializers.ValidationError("This file is not a valid MP4, WebM, OGG or MOV video.")
        user = self.context.get("user")
        if user is not None and not user.is_superuser:
            used = uploaded_video_bytes(user, exclude_lesson=self.instance)
            if used + value.size > settings.LEARNING_VIDEO_QUOTA_BYTES:
                limit_mb = settings.LEARNING_VIDEO_QUOTA_BYTES // (1024 * 1024)
                raise serializers.ValidationError(f"You have used your {limit_mb} MB of video storage. Remove an old video or link an https video instead.")
        return value

    def validate_video_url(self, value):
        if value and not value.lower().startswith("https://"):
            raise serializers.ValidationError("Use an https:// link to a video file.")
        return value


class QuestionInputSerializer(serializers.ModelSerializer):
    prompt = serializers.CharField(max_length=300, trim_whitespace=True)
    choices = serializers.ListField(
        child=serializers.CharField(max_length=200, trim_whitespace=True),
        min_length=2,
        max_length=MAX_CHOICES,
    )

    class Meta:
        model = CheckpointQuestion
        fields = ("prompt", "choices", "correct_index", "explanation", "at_seconds")

    def validate(self, attrs):
        choices = attrs.get("choices", getattr(self.instance, "choices", []))
        correct = attrs.get("correct_index", getattr(self.instance, "correct_index", None))
        if correct is None or correct >= len(choices):
            raise serializers.ValidationError({"correct_index": "Choose which answer is correct."})
        return attrs


class StartSessionSerializer(serializers.Serializer):
    lesson = serializers.IntegerField(min_value=1)
    camera_used = serializers.BooleanField()
    consent_given = serializers.BooleanField()
    detector = serializers.CharField(max_length=40, required=False, allow_blank=True, default="")

    def validate(self, attrs):
        if attrs["camera_used"] and not attrs["consent_given"]:
            raise serializers.ValidationError("Consent is required before the camera is used.")
        return attrs


class CalibrationSerializer(serializers.Serializer):
    baseline = serializers.DictField(child=serializers.FloatField(allow_null=True))
    detector = serializers.CharField(max_length=40, required=False, allow_blank=True)

    def validate_baseline(self, value):
        if len(value) > 20 or any(len(key) > 40 for key in value):
            raise serializers.ValidationError("The calibration baseline is too large.")
        if any(item is not None and not math.isfinite(item) for item in value.values()):
            raise serializers.ValidationError("Calibration values must be finite numbers.")
        return value


def finite(value):
    if not math.isfinite(value):
        raise serializers.ValidationError("Must be a finite number.")
    return value


class SampleSerializer(serializers.Serializer):
    offset = serializers.FloatField(min_value=0, max_value=60 * 60 * 12, validators=[finite])
    video = serializers.FloatField(min_value=0, max_value=60 * 60 * 12, validators=[finite])
    state = serializers.ChoiceField(choices=EngagementState.choices)
    score = serializers.FloatField(min_value=0, max_value=1, allow_null=True, required=False, validators=[finite])


class SampleBatchSerializer(serializers.Serializer):
    samples = SampleSerializer(many=True, allow_empty=False, max_length=MAX_SAMPLES_PER_BATCH)


class InterventionCreateSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=Intervention.Kind.choices)
    trigger_state = serializers.ChoiceField(choices=EngagementState.choices)
    video_seconds = serializers.FloatField(min_value=0, validators=[finite])
    question = serializers.IntegerField(min_value=1, required=False, allow_null=True)


class InterventionResolveSerializer(serializers.Serializer):
    outcome = serializers.ChoiceField(choices=(Intervention.Outcome.ACCEPTED, Intervention.Outcome.DISMISSED))


class AnswerSerializer(serializers.Serializer):
    choice = serializers.IntegerField(min_value=0, max_value=MAX_CHOICES - 1)


class SelfReportSerializer(serializers.Serializer):
    video_seconds = serializers.FloatField(min_value=0, validators=[finite])
    focus_rating = serializers.IntegerField(min_value=1, max_value=5)
