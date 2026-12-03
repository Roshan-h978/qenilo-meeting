from django.contrib import admin
from django.urls import include, path

urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/", include("api.urls")),
    path("api/auth/", include("accounts.urls")),
    path("api/rooms/", include("meetings.urls")),
    path("api/learning/", include("learning.urls")),
]
