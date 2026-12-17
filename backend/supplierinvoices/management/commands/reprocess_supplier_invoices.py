"""Read again the supplier invoices that were never read because the reading got stuck.

    python manage.py reprocess_supplier_invoices              # only LISTS them (safe)
    python manage.py reprocess_supplier_invoices --apply      # reads them, one after the other
    python manage.py reprocess_supplier_invoices --apply --include-failed
    python manage.py reprocess_supplier_invoices --limit 3 --apply

WHICH INVOICES
Invoices that have NEVER been read successfully (no first AI reading saved) and
are sitting on "Waiting to be read" or "Being read" for longer than a reading may
take, or - with --include-failed - on "Reading failed". Nothing else:

  * an invoice that was read before may hold values staff corrected, so it is
    left alone (it is listed, and a person presses "Read again" on it);
  * an invoice whose recoverable VAT is confirmed is never touched.

HOW
Nothing is changed unless --apply is given. With it, each invoice is read here,
in this command's own process (not inside a web request, so no 60-second limit),
one at a time. Every reading writes "Reading started" and "Read by AI" or
"Reading failed" in the invoice's history, like any other reading. It calls the
AI, which costs a little per invoice, so --limit (default 20) caps a run.
"""

from django.core.management.base import BaseCommand
from django.db.models import Q
from django.utils import timezone

from supplierinvoices import services
from supplierinvoices.models import SupplierInvoice

Status = SupplierInvoice.Status


class Command(BaseCommand):
    help = "List (and with --apply, read) supplier invoices stuck on 'Being read'. See the file's docstring."

    def add_arguments(self, parser):
        parser.add_argument("--apply", action="store_true", help="Really read them. Without it, only lists.")
        parser.add_argument("--include-failed", action="store_true", help="Also retry invoices on 'Reading failed'.")
        parser.add_argument("--limit", type=int, default=20, help="At most this many invoices in one run (20).")

    def handle(self, *args, **options):
        cutoff = timezone.now() - services.READING_STALE_AFTER
        waiting = Q(status__in=[Status.QUEUED, Status.READING], updated_at__lt=cutoff)
        if options["include_failed"]:
            waiting |= Q(status=Status.FAILED)
        candidates = [
            invoice
            for invoice in SupplierInvoice.objects.filter(waiting).select_related("booking").order_by("pk")
            if not invoice.vat_confirmed
        ]
        never_read = [invoice for invoice in candidates if not invoice.original_extraction]
        read_before = [invoice for invoice in candidates if invoice.original_extraction]

        self.stdout.write(f"{len(never_read)} invoice(s) were never read and are stuck.")
        for invoice in never_read:
            self.stdout.write(self._line(invoice))
        if read_before:
            self.stdout.write(
                f"{len(read_before)} more were read before (staff may have edited them). "
                "They are left alone: press 'Read again' on them in the office."
            )
            for invoice in read_before:
                self.stdout.write(self._line(invoice))

        if not options["apply"]:
            self.stdout.write("Nothing was changed. Add --apply to read them.")
            return

        chosen = never_read[: max(options["limit"], 0)]
        for invoice in chosen:
            # Back to the start: a fresh count of tries, then the normal reading
            # (which writes its own history and never leaves it on 'Being read').
            SupplierInvoice.objects.filter(pk=invoice.pk).update(
                status=Status.QUEUED, read_attempts=0, updated_at=timezone.now()
            )
            outcome = services.read(invoice.pk)
            invoice.refresh_from_db()
            self.stdout.write(f"#{invoice.pk}: {outcome} -> {invoice.get_status_display()}")
        left = len(never_read) - len(chosen)
        if left:
            self.stdout.write(f"{left} more not done because of --limit. Run it again.")

    @staticmethod
    def _line(invoice):
        age = int((timezone.now() - invoice.updated_at).total_seconds() // 60)
        return f"  #{invoice.pk}  {invoice.get_status_display()}  booking {invoice.booking_id}  untouched for {age} min"
