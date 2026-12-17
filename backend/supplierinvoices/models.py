"""Supplier invoices and the VAT review: the tables.

READ THIS FIRST
---------------
A customer buys goods from a webshop or supplier and uploads the supplier's
invoice (a PDF) on one of their bookings. We want to know three things:

  1. What does the invoice say?            (the extraction: AI + the PDF's text)
  2. Do the numbers add up, and is it the right order?   (reconcile.py, checks.py)
  3. How much of the printed VAT may PayLessShopMore get back?   (rules.py,
     and ONLY an authorised person decides - see confirm_vat in services.py)

The tables:

    SupplierInvoice            ONE ROW PER SUPPLIER INVOICE (or credit note)
    SupplierInvoiceEvent       the audit log: who changed or confirmed what
    SupplierVatAdjustment      supplier credit notes / refunds that resolved VAT

The two numbers that must never be mixed up
-------------------------------------------
    total_vat                 "Btw op leveranciersfactuur": the VAT PRINTED on
                              the supplier's invoice. A fact read from the PDF.
    confirmed_recoverable     "Bevestigd terug te vragen btw": what a reviewer
                              approved. NULL until a person has decided; the
                              screens then say "Nog te beoordelen".

An invoice can show 21,00 printed VAT and still have no confirmed amount. The
first is never hidden or replaced while the second is waiting.

Money is stored in Decimal columns, never floats. Credit notes are stored with
NEGATIVE amounts (a credit note of 10,00 + 2,10 VAT is -10.00 / -2.10 / -12.10),
so adding up a column of invoices and credit notes just works.
"""

import os
import uuid

from django.conf import settings
from django.db import models
from django.utils import timezone


def invoice_file_path(instance, filename):
    """Where our own copy of the PDF is stored. Never public: only
    supplierinvoices.views serves it, after checking who is asking. The
    customer's own file name is never part of the path."""
    extension = os.path.splitext(filename or "")[1].lower()[:8] or ".pdf"
    return f"supplier-invoices/{timezone.localtime():%Y/%m}/{uuid.uuid4().hex}{extension}"


# A money column: up to 99,999,999,999.99 - far more than any invoice.
def money_field(**kwargs):
    return models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True, **kwargs)


class SupplierInvoice(models.Model):
    class Kind(models.TextChoices):
        INVOICE = "invoice", "Invoice"
        CREDIT_NOTE = "credit_note", "Credit note"

    class Status(models.TextChoices):
        # Received; nobody has read it yet.
        QUEUED = "queued", "Queued"
        READING = "reading", "Being read"
        # Read (or reading failed); a person has to check the fields.
        NEEDS_REVIEW = "needs_review", "Needs review"
        # A person checked the extraction and every flag is dealt with.
        REVIEWED = "reviewed", "Checked"
        # Reading failed. The PDF and the error are kept; staff can fill the
        # fields by hand or press "read again".
        FAILED = "failed", "Reading failed"

    class DuplicateStatus(models.TextChoices):
        NONE = "none", "Not a duplicate"
        # Looks like another invoice we already have. NOT counted in totals
        # until a person says otherwise, to avoid counting it twice.
        SUSPECTED = "suspected", "Possible duplicate"
        CONFIRMED = "confirmed", "Duplicate"
        # A person looked and said "this is a different invoice".
        CLEARED = "cleared", "Checked: not a duplicate"

    class Source(models.TextChoices):
        # The customer uploaded it on "My bookings".
        CUSTOMER_UPLOAD = "customer_upload", "Uploaded by the customer"
        # An administrator added a PDF that arrived by e-mail.
        EMAIL = "email", "Received by email"

    class Party(models.TextChoices):
        PAYLESSSHOPMORE = "paylessshopmore", "PayLessShopMore"
        CUSTOMER = "customer", "The customer"
        OTHER = "other", "Somebody else"
        UNKNOWN = "unknown", "Unknown"

    class Role(models.TextChoices):
        BUYER = "buyer", "Buyer (PayLessShopMore bought the goods)"
        FORWARDER = "freight_forwarder", "Freight forwarder only"
        UNCLEAR = "unclear", "Unclear"

    # ---- where it belongs -------------------------------------------------
    # The booking the customer picked when uploading. This is THE link; the
    # server checks the customer owns it before anything is created.
    # SET_NULL: an erased account or deleted booking must not erase the
    # financial record and its audit trail.
    booking = models.ForeignKey(
        "bookings.Booking", on_delete=models.SET_NULL, null=True, blank=True, related_name="supplier_invoices"
    )
    # The store row ("order") on that booking. Several invoices can share one.
    order = models.ForeignKey(
        "bookings.BookingOrder", on_delete=models.SET_NULL, null=True, blank=True, related_name="supplier_invoices"
    )
    customer = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="supplier_invoices"
    )
    # How it arrived: the customer's upload, and the Document Review job that
    # shows it in the review queue.
    attachment = models.OneToOneField(
        "bookings.BookingAttachment",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="supplier_invoice",
    )
    document_job = models.OneToOneField(
        "docreview.DocumentJob", on_delete=models.SET_NULL, null=True, blank=True, related_name="supplier_invoice"
    )

    # How it got here, and who added it. For "email" the administrator who
    # uploaded it; for a customer upload, the customer. `created_at` is when.
    source = models.CharField(max_length=20, choices=Source.choices, default=Source.CUSTOMER_UPLOAD, db_index=True)
    uploaded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    # Written by the administrator at upload. STAFF ONLY: no customer
    # serializer or view ever reads it.
    internal_note = models.CharField(max_length=500, blank=True)
    # The customer sees an invoice that staff uploaded ONLY after an
    # administrator chose "Zichtbaar voor klant". Off by default.
    # (A customer's own upload is always visible to that customer.)
    visible_to_customer = models.BooleanField(default=False)
    shared_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    shared_at = models.DateTimeField(null=True, blank=True)

    # ---- the PDF (our own private copy, so it survives the customer deleting theirs)
    file = models.FileField(upload_to=invoice_file_path)
    original_name = models.CharField(max_length=255, blank=True)
    # The REAL type, found from the file's own first bytes (never from its name):
    # application/pdf, image/png or image/jpeg.
    content_type = models.CharField(max_length=40, default="application/pdf")
    size_bytes = models.PositiveIntegerField(default=0)
    sha256 = models.CharField(max_length=64, db_index=True)
    page_count = models.PositiveIntegerField(default=0)
    # True when at least one page has no text layer, so it had to be OCR'd.
    is_scanned = models.BooleanField(default=False)
    # The text of each page as the PDF itself contains it: [{"page": 1, "text": "..."}].
    # Empty text = a scanned page. Used to double-check what the AI read.
    page_texts = models.JSONField(default=list, blank=True)
    # The whole document as transcribed by the AI (OCR included), for searching.
    text = models.TextField(blank=True)

    status = models.CharField(max_length=20, choices=Status.choices, default=Status.QUEUED, db_index=True)
    last_error = models.TextField(blank=True)
    read_attempts = models.PositiveIntegerField(default=0)

    # ---- what the invoice says (current values: AI first, then staff edits)
    kind = models.CharField(max_length=20, choices=Kind.choices, default=Kind.INVOICE)
    supplier_name = models.CharField(max_length=200, blank=True)
    supplier_vat_id = models.CharField(max_length=40, blank=True)
    buyer_name = models.CharField(max_length=200, blank=True)
    # Two DIFFERENT addresses: where the invoice is billed to, and where the goods go.
    # They are read and stored separately and one is never copied into the other.
    billing_address = models.TextField(blank=True, max_length=500)
    delivery_address = models.TextField(blank=True, max_length=500)
    invoice_number = models.CharField(max_length=100, blank=True)
    invoice_date = models.DateField(null=True, blank=True, db_index=True)
    order_reference = models.CharField(max_length=100, blank=True)
    currency = models.CharField(max_length=3, blank=True)
    # Signed: negative on a credit note.
    total_excl = money_field()  # total excluding VAT
    total_vat = money_field()  # "Btw op leveranciersfactuur"
    total_incl = money_field()  # total including VAT
    # Optional discount on the whole document, excluding VAT, as a positive
    # number to subtract (signed like the rest on a credit note).
    document_discount = money_field()
    # [{"description", "quantity", "unit_price", "discount", "net_amount",
    #   "vat_rate", "page"}]  - numbers are strings, "" = not printed.
    lines = models.JSONField(default=list, blank=True)
    # The VAT printed per rate: [{"rate": "21", "base": "100.00", "vat": "21.00", "page": 2}]
    vat_breakdown = models.JSONField(default=list, blank=True)
    # The page each amount was found on: {"total_excl": 2, "total_vat": 2, "total_incl": 2}
    amount_pages = models.JSONField(default=dict, blank=True)
    # Fields the reader said it could not read: ["invoice_date"]
    unreadable_fields = models.JSONField(default=list, blank=True)
    # The AI's first answer, exactly as it came back. Written once, never edited.
    original_extraction = models.JSONField(default=dict, blank=True)
    extraction_model = models.CharField(max_length=60, blank=True)

    # ---- checks -----------------------------------------------------------
    # The problems found by checks.py, recomputed after every change:
    # [{"code": "recon:vat_sum", "severity": "blocking", "field": "total_vat",
    #   "message": "...", "acknowledgeable": true}]
    flags = models.JSONField(default=list, blank=True)
    # Flags a person looked at and accepted: {"recon:vat_sum": {"by": "Ana", "at": "...", "note": "..."}}
    acknowledged = models.JSONField(default=dict, blank=True)
    duplicate_status = models.CharField(max_length=12, choices=DuplicateStatus.choices, default=DuplicateStatus.NONE)
    duplicate_of = models.ForeignKey(
        "self", on_delete=models.SET_NULL, null=True, blank=True, related_name="duplicates"
    )
    # For a credit note: the invoice it corrects (optional).
    credit_for = models.ForeignKey(
        "self", on_delete=models.SET_NULL, null=True, blank=True, related_name="credit_notes"
    )
    reviewed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    reviewed_at = models.DateTimeField(null=True, blank=True)

    # ---- "Btw-beoordeling": the assessment of who bought what ---------------
    # Start as guesses from the PDF (checks.derive_assessment) and can be
    # corrected by staff. `assessment_edited_by` says a person has taken over.
    addressed_to = models.CharField(max_length=20, choices=Party.choices, default=Party.UNKNOWN)
    purchaser = models.CharField(max_length=20, choices=Party.choices, default=Party.UNKNOWN)
    role = models.CharField(max_length=20, choices=Role.choices, default=Role.UNCLEAR)
    assessment_note = models.CharField(max_length=500, blank=True)
    assessment_edited_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    assessment_edited_at = models.DateTimeField(null=True, blank=True)
    # What the accountant-approved rules suggest (rules.suggest). Information
    # only: nothing is recovered, filed or confirmed because of it.
    # {"route": "manual_review" | "suggested", "amount": "21.00" | null,
    #  "reasons": [{"code", "message"}], "rules_version": "..."}
    suggestion = models.JSONField(default=dict, blank=True)

    # ---- "Bevestigd terug te vragen btw": the decision of an authorised person
    confirmed_recoverable = money_field()  # NULL = "Nog te beoordelen"
    confirmed_reason = models.TextField(blank=True)
    confirmed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    confirmed_at = models.DateTimeField(null=True, blank=True)
    # The documents that support the decision (customs / export papers ...).
    evidence_documents = models.ManyToManyField("accounts.PackageDocument", blank=True, related_name="+")
    # The VAT return period confirmed by accounting, e.g. "2026-Q4". Separate
    # from the invoice date: the quarterly spreadsheet view uses the invoice
    # date; the VAT report uses this.
    tax_period = models.CharField(max_length=7, blank=True)
    tax_period_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    tax_period_at = models.DateTimeField(null=True, blank=True)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at", "-id"]
        indexes = [
            models.Index(fields=["booking", "order"]),
            models.Index(fields=["invoice_date"]),
            # The overview filters: supplier, customer + date, and status + date.
            models.Index(fields=["supplier_name"], name="supinv_supplier_idx"),
            models.Index(fields=["customer", "invoice_date"], name="supinv_cust_date_idx"),
            models.Index(fields=["status", "invoice_date"], name="supinv_status_date_idx"),
        ]

    def __str__(self):
        return f"Supplier invoice {self.pk} ({self.invoice_number or 'no number'})"

    @property
    def counts_in_totals(self):
        """Is this row added into order and quarter totals?

        A suspected or confirmed duplicate is NOT: it would count the same
        money twice. Everything else is, also an invoice still waiting for a
        check (its numbers are shown, flagged as unchecked)."""
        return self.duplicate_status not in (self.DuplicateStatus.SUSPECTED, self.DuplicateStatus.CONFIRMED)

    @property
    def vat_confirmed(self):
        return self.confirmed_at is not None


class SupplierInvoiceEvent(models.Model):
    """The audit log. Append-only: rows are written, never changed or deleted
    by the application. `before` / `after` hold the old and new values."""

    class Action(models.TextChoices):
        RECEIVED = "received", "Received"
        READ_STARTED = "read_started", "Reading started"
        OVERWRITE_CONFIRMED = "overwrite_confirmed", "Replacing reviewed values confirmed"
        ASSIGNED = "assigned", "Assigned to a customer and booking"
        READ = "read", "Read by AI"
        READ_FAILED = "read_failed", "Reading failed"
        FIELD_EDITED = "field_edited", "Field edited"
        FLAG_ACKNOWLEDGED = "flag_acknowledged", "Flag accepted"
        REVIEWED = "reviewed", "Extraction checked"
        ORDER_LINKED = "order_linked", "Order changed"
        DUPLICATE_DECIDED = "duplicate_decided", "Duplicate decision"
        ASSESSMENT_EDITED = "assessment_edited", "VAT assessment edited"
        VAT_CONFIRMED = "vat_confirmed", "Recoverable VAT confirmed"
        VAT_WITHDRAWN = "vat_withdrawn", "VAT confirmation withdrawn"
        TAX_PERIOD_SET = "tax_period_set", "Tax period set"
        ADJUSTMENT_ADDED = "adjustment_added", "Credit note / refund recorded"
        CREDIT_LINKED = "credit_linked", "Credit note linked"
        SHARED = "shared", "Shown to the customer"
        UNSHARED = "unshared", "Hidden from the customer"

    invoice = models.ForeignKey(SupplierInvoice, on_delete=models.CASCADE, related_name="events")
    action = models.CharField(max_length=24, choices=Action.choices)
    # Null when the system did it (the automatic reading).
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    field = models.CharField(max_length=60, blank=True)
    before = models.JSONField(null=True, blank=True)
    after = models.JSONField(null=True, blank=True)
    reason = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["created_at", "id"]

    def __str__(self):
        return f"{self.get_action_display()} on supplier invoice {self.invoice_id}"

    def save(self, *args, **kwargs):
        if self.pk is not None:
            raise ValueError("Audit events are never changed.")
        super().save(*args, **kwargs)


class SupplierVatAdjustment(models.Model):
    """A supplier credit note or refund that resolves (part of) an invoice's VAT.

    `vat_amount` is the VAT that came back or was cancelled, as a POSITIVE
    number: 4,20 means "4,20 of this invoice's VAT is settled by this credit
    note / refund". The invoice screens show "already resolved" from these rows.
    """

    class Kind(models.TextChoices):
        CREDIT_NOTE = "credit_note", "Supplier credit note"
        REFUND = "refund", "Supplier refund"

    invoice = models.ForeignKey(SupplierInvoice, on_delete=models.CASCADE, related_name="adjustments")
    kind = models.CharField(max_length=12, choices=Kind.choices)
    vat_amount = models.DecimalField(max_digits=14, decimal_places=2)
    # When the adjustment is itself an uploaded credit note, that row.
    credit_note = models.ForeignKey(
        SupplierInvoice, on_delete=models.SET_NULL, null=True, blank=True, related_name="adjusts"
    )
    note = models.CharField(max_length=300, blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["created_at", "id"]

    def __str__(self):
        return f"{self.get_kind_display()} of {self.vat_amount} on supplier invoice {self.invoice_id}"
