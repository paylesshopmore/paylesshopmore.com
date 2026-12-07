"""Package photos: the warehouse takes them, a manager sends them.

What matters: only real images get in, workers cannot approve or send, the
customer sees only what was sent to them, and every step is on the record.
"""

import io
import shutil
import tempfile

from django.contrib.auth import get_user_model
from django.core import mail
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from django.urls import reverse
from PIL import Image
from rest_framework import status

from accounts.models import Package
from config.testing import WarehouseAPITestCase
from notifications.models import Notification

from .models import IntakeActivity, IntakeSheet, PackageActivity, PackagePhoto

User = get_user_model()

JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 64
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64

TEST_MEDIA = tempfile.mkdtemp(prefix="plsm-test-photos-")


@override_settings(MEDIA_ROOT=TEST_MEDIA)
class PackagePhotoTests(WarehouseAPITestCase):
    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        shutil.rmtree(TEST_MEDIA, ignore_errors=True)

    def setUp(self):
        self.customer = User.objects.create_user(
            username="klant@example.com", email="klant@example.com", password="a-long-enough-password"
        )
        self.stranger = User.objects.create_user(
            username="ander@example.com", email="ander@example.com", password="a-long-enough-password"
        )
        self.floor = User.objects.create_user(
            username="vloer@example.com",
            email="vloer@example.com",
            password="a-long-enough-password",
            is_warehouse=True,
        )
        self.package = Package.objects.create(
            user=self.customer,
            tracking_number="PLS-2001",
            description="Television",
            status=Package.Status.PAID,
        )

    def manager(self):
        user = User.objects.filter(username="mia@example.com").first()
        return user or User.objects.create_user(
            username="mia@example.com",
            email="mia@example.com",
            password="a-long-enough-password",
            first_name="Mia",
            role=User.Role.MANAGER,
        )

    def act(self, what, user=None, **body):
        """Call one review action, and run what waits for the save (the mail)."""
        self.client.force_authenticate(user or self.manager())
        with self.captureOnCommitCallbacks(execute=True):
            response = self.client.post(reverse(f"staff-package-photo-{what}"), body, format="json")
        self.client.force_authenticate(None)
        return response

    def approve_and_send(self, customer=None):
        ids = list(PackagePhoto.objects.values_list("pk", flat=True))
        self.assertEqual(self.act("approve", photos=ids).status_code, 204)
        return self.act("send", photos=ids, customer=(customer or self.customer).pk, confirm=True)

    def mine(self, user):
        self.client.force_authenticate(user)
        rows = self.client.get(reverse("my-package-photo-list")).data
        self.client.force_authenticate(None)
        return rows

    def upload(self, *files):
        self.client.force_authenticate(self.floor)
        url = reverse("staff-warehouse-shipment-photos", args=[self.package.pk])
        response = self.client.post(url, {"photos": list(files)}, format="multipart")
        self.client.force_authenticate(None)
        return response

    def test_a_worker_adds_photos_and_it_is_logged(self):
        response = self.upload(
            SimpleUploadedFile("IMG_001.jpg", JPEG), SimpleUploadedFile("IMG_002.png", PNG)
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        self.assertEqual(len(response.data), 2)
        types = list(self.package.photos.values_list("content_type", flat=True))
        self.assertEqual(types, ["image/jpeg", "image/png"])
        self.assertTrue(
            PackageActivity.objects.filter(
                package=self.package, action=PackageActivity.Action.PHOTO_ADDED
            ).exists()
        )

    def test_only_real_images_get_in(self):
        response = self.upload(SimpleUploadedFile("photo.jpg", b"<html>not an image</html>"))
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(self.package.photos.exists())

    def test_at_most_ten_per_package(self):
        files = [SimpleUploadedFile(f"{n}.jpg", JPEG) for n in range(PackagePhoto.MAX_PER_PACKAGE + 1)]
        response = self.upload(*files)
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(self.package.photos.exists())

    def test_a_customer_cannot_upload(self):
        self.client.force_authenticate(self.customer)
        url = reverse("staff-warehouse-shipment-photos", args=[self.package.pk])
        response = self.client.post(
            url, {"photos": [SimpleUploadedFile("a.jpg", JPEG)]}, format="multipart"
        )
        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

    def test_the_customer_sees_nothing_until_it_is_sent(self):
        self.upload(SimpleUploadedFile("IMG_001.jpg", JPEG))
        photo = self.package.photos.get()
        self.assertEqual((photo.status, photo.worker), ("pending", self.floor))
        shipment_url = reverse("package-photo", args=[self.package.pk, photo.pk])
        file_url = reverse("my-package-photo-file", args=[photo.pk])

        for step in ("pending", "approved"):
            with self.subTest(step=step):
                self.assertEqual(self.mine(self.customer), [])
                self.client.force_authenticate(self.customer)
                self.assertEqual(self.client.get(shipment_url).status_code, 404)
                self.assertEqual(self.client.get(file_url).status_code, 404)
                listed = self.client.get(reverse("package-list")).data
                shipment = (listed["results"] if isinstance(listed, dict) else listed)[0]
                self.assertEqual(shipment["photos"], [])
                self.client.force_authenticate(None)
                if step == "pending":
                    self.act("approve", photos=[photo.pk])

        self.assertEqual(
            self.act("send", photos=[photo.pk], customer=self.customer.pk, confirm=True).status_code, 204
        )
        (row,) = self.mine(self.customer)
        self.assertEqual(row["tracking_number"], "PLS-2001")
        self.client.force_authenticate(self.customer)
        response = self.client.get("/api" + row["download_url"])
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertIn("attachment", response["Content-Disposition"])
        self.assertEqual(b"".join(response.streaming_content), JPEG)
        self.assertEqual(self.client.get(shipment_url).status_code, status.HTTP_200_OK)

        photo.refresh_from_db()
        self.assertEqual((photo.approved_by_name, photo.sent_by_name), ("Mia", "Mia"))

    def test_nobody_else_can_open_them(self):
        self.upload(SimpleUploadedFile("IMG_001.jpg", JPEG))
        self.approve_and_send()
        photo = self.package.photos.get()
        urls = [
            reverse("package-photo", args=[self.package.pk, photo.pk]),
            reverse("my-package-photo-file", args=[photo.pk]),
        ]

        self.assertEqual(self.mine(self.stranger), [])
        self.client.force_authenticate(self.stranger)
        for url in urls:
            self.assertEqual(self.client.get(url).status_code, status.HTTP_404_NOT_FOUND)
        self.client.force_authenticate(None)
        for url in urls:
            self.assertIn(self.client.get(url).status_code, (401, 403))

    def test_a_shipment_moved_to_someone_else_takes_the_photos_out_of_sight(self):
        self.upload(SimpleUploadedFile("IMG_001.jpg", JPEG))
        self.approve_and_send()
        self.package.user = self.stranger
        self.package.save(update_fields=["user"])
        self.assertEqual(self.mine(self.customer), [])
        self.assertEqual(self.mine(self.stranger), [])

    def test_only_a_manager_or_admin_reviews(self):
        self.upload(SimpleUploadedFile("IMG_001.jpg", JPEG))
        ids = [self.package.photos.get().pk]
        office = User.objects.create_user(
            username="kantoor@example.com", password="a-long-enough-password", role=User.Role.OFFICE
        )
        for user in (self.floor, self.customer, office):
            for what, body in [
                ("approve", {}), ("reject", {"reason": "x"}),
                ("assign", {"customer": self.customer.pk}),
                ("send", {"customer": self.customer.pk, "confirm": True}),
            ]:
                with self.subTest(user=user.username, what=what):
                    self.assertEqual(self.act(what, user=user, photos=ids, **body).status_code, 403)
            self.client.force_authenticate(user)
            self.assertEqual(self.client.get(reverse("staff-package-photo-list")).status_code, 403)
            self.client.force_authenticate(None)
        self.assertEqual(self.package.photos.get().status, "pending")

    def test_sending_needs_approval_confirmation_and_the_right_customer(self):
        self.upload(SimpleUploadedFile("IMG_001.jpg", JPEG))
        ids = [self.package.photos.get().pk]
        send = {"photos": ids, "customer": self.customer.pk, "confirm": True}

        self.assertEqual(self.act("send", **send).status_code, 400)  # not approved
        self.act("approve", photos=ids)
        self.assertEqual(self.act("send", **{**send, "confirm": False}).status_code, 400)
        self.assertEqual(self.act("send", **{**send, "customer": self.stranger.pk}).status_code, 400)
        self.assertEqual(self.act("assign", photos=ids, customer=self.stranger.pk).status_code, 400)
        self.assertFalse(Notification.objects.exists())
        self.assertEqual(self.package.photos.get().status, "approved")

    def test_a_rejected_photo_tells_the_worker_why(self):
        self.upload(SimpleUploadedFile("IMG_001.jpg", JPEG))
        ids = [self.package.photos.get().pk]
        self.assertEqual(self.act("reject", photos=ids, reason="").status_code, 400)
        self.assertEqual(self.act("reject", photos=ids, reason="Too dark").status_code, 204)

        self.client.force_authenticate(self.floor)
        (row,) = self.client.get(
            reverse("staff-warehouse-shipment-photos", args=[self.package.pk])
        ).data
        self.assertEqual((row["status"], row["rejection_reason"]), ("rejected", "Too dark"))

    def test_goods_without_a_customer_are_assigned_by_the_manager(self):
        sheet = IntakeSheet.objects.create(created_by=self.floor, reference="PLSM00900")
        self.client.force_authenticate(self.floor)
        response = self.client.post(
            reverse("staff-intake-package-photos", args=[sheet.pk]),
            {"photos": [SimpleUploadedFile("a.jpg", JPEG)]},
            format="multipart",
        )
        self.assertEqual(response.status_code, status.HTTP_201_CREATED, response.data)
        ids = [response.data[0]["id"]]

        self.client.force_authenticate(self.manager())
        (group,) = self.client.get(reverse("staff-package-photo-list")).data["results"]
        self.assertEqual((group["intake_number"], group["customer"]), ("PLSM00900", None))
        found = self.client.get(reverse("staff-package-photo-customers"), {"q": "klant@"}).data
        self.assertEqual([c["id"] for c in found], [self.customer.pk])
        self.client.force_authenticate(None)

        self.act("approve", photos=ids)
        nobody = self.act("send", photos=ids, customer=self.customer.pk, confirm=True)
        self.assertEqual(nobody.status_code, 400)  # not assigned yet
        self.assertEqual(self.act("assign", photos=ids, customer=self.customer.pk).status_code, 204)
        self.assertEqual(
            self.act("send", photos=ids, customer=self.customer.pk, confirm=True).status_code, 204
        )
        (row,) = self.mine(self.customer)
        self.assertEqual(row["intake_number"], "PLSM00900")
        self.assertEqual(Notification.objects.get().context["tracking_number"], "PLSM00900")
        self.assertTrue(
            IntakeActivity.objects.filter(action="intake_photos_sent", user=self.manager()).exists()
        )

    def test_an_approved_photo_cannot_be_deleted_by_the_worker(self):
        self.upload(SimpleUploadedFile("IMG_001.jpg", JPEG))
        photo = self.package.photos.get()
        self.act("approve", photos=[photo.pk])

        self.client.force_authenticate(self.floor)
        url = reverse("staff-warehouse-shipment-photo", args=[self.package.pk, photo.pk])
        self.assertEqual(self.client.delete(url).status_code, status.HTTP_409_CONFLICT)
        self.assertTrue(self.package.photos.exists())

    def test_a_worker_can_delete_a_wrong_photo(self):
        self.upload(SimpleUploadedFile("wrong-box.jpg", JPEG))
        photo = self.package.photos.get()

        self.client.force_authenticate(self.floor)
        url = reverse("staff-warehouse-shipment-photo", args=[self.package.pk, photo.pk])
        self.assertEqual(self.client.get(url).status_code, status.HTTP_200_OK)
        response = self.client.delete(url)

        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(self.package.photos.exists())
        self.assertTrue(
            PackageActivity.objects.filter(
                package=self.package, action=PackageActivity.Action.PHOTO_REMOVED
            ).exists()
        )

    def real_photo(self):
        """A photo Pillow can really open, bigger than the e-mail copy."""
        out = io.BytesIO()
        Image.new("RGB", (3000, 2000), "red").save(out, format="JPEG")
        return SimpleUploadedFile("box.jpg", out.getvalue())

    def test_sending_notifies_and_emails_the_photos(self):
        self.upload(self.real_photo())
        self.assertEqual(mail.outbox, [])  # the upload tells nobody

        self.assertEqual(self.approve_and_send().status_code, 204)

        self.assertEqual(Notification.objects.get().context["status"], "photos_added")
        (message,) = mail.outbox
        self.assertEqual(message.to, ["klant@example.com"])
        self.assertIn("PLS-2001", message.subject)
        ((name, content, content_type),) = message.attachments
        self.assertEqual((name, content_type), ("photo-1.jpg", "image/jpeg"))
        with Image.open(io.BytesIO(content)) as image:
            self.assertEqual(max(image.size), 1600)
        self.assertTrue(
            PackageActivity.objects.filter(
                package=self.package, action=PackageActivity.Action.PHOTOS_SENT
            ).exists()
        )

    def test_a_customer_with_email_off_only_gets_the_profile_notice(self):
        self.customer.notify_shipping = False
        self.customer.save(update_fields=["notify_shipping"])
        self.upload(self.real_photo())

        self.approve_and_send()

        self.assertEqual(Notification.objects.count(), 1)
        self.assertEqual(mail.outbox, [])
