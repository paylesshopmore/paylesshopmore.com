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

Every step records who did it, on the photo and in the activity log.
"""

from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from accounts.identity import display_name
from accounts.models import User

from . import intake_log
from .models import PackageActivity, PackagePhoto
from .operations import record_activity

Status = PackagePhoto.Status
Action = PackageActivity.Action

MAX_AT_ONCE = 50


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
def assign(photo_ids, customer_id, user):
    """Say which customer these photos are for. Nothing is sent yet."""
    photos = _locked(photo_ids)
    _require_status(photos, Status.PENDING, Status.APPROVED, Status.REJECTED)
    customer = get_customer(customer_id)
    for photo in photos:
        _check_owner(photo, customer)
        if customer.role != User.Role.CUSTOMER and package_of(photo) is None:
            raise ValidationError({"customer": ["Choose a customer account."]})
    for photo in photos:
        photo.customer = customer
        photo.package = package_of(photo)
        photo.save(update_fields=["customer", "package"])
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
        photo.status = Status.REJECTED
        photo.rejected_by, photo.rejected_by_name, photo.rejected_at = user, display_name(user), now
        photo.rejection_reason = reason
        photo.save(
            update_fields=["status", "rejected_by", "rejected_by_name", "rejected_at", "rejection_reason"]
        )
    _log(photos, user, Action.PHOTOS_REJECTED, intake_log.Action.PACKAGE_PHOTOS_REJECTED, f"rejected: {reason}")
    return photos


@transaction.atomic
def send(photo_ids, customer_id, user, confirm):
    """Put approved photos on the customer's profile and tell them.

    `customer_id` and `confirm` are the reviewer's confirmation: the page asks
    "send these to <name>?" and sends back that name's id. If the photos turn
    out to be for somebody else by then, nothing is sent.
    """
    # Imported here: notifications imports warehouse while Django is starting.
    from notifications.services import notify_package_photos

    if confirm is not True:
        raise ValidationError({"confirm": ["Confirm before sending."]})
    photos = _locked(photo_ids)
    _require_status(photos, Status.APPROVED)
    customer = get_customer(customer_id)
    for photo in photos:
        known = customer_of(photo)
        if known is None:
            raise ValidationError({"customer": ["Assign these photos to a customer first."]})
        if known.pk != customer.pk:
            raise ValidationError({"customer": ["These photos are assigned to another customer."]})
        _check_owner(photo, customer)

    now = timezone.now()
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
        batches.setdefault((photo.package_id, "" if photo.package else photo.reference), []).append(photo)

    for rows in batches.values():
        notify_package_photos(customer, rows[0].package, [p.pk for p in rows], rows[0].reference)
    _log(photos, user, Action.PHOTOS_SENT, intake_log.Action.PACKAGE_PHOTOS_SENT, "sent to the customer")
    return photos
