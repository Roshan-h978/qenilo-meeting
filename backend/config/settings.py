import os
from datetime import timedelta
from pathlib import Path

import dj_database_url
from django.core.exceptions import ImproperlyConfigured
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")
# Local development: `neon env pull` / `neon checkout` write the Neon branch's DATABASE_URL to the
# repository's .env.local. It is read only for values backend/.env and the environment do not set.
load_dotenv(BASE_DIR.parent / ".env.local")

def env_flag(name, default="false"):
    return os.getenv(name, default).strip().lower() in {"1", "true", "yes"}


def env_list(name, default=""):
    return [item.strip() for item in os.getenv(name, default).split(",") if item.strip()]


DEBUG = env_flag("DJANGO_DEBUG")
SECRET_KEY = os.getenv("DJANGO_SECRET_KEY", "development-only-change-before-deploy")
GOOGLE_OAUTH_CLIENT_ID = os.getenv("GOOGLE_OAUTH_CLIENT_ID", "").strip()
GROQ_API_KEY = os.getenv("GROQ_API_KEY", "").strip()
GROQ_MODEL = os.getenv("GROQ_MODEL", "openai/gpt-oss-120b").strip() or "openai/gpt-oss-120b"
STUN_SERVER_URLS = [url.strip() for url in os.getenv("STUN_SERVER_URLS", "stun:stun.l.google.com:19302,stun:stun.cloudflare.com:3478").split(",") if url.strip()]
TURN_URLS = [url.strip() for url in os.getenv("TURN_URLS", "").split(",") if url.strip()]
TURN_SHARED_SECRET = os.getenv("TURN_SHARED_SECRET", "").strip()
TURN_CREDENTIAL_TTL_SECONDS = max(300, int(os.getenv("TURN_CREDENTIAL_TTL_SECONDS", "3600")))
CLOUDFLARE_TURN_KEY_ID = os.getenv("CLOUDFLARE_TURN_KEY_ID", "").strip()
CLOUDFLARE_TURN_API_TOKEN = os.getenv("CLOUDFLARE_TURN_API_TOKEN", "").strip()
if not DEBUG and (SECRET_KEY == "development-only-change-before-deploy" or len(SECRET_KEY) < 40):
    # 40+ characters: Render's generateValue gives a 44-character random key (256 bits).
    raise ImproperlyConfigured("Set a random DJANGO_SECRET_KEY of at least 40 characters before running with DJANGO_DEBUG=false.")
if not DEBUG and os.getenv("JWT_SIGNING_KEY") and len(os.environ["JWT_SIGNING_KEY"]) < 40:
    raise ImproperlyConfigured("JWT_SIGNING_KEY must contain at least 40 random characters in production.")

ALLOWED_HOSTS = env_list("DJANGO_ALLOWED_HOSTS", "127.0.0.1,localhost")
# Render sets this automatically to the service's own onrender.com host name.
if os.getenv("RENDER_EXTERNAL_HOSTNAME"):
    ALLOWED_HOSTS.append(os.environ["RENDER_EXTERNAL_HOSTNAME"])

# Browser origins of the React app (for example https://qenilo.vercel.app). Used for CORS and to
# check the Origin header of WebSocket connections, which cross from the app's domain to the API's.
FRONTEND_ORIGINS = env_list("FRONTEND_ORIGINS", "http://localhost:5174,http://127.0.0.1:5174")

INSTALLED_APPS = [
    "daphne",
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "rest_framework",
    "rest_framework_simplejwt.token_blacklist",
    "channels",
    "corsheaders",
    "api",
    "accounts",
    "meetings",
    "learning",
]

MIDDLEWARE = [
    "config.health.HealthCheckMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "corsheaders.middleware.CorsMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "accounts.audit.AuditEventMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"
ASGI_APPLICATION = "config.asgi.application"
WSGI_APPLICATION = "config.wsgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

DATABASE_URL = os.getenv("DATABASE_URL")
if not DEBUG and not DATABASE_URL:
    raise ImproperlyConfigured("Set DATABASE_URL before running with DJANGO_DEBUG=false.")
# Neon's pooled endpoint ("-pooler" in the host) runs PgBouncer in transaction mode, so server-side cursors
# are off. Django still keeps its client connection to PgBouncer open for a minute: opening a new TLS
# connection to Neon for every request added a full network round trip (or several) to each API call.
DATABASE_POOLED = bool(DATABASE_URL) and "-pooler." in DATABASE_URL
DATABASES = {
    "default": {
        **dj_database_url.parse(
            DATABASE_URL,
            conn_max_age=60 if DATABASE_POOLED else 600,
            conn_health_checks=True,
            ssl_require=env_flag("DATABASE_SSL_REQUIRE"),
        ),
        "DISABLE_SERVER_SIDE_CURSORS": DATABASE_POOLED,
    } if DATABASE_URL else {
        "ENGINE": "django.db.backends.sqlite3",
        "NAME": BASE_DIR / "db.sqlite3",
    }
}

REDIS_URL = os.getenv("REDIS_URL")
if not DEBUG and not REDIS_URL:
    raise ImproperlyConfigured("Set REDIS_URL before running Channels with DJANGO_DEBUG=false.")
CHANNEL_LAYERS = {
    "default": {
        "BACKEND": "channels_redis.core.RedisChannelLayer",
        "CONFIG": {"hosts": [REDIS_URL]},
    } if REDIS_URL else {
        "BACKEND": "channels.layers.InMemoryChannelLayer",
    }
}

CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.redis.RedisCache",
        "LOCATION": REDIS_URL,
    } if REDIS_URL else {
        "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
        "LOCATION": "qenilo-local-security-cache",
    }
}

# The app calls the API through its own domain (a Vercel rewrite in production, the Vite proxy in
# development), so the browser never needs cross-site cookies. CORS only lists the app's origins.
CORS_ALLOWED_ORIGINS = FRONTEND_ORIGINS
CORS_ALLOW_CREDENTIALS = False
# Only Django admin uses cookies and CSRF; the API uses JWT bearer tokens.
CSRF_TRUSTED_ORIGINS = env_list("CSRF_TRUSTED_ORIGINS")
ADMIN_URL = os.getenv("DJANGO_ADMIN_URL", "admin/").strip("/") + "/"

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": ["rest_framework_simplejwt.authentication.JWTAuthentication"],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated", "config.permissions.GuestLimits"],
    "DEFAULT_PARSER_CLASSES": ["rest_framework.parsers.JSONParser"],
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_THROTTLE_CLASSES": ["rest_framework.throttling.ScopedRateThrottle"],
    # How many trusted proxies sit in front of Django (Render: 1; Vercel rewrite then Render: 2).
    # 0 uses the direct connection address and never trusts X-Forwarded-For.
    "NUM_PROXIES": int(os.getenv("NUM_PROXIES", "0")),
    "DEFAULT_THROTTLE_RATES": {
        "course_ai": os.getenv("COURSE_AI_RATE", "5/hour"),
        "auth_login": os.getenv("AUTH_LOGIN_RATE", "5/min"),
        "auth_refresh": os.getenv("AUTH_REFRESH_RATE", "60/min"),
        "auth_register": os.getenv("AUTH_REGISTER_RATE", "5/hour"),
        "auth_google": os.getenv("AUTH_GOOGLE_RATE", "10/min"),
        "auth_guest": os.getenv("AUTH_GUEST_RATE", "60/hour"),
        "learning_study": os.getenv("LEARNING_STUDY_RATE", "120/min"),
        "learning_session_start": os.getenv("LEARNING_SESSION_START_RATE", "30/min"),
        "learning_content": os.getenv("LEARNING_CONTENT_RATE", "120/min"),
        "learning_upload": os.getenv("LEARNING_UPLOAD_RATE", "30/hour"),
        "learning_data": os.getenv("LEARNING_DATA_RATE", "10/hour"),
        "rooms_create": os.getenv("ROOMS_CREATE_RATE", "30/hour"),
        "rooms_lookup": os.getenv("ROOMS_LOOKUP_RATE", "60/min"),
    },
}

SIMPLE_JWT = {
    "ACCESS_TOKEN_LIFETIME": timedelta(minutes=int(os.getenv("JWT_ACCESS_MINUTES", "10"))),
    "REFRESH_TOKEN_LIFETIME": timedelta(days=int(os.getenv("JWT_REFRESH_DAYS", "7"))),
    "ROTATE_REFRESH_TOKENS": True,
    "BLACKLIST_AFTER_ROTATION": True,
    "UPDATE_LAST_LOGIN": True,
    "ALGORITHM": "HS256",
    # A separate key means rotating it signs everyone out without touching Django's other signatures.
    "SIGNING_KEY": os.getenv("JWT_SIGNING_KEY") or SECRET_KEY,
    "AUTH_HEADER_TYPES": ("Bearer",),
    "LEEWAY": 10,
}

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator", "OPTIONS": {"min_length": 12}},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

PASSWORD_HASHERS = [
    "django.contrib.auth.hashers.Argon2PasswordHasher",
    "django.contrib.auth.hashers.PBKDF2PasswordHasher",
    "django.contrib.auth.hashers.PBKDF2SHA1PasswordHasher",
    "django.contrib.auth.hashers.BCryptSHA256PasswordHasher",
    "django.contrib.auth.hashers.ScryptPasswordHasher",
]

SESSION_COOKIE_SAMESITE = "Lax"
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_AGE = 60 * 60 * 8
CSRF_COOKIE_SAMESITE = "Lax"
SESSION_COOKIE_SECURE = not DEBUG
CSRF_COOKIE_SECURE = not DEBUG
SECURE_SSL_REDIRECT = not DEBUG
SECURE_HSTS_SECONDS = 31536000 if not DEBUG else 0
SECURE_HSTS_INCLUDE_SUBDOMAINS = not DEBUG
SECURE_HSTS_PRELOAD = not DEBUG
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "same-origin"
SECURE_CROSS_ORIGIN_OPENER_POLICY = "same-origin"
X_FRAME_OPTIONS = "DENY"
if env_flag("DJANGO_TRUST_X_FORWARDED_PROTO") or os.getenv("RENDER"):
    # Enable only when the app is behind a trusted proxy that overwrites this header.
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")

LANGUAGE_CODE = "en-us"
TIME_ZONE = os.getenv("DJANGO_TIME_ZONE", "Asia/Kathmandu")
USE_I18N = True
USE_TZ = True
STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
STORAGES = {
    "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
    "staticfiles": {"BACKEND": "whitenoise.storage.CompressedManifestStaticFilesStorage" if not DEBUG else "django.contrib.staticfiles.storage.StaticFilesStorage"},
}
MEDIA_URL = "/media/"
MEDIA_ROOT = Path(os.getenv("DJANGO_MEDIA_ROOT", BASE_DIR / "media"))
# Lesson uploads are streamed to a temporary file instead of being held in memory.
FILE_UPLOAD_MAX_MEMORY_SIZE = 5 * 1024 * 1024
DATA_UPLOAD_MAX_MEMORY_SIZE = 10 * 1024 * 1024
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {"console": {"class": "logging.StreamHandler"}},
    "root": {"handlers": ["console"], "level": os.getenv("DJANGO_LOG_LEVEL", "INFO")},
    # Never log request bodies or headers: they can contain passwords and tokens.
    "loggers": {"django.security": {"handlers": ["console"], "level": "WARNING", "propagate": False}},
}

# Total size of uploaded lesson videos per teacher. Anyone can teach, so this keeps one account from
# filling the server's disk. Administrators are not limited.
LEARNING_VIDEO_QUOTA_BYTES = int(os.getenv("LEARNING_VIDEO_QUOTA_MB", "2048")) * 1024 * 1024
