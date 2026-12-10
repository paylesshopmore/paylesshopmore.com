"""Internal admin alerts: Settings > Notifications and the shared inbox.

The promises under test:

* the settings page is for admins only, and the recipient cannot be changed;
* a submitted intake always shows in Warehouse Submissions and keeps its
  dashboard notification, whatever the e-mail toggle says;
* toggle ON: exactly one e-mail, to info@paylesshopmore.com and nobody else;
  toggle OFF: no intake e-mail at all, also for mail that was already queued;
* every other internal alert obeys its own toggle the same way;
* account e-mails and customer e-mails never go to the shared inbox.
"""

from django.contrib.auth import get_user_model
from django.core import mail
from django.urls import reverse
from rest_framework import status

from accounts.emails import send_handover_changed, send_password_reset, send_sign_in_code
from notifications import internal_alerts
from notifications.models import InternalAlertSettings, Notification
from notifications.services import notify_invoice_sent  # noqa: F401  (documents the customer path)

from .models import IntakeSheet
from .tests import IntakeSheetTestCase

User = get_user_model()
INBOX = "info@paylesshopmore.com"
SETTINGS_URL = "staff-notification-settings"


def switch(key, on):
    """Set one toggle directly, the way the settings page would."""
    row = InternalAlertSettings.load()
    row.email_toggles = {**row.email_toggles, key: on}
    row.save()


class SettingsPageTests(IntakeSheetTestCase):
    def setUp(self):
        super().setUp()
        self.admin = User.objects.create_user(
            "admin@example.com", "admin@example.com", "a-long-enough-password", role=User.Role.ADMIN, is_staff=True
        )

    def test_only_an_admin_can_read_or_change_it(self):
        url = reverse(SETTINGS_URL)
        office = User.objects.create_user(
            "office-only@example.com", "office-only@example.com", "a-long-enough-password", role=User.Role.OFFICE
        )
        manager = User.objects.create_user(
            "mgr@example.com", "mgr@example.com", "a-long-enough-password", role=User.Role.MANAGER
        )
        worker = User.objects.create_user(
            "wrk@example.com", "wrk@example.com", "a-long-enough-password", role=User.Role.WAREHOUSE
        )
        for user in (office, manager, worker, self.customer):
            self.client.force_authenticate(user)
            self.assertEqual(self.client.get(url).status_code, status.HTTP_403_FORBIDDEN, user.email)
            self.assertEqual(
                self.client.put(url, {"alerts": {"new_booking": False}}, format="json").status_code,
                status.HTTP_403_FORBIDDEN,
            )
        self.client.force_authenticate(None)
        self.assertIn(self.client.get(url).status_code, (401, 403))
        self.assertFalse(InternalAlertSettings.objects.filter(email_toggles__has_key="new_booking").exists())

    def test_the_recipient_is_fixed_and_every_alert_is_listed_on_by_default(self):
        self.client.force_authenticate(self.admin)
        data = self.client.get(reverse(SETTINGS_URL)).data

        self.assertEqual(data["recipient"], INBOX)
        self.assertEqual([a["key"] for a in data["alerts"]], list(internal_alerts.ALERTS))
        self.assertIn("warehouse_intake_submitted", [a["key"] for a in data["alerts"]])
        self.assertTrue(all(a["email"] for a in data["alerts"]))

    def test_an_admin_saves_toggles_as_shared_settings(self):
        self.client.force_authenticate(self.admin)
        response = self.client.put(
            reverse(SETTINGS_URL),
            {"alerts": {"warehouse_intake_submitted": False}, "recipient": "me@example.com"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        # The recipient in the request is ignored: the inbox is not editable.
        self.assertEqual(response.data["recipient"], INBOX)
        self.assertFalse(internal_alerts.is_enabled("warehouse_intake_submitted"))
        self.assertTrue(internal_alerts.is_enabled("new_booking"))
        self.assertEqual(InternalAlertSettings.objects.get().updated_by, self.admin)

        # Shared: another admin reads the same state.
        other = User.objects.create_user("b@example.com", "b@example.com", "a-long-enough-password", role=User.Role.ADMIN)
        self.client.force_authenticate(other)
        state = {a["key"]: a["email"] for a in self.client.get(reverse(SETTINGS_URL)).data["alerts"]}
        self.assertFalse(state["warehouse_intake_submitted"])

    def test_bad_input_is_refused(self):
        self.client.force_authenticate(self.admin)
        url = reverse(SETTINGS_URL)
        self.assertEqual(self.client.put(url, {"alerts": {"nope": True}}, format="json").status_code, 400)
        self.assertEqual(self.client.put(url, {"alerts": {"new_booking": "false"}}, format="json").status_code, 400)
        self.assertEqual(self.client.put(url, {}, format="json").status_code, 400)
        self.assertFalse(InternalAlertSettings.objects.filter(email_toggles__has_key="new_booking").exists())


class IntakeSubmittedAlertTests(IntakeSheetTestCase):
    """A worker presses "Submit intake" with the toggle on, then off."""

    def submit(self, execute=True):
        self.client.force_authenticate(self.warehouse)
        with self.captureOnCommitCallbacks(execute=execute) as callbacks:
            response = self.client.post(self.release_url)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        return callbacks

    def in_the_queue(self):
        """What the manager sees in Warehouse Submissions."""
        self.client.force_authenticate(self.office)
        rows = self.client.get(reverse("staff-submissions")).data["results"]
        return [row["intake_number"] for row in rows]

    def test_on_one_email_to_the_shared_inbox_only(self):
        switch("warehouse_intake_submitted", True)
        self.submit()

        self.assertEqual(len(mail.outbox), 1)
        sent = mail.outbox[0]
        self.assertEqual(sent.to, [INBOX])
        self.assertEqual(sent.cc, [])
        self.assertEqual(sent.bcc, [])
        everyone = {u.email for u in User.objects.all()} - {INBOX}
        self.assertFalse(everyone & set(sent.to + sent.cc + sent.bcc))
        # What the e-mail has to say: number, who, when, link.
        self.assertIn(self.sheet.label, sent.body)
        self.assertIn("Submitted by:  Magazijn Medewerker", sent.body)
        self.assertRegex(sent.body, r"Submitted at:  \d\d-\d\d-\d{4} \d\d:\d\d")
        self.assertIn(f"/warehouse/intake?sheet={self.sheet.pk}", sent.body)
        # And it is in the queue regardless.
        self.assertIn(self.sheet.label, self.in_the_queue())

    def test_off_no_email_but_the_intake_stays_visible(self):
        switch("warehouse_intake_submitted", False)
        self.submit()

        self.assertEqual(mail.outbox, [])
        self.sheet.refresh_from_db()
        self.assertEqual(self.sheet.status, IntakeSheet.Status.RELEASED)
        self.assertIn(self.sheet.label, self.in_the_queue())
        # The dashboard's own count still sees it as waiting for review.
        self.assertEqual(self.sheet.review_status, "awaiting_review")

    def test_the_toggle_is_checked_when_the_queued_mail_runs(self):
        """Queued while ON, switched OFF before the worker runs it: nothing is sent."""
        switch("warehouse_intake_submitted", True)
        callbacks = self.submit(execute=False)
        self.assertEqual(mail.outbox, [])
        self.assertTrue(callbacks)

        switch("warehouse_intake_submitted", False)
        for callback in callbacks:
            callback()
        self.assertEqual(mail.outbox, [])

    def test_switching_on_again_sends_exactly_one(self):
        switch("warehouse_intake_submitted", False)
        callbacks = self.submit(execute=False)
        switch("warehouse_intake_submitted", True)
        for callback in callbacks:
            callback()
        self.assertEqual([m.to for m in mail.outbox], [[INBOX]])


class OtherAlertsTests(IntakeSheetTestCase):
    def test_every_alert_obeys_its_toggle(self):
        for key in internal_alerts.ALERTS:
            with self.subTest(key=key):
                mail.outbox.clear()
                switch(key, True)
                self.assertTrue(internal_alerts.send_alert(key, "Subject", "Body"))
                self.assertEqual([m.to for m in mail.outbox], [[INBOX]])

                mail.outbox.clear()
                switch(key, False)
                self.assertFalse(internal_alerts.send_alert(key, "Subject", "Body"))
                self.assertEqual(mail.outbox, [])

    def test_an_unknown_alert_is_an_error_not_a_silent_off(self):
        with self.assertRaises(KeyError):
            internal_alerts.is_enabled("typo")

    def test_a_delivery_choice_alert_goes_to_the_inbox_and_the_customer_confirmation_to_the_customer(self):
        package = self._package()
        package.handover = "pickup"
        package.save()

        send_handover_changed(package, "delivery")
        recipients = sorted(tuple(m.to) for m in mail.outbox)
        self.assertEqual(recipients, [(INBOX,), (self.customer.email,)])

        mail.outbox.clear()
        switch("delivery_choice_changed", False)
        send_handover_changed(package, "delivery")
        # Alert off, customer confirmation untouched.
        self.assertEqual([m.to for m in mail.outbox], [[self.customer.email]])

    def _package(self):
        from accounts.models import Package

        return Package.objects.create(tracking_number="PLS-9001", user=self.customer)


class AccountAndCustomerMailTests(IntakeSheetTestCase):
    """The shared inbox must never receive, or hide, mail meant for one person."""

    def test_account_mail_stays_with_the_account_holder_whatever_the_toggles_say(self):
        for key in internal_alerts.ALERTS:
            switch(key, False)

        send_password_reset(self.customer, "en")
        send_sign_in_code(self.customer, "123456", "en")

        # The reset goes out on a background thread; give the outbox what it has.
        import time

        for _ in range(50):
            if len(mail.outbox) >= 2:
                break
            time.sleep(0.05)

        self.assertTrue(mail.outbox)
        for message in mail.outbox:
            self.assertEqual(message.to, [self.customer.email])
            self.assertNotIn(INBOX, message.to + message.cc + message.bcc)

    def test_customer_mail_goes_to_the_customer(self):
        from notifications.services import notify_item_received  # noqa: F401
        from notifications.tasks import send_notification_email

        notification = Notification.objects.create(
            user=self.customer,
            kind=Notification.Kind.SHIPMENT_STATUS,
            context={"tracking_number": "PLS-1", "status": "received"},
        )
        for key in internal_alerts.ALERTS:
            switch(key, False)
        send_notification_email.apply(args=[notification.pk])

        self.assertEqual([m.to for m in mail.outbox], [[self.customer.email]])
