"""Put the quote requests received so far on the profile page of the account
with their e-mail address - what happens to new ones when they arrive (see
enquiries.models.account_for_email)."""

from django.conf import settings
from django.db import migrations


def link(apps, schema_editor):
    QuoteRequest = apps.get_model("enquiries", "QuoteRequest")
    User = apps.get_model(*settings.AUTH_USER_MODEL.split("."))

    for quote in QuoteRequest.objects.filter(customer__isnull=True).iterator():
        email = (quote.email or "").strip()
        account = User.objects.filter(email__iexact=email, is_active=True).first() if email else None
        if account is not None:
            # update(), so the request's "last changed" time stays as it was.
            QuoteRequest.objects.filter(pk=quote.pk).update(customer=account)


class Migration(migrations.Migration):
    dependencies = [("enquiries", "0005_quoterequest_customer")]

    # Going back leaves the links: the column goes with 0005.
    operations = [migrations.RunPython(link, migrations.RunPython.noop)]
