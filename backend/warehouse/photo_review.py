"""Package Photo Review: from the warehouse's camera to the customer.

READ THIS FIRST
---------------
A worker photographs a package (warehouse/operations.py add_package_photos).
The photo then waits here:

    pending --approve--> approved --send--> sent
       |                     |
       +------reject---------+----> rejected (the worker takes a new one)

Only an admin or a warehouse manager can assign, approve, reject or send
(staff.permissions.IsWarehouseManager on every route in photo_views.py). The
customer sees a photo only when it is SENT to them - visible_to() below is the
one rule for that, used by every customer-facing route.

Every step records who did it, on the photo and in the activity log, and in
the photo's own history (PackagePhotoEvent): assigned, approved, rejected, a
rejection reversed, and each send with its recipient and time.

A rejection made by mistake can be reversed for UNDO_SECONDS, by the reviewer
who made it, as long as the photo is still rejected and nobody has taken a
replacement since (reverse_rejection below).
"""

from datetime import timedelta

from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework.exceptions import APIException, ValidationError

from accounts.identity import display_name
from accounts.models import User

from . import intake_log
from .models import PackageActivity, PackagePhoto, PackagePhotoEvent
from .operations import record_activity

Status = PackagePhoto.Status
Action = PackageActivity.Action
Event = PackagePhotoEvent.Action

MAX_AT_ONCE = 50
UNDO_SECONDS = 120
# A repeated "send" (a double click, a retry after a slow answer) of photos
# this same person just sent to this same customer is answered "done" and
# does nothing more. Longer ago than this it is treated as a new request.
RETRY_SECONDS = 600


class RecipientChanged(APIException):
    """409: the photos are now assigned to somebody other than who was confirmed.

    Carries the current recipient, so the page can ask for a new confirmation
    rather than sending to the person the reviewer never looked at.
    """

    status_code = 409
    default_code = "recipient_changed"

    def __init__(self, customer):
        super().__init__()
        self.detail = {
            "code": "recipient_changed",
            "detail": "These photos are now assigned to a different customer. Check the name and confirm again.",
            "customer": {"id": customer.pk, "name": display_name(customer), "email": customer.email},
        }


# ------------------------------------------------------------------ reading


def visible_to(customer):
    """The photos this customer may see. Used for every customer request.

    Sent, and sent to them. A photo of a shipment also needs the shipment to
    still be theirs: if it is moved to another customer, the old one loses
    sight of the photos with it.
    """
    return PackagePhoto.objects.filter(
        Q(package__isnull=True) | Q(package__user=customer),
        status=Status.SENT,
        customer=customer,
    )


def package_of(photo):
    """The photo's package, also when its sheet got one after the photo."""
    if photo.package is not None:
        return photo.package
    return photo.sheet.package if photo.sheet is not None else None


def sheet_of(photo):
    """The photo's intake sheet, also when it was started after the photo."""
    if photo.sheet is not None:
        return photo.sheet
    if photo.package is None:
        return None
    # .all(), so a prefetch is used.
    sheets = [sheet for sheet in photo.package.intake_sheets.all() if sheet.archived_at is None]
    return max(sheets, key=lambda sheet: sheet.created_at, default=None)


def customer_of(photo):
    """Whom this photo is for, as far as anybody knows yet. May be None."""
    if photo.customer is not None:
        return photo.customer
    package = package_of(photo)
    if package is not None:
        return package.user
    return photo.sheet.customer if photo.sheet is not None else None


def intake_number(photo):
    sheet = sheet_of(photo)
    return sheet.label if sheet is not None else photo.reference


def with_relations(queryset):
    return queryset.select_related(
        "package__user", "sheet__package__user", "sheet__customer", "customer",
        "worker", "approved_by", "sent_by", "rejected_by",
    ).prefetch_related("package__intake_sheets")



# ------------------------------------------------------------- the work queue

# What a package is waiting for, in the order the staff member should do it.
# The first one that applies is the badge; the rest show in the counts.
NEEDS_REVIEW = "needs_review"
NEEDS_CUSTOMER = "needs_customer"
READY_TO_SEND = "ready_to_send"
NEEDS_REPLACEMENT = "needs_replacement"
SENT = "sent"
STATES = (NEEDS_REVIEW, NEEDS_CUSTOMER, READY_TO_SEND, NEEDS_REPLACEMENT, SENT)


def queue_state(photos, customer):
    """What this package's photos are waiting for.

    Returns {"state", "tasks", "needs_action", "counts"}.

    * needs_review       a photo nobody has looked at yet
    * needs_customer     approved photos that are not sent, and nobody to send to
    * ready_to_send      approved photos, and a customer
    * needs_replacement  a rejected photo with no newer photo taken since
    * sent               nothing left to do

    `tasks` is every one that applies, `state` the first. A rejection only
    counts while it is unreplaced: once the worker takes a new photo after it,
    the old rejection is history and no longer asks for anything.
    """
    live = [photo for photo in photos if photo.status != Status.REJECTED]
    unreplaced = [
        photo
        for photo in photos
        if photo.status == Status.REJECTED
        and not any(other.uploaded_at > (photo.rejected_at or photo.uploaded_at) for other in live)
    ]
    counts = {
        "pending": sum(photo.status == Status.PENDING for photo in photos),
        "approved": sum(photo.status == Status.APPROVED for photo in photos),
        "sent": sum(photo.status == Status.SENT for photo in photos),
        "rejected": sum(photo.status == Status.REJECTED for photo in photos),
        "replacement_needed": len(unreplaced),
    }
    tasks = []
    if counts["pending"]:
        tasks.append(NEEDS_REVIEW)
    if counts["approved"]:
        tasks.append(READY_TO_SEND if customer is not None else NEEDS_CUSTOMER)
    if counts["replacement_needed"]:
        tasks.append(NEEDS_REPLACEMENT)
    return {
        "state": tasks[0] if tasks else SENT,
        "tasks": tasks,
        "needs_action": bool(tasks),
        "counts": counts,
    }


def record_event(photo, action, user, customer=None, detail=""):
    """One line in the photo's own history (see PackagePhotoEvent)."""
    PackagePhotoEvent.objects.create(
        photo=photo,
        photo_number=photo.pk,
        action=action,
        user=user,
        user_name=display_name(user),
        customer=customer,
        customer_name=display_name(customer) if customer else "",
        customer_email=customer.email if customer else "",
        detail=detail[:300],
    )


# ------------------------------------------------------------------ acting


def _locked(photo_ids):
    """The chosen photos, locked so two reviewers cannot act on them at once."""
    if not isinstance(photo_ids, list) or not photo_ids:
        raise ValidationError({"photos": ["Choose at least one photo."]})
    if len(photo_ids) > MAX_AT_ONCE or not all(type(value) is int for value in photo_ids):
        raise ValidationError({"photos": ["That is not a list of photos."]})
    # Lock first (without joins, which a row lock does not allow), then read.
    list(PackagePhoto.objects.select_for_update().filter(pk__in=photo_ids))
    photos = list(with_relations(PackagePhoto.objects.filter(pk__in=photo_ids)))
    if len(photos) != len(set(photo_ids)):
        raise ValidationError({"photos": ["One of these photos no longer exists."]})
    return photos


def _require_status(photos, *allowed):
    if any(photo.status not in allowed for photo in photos):
        names = " or ".join(Status(value).label.lower() for value in allowed)
        raise ValidationError({"photos": [f"Only {names} photos can be used for this."]})


def _check_owner(photo, customer):
    """A photo of somebody's shipment can only go to that somebody."""
    package = package_of(photo)
    if package is not None and package.user_id != customer.pk:
        raise ValidationError(
            {
                "customer": [
                    f"Shipment {package.tracking_number} belongs to another customer. "
                    "Change the shipment's customer first."
                ]
            }
        )


def get_customer(customer_id):
    customer = None
    if type(customer_id) is int:
        customer = User.objects.filter(
            pk=customer_id, is_active=True, anonymised_at__isnull=True
        ).first()
    if customer is None:
        raise ValidationError({"customer": ["Choose a customer."]})
    return customer


def _log(photos, user, package_action, intake_action, words):
    """One activity line per package (or per sheet without a package)."""
    groups = {}
    for photo in photos:
        package = package_of(photo)
        key = ("package", package.pk) if package else ("sheet", photo.sheet_id)
        groups.setdefault(key, []).append(photo)
    for rows in groups.values():
        count = len(rows)
        text = f"{count} photo{'s' if count != 1 else ''} {words}"
        package = package_of(rows[0])
        if package is not None:
            record_activity(package, user, package_action, text, photo_ids=[p.pk for p in rows])
        elif rows[0].sheet is not None:
            intake_log.record(rows[0].sheet, user, intake_action, text)


@transaction.atomic
def assign(photo_ids, customer_id, user, matched_by=""):
    """Say which customer these photos are for. Nothing is sent yet.

    The choice is saved on the intake sheet too (warehouse/customers.assign,
    the same call the intake page makes), so the intake page and this page
    always show the same customer. `matched_by` says how staff recognised
    them ("label scan: ...") and goes on that assignment record.
    """
    from . import customers as intake_customers

    photos = _locked(photo_ids)
    _require_status(photos, Status.PENDING, Status.APPROVED, Status.REJECTED)
    customer = get_customer(customer_id)
    for photo in photos:
        _check_owner(photo, customer)
        if customer.role != User.Role.CUSTOMER and package_of(photo) is None:
            raise ValidationError({"customer": ["Choose a customer account."]})

    # The intake sheets first: they have the stricter rules (a sheet that has
    # gone to the office is refused until it is reopened).
    done = set()
    for photo in photos:
        sheet = sheet_of(photo)
        if sheet is None or sheet.pk in done or sheet.customer_id == customer.pk:
            continue
        done.add(sheet.pk)
        # Submitted (released) intakes are reviewed here, so the customer can
        # be set on them; only managers and admins reach this function.
        intake_customers.assign(
            sheet,
            user,
            customer_id=customer.pk,
            allow_released=True,
            matched_by=matched_by,
            reason="Changed in Package Photo Review." if sheet.customer_id else "",
        )

    for photo in photos:
        changed = photo.customer_id != customer.pk
        photo.customer = customer
        photo.package = package_of(photo)
        photo.save(update_fields=["customer", "package"])
        if changed:
            record_event(photo, Event.ASSIGNED, user, customer, str(matched_by or "")[:300])
    return photos


@transaction.atomic
def approve(photo_ids, user):
    photos = _locked(photo_ids)
    _require_status(photos, Status.PENDING)
    now = timezone.now()
    for photo in photos:
        photo.status = Status.APPROVED
        photo.approved_by, photo.approved_by_name, photo.approved_at = user, display_name(user), now
        photo.save(update_fields=["status", "approved_by", "approved_by_name", "approved_at"])
        record_event(photo, Event.APPROVED, user)
    _log(photos, user, Action.PHOTOS_APPROVED, intake_log.Action.PACKAGE_PHOTOS_APPROVED, "approved")
    return photos


@transaction.atomic
def reject(photo_ids, user, reason):
    reason = str(reason or "").strip()
    if not reason:
        raise ValidationError({"reason": ["Say what is wrong, so a new photo can be taken."]})
    if len(reason) > 300:
        raise ValidationError({"reason": ["Keep the reason under 300 characters."]})
    photos = _locked(photo_ids)
    _require_status(photos, Status.PENDING, Status.APPROVED)
    now = timezone.now()
    for photo in photos:
        photo.rejected_from = photo.status
        photo.status = Status.REJECTED
        photo.rejected_by, photo.rejected_by_name, photo.rejected_at = user, display_name(user), now
        photo.rejection_reason = reason
        photo.save(
            update_fields=[
                "status", "rejected_from", "rejected_by", "rejected_by_name", "rejected_at", "rejection_reason",
            ]
        )
        record_event(photo, Event.REJECTED, user, detail=reason)
    _log(photos, user, Action.PHOTOS_REJECTED, intake_log.Action.PACKAGE_PHOTOS_REJECTED, f"rejected: {reason}")
    return photos


def can_reverse(photo, user, now=None):
    """Whether this rejection can still be put back, safely.

    Safe means: still rejected, by this reviewer, within UNDO_SECONDS, and no
    replacement taken since (putting it back would then leave two photos for
    one job). Used for the page's Undo button and re-checked by the server.
    """
    now = now or timezone.now()
    if photo.status != Status.REJECTED or not photo.rejected_from or photo.rejected_at is None:
        return False
    if photo.rejected_by_id != user.pk or now - photo.rejected_at > timedelta(seconds=UNDO_SECONDS):
        return False
    siblings = PackagePhoto.objects.exclude(pk=photo.pk).exclude(status=Status.REJECTED)
    package, sheet = package_of(photo), sheet_of(photo)
    where = Q(pk__in=[])
    if package is not None:
        where |= Q(package=package)
    if sheet is not None:
        where |= Q(sheet=sheet)
    return not siblings.filter(where, uploaded_at__gt=photo.rejected_at).exists()


@transaction.atomic
def reverse_rejection(photo_ids, user):
    """Undo a rejection made a moment ago: the photo goes back as it was."""
    photos = _locked(photo_ids)
    _require_status(photos, Status.REJECTED)
    now = timezone.now()
    if not all(can_reverse(photo, user, now) for photo in photos):
        raise ValidationError(
            {"photos": ["This rejection can no longer be undone. Ask the worker for a new photo instead."]}
        )
    for photo in photos:
        photo.status = photo.rejected_from
        photo.rejected_from = ""
        photo.rejected_by = photo.rejected_at = None
        photo.rejected_by_name = photo.rejection_reason = ""
        photo.save(
            update_fields=[
                "status", "rejected_from", "rejected_by", "rejected_by_name", "rejected_at", "rejection_reason",
            ]
        )
        record_event(photo, Event.REJECTION_REVERSED, user)
    _log(
        photos, user, Action.PHOTOS_REJECTED, intake_log.Action.PACKAGE_PHOTOS_REJECTED, "rejection reversed"
    )
    return photos


@transaction.atomic
def send(photo_ids, customer_id, user, confirm):
    """Put approved photos on the customer's profile and tell them.

    `customer_id` and `confirm` are the reviewer's confirmation: the page asks
    "send these to <name>?" and sends back that name's id. If the photos turn
    out to be for somebody else by then, nothing is sent and the answer is a
    409 naming the new recipient (RecipientChanged), so the page can ask again.

    Safe to repeat: the photos are locked, and photos this person has just
    sent to this customer are answered "done" without publishing or
    notifying a second time.
    """
    # Imported here: notifications imports warehouse while Django is starting.
    from notifications.services import notify_package_photos

    if confirm is not True:
        raise ValidationError({"confirm": ["Confirm before sending."]})
    photos = _locked(photo_ids)
    customer = get_customer(customer_id)

    now = timezone.now()
    if all(
        photo.status == Status.SENT
        and photo.customer_id == customer.pk
        and photo.sent_by_id == user.pk
        and photo.sent_at is not None
        and now - photo.sent_at <= timedelta(seconds=RETRY_SECONDS)
        for photo in photos
    ):
        return photos

    _require_status(photos, Status.APPROVED)
    recipients = {}
    for photo in photos:
        known = customer_of(photo)
        if known is None:
            raise ValidationError({"customer": ["Assign these photos to a customer first."]})
        recipients[known.pk] = known
        if photo.sheet is not None and photo.sheet.archived_at is not None:
            raise ValidationError(
                {"photos": [f"Intake {photo.sheet.label} is archived, so its photos cannot be sent."]}
            )
    if len(recipients) > 1:
        raise ValidationError(
            {"customer": ["These photos are assigned to different customers. Send them separately."]}
        )
    (current,) = recipients.values()
    if current.pk != customer.pk:
        raise RecipientChanged(current)
    for photo in photos:
        _check_owner(photo, customer)

    batches = {}
    for photo in photos:
        photo.package = package_of(photo)
        photo.customer = customer
        photo.reference = intake_number(photo)[:100]
        photo.status = Status.SENT
        photo.sent_by, photo.sent_by_name, photo.sent_at = user, display_name(user), now
        photo.save(
            update_fields=[
                "package", "customer", "reference", "status", "sent_by", "sent_by_name", "sent_at"
            ]
        )
        record_event(photo, Event.SENT, user, customer)
        batches.setdefault((photo.package_id, "" if photo.package else photo.reference), []).append(photo)

    for rows in batches.values():
        notify_package_photos(customer, rows[0].package, [p.pk for p in rows], rows[0].reference)
    _log(photos, user, Action.PHOTOS_SENT, intake_log.Action.PACKAGE_PHOTOS_SENT, "sent to the customer")
    return photos
