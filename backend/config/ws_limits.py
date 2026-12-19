"""Bound and validate JSON messages before dispatching to socket handlers."""
import asyncio
import json
import time

MAX_SOCKET_MESSAGE_BYTES = 70 * 1024


class BoundedJsonMessages:
    def schedule_token_expiry(self):
        expires_at = self.scope.get("token_expires_at")
        if expires_at is not None:
            async def expire():
                await asyncio.sleep(max(0, expires_at - time.time()))
                await self.close(code=4408)

            self.token_expiry_task = asyncio.create_task(expire())

    def cancel_token_expiry(self):
        task = getattr(self, "token_expiry_task", None)
        if task:
            task.cancel()

    async def receive(self, text_data=None, bytes_data=None, **kwargs):
        if bytes_data is not None or text_data is None:
            await self.close(code=1003)
            return
        if len(text_data.encode("utf-8")) > MAX_SOCKET_MESSAGE_BYTES:
            await self.close(code=1009)
            return
        try:
            content = json.loads(text_data)
        except (ValueError, RecursionError):
            await self.close(code=1007)
            return
        if not isinstance(content, dict):
            await self.close(code=1007)
            return
        await self.receive_json(content, **kwargs)
