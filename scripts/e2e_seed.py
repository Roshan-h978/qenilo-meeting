"""Seed only the isolated browser-test database."""
import django

django.setup()

from django.contrib.auth import get_user_model  # noqa: E402
from learning.models import Course, Enrollment, Lesson  # noqa: E402

User = get_user_model()
password = "Local-browser-test-password-480!"
host = User.objects.create_user(username="e2e_host", password=password)
student = User.objects.create_user(username="e2e_student", password=password)
course = Course.objects.create(title="Browser test course", instructor=host, is_published=True)
Lesson.objects.create(course=course, title="Browser test lesson", notes="Test lesson notes.")
Enrollment.objects.create(course=course, student=student)
