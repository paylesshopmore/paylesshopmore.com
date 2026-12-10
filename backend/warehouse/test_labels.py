"""Package labels: one per piece of an intake, printed from saved data.

The scenario: one pallet and two boxes with different sizes and weights. All
labels carry the same intake number and the right piece numbers; reprinting the
second box gives just that label and creates no record.
"""

from django.urls import reverse
from rest_framework import status

from .models import Measurement
from .tests import IntakeSheetTestCase

PIECES = [
    {
        "quantity": 1, "packaging": "pallet", "length_cm": "201", "width_cm": "122",
        "height_cm": "227", "weight_kg": "325",
    },
    {"quantity": 1, "packaging": "doos", "length_cm": "60", "width_cm": "40", "height_cm": "30", "weight_kg": "12.5"},
    {"quantity": 1, "packaging": "doos", "length_cm": "80", "width_cm": "50", "height_cm": "45", "weight_kg": "18"},
]


class LabelTests(IntakeSheetTestCase):
    def setUp(self):
        super().setUp()
        self.client.force_authenticate(self.warehouse)
        self.url = reverse("staff-intake-labels", args=[self.sheet.pk])
        response = self.client.patch(self.detail_url, {"measurements": PIECES}, format="json")
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        self.sheet.refresh_from_db()

    def labels(self, **params):
        response = self.client.get(self.url, params)
        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        return response.data

    def test_colli_count_is_worked_out_from_the_saved_pieces(self):
        self.assertEqual(self.sheet.colli_count, 3)

    def test_all_labels_one_per_piece_with_their_own_details(self):
        self.sheet.customer = self.customer
        self.sheet.customer.first_name, self.sheet.customer.last_name = "Ana", "Martina"
        self.sheet.customer.save()
        self.sheet.save()

        data = self.labels()
        rows = data["labels"]

        self.assertEqual(len(rows), 3)
        self.assertEqual({row["intake_number"] for row in rows}, {"CI-1001"})
        self.assertEqual([row["number"] for row in rows], [1, 2, 3])
        self.assertEqual([row["heading"] for row in rows], [f"CI-1001 · Colli {n}/3" for n in (1, 2, 3)])
        self.assertEqual([row["packaging"] for row in rows], ["PALLET", "DOOS", "DOOS"])
        self.assertEqual(
            [row["dimensions"] for row in rows],
            ["201 × 122 × 227 cm (L × B × H)", "60 × 40 × 30 cm (L × B × H)", "80 × 50 × 45 cm (L × B × H)"],
        )
        self.assertEqual([row["weight"] for row in rows], ["325 kg", "12,5 kg", "18 kg"])
        self.assertTrue(all(row["customer_name"] == "Ana Martina" and row["ready"] for row in rows))
        self.assertTrue(all(row["received_on"] for row in rows))
        self.assertEqual(data["stock"], {"width_mm": 152.4, "height_mm": 101.6})

    def test_an_unassigned_customer_gets_an_internal_label_then_a_named_one(self):
        first = self.labels()["labels"][0]
        self.assertEqual(first["customer_name"], "")
        self.assertEqual(first["unassigned_text"], "Klant nog niet toegewezen")

        self.sheet.customer = self.customer
        self.sheet.save()
        again = self.labels()["labels"][0]
        self.assertEqual(again["unassigned_text"], "")
        self.assertTrue(again["customer_name"])
        # Same piece record both times.
        self.assertEqual(first["piece"], again["piece"])

    def test_reprinting_the_second_box_makes_no_new_record_or_blank_label(self):
        before = list(Measurement.objects.filter(sheet=self.sheet).values_list("pk", flat=True))
        second = self.sheet.measurements.all()[1]

        rows = self.labels(piece=second.pk)["labels"]

        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["piece"], second.pk)
        # Still numbered within the whole intake.
        self.assertEqual(rows[0]["heading"], "CI-1001 · Colli 2/3")
        self.assertEqual(rows[0]["dimensions"], "60 × 40 × 30 cm (L × B × H)")
        self.assertEqual(
            list(Measurement.objects.filter(sheet=self.sheet).values_list("pk", flat=True)), before
        )

    def test_a_piece_from_another_sheet_is_refused(self):
        response = self.client.get(self.url, {"piece": "999999"})
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.client.get(self.url, {"piece": "x"}).status_code, status.HTTP_404_NOT_FOUND)

    def test_a_piece_with_missing_or_invalid_measurements_is_flagged_not_ready(self):
        piece = self.sheet.measurements.all()[1]
        piece.height_cm = None
        piece.weight_kg = 0
        piece.save()

        rows = self.labels()["labels"]

        self.assertEqual([row["ready"] for row in rows], [True, False, True])
        self.assertEqual(rows[1]["problems"], ["height_cm", "weight_kg"])
        self.assertEqual(rows[1]["dimensions"], "")

    def test_saving_the_sheet_again_keeps_each_piece_record(self):
        ids = [row["piece"] for row in self.labels()["labels"]]
        payload = [{**line, "id": pk} for line, pk in zip(PIECES, ids, strict=True)]
        payload[1]["weight_kg"] = "13"

        response = self.client.patch(self.detail_url, {"measurements": payload}, format="json")

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.data)
        self.assertEqual([row["piece"] for row in self.labels()["labels"]], ids)
        self.assertEqual(self.labels()["labels"][1]["weight"], "13 kg")
        self.assertEqual(Measurement.objects.filter(sheet=self.sheet).count(), 3)

    def test_removing_a_piece_removes_only_that_record(self):
        ids = [row["piece"] for row in self.labels()["labels"]]
        payload = [{**PIECES[0], "id": ids[0]}, {**PIECES[2], "id": ids[2]}]

        self.client.patch(self.detail_url, {"measurements": payload}, format="json")

        rows = self.labels()["labels"]
        self.assertEqual([row["piece"] for row in rows], [ids[0], ids[2]])
        self.assertEqual([row["heading"] for row in rows], ["CI-1001 · Colli 1/2", "CI-1001 · Colli 2/2"])
        self.assertFalse(Measurement.objects.filter(pk=ids[1]).exists())

    def test_a_row_with_a_quantity_gives_that_many_labels_from_one_record(self):
        payload = [{**PIECES[1], "quantity": 2}]
        self.client.patch(self.detail_url, {"measurements": payload}, format="json")

        rows = self.labels()["labels"]

        self.assertEqual([row["heading"] for row in rows], ["CI-1001 · Colli 1/2", "CI-1001 · Colli 2/2"])
        self.assertEqual(len({row["piece"] for row in rows}), 1)

    def test_a_customer_cannot_read_labels(self):
        self.client.force_authenticate(self.customer)
        self.assertEqual(self.client.get(self.url).status_code, status.HTTP_403_FORBIDDEN)

    def test_the_sheets_packaging_follows_its_pieces(self):
        # Pallet + two boxes: boxes are the most common kind.
        self.sheet.refresh_from_db()
        self.assertEqual(self.sheet.packaging, "doos")

        payload = [{**PIECES[0]}]
        self.client.patch(self.detail_url, {"measurements": payload}, format="json")
        self.sheet.refresh_from_db()
        self.assertEqual(self.sheet.packaging, "pallet")

