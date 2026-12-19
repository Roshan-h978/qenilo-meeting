import time

from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncJsonWebsocketConsumer
from django.contrib.auth import get_user_model

from config.ws_limits import BoundedJsonMessages
from config.permissions import is_guest
from learning.live import active_sessions, course_group
from learning.models import Course

REFRESH_INTERVAL_SECONDS = 5


class CourseLiveConsumer(BoundedJsonMessages, AsyncJsonWebsocketConsumer):
    """Read-only stream of student engagement states for the instructor of one course."""

    async def connect(self):
        user = self.scope.get("user")
        if not user or not user.is_authenticated:
            await self.close(code=4401)
            return
        course_id = self.scope["url_route"]["kwargs"]["course_id"]
        if not await self.can_watch(course_id, user):
            await self.close(code=4403)
            return
        self.group_name = course_group(course_id)
        await self.channel_layer.group_add(self.group_name, self.channel_name)
        await self.accept(subprotocol=self.scope.get("accepted_subprotocol"))
        self.schedule_token_expiry()
        await self.send_json({"type": "snapshot", "students": await database_sync_to_async(active_sessions)(course_id)})

    async def disconnect(self, close_code):
        self.cancel_token_expiry()
        if getattr(self, "group_name", None):
            await self.channel_layer.group_discard(self.group_name, self.channel_name)

    async def receive_json(self, content, **kwargs):
        if not await self.still_authorized():
            await self.close(code=4403)
            return
        # The only accepted message is an occasional manual refresh; anything else is ignored.
        if not isinstance(content, dict) or content.get("type") != "refresh":
            return
        now = time.monotonic()
        if now - getattr(self, "last_refresh", 0) < REFRESH_INTERVAL_SECONDS:
            return
        self.last_refresh = now
        course_id = self.scope["url_route"]["kwargs"]["course_id"]
        await self.send_json({"type": "snapshot", "students": await database_sync_to_async(active_sessions)(course_id)})

    async def live_event(self, event):
        if not await self.still_authorized():
            await self.close(code=4403)
            return
        await self.send_json(event["event"])

    async def still_authorized(self):
        now = time.monotonic()
        if now - getattr(self, "last_auth_check", 0) < 1:
            return True
        course_id = self.scope["url_route"]["kwargs"]["course_id"]
        if not await self.can_watch(course_id, self.scope["user"]):
            return False
        self.last_auth_check = now
        return True

    @database_sync_to_async
    def can_watch(self, course_id, user):
        current = get_user_model().objects.filter(pk=user.pk, is_active=True).first()
        return bool(current) and not is_guest(current) and (
            current.is_superuser or Course.objects.filter(pk=course_id, instructor_id=user.pk).exists()
        )
