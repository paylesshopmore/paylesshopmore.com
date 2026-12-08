"""The daily report: the sections' rules, one report a day, and who may read it."""

from datetime import datetime, time, timedelta
from unittest import mock

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import Package
from enquiries.models import ContactMessage, ContactReply
from invoicing.models import Invoice
from tracking.models import CarrierShipment
from tracking.statuses import TrackingStatus
from warehouse.models import IntakeSheet

from . import ai, sections, service
from .models import DailyReport

User = get_user_model()
URL = "/api/staff/daily-report/"


def at(day, hour=9, minute=0):
    return datetime.combine(day, time(hour, minute), sections.ZONE)


def age(obj, moment):
    """Set created_at, which auto_now_add would not let us pass in."""
    type(obj).objects.filter(pk=obj.pk).update(created_at=moment)


@override_settings(OPENAI_API_KEY="", DAILY_REPORT_PAYMENT_DAYS=14, DAILY_REPORT_TRACKING_STALE_HOURS=72)
class Base(TestCase):
    def setUp(self):
        self.now = timezone.now()
        self.today = sections.local_date(self.now)
        self.customer = User.objects.create_user(
            username="anna", email="anna@example.com", password="x-Pass-12345", first_name="Anna", last_name="Martina"
        )

    def package(self, number, **fields):
        return Package.objects.create(user=self.customer, tracking_number=number, **fields)

    def section(self, name):
        return sections.SECTIONS[name](self.now, self.today)


class ReceivedTests(Base):
    def test_counts_yesterday_only_midnight_to_midnight(self):
        start, end = sections.day_bounds(self.today - timedelta(days=1))
        self.package("IN-FIRST", received_at=start)
        self.package("IN-LAST", received_at=end - timedelta(seconds=1))
        self.package("BEFORE", received_at=start - timedelta(seconds=1))
        self.package("TODAY", received_at=end)

        found = self.section("received")

        self.assertEqual([row["reference"] for row in found["rows"]], ["IN-FIRST", "IN-LAST"])

    def test_goods_with_only_a_sheet_count_once(self):
        yesterday = self.today - timedelta(days=1)
        IntakeSheet.objects.create(supplier="Bol", received_on=yesterday)
        package = self.package("BOTH", received_at=at(yesterday))
        IntakeSheet.objects.create(supplier="Bol", received_on=yesterday, package=package)

        self.assertEqual(self.section("received")["count"], 2)

    def test_a_clock_change_day_is_25_hours(self):
        start, end = sections.day_bounds(datetime(2026, 10, 25).date())
        self.assertEqual(end.timestamp() - start.timestamp(), 25 * 3600)


class InvoiceTests(Base):
    def test_unsent_by_status_and_overdue_apart(self):
        Invoice.objects.create(package=self.package("D"))
        sent = Invoice.objects.create(package=self.package("S", status=Package.Status.QUOTED))
        staff = User.objects.create_user(username="o", email="o@example.com", password="x-Pass-12345", is_staff=True)
        long_ago = self.now - timedelta(days=30)
        Invoice.objects.filter(pk=sent.pk).update(
            status=Invoice.Status.SENT, sent_at=long_ago, reviewed_at=long_ago, reviewed_by=staff, pdf="x.pdf"
        )

        found = self.section("invoices")

        self.assertEqual(found["count"], 1)
        self.assertEqual(found["by_status"]["draft"], 1)
        self.assertEqual(found["overdue_count"], 1)


class MessageTests(Base):
    def message(self, hours_ago, **fields):
        row = ContactMessage.objects.create(name="Ben", email="b@example.com", subject="Hi", message="?", **fields)
        age(row, self.now - timedelta(hours=hours_ago))
        return row

    def reply(self, message, hours_ago, **fields):
        row = ContactReply.objects.create(message=message, body="...", **fields)
        age(row, self.now - timedelta(hours=hours_ago))

    def test_only_an_emailed_staff_reply_answers(self):
        self.reply(self.message(48), 40, emailed_at=self.now)  # answered
        self.reply(self.message(30), 29)  # the e-mail failed
        self.message(5, handled=True)

        found = self.section("messages")

        self.assertEqual(found["count"], 1)
        self.assertEqual(found["rows"][0]["waited_hours"], 30)
        self.assertTrue(found["rows"][0]["send_failed"])

    def test_waits_from_the_follow_up_after_our_answer(self):
        message = self.message(100)
        self.reply(message, 90, emailed_at=self.now)
        self.reply(message, 26, from_customer=True)

        found = self.section("messages")

        self.assertEqual(found["rows"][0]["waited_hours"], 26)
        self.assertEqual(found["over_24_hours"], 1)


class UnassignedTests(Base):
    def test_a_suggestion_does_not_assign(self):
        sheet = IntakeSheet.objects.create(supplier="Bol", recipient="Anna Martina")

        found = self.section("unassigned")

        self.assertEqual(found["count"], 1)
        self.assertEqual(found["rows"][0]["suggestion"]["customer_id"], self.customer.pk)
        sheet.refresh_from_db()
        self.assertIsNone(sheet.customer)


class DelayedTests(Base):
    def shipped(self, number, **fields):
        return self.package(
            number, status=Package.Status.IN_TRANSIT, warehouse_stage=Package.WarehouseStage.SHIPPED, **fields
        )

    def courier(self, package, **fields):
        return CarrierShipment.objects.create(
            stage="outgoing", onward_package=package, tracking_number=f"C-{package.pk}", **fields
        )

    def test_late_only_with_recent_tracking_or_the_couriers_word(self):
        last_week = self.today - timedelta(days=7)
        self.courier(self.shipped("FRESH", estimated_arrival=last_week), last_synced_at=self.now)
        self.courier(
            self.shipped("OLD", estimated_arrival=last_week), last_synced_at=self.now - timedelta(days=10)
        )
        self.shipped("NONE", estimated_arrival=last_week)
        self.courier(self.shipped("SAYS"), status=TrackingStatus.DELAYED)
        self.courier(self.shipped("DONE", estimated_arrival=last_week), status=TrackingStatus.DELIVERED)
        self.shipped("ONTIME", estimated_arrival=self.today + timedelta(days=7))

        found = self.section("delayed")

        reasons = {key: {r["reference"]: r["reason"] for r in found[key]} for key in ("rows", "check")}
        self.assertEqual(reasons["rows"], {"FRESH": "past_date", "SAYS": "courier"})
        self.assertEqual(reasons["check"], {"OLD": "outdated", "NONE": "missing"})


class BookingTests(Base):
    def test_a_new_booking_waits_for_confirmation(self):
        from bookings.models import Booking

        Booking.objects.create(
            destination="CW", sender_first_name="Anna", sender_last_name="M", sender_address="a",
            sender_postal_code="1", sender_city="c", sender_phone="+31 612345678", sender_email="a@example.com",
            recipient_first_name="R", recipient_last_name="R", recipient_address="a", recipient_city="c",
            recipient_phone="+599 9 1234567",
        )

        found = self.section("bookings")

        self.assertEqual(found["rows"][0]["reasons"], [{"code": "confirmation_pending"}])


class GenerateTests(Base):
    def test_one_report_a_day_and_a_retry_updates_it(self):
        service.generate(self.now)
        report = service.generate(self.now + timedelta(minutes=1))

        self.assertEqual(DailyReport.objects.count(), 1)
        self.assertEqual(report.attempts, 2)
        self.assertEqual(report.generated_at, self.now + timedelta(minutes=1))

    def test_a_broken_section_is_unavailable_not_zero(self):
        def broken(now, today):
            raise RuntimeError("down")

        with mock.patch.dict(sections.SECTIONS, {"messages": broken}), self.assertLogs("dailyreport.sections"):
            report = service.generate(self.now)

        self.assertEqual(report.sections["messages"], {"available": False})
        self.assertTrue(report.sections["invoices"]["available"])
        self.assertTrue(service.incomplete(report))

    def test_the_job_waits_for_the_netherlands_clock(self):
        eight = time(8, 0)
        summer, winter = datetime(2026, 7, 1).date(), datetime(2026, 12, 1).date()
        for day in (summer, winter):
            self.assertFalse(service.due(eight, at(day, 7, 45)))
            self.assertTrue(service.due(eight, at(day, 8, 0)))
        service.generate(at(summer, 8))
        self.assertFalse(service.due(eight, at(summer, 8, 15)))

    @override_settings(DAILY_REPORT_TIME="soon")
    def test_a_bad_run_time_is_reported(self):
        with self.assertRaises(CommandError):
            call_command("generate_daily_report", "--if-due")


class SummaryTests(Base):
    def test_a_figure_that_is_not_in_the_report_is_refused(self):
        data = {"messages": {"count": 3}}
        good = {"summary": "3 customers wait.", "priorities": ["a", "b", "c", "d"]}

        self.assertEqual(len(ai._check(good, data)["priorities"]), 3)
        with self.assertRaises(ValueError):
            ai._check({"summary": "7 customers wait.", "priorities": []}, data)

    @override_settings(OPENAI_API_KEY="test-key")
    def test_the_report_survives_a_failing_ai(self):
        with mock.patch("openai.OpenAI", side_effect=RuntimeError("down")), self.assertLogs("dailyreport.ai"):
            report = service.generate(self.now)

        self.assertEqual(report.summary["all"]["status"], "failed")
        self.assertTrue(report.sections["received"]["available"])


class AccessTests(Base):
    def setUp(self):
        super().setUp()
        service.generate(self.now - timedelta(days=1))
        service.generate(self.now)
        self.earlier = sections.local_date(self.now - timedelta(days=1)).isoformat()

    def get(self, role=None, **params):
        client = APIClient()
        if role:
            email = f"{role}@example.com"
            user = User.objects.create_user(username=role, email=email, password="x-Pass-12345", role=role)
            client.force_authenticate(user)
        return client.get(URL, params)

    def test_admin_reads_any_date(self):
        answer = self.get("admin", date=self.earlier).json()
        self.assertEqual(answer["report"]["date"], self.earlier)
        self.assertEqual(len(answer["dates"]), 2)

    def test_office_reads_the_latest_only(self):
        self.assertEqual(self.get("office").status_code, 200)
        User.objects.filter(email="office@example.com").delete()
        self.assertEqual(self.get("office", date=self.earlier).status_code, 403)

    def test_a_warehouse_manager_gets_the_warehouse_sections(self):
        answer = self.get("manager", date=self.earlier).json()
        self.assertEqual(set(answer["report"]["sections"]), set(service.WAREHOUSE_SECTIONS))

    def test_nobody_else(self):
        self.assertIn(self.get().status_code, (401, 403))
        for role in ("customer", "warehouse", "driver"):
            self.assertEqual(self.get(role).status_code, 403)

    def test_names_are_looked_up_when_shown(self):
        self.package("NAMED", received_at=at(self.today - timedelta(days=1)))
        service.generate(self.now)
        self.assertNotIn("Anna", str(DailyReport.objects.first().sections))
        answer = self.get("admin").json()
        self.assertEqual(answer["report"]["sections"]["received"]["rows"][0]["customer"], "Anna Martina")
