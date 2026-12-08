"""Guards for the P0 security items: tracking, CSV exports, booking status, delete account."""

from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from accounts.models import Package
from bookings.models import Booking
from config.testing import ThrottleFreeAPITestCase

User = get_user_model()
PASSWORD = "a-long-enough-password"
REPORT_CSV = "/api/staff/warehouse/report/?export=csv"


def make_user(email, **extra):
    return User.objects.create_user(username=email, email=email, password=PASSWORD, **extra)


def make_booking(**extra):
    return Booking.objects.create(
        destination=Booking.Destination.CURACAO,
        sender_first_name="Anna", sender_last_name="Martina", sender_address="Straat 1",
        sender_postal_code="1234AB", sender_city="Utrecht", sender_phone="+31612345678",
        sender_email="anna@example.com", recipient_first_name="Ben", recipient_last_name="Martina",
        recipient_address="Kaya 2", recipient_city="Willemstad", recipient_phone="+5999111223",
        **{"value_eur": "100.00", "quantity": 1, **extra},
    )


class Base(ThrottleFreeAPITestCase):
    def setUp(self):
        super().setUp()
        self.customer = make_user("customer@example.com")
        self.office = make_user("office@example.com", role=User.Role.OFFICE)

    def as_(self, user):
        self.client.force_authenticate(user)
        return self.client


class TrackingTests(Base):
    def test_a_guessed_number_gives_nothing_away(self):
        Package.objects.create(user=make_user("owner@example.com"), tracking_number="PLSM-0000010")

        self.assertEqual(self.client.get("/api/track/PLSM-0000010/").status_code, 403)
        answer = self.as_(self.customer).get("/api/track/PLSM-0000010/")
        self.assertEqual(answer.status_code, 404)


class CsvExportTests(Base):
    def test_a_customer_cannot_download_it(self):
        self.assertEqual(self.client.get(REPORT_CSV).status_code, 403)
        self.assertEqual(self.as_(self.customer).get(REPORT_CSV).status_code, 403)

    def test_a_download_is_logged_with_who_and_what(self):
        with self.assertLogs("warehouse.records", level="INFO") as logs:
            self.assertEqual(self.as_(self.office).get(REPORT_CSV).status_code, 200)
        self.assertIn(f"by account {self.office.pk}", logs.output[0])


class BookingStatusTests(Base):
    def move(self, booking, status):
        return self.as_(self.office).patch(f"/api/staff/bookings/{booking.pk}/", {"status": status}, format="json")

    def test_a_shipped_booking_stays_shipped(self):
        booking = make_booking(status=Booking.Status.SHIPPED)
        for status in ("new", "confirmed", "booked_in", "cancelled"):
            answer = self.move(booking, status)
            self.assertEqual(answer.status_code, 400, status)
            self.assertIn("status", answer.json())
        booking.refresh_from_db()
        self.assertEqual(booking.status, "shipped")

    def test_goods_booked_in_do_not_become_new_again(self):
        self.assertEqual(self.move(make_booking(status=Booking.Status.BOOKED_IN), "new").status_code, 400)

    def test_a_normal_move_works_and_names_who_did_it(self):
        booking = make_booking()
        with self.assertLogs("staff.views", level="INFO") as logs:
            self.assertEqual(self.move(booking, "confirmed").status_code, 200)
        self.assertIn(f"new -> confirmed by account {self.office.pk}", "".join(logs.output))

    def test_cancelled_reopens_only_without_a_shipment(self):
        self.assertEqual(self.move(make_booking(status=Booking.Status.CANCELLED), "new").status_code, 200)
        package = Package.objects.create(user=self.customer, tracking_number="PLSM-C-1")
        with_shipment = make_booking(status=Booking.Status.CANCELLED, user=self.customer)
        Booking.objects.filter(pk=with_shipment.pk).update(package=package)
        self.assertEqual(self.move(with_shipment, "new").status_code, 400)

    def test_a_customer_cannot_change_a_status(self):
        booking = make_booking(user=self.customer)
        answer = self.as_(self.customer).patch(
            f"/api/staff/bookings/{booking.pk}/", {"status": "cancelled"}, format="json"
        )
        self.assertEqual(answer.status_code, 403)


class DeleteAccountTests(Base):
    def test_a_forged_request_without_the_csrf_token_is_refused(self):
        client = APIClient(enforce_csrf_checks=True)
        client.login(username=self.customer.username, password=PASSWORD)

        answer = client.post("/api/profile/delete/", {"current_password": PASSWORD}, format="json")

        self.assertEqual(answer.status_code, 403)
        self.assertTrue(User.objects.filter(pk=self.customer.pk).exists())
