"""Tests for "Ontvangst in ons magazijn": which ordered products reached the
warehouse (warehouse/receipts.py), the customer's overview endpoint
(accounts/views.py PackageViewSet.order_overview) and the warehouse's
counting endpoint (warehouse/views.py IntakeSheetViewSet.products).

The cases the feature promises:
  * fully received (also over two deliveries, added up);
  * partially received ("5 besteld · 3 ontvangen · 2 nog verwacht");
  * zero received;
  * unknown, for an older order and for goods that came in uncounted;
  * the products show before there is an invoice;
  * nobody sees another customer's invoice or products;
  * only warehouse/office accounts can change counts, and a count can only
    go on an order line of the sheet's own order;
  * a correction shows the next time the page is loaded.
"""

from django.contrib.auth import get_user_model
from django.urls import reverse
from django.utils import timezone
from rest_framework import status

from accounts.models import Package
from bookings.models import BookingOrder, BookingProduct
from config.testing import WarehouseAPITestCase
from invoicing.models import Invoice

from . import receipts
from .models import IntakeSheet, ProductReceipt, ProductReceiptChange
from .test_customers import make_booking, make_user

User = get_user_model()


def overview_url(package):
    return reverse("package-order-overview", args=[package.pk])


def counts_url(sheet):
    return reverse("staff-intake-products", args=[sheet.pk])


class StatusRuleTests(WarehouseAPITestCase):
    """The rule on its own, with the worked example from the request."""

    def test_the_four_statuses(self):
        self.assertEqual(receipts.status_for(5, 5), receipts.RECEIVED)
        self.assertEqual(receipts.status_for(5, 7), receipts.RECEIVED)
        self.assertEqual(receipts.status_for(5, 3), receipts.PARTIAL)
        self.assertEqual(receipts.status_for(5, 0), receipts.NOT_RECEIVED)
        self.assertEqual(receipts.status_for(5, None), receipts.UNKNOWN)
        self.assertEqual(receipts.status_for(None, 2), receipts.UNKNOWN)

    def test_still_expected_never_goes_below_zero(self):
        self.assertEqual(receipts.still_expected(5, 3), 2)
        self.assertEqual(receipts.still_expected(5, 7), 0)
        self.assertIsNone(receipts.still_expected(5, None))


class ReceiptsTestCase(WarehouseAPITestCase):
    def setUp(self):
        self.customer = make_user("klant@example.com", first_name="Klaas")
        self.other = make_user("ander@example.com", first_name="Anna")
        self.worker = make_user("wim@example.com", role="warehouse", first_name="Wim")
        self.manager = make_user("chef@example.com", role="manager", first_name="Mila")

        self.package = Package.objects.create(
            user=self.customer,
            tracking_number="PLSM-00010",
            status=Package.Status.PAID,
            warehouse_stage=Package.WarehouseStage.AWAITING_PICKUP,
        )
        self.booking = make_booking(self.customer, "PLSM-00010", package=self.package)
        self.chairs = self.add_product(self.booking, "Chair", 5)
        self.table = self.add_product(self.booking, "Table", 1)
        self.lamp = self.add_product(self.booking, "Lamp", 2)

        # Two deliveries for this order.
        self.monday = IntakeSheet.objects.create(reference="PLSM-00010", booking=self.booking, package=self.package)
        self.friday = IntakeSheet.objects.create(reference="PLSM-00010", booking=self.booking)

    def add_product(self, booking, description, quantity, shop="Ikea"):
        order, _ = BookingOrder.objects.get_or_create(
            booking=booking, shop_name=shop, defaults={"description": shop}
        )
        return BookingProduct.objects.create(
            order=order, booking=booking, description=description, quantity=quantity
        )

    def count(self, sheet, counts, user=None):
        self.client.force_authenticate(user or self.worker)
        response = self.client.put(
            counts_url(sheet),
            {"counts": [{"product": product.pk, "quantity": quantity} for product, quantity in counts]},
            format="json",
        )
        self.client.force_authenticate(None)
        return response

    def overview(self, user=None, package=None):
        self.client.force_authenticate(user or self.customer)
        response = self.client.get(overview_url(package or self.package))
        self.client.force_authenticate(None)
        return response

    def lines(self):
        response = self.overview()
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        return {line["name"]: line for line in response.data["products"]}


class CustomerOverviewTests(ReceiptsTestCase):
    def test_nothing_arrived_yet_every_product_is_not_received(self):
        lines = self.lines()
        self.assertEqual(list(lines), ["Chair", "Table", "Lamp"])
        for line in lines.values():
            self.assertEqual(line["received"], 0)
            self.assertEqual(line["status"], receipts.NOT_RECEIVED)
        self.assertEqual(lines["Chair"]["expected"], 5)

    def test_fully_partially_and_zero_received(self):
        # Monday: 3 chairs, the table, no lamps.
        self.assertEqual(
            self.count(self.monday, [(self.chairs, 3), (self.table, 1), (self.lamp, 0)]).status_code,
            status.HTTP_200_OK,
        )
        lines = self.lines()
        # 5 besteld · 3 ontvangen · 2 nog verwacht -> Gedeeltelijk ontvangen
        self.assertEqual(
            (lines["Chair"]["ordered"], lines["Chair"]["received"], lines["Chair"]["expected"]), (5, 3, 2)
        )
        self.assertEqual(lines["Chair"]["status"], receipts.PARTIAL)
        self.assertEqual(lines["Table"]["status"], receipts.RECEIVED)
        self.assertEqual(lines["Lamp"]["received"], 0)
        self.assertEqual(lines["Lamp"]["status"], receipts.NOT_RECEIVED)

    def test_two_deliveries_are_added_up(self):
        self.count(self.monday, [(self.chairs, 3)])
        self.count(self.friday, [(self.chairs, 2)])
        chair = self.lines()["Chair"]
        self.assertEqual((chair["received"], chair["expected"], chair["status"]), (5, 0, receipts.RECEIVED))

    def test_a_correction_shows_on_the_next_load(self):
        self.count(self.monday, [(self.chairs, 3)])
        self.assertEqual(self.lines()["Chair"]["received"], 3)
        # The worker miscounted: it was 4.
        self.count(self.monday, [(self.chairs, 4)], user=self.manager)
        self.assertEqual(self.lines()["Chair"]["received"], 4)
        # One row per delivery, and the history keeps both versions.
        self.assertEqual(ProductReceipt.objects.filter(product=self.chairs).count(), 1)
        changes = list(
            ProductReceiptChange.objects.filter(product=self.chairs).order_by("id").values_list(
                "quantity_before", "quantity_after"
            )
        )
        self.assertEqual(changes, [(None, 3), (3, 4)])

    def test_an_unchanged_count_is_not_logged_again(self):
        self.count(self.monday, [(self.chairs, 3)])
        self.count(self.monday, [(self.chairs, 3)])
        self.assertEqual(ProductReceiptChange.objects.filter(product=self.chairs).count(), 1)

    def test_an_archived_delivery_does_not_count(self):
        self.count(self.monday, [(self.chairs, 3)])
        IntakeSheet.objects.filter(pk=self.monday.pk).update(archived_at=timezone.now())
        self.assertEqual(self.lines()["Chair"]["received"], 0)

    def test_goods_scanned_in_but_not_counted_is_unknown(self):
        # The package was scanned in: a box arrived, nobody opened it.
        Package.objects.filter(pk=self.package.pk).update(warehouse_stage=Package.WarehouseStage.RECEIVED)
        lines = self.lines()
        self.assertEqual(lines["Chair"]["status"], receipts.UNKNOWN)
        self.assertIsNone(lines["Chair"]["received"])
        self.assertIsNone(lines["Chair"]["expected"])
        # Once counted, the counted product is known; the rest stay unknown.
        self.count(self.monday, [(self.chairs, 2)])
        lines = self.lines()
        self.assertEqual(lines["Chair"]["status"], receipts.PARTIAL)
        self.assertEqual(lines["Table"]["status"], receipts.UNKNOWN)

    def test_a_released_sheet_without_counts_is_unknown(self):
        self.monday.release()
        self.assertEqual(self.lines()["Lamp"]["status"], receipts.UNKNOWN)

    def test_an_older_booking_without_order_lines_is_unknown(self):
        old_package = Package.objects.create(
            user=self.customer, tracking_number="PLS-0001", status=Package.Status.DELIVERED
        )
        old = make_booking(self.customer, "PLS-0001", package=old_package, contents="Kleding")
        BookingOrder.objects.create(booking=old, shop_name="Zalando", description="Two jackets")
        response = self.overview(package=old_package)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        [line] = response.data["products"]
        self.assertEqual((line["name"], line["store"]), ("Two jackets", "Zalando"))
        self.assertEqual(line["status"], receipts.UNKNOWN)
        self.assertIsNone(line["ordered"])

    def test_a_shipment_without_a_booking_is_unknown(self):
        bare = Package.objects.create(user=self.customer, tracking_number="PLS-0002", description="Boxes")
        [line] = self.overview(package=bare).data["products"]
        self.assertEqual((line["name"], line["status"]), ("Boxes", receipts.UNKNOWN))


class InvoiceInOverviewTests(ReceiptsTestCase):
    def test_products_show_before_the_invoice_is_available(self):
        response = self.overview()
        self.assertIsNone(response.data["invoice"])
        self.assertEqual(len(response.data["products"]), 3)

    def test_an_invoice_still_in_review_is_not_shown(self):
        Invoice.objects.create(package=self.package, status=Invoice.Status.PENDING_REVIEW)
        self.assertIsNone(self.overview().data["invoice"])

    def test_a_sent_invoice_is_shown_with_its_download_link(self):
        invoice = Invoice.objects.create(
            package=self.package,
            status=Invoice.Status.SENT,
            sent_at=timezone.now(),
            reviewed_by=self.manager,
            reviewed_at=timezone.now(),
            pdf="invoices/2026/test.pdf",
        )
        data = self.overview().data["invoice"]
        self.assertEqual(data["id"], invoice.pk)
        self.assertEqual(data["download_url"], reverse("invoice-pdf", args=[invoice.pk]))
        self.assertEqual(data["lines"], [])


class PermissionTests(ReceiptsTestCase):
    def test_another_customer_gets_a_404_not_the_products_or_invoice(self):
        response = self.overview(user=self.other)
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.assertNotIn("products", response.data)

    def test_another_customers_invoice_pdf_is_a_404(self):
        invoice = Invoice.objects.create(
            package=self.package,
            status=Invoice.Status.SENT,
            sent_at=timezone.now(),
            reviewed_by=self.manager,
            reviewed_at=timezone.now(),
            pdf="invoices/2026/test.pdf",
        )
        self.client.force_authenticate(self.other)
        response = self.client.get(reverse("invoice-pdf", args=[invoice.pk]))
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_signed_out_is_refused(self):
        response = self.client.get(overview_url(self.package))
        self.assertIn(response.status_code, (status.HTTP_401_UNAUTHORIZED, status.HTTP_403_FORBIDDEN))

    def test_a_customer_cannot_read_or_change_counts(self):
        response = self.count(self.monday, [(self.chairs, 5)], user=self.customer)
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.client.force_authenticate(self.customer)
        self.assertEqual(self.client.get(counts_url(self.monday)).status_code, status.HTTP_403_FORBIDDEN)
        self.assertFalse(ProductReceipt.objects.exists())

    def test_workers_and_managers_can_count(self):
        self.assertEqual(self.count(self.monday, [(self.chairs, 1)]).status_code, status.HTTP_200_OK)
        self.assertEqual(
            self.count(self.monday, [(self.chairs, 2)], user=self.manager).status_code, status.HTTP_200_OK
        )


class MatchingTests(ReceiptsTestCase):
    def test_the_same_product_on_another_order_is_kept_apart(self):
        # Another customer ordered the very same chair.
        other_package = Package.objects.create(user=self.other, tracking_number="PLSM-00011")
        other_booking = make_booking(self.other, "PLSM-00011", package=other_package)
        other_chairs = self.add_product(other_booking, "Chair", 5)
        other_sheet = IntakeSheet.objects.create(reference="PLSM-00011", booking=other_booking)

        self.count(other_sheet, [(other_chairs, 5)])
        self.count(self.monday, [(self.chairs, 1)])

        self.assertEqual(self.lines()["Chair"]["received"], 1)
        [theirs] = self.overview(user=self.other, package=other_package).data["products"]
        self.assertEqual(theirs["received"], 5)

    def test_a_count_for_another_orders_line_is_refused(self):
        other_booking = make_booking(self.other, "PLSM-00012")
        other_chairs = self.add_product(other_booking, "Chair", 5)
        response = self.count(self.monday, [(other_chairs, 5)])
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(ProductReceipt.objects.exists())

    def test_bad_counts_are_refused_and_nothing_is_saved(self):
        for counts in (
            [(self.chairs, -1)],
            [(self.chairs, receipts.MAX_COUNT + 1)],
            [(self.chairs, 1), (self.chairs, 2)],
        ):
            with self.subTest(counts=counts):
                response = self.count(self.monday, counts)
                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(ProductReceipt.objects.exists())

    def test_an_archived_sheet_cannot_be_counted(self):
        IntakeSheet.objects.filter(pk=self.monday.pk).update(archived_at=timezone.now())
        self.assertEqual(self.count(self.monday, [(self.chairs, 1)]).status_code, status.HTTP_400_BAD_REQUEST)

    def test_a_sheet_without_a_booking_has_nothing_to_count(self):
        loose = IntakeSheet.objects.create(reference="BOX-1")
        self.client.force_authenticate(self.worker)
        response = self.client.get(counts_url(loose))
        self.assertEqual(response.data, {"booking": None, "lines": []})
        self.assertEqual(self.count(loose, [(self.chairs, 1)]).status_code, status.HTTP_400_BAD_REQUEST)

    def test_the_staff_view_shows_this_delivery_and_the_others(self):
        self.count(self.friday, [(self.chairs, 2)])
        self.count(self.monday, [(self.chairs, 3)])
        self.client.force_authenticate(self.worker)
        data = self.client.get(counts_url(self.monday)).data
        chair = next(line for line in data["lines"] if line["name"] == "Chair")
        self.assertEqual(
            (chair["counted_here"], chair["counted_elsewhere"], chair["received"], chair["status"]),
            (3, 2, 5, receipts.RECEIVED),
        )
        self.assertEqual(chair["confirmed_by"], "Wim")
        table = next(line for line in data["lines"] if line["name"] == "Table")
        self.assertIsNone(table["counted_here"])


class OfficeBookingPageTests(ReceiptsTestCase):
    """Dashboard -> Bookings shows the same rows as the customer's page."""

    def test_the_booking_shows_what_the_warehouse_counted(self):
        self.count(self.monday, [(self.chairs, 3)])
        office = make_user("kantoor@example.com", role="office")
        self.client.force_authenticate(office)
        data = self.client.get(reverse("staff-booking-detail", args=[self.booking.pk])).data
        rows = {row["name"]: row for row in data["received_products"]}
        self.assertEqual(
            (rows["Chair"]["ordered"], rows["Chair"]["received"], rows["Chair"]["expected"]), (5, 3, 2)
        )
        self.assertEqual(rows["Chair"]["status"], receipts.PARTIAL)
        # Identical to what the customer sees.
        self.assertEqual(data["received_products"], self.overview().data["products"])


class OfficeReceivedButtonTests(ReceiptsTestCase):
    """The admin's "Bestelling ontvangen" / "Product ontvangen" buttons on
    Dashboard -> Bookings (staff/views.py BookingViewSet._mark_received)."""

    def setUp(self):
        super().setUp()
        self.admin = make_user("admin@example.com", role="admin", first_name="Ada")
        self.office = make_user("kantoor@example.com", role="office")
        self.order = self.chairs.order

    def press(self, kind, row, received=True, user=None):
        self.client.force_authenticate(user or self.admin)
        response = self.client.post(
            reverse(f"staff-booking-{kind}-received", args=[self.booking.pk, row.pk]),
            {"received": received},
            format="json",
        )
        self.client.force_authenticate(None)
        return response

    def test_one_product_received_shows_to_the_customer(self):
        response = self.press("product", self.lamp)
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        lines = self.lines()
        self.assertEqual((lines["Lamp"]["received"], lines["Lamp"]["status"]), (2, receipts.RECEIVED))
        # Only that product: the rest of the store order is not received.
        self.assertEqual(lines["Chair"]["status"], receipts.NOT_RECEIVED)
        # The office sees who pressed it.
        product = next(p for o in response.data["orders"] for p in o["products"] if p["id"] == self.lamp.pk)
        self.assertEqual(product["received_by_name"], "Ada")

    def test_the_whole_store_order_received(self):
        self.count(self.monday, [(self.chairs, 3)])
        self.assertEqual(self.press("order", self.order).status_code, status.HTTP_200_OK)
        for line in self.lines().values():
            self.assertEqual(line["status"], receipts.RECEIVED)
        self.assertEqual(self.lines()["Chair"]["received"], 5)

    def test_it_can_be_undone(self):
        self.press("order", self.order)
        self.press("order", self.order, received=False)
        self.assertEqual(self.lines()["Chair"]["status"], receipts.NOT_RECEIVED)

    def test_the_customer_sees_it_on_my_bookings_too(self):
        # "My bookings" lists bookings that are not a shipment yet.
        self.booking.package = None
        self.booking.save(update_fields=["package"])
        self.press("product", self.lamp)
        self.client.force_authenticate(self.customer)
        data = self.client.get(reverse("my-bookings")).data
        rows = data["results"] if isinstance(data, dict) else data
        products = [p for b in rows for o in b["orders"] for p in o["products"]]
        lamp = next(p for p in products if p["id"] == self.lamp.pk)
        self.assertIsNotNone(lamp["received_at"])
        # Who pressed it is the office's business only.
        self.assertNotIn("received_by_name", lamp)

    def test_only_an_admin_can_press_it(self):
        for user in (self.office, self.worker, self.customer):
            with self.subTest(user=user.email):
                response = self.press("product", self.lamp, user=user)
                self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.lamp.refresh_from_db()
        self.assertIsNone(self.lamp.received_at)

    def test_a_product_of_another_booking_is_a_404(self):
        other = make_booking(self.other, "PLSM-00099")
        theirs = self.add_product(other, "Chair", 1)
        self.assertEqual(self.press("product", theirs).status_code, status.HTTP_404_NOT_FOUND)

    def test_received_must_be_true_or_false(self):
        self.assertEqual(self.press("product", self.lamp, received="yes").status_code, status.HTTP_400_BAD_REQUEST)

    def test_an_older_store_row_shows_received(self):
        old_package = Package.objects.create(user=self.customer, tracking_number="PLS-0005")
        old = make_booking(self.customer, "PLS-0005", package=old_package)
        order = BookingOrder.objects.create(booking=old, shop_name="Bol.com", description="Laptop")
        self.client.force_authenticate(self.admin)
        self.client.post(
            reverse("staff-booking-order-received", args=[old.pk, order.pk]), {"received": True}, format="json"
        )
        [line] = self.overview(package=old_package).data["products"]
        self.assertEqual(line["status"], receipts.RECEIVED)

    def test_the_customers_invoice_document_shows_on_the_booking(self):
        from django.core.files.base import ContentFile

        from bookings.models import BookingAttachment

        attachment = BookingAttachment(
            booking=self.booking,
            order=self.order,
            kind=BookingAttachment.Kind.INVOICE,
            original_name="factuur-bol.pdf",
            content_type="application/pdf",
        )
        attachment.file.save("f.pdf", ContentFile(b"%PDF-1.4"), save=True)
        try:
            self.client.force_authenticate(self.admin)
            data = self.client.get(reverse("staff-booking-detail", args=[self.booking.pk])).data
            [order] = data["orders"]
            self.assertEqual([(d["kind"], d["name"]) for d in order["documents"]], [("invoice", "factuur-bol.pdf")])
        finally:
            attachment.file.delete(save=False)


class ReceivedNotificationTests(OfficeReceivedButtonTests):
    """Pressing "Product ontvangen" / "Bestelling ontvangen" tells the customer
    (notifications/services.py notify_item_received): a bell row and an
    e-mail in their language, once per press."""

    def press(self, *args, **kwargs):
        # The e-mail is sent from a transaction.on_commit hook, which a test
        # only runs when asked to (as in notifications/test_language_and_received.py).
        with self.captureOnCommitCallbacks(execute=True):
            return super().press(*args, **kwargs)

    def notes(self):
        from notifications.models import Notification

        return list(Notification.objects.filter(user=self.customer).order_by("id"))

    def test_pressing_a_product_notifies_the_customer_once(self):
        from django.core import mail

        self.press("product", self.lamp)
        [note] = self.notes()
        self.assertEqual(note.context["status"], "item_received")
        self.assertEqual((note.context["item"], note.context["shop"]), ("Lamp", "Ikea"))
        self.assertEqual(note.package, self.package)
        # The e-mail names what arrived, in Dutch (no language set yet).
        self.assertEqual(len(mail.outbox), 1)
        self.assertIn("Een product van uw bestelling is aangekomen", mail.outbox[0].subject)
        self.assertIn("Lamp (van Ikea)", mail.outbox[0].body)

    def test_pressing_again_does_not_notify_twice(self):
        self.press("product", self.lamp)
        self.press("product", self.lamp)  # already received: nothing changes
        self.assertEqual(len(self.notes()), 1)

    def test_undo_sends_nothing_and_a_new_press_notifies_again(self):
        self.press("product", self.lamp)
        self.press("product", self.lamp, received=False)
        self.assertEqual(len(self.notes()), 1)
        self.press("product", self.lamp)
        self.assertEqual(len(self.notes()), 2)

    def test_the_whole_order_has_its_own_message(self):
        self.press("order", self.order)
        [note] = self.notes()
        self.assertEqual(note.context["status"], "order_received")

    def test_english_and_papiamentu_customers_get_their_language(self):
        from django.core import mail

        for language, expected in (("en", "has arrived at our warehouse"), ("pap", "a yega na nos depósito")):
            with self.subTest(language=language):
                mail.outbox.clear()
                self.customer.language = language
                self.customer.save(update_fields=["language"])
                self.press("product", self.lamp)
                self.assertIn(expected, mail.outbox[-1].subject)
                self.assertIn("Lamp", mail.outbox[-1].body)
                self.press("product", self.lamp, received=False)

    def test_a_stray_brace_in_the_item_name_does_not_break_the_mail(self):
        from django.core import mail

        self.lamp.description = "Lamp {shop} {0}"
        self.lamp.save(update_fields=["description"])
        self.press("product", self.lamp)
        self.assertIn("Lamp {shop} {0}", mail.outbox[0].body)

    def test_the_shipping_e_mail_preference_is_respected_but_the_bell_row_stays(self):
        from django.core import mail

        self.customer.notify_shipping = False
        self.customer.save(update_fields=["notify_shipping"])
        self.press("product", self.lamp)
        self.assertEqual(len(self.notes()), 1)
        self.assertEqual(mail.outbox, [])

    def test_a_booking_without_an_account_notifies_nobody(self):
        from notifications.models import Notification

        self.booking.user = None
        self.booking.save(update_fields=["user"])
        response = self.press("product", self.lamp)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(Notification.objects.count(), 0)

    def test_a_refused_press_notifies_nobody(self):
        self.press("product", self.lamp, user=self.office)
        self.assertEqual(self.notes(), [])


class OrderNumberTests(ReceiptsTestCase):
    """The webshop's own order number, typed by the customer (optional)."""

    def url(self, order=None):
        order = order or self.chairs.order
        return reverse("my-order-number", args=[self.booking.pk, order.pk])

    def set_number(self, value, user=None):
        self.client.force_authenticate(user or self.customer)
        return self.client.patch(self.url(), {"order_number": value}, format="json")

    def test_a_customer_sets_and_clears_the_order_number(self):
        response = self.set_number("  1234567890   ")
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        self.assertEqual(response.data["order_number"], "1234567890")
        self.chairs.order.refresh_from_db()
        self.assertEqual(self.chairs.order.order_number, "1234567890")

        self.assertEqual(self.set_number("").data["order_number"], "")

    def test_it_is_optional(self):
        self.assertEqual(self.chairs.order.order_number, "")

    def test_somebody_elses_order_is_a_404(self):
        self.assertEqual(self.set_number("1", user=self.other).status_code, status.HTTP_404_NOT_FOUND)

    def test_it_cannot_be_too_long_or_missing(self):
        self.assertEqual(self.set_number("x" * 101).status_code, status.HTTP_400_BAD_REQUEST)
        self.client.force_authenticate(self.customer)
        response = self.client.patch(self.url(), {}, format="json")
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_a_shipped_booking_is_closed(self):
        self.booking.status = "shipped"
        self.booking.save(update_fields=["status"])
        self.assertEqual(self.set_number("1").status_code, status.HTTP_403_FORBIDDEN)

    def test_the_office_sees_it(self):
        self.set_number("ABC-99")
        office = make_user("kantoor@example.com", role="office")
        self.client.force_authenticate(office)
        data = self.client.get(reverse("staff-booking-detail", args=[self.booking.pk])).data
        self.assertEqual(data["orders"][0]["order_number"], "ABC-99")


class InvoiceRequestTests(ReceiptsTestCase):
    """The office's "Factuur opvragen" button: ask the customer for a missing invoice."""

    def setUp(self):
        super().setUp()
        self.office = make_user("kantoor@example.com", role="office")
        self.order = self.chairs.order

    def ask(self, user=None):
        with self.captureOnCommitCallbacks(execute=True):
            self.client.force_authenticate(user or self.office)
            response = self.client.post(
                reverse("staff-booking-order-request-invoice", args=[self.booking.pk, self.order.pk])
            )
        self.client.force_authenticate(None)
        return response

    def notes(self):
        from notifications.models import Notification

        return list(Notification.objects.filter(user=self.customer, context__status="invoice_requested"))

    def attach_invoice(self):
        from django.core.files.base import ContentFile

        from bookings.models import BookingAttachment

        attachment = BookingAttachment(
            booking=self.booking,
            order=self.order,
            kind=BookingAttachment.Kind.INVOICE,
            original_name="factuur.pdf",
            content_type="application/pdf",
        )
        attachment.file.save("f.pdf", ContentFile(b"%PDF-1.4"), save=True)
        return attachment

    def test_asking_tells_the_customer_in_their_language(self):
        from django.core import mail

        response = self.ask()

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        [note] = self.notes()
        self.assertEqual((note.context["shop"], note.context["item"]), ("Ikea", "Ikea"))
        self.assertEqual(len(mail.outbox), 1)
        self.assertIn("Wij missen de factuur", mail.outbox[0].subject)
        # The e-mail points at the booking, where the invoice is added.
        self.assertIn("/profile#bookings", mail.outbox[0].body)

    def test_it_is_recorded_on_the_order(self):
        response = self.ask()
        order = response.data["orders"][0]
        self.assertIsNotNone(order["invoice_requested_at"])
        self.assertEqual(order["invoice_requested_by_name"], "kantoor@example.com")

    def test_the_office_sees_whether_the_customer_read_the_request(self):
        response = self.ask()
        delivery = response.data["orders"][0]["invoice_request_delivery"]
        # Not read yet. (The e-mail goes out after the request is saved.)
        self.assertIsNone(delivery["read_at"])

        [note] = self.notes()
        self.assertEqual(note.context["order_id"], self.order.pk)
        note.mark_read()
        self.client.force_authenticate(self.office)
        booking = self.client.get(reverse("staff-booking-detail", args=[self.booking.pk])).data
        delivery = booking["orders"][0]["invoice_request_delivery"]
        self.assertIsNotNone(delivery["read_at"])
        self.assertIsNotNone(delivery["emailed_at"])

    def test_a_request_from_before_the_order_id_was_stored_is_still_found(self):
        self.ask()
        [note] = self.notes()
        del note.context["order_id"]
        # The oldest ones have no booking number either.
        del note.context["booking_number"]
        note.save(update_fields=["context"])
        self.client.force_authenticate(self.office)
        booking = self.client.get(reverse("staff-booking-detail", args=[self.booking.pk])).data
        self.assertIsNotNone(booking["orders"][0]["invoice_request_delivery"])

    def test_an_english_customer_gets_english(self):
        from django.core import mail

        self.customer.language = "en"
        self.customer.save(update_fields=["language"])
        self.ask()
        self.assertIn("We are missing the invoice", mail.outbox[0].subject)

    def test_the_customer_is_not_asked_twice_within_a_day(self):
        self.ask()
        again = self.ask()
        self.assertEqual(again.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("24 hours", again.data["detail"][0])
        self.assertEqual(len(self.notes()), 1)

    def test_after_a_day_it_can_be_asked_again(self):
        from datetime import timedelta

        from django.utils import timezone

        self.ask()
        type(self.order).objects.filter(pk=self.order.pk).update(
            invoice_requested_at=timezone.now() - timedelta(hours=25)
        )
        self.assertEqual(self.ask().status_code, status.HTTP_200_OK)
        self.assertEqual(len(self.notes()), 2)

    def test_nothing_is_asked_when_the_invoice_is_already_there(self):
        self.attach_invoice()
        response = self.ask()
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.notes(), [])

    def test_a_booking_without_an_account_has_nobody_to_ask(self):
        self.booking.user = None
        self.booking.save(update_fields=["user"])
        response = self.ask()
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("without an account", response.data["detail"][0])

    def test_a_shipped_booking_is_not_asked(self):
        self.booking.status = "shipped"
        self.booking.save(update_fields=["status"])
        self.assertEqual(self.ask().status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(self.notes(), [])

    def test_only_staff_can_ask(self):
        for user in (self.customer, self.worker, self.manager):
            with self.subTest(user=user.email):
                self.assertEqual(self.ask(user).status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.notes(), [])

    def test_the_bell_text_has_every_language(self):
        from notifications.messages import MESSAGES

        for language, copy in MESSAGES.items():
            self.assertIn("invoice_requested", copy["subjects"], language)
            self.assertIn("{item}", copy["lines"]["invoice_requested"], language)
            self.assertIn("invoice_upload", copy, language)


class ConfirmationRequestTests(InvoiceRequestTests):
    """The office's "Request Order Confirmation" button.

    Inherits the invoice-request tests' helpers (and, on purpose, re-runs them:
    the invoice request must behave exactly as before now that both buttons
    share one helper). Everything below is about the ORDER CONFIRMATION.
    """

    def ask_confirmation(self, user=None):
        with self.captureOnCommitCallbacks(execute=True):
            self.client.force_authenticate(user or self.office)
            response = self.client.post(
                reverse("staff-booking-order-request-confirmation", args=[self.booking.pk, self.order.pk])
            )
        self.client.force_authenticate(None)
        return response

    def confirmation_notes(self):
        from notifications.models import Notification

        return list(Notification.objects.filter(user=self.customer, context__status="confirmation_requested"))

    def attach_confirmation(self):
        from django.core.files.base import ContentFile

        from bookings.models import BookingAttachment

        attachment = BookingAttachment(
            booking=self.booking,
            order=self.order,
            kind=BookingAttachment.Kind.ORDER_CONFIRMATION,
            original_name="orderbevestiging.pdf",
            content_type="application/pdf",
        )
        attachment.file.save("c.pdf", ContentFile(b"%PDF-1.4"), save=True)
        return attachment

    def test_asking_records_when_and_by_whom_and_notifies_the_customer(self):
        response = self.ask_confirmation()

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        order = response.data["orders"][0]
        self.assertIsNotNone(order["confirmation_requested_at"])
        self.assertEqual(order["confirmation_requested_by_name"], "kantoor@example.com")
        [note] = self.confirmation_notes()
        # The notification names the booking, so the customer sees which one it is.
        self.assertEqual(note.context["booking_number"], self.booking.reference)
        self.assertTrue(self.booking.reference.startswith("PLSM-"))

    def test_the_e_mail_asks_for_the_document_and_names_the_booking(self):
        from django.core import mail

        self.customer.language = "en"
        self.customer.save(update_fields=["language"])

        self.ask_confirmation()

        [message] = mail.outbox
        self.assertEqual(message.subject, "Order Confirmation Required | Pay Less Shop More")
        self.assertIn("We are processing your booking.", message.body)
        self.assertIn("upload your order confirmation", message.body)
        self.assertIn(f"Booking Number: {self.booking.reference}", message.body)
        self.assertIn("/profile#bookings", message.body)
        self.assertIn("Pay Less Shop More Team", message.body)

    def test_the_e_mail_is_in_the_customers_language(self):
        from django.core import mail

        self.ask_confirmation()  # no language set: Dutch
        self.assertEqual(mail.outbox[0].subject, "Orderbevestiging vereist | Pay Less Shop More")
        self.assertIn(f"Boekingsnummer: {self.booking.reference}", mail.outbox[0].body)

    def test_a_stray_brace_in_the_booking_text_does_not_break_it(self):
        from django.core import mail

        self.order.description = "Laptop {booking} {0}"
        self.order.save(update_fields=["description"])
        self.ask_confirmation()
        self.assertEqual(len(mail.outbox), 1)

    def test_it_is_not_asked_twice_within_a_day(self):
        self.ask_confirmation()
        again = self.ask_confirmation()

        self.assertEqual(again.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("24 hours", again.data["detail"][0])
        self.assertEqual(len(self.confirmation_notes()), 1)

    def test_it_can_be_asked_again_after_a_day(self):
        from datetime import timedelta

        from django.utils import timezone

        self.ask_confirmation()
        type(self.order).objects.filter(pk=self.order.pk).update(
            confirmation_requested_at=timezone.now() - timedelta(hours=25)
        )
        self.assertEqual(self.ask_confirmation().status_code, status.HTTP_200_OK)
        self.assertEqual(len(self.confirmation_notes()), 2)

    def test_nothing_is_asked_when_the_confirmation_is_already_uploaded(self):
        self.attach_confirmation()
        response = self.ask_confirmation()
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("already has an order confirmation", response.data["detail"][0])
        self.assertEqual(self.confirmation_notes(), [])

    def test_an_invoice_does_not_count_as_the_confirmation(self):
        self.attach_invoice()
        self.assertEqual(self.ask_confirmation().status_code, status.HTTP_200_OK)

    def test_asking_for_one_document_does_not_touch_the_other(self):
        self.ask_confirmation()
        self.order.refresh_from_db()
        self.assertIsNone(self.order.invoice_requested_at)

        self.ask()  # the invoice
        self.order.refresh_from_db()
        self.assertIsNotNone(self.order.invoice_requested_at)
        self.assertIsNotNone(self.order.confirmation_requested_at)

    def test_no_account_and_closed_bookings_are_refused(self):
        self.booking.status = "shipped"
        self.booking.save(update_fields=["status"])
        self.assertEqual(self.ask_confirmation().status_code, status.HTTP_400_BAD_REQUEST)

        self.booking.status = "confirmed"
        self.booking.user = None
        self.booking.save(update_fields=["status", "user"])
        response = self.ask_confirmation()
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("without an account", response.data["detail"][0])

    def test_only_staff_can_ask(self):
        for user in (self.customer, self.worker, self.manager):
            with self.subTest(user=user.email):
                self.assertEqual(self.ask_confirmation(user).status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.confirmation_notes(), [])

    def test_somebody_elses_order_is_not_found(self):
        other_booking = make_booking(self.other, "PLSM-00098")
        theirs = self.add_product(other_booking, "Chair", 1)
        self.client.force_authenticate(self.office)
        response = self.client.post(
            reverse("staff-booking-order-request-confirmation", args=[self.booking.pk, theirs.order.pk])
        )
        # The order belongs to another booking, so it is not found under this one.
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_the_customer_sees_that_it_was_asked_but_not_by_whom(self):
        self.booking.package = None
        self.booking.save(update_fields=["package"])
        self.ask_confirmation()

        self.client.force_authenticate(self.customer)
        data = self.client.get(reverse("my-bookings")).data
        rows = data["results"] if isinstance(data, dict) else data
        order = rows[0]["orders"][0]
        self.assertIsNotNone(order["confirmation_requested_at"])
        self.assertNotIn("confirmation_requested_by_name", order)

    def test_the_customer_can_upload_it_to_their_own_booking_only(self):
        from django.core.files.uploadedfile import SimpleUploadedFile

        url = reverse("my-order-documents", args=[self.booking.pk, self.order.pk])
        pdf = SimpleUploadedFile("orderbevestiging.pdf", b"%PDF-1.4 hello", content_type="application/pdf")

        self.client.force_authenticate(self.other)
        refused = self.client.post(url, {"kind": "order_confirmation", "file": pdf}, format="multipart")
        self.assertEqual(refused.status_code, status.HTTP_404_NOT_FOUND)

        self.client.force_authenticate(self.customer)
        pdf = SimpleUploadedFile("orderbevestiging.pdf", b"%PDF-1.4 hello", content_type="application/pdf")
        accepted = self.client.post(url, {"kind": "order_confirmation", "file": pdf}, format="multipart")
        self.assertEqual(accepted.status_code, status.HTTP_201_CREATED, accepted.data)
        # Uploaded: the office now reads it as a document of that order.
        self.client.force_authenticate(self.office)
        data = self.client.get(reverse("staff-booking-detail", args=[self.booking.pk])).data
        [document] = data["orders"][0]["documents"]
        self.assertEqual((document["kind"], document["name"]), ("order_confirmation", "orderbevestiging.pdf"))
        self.assertIsNotNone(document["created_at"])
