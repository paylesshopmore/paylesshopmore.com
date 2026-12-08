from django.apps import AppConfig
from django.conf import settings
from django.db.models.signals import pre_delete


class HelpdeskConfig(AppConfig):
    """The AI customer helpdesk. Start at helpdesk/models.py."""

    default_auto_field = "django.db.models.BigAutoField"
    name = "helpdesk"
    verbose_name = "AI helpdesk"

    def ready(self):
        # An account that is deleted outright must not leave its chats and
        # tickets behind. (An account that is only anonymised calls
        # erase_customer itself, from User.anonymise.)
        pre_delete.connect(_erase_on_delete, sender=settings.AUTH_USER_MODEL, dispatch_uid="helpdesk_erase")


def _erase_on_delete(sender, instance, **kwargs):
    from .services import erase_customer

    erase_customer(instance)
