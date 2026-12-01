"""The offer builder: who may do what, how long a price counts, and the e-mail."""

import base64
import shutil
import tempfile
from datetime import timedelta
from unittest import mock

from django.contrib.auth import get_user_model
from django.core import mail
from django.test import override_settings
from django.urls import reverse
from django.utils import timezone
from rest_framework import status

from config.testing import ThrottleFreeAPITestCase
from enquiries.models import QuoteRequest

from .models import VALID_DAYS, Offer

User = get_user_model()


class OfferTestCase(ThrottleFreeAPITestCase):
    def setUp(self):
        super().setUp()
        media = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, media, ignore_errors=True)
        override = override_settings(MEDIA_ROOT=media)
        override.enable()
        self.addCleanup(override.disable)

        self.office = self.person("kantoor@example.com", User.Role.OFFICE)
        self.admin = self.person("baas@example.com", User.Role.ADMIN)
        self.customer = self.person("klant@example.com", User.Role.CUSTOMER)
        self.quote = QuoteRequest.objects.create(
            destination="Curaçao", first_name="Ana", last_name="Silva",
            email="ana@example.com", message="Two boxes", language="en",
        )
        self.client.force_authenticate(self.office)

    def person(self, email, role):
        return User.objects.create_user(
            username=email, email=email, password="a-long-enough-password", role=role
        )

    def body(self, **changes):
        return {
            "customer_name": "Ana Silva",
            "customer_address": "Kaya Grandi 24\nWillemstad",
            "email": "ana@example.com",
            "language": "en",
            "goods_description": "Two boxes",
            "lines": [
                {"kind": "charge", "description": "Zeevracht", "amount": "100.00"},
                {"kind": "charge", "description": "Handling", "amount": "50.00"},
            ],
            **changes,
        }

    def make(self, **changes):
        response = self.client.post(reverse("staff-offer-list"), self.body(**changes), format="json")
        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        return Offer.objects.get(pk=response.data["id"])

    def url(self, offer, name="detail"):
        return reverse(f"staff-offer-{name}", args=[offer.pk])

    def send(self, offer):
        return self.client.post(self.url(offer, "send"))


class BuildingTests(OfferTestCase):
    def test_a_draft_is_saved_with_its_totals(self):
        offer = self.make()

        data = self.client.get(self.url(offer)).data

        self.assertEqual(data["state"], "draft")
        self.assertEqual(data["number"], f"PLSM-O-{offer.pk:04d}")
        self.assertEqual(data["totals"]["subtotal"], "150.00")
        self.assertEqual(data["totals"]["total"], "181.50")  # 21% VAT
        self.assertIsNone(data["valid_until"])

    def test_a_verified_export_has_no_vat(self):
        offer = self.make(export_verified=True)

        self.assertEqual(self.client.get(self.url(offer)).data["totals"]["total"], "150.00")

    def test_it_starts_filled_in_from_a_quote_request(self):
        response = self.client.get(reverse("staff-offer-defaults"), {"quote": self.quote.pk})

        self.assertEqual(response.data["customer_name"], "Ana Silva")
        self.assertEqual(response.data["email"], "ana@example.com")
        self.assertEqual(response.data["language"], "en")
        self.assertEqual(response.data["request"]["message"], "Two boxes")
        self.assertEqual(response.data["valid_days"], 30)
        self.assertFalse(response.data["can_rename"])

    def test_lines_are_checked(self):
        for lines in (
            [],
            [{"kind": "charge", "description": "", "amount": "1.00"}],
            [{"kind": "charge", "description": "x", "amount": "-1.00"}],
        ):
            response = self.client.post(
                reverse("staff-offer-list"), self.body(lines=lines), format="json"
            )
            self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, lines)
        self.assertFalse(Offer.objects.exists())

    def test_the_preview_is_a_pdf_and_saves_nothing(self):
        response = self.client.post(reverse("staff-offer-preview"), self.body(), format="json")

        pdf = base64.b64decode(response.data["pdf"])
        self.assertTrue(pdf.startswith(b"%PDF-"))
        self.assertIn(b"OFFERTE", pdf)
        self.assertIn(b"Ana Silva", pdf)
        self.assertNotIn(b"FACTUUR", pdf)
        self.assertFalse(Offer.objects.exists())

    def test_the_list_can_be_searched_and_filtered(self):
        offer = self.make()
        self.make(customer_name="Bo Jansen", email="bo@example.com")
        listing = reverse("staff-offer-list")

        def ids(**query):
            return [row["id"] for row in self.client.get(listing, query).data["results"]]

        self.assertEqual(ids(search="silva"), [offer.pk])
        self.assertEqual(ids(search=offer.number), [offer.pk])
        self.assertEqual(len(ids(state="draft")), 2)
        self.assertEqual(ids(state="sent"), [])

    def test_customers_and_visitors_are_refused(self):
        offer = self.make()
        for user in (self.customer, None):
            self.client.force_authenticate(user)
            for url in (reverse("staff-offer-list"), self.url(offer), self.url(offer, "pdf")):
                self.assertEqual(self.client.get(url).status_code, status.HTTP_403_FORBIDDEN)


class NameTests(OfferTestCase):
    def test_only_an_admin_may_change_the_name_from_the_request(self):
        body = self.body(quote=self.quote.pk, customer_name="Ana Silva Trading BV")

        refused = self.client.post(reverse("staff-offer-list"), body, format="json")
        self.client.force_authenticate(self.admin)
        allowed = self.client.post(reverse("staff-offer-list"), body, format="json")

        self.assertEqual(refused.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("customer_name", refused.data)
        self.assertEqual(allowed.status_code, status.HTTP_201_CREATED)
        self.assertEqual(allowed.data["customer_name"], "Ana Silva Trading BV")
        # The name is on the offer only.
        self.quote.refresh_from_db()
        self.assertEqual(self.quote.full_name, "Ana Silva")

    def test_only_an_admin_may_rename_a_saved_offer(self):
        offer = self.make()
        changed = self.body(customer_name="Somebody Else")

        refused = self.client.put(self.url(offer), changed, format="json")
        self.client.force_authenticate(self.admin)
        allowed = self.client.put(self.url(offer), changed, format="json")

        self.assertEqual(refused.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(allowed.status_code, status.HTTP_200_OK)
        offer.refresh_from_db()
        self.assertEqual(offer.customer_name, "Somebody Else")

    def test_the_office_can_still_change_the_rest(self):
        offer = self.make()

        response = self.client.put(
            self.url(offer), self.body(goods_description="Three boxes"), format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)

    def test_adjustments_are_for_admins(self):
        lines = self.body()["lines"] + [
            {"kind": "adjustment", "description": "", "amount": "-10.00"}
        ]

        response = self.client.post(
            reverse("staff-offer-list"), self.body(lines=lines), format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)


class SendingTests(OfferTestCase):
    def test_sending_emails_the_pdf_and_starts_the_30_days(self):
        offer = self.make(quote=self.quote.pk)

        response = self.send(offer)

        self.assertEqual(response.data["state"], "sent", response.data)
        offer.refresh_from_db()
        self.assertEqual(VALID_DAYS, 30)
        self.assertEqual(offer.offer_date, timezone.localdate())
        self.assertEqual(offer.valid_until, offer.offer_date + timedelta(days=30))
        [message] = mail.outbox
        self.assertEqual(message.to, ["ana@example.com"])
        self.assertIn(offer.number, message.subject)
        self.assertIn("valid until", message.body)
        name, content, kind = message.attachments[0]
        self.assertEqual((name, kind), (f"{offer.number}.pdf", "application/pdf"))
        self.assertIn(b"Deze offerte is geldig tot en met", content)
        self.quote.refresh_from_db()
        self.assertEqual(self.quote.status, QuoteRequest.Status.QUOTED)

    def test_a_failed_email_leaves_it_a_draft(self):
        offer = self.make()

        with mock.patch("offers.sending.EmailMessage.send", side_effect=OSError("mail is down")):
            response = self.send(offer)

        self.assertEqual(response.data["state"], "draft")
        self.assertIn("mail is down", response.data["send_error"])
        offer.refresh_from_db()
        self.assertIsNone(offer.valid_until)
        self.assertFalse(offer.pdf)

    def test_a_sent_offer_is_final(self):
        offer = self.make()
        self.send(offer)
        self.client.force_authenticate(self.admin)

        changed = self.client.put(self.url(offer), self.body(), format="json")
        removed = self.client.delete(self.url(offer))
        again = self.send(offer)

        for response in (changed, removed, again):
            self.assertEqual(response.status_code, status.HTTP_409_CONFLICT)
        self.assertEqual(len(mail.outbox), 1)

    def test_a_draft_can_be_removed(self):
        offer = self.make()

        self.assertEqual(self.client.delete(self.url(offer)).status_code, 204)
        self.assertFalse(Offer.objects.exists())

    def test_the_sent_pdf_can_be_downloaded(self):
        offer = self.make()
        self.send(offer)

        response = self.client.get(self.url(offer, "pdf"), {"download": "1"})

        self.assertTrue(response["Content-Disposition"].startswith("attachment"))
        self.assertTrue(b"".join(response.streaming_content).startswith(b"%PDF-"))


class ProfileTests(OfferTestCase):
    """"My offers": only sent offers linked to the signed-in account."""

    def setUp(self):
        super().setUp()
        self.ana = self.person("ana@example.com", User.Role.CUSTOMER)

    def mine(self, user):
        self.client.force_authenticate(user)
        return self.client.get(reverse("offer-list"))

    def test_the_customer_sees_a_sent_offer_with_its_pdf(self):
        offer = self.make(customer=self.ana.pk)
        self.send(offer)

        [row] = self.mine(self.ana).data["results"]

        self.assertEqual(row["number"], offer.number)
        self.assertEqual(row["state"], "sent")
        self.assertEqual(row["total_eur"], "181.50")
        self.assertNotIn("created_by_name", row)
        shown = self.client.get(row["view_url"])
        self.assertTrue(shown["Content-Disposition"].startswith("inline"))
        self.assertTrue(b"".join(shown.streaming_content).startswith(b"%PDF-"))
        saved = self.client.get(row["download_url"])
        self.assertTrue(saved["Content-Disposition"].startswith("attachment"))
        saved.close()
        self.assertIn("/profile#offers", mail.outbox[0].body)

    def test_a_draft_is_not_shown(self):
        offer = self.make(customer=self.ana.pk)

        self.assertEqual(self.mine(self.ana).data["results"], [])
        url = reverse("offer-pdf", args=[offer.pk])
        self.assertEqual(self.client.get(url).status_code, status.HTTP_404_NOT_FOUND)

    def test_nobody_else_can_see_or_fetch_it(self):
        offer = self.make(customer=self.ana.pk)
        self.send(offer)

        self.assertEqual(self.mine(self.customer).data["results"], [])
        for name in ("offer-detail", "offer-pdf"):
            response = self.client.get(reverse(name, args=[offer.pk]) + "?view=1")
            self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.mine(None).status_code, status.HTTP_403_FORBIDDEN)

    def test_a_typed_offer_appears_on_the_account_with_that_email(self):
        offer = self.make(email="ANA@example.com")
        self.assertEqual(offer.customer, self.ana)
        self.send(offer)

        self.assertEqual(len(self.mine(self.ana).data["results"]), 1)
        self.assertEqual(self.mine(self.customer).data["results"], [])
        self.assertIn("/profile#offers", mail.outbox[0].body)

    def test_an_address_without_an_account_stays_email_only(self):
        offer = self.make(email="nobody@example.com")
        self.send(offer)

        offer.refresh_from_db()
        self.assertIsNone(offer.customer)
        self.assertNotIn("/profile#offers", mail.outbox[0].body)

    def test_an_account_made_after_the_draft_is_linked_when_sent(self):
        offer = self.make(email="later@example.com")
        later = self.person("later@example.com", User.Role.CUSTOMER)
        self.client.force_authenticate(self.office)

        self.send(offer)

        offer.refresh_from_db()
        self.assertEqual(offer.customer, later)

    def test_changing_the_address_moves_the_link(self):
        offer = self.make()

        self.client.put(self.url(offer), self.body(email="klant@example.com"), format="json")

        offer.refresh_from_db()
        self.assertEqual(offer.customer, self.customer)

    def test_it_cannot_be_linked_to_an_account_with_another_email(self):
        response = self.client.post(
            reverse("staff-offer-list"), self.body(customer=self.customer.pk), format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("customer", response.data)

    def test_an_offer_already_sent_can_be_put_on_the_profile_and_taken_off(self):
        offer = self.make()
        self.send(offer)
        # As one sent before offers were linked: on nobody's profile.
        Offer.objects.filter(pk=offer.pk).update(customer=None)
        self.client.force_authenticate(self.office)
        url = self.url(offer, "link")

        wrong = self.client.post(url, {"customer": self.customer.pk}, format="json")
        linked = self.client.post(url, {"customer": self.ana.pk}, format="json")

        self.assertEqual(wrong.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(linked.data["customer"], self.ana.pk)
        self.assertEqual(len(self.mine(self.ana).data["results"]), 1)
        self.client.force_authenticate(self.office)
        self.client.post(url, {"customer": None}, format="json")
        self.assertEqual(self.mine(self.ana).data["results"], [])

    def test_a_customer_cannot_link_an_offer_to_themselves(self):
        offer = self.make()
        self.send(offer)
        self.client.force_authenticate(self.ana)

        response = self.client.post(
            self.url(offer, "link"), {"customer": self.ana.pk}, format="json"
        )

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_an_expired_offer_stays_and_says_so(self):
        offer = self.make(customer=self.ana.pk)
        self.send(offer)
        Offer.objects.filter(pk=offer.pk).update(
            valid_until=timezone.localdate() - timedelta(days=1)
        )

        [row] = self.mine(self.ana).data["results"]

        self.assertEqual(row["state"], "expired")


class LastDayTests(OfferTestCase):
    """The office may pick the last day a price counts."""

    def day(self, ahead):
        return timezone.localdate() + timedelta(days=ahead)

    def test_a_picked_last_day_is_what_is_sent(self):
        offer = self.make(valid_until=self.day(45).isoformat())

        self.send(offer)

        offer.refresh_from_db()
        self.assertEqual(offer.valid_until, self.day(45))
        [message] = mail.outbox
        self.assertIn(f"{self.day(45):%d-%m-%Y}", message.body)
        # (A PDF writes brackets with a backslash, so only the words are looked for.)
        self.assertIn(b"45 dagen", message.attachments[0][1])

    def test_it_can_be_changed_and_given_up_while_a_draft(self):
        offer = self.make(valid_until=self.day(10).isoformat())

        self.client.put(self.url(offer), self.body(), format="json")

        offer.refresh_from_db()
        self.assertIsNone(offer.valid_until)

    def test_a_past_or_far_away_day_is_refused(self):
        for ahead in (-1, 366):
            response = self.client.post(
                reverse("staff-offer-list"),
                self.body(valid_until=self.day(ahead).isoformat()),
                format="json",
            )
            self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, ahead)
            self.assertIn("valid_until", response.data)

    def test_a_picked_day_that_has_passed_stops_the_sending(self):
        offer = self.make()
        Offer.objects.filter(pk=offer.pk).update(valid_until=self.day(-1))

        response = self.send(offer)

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("valid_until", response.data)
        self.assertEqual(len(mail.outbox), 0)

    def test_a_picked_first_day_starts_the_count(self):
        offer = self.make(valid_from=self.day(7).isoformat())

        self.send(offer)

        offer.refresh_from_db()
        self.assertEqual(offer.valid_from, self.day(7))
        self.assertEqual(offer.valid_until, self.day(37))
        [message] = mail.outbox
        self.assertIn(f"from {self.day(7):%d-%m-%Y} until", message.body)
        self.assertIn(f"van {self.day(7):%d-%m-%Y} tot en met".encode(), message.attachments[0][1])

    def test_without_a_choice_it_counts_from_the_day_it_is_sent(self):
        offer = self.make()

        self.send(offer)

        offer.refresh_from_db()
        self.assertEqual(offer.valid_from, offer.offer_date)
        self.assertNotIn("valid from", mail.outbox[0].body)

    def test_the_last_day_cannot_come_before_the_first(self):
        response = self.client.post(
            reverse("staff-offer-list"),
            self.body(valid_from=self.day(10).isoformat(), valid_until=self.day(9).isoformat()),
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("valid_until", response.data)

    def test_a_copy_starts_without_a_picked_day(self):
        offer = self.make(valid_until=self.day(45).isoformat())

        response = self.client.post(self.url(offer, "copy"))

        self.assertIsNone(response.data["valid_until"])

    def test_a_typed_offer_can_be_tied_to_a_request(self):
        offer = self.make()

        response = self.client.put(
            self.url(offer), self.body(quote=self.quote.pk), format="json"
        )

        self.assertEqual(response.data["quote"], self.quote.pk, response.data)


class ExpiryTests(OfferTestCase):
    def sent_days_ago(self, days):
        offer = self.make()
        self.send(offer)
        sent_on = timezone.localdate() - timedelta(days=days)
        Offer.objects.filter(pk=offer.pk).update(
            offer_date=sent_on, valid_until=Offer.last_valid_day(sent_on)
        )
        return offer

    def test_the_price_counts_on_day_30(self):
        offer = self.sent_days_ago(30)

        self.assertEqual(self.client.get(self.url(offer)).data["state"], "sent")

    def test_it_is_expired_on_day_31(self):
        offer = self.sent_days_ago(31)

        self.assertEqual(self.client.get(self.url(offer)).data["state"], "expired")
        rows = self.client.get(reverse("staff-offer-list"), {"state": "expired"}).data["results"]
        self.assertEqual([row["id"] for row in rows], [offer.pk])
        # Its price cannot be changed any more.
        response = self.client.put(self.url(offer), self.body(), format="json")
        self.assertEqual(response.status_code, status.HTTP_409_CONFLICT)

    def test_copying_makes_a_new_draft_with_a_new_number(self):
        offer = self.sent_days_ago(40)

        response = self.client.post(self.url(offer, "copy"))

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(response.data["state"], "draft")
        self.assertNotEqual(response.data["number"], offer.number)
        self.assertEqual(response.data["totals"]["total"], "181.50")
        self.assertIsNone(response.data["valid_until"])
