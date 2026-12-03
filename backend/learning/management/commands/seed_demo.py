import os

from accounts.models import Profile
from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand
from django.db import transaction

from learning.models import Course, Enrollment, Lesson

User = get_user_model()

# Local demo accounts only. Override the password with QENILO_DEMO_PASSWORD; never run this on a public server.
DEFAULT_PASSWORD = "qenilo-demo-account-2026"

NOTES = """Normalisation organises the tables in a relational database so that each fact is stored once.

First normal form (1NF): every column holds a single, atomic value and each row is unique.
Second normal form (2NF): the table is in 1NF and every non-key column depends on the whole primary key.
Third normal form (3NF): the table is in 2NF and no non-key column depends on another non-key column.

Why it matters: without normalisation, the same data is repeated in many rows. Updating one copy and forgetting another causes update anomalies; deleting a row can remove facts you still need (deletion anomalies); and some facts cannot be added until unrelated data exists (insertion anomalies)."""

SIMPLE = """Think of normalisation as tidying a messy spreadsheet.

1NF: one value per cell.
2NF: every column is about the whole key, not just part of it.
3NF: columns only describe the key — nothing else.

The goal: store each fact once, so changing it in one place is enough."""


class Command(BaseCommand):
    help = "Create a demo instructor, a demo student and a sample course for local testing."

    @transaction.atomic
    def handle(self, *args, **options):
        password = os.getenv("QENILO_DEMO_PASSWORD", DEFAULT_PASSWORD)
        teacher = self.account("demo-instructor", "instructor@demo.qenilo.local", Profile.Role.INSTRUCTOR, password)
        student = self.account("demo-student", "student@demo.qenilo.local", Profile.Role.STUDENT, password)

        course, created = Course.objects.get_or_create(
            title="Database Systems",
            instructor=teacher,
            defaults={"description": "Relational design from first principles: tables, keys and normalisation.", "is_published": True},
        )
        if created:
            lesson = Lesson.objects.create(course=course, title="Normalisation: 1NF to 3NF", position=1, notes=NOTES, simplified_notes=SIMPLE)
            lesson.questions.create(prompt="Which rule does first normal form (1NF) add?", choices=["Every column holds one atomic value", "Every table has a foreign key", "No column depends on another non-key column"], correct_index=0, explanation="1NF is about atomic values and unique rows.", at_seconds=30)
            lesson.questions.create(prompt="A table repeats a customer's address on every order row. What problem can this cause?", choices=["Faster queries", "Update anomalies", "Smaller storage"], correct_index=1, explanation="Changing one copy and missing another leaves the data inconsistent.", at_seconds=120)
            Lesson.objects.create(course=course, title="Keys and relationships", position=2, notes="Primary keys identify rows. Foreign keys link rows across tables.")
        Enrollment.objects.get_or_create(course=course, student=student)
        self.stdout.write(self.style.SUCCESS("Demo data ready: demo-instructor and demo-student (password from QENILO_DEMO_PASSWORD or the default in seed_demo.py)."))

    def account(self, username, email, role, password):
        user, created = User.objects.get_or_create(username=username, defaults={"email": email})
        if created:
            user.set_password(password)
            user.save()
        Profile.objects.update_or_create(user=user, defaults={"role": role})
        return user
