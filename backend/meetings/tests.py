import base64
import hashlib
import hmac
import json
from unittest.mock import patch

from asgiref.sync import async_to_sync
from channels.testing import WebsocketCommunicator
from django.contrib.auth import get_user_model
from django.test import TestCase, TransactionTestCase, override_settings
from django.utils import timezone

from config.asgi import application
from config.testing import app_client, socket_headers, socket_subprotocols
from meetings.models import MeetingRoom, RoomMembership

User = get_user_model()


class MeetingRoomApiTests(TestCase):
    def setUp(self):
        self.host = User.objects.create_user(username="host", password="host-test-password")
        self.guest = User.objects.create_user(username="guest", password="guest-test-password")
        self.host_client = app_client(self.host)

    @staticmethod
    def post(client, path, data):
        return client.post(path, data=json.dumps(data), content_type="application/json")

    def create_room(self):
        return self.post(self.host_client, "/api/rooms/", {"title": "Project kickoff"})

    def test_create_room_generates_invite_code_and_host_membership(self):
        response = self.create_room()

        self.assertEqual(response.status_code, 201)
        room = MeetingRoom.objects.get(code=response.json()["code"])
        self.assertEqual(room.title, "Project kickoff")
        self.assertEqual(room.host, self.host)
        self.assertTrue(RoomMembership.objects.filter(room=room, user=self.host, left_at__isnull=True).exists())
        self.assertEqual(response.json()["participantCount"], 1)
        self.assertEqual(len(room.code), 12)

    def test_invited_user_can_join_heartbeat_and_leave(self):
        room_response = self.create_room()
        room_code = room_response.json()["code"]
        guest_client = app_client(self.guest)

        joined = self.post(guest_client, f"/api/rooms/{room_code.lower()}/join/", {})
        self.assertEqual(joined.status_code, 200)
        self.assertEqual(joined.json()["participantCount"], 2)
        self.assertTrue(any(person["username"] == "guest" and person["isPresent"] for person in joined.json()["participants"]))

        heartbeat = self.post(guest_client, f"/api/rooms/{room_code}/heartbeat/", {})
        self.assertEqual(heartbeat.status_code, 200)
        left = self.post(guest_client, f"/api/rooms/{room_code}/leave/", {})
        self.assertEqual(left.status_code, 200)
        self.assertEqual(self.host_client.get(f"/api/rooms/{room_code}/").json()["participantCount"], 1)
        self.assertEqual(guest_client.get(f"/api/rooms/{room_code}/").status_code, 403)

    def test_invite_link_preview_shows_title_without_joining(self):
        code = self.create_room().json()["code"]
        preview = app_client(self.guest).get(f"/api/rooms/{code.lower()}/preview/")
        self.assertEqual(preview.status_code, 200)
        self.assertEqual(preview.json()["title"], "Project kickoff")
        self.assertEqual(preview.json()["participantCount"], 1)
        self.assertNotIn("participants", preview.json())
        self.assertFalse(RoomMembership.objects.filter(room__code=code, user=self.guest).exists())
        self.assertEqual(app_client(self.guest).get("/api/rooms/NOSUCHROOM12/preview/").status_code, 404)

    def test_locked_room_admits_only_existing_members_and_removed_people_stay_out(self):
        code = self.create_room().json()["code"]
        room = MeetingRoom.objects.get(code=code)
        guest_client = app_client(self.guest)
        self.assertEqual(self.post(guest_client, f"/api/rooms/{code}/join/", {}).status_code, 200)
        room.is_locked = True
        room.save()
        latecomer = User.objects.create_user(username="latecomer", password="latecomer-password")
        self.assertEqual(self.post(app_client(latecomer), f"/api/rooms/{code}/join/", {}).status_code, 403)
        self.assertEqual(self.post(guest_client, f"/api/rooms/{code}/join/", {}).status_code, 200)

        RoomMembership.objects.filter(room=room, user=self.guest).update(removed_at=timezone.now(), left_at=timezone.now())
        self.assertEqual(self.post(guest_client, f"/api/rooms/{code}/join/", {}).status_code, 403)

        room.is_active = False
        room.save()
        self.assertEqual(self.post(self.host_client, f"/api/rooms/{code}/join/", {}).status_code, 410)

    def test_room_endpoints_require_a_token_and_json(self):
        room = MeetingRoom.objects.create(title="Private room", host=self.host)
        self.assertEqual(app_client().get(f"/api/rooms/{room.code}/").status_code, 401)
        # Plain form posts (what a forged cross-site form would send) are refused.
        self.assertEqual(self.host_client.post("/api/rooms/", {"title": "Form post"}).status_code, 415)

    def test_joining_a_room_twice_does_not_duplicate_membership(self):
        room_code = self.create_room().json()["code"]
        guest_client = app_client(self.guest)

        self.assertEqual(guest_client.post(f"/api/rooms/{room_code}/join/").status_code, 200)
        self.assertEqual(guest_client.post(f"/api/rooms/{room_code}/join/").status_code, 200)
        self.assertEqual(RoomMembership.objects.filter(room__code=room_code, user=self.guest).count(), 1)

    @override_settings(
        STUN_SERVER_URLS=["stun:stun.test:3478"],
        TURN_URLS=["turn:relay.test:3478?transport=udp"],
        TURN_SHARED_SECRET="test-turn-secret",
        TURN_CREDENTIAL_TTL_SECONDS=600,
        CLOUDFLARE_TURN_KEY_ID="",
        CLOUDFLARE_TURN_API_TOKEN="",
    )
    def test_ice_config_issues_short_lived_turn_credentials(self):
        response = self.host_client.get("/api/rooms/ice-config/")

        self.assertEqual(response.status_code, 200)
        config = response.json()
        self.assertTrue(config["turnEnabled"])
        self.assertEqual(config["iceServers"][0]["urls"], ["stun:stun.test:3478"])
        turn = config["iceServers"][1]
        expected_credential = base64.b64encode(hmac.new(
            b"test-turn-secret",
            turn["username"].encode(),
            hashlib.sha1,
        ).digest()).decode()
        self.assertEqual(turn["credential"], expected_credential)
        self.assertEqual(turn["username"].split(":", 1)[1], str(self.host.pk))
        self.assertGreater(config["credentialExpiresAt"], timezone.now().timestamp())
        self.assertIn("no-store", response["Cache-Control"])

    @override_settings(TURN_URLS=[], TURN_SHARED_SECRET="", CLOUDFLARE_TURN_KEY_ID="", CLOUDFLARE_TURN_API_TOKEN="")
    def test_ice_config_works_without_turn_and_returns_stun_fallback(self):
        response = self.host_client.get("/api/rooms/ice-config/")
        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.json()["turnEnabled"])
        self.assertIsNone(response.json()["credentialExpiresAt"])

    @override_settings(
        TURN_URLS=[],
        TURN_SHARED_SECRET="",
        TURN_CREDENTIAL_TTL_SECONDS=600,
        CLOUDFLARE_TURN_KEY_ID="test-key-id",
        CLOUDFLARE_TURN_API_TOKEN="test-api-token",
    )
    @patch("meetings.views.urlopen")
    def test_ice_config_requests_short_lived_cloudflare_relay_credentials(self, mock_urlopen):
        mock_urlopen.return_value.__enter__.return_value.read.return_value = json.dumps({
            "iceServers": [
                {"urls": ["stun:stun.cloudflare.com:3478"]},
                {"urls": ["turn:turn.cloudflare.com:3478?transport=udp"], "username": "temporary-user", "credential": "temporary-password"},
            ],
        }).encode()

        response = self.host_client.get("/api/rooms/ice-config/")

        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()["turnEnabled"])
        self.assertEqual(response.json()["turnProvider"], "cloudflare")
        self.assertEqual(response.json()["iceServers"][1]["username"], "temporary-user")
        self.assertGreater(response.json()["credentialExpiresAt"], timezone.now().timestamp())
        api_request = mock_urlopen.call_args.args[0]
        self.assertEqual(api_request.get_header("Authorization"), "Bearer test-api-token")
        self.assertEqual(json.loads(api_request.data), {"ttl": 600})


class RoomSignalingTests(TransactionTestCase):
    def setUp(self):
        self.host = User.objects.create_user(username="signal-host", password="host-password")
        self.guest = User.objects.create_user(username="signal-guest", password="guest-password")
        self.room = MeetingRoom.objects.create(title="Signaling room", host=self.host)
        now = timezone.now()
        RoomMembership.objects.create(room=self.room, user=self.host, joined_at=now, last_seen=now)
        RoomMembership.objects.create(room=self.room, user=self.guest, joined_at=now, last_seen=now)

    def socket(self, user, origin=b"http://localhost:5174"):
        return WebsocketCommunicator(
            application,
            f"/ws/rooms/{self.room.code}/",
            headers=[(b"origin", origin)] if user is None else socket_headers(user) if origin == b"http://localhost:5174" else [(b"origin", origin)],
            subprotocols=socket_subprotocols(user) if user else None,
        )

    def test_socket_rejects_malformed_messages_and_revoked_membership(self):
        from asgiref.sync import sync_to_async

        async def exercise():
            socket = self.socket(self.guest)
            connected, _ = await socket.connect()
            self.assertTrue(connected)
            await socket.receive_json_from()  # ready
            await sync_to_async(RoomMembership.objects.filter(room=self.room, user=self.guest).update)(
                removed_at=timezone.now()
            )
            await socket.send_json_to({"type": "chat", "text": "after removal"})
            self.assertEqual((await socket.receive_output())["code"], 4403)
            await socket.disconnect()

            malformed = self.socket(self.host)
            connected, _ = await malformed.connect()
            self.assertTrue(connected)
            await malformed.receive_json_from()
            await malformed.send_to(text_data="{broken")
            self.assertEqual((await malformed.receive_output())["code"], 1007)
            await malformed.disconnect()

        async_to_sync(exercise)()

    def test_authenticated_room_members_can_exchange_webrtc_signals(self):
        async def exercise_signaling():
            host = self.socket(self.host)
            guest = self.socket(self.guest)
            try:
                host_connected, subprotocol = await host.connect()
                self.assertTrue(host_connected)
                # The server answers with the protocol name only; the token is never echoed back.
                self.assertEqual(subprotocol, "qenilo.jwt")
                self.assertEqual((await host.receive_json_from())["type"], "ready")

                guest_connected, _ = await guest.connect()
                self.assertTrue(guest_connected)
                guest_ready = await guest.receive_json_from()
                self.assertEqual(guest_ready["type"], "ready")
                self.assertTrue(any(person["userId"] == self.host.pk for person in guest_ready["participants"]))
                joined = await host.receive_json_from()
                self.assertEqual(joined, {"type": "peer_joined", "userId": self.guest.pk, "username": self.guest.username})

                await guest.send_json_to({"type": "heartbeat"})
                self.assertEqual(await guest.receive_json_from(), {"type": "heartbeat_ack"})

                await host.send_json_to({"type": "chat", "text": "Hello from the host"})
                host_message = await host.receive_json_from()
                guest_message = await guest.receive_json_from()
                self.assertEqual(host_message["type"], "chat_message")
                self.assertEqual(guest_message["text"], "Hello from the host")
                self.assertEqual(guest_message["userId"], self.host.pk)

                offer = {"sdp": "v=0\r\n", "type": "offer"}
                await host.send_json_to({"type": "offer", "targetUserId": self.guest.pk, "payload": offer})
                received_offer = await guest.receive_json_from()
                self.assertEqual(received_offer, {"type": "offer", "fromUserId": self.host.pk, "payload": offer})

                answer = {"sdp": "v=0\r\n", "type": "answer"}
                await guest.send_json_to({"type": "answer", "targetUserId": self.host.pk, "payload": answer})
                received_answer = await host.receive_json_from()
                self.assertEqual(received_answer, {"type": "answer", "fromUserId": self.guest.pk, "payload": answer})

                await host.send_json_to({"type": "ice_candidate", "targetUserId": 99999, "payload": {"candidate": "candidate"}})
                error = await host.receive_json_from()
                self.assertEqual(error["type"], "error")

                await guest.disconnect()
                left = await host.receive_json_from()
                self.assertEqual(left, {"type": "peer_disconnected", "userId": self.guest.pk, "username": self.guest.username})
            finally:
                await host.disconnect()

        async_to_sync(exercise_signaling)()

    def test_websocket_rejects_anonymous_forged_foreign_and_nonmember_connections(self):
        outsider = User.objects.create_user(username="outsider", password="outsider-password")

        async def exercise_access():
            connected, _ = await self.socket(None).connect()
            self.assertFalse(connected)

            forged = WebsocketCommunicator(application, f"/ws/rooms/{self.room.code}/", headers=socket_headers(self.host), subprotocols=["qenilo.jwt", "forged.token.value"])
            connected, _ = await forged.connect()
            self.assertFalse(connected)

            # A valid token from a page on another website is refused by the origin check.
            foreign = WebsocketCommunicator(application, f"/ws/rooms/{self.room.code}/", headers=[(b"origin", b"https://evil.example")], subprotocols=socket_subprotocols(self.host))
            connected, _ = await foreign.connect()
            self.assertFalse(connected)

            connected, _ = await self.socket(outsider).connect()
            self.assertFalse(connected)

        async_to_sync(exercise_access)()


    def test_someone_who_disconnects_is_not_offered_to_the_next_person(self):
        async def exercise():
            host, guest = await self.connect_both()
            await guest.disconnect()
            await host.receive_json_from()  # peer_disconnected
            await host.disconnect()
            again = self.socket(self.guest)
            try:
                self.assertTrue((await again.connect())[0])
                ready = await again.receive_json_from()
                self.assertEqual(ready["participants"], [])  # the host left, so nobody else is offered
            finally:
                await again.disconnect()

        async_to_sync(exercise)()

    def connect_both(self):
        async def run():
            host = self.socket(self.host)
            guest = self.socket(self.guest)
            self.assertTrue((await host.connect())[0])
            await host.receive_json_from()
            self.assertTrue((await guest.connect())[0])
            await guest.receive_json_from()
            await host.receive_json_from()  # peer_joined
            return host, guest
        return run()

    def test_host_can_mute_lock_and_remove_participants(self):
        async def exercise():
            host, guest = await self.connect_both()
            try:
                # Participant state reaches the others, not the sender.
                await guest.send_json_to({"type": "state", "micOn": True, "cameraOn": False, "handRaised": True, "cameraStreamId": "cam-1"})
                state = await host.receive_json_from()
                self.assertEqual(state, {"type": "peer_state", "userId": self.guest.pk, "micOn": True, "cameraOn": False, "handRaised": True, "cameraStreamId": "cam-1"})

                # Only the host may use host controls.
                await guest.send_json_to({"type": "host_action", "action": "mute", "targetUserId": self.host.pk})
                self.assertEqual((await guest.receive_json_from())["type"], "error")

                await host.send_json_to({"type": "host_action", "action": "mute", "targetUserId": self.guest.pk})
                self.assertEqual(await guest.receive_json_from(), {"type": "host_command", "action": "mute"})

                await host.send_json_to({"type": "host_action", "action": "lock_mics", "enabled": True})
                self.assertEqual((await host.receive_json_from())["micsLocked"], True)
                self.assertEqual((await guest.receive_json_from())["type"], "room_state")
                self.assertEqual(await guest.receive_json_from(), {"type": "host_command", "action": "mute", "everyone": True})
                self.assertTrue(await host.receive_nothing())

                # With microphones locked, a participant cannot report an open mic.
                await guest.send_json_to({"type": "state", "micOn": True})
                self.assertEqual((await guest.receive_json_from())["action"], "mute")
                self.assertEqual((await host.receive_json_from())["micOn"], False)

                await guest.send_json_to({"type": "reaction", "emoji": "👏"})
                self.assertEqual((await host.receive_json_from())["emoji"], "👏")
                self.assertEqual((await guest.receive_json_from())["emoji"], "👏")

                await host.send_json_to({"type": "host_action", "action": "remove", "targetUserId": self.guest.pk})
                self.assertEqual(await guest.receive_json_from(), {"type": "host_command", "action": "remove"})
                self.assertEqual((await host.receive_json_from())["removed"], True)
                self.assertEqual((await guest.receive_output())["type"], "websocket.close")
            finally:
                await host.disconnect()
                await guest.disconnect()

        async_to_sync(exercise)()
        membership = RoomMembership.objects.get(room=self.room, user=self.guest)
        self.assertIsNotNone(membership.removed_at)
        self.assertTrue(MeetingRoom.objects.get(pk=self.room.pk).mics_locked)

    def test_host_can_end_the_meeting_for_everyone(self):
        async def exercise():
            host, guest = await self.connect_both()
            try:
                await host.send_json_to({"type": "host_action", "action": "end_meeting"})
                self.assertEqual(await guest.receive_json_from(), {"type": "meeting_ended"})
                self.assertEqual(await host.receive_json_from(), {"type": "meeting_ended"})
                # The server closes every connection, so nobody can keep chatting in an ended meeting.
                self.assertEqual((await guest.receive_output())["type"], "websocket.close")
                self.assertEqual((await host.receive_output())["type"], "websocket.close")
            finally:
                await host.disconnect()
                await guest.disconnect()

        async_to_sync(exercise)()
        room = MeetingRoom.objects.get(pk=self.room.pk)
        self.assertFalse(room.is_active)
        self.assertIsNotNone(room.ended_at)
