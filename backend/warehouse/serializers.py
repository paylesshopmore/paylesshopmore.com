"""The intake sheet over the wire, and what "finished" means for one.

Two jobs live here. The serializer is the ordinary one; `missing_for_release`
is the interesting one, and it is the reason a sheet has a draft state at all.
"""

from django.db import transaction
from django.utils import timezone
from rest_framework import serializers

from .models import IntakeSheet, IntakeSheetPhoto, Measurement, measurement_totals

# What has to be filled in before a sheet may be handed over.
#
# Deliberately short. Every field on the form matters to somebody, but a list
# that demands all of them is a list people work around - they type a dot in
# the box to get past it, and the sheet is then worse than one with an honest
# gap. These are the answers without which the office cannot start: when the
# goods arrived, how many there are, how they are going, and where.
# received_on ("Datum aanname goederen") is not asked any more: the server fills
# it in - see IntakeSheetSerializer.create and IntakeSheet.release.
#
# Transportwijze (sea or air) is not on the list: the office decides it, not
# the floor (see can_assign_freight), so a sheet can be handed over before it
# is chosen - the office then assigns it on the sheet or on the package.
REQUIRED_FOR_RELEASE = {
    "colli_count": "Aantal colli",
    "destination": "Bestemming",
}

# What a scanned label's "Shipment details" may hold (IntakeSheet.
# shipment_details). The same keys as SHIPMENT_DETAILS in
# frontend/src/ocr/labelFields.js - change both together.
SHIPMENT_DETAIL_KEYS = (
    "tracking_number",
    "ship_date",
    "shipment_reference",
    "reference",
    "purchase_order",
    "invoice",
    "department",
    "origin_id",
    "carrier",
    "service",
)

# Generous ceilings for what a label can carry, so a broken client cannot
# store a novel in the sheet's row.
MAX_LABEL_SCANS = 20
MAX_LINES_PER_SCAN = 120
MAX_LINE_LENGTH = 300


def can_assign_freight(user):
    """Only the office (and admins) decide whether a sheet goes by sea or air.

    A warehouse worker or warehouse manager sees the choice but cannot make
    it. Enforced in IntakeSheetViewSet.perform_create/perform_update; the
    page only hides the dropdown.
    """
    return bool(user and user.is_authenticated and user.is_active and user.is_staff)

# The three Ja / Nee boxes. Kept apart from the list above because blank is a
# real state for them rather than an empty string that means nothing - and
# because "nobody checked for damage" is exactly what must not travel quietly
# to the office as part of a finished sheet.
REQUIRED_CHECKS = {
    "packed_well": "Goed ingepakt?",
    "damage_present": "Schade aanwezig?",
    "address_label_present": "Adreslabel aanwezig?",
}


def missing_for_release(sheet):
    """The labels of everything still unanswered on a sheet, in form order.

    Returns a list, empty when the sheet is ready. A list rather than a
    boolean so the dashboard can name the boxes instead of saying "incomplete"
    and leaving somebody to hunt down a form with thirty fields on it.
    """
    missing = [
        label
        for field, label in REQUIRED_FOR_RELEASE.items()
        if getattr(sheet, field) in (None, "")
    ]

    missing += [
        label for field, label in REQUIRED_CHECKS.items() if not getattr(sheet, field)
    ]

    # Verpakking counts as answered either by a choice or, for "anders", by
    # the words written on the line after it.
    if not sheet.packaging:
        missing.append("Verpakking")
    elif sheet.packaging == IntakeSheet.Packaging.OTHER and not sheet.packaging_other:
        missing.append("Verpakking (anders)")

    # At least one line with all four numbers on it. The office prices a
    # shipment from these, and a sheet that says "4 colli" and nothing about
    # their size is a phone call back to the warehouse.
    if not any(line.complete for line in sheet.measurements.all()):
        missing.append("Afmetingen & gewicht")

    return missing


class ScannedPackageSerializer(serializers.Serializer):
    """The little a scanner needs to show about a shipment it recognised.

    Enough to confirm the right box is in front of you - the tracking number
    and whose it is - and no more. This is read on a phone held in one hand,
    and it is read to answer one question: start the intake, or scan again.
    """

    id = serializers.IntegerField(read_only=True)
    tracking_number = serializers.CharField(read_only=True)
    destination = serializers.CharField(source="destination_label", read_only=True)
    customer = serializers.SerializerMethodField()

    def get_customer(self, obj):
        user = obj.user
        return user.get_full_name() or user.email if user else ""


class ScannedBookingSerializer(serializers.Serializer):
    """The same, for a booking form somebody filled in on the website."""

    id = serializers.IntegerField(read_only=True)
    shipping_number = serializers.CharField(read_only=True)
    destination = serializers.CharField(source="destination_label", read_only=True)
    sender = serializers.CharField(source="sender_name", read_only=True)
    recipient = serializers.CharField(source="recipient_name", read_only=True)


class MeasurementSerializer(serializers.ModelSerializer):
    """One measured line, with what it works out to."""

    volume_m3 = serializers.DecimalField(
        max_digits=10, decimal_places=3, read_only=True
    )
    total_weight_kg = serializers.DecimalField(
        max_digits=10, decimal_places=2, read_only=True
    )
    complete = serializers.BooleanField(read_only=True)
    # Writable and optional: a piece that already exists is sent back with its
    # id so a save UPDATES that record instead of replacing it. A printed label
    # points at a piece, and re-saving the sheet must never make a new one.
    id = serializers.IntegerField(required=False)

    class Meta:
        model = Measurement
        fields = [
            "id",
            "quantity",
            "packaging",
            "length_cm",
            "width_cm",
            "height_cm",
            "weight_kg",
            "volumetric_weight_kg",
            "chargeable_weight_kg",
            "weight_unit",
            "dimension_unit",
            "note",
            "complete",
            "volume_m3",
            "total_weight_kg",
        ]


class IntakeSheetPhotoSerializer(serializers.ModelSerializer):
    """A photo on an intake sheet, as the form lists it."""

    url = serializers.SerializerMethodField()
    taken_by = serializers.SerializerMethodField()

    class Meta:
        model = IntakeSheetPhoto
        fields = ["id", "url", "uploaded_at", "taken_by"]
        read_only_fields = fields

    def get_url(self, obj):
        return f"/staff/intake/{obj.sheet_id}/photos/{obj.pk}/"

    def get_taken_by(self, obj):
        if obj.worker_name:
            return obj.worker_name
        if obj.worker is None:
            return None
        return obj.worker.get_full_name() or obj.worker.get_username()


class IntakeSheetSerializer(serializers.ModelSerializer):
    """One sheet, as the dashboard reads and writes it.

    Everything about the handover itself is read-only here. Releasing is a
    state change with an e-mail hanging off it, not a field somebody can PATCH
    to "released" - see the release action on the viewset.
    """

    # The Dutch words the form prints, so the dashboard does not keep its own
    # copy of a list the model already owns.
    status_display = serializers.CharField(source="get_status_display", read_only=True)
    freight_display = serializers.CharField(
        source="get_freight_display", read_only=True
    )
    packaging_display = serializers.CharField(
        source="get_packaging_display", read_only=True
    )

    label = serializers.CharField(read_only=True)
    released = serializers.BooleanField(read_only=True)

    created_by_name = serializers.SerializerMethodField()
    released_by_name = serializers.SerializerMethodField()

    # What the Release button needs to know before it is pressed, computed on
    # the server so the browser and the server cannot disagree about whether a
    # sheet is finished.
    missing = serializers.SerializerMethodField()

    # The measured lines, written as a whole list: what is sent replaces what
    # was there. A sheet has a handful of lines at most, and a list the form
    # sends back complete cannot drift out of step with the one on screen the
    # way a row-by-row API can when a save fails halfway.
    measurements = MeasurementSerializer(many=True, required=False)
    totals = serializers.SerializerMethodField()
    # What the linked shipment says it weighs, for the office to hold against
    # what the scale said. Shown side by side and never overwritten - which
    # one to bill is somebody's decision, not this serializer's.
    declared_weight_kg = serializers.DecimalField(
        source="package.weight_kg",
        max_digits=8,
        decimal_places=3,
        read_only=True,
        default=None,
    )
    # Whether the person asking may choose sea or air. The page shows a
    # dropdown when true and a read-only label when false; the server holds
    # the rule either way.
    can_assign_freight = serializers.SerializerMethodField()
    customer = serializers.SerializerMethodField()
    quality_status = serializers.SerializerMethodField()
    reviewed_by_name = serializers.SerializerMethodField()
    # Set by a manager's review only (review-decision), never by a form save.
    review_status = serializers.CharField(read_only=True)
    review_note = serializers.CharField(read_only=True)
    reviewed_at = serializers.DateTimeField(read_only=True)
    # The intake number (7, shown as "007"): given by the server, never typed.
    number = serializers.IntegerField(read_only=True)
    number_display = serializers.CharField(read_only=True)
    # Put away by a manager (warehouse/intake_numbers.py archive).
    archived = serializers.BooleanField(read_only=True)
    archived_at = serializers.DateTimeField(read_only=True)
    archive_reason = serializers.CharField(read_only=True)
    # What the person asking may do with this sheet, so the page only shows
    # buttons that will work. The server checks again on every request.
    permissions = serializers.SerializerMethodField()

    class Meta:
        model = IntakeSheet
        fields = [
            "id",
            "number",
            "number_display",
            "status",
            "status_display",
            "label",
            "released",
            "missing",
            "reference",
            # Ophalen
            "pickup",
            "upper_floor",
            "employees",
            "pickup_location",
            "received_on",
            # Inpakken
            "packing_required",
            "pallet_box",
            "volume_m3",
            # Checks
            "packed_well",
            "damage_present",
            "address_label_present",
            "check_notes",
            # Consignment
            "supplier",
            "sender",
            "destination",
            "recipient",
            "notes",
            # Goods
            "colli_count",
            "packaging",
            "packaging_display",
            "packaging_other",
            "dimensions_weight",
            "measurements",
            "totals",
            "declared_weight_kg",
            "freight",
            "freight_display",
            "can_assign_freight",
            "shipment_details",
            "label_scans",
            "employee_name",
            # Links
            "booking",
            "package",
            # Whose goods: {id, name, customer_code} or null (see
            # warehouse/customers.py). Set through assign-customer only.
            "customer",
            # The manager's review (warehouse/review.py): the one status the
            # sheet shows, and the manager's note when it was sent back.
            "quality_status",
            "review_status",
            "review_note",
            "reviewed_by_name",
            "reviewed_at",
            # Archived by a manager
            "archived",
            "archived_at",
            "archive_reason",
            "permissions",
            # Provenance
            "created_by_name",
            "released_by_name",
            "released_at",
            "emailed_at",
            "revision",
            "created_at",
            "updated_at",
        ]
        read_only_fields = [
            "id",
            "status",
            "released_at",
            "emailed_at",
            "revision",
            "created_at",
            "updated_at",
            # The signature at the bottom of the form. Read-only here rather
            # than merely defaulted: it is whoever is signed in, and a box
            # somebody can type another name into is not a signature. Set
            # once, on create, by the viewset.
            "employee_name",
        ]

    def get_permissions(self, obj):
        from .intake_numbers import is_empty, may_correct, may_edit

        request = self.context.get("request")
        user = request.user if request else None
        manager = bool(getattr(user, "can_manage_warehouse", False))
        return {
            # Change the boxes (a draft that is not archived).
            "edit": bool(user) and not obj.released and not obj.archived and may_edit(user, obj),
            # Reopen a released sheet.
            "reopen": bool(user) and obj.released and not obj.archived and may_correct(user),
            # Delete: managers only, and only an EMPTY sheet (nothing on it).
            # The server checks again at the moment of deleting.
            "delete": manager and not obj.released and not obj.archived and is_empty(obj),
            # Delete a sheet WITH information on it: admins only, with a warning.
            "delete_any": bool(getattr(user, "is_admin", False)),
            "archive": manager and not obj.archived,
            "unarchive": manager and obj.archived,
        }

    def get_quality_status(self, obj):
        # Imported here: review.py imports this module.
        from .review import quality_status

        return quality_status(obj)

    def get_reviewed_by_name(self, obj):
        user = obj.reviewed_by
        if obj.reviewed_by_signature:
            return obj.reviewed_by_signature
        return (user.get_full_name() or user.email) if user else ""

    def get_customer(self, obj):
        customer = obj.customer
        if customer is None:
            return None
        return {
            "id": customer.pk,
            "name": customer.get_full_name() or customer.email,
            "customer_code": customer.customer_code,
        }

    def get_missing(self, obj):
        return missing_for_release(obj)

    def get_can_assign_freight(self, obj):
        request = self.context.get("request")
        return can_assign_freight(request.user if request else None)

    def get_totals(self, obj):
        # The sheet's freight, else the one the office gave the package.
        freight = obj.freight or (obj.package.freight if obj.package_id else "")
        totals = measurement_totals(list(obj.measurements.all()), freight)
        # Strings, like every other decimal DRF sends, so the browser never
        # sees 2.3100000000000001.
        return {
            key: (str(value) if value is not None and key != "colli" else value)
            for key, value in totals.items()
        }

    def validate_reference(self, value):
        # Imported here, like the other bookings imports in this app.
        from bookings.models import ShippingNumberSequence

        error = ShippingNumberSequence.typed_error(value)
        if error:
            raise serializers.ValidationError(error)
        return value

    def create(self, validated_data):
        lines = validated_data.pop("measurements", None)
        # "Datum aanname goederen": the day the sheet is started, unless the
        # caller gave one. The form no longer asks for it.
        if not validated_data.get("received_on"):
            validated_data["received_on"] = timezone.localdate()

        with transaction.atomic():
            sheet = super().create(validated_data)
            if lines is not None:
                self._replace_measurements(sheet, lines)

        return sheet

    def update(self, instance, validated_data):
        lines = validated_data.pop("measurements", None)

        with transaction.atomic():
            sheet = super().update(instance, validated_data)
            if lines is not None:
                self._replace_measurements(sheet, lines)

        return sheet

    def _replace_measurements(self, sheet, lines):
        """Swap the sheet's lines for these, and carry the totals across.

        Once there are lines, Aantal colli and Aantal kuub are worked out from
        them rather than typed. Both fields stay on the sheet - the e-mail, the
        list and the release check all read them - but a number that can be
        calculated is a number that should not be able to disagree with the
        lines it came from.
        """
        # Pieces that arrive with the id of one of this sheet's own rows keep
        # that row (and so their identity); the rest are new; rows that were
        # not sent back are gone. An id of another sheet, or one repeated in
        # the same list, simply counts as a new piece.
        existing = {row.pk: row for row in sheet.measurements.all()}
        kept = set()
        for index, line in enumerate(lines):
            line = dict(line)
            pk = line.pop("id", None)
            row = existing.get(pk) if pk not in kept else None
            if row is None:
                Measurement.objects.create(sheet=sheet, position=index, **line)
                continue
            for field, value in line.items():
                setattr(row, field, value)
            row.position = index
            row.save()
            kept.add(pk)
        sheet.measurements.exclude(pk__in=kept).filter(pk__in=existing.keys()).delete()

        # Dropped so the next read sees the rows just written rather than a
        # prefetch taken before them.
        getattr(sheet, "_prefetched_objects_cache", {}).pop("measurements", None)

        if not lines:
            return

        totals = measurement_totals(list(sheet.measurements.all()))
        sheet.colli_count = totals["colli"]
        update = ["colli_count", "updated_at"]

        # The sheet's Packaging follows its pieces: the kind most of them
        # have (the first wins a tie), so the two never disagree.
        kinds = {}
        for row in sheet.measurements.all():
            if row.packaging:
                kinds[row.packaging] = kinds.get(row.packaging, 0) + row.quantity
        if kinds:
            sheet.packaging = max(kinds, key=kinds.get)
            update.append("packaging")

        if totals["volume_m3"] is not None:
            sheet.volume_m3 = totals["volume_m3"]
            update.append("volume_m3")

        sheet.save(update_fields=update)

    def _name(self, user):
        if user is None:
            return ""
        return user.get_full_name() or user.email

    def get_created_by_name(self, obj):
        return self._name(obj.created_by)

    def get_released_by_name(self, obj):
        return obj.released_by_signature or self._name(obj.released_by)

    def validate_shipment_details(self, value):
        """Known keys only, each a short piece of text (blank ones dropped)."""
        if not isinstance(value, dict):
            raise serializers.ValidationError("Expected an object.")
        unknown = sorted(set(value) - set(SHIPMENT_DETAIL_KEYS))
        if unknown:
            raise serializers.ValidationError(f"Unknown field(s): {', '.join(unknown)}.")
        cleaned = {}
        for key, text in value.items():
            if text is None:
                continue
            if not isinstance(text, str):
                raise serializers.ValidationError({key: "Must be text."})
            text = text.strip()
            if len(text) > 255:
                raise serializers.ValidationError({key: "At most 255 characters."})
            if text:
                cleaned[key] = text
        return cleaned

    def validate_label_scans(self, value):
        """A list of {"lines": [...], "source": "ai"|"device", "read_at": "..."}."""
        if not isinstance(value, list):
            raise serializers.ValidationError("Expected a list.")
        if len(value) > MAX_LABEL_SCANS:
            raise serializers.ValidationError(f"At most {MAX_LABEL_SCANS} scans per sheet.")
        cleaned = []
        for scan in value:
            if not isinstance(scan, dict) or not isinstance(scan.get("lines"), list):
                raise serializers.ValidationError("Each scan needs a list of lines.")
            lines = scan["lines"]
            if len(lines) > MAX_LINES_PER_SCAN or not all(isinstance(line, str) for line in lines):
                raise serializers.ValidationError(
                    f"A scan has at most {MAX_LINES_PER_SCAN} lines of text."
                )
            if any(len(line) > MAX_LINE_LENGTH for line in lines):
                raise serializers.ValidationError(
                    f"A line is at most {MAX_LINE_LENGTH} characters."
                )
            source = scan.get("source", "")
            if source not in ("ai", "device", ""):
                raise serializers.ValidationError("A scan's source is 'ai' or 'device'.")
            read_at = scan.get("read_at", "")
            if not isinstance(read_at, str) or len(read_at) > 40:
                raise serializers.ValidationError("read_at must be a date and time.")
            entry = {"lines": lines, "source": source, "read_at": read_at}
            # What the reader made of it, so a later correction shows (checks.py).
            fields = scan.get("fields")
            if isinstance(fields, dict):
                entry["fields"] = {
                    name: str(fields.get(name) or "")[:MAX_LINE_LENGTH]
                    for name in ("courier", "tracking_number", "recipient", "reference")
                }
            cleaned.append(entry)
        return cleaned

    def validate(self, attrs):
        """Only what would be wrong however incomplete the sheet is.

        A draft is allowed to be half-written - that is what a draft is for,
        and a form that refuses to save until it is perfect is a form somebody
        fills in on paper first. So the emptiness checks are not here; they
        are in missing_for_release, and they bite once, at the release.

        What is checked here is the pair of fields that can contradict each
        other: a write-in packaging with no choice of "anders" against it is a
        line nobody will read.
        """
        instance = self.instance
        packaging = attrs.get(
            "packaging", instance.packaging if instance else ""
        )
        other = attrs.get(
            "packaging_other", instance.packaging_other if instance else ""
        )

        if other and packaging and packaging != IntakeSheet.Packaging.OTHER:
            raise serializers.ValidationError(
                {
                    "packaging_other": (
                        "Only fill this in when Verpakking is set to Anders."
                    )
                }
            )

        return attrs


class ProductCountSerializer(serializers.Serializer):
    """One confirmed count from the "Products received" box on an intake
    sheet: which order line, and how many units were in this delivery."""

    product = serializers.IntegerField(min_value=1)
    quantity = serializers.IntegerField(min_value=0)


class ProductCountsSerializer(serializers.Serializer):
    """The body of PUT /api/staff/intake/<id>/products/: {"counts": [...]}.
    The rules beyond "whole numbers" are in warehouse/receipts.py."""

    counts = ProductCountSerializer(many=True, allow_empty=False)
