import os

from django.contrib.auth import get_user_model, password_validation
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand


class Command(BaseCommand):
    help = (
        "Create the first administrator from DJANGO_SUPERUSER_USERNAME, DJANGO_SUPERUSER_EMAIL and "
        "DJANGO_SUPERUSER_PASSWORD, for hosts without a shell. Does nothing when they are unset or the "
        "account already exists, and never changes an existing password."
    )

    def handle(self, *args, **options):
        username = os.getenv("DJANGO_SUPERUSER_USERNAME", "").strip()
        email = os.getenv("DJANGO_SUPERUSER_EMAIL", "").strip()
        password = os.getenv("DJANGO_SUPERUSER_PASSWORD", "")
        if not (username and email and password):
            return
        User = get_user_model()
        if User.objects.filter(username=username).exists():
            self.stdout.write("Administrator already exists; nothing changed. You can now delete DJANGO_SUPERUSER_PASSWORD.")
            return
        user = User(username=username, email=email)
        try:
            password_validation.validate_password(password, user=user)
        except ValidationError as error:
            # Report the problem but never stop the server from starting because of it.
            self.stderr.write("Administrator not created. DJANGO_SUPERUSER_PASSWORD is too weak: " + " ".join(error.messages))
            return
        User.objects.create_superuser(username=username, email=email, password=password)
        self.stdout.write(self.style.SUCCESS(f"Administrator {username} created. Delete DJANGO_SUPERUSER_PASSWORD from the host now."))
