"""Isolated browser-test settings. Never use a deployed database."""
import os
from pathlib import Path

from .test_settings import *  # noqa: F403

test_db = Path(os.environ["QENILO_E2E_DB"]).resolve()
if not test_db.parent.is_dir() or not test_db.name.endswith(".sqlite3"):
    raise RuntimeError("QENILO_E2E_DB must point to a temporary SQLite file.")

DATABASES = {"default": {"ENGINE": "django.db.backends.sqlite3", "NAME": str(test_db)}}
ALLOWED_HOSTS = ["127.0.0.1", "localhost"]
FRONTEND_ORIGINS = ["http://127.0.0.1:15174", "http://localhost:15174"]
# Browser tests must never request production relay credentials.
STUN_SERVER_URLS = ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"]
TURN_URLS = []
TURN_SHARED_SECRET = ""
CLOUDFLARE_TURN_KEY_ID = ""
CLOUDFLARE_TURN_API_TOKEN = ""
