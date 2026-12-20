"""Per-user request limits for the learning API. Rates live in REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"]."""
from rest_framework.permissions import SAFE_METHODS
from rest_framework.throttling import UserRateThrottle


class WriteRateThrottle(UserRateThrottle):
    """Counts only requests that change data; reading pages is never throttled."""

    def allow_request(self, request, view):
        if request.method in SAFE_METHODS:
            return True
        return super().allow_request(request, view)


class StudyWriteThrottle(WriteRateThrottle):
    """Engagement samples, interventions and check-ins (the browser sends a batch every 5 seconds)."""
    scope = "learning_study"


class SessionStartThrottle(WriteRateThrottle):
    scope = "learning_session_start"


class ContentWriteThrottle(WriteRateThrottle):
    """Creating or changing courses, lessons and questions."""
    scope = "learning_content"


class UploadThrottle(WriteRateThrottle):
    scope = "learning_upload"


class DataExportThrottle(UserRateThrottle):
    """Exporting or deleting all of a student's data."""
    scope = "learning_data"


class CourseAIThrottle(WriteRateThrottle):
    """Limit paid course-generation requests per account."""
    scope = "course_ai"
