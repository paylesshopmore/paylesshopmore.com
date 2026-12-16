"""Sending the e-mail copy of a notification, on a worker.

Queued from notifications/services.py through transaction.on_commit. Nothing
here decides *whether* something happened — that is the caller's job, and the
row already exists by the time this runs. This only decides whether an e-mail
about it should leave, and gets it out of the door.
"""

import io
import logging

from celery import shared_task
from django.core.mail import EmailMessage
from django.utils import timezone

from invoicing.walk_in import has_real_email

from .messages import body_for, subject_for
from .models import Notification

logger = logging.getLogger(__name__)

# Photos are attached as smaller copies: a phone photo is several MB, and many
# mailboxes refuse a message over about 20 MB. The originals stay on the profile.
EMAIL_PHOTO_SIDE = 1600  # longest side, in pixels


def _email_copy(data):
    """A smaller, upright JPEG of one photo.

    Saving it again also leaves out the phone's hidden data (such as where the
    photo was taken).
    """
    from PIL import Image, ImageOps

    with Image.open(io.BytesIO(data)) as image:
        image = ImageOps.exif_transpose(image)  # phone photos: put them upright
        image.thumbnail((EMAIL_PHOTO_SIDE, EMAIL_PHOTO_SIDE))
        out = io.BytesIO()
        image.convert("RGB").save(out, format="JPEG", quality=80)
    return out.getvalue()


def photo_attachments(notification):
    """(filename, bytes, content type) for each photo this notification sends.

    A photo deleted since, or one that cannot be read, is left out: the e-mail
    still goes, and points at the profile page.
    """
    photo_ids = (notification.context or {}).get("photo_ids")
    if not photo_ids:
        return []

    # Imported here: warehouse imports notifications while Django is starting.
    from warehouse.photo_review import visible_to

    attachments = []
    # visible_to: never attach anything this person may not see on the site.
    for photo in visible_to(notification.user).filter(pk__in=photo_ids).order_by("uploaded_at", "id"):
        try:
            with photo.image.open("rb") as handle:
                content = _email_copy(handle.read())
        except Exception:  # noqa: BLE001 - one bad file must not stop the e-mail
            logger.warning("Photo %s could not be attached.", photo.pk, exc_info=True)
            continue
        attachments.append((f"photo-{len(attachments) + 1}.jpg", content, "image/jpeg"))
    return attachments


def invoice_attachments(notification):
    """The invoice PDF, for a customer who cannot sign in to download it.

    Everybody else gets a link to their profile and no attachment. A PDF that
    cannot be read raises, so the task fails and is retried: an e-mail saying
    "your invoice is attached" must not go out without it.
    """
    invoice = notification.invoice
    if notification.kind != Notification.Kind.INVOICE_SENT or invoice is None:
        return []
    if notification.user.has_usable_password():
        return []

    from invoicing.pdf import invoice_number

    with invoice.pdf.open("rb") as handle:
        return [(f"{invoice_number(invoice)}.pdf", handle.read(), "application/pdf")]


def should_email(notification):
    """Whether this notification is one the customer should get mail about.

    Three reasons not to send:

    * There is no address to send to. An anonymised account has had its e-mail
      cleared, and a shipment can still move afterwards.
    * The customer has turned shipping e-mail off. That preference is theirs to
      set on the profile page and this is where it is honoured — the row is
      still written, so turning e-mail off silences the inbox, not the history.
    * It has already been sent. Not checked here but in the claim below, which
      is where it can be done without a race.

    Invoices are the exception to the preference: an invoice is a document about
    money that the customer is owed a copy of, and "do not send me shipping
    updates" is not a request to be kept from a bill. The e-mail points at the
    profile page; only somebody who cannot sign in gets the PDF attached
    (invoice_attachments above).
    """
    # Also False for the placeholder address of somebody invoiced without one.
    if not has_real_email(notification.user):
        return False

    if notification.kind == Notification.Kind.INVOICE_SENT:
        return True

    return bool(notification.user.notify_shipping)


def _claim(notification):
    """Mark the notification as e-mailed, but only if nobody else has.

    A conditional UPDATE, the same shape as the invoice state machine's: two
    workers handed the same job both read emailed_at as null, and only one of
    them changes a row. The loser gets False back and sends nothing, so a retry
    after CELERY_TASK_ACKS_LATE puts the job back cannot mail a customer twice.

    Claimed *before* the send rather than stamped after it. The failure modes
    are not symmetrical: claiming first risks a lost e-mail if the SMTP call
    then fails, stamping after risks a duplicate. A customer who did not get an
    e-mail still has the notification in their profile; a customer who got two
    identical invoices in their inbox has been told something untrue.
    """
    claimed = Notification.objects.filter(
        pk=notification.pk, emailed_at__isnull=True
    ).update(emailed_at=timezone.now())

    return bool(claimed)


@shared_task(
    bind=True,
    # Transient mail-server trouble is worth another go and clears on its own.
    autoretry_for=(OSError,),
    retry_backoff=True,
    retry_kwargs={"max_retries": 3},
)
def send_notification_email(self, notification_id):
    """E-mail one notification to the customer it belongs to."""
    notification = (
        Notification.objects.select_related("user").filter(pk=notification_id).first()
    )

    if notification is None:
        # The account was hard-deleted between the event and this job.
        logger.info("Notification %s no longer exists.", notification_id)
        return

    if not should_email(notification):
        logger.info(
            "Notification %s is not one to e-mail; the row stands on its own.",
            notification_id,
        )
        return

    if not _claim(notification):
        logger.info("Notification %s has already been e-mailed.", notification_id)
        return

    try:
        message = EmailMessage(
            subject=subject_for(notification),
            body=body_for(notification),
            from_email=None,  # DEFAULT_FROM_EMAIL
            to=[notification.user.email],
        )
        for attachment in photo_attachments(notification) + invoice_attachments(notification):
            message.attach(*attachment)
        # Failures are raised so the retry above can see them. Without this
        # a dead mail server is silently successful.
        message.send(fail_silently=False)
    except Exception:
        # Hand the claim back, so a retry — or a later re-queue by hand — can
        # still send it. Leaving emailed_at set would mark as delivered
        # something that never left.
        Notification.objects.filter(pk=notification.pk).update(emailed_at=None)
        raise

    logger.info("Notification %s e-mailed to the customer.", notification_id)
