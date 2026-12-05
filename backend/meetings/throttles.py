"""Per-user limits for meeting rooms. Rates live in REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"]."""
from rest_framework.throttling import UserRateThrottle


class RoomCreateThrottle(UserRateThrottle):
    """Creating rooms: stops one account from filling the database with meetings."""
    scope = "rooms_create"


class RoomLookupThrottle(UserRateThrottle):
    """Previewing or joining by code: makes guessing other people's invite codes impractical."""
    scope = "rooms_lookup"
