"""Warehouse access from the profile page: switching it on and off, walking in
while already signed in, and choosing a six-digit PIN."""

import re
from unittest import mock

from django.core import mail
from django.core.cache import cache
from django.test import override_settings
from django.urls import reverse
from django.utils import timezone
from rest_framework.test import APITestCase

from . import floor
from .models import FloorEvent, User, WarehousePin
from .reauth import REAUTH_AT_KEY

PASSWORD = "a-long-test-password-42"


def make(email, role, **extra):
    return User.objects.create_user(
        username=email, email=email, password=PASSWORD, role=role,
        first_name=email.split("@")[0].title(), last_name="Test", **extra,
    )


class Base(APITestCase):
    def setUp(self):
        cache.clear()
        self.admin = make("admin@example.com", User.Role.ADMIN)
        self.manager = make("boss@example.com", User.Role.MANAGER)
        self.worker = make("wim@example.com", User.Role.WAREHOUSE)

    def sign_in(self, user, confirmed=True):
        self.client.force_login(user)
        # Signing in counts as confirming your password; `confirmed=False` is
        # somebody whose sign-in was a long time ago.
        session = self.client.session
        session[REAUTH_AT_KEY] = timezone.now().timestamp() if confirmed else 0
        session.save()

    def switch(self, target, enabled):
        return self.client.post(
            reverse("staff-customer-warehouse-access", args=[target.pk]),
            {"enabled": enabled}, format="json",
        )

    def grant(self, email):
        return self.client.post(
            reverse("staff-customer-grant-warehouse-access"), {"email": email}, format="json"
        )

    def enter(self):
        return self.client.post(reverse("warehouse-enter"))

    def floor_page(self):
        """Any warehouse request: 200 when this session is let in."""
        return self.client.get(reverse("staff-intake-list"))


class EnterTests(Base):
    def test_a_signed_in_worker_walks_in_without_another_login(self):
        self.sign_in(self.worker)
        self.assertEqual(self.floor_page().status_code, 403)
        self.assertEqual(self.enter().status_code, 204)
        self.assertEqual(self.floor_page().status_code, 200)
        event = FloorEvent.objects.get(kind=FloorEvent.Kind.SESSION_ENTRY)
        self.assertEqual(event.user, self.worker)

    def test_nobody_else_can(self):
        self.sign_in(make("klant@example.com", User.Role.CUSTOMER))
        self.assertEqual(self.enter().status_code, 403)

    def test_not_when_switched_off(self):
        self.worker.warehouse_blocked = True
        self.worker.save()
        self.sign_in(self.worker)
        self.assertEqual(self.enter().status_code, 403)


class SwitchTests(Base):
    def test_off_closes_an_open_warehouse_at_once(self):
        self.sign_in(self.worker)
        self.enter()
        # The row changes underneath the session: refused on the next request.
        User.objects.filter(pk=self.worker.pk).update(warehouse_blocked=True)
        self.assertEqual(self.floor_page().status_code, 403)

    def test_a_manager_switches_a_worker_off_and_on(self):
        self.sign_in(self.manager)
        response = self.switch(self.worker, False)
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.data["warehouse_blocked"])
        self.worker.refresh_from_db()
        self.assertEqual(self.worker.role, User.Role.WAREHOUSE)
        self.assertFalse(self.worker.can_use_warehouse)
        self.assertTrue(self.switch(self.worker, True).status_code, 200)
        self.worker.refresh_from_db()
        self.assertTrue(self.worker.can_use_warehouse)
        kinds = set(FloorEvent.objects.filter(user=self.worker).values_list("kind", flat=True))
        self.assertLessEqual({"warehouse_disabled", "warehouse_enabled"}, kinds)

    def test_switched_off_workers_cannot_sign_in_with_their_pin(self):
        floor.set_pin(self.worker, "493817")
        self.sign_in(self.admin)
        self.switch(self.worker, False)
        self.client.logout()
        response = self.client.post(
            reverse("warehouse-login"), {"email": "wim@example.com", "pin": "493817"}, format="json"
        )
        self.assertEqual(response.status_code, 401)

    def test_an_admin_can_close_the_warehouse_to_office_staff(self):
        office = make("kantoor@example.com", User.Role.OFFICE)
        self.sign_in(self.admin)
        self.assertEqual(self.switch(office, False).status_code, 200)
        self.sign_in(office)
        self.assertEqual(self.floor_page().status_code, 403)

    def test_who_may_not(self):
        office = make("kantoor@example.com", User.Role.OFFICE)
        for caller, target in [
            (self.worker, self.manager),
            (office, self.worker),
            (self.admin, self.admin),
        ]:
            self.sign_in(caller)
            self.assertEqual(self.switch(target, False).status_code, 403, (caller, target))
        # A manager does not even see office accounts.
        self.sign_in(self.manager)
        self.assertEqual(self.switch(office, False).status_code, 404)

    def test_a_new_role_clears_the_switch(self):
        self.worker.warehouse_blocked = True
        self.worker.save()
        self.worker.role = User.Role.OFFICE
        self.worker.save(update_fields=["role"])
        self.worker.refresh_from_db()
        self.assertFalse(self.worker.warehouse_blocked)


class GrantTests(Base):
    def test_a_manager_brings_a_driver_onto_the_floor_without_a_new_account(self):
        driver = make("dirk@example.com", User.Role.DRIVER)
        accounts = User.objects.count()
        self.sign_in(self.manager)
        self.assertEqual(self.grant("DIRK@example.com").status_code, 200)
        driver.refresh_from_db()
        self.assertEqual(driver.role, User.Role.WAREHOUSE)
        self.assertTrue(driver.check_password(PASSWORD))
        self.assertEqual(User.objects.count(), accounts)

    def test_it_asks_for_the_password_first(self):
        make("dirk@example.com", User.Role.DRIVER)
        self.sign_in(self.manager, confirmed=False)
        response = self.grant("dirk@example.com")
        self.assertEqual(response.status_code, 403)
        self.assertIn("reauth_required", str(response.data))

    def test_only_an_admin_turns_a_customer_account_into_a_worker(self):
        customer = make("klant@example.com", User.Role.CUSTOMER)
        self.sign_in(self.manager)
        refused = self.grant("klant@example.com")
        self.assertEqual(refused.status_code, 400)
        # The same answer as for an address nobody has.
        self.assertEqual(refused.data, self.grant("nobody@example.com").data)
        self.sign_in(self.admin)
        self.assertEqual(self.grant("klant@example.com").status_code, 200)
        customer.refresh_from_db()
        self.assertEqual(customer.role, User.Role.WAREHOUSE)


@override_settings(WAREHOUSE_PIN_NEEDS_TRUSTED_DEVICE=False)  # the older e-mail + PIN form, on any browser
class PinTests(Base):
    def choose(self, pin, password=PASSWORD):
        return self.client.post(
            reverse("warehouse-pin"), {"password": password, "pin": pin}, format="json"
        )

    def test_a_worker_chooses_six_digits_and_keeps_their_password(self):
        self.sign_in(self.worker)
        self.assertEqual(self.choose("493817").status_code, 204)
        self.worker.refresh_from_db()
        self.assertTrue(self.worker.check_password(PASSWORD))
        self.client.logout()
        response = self.client.post(
            reverse("warehouse-login"), {"email": "wim@example.com", "pin": "493817"}, format="json"
        )
        self.assertEqual(response.status_code, 200)

    def test_wrong_password_short_or_easy_pins_are_refused(self):
        self.sign_in(self.worker)
        self.assertIn("password", self.choose("493817", password="wrong").data)
        for pin in ["493", "1234", "123456", "111111"]:
            self.assertIn("pin", self.choose(pin).data, pin)
        self.assertFalse(WarehousePin.objects.exists())

    def test_a_four_digit_pin_from_before_still_signs_in(self):
        from django.contrib.auth.hashers import make_password

        WarehousePin.objects.create(
            user=self.worker, pin_hash=make_password("4826"), set_at=timezone.now()
        )
        response = self.client.post(
            reverse("warehouse-login"), {"email": "wim@example.com", "pin": "4826"}, format="json"
        )
        self.assertEqual(response.status_code, 200)

    def test_generated_pins_are_four_digits_unless_six_is_asked(self):
        self.assertRegex(floor.generate_pin(), r"^\d{4}$")
        self.assertRegex(floor.generate_pin(6), r"^\d{6}$")

    def test_only_four_or_six_digits_can_be_asked_for(self):
        self.assertEqual(floor.issued_length(None), 4)
        self.assertEqual(floor.issued_length("6"), 6)
        for bad in (5, "abc", 0, 12):
            with self.assertRaises(floor.PinRefused):
                floor.issued_length(bad)


@override_settings(WAREHOUSE_PIN_NEEDS_TRUSTED_DEVICE=False)  # the older e-mail + PIN form, on any browser
class EmailPinTests(Base):
    def send(self):
        return self.client.post(reverse("staff-worker-email-pin", args=[self.worker.pk]))

    def test_the_worker_gets_the_pin_and_the_manager_does_not(self):
        self.sign_in(self.manager)
        response = self.send()
        self.assertEqual(response.data, {"sent_to": "wim@example.com"})
        [message] = mail.outbox
        self.assertEqual(message.to, ["wim@example.com"])
        pin = re.search(r"^\d{4}$", message.body, re.M).group()
        self.assertNotIn(pin, message.subject)
        self.assertTrue(WarehousePin.objects.get(user=self.worker).must_change)
        self.client.logout()
        response = self.client.post(
            reverse("warehouse-login"), {"email": "wim@example.com", "pin": pin}, format="json"
        )
        self.assertEqual(response.status_code, 200)

    def test_a_failed_mail_leaves_the_old_pin(self):
        floor.set_pin(self.worker, "493817")
        before = WarehousePin.objects.get(user=self.worker).pin_hash
        self.sign_in(self.manager)
        with mock.patch("staff.floor.send_warehouse_pin", side_effect=OSError("down")):
            self.assertEqual(self.send().status_code, 502)
        self.assertEqual(WarehousePin.objects.get(user=self.worker).pin_hash, before)

    @override_settings(EMAIL_BACKEND="django.core.mail.backends.console.EmailBackend")
    def test_refused_when_the_site_cannot_send_mail(self):
        self.sign_in(self.manager)
        self.assertEqual(self.send().status_code, 400)
        self.assertFalse(WarehousePin.objects.exists())

    def test_only_a_manager_or_admin(self):
        for user in [self.worker, make("kantoor@example.com", User.Role.OFFICE)]:
            self.sign_in(user)
            self.assertEqual(self.send().status_code, 403)
        self.assertEqual(len(mail.outbox), 0)
