"""Internal admin alerts: the e-mails the system sends to the business itself.

Three kinds of e-mail leave this system, and only one of them lives here:

* account e-mails (password reset, sign-in code, verification) go to the
  account holder - accounts/emails.py, untouched;
* customer e-mails (invoices, booking confirmations, replies) go to the
  customer - notifications/tasks.py, enquiries/, offers/, untouched;
* INTERNAL ALERTS tell the business something happened (an intake was
  submitted, a booking came in, the backup failed). They all go through
  `send_alert` below.

`send_alert` is the single place that decides two things, at the moment the
mail is sent and not when it was queued:

1. is this alert switched on? (Settings > Notifications, admins only)
2. who gets it? Always and only SHARED_INBOX.

Checking at send time matters because most alerts are queued on a worker and
may run minutes later: an admin who switches an alert off must stop the mail
that is already waiting in the queue, too.
"""

import logging

from django.core.mail import EmailMultiAlternatives

logger = logging.getLogger(__name__)

# The one recipient of every internal alert. A constant on purpose, see
# InternalAlertSettings.
SHARED_INBOX = "info@paylesshopmore.com"

# key -> (label, description). The order is the order on the settings page.
ALERTS = {
    "warehouse_intake_submitted": (
        "Warehouse intake submitted",
        "A warehouse worker submits a completed intake.",
    ),
    "damage_report": (
        "Damage reported",
        "The warehouse reports damage on a package.",
    ),
    "new_booking": (
        "New booking",
        "A customer sends the booking form on the website.",
    ),
    "feedback_received": (
        "Feedback received",
        "A visitor sends feedback or reviews a delivery.",
    ),
    "new_prealert": (
        "Parcel announced (pre-alert)",
        "A customer announces a parcel that is on its way.",
    ),
    "delivery_choice_changed": (
        "Delivery choice changed",
        "A customer switches between delivery and pick-up.",
    ),
    "backup_failed": (
        "Database backup failed",
        "The nightly database backup did not work.",
    ),
    "daily_office_summary": (
        "Daily office summary",
        "The end-of-day summary of what happened yesterday.",
    ),
    "warehouse_report": (
        "Warehouse report",
        "The daily warehouse report with its CSV attached.",
    ),
}


def is_enabled(key):
    """Whether e-mail is on for this alert. Read from the database every time."""
    if key not in ALERTS:
        # A typo must not silently mean "off": fail loudly in development.
        raise KeyError(f"Unknown internal alert: {key}")

    from .models import InternalAlertSettings

    return InternalAlertSettings.load().email_toggles.get(key, True) is not False


def toggles():
    """Every alert with its current state, for the settings page."""
    from .models import InternalAlertSettings

    saved = InternalAlertSettings.load().email_toggles
    return {key: saved.get(key, True) is not False for key in ALERTS}


def send_alert(key, subject, body, attachments=(), reply_to=None, html=None):
    """E-mail one internal alert to the shared inbox, if its toggle is on.

    Returns True when a message was handed to the mail backend and False when
    the toggle is off (nothing is sent). Errors from the mail backend are
    raised, so a Celery task can retry them.
    """
    if not is_enabled(key):
        logger.info("Internal alert %s is switched off; no e-mail sent.", key)
        return False

    message = EmailMultiAlternatives(
        subject=subject,
        body=body,
        from_email=None,  # DEFAULT_FROM_EMAIL
        to=[SHARED_INBOX],
        reply_to=[reply_to] if reply_to else None,
    )
    if html:
        message.attach_alternative(html, "text/html")
    for attachment in attachments:
        message.attach(*attachment)
    message.send(fail_silently=False)
    return True
