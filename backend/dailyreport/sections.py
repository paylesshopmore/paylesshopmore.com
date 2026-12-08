"""The six sections of the daily report.

READ THIS FIRST
---------------
Each section is one function that counts straight from the database and
returns a small dictionary: {"count": n, "rows": [...], ...}. Nothing here
asks the AI, and nothing here changes a record.

    received    goods received yesterday (Netherlands calendar day)
    invoices    invoices not sent yet, and - separately - overdue payments
    messages    customers waiting for an answer from a person
    unassigned  goods with no confirmed customer
    delayed     late shipments, and - separately - "Tracking needs checking"
    bookings    bookings with something somebody has to do, and what

`build_all` runs them one by one. A section that fails is marked unavailable;
it is never reported as zero.

Rows hold record numbers and ids, no names (see models.py).
"""

import logging
from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo

from django.conf import settings
from django.db import transaction
from django.db.models import Q

from accounts.models import Package
from bookings.models import Booking
from enquiries.models import ContactMessage
from invoicing.models import Invoice
from invoicing.pdf import invoice_number
from staff import customs_check
from tracking.models import CarrierShipment
from tracking.statuses import FINAL_STATUSES, TrackingStatus
from warehouse import checks, intake_numbers
from warehouse.models import IntakeSheet

logger = logging.getLogger(__name__)

# The Netherlands: what "yesterday" and the 08:00 run mean.
ZONE = ZoneInfo("Europe/Amsterdam")
# Rows kept per list. The count is always the full number.
MAX_ROWS = 200

Stage = Package.WarehouseStage
# Courier statuses that mean "on the road", so silence is worth checking.
MOVING = (
    TrackingStatus.DISPATCHED,
    TrackingStatus.IN_TRANSIT,
    TrackingStatus.CUSTOMS,
    TrackingStatus.OUT_FOR_DELIVERY,
)


def day_bounds(day):
    """`day` from its midnight up to the next one, Netherlands time."""
    start = datetime.combine(day, time.min, ZONE)
    # Built from the next DATE, not "+24 hours": a clock-change day is 23 or 25.
    return start, datetime.combine(day + timedelta(days=1), time.min, ZONE)


def local_date(moment):
    return moment.astimezone(ZONE).date()


def _iso(value):
    return value.isoformat() if value else None


def _result(rows, **extra):
    return {"count": len(rows), "rows": rows[:MAX_ROWS], **extra}


# ------------------------------------------------------------ 1. received


def received(now, today):
    """Goods the warehouse received yesterday.

    A shipment is dated by its receipt timestamp (Package.received_at). Goods
    that have only an intake sheet are dated by the sheet's receipt date, or
    the day the sheet was started. Nothing is counted twice.
    """
    yesterday = today - timedelta(days=1)
    start, end = day_bounds(yesterday)

    rows = []
    packages = (
        Package.objects.filter(received_at__gte=start, received_at__lt=end)
        .prefetch_related("intake_sheets")
        .order_by("received_at", "pk")
    )
    for package in packages:
        sheets = [sheet for sheet in package.intake_sheets.all() if not sheet.archived_at]
        rows.append(
            {
                "sheet_id": sheets[0].pk if sheets else None,
                "package_id": package.pk,
                "number": sheets[0].number_display if sheets else "",
                "reference": package.tracking_number,
                "customer_id": package.user_id,
                "received_at": _iso(package.received_at),
            }
        )

    live = IntakeSheet.objects.filter(archived_at__isnull=True)
    loose = (
        live.exclude(pk__in=intake_numbers.empty_sheets(live).values("pk"))
        # A shipment with its own receipt time was handled above.
        .exclude(package__received_at__isnull=False)
        .exclude(package__warehouse_stage=Stage.AWAITING_PICKUP)
        .filter(Q(received_on=yesterday) | Q(received_on__isnull=True, created_at__gte=start, created_at__lt=end))
        .order_by("created_at", "pk")
    )
    rows += [
        {
            "sheet_id": sheet.pk,
            "package_id": sheet.package_id,
            "number": sheet.number_display,
            "reference": sheet.reference,
            "customer_id": sheet.customer_id,
            "received_at": _iso(sheet.received_on or sheet.created_at),
        }
        for sheet in loose
    ]
    return _result(rows, date=yesterday.isoformat())


# ------------------------------------------------------------ 2. invoices

# Not sent yet, in the order the office works through them.
UNSENT = (
    Invoice.Status.DRAFT,
    Invoice.Status.REJECTED,
    Invoice.Status.PENDING_REVIEW,
    Invoice.Status.APPROVED,
)


def _invoice_row(invoice):
    return {
        "invoice_id": invoice.pk,
        "number": invoice_number(invoice),
        "status": invoice.status,
        "reference": invoice.package.tracking_number,
        "customer_id": invoice.package.user_id,
        "since": _iso(invoice.sent_at or invoice.created_at),
    }


def invoices(now, today):
    """Invoices waiting for somebody, by status; overdue payments on their own.

    An invoice has no due date of its own, so "overdue" is: sent more than
    DAILY_REPORT_PAYMENT_DAYS ago and still not paid.
    """
    unsent = (
        Invoice.objects.filter(status__in=UNSENT)
        .exclude(package__status=Package.Status.CANCELLED)
        .select_related("package")
        .order_by("created_at", "pk")
    )
    rows = [_invoice_row(invoice) for invoice in unsent]

    days = settings.DAILY_REPORT_PAYMENT_DAYS
    late = (
        Invoice.objects.filter(
            status=Invoice.Status.SENT,
            sent_at__lt=now - timedelta(days=days),
            package__status__in=Package.AWAITING_PAYMENT_STATUSES,
        )
        .select_related("package")
        .order_by("sent_at", "pk")
    )
    # payment_status also knows about payments made online.
    overdue = [_invoice_row(i) for i in late if i.payment_status == Invoice.PaymentStatus.UNPAID]

    return _result(
        rows,
        by_status={status.value: sum(1 for row in rows if row["status"] == status) for status in UNSENT},
        overdue_count=len(overdue),
        overdue=overdue[:MAX_ROWS],
        payment_days=days,
    )


# ------------------------------------------------------------ 3. messages


def messages(now, today):
    """Customers whose latest message still has no answer from a person.

    Only an e-mailed reply by staff answers a message: the AI chat and
    automatic mails are not replies, and a reply that failed to send has not
    reached anybody. "Waiting since" is the first message after our last
    answer. A message staff marked as handled needs no reply.
    """
    rows = []
    waiting = ContactMessage.objects.filter(handled=False).select_related("ticket").prefetch_related("replies")
    for message in waiting:
        replies = list(message.replies.all())
        answered = max(
            (r.created_at for r in replies if not r.from_customer and r.emailed_at), default=None
        )
        asked = [message.created_at] + [r.created_at for r in replies if r.from_customer]
        open_since = [moment for moment in asked if answered is None or moment > answered]
        if not open_since:
            continue
        since = min(open_since)
        ticket = getattr(message, "ticket", None)
        rows.append(
            {
                "message_id": message.pk,
                "ticket": ticket.number if ticket else "",
                "since": _iso(since),
                "waited_hours": max(int((now - since).total_seconds() // 3600), 0),
                # We tried to answer and the e-mail did not go out.
                "send_failed": any(
                    not r.from_customer and not r.emailed_at and r.created_at >= since for r in replies
                ),
            }
        )
    rows.sort(key=lambda row: row["since"])
    return _result(
        rows,
        over_24_hours=sum(1 for row in rows if row["waited_hours"] >= 24),
        longest_hours=max((row["waited_hours"] for row in rows), default=0),
    )


# ------------------------------------------------------------ 4. unassigned


def unassigned(now, today):
    """Received goods with no customer, with our best suggestion for each.

    The same list as the warehouse's "Unassigned". A suggestion changes
    nothing: the goods stay here until a person confirms the customer.
    """
    rows = checks.unassigned_rows()
    sheets = IntakeSheet.objects.in_bulk(row["sheet_id"] for row in rows[:MAX_ROWS])
    result = []
    for row in rows:
        sheet = sheets.get(row["sheet_id"])
        suggestion = None
        if sheet is not None:
            found = checks.suggest_customers(sheet)["suggestions"]
            if found:
                suggestion = {
                    "customer_id": found[0]["customer"]["id"],
                    "strong": found[0]["strong"],
                    "reasons": found[0]["reasons"],
                    "others": len(found) - 1,
                }
        received_on = row["received_on"] or (local_date(sheet.created_at) if sheet else None)
        result.append(
            {
                "sheet_id": row["sheet_id"],
                "number": row["number"],
                "reference": row["reference"],
                "received_on": _iso(received_on),
                "suggestion": suggestion,
            }
        )
    return _result(result, with_suggestion=sum(1 for row in result if row["suggestion"]))


# ------------------------------------------------------------ 5. delayed


def _updated_at(shipment):
    """When we last heard anything about a courier shipment, or None."""
    moments = [event.created_at for event in shipment.events.all() if not event.voided_at]
    # A sync that failed told us nothing.
    if shipment.last_synced_at and not shipment.sync_failures:
        moments.append(shipment.last_synced_at)
    return max(moments, default=None)


def _tracking_problem(shipments, now):
    """None when the tracking is recent; otherwise "missing" or "outdated"."""
    latest = max((moment for moment in map(_updated_at, shipments) if moment), default=None)
    if latest is None:
        return "missing"
    if now - latest > timedelta(hours=settings.DAILY_REPORT_TRACKING_STALE_HOURS):
        return "outdated"
    return None


def delayed(now, today):
    """Late shipments, and those we cannot judge ("Tracking needs checking").

    Delayed: the courier says so, or the expected date has passed, it is not
    delivered, and what we know is recent (or it never left our warehouse).
    Missing or old tracking is NOT called a delay.
    """
    late, unsure = [], []

    def add(target, *, direction, reason, expected, reference, number, customer_id, package_id=None):
        target.append(
            {
                "direction": direction,
                "reason": reason,
                "expected": _iso(expected),
                "reference": reference,
                "tracking_number": number,
                "customer_id": customer_id,
                "package_id": package_id,
            }
        )

    # Our own shipments, on their way to the customer.
    packages = (
        Package.objects.exclude(status__in=[Package.Status.DELIVERED, Package.Status.CANCELLED])
        .filter(
            Q(estimated_arrival__lt=today)
            | Q(status=Package.Status.IN_TRANSIT)
            | Q(warehouse_stage=Stage.SHIPPED)
            | Q(onward_shipments__isnull=False)
        )
        .distinct()
        .prefetch_related("onward_shipments__events")
        .order_by("estimated_arrival", "pk")
    )
    for package in packages:
        onward = list(package.onward_shipments.all())
        if any(shipment.status == TrackingStatus.DELIVERED for shipment in onward):
            continue
        expected = package.estimated_arrival or min(
            (s.estimated_delivery for s in onward if s.estimated_delivery), default=None
        )
        left = package.status == Package.Status.IN_TRANSIT or package.warehouse_stage == Stage.SHIPPED
        about = {
            "direction": "outgoing",
            "expected": expected,
            "reference": package.tracking_number,
            "number": onward[0].tracking_number if onward else "",
            "customer_id": package.user_id,
            "package_id": package.pk,
        }
        if any(shipment.status == TrackingStatus.DELAYED for shipment in onward):
            add(late, reason="courier", **about)
        elif package.status == Package.Status.ARRIVED:
            # At the destination: waiting for handover, not delayed on the way.
            continue
        elif expected and expected < today:
            problem = _tracking_problem(onward, now) if left else None
            if problem:
                add(unsure, reason=problem, **about)
            else:
                add(late, reason="past_date" if left else "not_shipped", **about)
        elif left and not expected:
            problem = _tracking_problem(onward, now)
            if problem:
                add(unsure, reason=problem, **about)

    # Parcels on their way to us, from a webshop.
    incoming = (
        CarrierShipment.objects.filter(stage=CarrierShipment.Stage.INCOMING)
        .exclude(status__in=FINAL_STATUSES)
        .exclude(prealert__arrived_at__isnull=False)
        .exclude(prealert__status="cancelled")
        .exclude(order__received_at__isnull=False)
        .exclude(order__booking__status=Booking.Status.CANCELLED)
        .select_related("prealert", "order__booking")
        .prefetch_related("events")
        .order_by("estimated_delivery", "pk")
    )
    for shipment in incoming:
        expected = shipment.estimated_delivery
        about = {
            "direction": "incoming",
            "expected": expected,
            "reference": shipment.reference or "",
            "number": shipment.tracking_number,
            "customer_id": shipment.owner_id,
        }
        if shipment.status == TrackingStatus.DELAYED:
            add(late, reason="courier", **about)
            continue
        past = bool(expected and expected < today)
        if not past and not (expected is None and shipment.status in MOVING):
            continue
        problem = _tracking_problem([shipment], now)
        if problem:
            add(unsure, reason=problem, **about)
        elif past:
            add(late, reason="past_date", **about)

    return _result(late, check_count=len(unsure), check=unsure[:MAX_ROWS])


# ------------------------------------------------------------ 6. bookings

OPEN_BOOKINGS = (Booking.Status.NEW, Booking.Status.CONFIRMED, Booking.Status.BOOKED_IN)
# Shipment statuses before it leaves: papers can still be added.
BEFORE_LEAVING = (
    Package.Status.QUOTED,
    Package.Status.PAID,
    Package.Status.PURCHASED,
    Package.Status.READY_FOR_SHIPPING,
)


def _measurement_gaps():
    """{booking_id: [field names]} for goods in the warehouse not fully measured."""
    rows = checks.measurement_rows()
    by_sheet = dict(
        IntakeSheet.objects.filter(pk__in=[r["sheet_id"] for r in rows if r["sheet_id"]]).values_list(
            "pk", "booking_id"
        )
    )
    by_package = dict(
        Booking.objects.filter(package_id__in=[r["package_id"] for r in rows if r["package_id"]]).values_list(
            "package_id", "pk"
        )
    )
    gaps = {}
    for row in rows:
        booking_id = by_sheet.get(row["sheet_id"]) or by_package.get(row["package_id"])
        if booking_id:
            found = gaps.setdefault(booking_id, set())
            for line in row["missing"]:
                found.update(line["fields"])
    return {key: [f for f in checks.MEASURE_FIELDS if f in found] for key, found in gaps.items()}


def bookings(now, today):
    """Open bookings with something to do, and exactly what."""
    gaps = _measurement_gaps()
    rows = []
    open_bookings = (
        Booking.objects.filter(status__in=OPEN_BOOKINGS)
        .select_related("package")
        .prefetch_related("attachments")
        .order_by("created_at", "pk")
    )
    for booking in open_bookings:
        reasons = []
        if booking.status == Booking.Status.NEW:
            reasons.append({"code": "confirmation_pending"})
        # Documents customs will refuse the shipment without.
        if booking.package and booking.package.status in BEFORE_LEAVING:
            reasons += [
                {"code": issue["code"], "text": issue["message"]}
                for issue in customs_check.check(booking.package)["issues"]
                if issue["level"] == customs_check.BLOCK
            ]
        if booking.contents_attached and not booking.attachments.all():
            reasons.append({"code": "packing_list_missing"})
        if booking.pk in gaps:
            reasons.append({"code": "measurements_missing", "fields": gaps[booking.pk]})
        if reasons:
            rows.append(
                {
                    "booking_id": booking.pk,
                    "reference": booking.shipping_number,
                    "status": booking.status,
                    "reasons": reasons,
                }
            )
    return _result(
        rows,
        confirmation_pending=sum(1 for r in rows if any(x["code"] == "confirmation_pending" for x in r["reasons"])),
        measurements_missing=sum(1 for r in rows if any(x["code"] == "measurements_missing" for x in r["reasons"])),
    )


SECTIONS = {
    "received": received,
    "invoices": invoices,
    "messages": messages,
    "unassigned": unassigned,
    "delayed": delayed,
    "bookings": bookings,
}


def build_all(now):
    """Every section. One that breaks says so instead of showing a number."""
    today = local_date(now)
    result = {}
    for name, build in SECTIONS.items():
        try:
            # Its own savepoint: a failed query must not spoil the next ones.
            with transaction.atomic():
                result[name] = {"available": True, **build(now, today)}
        except Exception:  # noqa: BLE001 - the report arrives without this part
            logger.exception("Daily report section %s failed", name)
            result[name] = {"available": False}
    return result
