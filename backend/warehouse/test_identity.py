"""Warehouse worker identity protection (accounts/identity.py).

A worker cannot change who they are, an admin or manager can and it is
recorded, history keeps the name from the time, and nothing the browser sends
decides who did something.
"""

from django.contrib.auth import get_user_model
from django.urls import reverse
from rest_framework import status

from accounts.models import FloorEvent, Package
from config.testing import WarehouseAPITestCase

from .models import ImmutableRecord, IntakeActivity, IntakeSheet, PackageActivity
from .operations import record_activity

User = get_user_model()
PASSWORD = "a-long-enough-password"


def account(email, first, **extra):
    return User.objects.create_user(
        username=email, email=email, password=PASSWORD, first_name=first, last_name="Test", **extra
    )


class IdentityTests(WarehouseAPITestCase):
    def setUp(self):
        self.worker = account("wim@example.com", "Wim", is_warehouse=True)
        self.manager = account("mia@example.com", "Mia", role=User.Role.MANAGER)

    def patch_profile(self, **body):
        self.client.force_authenticate(self.worker)
        return self.client.patch(reverse("profile"), body, format="json")

    def test_a_worker_cannot_change_their_name_or_address(self):
        for body in ({"first_name": "Other"}, {"last_name": "Other"},
                     {"email": "other@example.com", "current_password": PASSWORD}):
            with self.subTest(body=body):
                self.assertEqual(self.patch_profile(**body).status_code, status.HTTP_403_FORBIDDEN)
        self.worker.refresh_from_db()
        self.assertEqual((self.worker.first_name, self.worker.email), ("Wim", "wim@example.com"))

    def test_a_worker_can_still_save_the_rest_of_their_profile(self):
        response = self.patch_profile(
            first_name="Wim", last_name="Test", email="WIM@example.com", phone_number="+31 6 1234"
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)

    def test_a_worker_cannot_delete_their_account(self):
        self.client.force_authenticate(self.worker)
        response = self.client.post(reverse("account-delete"), {"current_password": PASSWORD})
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertTrue(User.objects.filter(pk=self.worker.pk, anonymised_at__isnull=True).exists())

    def test_history_keeps_the_old_name_and_the_change_is_recorded(self):
        package = Package.objects.create(user=account("k@example.com", "Klant"), tracking_number="PLS-1")
        row = record_activity(package, self.worker, PackageActivity.Action.PACKAGE_SCANNED, "Scanned")

        self.client.force_login(self.manager)
        ok = self.client.post("/api/auth/reauthenticate/", {"password": PASSWORD}, format="json")
        self.assertLess(ok.status_code, 300, getattr(ok, "data", None))
        response = self.client.patch(
            reverse("staff-customer-detail", args=[self.worker.pk]), {"first_name": "Willem"}, format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)

        event = FloorEvent.objects.get(kind=FloorEvent.Kind.IDENTITY_CHANGED)
        self.assertEqual((event.actor, event.user), (self.manager, self.worker))
        self.assertEqual(event.details, {"from_name": "Wim Test", "to_name": "Willem Test"})

        log = self.client.get(reverse("staff-warehouse-manager-activity"), {"tracking": "PLS-1"})
        self.assertEqual(log.data["results"][0]["worker"], {"id": self.worker.pk, "name": "Wim Test"})
        with self.assertRaises(ImmutableRecord):
            row.delete()

    def test_an_admin_erasing_a_worker_is_recorded_without_the_address(self):
        admin = account("ada@example.com", "Ada", role=User.Role.ADMIN)
        package = Package.objects.create(user=account("k@example.com", "Klant"), tracking_number="PLS-2")
        # History makes the account impossible to delete, so it is anonymised.
        record_activity(package, self.worker, PackageActivity.Action.PACKAGE_SCANNED, "Scanned")

        self.client.force_login(admin)
        self.client.post("/api/auth/reauthenticate/", {"password": PASSWORD}, format="json")
        response = self.client.delete(reverse("staff-customer-detail", args=[self.worker.pk]))
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)

        event = FloorEvent.objects.get(kind=FloorEvent.Kind.IDENTITY_CHANGED)
        self.assertEqual((event.actor, event.details["from_name"]), (admin, "Wim Test"))
        self.assertNotIn("from_email", event.details)

    def test_intake_work_is_signed_by_the_session_not_the_browser(self):
        self.client.force_authenticate(self.worker)
        response = self.client.post(
            reverse("staff-intake-list"),
            {"employee_name": "Somebody Else", "created_by": self.manager.pk,
             "user": self.manager.pk, "user_name": "Somebody Else"},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)

        sheet = IntakeSheet.objects.get(pk=response.data["id"])
        self.assertEqual((sheet.created_by, sheet.employee_name), (self.worker, "Wim Test"))
        entry = IntakeActivity.objects.get(action=IntakeActivity.Action.CREATED)
        self.assertEqual((entry.user, entry.user_name), (self.worker, "Wim Test"))
        self.assertEqual(entry.reference, sheet.reference)

        self.client.force_authenticate(self.manager)
        log = self.client.get(reverse("staff-warehouse-manager-activity"), {"tracking": sheet.reference})
        self.assertEqual(log.data["results"][0]["action"], "intake_created")
