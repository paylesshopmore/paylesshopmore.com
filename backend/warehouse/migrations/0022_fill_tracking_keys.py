"""Fill in the search columns for sheets saved before duplicate checking."""

from django.db import migrations

from warehouse.matching_keys import courier_key, tracking_key


def fill(apps, schema_editor):
    IntakeSheet = apps.get_model("warehouse", "IntakeSheet")
    for sheet in IntakeSheet.objects.exclude(shipment_details={}).iterator():
        details = sheet.shipment_details or {}
        IntakeSheet.objects.filter(pk=sheet.pk).update(
            tracking_key=tracking_key(details.get("tracking_number", "")),
            courier_key=courier_key(details.get("carrier", "")),
        )


class Migration(migrations.Migration):
    dependencies = [("warehouse", "0021_intake_checks")]

    operations = [migrations.RunPython(fill, migrations.RunPython.noop)]
