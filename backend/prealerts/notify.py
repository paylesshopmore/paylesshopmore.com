"""The e-mail the warehouse gets when a customer announces a parcel.

Who gets it: settings.WAREHOUSE_NOTIFY_EMAIL (the WAREHOUSE_NOTIFY_EMAIL
environment variable). Empty means nobody is mailed.

Sent after the pre-alert is committed (create_prealert uses
transaction.on_commit), and never allowed to fail it: if the mail server is
down the error is logged and the pre-alert stays saved.

The body is a Django template. The HTML part is auto-escaped, so a customer who
types markup into the contents field gets that markup shown as text. The plain
part switches escaping off - it is not HTML, and "&amp;" in a text mail would
be wrong - and is safe because nothing reads it as markup. The subject is one
line with every line break removed, which is also what stops header injection.
"""

import logging

from django.conf import settings
from django.core.mail import send_mail
from django.template.loader import render_to_string

logger = logging.getLogger(__name__)


def _one_line(text):
    return " ".join(str(text).split())


def send_new_prealert_email(prealert_pk):
    """Mail the warehouse about this pre-alert, and keep a copy in the
    warehouse mailbox. Never raises."""
    from .models import PreAlert, WarehouseMail

    recipient = (getattr(settings, "WAREHOUSE_NOTIFY_EMAIL", "") or "").strip()
    if not recipient:
        return
    mail = None
    try:
        prealert = PreAlert.objects.select_related("user", "carrier").get(pk=prealert_pk)
        customer = (prealert.user.get_full_name() or prealert.user.email) if prealert.user else "unknown"
        context = {"prealert": prealert, "customer": customer}
        subject = _one_line(f"Parcel expected {prealert.tracking_number} - {customer}")[:200]
        text = render_to_string("prealerts/warehouse_new_prealert.txt", context)
        # The copy first: it is there to read even if the mail server is down.
        mail = WarehouseMail.objects.create(
            to_address=recipient, subject=subject, body=text.strip(), prealert=prealert
        )
        send_mail(
            subject=subject,
            message=text,
            html_message=render_to_string("prealerts/warehouse_new_prealert.html", context),
            from_email=settings.DEFAULT_FROM_EMAIL,
            recipient_list=[recipient],
        )
    except Exception as error:
        # The pre-alert is already saved; the warehouse will see it in the
        # dashboard. Only the ids go in the log.
        logger.exception("Could not e-mail the warehouse about pre-alert %s.", prealert_pk)
        if mail is not None:
            mail.status = WarehouseMail.Status.FAILED
            mail.error = type(error).__name__[:120]
            mail.save(update_fields=["status", "error"])
