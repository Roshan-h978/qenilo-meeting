from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncJsonWebsocketConsumer

from learning.live import active_sessions, course_group
from learning.models import Course


class CourseLiveConsumer(AsyncJsonWebsocketConsumer):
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
        await self.accept()
        await self.send_json({"type": "snapshot", "students": await database_sync_to_async(active_sessions)(course_id)})

    async def disconnect(self, close_code):
        if getattr(self, "group_name", None):
            await self.channel_layer.group_discard(self.group_name, self.channel_name)

    async def receive_json(self, content, **kwargs):
        if isinstance(content, dict) and content.get("type") == "refresh":
            course_id = self.scope["url_route"]["kwargs"]["course_id"]
            await self.send_json({"type": "snapshot", "students": await database_sync_to_async(active_sessions)(course_id)})

    async def live_event(self, event):
        await self.send_json(event["event"])

    @database_sync_to_async
    def can_watch(self, course_id, user):
        return Course.objects.filter(pk=course_id).filter(instructor=user).exists() or user.is_superuser
