"""The warehouse assistant's checks (checks.py): duplicates, whose goods,
missing measurements, needs invoice - and who may do what.
"""

from django.contrib.auth import get_user_model
from django.urls import reverse
from django.utils import timezone

from accounts.models import Package
from bookings.models import Booking
from config.testing import WarehouseAPITestCase
from invoicing.services import ensure_invoice_for_package
from prealerts.models import PreAlert
from tracking.models import Carrier

from . import checks
from .matching_keys import courier_key, tracking_key
from .models import IntakeCheck, IntakeSheet, Measurement, WarehouseAccess

User = get_user_model()
COUNTS = reverse("staff-warehouse-checks")


def make_user(name, **extra):
    return User.objects.create_user(
        username=f"{name}@example.com", email=f"{name}@example.com",
        password="a-long-enough-password", **extra,
    )


def make_sheet(number, courier="PostNL", **extra):
    """A saved sheet for a box with this tracking number on its label."""
    details = {"tracking_number": number, "carrier": courier} if number else {}
    return IntakeSheet.objects.create(shipment_details=details, supplier="bol.com", **extra)


def listing(name):
    return reverse("staff-warehouse-check-list", args=[name])


class KeyTests(WarehouseAPITestCase):
    def test_numbers_and_couriers_are_tidied(self):
        self.assertEqual(tracking_key(" 3s abc-123 456 "), "3SABC123456")
        self.assertEqual(tracking_key("hello"), "")
        self.assertEqual(courier_key("Post NL"), "postnl")
        self.assertEqual(courier_key("DHL Express"), "dhl")

    def test_a_partial_save_keeps_the_key_in_step(self):
        sheet = make_sheet("3SABC123456")
        sheet.shipment_details = {"tracking_number": "9999 8888 7777"}
        sheet.save(update_fields=["shipment_details"])
        sheet.refresh_from_db()
        self.assertEqual(sheet.tracking_key, "999988887777")


class DuplicateTests(WarehouseAPITestCase):
    def setUp(self):
        self.worker = make_user("vloer", is_warehouse=True)
        self.manager = make_user("baas", role=User.Role.MANAGER)
        self.first = make_sheet("3SABC123456")
        self.second = make_sheet("3s abc 123456", courier="post nl")
        self.client.force_authenticate(self.worker)

    def decide(self, sheet, decision, **extra):
        url = reverse("staff-intake-duplicate-decision", args=[sheet.pk])
        return self.client.post(url, {"decision": decision, **extra}, format="json")

    def count(self):
        return self.client.get(COUNTS).json()["duplicates"]

    def test_the_same_number_is_found_while_typing(self):
        response = self.client.get(
            reverse("staff-warehouse-duplicates"), {"tracking_number": "3sabc 123456", "courier": "PostNL"}
        )
        found = response.json()["matches"]
        self.assertEqual([row["sheet_id"] for row in found], [self.first.pk, self.second.pk])
        self.assertIn("received_on", found[0])

    def test_another_courier_is_not_a_match(self):
        self.assertEqual(checks.matching_sheets("3SABC123456", "DHL"), [])

    def test_flagging_is_recorded_and_only_a_manager_settles_it(self):
        self.assertEqual(self.count(), 1)
        self.assertEqual(self.decide(self.second, "duplicate_flagged").status_code, 200)
        row = IntakeCheck.objects.get(kind="duplicate_flagged")
        self.assertEqual((row.user, row.other), (self.worker, self.first))
        self.assertEqual(self.count(), 1)
        # A worker cannot wave a flagged match away, one way or another.
        self.assertEqual(self.decide(self.second, "multi_piece", other=self.first.pk).status_code, 403)
        self.assertEqual(self.decide(self.second, "not_duplicate").status_code, 403)

        self.client.force_authenticate(self.manager)
        self.assertEqual(self.decide(self.second, "not_duplicate").status_code, 200)
        self.assertEqual(self.count(), 0)
        # Nothing merged or deleted.
        self.assertEqual(IntakeSheet.objects.count(), 2)

    def test_a_shipment_in_several_pieces(self):
        third = make_sheet("3SABC123456")
        self.assertEqual(self.count(), 2)
        self.assertEqual(self.decide(self.second, "multi_piece").status_code, 200)
        self.assertEqual(self.decide(third, "multi_piece").status_code, 200)
        self.assertEqual(self.count(), 0)
        self.assertEqual(IntakeSheet.objects.count(), 3)

    def test_a_sheet_without_a_match_cannot_be_flagged(self):
        alone = make_sheet("1ZALONE0001")
        self.assertEqual(self.decide(alone, "duplicate_flagged").status_code, 400)


class CustomerSuggestionTests(WarehouseAPITestCase):
    def setUp(self):
        self.worker = make_user("vloer", is_warehouse=True)
        self.maria = make_user("maria", first_name="Maria", last_name="Martina")
        self.other = make_user("maria2", first_name="Maria", last_name="Martina")
        carrier, _ = Carrier.objects.get_or_create(code="postnl", defaults={"name": "PostNL"})
        self.alert = PreAlert.objects.create(
            user=self.maria, carrier=carrier, tracking_number="3SABC123456", shop_name="bol.com",
            description="Shoes", consignee_name="Maria Martina", declared_value=10,
            restricted_items_confirmed_at="2026-12-01T10:00:00Z",
        )
        self.client.force_authenticate(self.worker)

    def suggest(self, sheet):
        return self.client.post(reverse("staff-intake-suggest-customer", args=[sheet.pk])).json()

    def test_a_prealert_tracking_number_beats_a_shared_name(self):
        sheet = make_sheet("3S ABC 123456", recipient="Maria Martina, Hertzstraat 10")
        result = self.suggest(sheet)
        self.assertTrue(result["clear"])
        first, second = result["suggestions"]
        self.assertEqual(first["customer"]["id"], self.maria.pk)
        self.assertTrue(first["strong"])
        self.assertEqual(first["reasons"][0], {"code": "prealert_tracking", "value": self.alert.reference})
        self.assertFalse(second["strong"])
        # Suggested, never linked.
        sheet.refresh_from_db()
        self.assertIsNone(sheet.customer)
        self.assertFalse(IntakeCheck.objects.filter(kind="customer_unclear").exists())

    def test_a_name_alone_is_unclear_and_flagged(self):
        sheet = make_sheet("", recipient="Maria Martina")
        result = self.suggest(sheet)
        self.assertFalse(result["clear"])
        self.assertEqual(len(result["suggestions"]), 2)
        flag = IntakeCheck.objects.get(kind="customer_unclear")
        self.assertEqual((flag.sheet, flag.user), (sheet, self.worker))
        rows = self.client.get(listing("unassigned")).json()["results"]
        self.assertTrue(rows[0]["flagged"])

    def test_an_exact_booking_reference(self):
        booking = Booking.objects.create(user=self.other, shipping_number="PLSM-77001")
        sheet = IntakeSheet.objects.create(shipment_details={"reference": "plsm-77001"})
        result = self.suggest(sheet)
        self.assertTrue(result["clear"])
        self.assertEqual(result["suggestions"][0]["customer"]["id"], self.other.pk)
        self.assertEqual(result["suggestions"][0]["booking"], booking.pk)

    def test_saving_records_who_corrected_the_label(self):
        sheet = IntakeSheet.objects.create(created_by=self.worker)
        response = self.client.patch(
            reverse("staff-intake-detail", args=[sheet.pk]),
            {
                "recipient": "Nobody Known",
                "label_scans": [{"lines": ["x"], "source": "ai", "fields": {"recipient": "Nobody Knwn"}}],
            },
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.content)
        record = IntakeCheck.objects.get(kind="label_fields")
        self.assertEqual(record.user, self.worker)
        self.assertEqual(record.detail["recipient"], {"from": "", "to": "Nobody Known", "read": "Nobody Knwn"})
        self.assertTrue(IntakeCheck.objects.filter(kind="customer_unclear", sheet=sheet).exists())


class MeasurementListTests(WarehouseAPITestCase):
    def setUp(self):
        self.client.force_authenticate(make_user("vloer", is_warehouse=True))

    def rows(self):
        return self.client.get(listing("measurements")).json()["results"]

    def test_says_exactly_what_is_missing(self):
        sheet = make_sheet("3SABC123456")
        Measurement.objects.create(sheet=sheet, length_cm=10, width_cm=10, height_cm=10, weight_kg=1)
        Measurement.objects.create(sheet=sheet, position=1, length_cm=10, width_cm=10)
        self.assertEqual(self.rows()[0]["missing"], [{"line": 2, "fields": ["height_cm", "weight_kg"]}])

    def test_blank_sheets_and_goods_not_here_yet_are_left_out(self):
        IntakeSheet.objects.create()
        expected = Package.objects.create(user=make_user("k"), tracking_number="PLSM-1")
        make_sheet("", package=expected)
        self.assertEqual(self.rows(), [])

    def test_a_received_shipment_without_a_sheet(self):
        package = Package.objects.create(
            user=make_user("k"), tracking_number="PLSM-2", warehouse_stage=Package.WarehouseStage.RECEIVED
        )
        row = self.rows()[0]
        self.assertEqual((row["sheet_id"], row["package_id"]), (None, package.pk))


class InvoiceListTests(WarehouseAPITestCase):
    def setUp(self):
        self.worker = make_user("vloer", is_warehouse=True)
        customer = make_user("k")
        measured = Package.WarehouseStage.MEASURED
        self.needs = Package.objects.create(user=customer, tracking_number="PLSM-1", warehouse_stage=measured)
        self.draft = Package.objects.create(user=customer, tracking_number="PLSM-2", warehouse_stage=measured)
        self.sent = Package.objects.create(user=customer, tracking_number="PLSM-3", warehouse_stage=measured)
        Package.objects.create(user=customer, tracking_number="PLSM-4")  # not measured yet
        ensure_invoice_for_package(self.draft)
        invoice = ensure_invoice_for_package(self.sent)
        office, now = make_user("kantoor", is_staff=True), timezone.now()
        # The database insists a sent invoice has all of these.
        type(invoice).objects.filter(pk=invoice.pk).update(
            status="sent", reviewed_by=office, reviewed_at=now, sent_at=now, pdf="invoices/test.pdf"
        )
        self.client.force_authenticate(self.worker)

    def test_needed_and_in_progress_but_not_sent(self):
        rows = self.client.get(listing("invoices")).json()["results"]
        self.assertEqual(
            {row["reference"]: row["state"] for row in rows}, {"PLSM-1": "needed", "PLSM-2": "in_progress"}
        )
        self.assertEqual(self.client.get(COUNTS).json()["invoices"], 1)

    def test_switched_off_for_the_floor(self):
        access = WarehouseAccess.current()
        access.sections = {"invoices": False}
        access.save()
        self.assertIsNone(self.client.get(COUNTS).json()["invoices"])
        self.assertEqual(self.client.get(listing("invoices")).status_code, 403)


class AccessTests(WarehouseAPITestCase):
    def test_customers_and_visitors_are_refused(self):
        urls = [COUNTS, listing("duplicates"), reverse("staff-warehouse-duplicates")]
        for url in urls:
            self.assertIn(self.client.get(url).status_code, (401, 403))
        self.client.force_authenticate(make_user("klant"))
        for url in urls:
            self.assertEqual(self.client.get(url).status_code, 403)
