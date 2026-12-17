"""Reading supplier invoices on the Celery worker (or straight away when there
is no broker - see CELERY_TASK_ALWAYS_EAGER in config/settings.py)."""

from celery import shared_task

# Seconds to wait before trying again after the AI service was busy.
RETRY_DELAY = 60


@shared_task(bind=True)
def read_supplier_invoice(self, invoice_id, requested_by_id=None):
    """Read one invoice (services.read). Schedules itself again when the AI
    service was busy or unreachable (at most MAX_AUTOMATIC_ATTEMPTS times)."""
    from django.contrib.auth import get_user_model

    from . import services

    actor = get_user_model().objects.filter(pk=requested_by_id).first() if requested_by_id else None
    outcome = services.read(invoice_id, requested_by=actor)
    if outcome == "retry":
        # Same person again, so a re-read somebody asked for stays theirs.
        read_supplier_invoice.apply_async((invoice_id, requested_by_id), countdown=RETRY_DELAY)
    return outcome
