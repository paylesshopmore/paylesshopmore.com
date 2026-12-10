"""The two doors to package photos. The rules are in photo_review.py.

Admins and warehouse managers:
    /api/staff/package-photos/                 GET groups (?state= ?search= ?page= ?sheet=)
                                               state: needs_action (default), needs_review,
                                               needs_customer, ready_to_send,
                                               needs_replacement, sent, all
    /api/staff/package-photos/customers/       GET ?q= customers by name or e-mail (rate-limited)
    /api/staff/package-photos/<id>/file/       GET the image
    /api/staff/package-photos/assign/          POST {"photos": [ids], "customer": id, "matched_by"?: "..."}
    /api/staff/package-photos/approve/         POST {"photos": [ids]}
    /api/staff/package-photos/reject/          POST {"photos": [ids], "reason": "..."}
    /api/staff/package-photos/undo-reject/     POST {"photos": [ids]}  (just after rejecting)
    /api/staff/package-photos/send/            POST {"photos": [ids], "customer": id, "confirm": true}

The signed-in customer, their own sent photos only:
    /api/package-photos/                       GET the list
    /api/package-photos/<id>/file/             GET the image (?download=1 to save it)
"""

import io

from django.db.models import Q
from django.http import Http404, HttpResponse
from django.shortcuts import get_object_or_404
from PIL import Image, ImageOps
from rest_framework import viewsets
from rest_framework.decorators import action
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle

from accounts.identity import display_name
from accounts.models import User
from staff.permissions import IsWarehouseManager

from . import checks, photo_review
from .models import IntakeSheet, PackagePhoto
from .records import stream_photo

GROUPS_PER_PAGE = 10
# "needs_action" is every package that still has a photo task; "all" is everything.
FILTERS = ("needs_action", "all", *photo_review.STATES)


class PhotoCustomerSearchThrottle(UserRateThrottle):
    """Customer lookups are typed one letter at a time, so they get their own
    per-account budget: roomy for a person, useless for walking the customer
    list. See settings 'photo_customer_search'."""

    scope = "photo_customer_search"


def _person(user):
    return {"id": user.pk, "name": display_name(user), "email": user.email} if user else None


def _candidate(user):
    """A customer as the picker shows them: enough to tell two Ana Jansens apart."""
    address = user.addresses.filter(is_default=True).first() or user.addresses.first()
    return {
        **_person(user),
        "code": user.customer_code,
        "city": address.city if address else "",
    }


def _suggestion(sheet):
    """The customer the label scan points at, with the evidence. Links nothing."""
    if sheet is None:
        return None
    result = checks.suggest_customers(sheet)
    if not result["suggestions"]:
        return None
    best = result["suggestions"][0]
    customer = best["customer"]
    return {
        "id": customer["id"],
        "name": customer["name"],
        "code": customer.get("customer_code", ""),
        "email": customer["email"],  # masked by describe(): enough to recognise them
        "city": customer.get("city", ""),
        "strong": best["strong"],
        "reasons": best["reasons"],
    }


def _photo(photo, user=None):
    return {
        "id": photo.pk,
        "url": f"/staff/package-photos/{photo.pk}/file/",
        "status": photo.status,
        "uploaded_at": photo.uploaded_at,
        "worker": photo.worker_name,
        "worker_id": photo.worker_id,
        "approved_by": photo.approved_by_name,
        "approved_at": photo.approved_at,
        "sent_by": photo.sent_by_name,
        "sent_at": photo.sent_at,
        "rejected_by": photo.rejected_by_name,
        "rejected_at": photo.rejected_at,
        "rejection_reason": photo.rejection_reason,
        # The Undo toast: only the reviewer who just rejected it, and only
        # while that is still safe (photo_review.can_reverse).
        "can_undo": bool(user) and photo_review.can_reverse(photo, user),
    }


def _group_key(photo):
    """Photos of one shipment (or one intake sheet) are reviewed together."""
    package = photo_review.package_of(photo)
    if package is not None:
        return f"package-{package.pk}"
    return f"sheet-{photo.sheet_id}" if photo.sheet_id else f"photo-{photo.pk}"


def _matches(wanted, queue):
    """Does a package with this queue state belong in the chosen filter?

    A package with several tasks shows under each of them: "Needs review" also
    lists one that is waiting for a customer on its other photos. "Sent" is
    only the packages with nothing left to do.
    """
    if wanted == "all":
        return True
    if wanted == "needs_action":
        return queue["needs_action"]
    if wanted == photo_review.SENT:
        return not queue["needs_action"]
    return wanted in queue["tasks"]


def _group(key, photos, user):
    first = photos[0]
    package = photo_review.package_of(first)
    sheet = next((s for s in map(photo_review.sheet_of, photos) if s), None)
    customer = next((c for c in map(photo_review.customer_of, photos) if c), None)
    queue = photo_review.queue_state(photos, customer)
    return {
        "key": key,
        "intake_number": next((n for n in map(photo_review.intake_number, photos) if n), ""),
        "sheet_id": sheet.pk if sheet else None,
        "tracking_number": package.tracking_number if package else "",
        "shipment_id": package.pk if package else None,
        "customer": _person(customer),
        # A shipment's photos can only go to the shipment's own customer.
        "customer_fixed": package is not None,
        "state": queue["state"],
        "tasks": queue["tasks"],
        "needs_action": queue["needs_action"],
        "counts": queue["counts"],
        # Whom the label scan points at, while nobody has been chosen.
        "suggestion": _suggestion(sheet) if customer is None else None,
        "photos": [_photo(photo, user) for photo in photos],
    }


class PhotoReviewViewSet(viewsets.ViewSet):
    permission_classes = [IsWarehouseManager]

    def list(self, request):
        photos = PackagePhoto.objects.all()
        wanted = request.query_params.get("state", "all")
        if wanted not in FILTERS:
            wanted = "all"
        sheet_id = request.query_params.get("sheet", "")
        if sheet_id.isdigit():
            # One intake sheet: its own photos, and its shipment's (Submissions).
            sheet_package = IntakeSheet.objects.filter(pk=sheet_id).values_list("package_id", flat=True).first()
            photos = photos.filter(Q(sheet_id=sheet_id) | Q(package_id=sheet_package or 0))
        term = request.query_params.get("search", "").strip()
        if term:
            found = Q()
            for field in (
                "reference", "worker_name", "sheet__reference", "package__tracking_number",
                "package__intake_sheets__reference",
                "customer__email", "customer__first_name", "customer__last_name",
                "package__user__email", "package__user__first_name", "package__user__last_name",
                "sheet__customer__email", "sheet__customer__first_name", "sheet__customer__last_name",
            ):
                found |= Q(**{f"{field}__icontains": term})
            hits = PackagePhoto.objects.filter(found)
            # A package is found as a whole: its state depends on ALL its photos.
            photos = photos.filter(
                Q(pk__in=hits.values("pk"))
                | Q(package_id__in=hits.exclude(package=None).values("package_id"))
                | Q(sheet_id__in=hits.exclude(sheet=None).values("sheet_id"))
            )

        # Newest first, grouped; then the state filter, then one page of groups.
        groups = {}
        for photo in photo_review.with_relations(photos).order_by("-uploaded_at", "-id"):
            groups.setdefault(_group_key(photo), []).append(photo)
        kept = {}
        for key, rows in groups.items():
            rows = rows[::-1]  # oldest first inside a group, the order they were taken
            queue = photo_review.queue_state(
                rows, next((c for c in map(photo_review.customer_of, rows) if c), None)
            )
            if _matches(wanted, queue):
                kept[key] = rows
        page = request.query_params.get("page", "1")
        page = max(int(page), 1) if page.isdigit() else 1
        start = (page - 1) * GROUPS_PER_PAGE
        keys = list(kept)[start : start + GROUPS_PER_PAGE]
        return Response(
            {
                "count": len(kept),
                "page": page,
                "has_next": start + GROUPS_PER_PAGE < len(kept),
                "results": [_group(key, kept[key], request.user) for key in keys],
            }
        )

    @action(detail=False, methods=["get"], throttle_classes=[UserRateThrottle, PhotoCustomerSearchThrottle])
    def customers(self, request):
        """Find a customer by name or e-mail address.

        Managers and admins only (the viewset's permission), at least two
        letters, ten answers at most, and rate-limited per account.
        """
        words = request.query_params.get("q", "").split()
        if sum(len(word) for word in words) < 2:
            return Response([])
        found = User.objects.filter(
            role=User.Role.CUSTOMER, is_active=True, anonymised_at__isnull=True
        )
        # Every word must match something, so "ana jansen" finds Ana Jansen.
        for word in words[:5]:
            found = found.filter(
                Q(first_name__icontains=word) | Q(last_name__icontains=word) | Q(email__icontains=word)
            )
        found = found.prefetch_related("addresses").order_by("first_name", "last_name", "pk")
        return Response([_candidate(user) for user in found[:10]])

    @action(detail=True, methods=["get"])
    def file(self, request, pk=None):
        if not str(pk).isdigit():
            raise Http404
        return stream_photo(get_object_or_404(PackagePhoto, pk=pk))

    @action(detail=False, methods=["post"])
    def assign(self, request):
        photo_review.assign(
            request.data.get("photos"),
            request.data.get("customer"),
            request.user,
            matched_by=request.data.get("matched_by", ""),
        )
        return Response(status=204)

    @action(detail=False, methods=["post"])
    def approve(self, request):
        photo_review.approve(request.data.get("photos"), request.user)
        return Response(status=204)

    @action(detail=False, methods=["post"])
    def reject(self, request):
        photo_review.reject(request.data.get("photos"), request.user, request.data.get("reason"))
        return Response(status=204)

    @action(detail=False, methods=["post"], url_path="undo-reject")
    def undo_reject(self, request):
        photo_review.reverse_rejection(request.data.get("photos"), request.user)
        return Response(status=204)

    @action(detail=False, methods=["post"])
    def send(self, request):
        photo_review.send(
            request.data.get("photos"),
            request.data.get("customer"),
            request.user,
            request.data.get("confirm"),
        )
        return Response(status=204)


def _without_metadata(photo):
    """The customer's copy of a photo: the picture, none of the camera's notes.

    A phone writes where and when a photo was taken (GPS, device, time) into
    the file. The warehouse keeps the original; the customer gets a re-saved
    copy with that left out. A file Pillow cannot read is not served at all
    rather than served with its metadata.
    """
    try:
        with photo.image.open("rb") as handle, Image.open(handle) as source:
            image = ImageOps.exif_transpose(source)  # keep it upright before the tag goes
            out = io.BytesIO()
            kind = (source.format or "JPEG").upper()
            # Pillow writes no EXIF, GPS or text chunks unless asked to, so a
            # plain re-save is the copy without them.
            image.save(out, format=kind, **({"quality": 90} if kind == "JPEG" else {}))
    except FileNotFoundError as error:
        raise Http404("This photo is missing.") from error
    except (OSError, ValueError) as error:
        raise Http404("This photo cannot be shown.") from error
    return out.getvalue(), kind


class MyPackagePhotosViewSet(viewsets.ViewSet):
    """The signed-in customer's own photos. Somebody else's is a 404."""

    permission_classes = [IsAuthenticated]

    def list(self, request):
        photos = (
            photo_review.visible_to(request.user)
            .select_related("package")
            .order_by("-sent_at", "id")
        )
        return Response(
            [
                {
                    "id": photo.pk,
                    "url": f"/package-photos/{photo.pk}/file/",
                    "download_url": f"/package-photos/{photo.pk}/file/?download=1",
                    "tracking_number": photo.package.tracking_number if photo.package else "",
                    "intake_number": photo.reference,
                    "uploaded_at": photo.uploaded_at,
                    "sent_at": photo.sent_at,
                }
                for photo in photos
            ]
        )

    @action(detail=True, methods=["get"])
    def file(self, request, pk=None):
        if not str(pk).isdigit():
            raise Http404
        photo = get_object_or_404(photo_review.visible_to(request.user), pk=pk)
        # Authorised above (sent, to this customer); only then is the file read.
        body, kind = _without_metadata(photo)
        response = HttpResponse(body, content_type=f"image/{kind.lower()}")
        # Checked again on every request, so a withdrawn photo is not served
        # from the browser's cache to whoever signs in next.
        response["Cache-Control"] = "private, no-store"
        response["X-Content-Type-Options"] = "nosniff"
        if request.query_params.get("download") == "1":
            extension = photo.image.name.rsplit(".", 1)[-1]
            response["Content-Disposition"] = f'attachment; filename="package-photo-{photo.pk}.{extension}"'
        return response
