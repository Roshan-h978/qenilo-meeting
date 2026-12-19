from rest_framework.exceptions import NotFound, PermissionDenied

from config.permissions import is_guest
from learning.models import Course, Enrollment, Lesson, StudySession


def is_instructor(user):
    """Every signed-in account can teach: students may create and run their own courses too.
    Course changes stay limited to each course's own instructor (see can_manage_course)."""
    return bool(user and user.is_authenticated and user.is_active and not is_guest(user))


def can_manage_course(user, course):
    return user.is_superuser or course.instructor_id == user.pk


def is_enrolled(user, course):
    return Enrollment.objects.filter(course=course, student=user).exists()


def require_instructor(user):
    if not is_instructor(user):
        raise PermissionDenied("Sign in to create and teach courses.")


def get_course_for_viewer(user, course_id):
    """A published course, or any course the user manages. Unpublished courses stay hidden from others."""
    course = Course.objects.select_related("instructor").filter(pk=course_id).first()
    if course is None or not (course.is_published or can_manage_course(user, course)):
        raise NotFound("Course not found.")
    return course


def get_managed_course(user, course_id):
    course = get_course_for_viewer(user, course_id)
    if not can_manage_course(user, course):
        raise PermissionDenied("Only the course instructor can change this course.")
    return course


def get_lesson_for_viewer(user, lesson_id):
    """Lessons are visible to the course instructor and to enrolled students of a published course."""
    lesson = Lesson.objects.select_related("course", "course__instructor").filter(pk=lesson_id).first()
    if lesson is None:
        raise NotFound("Lesson not found.")
    if can_manage_course(user, lesson.course):
        return lesson
    if lesson.course.is_published and is_enrolled(user, lesson.course):
        return lesson
    raise NotFound("Lesson not found.")


def get_managed_lesson(user, lesson_id):
    lesson = get_lesson_for_viewer(user, lesson_id)
    if not can_manage_course(user, lesson.course):
        raise PermissionDenied("Only the course instructor can change this lesson.")
    return lesson


def get_own_session(user, session_id, active=False):
    session = StudySession.objects.select_related("student", "lesson", "lesson__course").filter(pk=session_id, student=user).first()
    if session is None:
        raise NotFound("Study session not found.")
    if active and not session.is_active:
        raise PermissionDenied("This study session has already ended.")
    return session
