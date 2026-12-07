"""The two doors to package photos. The rules are in photo_review.py.

Admins and warehouse managers:
    /api/staff/package-photos/                 GET groups (?status= ?search= ?page=)
    /api/staff/package-photos/customers/       GET ?q= customers by name or e-mail
    /api/staff/package-photos/<id>/file/       GET the image
    /api/staff/package-photos/assign/          POST {"photos": [ids], "customer": id}
    /api/staff/package-photos/approve/         POST {"photos": [ids]}
    /api/staff/package-photos/reject/          POST {"photos": [ids], "reason": "..."}
    /api/staff/package-photos/send/            POST {"photos": [ids], "customer": id, "confirm": true}

The signed-in customer, their own sent photos only:
    /api/package-photos/                       GET the list
    /api/package-photos/<id>/file/             GET the image (?download=1 to save it)
"""

from django.db.models import Q
from django.http import Http404
from django.shortcuts import get_object_or_404
from rest_framework import viewsets
from rest_framework.decorators import action
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from accounts.identity import display_name
from accounts.models import User
from staff.permissions import IsWarehouseManager

from . import photo_review
from .models import PackagePhoto
from .records import stream_photo

GROUPS_PER_PAGE = 10


def _person(user):
    return {"id": user.pk, "name": display_name(user), "email": user.email} if user else None


def _photo(photo):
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
    }


def _group_key(photo):
    """Photos of one shipment (or one intake sheet) are reviewed together."""
    package = photo_review.package_of(photo)
    if package is not None:
        return f"package-{package.pk}"
    return f"sheet-{photo.sheet_id}" if photo.sheet_id else f"photo-{photo.pk}"


def _group(key, photos):
    first = photos[0]
    package = photo_review.package_of(first)
    customer = next((c for c in map(photo_review.customer_of, photos) if c), None)
    return {
        "key": key,
        "intake_number": next((n for n in map(photo_review.intake_number, photos) if n), ""),
        "tracking_number": package.tracking_number if package else "",
        "shipment_id": package.pk if package else None,
        "customer": _person(customer),
        # A shipment's photos can only go to the shipment's own customer.
        "customer_fixed": package is not None,
        "photos": [_photo(photo) for photo in photos],
    }


class PhotoReviewViewSet(viewsets.ViewSet):
    permission_classes = [IsWarehouseManager]

    def list(self, request):
        photos = PackagePhoto.objects.all()
        wanted = request.query_params.get("status", "")
        if wanted in PackagePhoto.Status.values:
            photos = photos.filter(status=wanted)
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
            photos = photos.filter(pk__in=PackagePhoto.objects.filter(found).values("pk"))

        # Newest first, grouped; then one page of groups.
        groups = {}
        for photo in photo_review.with_relations(photos).order_by("-uploaded_at", "-id"):
            groups.setdefault(_group_key(photo), []).append(photo)
        page = request.query_params.get("page", "1")
        page = max(int(page), 1) if page.isdigit() else 1
        start = (page - 1) * GROUPS_PER_PAGE
        keys = list(groups)[start : start + GROUPS_PER_PAGE]
        return Response(
            {
                "count": len(groups),
                "page": page,
                "has_next": start + GROUPS_PER_PAGE < len(groups),
                # Oldest first inside a group, the order they were taken.
                "results": [_group(key, groups[key][::-1]) for key in keys],
            }
        )

    @action(detail=False, methods=["get"])
    def customers(self, request):
        """Find a customer by name or e-mail address."""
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
        return Response([_person(user) for user in found.order_by("first_name", "last_name", "pk")[:10]])

    @action(detail=True, methods=["get"])
    def file(self, request, pk=None):
        if not str(pk).isdigit():
            raise Http404
        return stream_photo(get_object_or_404(PackagePhoto, pk=pk))

    @action(detail=False, methods=["post"])
    def assign(self, request):
        photo_review.assign(request.data.get("photos"), request.data.get("customer"), request.user)
        return Response(status=204)

    @action(detail=False, methods=["post"])
    def approve(self, request):
        photo_review.approve(request.data.get("photos"), request.user)
        return Response(status=204)

    @action(detail=False, methods=["post"])
    def reject(self, request):
        photo_review.reject(request.data.get("photos"), request.user, request.data.get("reason"))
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
        response = stream_photo(photo)
        # Checked again on every request, so a withdrawn photo is not served
        # from the browser's cache to whoever signs in next.
        response["Cache-Control"] = "private, no-store"
        response["X-Content-Type-Options"] = "nosniff"
        if request.query_params.get("download") == "1":
            extension = photo.image.name.rsplit(".", 1)[-1]
            response["Content-Disposition"] = f'attachment; filename="package-photo-{photo.pk}.{extension}"'
        return response
