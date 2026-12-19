import json
import time
from datetime import timedelta

from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncJsonWebsocketConsumer
from django.core.cache import cache
from django.utils import timezone

from config.ws_limits import BoundedJsonMessages
from meetings.models import MeetingRoom, RoomMembership

# Someone counts as in the call while they sent a heartbeat this recently.
PRESENCE_SECONDS = 90

SIGNAL_TYPES = {"offer", "answer", "ice_candidate"}
MAX_SIGNAL_BYTES = 64 * 1024
MESSAGE_WINDOW_SECONDS = 10
MAX_ROOM_MESSAGES_PER_WINDOW = 20
# Each join trickles a few dozen network candidates per person already in the call.
MAX_SIGNAL_MESSAGES_PER_WINDOW = 300
MAX_HEARTBEATS_PER_WINDOW = 10
MESSAGE_RATE_WINDOW_SECONDS = 10
MAX_STATE_MESSAGES_PER_WINDOW = 30
MAX_HOST_ACTIONS_PER_WINDOW = 20
REACTIONS = {"👍", "❤️", "😂", "😮", "👏", "🎉"}
HOST_ACTIONS = {"mute", "mute_all", "stop_video", "remove", "lower_hand", "lower_all_hands", "lock_room", "lock_mics", "lock_cameras", "end_meeting"}


class RoomSignalingConsumer(BoundedJsonMessages, AsyncJsonWebsocketConsumer):
    async def connect(self):
        user = self.scope.get("user")
        if not user or not user.is_authenticated:
            await self.close(code=4401)
            return

        membership = await self.get_active_membership(self.scope["url_route"]["kwargs"]["code"], user.pk)
        if membership is None:
            await self.close(code=4403)
            return

        self.user_id = user.pk
        self.username = user.username
        self.room_id = membership["id"]
        self.room_code = membership["code"]
        self.host_id = membership["hostId"]
        self.room_group_name = f"room_{self.room_id.hex}"
        self.user_group_name = f"user_{self.user_id}"
        await self.channel_layer.group_add(self.room_group_name, self.channel_name)
        await self.channel_layer.group_add(self.user_group_name, self.channel_name)
        await self.accept(subprotocol=self.scope.get("accepted_subprotocol"))
        self.schedule_token_expiry()
        await self.send_json({
            "type": "ready",
            "roomCode": self.room_code,
            "userId": self.user_id,
            "hostId": self.host_id,
            "room": membership["room"],
            "participants": [person for person in membership["participants"] if person["userId"] != self.user_id],
        })
        await self.channel_layer.group_send(self.room_group_name, {
            "type": "room.event",
            "event": {"type": "peer_joined", "userId": self.user_id, "username": self.username},
        })

    async def disconnect(self, close_code):
        self.cancel_token_expiry()
        room_group = getattr(self, "room_group_name", None)
        user_group = getattr(self, "user_group_name", None)
        if room_group:
            await self.channel_layer.group_send(room_group, {
                "type": "room.event",
                "event": {"type": "peer_disconnected", "userId": self.user_id, "username": self.username},
            })
            await self.channel_layer.group_discard(room_group, self.channel_name)
            await self.mark_gone()
        if user_group:
            await self.channel_layer.group_discard(user_group, self.channel_name)

    async def receive_json(self, content, **kwargs):
        if not await self.connection_authorized():
            await self.close(code=4403)
            return
        if not isinstance(content, dict):
            await self.send_error("Send a JSON object with a signaling type, recipient, and payload.")
            return

        signal_type = content.get("type")
        if not isinstance(signal_type, str):
            await self.send_error("A message type is required.")
            return
        if signal_type == "heartbeat":
            if not await self.allow_message("heartbeat", MAX_HEARTBEATS_PER_WINDOW):
                await self.send_error("Too many presence updates. Please wait a moment.")
                return
            await self.touch_membership()
            await self.send_json({"type": "heartbeat_ack"})
            return

        if signal_type == "chat":
            if not await self.allow_message("chat", MAX_ROOM_MESSAGES_PER_WINDOW):
                await self.send_error("You are sending messages too quickly. Please wait a moment.")
                return
            text = content.get("text")
            if not isinstance(text, str) or not text.strip() or len(text.strip()) > 1000:
                await self.send_error("Chat messages must contain 1 to 1000 characters.")
                return
            await self.channel_layer.group_send(self.room_group_name, {
                "type": "room.event",
                "event": {
                    "type": "chat_message",
                    "userId": self.user_id,
                    "username": self.username,
                    "text": text.strip(),
                    "sentAt": timezone.now().isoformat(),
                },
            })
            return

        if signal_type == "state":
            await self.handle_state(content)
            return

        if signal_type == "reaction":
            if not await self.allow_message("state", MAX_STATE_MESSAGES_PER_WINDOW):
                return
            emoji = content.get("emoji")
            if not isinstance(emoji, str) or emoji not in REACTIONS:
                await self.send_error("Choose one of the available reactions.")
                return
            await self.broadcast({"type": "reaction", "userId": self.user_id, "username": self.username, "emoji": emoji})
            return

        if signal_type == "host_action":
            await self.handle_host_action(content)
            return

        target_user_id = content.get("targetUserId")
        payload = content.get("payload")
        if signal_type not in SIGNAL_TYPES:
            await self.send_error("Supported signaling types are offer, answer, and ice_candidate.")
            return
        if not await self.allow_message("signal", MAX_SIGNAL_MESSAGES_PER_WINDOW):
            await self.send_error("Too many connection updates. Please wait a moment.")
            return
        if not isinstance(target_user_id, int) or isinstance(target_user_id, bool) or target_user_id == self.user_id:
            await self.send_error("Choose another active room participant as the recipient.")
            return
        if not isinstance(payload, dict):
            await self.send_error("The signaling payload must be a JSON object.")
            return
        try:
            payload_size = len(json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8"))
        except (TypeError, ValueError, RecursionError):
            await self.send_error("The signaling payload is not valid JSON data.")
            return
        if payload_size > MAX_SIGNAL_BYTES:
            await self.send_error("The signaling payload is too large.")
            return
        if not await self.is_active_member(target_user_id):
            await self.send_error("That user is not an active member of this room.")
            return

        await self.channel_layer.group_send(f"user_{target_user_id}", {
            "type": "signal.message",
            "room_id": self.room_id.hex,
            "target_user_id": target_user_id,
            "sender_user_id": self.user_id,
            "signal_type": signal_type,
            "payload": payload,
        })

    async def broadcast(self, event):
        await self.channel_layer.group_send(self.room_group_name, {"type": "room.event", "event": event})

    async def handle_state(self, content):
        """A participant's own mic, camera, hand and screen-share state, relayed to everyone else."""
        if not await self.allow_message("state", MAX_STATE_MESSAGES_PER_WINDOW):
            return
        state = {}
        for key in ("micOn", "cameraOn", "handRaised", "sharing"):
            if isinstance(content.get(key), bool):
                state[key] = content[key]
        for key in ("screenStreamId", "cameraStreamId"):
            stream_id = content.get(key)
            if isinstance(stream_id, str) and len(stream_id) <= 100:
                state[key] = stream_id
            elif stream_id is None and key in content:
                state[key] = None
        if self.user_id != self.host_id and (state.get("micOn") or state.get("cameraOn")):
            room = await self.room_state()
            if state.get("micOn") and room["micsLocked"]:
                # Locked microphones: report the mic as off and tell the sender to turn it off.
                state["micOn"] = False
                await self.send_json({"type": "host_command", "action": "mute", "reason": "locked"})
            if state.get("cameraOn") and room["camerasLocked"]:
                state["cameraOn"] = False
                await self.send_json({"type": "host_command", "action": "stop_video", "reason": "locked"})
        await self.broadcast({"type": "peer_state", "userId": self.user_id, **state})

    async def handle_host_action(self, content):
        if self.user_id != self.host_id:
            await self.send_error("Only the host can use meeting controls.")
            return
        if not await self.allow_message("host", MAX_HOST_ACTIONS_PER_WINDOW):
            await self.send_error("Too many host actions. Please wait a moment.")
            return
        action = content.get("action")
        if not isinstance(action, str) or action not in HOST_ACTIONS:
            await self.send_error("That host control is not supported.")
            return
        target = content.get("targetUserId")
        if action in {"mute", "stop_video", "remove", "lower_hand"}:
            if not isinstance(target, int) or isinstance(target, bool) or target == self.user_id or not await self.is_active_member(target):
                await self.send_error("Choose a participant who is in this meeting.")
                return
            if action == "remove":
                await self.remove_member(target)
            await self.channel_layer.group_send(f"user_{target}", {
                "type": "host.command", "room_id": self.room_id.hex, "target_user_id": target, "action": action,
            })
            if action == "remove":
                await self.broadcast({"type": "peer_disconnected", "userId": target, "removed": True})
            return
        if action in {"lock_room", "lock_mics", "lock_cameras"}:
            enabled = content.get("enabled")
            if not isinstance(enabled, bool):
                await self.send_error("Say whether to turn the lock on or off.")
                return
            field = {"lock_room": "is_locked", "lock_mics": "mics_locked", "lock_cameras": "cameras_locked"}[action]
            room = await self.set_room_flag(field, enabled)
            await self.broadcast({"type": "room_state", **room})
            if enabled and action == "lock_mics":
                await self.broadcast({"type": "host_command", "action": "mute", "everyone": True})
            if enabled and action == "lock_cameras":
                await self.broadcast({"type": "host_command", "action": "stop_video", "everyone": True})
            return
        if action == "mute_all":
            await self.broadcast({"type": "host_command", "action": "mute", "everyone": True})
        elif action == "lower_all_hands":
            await self.broadcast({"type": "host_command", "action": "lower_hand", "everyone": True})
        elif action == "end_meeting":
            await self.end_meeting()
            # Tell everyone, then close every connection to the room on the server side, so nobody can keep
            # sending chat or signals into a meeting that has ended.
            await self.channel_layer.group_send(self.room_group_name, {"type": "room.closed"})

    async def host_command(self, event):
        if event["room_id"] != self.room_id.hex or event["target_user_id"] != self.user_id:
            return
        await self.send_json({"type": "host_command", "action": event["action"]})
        if event["action"] == "remove":
            await self.close(code=4410)

    async def room_closed(self, event):
        await self.send_json({"type": "meeting_ended"})
        await self.close(code=4403)

    async def room_event(self, event):
        if not await self.connection_authorized():
            await self.close(code=4403)
            return
        message = event["event"]
        if message.get("type") in {"peer_joined", "peer_disconnected", "peer_state"} and message.get("userId") == self.user_id:
            return
        # Room-wide host commands never apply to the host who sent them.
        if message.get("type") == "host_command" and self.user_id == self.host_id:
            return
        await self.send_json(event["event"])

    async def signal_message(self, event):
        if not await self.connection_authorized():
            await self.close(code=4403)
            return
        if event["room_id"] != self.room_id.hex or event["target_user_id"] != self.user_id:
            return
        await self.send_json({
            "type": event["signal_type"],
            "fromUserId": event["sender_user_id"],
            "payload": event["payload"],
        })

    async def send_error(self, detail):
        await self.send_json({"type": "error", "detail": detail})

    async def connection_authorized(self):
        now = time.monotonic()
        if now - getattr(self, "last_auth_check", 0) < 1:
            return True
        if not await self.membership_active():
            return False
        self.last_auth_check = now
        return True

    @database_sync_to_async
    def membership_active(self):
        return RoomMembership.objects.filter(
            room_id=self.room_id, user_id=self.user_id, user__is_active=True,
            room__is_active=True, left_at__isnull=True, removed_at__isnull=True,
        ).exists()

    @database_sync_to_async
    def allow_message(self, category, limit):
        window = int(time.time() // MESSAGE_RATE_WINDOW_SECONDS)
        key = f"room-rate:{self.room_id.hex}:{self.user_id}:{category}:{window}"
        if cache.add(key, 1, timeout=MESSAGE_RATE_WINDOW_SECONDS + 1):
            return True
        return cache.incr(key) <= limit

    @database_sync_to_async
    def get_active_membership(self, code, user_id):
        membership = RoomMembership.objects.select_related("room").filter(
            room__code=code.upper(), room__is_active=True, user_id=user_id, left_at__isnull=True,
        ).first()
        if membership is None or membership.removed_at is not None:
            return None
        membership.last_seen = timezone.now()
        membership.save(update_fields=("last_seen",))
        active_since = timezone.now() - timedelta(seconds=PRESENCE_SECONDS)
        participants = membership.room.memberships.select_related("user").filter(
            left_at__isnull=True,
            removed_at__isnull=True,
            last_seen__gte=active_since,
        )
        room = membership.room
        return {
            "id": membership.room_id,
            "code": room.code,
            "hostId": room.host_id,
            "room": {"isLocked": room.is_locked, "micsLocked": room.mics_locked, "camerasLocked": room.cameras_locked},
            "participants": [
                {"userId": person.user_id, "username": person.user.username, "isHost": person.user_id == membership.room.host_id}
                for person in participants
            ],
        }

    @database_sync_to_async
    def is_active_member(self, user_id):
        return RoomMembership.objects.filter(
            room_id=self.room_id, user_id=user_id, left_at__isnull=True, removed_at__isnull=True, room__is_active=True,
        ).exists()

    @database_sync_to_async
    def room_state(self):
        room = MeetingRoom.objects.only("is_locked", "mics_locked", "cameras_locked").get(pk=self.room_id)
        return {"isLocked": room.is_locked, "micsLocked": room.mics_locked, "camerasLocked": room.cameras_locked}

    @database_sync_to_async
    def set_room_flag(self, field, enabled):
        MeetingRoom.objects.filter(pk=self.room_id).update(**{field: enabled})
        room = MeetingRoom.objects.get(pk=self.room_id)
        return {"isLocked": room.is_locked, "micsLocked": room.mics_locked, "camerasLocked": room.cameras_locked}

    @database_sync_to_async
    def remove_member(self, user_id):
        now = timezone.now()
        RoomMembership.objects.filter(room_id=self.room_id, user_id=user_id).update(left_at=now, removed_at=now)

    @database_sync_to_async
    def end_meeting(self):
        now = timezone.now()
        MeetingRoom.objects.filter(pk=self.room_id).update(is_active=False, ended_at=now)
        RoomMembership.objects.filter(room_id=self.room_id, left_at__isnull=True).update(left_at=now)

    @database_sync_to_async
    def mark_gone(self):
        """A closed connection stops counting as present at once, so people who join next don't try to
        connect to someone who already left. Another open tab of the same person refreshes it within seconds."""
        RoomMembership.objects.filter(room_id=self.room_id, user_id=self.user_id, left_at__isnull=True).update(
            last_seen=timezone.now() - timedelta(seconds=PRESENCE_SECONDS + 1)
        )

    @database_sync_to_async
    def touch_membership(self):
        RoomMembership.objects.filter(
            room_id=self.room_id, user_id=self.user_id, left_at__isnull=True, room__is_active=True,
        ).update(last_seen=timezone.now())
