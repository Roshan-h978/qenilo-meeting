from django.contrib import admin

from learning.models import (
    CheckpointQuestion,
    Course,
    Enrollment,
    Intervention,
    Lesson,
    SelfReport,
    StudySession,
)


class LessonInline(admin.TabularInline):
    model = Lesson
    extra = 0
    fields = ("position", "title", "video_url", "video_file")


class QuestionInline(admin.TabularInline):
    model = CheckpointQuestion
    extra = 0


@admin.register(Course)
class CourseAdmin(admin.ModelAdmin):
    list_display = ("title", "instructor", "is_published", "created_at")
    list_filter = ("is_published",)
    search_fields = ("title", "instructor__username")
    inlines = [LessonInline]


@admin.register(Lesson)
class LessonAdmin(admin.ModelAdmin):
    list_display = ("title", "course", "position")
    search_fields = ("title", "course__title")
    inlines = [QuestionInline]


@admin.register(Enrollment)
class EnrollmentAdmin(admin.ModelAdmin):
    list_display = ("student", "course", "enrolled_at")
    search_fields = ("student__username", "course__title")


@admin.register(StudySession)
class StudySessionAdmin(admin.ModelAdmin):
    list_display = ("student", "lesson", "camera_used", "started_at", "ended_at")
    list_filter = ("camera_used",)
    readonly_fields = ("calibration",)


@admin.register(Intervention)
class InterventionAdmin(admin.ModelAdmin):
    list_display = ("session", "kind", "trigger_state", "outcome", "triggered_at")
    list_filter = ("kind", "outcome")


admin.site.register(SelfReport)
