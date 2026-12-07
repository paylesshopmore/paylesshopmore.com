from django.db import migrations
from django.db.models import F


def keep_visible(apps, schema_editor):
    """Photos taken before the review step were already on the customer's
    profile. Mark them as sent to the shipment's owner, so they stay there.

    sent_by stays empty: no reviewer ever looked at these.
    """
    PackagePhoto = apps.get_model("warehouse", "PackagePhoto")
    IntakeSheet = apps.get_model("warehouse", "IntakeSheet")
    for photo in PackagePhoto.objects.filter(package__isnull=False).select_related("package"):
        sheet = IntakeSheet.objects.filter(package=photo.package).order_by("-created_at").first()
        PackagePhoto.objects.filter(pk=photo.pk).update(
            status="sent",
            customer_id=photo.package.user_id,
            sent_at=F("uploaded_at"),
            sheet=sheet,
            reference=(sheet.reference if sheet else "")[:100],
        )


class Migration(migrations.Migration):
    dependencies = [("warehouse", "0019_package_photo_review")]

    operations = [migrations.RunPython(keep_visible, migrations.RunPython.noop)]
