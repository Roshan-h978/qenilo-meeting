import os
import secrets

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from accounts.models import Profile
from learning.models import Course, Enrollment, Lesson

User = get_user_model()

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
    help = (
        "Create a demo instructor, a demo student and a sample course for local testing. "
        "The password comes from QENILO_DEMO_PASSWORD, or a random one is generated and printed once."
    )

    def add_arguments(self, parser):
        parser.add_argument("--reset-password", action="store_true", help="Set a new password on existing demo accounts.")

    @transaction.atomic
    def handle(self, *args, **options):
        if not settings.DEBUG:
            raise CommandError("seed_demo creates accounts with a known password, so it only runs with DJANGO_DEBUG=true.")
        password = os.getenv("QENILO_DEMO_PASSWORD") or secrets.token_urlsafe(12)
        generated = not os.getenv("QENILO_DEMO_PASSWORD")

        teacher, teacher_set = self.account("demo-instructor", "instructor@demo.qenilo.local", Profile.Role.INSTRUCTOR, password, options["reset_password"])
        student, student_set = self.account("demo-student", "student@demo.qenilo.local", Profile.Role.STUDENT, password, options["reset_password"])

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

        self.stdout.write(self.style.SUCCESS("Demo data ready: demo-instructor and demo-student."))
        if teacher_set or student_set:
            source = "generated" if generated else "from QENILO_DEMO_PASSWORD"
            self.stdout.write(f"Password ({source}): {password}" if generated else f"Password set {source}.")
        else:
            self.stdout.write("Existing demo passwords were kept. Use --reset-password to set a new one.")

    def account(self, username, email, role, password, reset):
        user, created = User.objects.get_or_create(username=username, defaults={"email": email})
        changed = created or reset
        if changed:
            user.set_password(password)
            user.save()
        Profile.objects.update_or_create(user=user, defaults={"role": role})
        return user, changed
