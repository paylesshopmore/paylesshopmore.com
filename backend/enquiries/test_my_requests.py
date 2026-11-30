""""My requests" on the profile page: whose a quote request is, what the
customer reads back, and the link in our reply."""

from unittest import mock

from django.contrib.auth import get_user_model
from django.core import mail
from django.test import override_settings
from django.urls import reverse
from rest_framework import status

from config.testing import ThrottleFreeAPITestCase

from .models import QuoteReply, QuoteRequest
from .replies import send_quote_reply

User = get_user_model()


@override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
class MyRequestTests(ThrottleFreeAPITestCase):
    def setUp(self):
        super().setUp()
        self.ana = self.person("ana@example.com", "Ana")
        self.other = self.person("bo@example.com", "Bo")
        self.office = self.person("kantoor@example.com", "Chris", role=User.Role.OFFICE)

    def person(self, email, first_name, **extra):
        return User.objects.create_user(
            username=email, email=email, first_name=first_name,
            password="a-long-enough-password", **extra,
        )

    def ask(self, email="ana@example.com", user=None):
        self.client.force_authenticate(user)
        response = self.client.post(
            reverse("quote"),
            {
                "destination": "Curaçao", "first_name": "Ana", "last_name": "Silva",
                "email": email, "message": "Two boxes", "language": "en",
            },
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        return QuoteRequest.objects.latest("pk")

    def mine(self, user):
        self.client.force_authenticate(user)
        return self.client.get(reverse("my-requests"))

    def test_a_signed_in_sender_owns_the_request(self):
        quote = self.ask(email="work@example.com", user=self.ana)

        self.assertEqual(quote.customer, self.ana)

    def test_a_visitor_with_an_accounts_email_is_linked_to_it(self):
        self.assertEqual(self.ask(email="ANA@example.com").customer, self.ana)
        self.assertIsNone(self.ask(email="nobody@example.com").customer)

    def test_the_customer_reads_their_request_and_our_answer(self):
        quote = self.ask()
        send_quote_reply(quote, self.office, "The price is EUR 120.")

        [row] = self.mine(self.ana).data["results"]

        self.assertEqual(row["message"], "Two boxes")
        self.assertEqual(row["status"], "quoted")
        [reply] = row["replies"]
        self.assertEqual(reply["body"], "The price is EUR 120.")
        self.assertEqual(reply["author_name"], "Chris")
        self.assertNotIn("kantoor@example.com", str(row))
        self.assertIn("/profile#requests", mail.outbox[-1].body)

    def test_a_reply_that_was_not_sent_is_not_shown(self):
        quote = self.ask()
        with mock.patch("enquiries.replies.EmailMessage.send", side_effect=OSError("down")):
            send_quote_reply(quote, self.office, "Never arrived")

        self.assertEqual(QuoteReply.objects.count(), 1)
        self.assertEqual(self.mine(self.ana).data["results"][0]["replies"], [])

    def test_an_account_made_afterwards_is_linked_when_we_reply(self):
        quote = self.ask(email="later@example.com")
        later = self.person("later@example.com", "Late")

        send_quote_reply(quote, self.office, "Hello")

        self.assertEqual(len(self.mine(later).data["results"]), 1)

    def test_nobody_else_sees_it(self):
        self.ask()

        self.assertEqual(self.mine(self.other).data["results"], [])
        self.assertEqual(self.mine(None).status_code, status.HTTP_403_FORBIDDEN)

    def test_changing_ones_email_does_not_hand_over_somebody_elses_requests(self):
        self.ask(email="stranger@example.com")
        User.objects.filter(pk=self.other.pk).update(email="stranger@example.com")

        self.assertEqual(self.mine(User.objects.get(pk=self.other.pk)).data["results"], [])
