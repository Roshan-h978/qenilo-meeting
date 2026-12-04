from django.db.models.signals import post_delete
from django.dispatch import receiver

from learning.models import Lesson


@receiver(post_delete, sender=Lesson)
def delete_lesson_video(sender, instance, **kwargs):
    """Remove an uploaded video from storage when its lesson (or the whole course) is deleted."""
    if instance.video_file:
        instance.video_file.storage.delete(instance.video_file.name)
