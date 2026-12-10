"""Sending the handover e-mail, on a worker.

Queued from warehouse/services.py through transaction.on_commit. Nothing here
decides whether a sheet was released - that already happened, and the row says
so. This only gets the copy of it out of the door.

Shaped like notifications/tasks.py on purpose, down to the claim-before-send:
the two are the same problem, and a reader who has understood one should not
have to work the other out from scratch.
"""

import logging

from celery import shared_task
from django.conf import settings
from django.utils import timezone

from notifications import internal_alerts

from .messages import alert_body_for, subject_for
from .models import IntakeSheet, PackageDamagePhoto, PackageDamageReport

logger = logging.getLogger(__name__)


def _claim(sheet):
    """Mark the sheet as e-mailed, but only if nobody else has.

    The same conditional UPDATE as Notification._claim, and for the same
    reason: a retry after CELERY_TASK_ACKS_LATE puts the job back must not
    mail the whole staff a second copy of the same sheet.

    Claimed before the send rather than stamped after it. The failure modes
    are not symmetrical - claiming first risks a lost e-mail if SMTP then
    fails, stamping after risks a duplicate - and a released sheet is on the
    dashboard either way, so a missing e-mail is a delay while a duplicate is
    two people starting the same job.
    """
    claimed = IntakeSheet.objects.filter(
        pk=sheet.pk, emailed_at__isnull=True
    ).update(emailed_at=timezone.now())

    return bool(claimed)


@shared_task(
    bind=True,
    # Transient mail-server trouble is worth another go and clears on its own.
    autoretry_for=(OSError,),
    retry_backoff=True,
    retry_kwargs={"max_retries": 3},
)
def send_intake_release_email(self, sheet_id, exclude_user_id=None):
    """Mail one released intake sheet to the staff who have to act on it.

    `exclude_user_id` is whoever pressed Release, passed as an id rather than
    a user because a task argument has to survive being serialised onto a
    queue and read back by a different process.
    """
    sheet = (
        IntakeSheet.objects.select_related("released_by", "booking", "package")
        .filter(pk=sheet_id)
        .first()
    )

    if sheet is None:
        # Deleted between the release and this job. Nothing to send, and
        # nothing wrong.
        logger.info("Intake sheet %s no longer exists.", sheet_id)
        return

    if not sheet.released:
        # Not reachable from release_sheet(), which only queues after the
        # transition has succeeded. Checked anyway because this task can also
        # be run by hand from a shell, and mailing a draft around is exactly
        # the thing the draft state exists to prevent.
        logger.warning(
            "Intake sheet %s is not released; nothing was sent.", sheet_id
        )
        return

    # Checked here, when the mail is actually sent, and not when it was queued:
    # an admin who switches the alert off must also stop mail already waiting.
    if not internal_alerts.is_enabled("warehouse_intake_submitted"):
        logger.info("Intake sheet %s: intake e-mail is switched off.", sheet_id)
        return

    if not _claim(sheet):
        logger.info("Intake sheet %s has already been e-mailed.", sheet_id)
        return

    try:
        # One e-mail, to the shared inbox only (not to each staff account).
        internal_alerts.send_alert(
            "warehouse_intake_submitted",
            subject_for(sheet),
            alert_body_for(sheet),
        )
    except Exception:
        # Hand the claim back, so a retry - or a later re-queue by hand - can
        # still send it. Leaving emailed_at set would mark as delivered
        # something that never left.
        IntakeSheet.objects.filter(pk=sheet.pk).update(emailed_at=None)
        raise

    logger.info("Intake sheet %s e-mailed to the shared inbox.", sheet_id)


# Photos are attached up to this much in total; beyond it the e-mail links to
# the package instead. Most mail servers refuse messages over 20-25 MB.
DAMAGE_ATTACHMENT_LIMIT = 15 * 1024 * 1024


def damage_subject(report):
    package = report.package
    return f"Damage reported: {package.tracking_number} - {report.get_damage_type_display()}"


def damage_body(report):
    package = report.package
    worker = report.worker
    when = timezone.localtime(report.created_at)
    customer = package.user
    lines = [
        "The warehouse has reported damage on a package.",
        "",
        f"Package:      {package.package_number} ({package.tracking_number})",
        f"Customer:     {(customer.get_full_name() or customer.email) if customer else '-'}",
        f"Destination:  {package.destination_label or '-'}",
        f"Damage:       {report.get_damage_type_display()}",
        f"Reported by:  {report.worker_name or '-'}",
        f"When:         {when:%d-%m-%Y %H:%M}",
        "",
        "Description:",
        report.description or "(none given)",
        "",
        f"Photos: {report.photos.count()}",
        "",
        f"Open the package: {settings.FRONTEND_URL}/dashboard/packages"
        f"?search={package.tracking_number}&open={package.pk}",
        "",
        "Mark the report resolved in the warehouse dashboard once it has been dealt with.",
    ]
    return "\n".join(lines)


@shared_task(
    bind=True,
    autoretry_for=(OSError,),
    retry_backoff=True,
    retry_kwargs={"max_retries": 3},
)
def send_damage_report_email(self, report_id):
    """Tell the office about one damage report, with its photos attached."""
    report = (
        PackageDamageReport.objects.select_related("package__user", "package__delivery_address", "worker")
        .prefetch_related("photos")
        .filter(pk=report_id)
        .first()
    )
    if report is None:
        logger.info("Damage report %s no longer exists.", report_id)
        return

    if not internal_alerts.is_enabled("damage_report"):
        logger.info("Damage report %s: damage e-mail is switched off.", report_id)
        return

    claimed = PackageDamageReport.objects.filter(pk=report.pk, emailed_at__isnull=True).update(
        emailed_at=timezone.now()
    )
    if not claimed:
        logger.info("Damage report %s has already been e-mailed.", report_id)
        return

    attachments = []
    attached = 0
    for photo in report.photos.all():
        if attached + photo.size_bytes > DAMAGE_ATTACHMENT_LIMIT:
            break
        try:
            with photo.image.open("rb") as handle:
                content = handle.read()
        except (FileNotFoundError, OSError):
            logger.warning("Photo %s of damage report %s is missing.", photo.pk, report_id)
            continue
        extension = PackageDamagePhoto.EXTENSIONS.get(photo.content_type, "")
        attachments.append((f"damage-{report.pk}-{photo.pk}{extension}", content, photo.content_type))
        attached += len(content)

    try:
        internal_alerts.send_alert(
            "damage_report", damage_subject(report), damage_body(report), attachments=attachments
        )
    except Exception:
        PackageDamageReport.objects.filter(pk=report.pk).update(emailed_at=None)
        raise

    logger.info("Damage report %s e-mailed to the shared inbox.", report_id)

