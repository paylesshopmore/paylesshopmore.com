"""The AI helpdesk: opening hours, tickets, who may see what, and the chat record.

OpenAI is faked everywhere, as in assistant/tests.py.
"""

import json
from datetime import UTC, datetime, timedelta
from unittest import mock

from django.contrib.auth import get_user_model
from django.core import mail
from django.test import override_settings
from django.utils import timezone

from accounts.models import Package, SiteSettings
from assistant import account_tools, ai
from assistant.tests import ON, ask, fake_response
from config.testing import ThrottleFreeAPITestCase
from enquiries.models import ContactMessage
from invoicing.services import ensure_invoice_for_package
from notifications.models import Notification

from . import availability, knowledge, services
from .models import AiConversation, HelpdeskSettings, KnowledgeEntry, SupportTicket

User = get_user_model()

TICKETS = "/api/support/tickets/"
STAFF = "/api/staff/helpdesk/"


def make_user(email, role=None, first_name="Maria"):
    extra = {"role": role} if role else {}
    return User.objects.create_user(
        username=email,
        email=email,
        password="a-long-enough-password",
        first_name=first_name,
        last_name="Test",
        phone_number="+599 9 123 4567",
        **extra,
    )


class OpeningHoursTests(ThrottleFreeAPITestCase):
    # Monday to Friday 09:00-17:00, Netherlands time.
    HOURS = {day: {"open": "09:00", "close": "17:00"} for day in availability.DAYS[:5]}

    def at(self, day, hour, closed=()):
        config = HelpdeskSettings(weekly_hours=self.HOURS, closed_dates=list(closed))
        # December: the Netherlands is one hour ahead of UTC.
        return availability.status(config, datetime(2026, 12, day, hour - 1, 0, tzinfo=UTC))

    def test_open_during_the_day(self):
        state = self.at(7, 10)  # a Monday
        self.assertTrue(state["open_now"])
        self.assertEqual(state["closes_at"], "17:00")

    def test_closed_in_the_evening_until_the_next_morning(self):
        state = self.at(7, 18)
        self.assertFalse(state["open_now"])
        self.assertEqual(state["next_open"], {"date": "2026-12-08", "day": "tue", "time": "09:00"})

    def test_weekend_and_holiday_are_skipped(self):
        self.assertEqual(self.at(12, 10)["next_open"]["date"], "2026-12-14")  # Saturday
        self.assertEqual(self.at(7, 10, closed=["2026-12-07"])["next_open"]["date"], "2026-12-08")

    def test_without_hours_nothing_is_claimed(self):
        state = availability.status(HelpdeskSettings())
        self.assertFalse(state["configured"])
        self.assertFalse(state["open_now"])

    def test_closing_before_opening_is_refused(self):
        with self.assertRaises(ValueError):
            availability.clean_weekly_hours({"mon": {"open": "17:00", "close": "09:00"}})


class ContactDetailsTests(ThrottleFreeAPITestCase):
    def test_company_details_are_the_default_with_a_dialable_number(self):
        company = SiteSettings.load()
        company.company_phone, company.company_email = "010 310 5317", "office@example.com"
        company.save()
        body = self.client.get("/api/support/info/").json()
        self.assertEqual(body["phone"], "+31 10 310 5317")
        self.assertEqual(body["phone_href"], "tel:+31103105317")
        self.assertEqual(body["email"], "office@example.com")

    def test_the_helpdesk_can_have_its_own(self):
        HelpdeskSettings.objects.create(support_phone="+599 9 000 1111", support_email="help@example.com")
        contact = knowledge.contact_details()
        self.assertEqual(contact["phone_href"], "tel:+59990001111")
        self.assertEqual(contact["email"], "help@example.com")


class TicketTests(ThrottleFreeAPITestCase):
    def setUp(self):
        super().setUp()
        self.customer = make_user("maria@example.com")
        self.other = make_user("other@example.com")
        self.office = make_user("office@example.com", role=User.Role.OFFICE, first_name="Olga")
        Package.objects.create(user=self.customer, tracking_number="PLSM-MINE")
        Package.objects.create(user=self.other, tracking_number="PLSM-THEIRS")

    def create(self, **extra):
        self.client.force_authenticate(self.customer)
        data = {"subject": "Where is it", "description": "My parcel has not arrived.", **extra}
        return self.client.post(TICKETS, data, format="json")

    def test_a_ticket_holds_account_reference_and_chat(self):
        chat = services.record_turn(
            conversation_id=None,
            user=self.customer,
            language="en",
            question="Where is my parcel? my password is hunter2",
            answer="I am not sure.",
            needs_human=True,
        )
        response = self.create(reference="PLSM-MINE", conversation_id=str(chat.pk), name="Somebody Else")
        self.assertEqual(response.status_code, 201, response.content)

        ticket = SupportTicket.objects.get()
        self.assertEqual(ticket.customer, self.customer)
        # From the account, not from the request.
        self.assertEqual(ticket.message.name, "Maria Test")
        self.assertEqual(ticket.reference, "PLSM-MINE")
        self.assertEqual([line["role"] for line in ticket.transcript], ["user", "assistant"])
        self.assertNotIn("hunter2", ticket.transcript[0]["content"])
        # It is an ordinary message too: no second inbox.
        self.assertEqual(ContactMessage.objects.get().subject, "Where is it")

    def test_somebody_elses_parcel_or_chat_cannot_be_attached(self):
        self.assertEqual(self.create(reference="PLSM-THEIRS").status_code, 400)

        theirs = services.record_turn(
            conversation_id=None, user=self.other, language="en", question="secret", answer="x", needs_human=False
        )
        self.assertEqual(self.create(conversation_id=str(theirs.pk)).status_code, 201)
        self.assertEqual(SupportTicket.objects.get().transcript, [])

    def test_other_customers_see_nothing(self):
        self.create()
        ticket = SupportTicket.objects.get()
        self.client.force_authenticate(self.other)
        self.assertEqual(self.client.get(TICKETS).json(), [])
        response = self.client.post(f"{TICKETS}{ticket.pk}/messages/", {"body": "hi"}, format="json")
        self.assertEqual(response.status_code, 404)

    def test_signed_out_visitors_cannot_make_one(self):
        self.client.logout()
        self.assertIn(self.client.post(TICKETS, {}, format="json").status_code, (401, 403))

    def test_reply_notifies_and_the_customer_can_write_back(self):
        self.create()
        ticket = SupportTicket.objects.get()

        self.client.force_authenticate(self.office)
        url = f"{STAFF}tickets/{ticket.pk}/"
        self.assertEqual(self.client.patch(url, {"assigned_to": self.office.pk}, format="json").status_code, 200)
        response = self.client.post(f"{url}reply/", {"body": "We are looking."}, format="json")
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(response.json()["status"], "waiting_customer")
        self.assertEqual(len(mail.outbox), 1)
        notification = Notification.objects.get()
        self.assertEqual((notification.user, notification.kind), (self.customer, "support_reply"))
        self.assertIsNotNone(notification.emailed_at)

        self.client.force_authenticate(self.customer)
        mine = self.client.get(TICKETS).json()[0]
        self.assertEqual(mine["messages"][0]["author_name"], "Olga")
        # Nothing about who it is assigned to, and no employee e-mail.
        self.assertNotIn("office@example.com", json.dumps(mine))
        self.assertNotIn("assigned_to", mine)

        self.client.post(f"{TICKETS}{ticket.pk}/messages/", {"body": "Thank you"}, format="json")
        ticket.refresh_from_db()
        self.assertEqual(ticket.status, "open")
        self.assertFalse(ticket.message.handled)

    def test_status_and_the_messages_page_stay_in_step(self):
        self.create()
        ticket = SupportTicket.objects.get()
        self.client.force_authenticate(self.office)
        self.client.patch(f"{STAFF}tickets/{ticket.pk}/", {"status": "resolved"}, format="json")
        ticket.message.refresh_from_db()
        self.assertTrue(ticket.message.handled)

        self.client.patch(f"/api/staff/messages/{ticket.message_id}/", {"handled": False}, format="json")
        ticket.refresh_from_db()
        self.assertEqual(ticket.status, "open")
        row = self.client.get("/api/staff/messages/").json()["results"][0]
        self.assertEqual(row["ticket"]["number"], ticket.number)

    def test_a_customer_cannot_be_assigned(self):
        self.create()
        self.client.force_authenticate(self.office)
        response = self.client.patch(
            f"{STAFF}tickets/{SupportTicket.objects.get().pk}/", {"assigned_to": self.other.pk}, format="json"
        )
        self.assertEqual(response.status_code, 400)

    def test_deleting_the_account_removes_what_they_typed(self):
        self.create()
        services.record_turn(
            conversation_id=None, user=self.customer, language="en", question="q", answer="a", needs_human=False
        )
        self.customer.anonymise()
        ticket = SupportTicket.objects.get()
        self.assertEqual(ticket.message.message, "(removed)")
        self.assertNotIn("maria", ticket.message.email)
        self.assertFalse(AiConversation.objects.exists())


class WhoMayDoWhatTests(ThrottleFreeAPITestCase):
    def setUp(self):
        super().setUp()
        self.customer = make_user("maria@example.com")
        self.office = make_user("office@example.com", role=User.Role.OFFICE)
        self.manager = make_user("manager@example.com", role=User.Role.MANAGER)
        self.admin = make_user("admin@example.com", role=User.Role.ADMIN)

    def status_of(self, user, method, path, data=None):
        self.client.force_authenticate(user)
        return getattr(self.client, method)(STAFF + path, data or {}, format="json").status_code

    def test_customers_get_nothing(self):
        for path in ("tickets/", "conversations/", "knowledge/", "settings/", "assignees/"):
            self.assertEqual(self.status_of(self.customer, "get", path), 403, path)

    def test_managers_run_the_content_but_not_the_customer_records(self):
        entry = {"question_en": "Q", "answer_en": "A"}
        self.assertEqual(self.status_of(self.manager, "post", "knowledge/", entry), 201)
        self.assertEqual(self.status_of(self.manager, "put", "settings/", {"closed_dates": []}), 200)
        self.assertEqual(self.status_of(self.manager, "get", "tickets/"), 403)
        self.assertEqual(self.status_of(self.manager, "get", "conversations/"), 403)

    def test_office_reads_content_but_admins_change_it(self):
        self.assertEqual(self.status_of(self.office, "get", "knowledge/"), 200)
        self.assertEqual(self.status_of(self.office, "post", "knowledge/", {}), 403)
        self.assertEqual(self.status_of(self.office, "put", "settings/", {}), 403)
        self.assertEqual(self.status_of(self.admin, "put", "settings/", {"support_email": "nonsense"}), 400)

    def test_an_entry_needs_a_complete_language(self):
        self.assertEqual(self.status_of(self.admin, "post", "knowledge/", {"question_en": "Q"}), 400)
        self.assertEqual(self.status_of(self.admin, "post", "knowledge/", {}), 400)


class KnowledgeTests(ThrottleFreeAPITestCase):
    def test_the_ai_is_told_what_the_admin_wrote(self):
        KnowledgeEntry.objects.create(question_nl="Kerst", answer_nl="Gesloten met kerst.")
        KnowledgeEntry.objects.create(question_en="Hidden", answer_en="Do not tell.", use_for_ai=False)
        facts = knowledge.facts_for_ai("en")
        self.assertIn("Gesloten met kerst.", facts)
        self.assertNotIn("Do not tell.", facts)

    def test_only_faq_entries_are_public(self):
        KnowledgeEntry.objects.all().delete()
        KnowledgeEntry.objects.create(question_en="Public", answer_en="Yes", show_on_faq=True)
        KnowledgeEntry.objects.create(question_en="Internal", answer_en="No")
        self.assertEqual([row["question_en"] for row in self.client.get("/api/support/faq/").json()], ["Public"])


@override_settings(**ON)
class ChatTests(ThrottleFreeAPITestCase):
    def setUp(self):
        super().setUp()
        self.customer = make_user("maria@example.com")

    def chat(self, responses, **extra):
        with mock.patch("openai.OpenAI") as client_class:
            client_class.return_value.responses.create.side_effect = responses
            response = ask(self.client, [{"role": "user", "content": "I want a person"}], **extra)
        return response, client_class.return_value.responses.create

    def test_asking_for_a_person_shows_the_button(self):
        response, create = self.chat(
            [
                fake_response(calls=[("c1", "offer_human_support", {"reason": "asked_for_person"})]),
                fake_response("Sure."),
            ]
        )
        self.assertEqual(response.json()["offer_human"], "asked_for_person")
        self.assertEqual(response.json()["reply"], "Sure.")
        self.assertEqual(response.json()["tool_calls"], [])
        self.assertEqual(create.call_count, 2)

    def test_a_hand_over_without_words_still_says_something(self):
        calls = [("c1", "offer_human_support", {"reason": "cannot_answer"})]
        response, _ = self.chat([fake_response(calls=calls)] * (ai.MAX_SERVER_ROUNDS + 1))
        self.assertEqual(response.json()["reply"], ai.HANDOVER_TEXT["en"])

    def test_the_chat_is_stored_and_continued(self):
        self.client.force_authenticate(self.customer)
        first, _ = self.chat([fake_response("One")])
        key = first.json()["conversation_id"]
        second, _ = self.chat([fake_response("Two")], conversation_id=key)
        self.assertEqual(second.json()["conversation_id"], key)
        conversation = AiConversation.objects.get()
        self.assertEqual(conversation.user, self.customer)
        self.assertEqual(conversation.messages.count(), 4)

    def test_nobody_can_write_into_another_customers_chat(self):
        theirs = services.record_turn(
            conversation_id=None, user=self.customer, language="en", question="q", answer="a", needs_human=False
        )
        self.client.force_authenticate(make_user("other@example.com"))
        response, _ = self.chat([fake_response("Hi")], conversation_id=str(theirs.pk))
        self.assertNotEqual(response.json()["conversation_id"], str(theirs.pk))
        self.client.post("/api/assistant/feedback/", {"conversation_id": str(theirs.pk)}, format="json")
        theirs.refresh_from_db()
        self.assertFalse(theirs.unhappy)

    def test_this_didnt_help_flags_the_chat(self):
        first, _ = self.chat([fake_response("One")])
        key = first.json()["conversation_id"]
        response = self.client.post("/api/assistant/feedback/", {"conversation_id": key}, format="json")
        self.assertEqual(response.status_code, 204)
        self.assertTrue(AiConversation.objects.get().unhappy)

    def test_old_chats_are_deleted(self):
        self.chat([fake_response("One")])
        AiConversation.objects.update(updated_at=timezone.now() - timedelta(days=91))
        self.assertEqual(services.purge_old_conversations(), 1)

    def test_account_lookup_has_only_their_own_sent_invoices(self):
        mine = Package.objects.create(user=self.customer, tracking_number="PLSM-MINE", status=Package.Status.PAID)
        draft = ensure_invoice_for_package(mine)
        output = json.loads(account_tools.my_shipments(self.customer))
        self.assertEqual(output["invoices_ready"], [], f"invoice {draft.pk} was not sent")
        self.assertNotIn("maria@example.com", json.dumps(output))
