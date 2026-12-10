"""Warehouse submissions: what the floor has handed in, and what is left to do.

READ THIS FIRST
---------------
"Submit intake" on the intake page is the existing RELEASE of an intake sheet
(IntakeSheet.release). Nothing new is stored: a submission IS a released
sheet, with the photos the warehouse took of it (PackagePhoto). So the Admin
dashboard, the Worker dashboard, the intake sheet and Photo Review all look at
the same record, and cannot disagree. A draft is not released, so it is not
here.

THE STATUS (worked out from the sheet and its photos every time, never stored):

    needs_review    the manager has not looked yet (the sheet is awaiting
                    review), or a photo of it is still waiting to be approved
    needs_customer  reviewed, but nobody has said whose goods these are
    ready_to_send   a customer is assigned; photos are still to be sent (or
                    none has been sent yet)
    sent            a customer is assigned and nothing is left to send

A sheet sent back for correction is a draft again, so it leaves the queue; the
worker finds it under "corrections" with the manager's note. Photos rejected
and not yet replaced are feedback for the worker too.

WHO SEES WHAT
    admins and warehouse managers   every submission
    office staff                    every submission (read only)
    a warehouse worker              only the ones they submitted themselves
The customer sees none of this: they see only photos SENT to them
(photo_review.visible_to).

    GET /api/staff/submissions/   ?status= (needs_action (default), needs_review,
                                  needs_customer, ready_to_send, sent, all)
                                  ?search= ?page=
"""

from django.db.models import Q
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.identity import display_name
from staff.permissions import IsWarehouseOrStaff

from . import photo_review
from .models import IntakeSheet, PackagePhoto

Review = IntakeSheet.Review

NEEDS_REVIEW = "needs_review"
NEEDS_CUSTOMER = "needs_customer"
READY_TO_SEND = "ready_to_send"
SENT = "sent"
STATUSES = (NEEDS_REVIEW, NEEDS_CUSTOMER, READY_TO_SEND, SENT)
FILTERS = ("needs_action", "all", *STATUSES)

PAGE_SIZE = 20
# The newest this many submissions are looked at. The status is worked out in
# Python from the photos, so it cannot be filtered in the database.
SCAN_LIMIT = 500


def _tracking(sheet):
    if sheet.package is not None and sheet.package.tracking_number:
        return sheet.package.tracking_number
    return str((sheet.shipment_details or {}).get("tracking_number", "")).strip()


def _customer_of(sheet, photos):
    if sheet.customer is not None:
        return sheet.customer
    if sheet.package is not None and sheet.package.user is not None:
        return sheet.package.user
    return next((photo.customer for photo in photos if photo.customer is not None), None)


def status_of(sheet, photos, customer):
    """The one status a submission shows. Returns (status, counts)."""
    counts = photo_review.queue_state(photos, customer)["counts"]
    reviewed = sheet.review_status == Review.APPROVED or counts["sent"] > 0
    if not reviewed or counts["pending"]:
        return NEEDS_REVIEW, counts
    if customer is None:
        return NEEDS_CUSTOMER, counts
    if counts["approved"] or not counts["sent"]:
        return READY_TO_SEND, counts
    return SENT, counts


def _person(user):
    return {"id": user.pk, "name": display_name(user), "email": user.email} if user else None


def _row(sheet, photos):
    customer = _customer_of(sheet, photos)
    status, counts = status_of(sheet, photos, customer)
    sent = [photo for photo in photos if photo.status == PackagePhoto.Status.SENT and photo.sent_at]
    last_sent = max(sent, key=lambda photo: photo.sent_at, default=None)

    # What the worker has to act on: the manager's note, and rejected photos
    # nobody has replaced yet.
    feedback = []
    if sheet.review_status == Review.NEEDS_CORRECTION and sheet.review_note:
        feedback.append({"kind": "sheet", "text": sheet.review_note})
    replaced_after = {
        photo.pk
        for photo in photos
        if photo.status == PackagePhoto.Status.REJECTED
        and not any(
            other.status != PackagePhoto.Status.REJECTED
            and other.uploaded_at > (photo.rejected_at or photo.uploaded_at)
            for other in photos
        )
    }
    feedback += [
        {"kind": "photo", "photo": photo.pk, "text": photo.rejection_reason}
        for photo in photos
        if photo.pk in replaced_after
    ]

    return {
        "id": sheet.pk,
        "intake_number": sheet.label,
        "tracking_number": _tracking(sheet),
        "submitted_by": sheet.released_by_signature or display_name(sheet.released_by),
        "submitted_by_id": sheet.released_by_id,
        "submitted_at": sheet.released_at,
        "status": status,
        "review_status": sheet.review_status,
        "customer": _person(customer),
        "counts": {**counts, "total": len(photos), "remaining": counts["pending"] + counts["approved"]},
        "last_sent_at": last_sent.sent_at if last_sent else None,
        "last_sent_by": last_sent.sent_by_name if last_sent else "",
        "feedback": feedback,
    }


def _photos_by_sheet(sheets):
    """Each sheet's photos, in one query: its own, and its shipment's."""
    by_sheet = {sheet.pk: [] for sheet in sheets}
    package_ids = {sheet.package_id for sheet in sheets if sheet.package_id}
    wanted = Q(sheet_id__in=by_sheet) | Q(package_id__in=package_ids)
    photos = list(PackagePhoto.objects.filter(wanted).select_related("customer"))
    for sheet in sheets:
        by_sheet[sheet.pk] = [
            photo
            for photo in photos
            if photo.sheet_id == sheet.pk or (sheet.package_id and photo.package_id == sheet.package_id)
        ]
    return by_sheet


def _scope(user, queryset):
    """Workers see what they submitted; managers, admins and the office see all."""
    if user.can_manage_warehouse or user.is_staff:
        return queryset
    return queryset.filter(released_by=user)


def build(user, params):
    wanted = params.get("status") or "needs_action"
    if wanted not in FILTERS:
        raise ValidationError({"status": ["Not a status the list knows."]})
    page = params.get("page") or "1"
    if not str(page).isdigit() or int(page) < 1:
        raise ValidationError({"page": ["Must be a page number."]})
    page = int(page)

    base = IntakeSheet.objects.select_related("customer", "package__user", "released_by")
    submitted = _scope(user, base.filter(status=IntakeSheet.Status.RELEASED, archived_at__isnull=True))
    term = (params.get("search") or "").strip()
    if term:
        submitted = submitted.filter(
            Q(reference__icontains=term)
            | Q(package__tracking_number__icontains=term)
            | Q(released_by_signature__icontains=term)
            | Q(customer__first_name__icontains=term)
            | Q(customer__last_name__icontains=term)
            | Q(customer__email__icontains=term)
        ).distinct()
    sheets = list(submitted.order_by("-released_at", "-id")[:SCAN_LIMIT])
    photos = _photos_by_sheet(sheets)
    rows = [_row(sheet, photos[sheet.pk]) for sheet in sheets]

    summary = {status: sum(row["status"] == status for row in rows) for status in STATUSES}
    summary["needs_action"] = len(rows) - summary[SENT]
    summary["all"] = len(rows)
    if wanted == "needs_action":
        rows = [row for row in rows if row["status"] != SENT]
    elif wanted != "all":
        rows = [row for row in rows if row["status"] == wanted]

    start = (page - 1) * PAGE_SIZE
    answer = {
        "count": len(rows),
        "page": page,
        "has_next": len(rows) > start + PAGE_SIZE,
        "summary": summary,
        "results": rows[start : start + PAGE_SIZE],
    }
    if page == 1 and not user.can_manage_warehouse and not user.is_staff:
        answer["corrections"] = corrections(user)
    return answer


def corrections(user):
    """The worker's own sheets the manager sent back: drafts again, with a note."""
    sheets = list(
        IntakeSheet.objects.select_related("customer", "package__user", "released_by").filter(
            released_by=user,
            status=IntakeSheet.Status.DRAFT,
            review_status=Review.NEEDS_CORRECTION,
            archived_at__isnull=True,
        )
    )
    return [
        {
            "id": sheet.pk,
            "intake_number": sheet.label,
            "tracking_number": _tracking(sheet),
            "note": sheet.review_note,
            "reviewed_by": sheet.reviewed_by_signature or display_name(sheet.reviewed_by),
            "reviewed_at": sheet.reviewed_at,
        }
        for sheet in sheets
    ]


class SubmissionsView(APIView):
    """GET: the submitted intakes this account may see (see the module docstring)."""

    permission_classes = [IsWarehouseOrStaff]

    def get(self, request):
        return Response(build(request.user, request.query_params))
