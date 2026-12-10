"""Warehouse submissions: a submitted intake shows up for the manager and for
the worker who submitted it, with a status that follows the real work.

The whole workflow in one place: submit as a worker, assign a customer and send
chosen photos as a manager, and check the customer only gets those photos.
"""

import io
import shutil
import tempfile

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from django.urls import reverse
from PIL import Image

from config.testing import WarehouseAPITestCase
from notifications.models import Notification

from .models import IntakeSheet, PackagePhoto

User = get_user_model()
PASSWORD = "a-long-enough-password"
TEST_MEDIA = tempfile.mkdtemp(prefix="plsm-test-submissions-")


@override_settings(MEDIA_ROOT=TEST_MEDIA)
class SubmissionsTests(WarehouseAPITestCase):
    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        shutil.rmtree(TEST_MEDIA, ignore_errors=True)

    def setUp(self):
        self.worker = User.objects.create_user("wim@example.com", "wim@example.com", PASSWORD, first_name="Wim", is_warehouse=True)
        self.other_worker = User.objects.create_user("otto@example.com", "otto@example.com", PASSWORD, is_warehouse=True)
        self.manager = User.objects.create_user("mia@example.com", "mia@example.com", PASSWORD, first_name="Mia", role=User.Role.MANAGER)
        self.customer = User.objects.create_user("klant@example.com", "klant@example.com", PASSWORD, first_name="Ana")
        self.stranger = User.objects.create_user("ander@example.com", "ander@example.com", PASSWORD)

    # -- helpers

    def submit(self, reference="PLSM-00005", photos=3, by=None):
        """A worker finishes an intake and submits it (the sheet is released)."""
        by = by or self.worker
        sheet = IntakeSheet.objects.create(created_by=by, reference=reference)
        for _ in range(photos):
            out = io.BytesIO()
            Image.new("RGB", (40, 30), "blue").save(out, format="JPEG")
            PackagePhoto.objects.create(
                sheet=sheet, worker=by, status="approved", content_type="image/jpeg",
                image=SimpleUploadedFile("p.jpg", out.getvalue()),
            )
        sheet.release(by=by)
        return sheet

    def listing(self, user, **params):
        self.client.force_authenticate(user)
        response = self.client.get(reverse("staff-submissions"), params)
        self.client.force_authenticate(None)
        self.assertEqual(response.status_code, 200, response.data)
        return response.data

    def act(self, what, user=None, **body):
        self.client.force_authenticate(user or self.manager)
        with self.captureOnCommitCallbacks(execute=True):
            response = self.client.post(reverse(f"staff-package-photo-{what}"), body, format="json")
        self.client.force_authenticate(None)
        return response

    def mine(self, user):
        self.client.force_authenticate(user)
        rows = self.client.get(reverse("my-package-photo-list")).data
        self.client.force_authenticate(None)
        return rows

    # -- what shows up, and for whom

    def test_a_draft_is_not_a_submission(self):
        IntakeSheet.objects.create(created_by=self.worker, reference="PLSM-00001")
        self.assertEqual(self.listing(self.manager, status="all")["results"], [])
        self.assertEqual(self.listing(self.worker, status="all")["results"], [])

    def test_a_submitted_intake_shows_in_both_dashboards_as_needs_review(self):
        sheet = self.submit()
        for user in (self.manager, self.worker):
            with self.subTest(user=user.username):
                (row,) = self.listing(user)["results"]
                self.assertEqual(row["id"], sheet.pk)
                self.assertEqual(
                    (row["intake_number"], row["status"], row["submitted_by"], row["customer"]),
                    ("PLSM-00005", "needs_review", "Wim", None),
                )
                self.assertIsNotNone(row["submitted_at"])
                self.assertEqual(row["counts"]["total"], 3)

    def test_a_worker_sees_only_their_own_submissions(self):
        self.submit(reference="PLSM-00005", by=self.worker)
        self.submit(reference="PLSM-00006", by=self.other_worker)
        self.assertEqual([r["intake_number"] for r in self.listing(self.worker)["results"]], ["PLSM-00005"])
        self.assertEqual(len(self.listing(self.manager)["results"]), 2)

    def test_customers_and_strangers_are_refused(self):
        self.client.force_authenticate(self.customer)
        self.assertEqual(self.client.get(reverse("staff-submissions")).status_code, 403)

    # -- the full workflow

    def test_submit_assign_send_some_photos_and_both_dashboards_agree(self):
        sheet = self.submit()
        photos = list(sheet.package_photos.order_by("id"))
        ids = [photo.pk for photo in photos]

        # Reviewed by the manager (the existing intake review), but nobody owns the goods yet.
        self.client.force_authenticate(self.manager)
        decided = self.client.post(
            reverse("staff-intake-review-decision", args=[sheet.pk]), {"decision": "approve"}, format="json"
        )
        self.assertEqual(decided.status_code, 200, decided.data)
        self.client.force_authenticate(None)
        for user in (self.manager, self.worker):
            self.assertEqual(self.listing(user)["results"][0]["status"], "needs_customer")

        # Assign the customer; the same record is shown everywhere.
        self.assertEqual(self.act("assign", photos=ids, customer=self.customer.pk).status_code, 204)
        sheet.refresh_from_db()
        self.assertEqual(sheet.customer, self.customer)
        for user in (self.manager, self.worker):
            (row,) = self.listing(user)["results"]
            self.assertEqual((row["status"], row["customer"]["id"]), ("ready_to_send", self.customer.pk))

        # Send two of the three.
        self.assertEqual(
            self.act("send", photos=ids[:2], customer=self.customer.pk, confirm=True).status_code, 204
        )
        for user in (self.manager, self.worker):
            (row,) = self.listing(user)["results"]  # still in the queue: one photo remains
            self.assertEqual(row["status"], "ready_to_send")
            self.assertEqual((row["counts"]["sent"], row["counts"]["remaining"]), (2, 1))
            self.assertEqual(row["last_sent_by"], "Mia")
            self.assertIsNotNone(row["last_sent_at"])

        # The customer sees exactly the two; nobody else sees any.
        self.assertEqual(sorted(r["id"] for r in self.mine(self.customer)), sorted(ids[:2]))
        self.assertEqual(self.mine(self.stranger), [])
        self.assertEqual(Notification.objects.count(), 1)

        # Send the last one: the submission is done and leaves the default queue.
        self.act("send", photos=ids[2:], customer=self.customer.pk, confirm=True)
        self.assertEqual(self.listing(self.manager)["results"], [])
        (row,) = self.listing(self.manager, status="sent")["results"]
        self.assertEqual((row["status"], row["counts"]["remaining"]), ("sent", 0))
        summary = self.listing(self.manager)["summary"]
        self.assertEqual((summary["sent"], summary["needs_action"]), (1, 0))

    # -- feedback for the worker

    def test_a_sent_back_intake_is_a_correction_for_the_worker_not_a_submission(self):
        sheet = self.submit()
        self.client.force_authenticate(self.manager)
        response = self.client.post(
            reverse("staff-intake-review-decision", args=[sheet.pk]),
            {"decision": "correction", "note": "Weigh it again"},
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.client.force_authenticate(None)

        answer = self.listing(self.worker)
        self.assertEqual(answer["results"], [])  # a draft again: not in the submitted queue
        (correction,) = answer["corrections"]
        self.assertEqual((correction["id"], correction["note"]), (sheet.pk, "Weigh it again"))
        self.assertNotIn("corrections", self.listing(self.manager))

    def test_a_rejected_photo_is_feedback_on_the_submission(self):
        sheet = self.submit(photos=2)
        photo = sheet.package_photos.first()
        self.act("reject", photos=[photo.pk], reason="Too dark")
        (row,) = self.listing(self.worker)["results"]
        self.assertEqual(row["feedback"], [{"kind": "photo", "photo": photo.pk, "text": "Too dark"}])
        self.assertEqual(row["counts"]["replacement_needed"], 1)

    def test_the_photo_review_card_can_be_opened_for_one_submission(self):
        sheet = self.submit(reference="PLSM-00005")
        self.submit(reference="PLSM-00006")
        self.client.force_authenticate(self.manager)
        data = self.client.get(reverse("staff-package-photo-list"), {"sheet": sheet.pk}).data
        self.assertEqual([g["intake_number"] for g in data["results"]], ["PLSM-00005"])
