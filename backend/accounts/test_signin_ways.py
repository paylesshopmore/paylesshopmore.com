"""By default warehouse workers have one way in: e-mail address and PIN.

The other ways are switched off (settings.WAREHOUSE_EMAIL_PIN_ONLY). Their own
tests run with the switch set to False.
"""

from django.contrib.auth import get_user_model
from django.test import override_settings
from django.urls import reverse
from rest_framework import status

from accounts import floor
from config.testing import WarehouseAPITestCase

User = get_user_model()
PASSWORD = "a-long-enough-password"


@override_settings(WAREHOUSE_PIN_NEEDS_TRUSTED_DEVICE=False)  # the older e-mail + PIN form, on any browser
class OtherWaysAreOffTests(WarehouseAPITestCase):
    def setUp(self):
        self.worker = User.objects.create_user(
            username="wim@example.com", email="wim@example.com", password=PASSWORD,
            first_name="Wim", is_warehouse=True,
        )
        floor.set_pin(self.worker, "593739")

    def refused(self, name, body=None, method="post", args=()):
        response = getattr(self.client, method)(reverse(name, args=args), body or {}, format="json")
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN, name)

    def test_signed_out_ways_are_refused(self):
        self.refused("code-login", {"email": "wim@example.com", "code": "1234"})
        self.refused("floor-roster", method="get")
        self.refused("pin-login", {"worker": self.worker.pk, "pin": "593739"})

    def test_a_password_session_cannot_open_the_warehouse_from_the_profile(self):
        self.client.force_login(self.worker)
        self.refused("warehouse-unlock", {"email": "wim@example.com", "pin": "593739"})
        self.refused("warehouse-pin-setup", {"code": "1234", "pin": "593739"})

    def test_no_sign_in_codes_are_sent(self):
        manager = User.objects.create_user(
            username="mia@example.com", email="mia@example.com", password=PASSWORD,
            role=User.Role.MANAGER,
        )
        self.client.force_authenticate(manager)
        self.refused("staff-warehouse-sign-in-code", {"email": "wim@example.com"})

    def test_email_and_pin_still_works_even_over_a_password_session(self):
        self.client.force_login(self.worker)
        response = self.client.post(
            reverse("warehouse-login"), {"email": "wim@example.com", "pin": "593739"}, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        profile = self.client.get(reverse("profile")).data
        self.assertTrue(profile["warehouse_unlocked"])
        self.assertTrue(profile["warehouse_email_pin_only"])
        self.assertTrue(self.client.get(reverse("site-switches")).data["warehouse_email_pin_only"])
