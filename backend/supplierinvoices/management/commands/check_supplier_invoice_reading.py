"""Show, in plain words, how supplier invoices are being read on this server.

Run it on the server (the DigitalOcean console of the api component):

    python manage.py check_supplier_invoice_reading

It changes nothing and prints no invoice contents.
"""

import time

from django.conf import settings
from django.core.management.base import BaseCommand
from django.db import connection
from django.utils import timezone

from supplierinvoices import services
from supplierinvoices.models import SupplierInvoice


class Command(BaseCommand):
    help = "Explain how supplier invoices are read here, and which ones are stuck. Changes nothing."

    def handle(self, *args, **options):
        out = self.stdout.write
        broker = bool(settings.CELERY_BROKER_URL)
        out("== How readings run")
        out(f"CELERY_BROKER_URL set: {'yes' if broker else 'no'}")
        out(f"Tasks run inline (no worker): {settings.CELERY_TASK_ALWAYS_EAGER}")
        if broker:
            out("A broker is set: a Celery WORKER must be running, or readings wait for ever.")
        else:
            out("No broker: each reading runs on a background thread of the web process.")
        out(f"OPENAI_API_KEY set: {'yes' if getattr(settings, 'OPENAI_API_KEY', '') else 'NO'}")
        out(f"AI timeout: {getattr(settings, 'SUPPLIER_INVOICE_AI_TIMEOUT', '?')} s (no automatic AI retries)")
        out(f"A reading counts as interrupted after: {services.READING_STALE_AFTER}")
        out("Gunicorn kills a request after 60 s (entrypoint.sh).")

        out("\n== Database")
        started = time.monotonic()
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
        out(f"Round trip: {(time.monotonic() - started) * 1000:.0f} ms ({connection.vendor})")

        out("\n== Invoices")
        now = timezone.now()
        for status, label in SupplierInvoice.Status.choices:
            out(f"{label}: {SupplierInvoice.objects.filter(status=status).count()}")
        stuck = SupplierInvoice.objects.filter(
            status__in=(SupplierInvoice.Status.READING, SupplierInvoice.Status.QUEUED),
            updated_at__lt=now - services.READING_STALE_AFTER,
        ).order_by("pk")
        for invoice in stuck:
            minutes = int((now - invoice.updated_at).total_seconds() // 60)
            out(f"  stuck: invoice {invoice.pk} ({invoice.get_status_display()} for {minutes} min, {invoice.read_attempts} tries)")
