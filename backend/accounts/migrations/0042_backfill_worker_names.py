"""Give existing history rows a name.

What somebody was called when an old row was written was never stored, so the
current name is the best there is. From now on rows keep their own.
"""

from django.db import migrations

# (model, foreign key, column that keeps the name)
TARGETS = [
    ("accounts.FloorEvent", "user", "user_name"),
    ("accounts.FloorEvent", "actor", "actor_name"),
    ("accounts.PackageEvent", "actor", "actor_name"),
]


def fill(apps, schema_editor):
    User = apps.get_model("accounts", "User")
    names = {
        user.pk: f"{user.first_name} {user.last_name}".strip() or user.email or f"#{user.pk}"
        for user in User.objects.exclude(role="customer").iterator()
    }
    for label, relation, column in TARGETS:
        # The historical model has a plain manager, so these update() calls
        # are not stopped by the append-only guard on the live model.
        rows = apps.get_model(label).objects.filter(**{column: ""})
        for user_id, name in names.items():
            rows.filter(**{f"{relation}_id": user_id}).update(**{column: name[:300]})


class Migration(migrations.Migration):
    dependencies = [("accounts", "0041_identity_protection")]

    operations = [migrations.RunPython(fill, migrations.RunPython.noop)]
