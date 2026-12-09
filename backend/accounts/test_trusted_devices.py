"""Tests for the trusted-device PIN sign-in.

A worker signs in with their password on a browser; the browser is then trusted
for 30 days and the next sign-in is their name and a PIN. What matters most is
what a PIN is NOT good for: any browser that is not trusted for that worker.
"""

from datetime import timedelta

from django.contrib.auth import get_user_model
from django.test import override_settings
from django.urls import reverse
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APIClient

from config.testing import ThrottleFreeAPITestCase

from . import floor, trusted_devices
from .models import FloorEvent, TrustedDevice, WarehousePin
from .signin_codes import LAST_ACTIVE_KEY

User = get_user_model()

LOGIN_URL = reverse("login")
PIN_LOGIN_URL = reverse("trusted-pin-login")
WORKERS_URL = reverse("trusted-workers")
UNLOCK_URL = reverse("trusted-unlock")
LOCK_URL = reverse("warehouse-lock")
PIN_URL = reverse("pin")
PROFILE_URL = reverse("profile")
BOARD_URL = "/api/staff/warehouse/shipments/board/"

PASSWORD = "a-long-enough-password"
PIN = "482639"
WRONG = "937139"


def make_account(email, role, first="Wim", last="Tromp"):
    return User.objects.create_user(
        username=email, email=email, password=PASSWORD, first_name=first, last_name=last, role=role
    )


class TrustedTestCase(ThrottleFreeAPITestCase):
    def setUp(self):
        super().setUp()
        self.worker = make_account("wim@example.com", User.Role.WAREHOUSE)
        self.other = make_account("ana@example.com", User.Role.WAREHOUSE, "Ana", "Silva")
        self.manager = make_account("mgr@example.com", User.Role.MANAGER, "Mara", "Manager")
        self.admin = make_account("baas@example.com", User.Role.ADMIN, "Bea", "Baas")

    def password_login(self, user=None, client=None):
        client = client or self.client
        return client.post(LOGIN_URL, {"username": (user or self.worker).email, "password": PASSWORD}, format="json")

    def trusted_browser(self, user=None, pin=PIN):
        """A fresh client that has signed in with a password (so it holds the
        cookie) and then signed out - what the login screen sees next morning."""
        user = user or self.worker
        if pin:
            floor.set_pin(user, pin)
        client = APIClient()
        self.assertEqual(self.password_login(user, client).status_code, 200)
        client.post(reverse("logout"))
        return client

    def pin_login(self, client, user=None, pin=PIN):
        return client.post(PIN_LOGIN_URL, {"worker": (user or self.worker).pk, "pin": pin}, format="json")


class PasswordSignInTests(TrustedTestCase):
    def test_a_password_sign_in_trusts_the_browser(self):
        floor.set_pin(self.worker, PIN)

        response = self.password_login()

        cookie = response.cookies[trusted_devices.COOKIE]
        self.assertTrue(cookie["httponly"])
        self.assertEqual(cookie["samesite"], "Strict")
        device = TrustedDevice.objects.get(user=self.worker)
        self.assertEqual(device.token_hash, trusted_devices._digest(cookie.value))
        self.assertNotIn(cookie.value, device.token_hash)  # only the digest is stored
        self.assertAlmostEqual(device.expires_at, timezone.now() + timedelta(days=30), delta=timedelta(minutes=1))

    def test_signing_in_again_on_the_same_browser_reuses_the_device(self):
        floor.set_pin(self.worker, PIN)
        self.password_login()
        self.client.post(reverse("logout"))
        self.password_login()

        self.assertEqual(TrustedDevice.objects.filter(user=self.worker).count(), 1)

    def test_a_worker_with_a_pin_still_needs_the_pin_for_the_warehouse(self):
        floor.set_pin(self.worker, PIN)
        self.password_login()

        # Signed in, but the warehouse is shut until the PIN is typed.
        profile = self.client.get(PROFILE_URL).data
        self.assertFalse(profile["warehouse_unlocked"])
        self.assertTrue(profile["can_unlock_with_pin"])
        self.assertEqual(self.client.get(BOARD_URL).status_code, status.HTTP_403_FORBIDDEN)

        self.assertEqual(self.client.post(UNLOCK_URL, {"pin": PIN}, format="json").status_code, 204)

        self.assertTrue(self.client.get(PROFILE_URL).data["warehouse_unlocked"])
        self.assertEqual(self.client.get(BOARD_URL).status_code, 200)

    def test_a_customer_made_a_worker_is_seen_as_one_on_the_next_profile_read(self):
        customer = make_account("kim@example.com", User.Role.CUSTOMER, "Kim", "Klant")
        self.assertEqual(self.password_login(customer).status_code, 200)
        self.assertFalse(self.client.get(PROFILE_URL).data["is_warehouse"])

        # The admin saves the new role; the worker's open session is not replaced.
        customer.role = User.Role.WAREHOUSE
        customer.save()

        profile = self.client.get(PROFILE_URL).data
        self.assertTrue(profile["is_warehouse"])
        self.assertFalse(profile["warehouse_unlocked"])

    def test_without_a_pin_the_warehouse_stays_shut_until_one_is_set(self):
        self.password_login()

        self.assertEqual(self.client.get(BOARD_URL).status_code, status.HTTP_403_FORBIDDEN)
        profile = self.client.get(PROFILE_URL).data
        self.assertFalse(profile["has_pin"])
        self.assertTrue(profile["can_set_pin"])

        response = self.client.post(PIN_URL, {"pin": "493817", "pin_confirm": "493817"}, format="json")

        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        self.assertEqual(self.client.get(BOARD_URL).status_code, 200)

    def test_the_pin_has_to_be_typed_twice_the_same(self):
        self.password_login()

        response = self.client.post(PIN_URL, {"pin": "493817", "pin_confirm": "493818"}, format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(WarehousePin.objects.exists())

    def test_weak_pins_are_refused(self):
        self.password_login()

        for weak in ["0000", "1111", "1234", "4321", "1212", "123456", "111111", "654321", "112233", "123123"]:
            response = self.client.post(PIN_URL, {"pin": weak, "pin_confirm": weak}, format="json")
            self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST, weak)
        self.assertFalse(WarehousePin.objects.exists())

    def test_four_to_six_digits_are_fine(self):
        for n, pin in enumerate(["4938", "49381", "493817"]):
            user = make_account(f"w{n}@example.com", User.Role.WAREHOUSE)
            client = APIClient()
            self.password_login(user, client)
            response = client.post(PIN_URL, {"pin": pin, "pin_confirm": pin}, format="json")
            self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT, pin)

    def test_customers_and_managers_get_no_trusted_device(self):
        customer = make_account("klant@example.com", User.Role.CUSTOMER)

        self.password_login(customer)
        self.password_login(self.manager)

        self.assertFalse(TrustedDevice.objects.exists())

    def test_a_password_sign_in_is_on_the_warehouse_record(self):
        floor.set_pin(self.worker, PIN)
        self.password_login()

        kinds = set(FloorEvent.objects.filter(user=self.worker).values_list("kind", flat=True))
        self.assertIn(FloorEvent.Kind.PASSWORD_SIGN_IN, kinds)
        self.assertIn(FloorEvent.Kind.DEVICE_TRUSTED, kinds)

    def test_a_wrong_password_is_on_the_record_and_says_nothing_else(self):
        wrong = self.client.post(LOGIN_URL, {"username": self.worker.email, "password": "nope"}, format="json")
        unknown = self.client.post(LOGIN_URL, {"username": "nobody@example.com", "password": "nope"}, format="json")

        self.assertEqual(wrong.status_code, 401)
        self.assertEqual(wrong.data, unknown.data)
        self.assertTrue(FloorEvent.objects.filter(kind=FloorEvent.Kind.SIGN_IN_FAILED, user=self.worker).exists())


class PinSignInTests(TrustedTestCase):
    def test_the_right_pin_on_a_trusted_browser_signs_in(self):
        client = self.trusted_browser()

        response = self.pin_login(client)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(client.get(BOARD_URL).status_code, 200)
        event = FloorEvent.objects.get(kind=FloorEvent.Kind.TRUSTED_PIN_SIGN_IN)
        self.assertEqual(event.user, self.worker)
        self.assertEqual(event.trusted_device, TrustedDevice.objects.get())
        TrustedDevice.objects.get().refresh_from_db()
        self.assertIsNotNone(TrustedDevice.objects.get().last_used_at)

    def test_a_pin_never_works_on_an_untrusted_browser(self):
        floor.set_pin(self.worker, PIN)

        response = self.pin_login(APIClient())

        self.assertEqual(response.status_code, status.HTTP_401_UNAUTHORIZED)
        self.assertEqual(response.data["code"], "use_password")
        self.assertNotIn("_auth_user_id", APIClient().session)
        # Not counted against the worker's tries: the PIN was never looked at.
        self.assertEqual(WarehousePin.objects.get(user=self.worker).failed_attempts, 0)

    def test_a_browser_trusted_for_somebody_else_does_not_do(self):
        client = self.trusted_browser(self.other, "593739")
        floor.set_pin(self.worker, PIN)

        response = self.pin_login(client, self.worker)

        self.assertEqual(response.status_code, status.HTTP_401_UNAUTHORIZED)

    def test_a_forged_cookie_does_not_do(self):
        floor.set_pin(self.worker, PIN)
        client = APIClient()
        client.cookies[trusted_devices.COOKIE] = "made-up-token"

        self.assertEqual(self.pin_login(client).status_code, status.HTTP_401_UNAUTHORIZED)

    def test_an_expired_device_is_refused(self):
        client = self.trusted_browser()
        TrustedDevice.objects.update(expires_at=timezone.now() - timedelta(seconds=1))

        response = self.pin_login(client)

        self.assertEqual(response.status_code, status.HTTP_401_UNAUTHORIZED)
        self.assertEqual(client.get(WORKERS_URL).data["workers"], [])

    def test_a_revoked_device_is_refused(self):
        client = self.trusted_browser()
        TrustedDevice.objects.update(revoked_at=timezone.now())

        response = self.pin_login(client)

        self.assertEqual(response.status_code, status.HTTP_401_UNAUTHORIZED)

    def test_five_wrong_pins_lock_it_for_fifteen_minutes(self):
        client = self.trusted_browser()

        tries_left = []
        for _ in range(floor.MAX_PIN_ATTEMPTS):
            response = self.pin_login(client, pin=WRONG)
            self.assertEqual(response.status_code, 401)
            tries_left.append(response.data["tries_left"])

        self.assertEqual(tries_left, [4, 3, 2, 1, 0])
        self.assertEqual(response.data["code"], "pin_locked")
        # Even the right PIN is refused now.
        self.assertEqual(self.pin_login(client).status_code, 401)
        row = WarehousePin.objects.get(user=self.worker)
        self.assertAlmostEqual(row.locked_until, timezone.now() + timedelta(minutes=15), delta=timedelta(minutes=1))

    def test_the_lock_ends_by_itself_after_fifteen_minutes(self):
        client = self.trusted_browser()
        for _ in range(floor.MAX_PIN_ATTEMPTS):
            self.pin_login(client, pin=WRONG)
        WarehousePin.objects.update(locked_until=timezone.now() - timedelta(seconds=1))

        self.assertEqual(self.pin_login(client).status_code, 200)

    def test_a_password_sign_in_unlocks_it_early(self):
        client = self.trusted_browser()
        for _ in range(floor.MAX_PIN_ATTEMPTS):
            self.pin_login(client, pin=WRONG)
        self.assertEqual(self.pin_login(client).status_code, 401)

        self.password_login(client=client)
        client.post(reverse("logout"))

        self.assertEqual(self.pin_login(client).status_code, 200)

    def test_a_reset_pin_means_the_password_next_time(self):
        client = self.trusted_browser()
        floor.reset_pin(self.worker, self.manager)

        self.assertEqual(self.pin_login(client).status_code, 401)
        self.password_login(client=client)
        self.assertEqual(client.get(BOARD_URL).status_code, status.HTTP_403_FORBIDDEN)
        self.assertTrue(client.get(PROFILE_URL).data["can_set_pin"])

    def test_a_switched_off_worker_cannot_use_a_pin(self):
        client = self.trusted_browser()
        User.objects.filter(pk=self.worker.pk).update(warehouse_blocked=True)

        self.assertEqual(self.pin_login(client).status_code, 401)

    def test_the_picker_shows_names_never_e_mail_addresses(self):
        client = self.trusted_browser()

        response = client.get(WORKERS_URL)

        self.assertEqual(response.data["workers"], [{"id": self.worker.pk, "name": "Wim T."}])
        self.assertNotIn("@", str(response.data))
        # And nothing at all for a browser nobody trusted.
        self.assertEqual(APIClient().get(WORKERS_URL).data["workers"], [])

    def test_two_workers_can_share_one_browser(self):
        client = self.trusted_browser()
        floor.set_pin(self.other, "593739")
        self.password_login(self.other, client)
        client.post(reverse("logout"))

        names = [w["name"] for w in client.get(WORKERS_URL).data["workers"]]

        self.assertEqual(names, ["Ana S.", "Wim T."])
        self.assertEqual(self.pin_login(client, self.worker).status_code, 200)

    def test_the_csrf_token_is_required(self):
        floor.set_pin(self.worker, PIN)
        strict = APIClient(enforce_csrf_checks=True)

        response = strict.post(PIN_LOGIN_URL, {"worker": self.worker.pk, "pin": PIN}, format="json")

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)


class IdleLockTests(TrustedTestCase):
    def test_idle_for_ten_minutes_locks_and_the_pin_unlocks(self):
        client = self.trusted_browser()
        self.pin_login(client)
        self.assertEqual(client.get(BOARD_URL).status_code, 200)

        session = client.session
        session[LAST_ACTIVE_KEY] = session[LAST_ACTIVE_KEY] - 11 * 60
        session.save()

        self.assertEqual(client.get(BOARD_URL).status_code, status.HTTP_403_FORBIDDEN)
        profile = client.get(PROFILE_URL).data
        self.assertFalse(profile["warehouse_unlocked"])
        self.assertTrue(profile["can_unlock_with_pin"])

        wrong = client.post(UNLOCK_URL, {"pin": WRONG}, format="json")
        self.assertEqual(wrong.status_code, 401)
        self.assertEqual(wrong.data["tries_left"], 4)
        self.assertEqual(client.post(UNLOCK_URL, {"pin": PIN}, format="json").status_code, 204)
        self.assertEqual(client.get(BOARD_URL).status_code, 200)
        self.assertTrue(FloorEvent.objects.filter(kind=FloorEvent.Kind.WAREHOUSE_LOCKED).exists())

    def test_the_browser_can_lock_at_once(self):
        client = self.trusted_browser()
        self.pin_login(client)

        client.post(LOCK_URL)

        self.assertEqual(client.get(BOARD_URL).status_code, status.HTTP_403_FORBIDDEN)

    def test_unlocking_needs_a_trusted_browser(self):
        client = self.trusted_browser()
        self.pin_login(client)
        client.post(LOCK_URL)
        TrustedDevice.objects.update(revoked_at=timezone.now())

        self.assertEqual(client.post(UNLOCK_URL, {"pin": PIN}, format="json").status_code, 401)

    def test_a_locked_session_cannot_walk_back_in_without_the_pin(self):
        client = self.trusted_browser()
        self.pin_login(client)
        client.post(LOCK_URL)

        self.assertEqual(client.post(reverse("warehouse-enter")).status_code, 403)
        self.assertEqual(client.get(BOARD_URL).status_code, 403)

    def test_a_session_that_owes_a_pin_cannot_walk_in_either(self):
        self.password_login()

        self.assertEqual(self.client.post(reverse("warehouse-enter")).status_code, 403)
        self.assertTrue(self.client.get(PROFILE_URL).data["pin_setup_required"])

    def test_not_idle_long_enough_stays_open(self):
        client = self.trusted_browser()
        self.pin_login(client)
        session = client.session
        session[LAST_ACTIVE_KEY] = session[LAST_ACTIVE_KEY] - 5 * 60
        session.save()

        self.assertEqual(client.get(BOARD_URL).status_code, 200)


class ManagerTests(TrustedTestCase):
    def test_a_manager_sees_trusted_devices_and_revokes_one(self):
        client = self.trusted_browser()
        device = TrustedDevice.objects.get()
        boss = APIClient()
        boss.force_authenticate(self.manager)

        listing = boss.get(reverse("staff-trusted-devices"))

        self.assertEqual(listing.status_code, 200)
        row = listing.data[0]
        self.assertEqual(row["worker"]["name"], "Wim Tromp")
        self.assertEqual({"id", "name", "worker", "created_at", "last_used_at", "expires_at"}, set(row))

        revoke = boss.post(reverse("staff-trusted-device-revoke", args=[device.pk]))

        self.assertEqual(revoke.status_code, 204)
        self.assertEqual(boss.get(reverse("staff-trusted-devices")).data, [])
        self.assertEqual(self.pin_login(client).status_code, 401)
        self.assertTrue(FloorEvent.objects.filter(kind=FloorEvent.Kind.DEVICE_REVOKED, actor=self.manager).exists())

    def test_a_worker_cannot_use_the_manager_endpoints(self):
        self.trusted_browser()
        worker = APIClient()
        worker.force_authenticate(self.worker)

        self.assertEqual(worker.get(reverse("staff-trusted-devices")).status_code, 403)
        device = TrustedDevice.objects.get()
        self.assertEqual(worker.post(reverse("staff-trusted-device-revoke", args=[device.pk])).status_code, 403)

    def test_a_manager_resets_a_pin(self):
        self.trusted_browser()
        boss = APIClient()
        boss.force_authenticate(self.manager)

        response = boss.post(reverse("staff-worker-reset-pin", args=[self.worker.pk]))

        self.assertEqual(response.status_code, 204)
        self.assertFalse(WarehousePin.objects.filter(user=self.worker).exists())


class WeakPinRuleTests(TrustedTestCase):
    def test_the_rule(self):
        for weak in ["0000", "1111", "1234", "123456", "121212", "1122", "987654"]:
            self.assertIsNotNone(floor.weak_pin_reason(weak), weak)
        for fine in ["4938", "49381", "493817", "2580"]:
            self.assertIsNone(floor.weak_pin_reason(fine), fine)
        for bad in ["123", "1234567", "12ab", ""]:
            self.assertIsNotNone(floor.weak_pin_reason(bad), bad)


class EmailPinNeedsATrustedBrowserTests(TrustedTestCase):
    """The older e-mail + PIN form is no way round the trusted-device rule."""

    def email_pin(self, client, pin=PIN):
        return client.post(reverse("warehouse-login"), {"email": self.worker.email, "pin": pin}, format="json")

    def test_refused_from_a_browser_nobody_trusted_and_not_counted(self):
        floor.set_pin(self.worker, PIN)

        response = self.email_pin(APIClient())

        self.assertEqual(response.status_code, 401)
        self.assertEqual(WarehousePin.objects.get(user=self.worker).failed_attempts, 0)

    def test_allowed_from_a_trusted_browser(self):
        client = self.trusted_browser()

        self.assertEqual(self.email_pin(client).status_code, 200)

    @override_settings(WAREHOUSE_EMAIL_PIN_ONLY=False)
    def test_the_unlock_form_is_refused_too_on_an_untrusted_browser(self):
        floor.set_pin(self.worker, PIN)
        # A password session on a browser that has no trusted-device cookie.
        client = APIClient()
        self.password_login(client=client)
        client.cookies.pop(trusted_devices.COOKIE)
        client.post(LOCK_URL)

        response = client.post(reverse("warehouse-unlock"), {"email": self.worker.email, "pin": PIN}, format="json")

        self.assertEqual(response.status_code, 401)
