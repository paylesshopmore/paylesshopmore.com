"""Making a report, and getting it ready to show."""

import copy
from datetime import datetime, time, timedelta

from django.contrib.auth import get_user_model
from django.db.models import F
from django.utils import timezone

from bookings.models import Booking
from enquiries.models import ContactMessage

from . import ai, sections
from .models import DailyReport

# What a warehouse manager gets: the floor's sections. Billing, messages and
# bookings stay the office's, as everywhere else on the site.
WAREHOUSE_SECTIONS = ("received", "unassigned", "delayed")
# A morning with a broken part is tried again, this many times in all.
MAX_ATTEMPTS = 4


def generate(now=None):
    """Make (or remake) the report for today, Netherlands time."""
    now = now or timezone.now()
    built = sections.build_all(now)
    summary = {
        "all": ai.summarise(built),
        "warehouse": ai.summarise({name: built[name] for name in WAREHOUSE_SECTIONS}),
    }
    report, created = DailyReport.objects.update_or_create(
        report_date=sections.local_date(now),
        defaults={"generated_at": now, "sections": built, "summary": summary},
    )
    if not created:
        DailyReport.objects.filter(pk=report.pk).update(attempts=F("attempts") + 1)
        report.refresh_from_db()
    return report


def incomplete(report):
    """A section could not be read, or the summary failed."""
    return any(not s.get("available") for s in report.sections.values()) or any(
        s.get("status") == "failed" for s in report.summary.values()
    )


def due(run_at, now=None):
    """Should the scheduled job make a report now?

    Yes from `run_at` (a time, Netherlands clock) when today has none yet, or
    today's came out incomplete and there are attempts left.
    """
    now = now or timezone.now()
    local = now.astimezone(sections.ZONE)
    if local.time() < run_at:
        return False
    report = DailyReport.objects.filter(report_date=local.date()).first()
    if report is None:
        return True
    return incomplete(report) and report.attempts < MAX_ATTEMPTS


# The job runs every 15 minutes, so this long after the run time it has failed.
GRACE = timedelta(minutes=30)


def missed(latest, run_at, now=None):
    """Should there have been a newer report than `latest` by now?"""
    local = (now or timezone.now()).astimezone(sections.ZONE)
    expected = local.date()
    if local < datetime.combine(expected, run_at, tzinfo=sections.ZONE) + GRACE:
        expected -= timedelta(days=1)
    return latest is None or latest.report_date < expected


def parse_run_time(text):
    """ "08:00" -> time(8, 0). ValueError for anything else."""
    hours, minutes = str(text).strip().split(":")
    return time(int(hours), int(minutes))


# ------------------------------------------------------------ showing it


def _rows(built):
    """Every row in every list of every section."""
    for section in built.values():
        for key in ("rows", "overdue", "check"):
            yield from section.get(key, [])


def with_names(built):
    """The sections with customers' names filled in, as they are known today."""
    built = copy.deepcopy(built)
    rows = list(_rows(built))
    people = rows + [row["suggestion"] for row in rows if row.get("suggestion")]

    users = get_user_model().objects.in_bulk({r["customer_id"] for r in people if r.get("customer_id")})
    for row in people:
        if "customer_id" in row:
            user = users.get(row["customer_id"])
            row["customer"] = (user.get_full_name() or user.customer_code) if user else ""

    found = ContactMessage.objects.in_bulk({r["message_id"] for r in rows if "message_id" in r})
    bookings = Booking.objects.in_bulk({r["booking_id"] for r in rows if "booking_id" in r})
    for row in rows:
        if "message_id" in row:
            message = found.get(row["message_id"])
            row["customer"] = message.name if message else ""
            row["email"] = message.email if message else ""
            row["subject"] = message.subject if message else ""
        if "booking_id" in row:
            booking = bookings.get(row["booking_id"])
            row["customer"] = f"{booking.sender_first_name} {booking.sender_last_name}".strip() if booking else ""
            row["email"] = booking.sender_email if booking else ""
    return built
