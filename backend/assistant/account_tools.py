"""The chat tool that runs HERE, on the server: "where are my parcels?".

Unlike the browser tools (ai.py), this one reads the database, so it runs in
the request, as the signed-in visitor, and only ever for them:

* It is only offered to the model when the visitor is signed in (ai.py).
* It takes NO arguments. The model cannot ask for somebody else's records,
  because there is nothing to put a customer number or an id into: every
  query below is filtered by `request.user`, and nothing else.
* It returns only what the customer already sees on their own profile page
  (the same journey steps as Track & Trace, accounts/public.py; only invoices
  that were sent), never staff notes, damage reports, photos, addresses,
  passwords, PINs or who did the work.

The answer goes to OpenAI so the model can talk about it, but is not sent
back to the browser: the visitor only sees the model's answer.
"""

import json

from accounts.models import Package
from accounts.public import public_stage_index, public_stages
from bookings.models import Booking
from helpdesk.models import SupportTicket
from invoicing.models import Invoice
from invoicing.pdf import invoice_number
from prealerts.models import PreAlert

# The most recent ones are what people ask about; this also keeps the
# answer (and the cost of the next call) small.
MAX_PACKAGES = 10
MAX_BOOKINGS = 5
MAX_PREALERTS = 10
MAX_INVOICES = 10
MAX_TICKETS = 5

TOOL = {
    "type": "function",
    "name": "my_shipments",
    "description": (
        "The signed-in visitor's own records, newest first: shipments (where they are, whether "
        "the warehouse has them, measurements, expected arrival), bookings, pre-alerts, invoices "
        "and support tickets. Use it whenever they ask about something of theirs."
    ),
    "strict": True,
    "parameters": {"type": "object", "properties": {}, "required": [], "additionalProperties": False},
}


def _day(value):
    """A date or datetime as 2026-10-26, or None."""
    return value.date().isoformat() if hasattr(value, "date") else (value.isoformat() if value else None)


def _measurement(package):
    """The warehouse's newest measurement, without who measured it."""
    rows = list(package.warehouse_measurements.all())  # newest first
    if not rows:
        return None
    row = rows[0]
    return {
        "length_cm": str(row.length_cm),
        "width_cm": str(row.width_cm),
        "height_cm": str(row.height_cm),
        "weight_kg": str(row.weight_kg),
        "volume_m3": str(row.volume_m3),
    }


def _package(package):
    stages = public_stages(package)
    index = public_stage_index(package)
    return {
        "tracking_number": package.tracking_number,
        "description": (package.description or "")[:120],
        "status": package.get_status_display(),
        # The step on the customer's timeline, e.g. "In transit"; null before
        # the warehouse has it, or when quoted or cancelled.
        "journey_step": stages[index]["label"] if index >= 0 else None,
        "journey_steps": [stage["label"] for stage in stages],
        "arrived_at_warehouse_on": _day(package.received_at),
        "destination": package.destination_label,
        "estimated_arrival": _day(package.estimated_arrival),
        "shipped_on": _day(package.shipped_at),
        "delivered_on": _day(package.delivered_at),
        "weight_kg": str(package.weight_kg) if package.weight_kg is not None else None,
        "warehouse_measurement": _measurement(package),
    }


def my_shipments(user):
    """What the tool answers, as JSON text, for `user` only."""
    packages = (
        Package.objects.filter(user=user)
        .select_related("delivery_address")
        .prefetch_related("warehouse_measurements")
        .order_by("-created_at")
    )
    bookings = Booking.objects.filter(user=user).select_related("package").order_by("-created_at")
    prealerts = PreAlert.objects.filter(user=user).select_related("carrier").order_by("-created_at")
    # The same rule as the profile page: theirs, and sent.
    invoices = (
        Invoice.objects.filter(package__user=user, status=Invoice.Status.SENT)
        .select_related("package")
        .order_by("-sent_at")
    )
    tickets = SupportTicket.objects.filter(customer=user).select_related("message").order_by("-created_at")

    result = {
        "shipments": [_package(package) for package in packages[:MAX_PACKAGES]],
        "bookings": [
            {
                "booking_number": booking.reference,
                "status": booking.get_status_display(),
                "destination": booking.destination_label,
                "sent_on": _day(booking.created_at),
                # Once the office confirmed it, the shipment it became.
                "shipment": booking.package.tracking_number if booking.package else None,
            }
            for booking in bookings[:MAX_BOOKINGS]
        ],
        "prealerts": [
            {
                "reference": alert.reference,
                "shop": alert.shop_name,
                "courier": alert.carrier.name,
                "courier_tracking_number": alert.tracking_number,
                "status": alert.get_status_display(),
                "arrived_at_warehouse_on": _day(alert.arrived_at),
            }
            for alert in prealerts[:MAX_PREALERTS]
        ],
        "invoices_ready": [
            {
                "number": invoice_number(invoice),
                "shipment": invoice.package.tracking_number,
                "sent_on": _day(invoice.sent_at),
                "payment": invoice.payment_status,
            }
            for invoice in invoices[:MAX_INVOICES]
        ],
        "support_tickets": [
            {"number": ticket.number, "subject": ticket.message.subject, "status": ticket.get_status_display()}
            for ticket in tickets[:MAX_TICKETS]
        ],
        "note": (
            "Full details are on the visitor's profile page. An invoice that is not listed is not "
            "ready yet. Only the newest records are listed."
        ),
    }
    return json.dumps(result, ensure_ascii=False)
