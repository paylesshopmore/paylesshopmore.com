"""The warehouse assistant's checks: what on the floor still needs a person.

READ THIS FIRST
---------------
Four lists, each with a count on the warehouse home page:

    duplicates     two intake sheets with the same courier and tracking number
    unassigned     goods nobody has put under a customer yet
    measurements   goods with a length, width, height or weight missing
    invoices       measured shipments without a sent invoice

and, for one sheet:

    duplicates_of(sheet)       the other sheets with its tracking number
    suggest_customers(sheet)   who it may belong to, and why

RULES
  * Everything is worked out from our own records, never by the AI.
  * Nothing is merged, deleted or linked here. A person decides, and what they
    decide is written down under their account (IntakeCheck, append-only;
    linking a customer is IntakeAssignment in customers.py).
  * A name is a weak clue: two customers can share one.
"""

import re

from django.db.models import Count, Q
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import Package
from bookings.models import Booking
from bookings.shipments import MEASURED_STAGES
from staff.permissions import IsWarehouseOrStaff, WarehouseRateThrottle

from . import customers, intake_numbers
from .access import SectionAllowed, section_allowed
from .matching_keys import courier_key, same_courier, tracking_key
from .models import IntakeCheck, IntakeSheet

Stage = Package.WarehouseStage
Kind = IntakeCheck.Kind

# How many rows one list shows. The count is always the full number.
MAX_ROWS = 100
# The decisions that settle a possible duplicate.
SETTLED = (Kind.MULTI_PIECE, Kind.NOT_DUPLICATE, Kind.DUPLICATE)
DECISIONS = (Kind.DUPLICATE_FLAGGED, *SETTLED)
MEASURE_FIELDS = ("length_cm", "width_cm", "height_cm", "weight_kg")


# ------------------------------------------------------------ small helpers


def _brief(sheet):
    """A sheet as a list row: enough to find the box and open the record."""
    customer = sheet.customer
    details = sheet.shipment_details or {}
    return {
        "sheet_id": sheet.pk,
        "number": sheet.number_display,
        "reference": sheet.reference,
        "received_on": sheet.received_on,
        "courier": details.get("carrier", ""),
        "tracking_number": details.get("tracking_number", ""),
        "recipient": sheet.recipient,
        "customer": (customer.get_full_name() or customer.customer_code) if customer else None,
    }


def floor_sheets():
    """Intake sheets for goods that are in the building now.

    Not archived, not blank, and not for a shipment that has not arrived yet
    (the office prepares sheets ahead), has left, or was cancelled.
    """
    live = IntakeSheet.objects.filter(archived_at__isnull=True)
    return (
        live.exclude(pk__in=intake_numbers.empty_sheets(live).values("pk"))
        .exclude(package__warehouse_stage__in=[Stage.AWAITING_PICKUP, Stage.SHIPPED])
        .exclude(package__status=Package.Status.CANCELLED)
        .select_related("customer", "package")
        .order_by("created_at", "pk")
    )


# ------------------------------------------------------------ duplicates


def _pair(first_id, second_id):
    return (min(first_id, second_id), max(first_id, second_id))


def _decisions(sheet_ids):
    """The newest decision about each pair of sheets: {(low, high): IntakeCheck}."""
    rows = IntakeCheck.objects.filter(
        Q(sheet_id__in=sheet_ids) | Q(other_id__in=sheet_ids), kind__in=DECISIONS
    ).order_by("created_at", "pk")
    return {_pair(row.sheet_id, row.other_id): row for row in rows if row.other_id}


def _state(decision):
    """What the screen shows for a pair: "new", or what somebody decided."""
    return decision.kind if decision else "new"


def matching_sheets(tracking, courier="", exclude=None):
    """Sheets (not archived) with this tracking number, from the same courier."""
    key = tracking_key(tracking)
    if not key:
        return []
    found = IntakeSheet.objects.filter(tracking_key=key, archived_at__isnull=True)
    if exclude:
        found = found.exclude(pk=exclude)
    wanted = courier_key(courier)
    return [
        sheet
        for sheet in found.select_related("customer").order_by("created_at", "pk")
        if same_courier(wanted, sheet.courier_key)
    ]


def duplicates_of(sheet=None, *, tracking="", courier="", sheet_id=None):
    """The matches for a saved sheet, or for a number still being typed."""
    if sheet is not None:
        details = sheet.shipment_details or {}
        tracking, courier, sheet_id = details.get("tracking_number", ""), details.get("carrier", ""), sheet.pk
    found = matching_sheets(tracking, courier, exclude=sheet_id)
    decisions = _decisions([sheet_id]) if sheet_id else {}
    return [
        {**_brief(other), "state": _state(decisions.get(_pair(sheet_id, other.pk)) if sheet_id else None)}
        for other in found
    ]


def decide_duplicate(sheet, user, *, decision, other_id=None, note=""):
    """Record what a person says about a sheet's matching tracking number.

    Anybody on the floor may flag a match, or confirm that it is one shipment
    in several pieces. Once flagged - and for "not a duplicate" or "is a
    duplicate" - a manager or the office decides.
    """
    if decision not in DECISIONS:
        raise ValidationError({"decision": ["Unknown decision."]})
    matches = {other.pk: other for other in matching_sheets(
        (sheet.shipment_details or {}).get("tracking_number", ""),
        (sheet.shipment_details or {}).get("carrier", ""),
        exclude=sheet.pk,
    )}
    if other_id not in (None, ""):
        if not str(other_id).isdigit() or int(other_id) not in matches:
            raise ValidationError({"other": ["That sheet does not share this tracking number."]})
        matches = {int(other_id): matches[int(other_id)]}
    if not matches:
        raise ValidationError({"decision": ["There is no matching record. Save the tracking number first."]})

    reviewer = bool(user.is_staff or user.can_manage_warehouse)
    if decision in (Kind.NOT_DUPLICATE, Kind.DUPLICATE) and not reviewer:
        raise PermissionDenied("Flag it for review: a manager or the office decides this.")

    decisions = _decisions([sheet.pk])
    note = str(note or "").strip()[:500]
    for other in matches.values():
        current = decisions.get(_pair(sheet.pk, other.pk))
        if current and current.kind == decision:
            continue
        # Somebody asked for a review: a worker cannot wave it away.
        if current and current.kind != Kind.MULTI_PIECE and not reviewer:
            if other_id in (None, ""):
                continue
            raise PermissionDenied("This match is waiting for a manager or the office.")
        IntakeCheck.objects.create(sheet=sheet, other=other, kind=decision, note=note, user=user)


def duplicate_rows():
    """Sheets whose tracking number an EARLIER sheet already has, unsettled.

    One row per later sheet, so five boxes under one number are four rows,
    not ten pairs.
    """
    shared = (
        IntakeSheet.objects.filter(archived_at__isnull=True)
        .exclude(tracking_key="")
        .values("tracking_key")
        .annotate(total=Count("pk"))
        .filter(total__gt=1)
        .values("tracking_key")
    )
    sheets = list(
        IntakeSheet.objects.filter(archived_at__isnull=True, tracking_key__in=shared)
        .select_related("customer")
        .order_by("created_at", "pk")
    )
    decisions = _decisions([sheet.pk for sheet in sheets])

    earlier = {}  # tracking_key -> sheets seen so far
    rows = []
    for sheet in sheets:
        before = earlier.setdefault(sheet.tracking_key, [])
        matches = []
        for other in before:
            if not same_courier(sheet.courier_key, other.courier_key):
                continue
            decision = decisions.get(_pair(sheet.pk, other.pk))
            if decision and decision.kind in SETTLED:
                continue
            matches.append(
                {
                    **_brief(other),
                    "state": _state(decision),
                    "flagged_by": decision.user_name if decision else "",
                    "note": decision.note if decision else "",
                }
            )
        before.append(sheet)
        if matches:
            rows.append({**_brief(sheet), "matches": matches})
    return rows


# ------------------------------------------------------------ whose is it


CUSTOMER_CODE = re.compile(r"PLSM-?C0*(\d{1,9})", re.IGNORECASE)
# How much a clue is worth. 2 or more points at one account by itself.
TRACKING, REFERENCE, NAME = 3, 2, 1


def _words(text):
    return re.findall(r"\w+", str(text or "").casefold())


def _by_name(recipient):
    """Customers whose full name is written in the recipient box."""
    words = _words(recipient)
    if not words:
        return []
    first_names = Q()
    for word in set(words):
        first_names |= Q(first_name__istartswith=word)
    text = f" {' '.join(words)} "
    found = []
    for customer in customers._customers().filter(first_names)[:500]:
        name = _words(customer.get_full_name())
        if len(name) >= 2 and f" {' '.join(name)} " in text:
            found.append(customer)
    return found


def suggest_customers(sheet):
    """Who this sheet's goods may belong to.

    Returns {"suggestions": [...], "clear": bool}. `clear` means exactly one
    customer has an exact number on their record; anything else is for a
    person to work out. Never links anything.
    """
    from prealerts.models import PreAlert
    from tracking.models import CarrierShipment

    found = {}  # user_id -> {"strength", "reasons", "package", "booking"}

    def add(user_id, strength, code, value, package=None, booking=None):
        if user_id is None:
            return
        entry = found.setdefault(user_id, {"strength": 0, "reasons": [], "package": None, "booking": None})
        entry["strength"] = max(entry["strength"], strength)
        reason = {"code": code, "value": value}
        if reason not in entry["reasons"]:
            entry["reasons"].append(reason)
        entry["package"] = entry["package"] or package
        entry["booking"] = entry["booking"] or booking

    details = sheet.shipment_details or {}

    # 1. The tracking number, exactly: a pre-alert, or a booking's order.
    key = tracking_key(details.get("tracking_number", ""))
    if key:
        number = details["tracking_number"]
        # Stored numbers are already tidied, but may keep a dash.
        forms = {key, re.sub(r"[^A-Z0-9-]", "", number.upper())}
        for alert in PreAlert.objects.filter(tracking_number__in=forms).exclude(status=PreAlert.Status.CANCELLED):
            add(alert.user_id, TRACKING, "prealert_tracking", alert.reference, package=alert.package_id)
        for shipment in CarrierShipment.objects.filter(
            tracking_number__in=forms, stage=CarrierShipment.Stage.INCOMING, prealert__isnull=True
        ).select_related("order__booking"):
            booking = shipment.booking
            add(
                shipment.owner_id, TRACKING, "booking_tracking",
                (booking.shipping_number if booking else "") or shipment.tracking_number,
                booking=booking.pk if booking else None,
            )

    # 2. A reference number from the label.
    for field in ("reference", "shipment_reference", "purchase_order"):
        value = str(details.get(field, "")).strip()
        if len(value) < 4:
            continue
        for booking in Booking.objects.filter(shipping_number__iexact=value):
            add(booking.user_id, REFERENCE, "booking_reference", booking.shipping_number,
                booking=booking.pk, package=booking.package_id)
        for alert in PreAlert.objects.filter(reference__iexact=value).exclude(status=PreAlert.Status.CANCELLED):
            add(alert.user_id, REFERENCE, "prealert_reference", alert.reference, package=alert.package_id)
        for package in Package.objects.filter(tracking_number__iexact=value):
            add(package.user_id, REFERENCE, "shipment_number", package.tracking_number, package=package.pk)

    # 3. Our customer number written on the label.
    scanned = " ".join(line for scan in sheet.label_scans or [] for line in scan.get("lines", []))
    for number in CUSTOMER_CODE.findall(f"{sheet.recipient} {scanned}"):
        for customer in customers._customers().filter(customer_number=int(number)):
            add(customer.pk, REFERENCE, "customer_number", customer.customer_code)

    # 4. The name: a clue, not proof.
    for customer in _by_name(sheet.recipient):
        add(customer.pk, NAME, "name", customer.get_full_name())

    accounts = {c.pk: c for c in customers._customers().filter(pk__in=found).prefetch_related("addresses")}
    ordered = sorted(
        (user_id for user_id in found if user_id in accounts),
        key=lambda user_id: (-found[user_id]["strength"], accounts[user_id].get_full_name().casefold()),
    )

    suggestions = []
    for user_id in ordered[: customers.MAX_RESULTS]:
        entry = found[user_id]
        described = customers.describe(accounts[user_id])
        # Only offer to link what "Assign customer" will accept.
        open_packages = {row["id"] for row in described["open_shipments"]}
        open_bookings = {row["id"] for row in described["open_bookings"]}
        suggestions.append(
            {
                # The same view as the search gives (masked e-mail, no phone).
                "customer": described,
                "strong": entry["strength"] >= REFERENCE,
                "reasons": entry["reasons"],
                "package": entry["package"] if entry["package"] in open_packages else None,
                "booking": entry["booking"] if entry["booking"] in open_bookings else None,
            }
        )
    strong = [item for item in suggestions if item["strong"]]
    return {"suggestions": suggestions, "clear": len(strong) == 1}


def _unowned(sheet):
    return sheet.customer_id is None and sheet.package_id is None and sheet.booking_id is None


def flag_if_unclear(sheet, user, result):
    """Leave it unassigned, and note that a person has to work it out."""
    if not _unowned(sheet) or result["clear"] or sheet.released:
        return
    if not sheet.checks.filter(kind=Kind.CUSTOMER_UNCLEAR).exists():
        IntakeCheck.objects.create(
            sheet=sheet, kind=Kind.CUSTOMER_UNCLEAR, user=user,
            detail={"candidates": [item["customer"]["id"] for item in result["suggestions"]]},
        )


# ------------------------------------------------------------ saving a sheet


def label_values(sheet):
    """The four things a label tells us, as the sheet holds them now."""
    details = sheet.shipment_details or {}
    return {
        "courier": details.get("carrier", ""),
        "tracking_number": details.get("tracking_number", ""),
        "recipient": sheet.recipient,
        "reference": details.get("reference", ""),
    }


def after_save(sheet, user, before):
    """Called after the intake form is saved (views.py perform_update).

    Writes down who filled in or corrected the label's details - with what the
    scanner read, so a correction shows - and flags an unclear owner.
    """
    after = label_values(sheet)
    changed = {name for name in after if after[name] != before[name]}
    if not changed:
        return
    read = next(
        (scan["fields"] for scan in reversed(sheet.label_scans or []) if scan.get("fields")), {}
    )
    IntakeCheck.objects.create(
        sheet=sheet,
        kind=Kind.LABEL_FIELDS,
        user=user,
        detail={
            name: {"from": before[name], "to": after[name], "read": read.get(name, "")} for name in sorted(changed)
        },
    )
    # Only once there is something to go on.
    if _unowned(sheet) and (after["tracking_number"] or after["recipient"] or after["reference"]):
        flag_if_unclear(sheet, user, suggest_customers(sheet))


# ------------------------------------------------------------ the lists


def unassigned_rows():
    """The "Without a customer" queue, oldest first."""
    sheets = floor_sheets().filter(customer__isnull=True, package__isnull=True, booking__isnull=True)
    flagged = set(
        IntakeCheck.objects.filter(kind=Kind.CUSTOMER_UNCLEAR, sheet__in=sheets).values_list("sheet_id", flat=True)
    )
    return [{**_brief(sheet), "flagged": sheet.pk in flagged} for sheet in sheets]


def measurement_rows():
    """Goods in the building with a required measurement missing.

    Required, as everywhere else (Measurement.complete, and what releasing a
    sheet and invoicing need): length, width, height and actual weight, on
    every line. A shipment already measured on its package page is done.
    """
    rows = []
    sheets = floor_sheets().prefetch_related("measurements", "package__warehouse_measurements")
    for sheet in sheets:
        if sheet.package and sheet.package.warehouse_measurements.all():
            continue
        lines = list(sheet.measurements.all())
        if not lines:
            gaps = [{"line": None, "fields": list(MEASURE_FIELDS)}]
        else:
            gaps = [
                {"line": index, "fields": [name for name in MEASURE_FIELDS if getattr(line, name) is None]}
                for index, line in enumerate(lines, start=1)
                if not line.complete
            ]
        if gaps:
            rows.append({**_brief(sheet), "package_id": sheet.package_id, "missing": gaps})

    # Shipments that arrived and have no intake sheet at all.
    bare = (
        Package.objects.filter(
            warehouse_stage__in=[Stage.RECEIVED, Stage.AWAITING_MEASUREMENT],
            intake_sheets__isnull=True,
            warehouse_measurements__isnull=True,
        )
        .exclude(status=Package.Status.CANCELLED)
        .select_related("user")
        .order_by("created_at", "pk")
    )
    rows += [
        {
            "sheet_id": None,
            "package_id": package.pk,
            "number": "",
            "reference": package.tracking_number,
            "received_on": None,
            "customer": (package.user.get_full_name() or package.user.customer_code) if package.user else None,
            "missing": [{"line": None, "fields": list(MEASURE_FIELDS)}],
        }
        for package in bare
    ]
    return rows


def invoice_rows():
    """Shipments ready for billing whose invoice has not gone out.

    Ready for billing is the office's own rule (bookings/shipments.py
    ready_to_invoice): the warehouse has measured it and it is not cancelled.
    An invoice belongs to a shipment; one reached through a booking on its
    intake sheet counts too. state:

        needed       no invoice, or the one there is was rejected
        in_progress  a draft, waiting for review, or approved and not sent

    A sent invoice leaves the list. No amounts: the floor does not see money.
    """
    packages = (
        Package.objects.filter(warehouse_stage__in=MEASURED_STAGES)
        .exclude(status__in=[Package.Status.CANCELLED, Package.Status.DELIVERED])
        .select_related("user", "invoice")
        .prefetch_related("intake_sheets__booking__package__invoice")
        .order_by("warehouse_stage_at", "pk")
    )
    rows = []
    for package in packages:
        sheets = list(package.intake_sheets.all())
        invoices = [getattr(package, "invoice", None)]
        invoices += [
            getattr(sheet.booking.package, "invoice", None)
            for sheet in sheets
            if sheet.booking and sheet.booking.package
        ]
        active = [invoice for invoice in invoices if invoice and invoice.status != "rejected"]
        if any(invoice.status == "sent" for invoice in active):
            continue
        rows.append(
            {
                "package_id": package.pk,
                "reference": package.tracking_number,
                "number": next((sheet.number_display for sheet in sheets if sheet.number), ""),
                "customer": (package.user.get_full_name() or package.user.customer_code) if package.user else None,
                "stage": package.warehouse_stage,
                "state": "in_progress" if active else "needed",
            }
        )
    return rows


# name -> (the warehouse section it belongs to, how to build it)
LISTS = {
    "duplicates": ("intake", duplicate_rows),
    "unassigned": ("intake", unassigned_rows),
    "measurements": ("measurements", measurement_rows),
    "invoices": ("invoices", invoice_rows),
}


# ------------------------------------------------------------ the API


class _WarehouseView(APIView):
    permission_classes = [IsWarehouseOrStaff]
    throttle_classes = [WarehouseRateThrottle]


class CheckCountsView(_WarehouseView):
    """GET: the four numbers. null for a part this account may not see."""

    def get(self, request):
        counts = {}
        for name, (section, build) in LISTS.items():
            if not section_allowed(request.user, section, request):
                counts[name] = None
                continue
            rows = build()
            # Invoices already being made are shown in the list, not counted.
            if name == "invoices":
                counts[name] = sum(1 for row in rows if row["state"] == "needed")
            else:
                counts[name] = len(rows)
        return Response(counts)


class CheckListView(_WarehouseView):
    """GET /warehouse/checks/<name>/: {"count", "results"}."""

    def get(self, request, name):
        if name not in LISTS:
            raise NotFound()
        section, build = LISTS[name]
        if not section_allowed(request.user, section, request):
            raise PermissionDenied(SectionAllowed.message)
        rows = build()
        return Response({"count": len(rows), "results": rows[:MAX_ROWS]})


class DuplicateLookupView(_WarehouseView):
    """GET ?tracking_number=&courier=&sheet=: records already holding this number."""

    def get(self, request):
        if not section_allowed(request.user, "intake", request):
            raise PermissionDenied(SectionAllowed.message)
        sheet = request.query_params.get("sheet", "")
        return Response(
            {
                "matches": duplicates_of(
                    tracking=request.query_params.get("tracking_number", ""),
                    courier=request.query_params.get("courier", ""),
                    sheet_id=int(sheet) if sheet.isdigit() else None,
                )
            }
        )
