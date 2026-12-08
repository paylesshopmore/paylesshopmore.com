"""Guards for the P1 "wrong data" items: counts, required fields, addresses, phones."""

from datetime import date, datetime, timedelta
from types import SimpleNamespace

from django.test import SimpleTestCase
from django.urls import reverse
from django.utils import timezone

from accounts.models import Package
from bookings.addresses import address_problem
from bookings.models import Booking
from bookings.tests import payload
from config.phones import to_e164
from config.test_security_fixes import Base, make_booking
from dailyreport import sections, service
from enquiries.models import ContactMessage, QuoteRequest
from staff import daily_summary
from warehouse.shipments import needing_attention


class DashboardCountTests(Base):
    def test_the_counts_are_not_the_length_of_the_latest_five(self):
        for n in range(7):
            ContactMessage.objects.create(name="A", email="a@example.com", subject=str(n), message="M")
            QuoteRequest.objects.create(first_name="A", last_name="B", email="a@example.com", destination="CW")
        # One of each already dealt with.
        ContactMessage.objects.filter(subject="6").update(handled=True)
        QuoteRequest.objects.filter(pk=QuoteRequest.objects.latest("pk").pk).update(status="accepted")

        data = self.as_(self.office).get(reverse("staff-overview")).json()

        self.assertEqual(data["messages"]["unhandled"], 6)
        self.assertEqual(data["quotes"]["new"], 6)
        self.assertEqual(len(data["recent_messages"]), 5)


class AttentionTests(Base):
    def package(self, number, status, **extra):
        long_ago = timezone.now() - timedelta(days=30)
        return Package.objects.create(
            user=self.customer, tracking_number=number, status=status,
            warehouse_stage=Package.WarehouseStage.RECEIVED, warehouse_stage_at=long_ago, **extra,
        )

    def test_one_list_for_the_warehouse_panel_and_the_summary(self):
        self.package("WAITING", Package.Status.PAID)
        # Neither of these is waiting for anybody.
        self.package("DONE", Package.Status.DELIVERED)
        self.package("UNPAID-QUOTE", Package.Status.QUOTED)

        board = self.as_(self.office).get("/api/staff/warehouse/shipments/board/")
        summary = daily_summary.build(timezone.localdate())

        self.assertEqual([p.tracking_number for p in needing_attention()], ["WAITING"])
        self.assertEqual(summary["open"]["shipments_need_attention"], 1)
        self.assertEqual(board.json()["attention"], 1)


class SummaryFiguresTests(SimpleTestCase):
    DATA = {"open": {"bookings_new": 3}, "attention": [{"tracking_number": "PLSM-00022", "days_in_stage": 8}],
            "customs": []}

    def test_given_figures_and_tracking_numbers_pass(self):
        self.assertEqual(daily_summary.invented_figures("- 3 bookings; PLSM-00022 waits 8 days.", self.DATA), set())

    def test_a_made_up_count_is_caught(self):
        self.assertEqual(daily_summary.invented_figures("- 22 shipments need attention.", self.DATA), {22})


class MissedReportTests(SimpleTestCase):
    def at(self, hour, minute=0):
        return datetime(2026, 10, 15, hour, minute, tzinfo=sections.ZONE)

    def check(self, latest, now):
        report = None if latest is None else SimpleNamespace(report_date=latest)
        return service.missed(report, service.parse_run_time("08:00"), now)

    def test_missed(self):
        yesterday, today = date(2026, 10, 14), date(2026, 10, 15)
        self.assertTrue(self.check(None, self.at(12, 40)))
        self.assertTrue(self.check(yesterday, self.at(12, 40)))
        self.assertFalse(self.check(today, self.at(12, 40)))
        # Before today's run is due (and half an hour of grace), yesterday's is fine.
        self.assertFalse(self.check(yesterday, self.at(8, 15)))


class RequiredDetailsTests(Base):
    def patch(self, booking, **body):
        return self.as_(self.office).patch(f"/api/staff/bookings/{booking.pk}/", body, format="json")

    def test_not_booked_in_or_shipped_without_value_and_count(self):
        booking = make_booking(value_eur=None, quantity=None, status=Booking.Status.CONFIRMED)
        for status in ("booked_in", "shipped"):
            answer = self.patch(booking, status=status)
            self.assertEqual(answer.status_code, 400)
            self.assertIn("declared value and the number of packages", answer.json()["status"][0])
        self.assertEqual(self.patch(booking, status="booked_in", value_eur="50.00").status_code, 400)

    def test_filling_them_in_with_the_move_works(self):
        booking = make_booking(value_eur=None, quantity=None)
        answer = self.patch(booking, status="booked_in", value_eur="50.00", quantity=2)
        self.assertEqual(answer.status_code, 200)
        self.assertEqual(answer.json()["missing_details"], [])

    def test_an_old_record_can_still_be_edited_and_says_what_is_missing(self):
        booking = make_booking(value_eur=None, quantity=None, status=Booking.Status.BOOKED_IN)
        answer = self.patch(booking, office_notes="Gebeld", value_eur=None, quantity=None)
        self.assertEqual(answer.status_code, 200)
        self.assertEqual(answer.json()["missing_details"], ["value_eur", "quantity"])


class AddressTests(Base):
    def test_the_rule(self):
        self.assertEqual(address_problem("CW", "Straat 1", "Tilburg"), "netherlands")
        self.assertEqual(address_problem("CW", "Straat 1, 2511 AB", "Anders"), "netherlands")
        self.assertEqual(address_problem("CW", "x", "'s-Gravenhage"), "netherlands")
        self.assertEqual(address_problem("CW", "x", "Kralendijk"), "other_island")
        # A Curaçao street named after a Dutch city is fine, as is "other".
        self.assertIsNone(address_problem("CW", "Kaya Rotterdam 3", "Willemstad"))
        self.assertIsNone(address_problem("other", "x", "Tilburg"))

    def test_a_new_booking_to_the_netherlands_is_refused(self):
        answer = self.client.post("/api/bookings/", payload(recipient_city="Den Haag"), format="json")
        self.assertEqual(answer.status_code, 400)
        self.assertIn("recipient_city", answer.json())

    def test_an_existing_one_is_only_flagged(self):
        booking = make_booking()
        Booking.objects.filter(pk=booking.pk).update(recipient_city="Tilburg")
        data = self.as_(self.office).get(f"/api/staff/bookings/{booking.pk}/").json()
        self.assertEqual(data["address_warning"], "netherlands")


class PhoneTests(Base):
    def test_local_numbers_become_international(self):
        self.assertEqual(to_e164("06 22836446"), "+31622836446")
        self.assertEqual(to_e164("0031 6 22836446"), "+31622836446")
        self.assertEqual(to_e164("7824554", ("CW", "NL")), "+5997824554")
        self.assertEqual(to_e164("06 22836446", ("CW", "NL")), "+31622836446")
        self.assertIsNone(to_e164("12"))
        self.assertIsNone(to_e164("nonsense"))

    def test_a_booking_stores_them_that_way(self):
        answer = self.client.post(
            "/api/bookings/", payload(sender_phone="06 22836446", recipient_phone="9 512 4433"), format="json"
        )
        self.assertEqual(answer.status_code, 201)
        booking = Booking.objects.latest("pk")
        self.assertEqual((booking.sender_phone, booking.recipient_phone), ("+31622836446", "+59995124433"))
