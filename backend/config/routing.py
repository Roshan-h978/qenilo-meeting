from django.urls import path

from learning.consumers import CourseLiveConsumer
from meetings.consumers import RoomSignalingConsumer

websocket_urlpatterns = [
    path("ws/rooms/<str:code>/", RoomSignalingConsumer.as_asgi(), name="room-signaling"),
    path("ws/courses/<int:course_id>/live/", CourseLiveConsumer.as_asgi(), name="course-live"),
]
