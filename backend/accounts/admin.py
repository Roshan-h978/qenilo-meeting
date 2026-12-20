from django.contrib import admin

from accounts.models import AuditEvent, ExternalIdentity, Profile


@admin.register(Profile)
class ProfileAdmin(admin.ModelAdmin):
    list_display = ("user", "role")
    list_filter = ("role",)
    search_fields = ("user__username", "user__email")


@admin.register(ExternalIdentity)
class ExternalIdentityAdmin(admin.ModelAdmin):
    list_display = ("user", "provider", "email", "created_at")
    search_fields = ("user__username", "email")


@admin.register(AuditEvent)
class AuditEventAdmin(admin.ModelAdmin):
    list_display = ("created_at", "actor", "action", "resource_type", "resource_id", "status_code")
    list_filter = ("action", "status_code")
    date_hierarchy = "created_at"
    ordering = ("-created_at",)
    readonly_fields = ("actor", "action", "resource_type", "resource_id", "status_code", "created_at")

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False
