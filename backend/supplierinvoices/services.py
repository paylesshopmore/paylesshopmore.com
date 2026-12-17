"""Everything that CHANGES a supplier invoice. The views only call these.

READ THIS FIRST
---------------
Every function here:
  * re-loads the invoice with a row lock (`select_for_update`), so two people
    working at once cannot overwrite each other;
  * checks the rules again (never trusts what the browser says);
  * writes an audit event with who, what, and the value before and after
    (SupplierInvoiceEvent), in the same database transaction as the change.

The life of an invoice:

    create_from_attachment()   a customer uploaded a PDF on their booking
        -> a SupplierInvoice (status "queued") + a Document Review job
    read()                     the Celery task: read the PDF, fill the fields
        -> "needs_review"  (or "failed", the PDF and the error are kept)
    edit_fields(), acknowledge_flag(), set_order(), decide_duplicate() ...
        -> a person fixes or accepts what the checks flagged
    mark_reviewed()            "the extraction is correct"      -> "reviewed"
    confirm_vat()              an AUTHORISED person approves the recoverable
                               amount, with a reason and supporting documents

Errors: ReviewError = "you cannot do that, here is why" (HTTP 400),
NotAllowed = "you are not allowed" (HTTP 403).
"""

import hashlib
import logging
import re
import threading
import time
from datetime import timedelta
from decimal import Decimal

from django.conf import settings
from django.core.files.base import ContentFile
from django.db import OperationalError, connection, transaction
from django.db.models import Q
from django.utils import timezone

from docreview import ai
from docreview.models import DocumentJob, DocumentJobEvent

from . import checks, extraction, reconcile, rules
from .models import SupplierInvoice, SupplierInvoiceEvent, SupplierVatAdjustment

logger = logging.getLogger(__name__)

Action = SupplierInvoiceEvent.Action
Status = SupplierInvoice.Status

MAX_AUTOMATIC_ATTEMPTS = 3
# A "Being read" invoice that nobody has touched for this long was abandoned:
# its worker was restarted or crashed mid-reading (a deploy, a lost database
# connection). Reading is then allowed to start again, so an invoice can never
# be stuck for good. The AI call itself times out after 4 minutes.
READING_STALE_AFTER = timedelta(minutes=10)
TAX_PERIOD = re.compile(r"^\d{4}-Q[1-4]$")


class ReviewError(Exception):
    """An action that cannot be done, worded for the person who tried."""


class NeedsConfirmation(ReviewError):
    """The action would replace values a person already reviewed: ask first, then repeat it with confirmation."""


class NotAllowed(ReviewError):
    """The person may not do this."""


def person(user):
    if user is None:
        return ""
    return user.get_full_name().strip() or user.email


def record(invoice, action, actor=None, *, field="", before=None, after=None, reason=""):
    return SupplierInvoiceEvent.objects.create(
        invoice=invoice, action=action, actor=actor, field=field, before=before, after=after, reason=reason or ""
    )


def _lock_queryset():
    # of=("self",): lock the invoice row only. booking, order and customer are optional
    # (nullable) links, so they are joined with LEFT JOINs, and PostgreSQL refuses
    # "FOR UPDATE" on the nullable side of an outer join ("FOR UPDATE cannot be applied
    # to the nullable side of an outer join"). SQLite, which the tests use, has no row
    # locks and never complains - so this only ever failed on the real database.
    return SupplierInvoice.objects.select_for_update(of=("self",)).select_related("booking", "order", "customer")


def _lock(invoice_id):
    return _lock_queryset().get(pk=invoice_id)


def can_confirm_vat(user):
    """Who is an "authorised reviewer"? Admins only: they are the people who
    already decide what other accounts may do. There is no separate accountant
    role yet; if one is added, this is the single place to change."""
    return bool(user and user.is_authenticated and user.is_admin)


# ------------------------------------------------------------------- arriving


def create_from_attachment(attachment):
    """A customer uploaded a PDF invoice on a store row of their own booking.

    The caller (bookings.views.MyOrderDocumentView) has already verified that
    the booking belongs to the signed-in customer; this function re-checks it
    from the database rather than trusting that. Returns the SupplierInvoice
    (the same one if called twice for the same attachment).
    """
    existing = SupplierInvoice.objects.filter(attachment=attachment).first()
    if existing is not None:
        return existing
    booking = attachment.booking
    if attachment.order_id is not None and attachment.order.booking_id != booking.pk:
        raise ReviewError("The store row does not belong to this booking.")

    with attachment.file.open("rb") as handle:
        data = handle.read()
    return _create(
        booking,
        attachment.order,
        data,
        attachment.original_name,
        source=SupplierInvoice.Source.CUSTOMER_UPLOAD,
        attachment=attachment,
    )


def _customer_account(customer_id):
    """A customer account (never a staff or warehouse account), or ReviewError."""
    from django.contrib.auth import get_user_model

    customer = get_user_model().objects.filter(pk=customer_id, is_staff=False, is_warehouse=False).first()
    if customer is None:
        raise ReviewError("Choose a customer account.")
    return customer


def create_from_email(booking, user, uploaded, order=None, note="", customer=None):
    """An ADMIN adds a supplier invoice PDF that arrived by e-mail.

    The invoice goes on `booking` (the customer is the booking's own customer,
    never typed in), is read and checked exactly like a customer's upload, and
    shows up in Document review. It stays hidden from the customer until an
    administrator calls set_visibility(). Several invoices per booking are fine;
    a copy of one we already have is flagged as a possible duplicate and kept
    out of the totals until a person decides.
    """
    if not (user and user.is_authenticated and user.is_admin):
        raise NotAllowed("Only an administrator can add a supplier invoice.")
    if booking is not None:
        if booking.user_id is None:
            raise ReviewError("The booking has no customer account.")
        # The customer is the booking's own. A different one that was picked is a mistake, never a move.
        if customer is not None and customer.pk != booking.user_id:
            raise ReviewError("That booking does not belong to the selected customer.")
        customer = booking.user
    elif order is not None:
        raise ReviewError("A store can only be chosen together with a booking.")
    if order is not None and order.booking_id != booking.pk:
        raise ReviewError("That store does not belong to this booking.")
    data = uploaded.read()
    uploaded.seek(0)
    if not extraction.sniff(data):
        raise ReviewError("Only a PDF, JPG or PNG can be added as a supplier invoice.")
    if extraction.sniff(data) != "application/pdf":
        # A picture that cannot be opened is refused now, instead of becoming an invoice that can only fail.
        try:
            extraction.look_at_file(data)
        except ai.ExtractionError as problem:
            raise ReviewError(str(problem)) from None
    return _create(
        booking,
        order,
        data,
        uploaded.name or "invoice.pdf",
        source=SupplierInvoice.Source.EMAIL,
        uploaded_by=user,
        note=(note or "").strip()[:500],
        customer=customer,
    )


def exact_copies(data):
    """Invoices already stored with byte-for-byte the same file, for anybody (the office sees every
    customer). The upload form shows these BEFORE saving, so the person can stop. The same supplier
    and invoice number cannot be known before the reading: that is caught right after it
    (checks.find_duplicate), and the newer invoice is kept out of the totals until a person decides."""
    digest = hashlib.sha256(data).hexdigest()
    return list(
        SupplierInvoice.objects.filter(sha256=digest)
        .select_related("booking")
        .order_by("-created_at")[:10]
    )


def _create(booking, order, data, name, *, source, attachment=None, uploaded_by=None, note="", customer=None):
    """The one place a SupplierInvoice is born, whoever sent the PDF."""
    digest = hashlib.sha256(data).hexdigest()
    try:
        page_texts, page_count, content_type = extraction.look_at_file(data)
        error = ""
    except ai.ExtractionError as problem:
        page_texts, page_count, error = [], 0, str(problem)
        content_type = extraction.sniff(data) or "application/pdf"

    with transaction.atomic():
        invoice = SupplierInvoice(
            booking=booking,
            order=order,
            customer=customer if customer is not None else (booking.user if booking is not None else None),
            attachment=attachment,
            source=source,
            uploaded_by=uploaded_by,
            internal_note=note,
            original_name=name,
            content_type=content_type,
            size_bytes=len(data),
            sha256=digest,
            page_count=page_count,
            page_texts=page_texts,
            is_scanned=any(page["source"] == "none" for page in page_texts),
            status=Status.FAILED if error else Status.QUEUED,
            last_error=error,
        )
        invoice.file.save("invoice" + extraction.EXTENSIONS.get(content_type, ".pdf"), ContentFile(data), save=False)
        invoice.save()
        record(
            invoice,
            Action.RECEIVED,
            uploaded_by,
            after={
                "source": source,
                "booking": booking.pk if booking else None,
                "order": order.pk if order else None,
                "customer": invoice.customer_id,
            },
        )
        if error:
            record(invoice, Action.READ_FAILED, reason=error)
        invoice.document_job = _document_review_job(invoice, attachment, digest, uploaded_by)
        invoice.save(update_fields=["document_job"])
        refresh(invoice)
        if not error:
            transaction.on_commit(lambda: _enqueue(invoice.pk))
    return invoice


def _document_review_job(invoice, attachment, digest, uploaded_by=None):
    """The row that makes the invoice show up on the Document review page.

    It is created already "needs review" and is NOT sent through the general
    document reader (docreview.pipeline.process_job): the invoice has its own
    reader, and money is always checked by a person anyway. The page shows the
    invoice panel for this job."""
    if attachment is not None:
        key, source = f"booking_attachment:{attachment.pk}", DocumentJob.Source.BOOKING_ATTACHMENT
        summary = "Supplier invoice uploaded by the customer."
    else:
        key, source = f"supplier_invoice_email:{invoice.pk}", DocumentJob.Source.EMAIL
        summary = "Supplier invoice received by e-mail, added by an administrator."
    job, created = DocumentJob.objects.get_or_create(
        dedupe_key=key,
        defaults={
            "source": source,
            "status": DocumentJob.Status.NEEDS_REVIEW,
            "booking_attachment": attachment,
            "original_name": invoice.original_name,
            "content_type": invoice.content_type,
            "size_bytes": invoice.size_bytes,
            "sha256": digest,
            "uploaded_by": uploaded_by,
            "customer": invoice.customer,
            "booking_order": invoice.order,
            "extracted": {"document_type": "shop_invoice", "summary": summary},
            "review_reasons": [
                {"code": "supplier_invoice", "message": "Supplier invoice: check the extraction and the VAT review."}
            ],
        },
    )
    if created:
        DocumentJobEvent.objects.create(
            job=job,
            action=DocumentJobEvent.Action.CREATED,
            actor=uploaded_by,
            after={"source": job.source, "supplier_invoice": invoice.pk},
        )
    return job


def set_visibility(invoice_id, user, visible, reason=""):
    """ "Zichtbaar voor klant": an administrator shows (or hides again) the PDF
    on the customer's own booking. The customer only ever gets the PDF and a
    status word; never the notes, the amounts or the VAT review."""
    if not (user and user.is_authenticated and user.is_admin):
        raise NotAllowed("Only an administrator can share a supplier invoice with the customer.")
    with transaction.atomic():
        invoice = _lock(invoice_id)
        visible = bool(visible)
        if invoice.visible_to_customer == visible:
            return invoice
        if visible and invoice.customer_id is None:
            raise ReviewError("The booking has no customer account to share it with.")
        invoice.visible_to_customer = visible
        invoice.shared_by = user if visible else None
        invoice.shared_at = timezone.now() if visible else None
        invoice.save(update_fields=["visible_to_customer", "shared_by", "shared_at"])
        record(
            invoice,
            Action.SHARED if visible else Action.UNSHARED,
            user,
            field="visible_to_customer",
            before=not visible,
            after=visible,
            reason=reason,
        )
    return invoice


def _enqueue(invoice_id):
    _dispatch(invoice_id)


def _dispatch(invoice_id, actor_id=None):
    """Hand one invoice to the reader, without making anybody wait for it.

    With a Celery worker (CELERY_BROKER_URL set) this just queues it.

    WITHOUT one (the default on DigitalOcean: no broker, tasks run "eagerly"),
    .delay() would read the PDF INSIDE the web request. Reading takes the AI a
    minute or more, gunicorn kills a request after 60 seconds, and the invoice
    was left on "Being read" for ever, with the person looking at "That did not
    work". So the reading goes on a thread of its own and the request returns
    at once; the invoice panel looks again every few seconds and shows the
    result when it is there. Tests (and anything else outside a running site)
    keep reading inline, so they see the result straight away.
    """
    args = (invoice_id, actor_id) if actor_id else (invoice_id,)
    try:
        if getattr(settings, "TESTING", False):
            from .tasks import read_supplier_invoice

            read_supplier_invoice.delay(*args)
        else:
            # Always on a thread of its own, also when there IS a broker: talking to
            # an unreachable Redis can block for a long time, and the request that
            # pressed "Read again" must never wait for that.
            threading.Thread(
                target=_read_on_thread, args=args, name=f"supplier-invoice-{invoice_id}", daemon=True
            ).start()
    except Exception:  # noqa: BLE001 - it stays "queued" and the sweep below reports it
        logger.exception("Supplier invoice %s could not be queued.", invoice_id)


def _read_on_thread(*args):
    """The body of that thread: read the invoice, then give back its own database connection."""
    from .tasks import read_supplier_invoice

    try:
        if settings.CELERY_TASK_ALWAYS_EAGER:
            read_supplier_invoice.apply(args=args)  # no worker: read right here, on this thread
        else:
            read_supplier_invoice.apply_async(args=args, retry=False)  # a worker reads it
    except Exception:  # noqa: BLE001 - nobody is waiting for this; the log is the only place to say so
        logger.exception("Supplier invoice %s could not be read in the background.", args[0])
    finally:
        # A thread has a database connection of its own; leaving it open leaks one per reading.
        connection.close()


# -------------------------------------------------------------------- reading

# The columns the reader fills in (and "Read again" overwrites).
READ_FIELDS = (
    "kind",
    "supplier_name",
    "supplier_vat_id",
    "buyer_name",
    "billing_address",
    "delivery_address",
    "invoice_number",
    "invoice_date",
    "order_reference",
    "currency",
    "total_excl",
    "total_vat",
    "total_incl",
    "document_discount",
    "lines",
    "vat_breakdown",
    "amount_pages",
    "unreadable_fields",
)


def _snapshot(invoice):
    """The editable values as JSON-safe data (for the audit log)."""
    data = {}
    for name in READ_FIELDS:
        value = getattr(invoice, name)
        data[name] = str(value) if isinstance(value, Decimal) or hasattr(value, "isoformat") else value
    return data


def read(invoice_id, requested_by=None):
    """Read the PDF and fill in the fields. Returns "done", "retry" or "skipped".

    Claimed with a conditional UPDATE so two workers never read the same
    invoice at once. Every outcome is written to the history: "Reading
    started", then "Read by AI" or "Reading failed". Whatever goes wrong, at any
    step, the invoice ends on "Waiting to be read" (it will be tried again) or
    "Reading failed" - never on "Being read" for ever.

    An AUTOMATIC reading (nobody asked) never overwrites an invoice that has
    been read before: that invoice may have values staff corrected. Only a
    person pressing "Read again" replaces them (and the first reading stays
    in the history either way).
    """
    current = SupplierInvoice.objects.filter(pk=invoice_id).values("original_extraction").first()
    if current is None:
        return "skipped"
    if requested_by is None and current["original_extraction"]:
        logger.info("Supplier invoice %s was read before; an automatic reading will not replace it.", invoice_id)
        return "skipped"

    claimable = Q(status=Status.QUEUED) | Q(status=Status.READING, updated_at__lt=timezone.now() - READING_STALE_AFTER)
    # updated_at is set by hand: a queryset update() does not touch auto_now fields.
    claimed = SupplierInvoice.objects.filter(claimable, pk=invoice_id).update(
        status=Status.READING, updated_at=timezone.now()
    )
    if not claimed:
        return "skipped"
    invoice = SupplierInvoice.objects.select_related("booking", "order", "customer").get(pk=invoice_id)
    invoice.read_attempts += 1
    attempts = invoice.read_attempts
    record(invoice, Action.READ_STARTED, requested_by, reason=f"Attempt {attempts} of {MAX_AUTOMATIC_ATTEMPTS}")

    clock = time.monotonic()
    timings = {}
    try:
        with invoice.file.open("rb") as handle:
            data = handle.read()
        timings["file"] = time.monotonic() - clock
        page_texts, page_count, content_type = extraction.look_at_file(data)
        timings["pdf"] = time.monotonic() - clock - timings["file"]
        ai_started = time.monotonic()
        raw, info = extraction.read_invoice(data, page_texts, content_type)
        timings["ai"] = time.monotonic() - ai_started
        values = extraction.normalise(raw, page_count)
    except Exception as error:
        logger.warning("Supplier invoice %s failed after %s.", invoice_id, _timings_text(timings, clock))  # noqa: BLE001 - whatever went wrong, never leave it on "Being read"
        return _reading_failed(invoice, error, attempts)

    ocr_text = values.pop("ocr_text")
    values.pop("document_type")
    page_texts = extraction.merge_ocr(page_texts, ocr_text)

    try:
        with transaction.atomic():
            invoice = _lock(invoice_id)
            before = _snapshot(invoice) if invoice.original_extraction else None
            for name in READ_FIELDS:
                setattr(invoice, name, values[name])
            invoice.page_texts = page_texts
            invoice.page_count = page_count
            invoice.is_scanned = any(page["source"] != "layer" for page in page_texts)
            invoice.text = "\n\n".join(f"[page {p['page']}]\n{p['text']}" for p in page_texts if p["text"])[:200_000]
            if not invoice.original_extraction:
                # Written once and never changed: "what the AI first said".
                invoice.original_extraction = raw
            invoice.extraction_model = info["model"][:60]
            invoice.status = Status.NEEDS_REVIEW
            invoice.last_error = ""
            # The count is of tries in a row that failed: a reading that worked starts it again.
            invoice.read_attempts = 0
            invoice.reviewed_by, invoice.reviewed_at = None, None
            invoice.acknowledged = {}
            invoice.save()
            record(invoice, Action.READ, requested_by, before=before, after=raw)
            refresh(invoice)
            _sync_job(invoice)
    except Exception as error:  # noqa: BLE001 - saving went wrong: the transaction is rolled back, say so
        return _reading_failed(SupplierInvoice.objects.get(pk=invoice_id), error, attempts)
    # Only durations and the id: never a piece of the invoice.
    logger.info("Supplier invoice %s read: %s.", invoice_id, _timings_text(timings, clock))
    return "done"


def _timings_text(timings, started):
    parts = [f"{name} {seconds:.1f}s" for name, seconds in timings.items()]
    parts.append(f"total {time.monotonic() - started:.1f}s")
    return ", ".join(parts)


def note_failed_attempt(invoice_id, actor, reason):
    """Write a failed request to the history. Never raises: it runs while handling another error."""
    try:
        invoice = SupplierInvoice.objects.filter(pk=invoice_id).first()
        if invoice is not None:
            record(invoice, Action.READ_FAILED, actor, reason=reason)
    except Exception:  # noqa: BLE001 - the original error is already in the log
        logger.exception("The failed attempt on supplier invoice %s could not be written to the history.", invoice_id)


INTERRUPTED_READ_ERROR = (
    "The reading was interrupted (the server restarted or ran out of time). Press Read again."
)


def recover_interrupted():
    """Give up on readings whose process was killed. Returns how many.

    A killed process (gunicorn timeout, out of memory, a deploy) cannot run any
    exception handler, so its invoice would say "Being read" for ever. Anything
    still on "Being read" after READING_STALE_AFTER is set to "Reading failed"
    with a clear reason; "Read again" then works as usual. Nothing is read here
    and no value is touched. Called whenever the list or one invoice is opened.
    """
    cutoff = timezone.now() - READING_STALE_AFTER
    stuck = list(SupplierInvoice.objects.filter(status=Status.READING, updated_at__lt=cutoff).values_list("pk", flat=True))
    recovered = 0
    for pk in stuck:
        # Conditional, so a reading that finishes right now is not overwritten.
        changed = SupplierInvoice.objects.filter(pk=pk, status=Status.READING, updated_at__lt=cutoff).update(
            status=Status.FAILED, last_error=INTERRUPTED_READ_ERROR, updated_at=timezone.now()
        )
        if changed:
            record(SupplierInvoice.objects.get(pk=pk), Action.READ_FAILED, reason=INTERRUPTED_READ_ERROR)
            recovered += 1
    return recovered


# What staff see when the reason is not one of ours. The technical error goes to the server log only.
UNEXPECTED_READ_ERROR = "Unexpected problem while reading. Press Read again; if it keeps happening, ask a developer to check the server log."
UNREADABLE_FILE_ERROR = "The PDF file could not be opened from storage. Upload it again or ask a developer to check the file."


def _reading_failed(invoice, error, attempts):
    """Put the invoice back to "waiting" (to be tried again) or on "Reading failed". Returns "retry" or "done".

    The technical error is logged with its traceback; staff get a short,
    safe sentence (never a file path, a key or a piece of the invoice).
    """
    known = isinstance(error, ai.ExtractionError)
    unreadable_file = isinstance(error, OSError)
    if known:
        message = str(error)[:300]
    elif unreadable_file:
        message = UNREADABLE_FILE_ERROR
    else:
        message = UNEXPECTED_READ_ERROR
    if not known:
        logger.error(
            "Supplier invoice %s could not be read (%s).", invoice.pk, type(error).__name__, exc_info=error
        )
    retryable = (known and error.retryable) or not (known or unreadable_file)
    will_retry = retryable and attempts < MAX_AUTOMATIC_ATTEMPTS
    invoice.status = Status.QUEUED if will_retry else Status.FAILED
    invoice.last_error = message
    invoice.read_attempts = attempts
    invoice.save(update_fields=["status", "last_error", "read_attempts", "updated_at"])
    record(invoice, Action.READ_FAILED, reason=message)
    return "retry" if will_retry else "done"


def _sync_job(invoice):
    """Keep the Document review row in step: its text, summary and status."""
    job = invoice.document_job
    if job is None:
        return
    open_flags = len(checks.open_blockers(invoice))
    summary = (
        f"Supplier invoice {invoice.invoice_number or '(no number)'} from {invoice.supplier_name or 'unknown supplier'}"
    )
    job.text = invoice.text
    job.extracted = {"document_type": "shop_invoice", "summary": summary[:300]}
    job.review_reasons = (
        [{"code": "supplier_invoice", "message": f"{open_flags} point(s) to check on the supplier invoice."}]
        if invoice.status != Status.REVIEWED
        else []
    )
    if invoice.status == Status.REVIEWED:
        job.status = DocumentJob.Status.RESOLVED
    elif job.status == DocumentJob.Status.RESOLVED:
        job.status = DocumentJob.Status.NEEDS_REVIEW
    job.save(update_fields=["text", "extracted", "review_reasons", "status", "updated_at"])


def has_reviewed_values(invoice):
    """Did a person put their work into this invoice? A checked invoice, a corrected field or an accepted point.

    A fresh reading would replace those values, so it needs an explicit yes (and the old values stay in the history)."""
    return (
        invoice.status == Status.REVIEWED
        or bool(invoice.acknowledged)
        or invoice.events.filter(action=Action.FIELD_EDITED).exists()
    )


def request_read(invoice_id, actor, confirm_overwrite=False):
    """ "Read again": overwrite the fields with a fresh reading. Refused once VAT is confirmed.

    When a person has reviewed or corrected the values, nothing is replaced unless
    confirm_overwrite is True. The reviewed values are then kept in the history
    (the "Read by AI" event holds the values before and after), and the first AI
    reading is never touched."""
    with transaction.atomic():
        if connection.vendor == "postgresql":
            # Never wait for a stuck lock: answer "busy" instead of hanging the request.
            with connection.cursor() as cursor:
                cursor.execute("SET LOCAL lock_timeout = '5s'")
        try:
            invoice = _lock(invoice_id)
        except OperationalError as error:
            raise ReviewError("The invoice is busy. Try again in a moment.") from error
        if invoice.vat_confirmed:
            raise ReviewError("The recoverable VAT is already confirmed. Withdraw the confirmation first.")
        abandoned = (
            invoice.status in (Status.READING, Status.QUEUED)
            and invoice.updated_at < timezone.now() - READING_STALE_AFTER
        )
        if invoice.status in (Status.READING, Status.QUEUED) and not abandoned:
            raise ReviewError("The invoice is being read. Try again in a moment.")
        if has_reviewed_values(invoice):
            if not confirm_overwrite:
                raise NeedsConfirmation(
                    "A person has already checked or corrected this invoice. Reading again replaces those values "
                    "(they stay in the history). Confirm to continue."
                )
            record(invoice, Action.OVERWRITE_CONFIRMED, actor, reason="Reviewed values will be replaced by a new reading")
        invoice.status = Status.QUEUED
        # A reading somebody asked for starts with a fresh count of tries.
        invoice.read_attempts = 0
        invoice.save(update_fields=["status", "read_attempts", "updated_at"])
        transaction.on_commit(lambda: _enqueue_with_actor(invoice.pk, actor.pk))
    return SupplierInvoice.objects.get(pk=invoice_id)


def _enqueue_with_actor(invoice_id, actor_id):
    _dispatch(invoice_id, actor_id)


# ---------------------------------------------------------------- refreshing


def refresh(invoice):
    """Recompute everything that is derived: duplicates, the assessment guess,
    the flags and the suggestion. Saves. Called after every change."""
    # Duplicates: a person's decision (cleared / confirmed) is never undone by a re-check.
    if invoice.duplicate_status in (SupplierInvoice.DuplicateStatus.NONE, SupplierInvoice.DuplicateStatus.SUSPECTED):
        original, _reason = checks.find_duplicate(invoice)
        if original is not None:
            invoice.duplicate_status = SupplierInvoice.DuplicateStatus.SUSPECTED
            invoice.duplicate_of = original
        else:
            invoice.duplicate_status = SupplierInvoice.DuplicateStatus.NONE
            invoice.duplicate_of = None

    # The assessment is a guess until a person has edited it.
    if invoice.assessment_edited_at is None:
        invoice.addressed_to = checks.derive_addressee(invoice)
        if invoice.addressed_to == SupplierInvoice.Party.CUSTOMER:
            invoice.purchaser = SupplierInvoice.Party.CUSTOMER
        else:
            invoice.purchaser = SupplierInvoice.Party.UNKNOWN

    invoice.flags = checks.compute_flags(invoice)
    # Accepting a flag only lasts as long as the flag does.
    current = {item["code"] for item in invoice.flags}
    invoice.acknowledged = {code: info for code, info in (invoice.acknowledged or {}).items() if code in current}
    invoice.suggestion = rules.suggest(invoice)
    invoice.save()
    return invoice


# ---------------------------------------------------------------- the extraction

MONEY_FIELDS = ("total_excl", "total_vat", "total_incl", "document_discount")
TEXT_FIELDS = {
    "supplier_name": 200,
    "supplier_vat_id": 40,
    "buyer_name": 200,
    "billing_address": 500,
    "delivery_address": 500,
    "invoice_number": 100,
    "order_reference": 100,
}
# Changing any of these changes the money, so it is not allowed once VAT is confirmed.
CURRENCY_SYMBOLS = {"€": "EUR", "$": "USD", "US$": "USD", "£": "GBP"}
MONEY_AFFECTING = (*MONEY_FIELDS, "lines", "vat_breakdown", "kind", "currency")
EDITABLE = (*TEXT_FIELDS, *MONEY_FIELDS, "invoice_date", "currency", "kind", "lines", "vat_breakdown", "amount_pages")


def _clean_value(name, value, invoice):
    """One edited value, checked and converted. Raises ReviewError."""
    if name in TEXT_FIELDS:
        text = value.strip() if isinstance(value, str) else ""
        if name == "supplier_vat_id":
            text = re.sub(r"[\s.\-]", "", text).upper()
        return text[: TEXT_FIELDS[name]]
    if name in MONEY_FIELDS:
        if value in (None, ""):
            return None
        number = reconcile.parse_amount(value)
        if number is None:
            raise ReviewError(f"{name}: this is not an amount.")
        return reconcile.money(number)
    if name == "invoice_date":
        if value in (None, ""):
            return None
        from datetime import date

        try:
            return date.fromisoformat(str(value))
        except ValueError:
            raise ReviewError("invoice_date: use the form YYYY-MM-DD.") from None
    if name == "currency":
        text = (value or "").strip().upper() if isinstance(value, str) else ""
        # A person may type the symbol: it is turned into its code. Anything unclear stays refused below.
        text = CURRENCY_SYMBOLS.get(text, text)
        if text and not re.fullmatch(r"[A-Z]{3}", text):
            raise ReviewError("currency: use a three-letter code such as EUR.")
        return text
    if name == "kind":
        if value not in SupplierInvoice.Kind.values:
            raise ReviewError("kind: invoice or credit_note.")
        return value
    if name == "lines":
        if not isinstance(value, list):
            raise ReviewError("lines: send a list.")
        return extraction.clean_lines(value, invoice.page_count)
    if name == "vat_breakdown":
        if not isinstance(value, list):
            raise ReviewError("vat_breakdown: send a list.")
        return extraction.clean_breakdown(value, invoice.page_count)
    if name == "amount_pages":
        if not isinstance(value, dict):
            raise ReviewError("amount_pages: send an object.")
        pages = {}
        for key in ("total_excl", "total_vat", "total_incl"):
            if value.get(key) not in (None, "", 0):
                try:
                    page = int(value[key])
                except (TypeError, ValueError):
                    raise ReviewError(f"amount_pages.{key}: a page number.") from None
                if not 1 <= page <= max(invoice.page_count, 1):
                    raise ReviewError(f"amount_pages.{key}: the PDF has {invoice.page_count} page(s).")
                pages[key] = page
        return pages
    raise ReviewError(f"{name} cannot be edited.")


def _json(value):
    return str(value) if isinstance(value, Decimal) or hasattr(value, "isoformat") else value


def edit_fields(invoice_id, actor, changes, reason=""):
    """Staff corrects the extracted values. Every changed field is logged
    with its old and new value and who changed it."""
    unknown = [name for name in changes if name not in EDITABLE]
    if unknown:
        raise ReviewError(f"These fields cannot be edited: {', '.join(sorted(unknown))}.")
    with transaction.atomic():
        invoice = _lock(invoice_id)
        if invoice.status in (Status.QUEUED, Status.READING):
            raise ReviewError("The invoice is still being read.")
        if invoice.vat_confirmed and any(name in MONEY_AFFECTING for name in changes):
            raise ReviewError(
                "The recoverable VAT is already confirmed. Withdraw the confirmation before changing amounts."
            )
        unreadable = set(invoice.unreadable_fields or [])
        changed = 0
        for name, value in changes.items():
            new = _clean_value(name, value, invoice)
            old = getattr(invoice, name)
            if new == old:
                continue
            setattr(invoice, name, new)
            record(invoice, Action.FIELD_EDITED, actor, field=name, before=_json(old), after=_json(new), reason=reason)
            changed += 1
            # A person has now supplied the value: it is no longer "unreadable".
            unreadable.discard(name)
            if name == "kind":
                unreadable.discard("document_type")
        invoice.unreadable_fields = sorted(unreadable)
        if changed and invoice.status == Status.REVIEWED:
            invoice.status = Status.NEEDS_REVIEW
            invoice.reviewed_by, invoice.reviewed_at = None, None
        refresh(invoice)
        _sync_job(invoice)
    return invoice


def acknowledge_flag(invoice_id, actor, code, note):
    """ "I looked at this and it is how the PDF really is": accept a flag."""
    note = (note or "").strip()
    if not note:
        raise ReviewError("Write a short note saying why this is accepted.")
    with transaction.atomic():
        invoice = _lock(invoice_id)
        found = next((item for item in invoice.flags if item["code"] == code), None)
        if found is None:
            raise ReviewError("That flag no longer exists.")
        if not found["acknowledgeable"]:
            raise ReviewError("This has to be fixed in the fields, it cannot just be accepted.")
        invoice.acknowledged = {
            **(invoice.acknowledged or {}),
            code: {"by": person(actor), "at": timezone.now().isoformat(), "note": note[:500]},
        }
        invoice.save(update_fields=["acknowledged", "updated_at"])
        record(invoice, Action.FLAG_ACKNOWLEDGED, actor, field=code, reason=note)
        _sync_job(invoice)
    return invoice


def mark_reviewed(invoice_id, actor):
    """ "The extraction is right." Needs every blocking flag fixed or accepted."""
    with transaction.atomic():
        invoice = _lock(invoice_id)
        if invoice.status in (Status.QUEUED, Status.READING):
            raise ReviewError("The invoice is still being read.")
        if invoice.status == Status.FAILED or not invoice.original_extraction:
            # Nothing was read, so there is no extraction to call correct (and no "not found" list to judge it by).
            raise ReviewError("The reading failed, so there is no extraction to confirm. Press Read again.")
        blockers = checks.open_blockers(invoice)
        if blockers:
            raise ReviewError(f"{len(blockers)} point(s) still need attention: {blockers[0]['message']}")
        invoice.status = Status.REVIEWED
        invoice.reviewed_by, invoice.reviewed_at = actor, timezone.now()
        invoice.save(update_fields=["status", "reviewed_by", "reviewed_at", "updated_at"])
        record(invoice, Action.REVIEWED, actor)
        _sync_job(invoice)
    return invoice


# ---------------------------------------------------------------- booking links


def assign(invoice_id, actor, *, customer_id=None, booking_id=None, order_id=None, reason=""):
    """An administrator puts an invoice on a customer's booking, moves it to another, or makes it unassigned.

    The server checks that the booking belongs to the customer; a store must belong to the booking.
    Nothing a customer uploaded can move to another customer. Every change is written to the history
    with where it was and where it went. A moved invoice is hidden from its customer again."""
    from bookings.models import Booking

    if not (actor and actor.is_authenticated and actor.is_admin):
        raise NotAllowed("Only an administrator can assign a supplier invoice.")
    with transaction.atomic():
        invoice = _lock(invoice_id)
        if invoice.vat_confirmed:
            raise ReviewError("The recoverable VAT is already confirmed. Withdraw the confirmation first.")
        booking = order = customer = None
        if booking_id not in (None, ""):
            booking = Booking.objects.select_related("user").filter(pk=booking_id).first()
            if booking is None:
                raise ReviewError("That booking does not exist.")
            if booking.user_id is None:
                raise ReviewError("The booking has no customer account.")
            if customer_id not in (None, "") and int(customer_id) != booking.user_id:
                raise ReviewError("That booking does not belong to the selected customer.")
            customer = booking.user
        elif customer_id not in (None, ""):
            customer = _customer_account(customer_id)
        if order_id not in (None, ""):
            if booking is None:
                raise ReviewError("A store can only be chosen together with a booking.")
            order = booking.orders.filter(pk=order_id).first()
            if order is None:
                raise ReviewError("That store is not on this booking.")
        customer_id_now = customer.pk if customer else None
        if invoice.source == SupplierInvoice.Source.CUSTOMER_UPLOAD and customer_id_now != invoice.customer_id:
            raise ReviewError("An invoice a customer uploaded cannot be moved to another customer or made unassigned.")
        before = {"customer": invoice.customer_id, "booking": invoice.booking_id, "order": invoice.order_id}
        after = {"customer": customer_id_now, "booking": booking.pk if booking else None, "order": order.pk if order else None}
        if before == after:
            return invoice
        if customer_id_now != invoice.customer_id:
            invoice.visible_to_customer = False
            invoice.shared_by, invoice.shared_at = None, None
        invoice.customer, invoice.booking, invoice.order = customer, booking, order
        invoice.save()
        record(invoice, Action.ASSIGNED, actor, field="booking", before=before, after=after, reason=(reason or "").strip()[:300])
        refresh(invoice)
        _sync_job(invoice)
    return invoice


def set_order(invoice_id, actor, order_id, reason=""):
    """Move the invoice to another store row of THE SAME booking (never to another booking)."""
    with transaction.atomic():
        invoice = _lock(invoice_id)
        if invoice.booking is None:
            raise ReviewError("The invoice has no booking.")
        order = None
        if order_id not in (None, ""):
            order = invoice.booking.orders.filter(pk=order_id).first()
            if order is None:
                raise ReviewError("That store is not on this booking.")
        before = invoice.order_id
        invoice.order = order
        record(
            invoice,
            Action.ORDER_LINKED,
            actor,
            field="order",
            before=before,
            after=order.pk if order else None,
            reason=reason,
        )
        refresh(invoice)
    return invoice


def decide_duplicate(invoice_id, actor, decision, reason=""):
    """A person decides about a suspected duplicate: "duplicate" or "not_duplicate"."""
    if decision not in ("duplicate", "not_duplicate"):
        raise ReviewError("Choose duplicate or not_duplicate.")
    if not (reason or "").strip():
        raise ReviewError("Write a short reason.")
    with transaction.atomic():
        invoice = _lock(invoice_id)
        if invoice.vat_confirmed and decision == "duplicate":
            raise ReviewError("The recoverable VAT is already confirmed. Withdraw the confirmation first.")
        before = invoice.duplicate_status
        invoice.duplicate_status = (
            SupplierInvoice.DuplicateStatus.CONFIRMED
            if decision == "duplicate"
            else SupplierInvoice.DuplicateStatus.CLEARED
        )
        record(
            invoice,
            Action.DUPLICATE_DECIDED,
            actor,
            field="duplicate_status",
            before=before,
            after=invoice.duplicate_status,
            reason=reason,
        )
        refresh(invoice)
    return invoice


def link_credit_note(invoice_id, actor, original_id):
    """Say which invoice a credit note corrects (or clear it with None)."""
    with transaction.atomic():
        credit = _lock(invoice_id)
        if credit.kind != SupplierInvoice.Kind.CREDIT_NOTE:
            raise ReviewError("Only a credit note can be linked to an invoice.")
        original = None
        if original_id not in (None, ""):
            original = SupplierInvoice.objects.filter(pk=original_id).first()
            if original is None or original.kind != SupplierInvoice.Kind.INVOICE:
                raise ReviewError("Choose an invoice.")
            if original.customer_id != credit.customer_id:
                raise ReviewError("The invoice belongs to another customer.")
        before = credit.credit_for_id
        credit.credit_for = original
        record(
            credit,
            Action.CREDIT_LINKED,
            actor,
            field="credit_for",
            before=before,
            after=original.pk if original else None,
        )
        refresh(credit)
    return credit


# ------------------------------------------------------------ the VAT assessment


def edit_assessment(invoice_id, actor, changes, note=None):
    """Correct who the invoice is addressed to, who bought the goods, and the role."""
    allowed = {
        "addressed_to": SupplierInvoice.Party.values,
        "purchaser": SupplierInvoice.Party.values,
        "role": SupplierInvoice.Role.values,
    }
    for name, value in changes.items():
        if name not in allowed:
            raise ReviewError(f"{name} cannot be edited.")
        if value not in allowed[name]:
            raise ReviewError(f"{name}: choose one of {', '.join(allowed[name])}.")
    with transaction.atomic():
        invoice = _lock(invoice_id)
        if invoice.vat_confirmed:
            raise ReviewError("The recoverable VAT is already confirmed. Withdraw the confirmation first.")
        for name, value in changes.items():
            old = getattr(invoice, name)
            if old != value:
                setattr(invoice, name, value)
                record(invoice, Action.ASSESSMENT_EDITED, actor, field=name, before=old, after=value)
        if note is not None and note != invoice.assessment_note:
            record(
                invoice,
                Action.ASSESSMENT_EDITED,
                actor,
                field="assessment_note",
                before=invoice.assessment_note,
                after=note[:500],
            )
            invoice.assessment_note = note[:500]
        invoice.assessment_edited_by, invoice.assessment_edited_at = actor, timezone.now()
        refresh(invoice)
    return invoice


def evidence_candidates(invoice):
    """The documents a reviewer may pick as supporting evidence: the customer's
    own documents (and the documents on the booking's shipment)."""
    from accounts.models import PackageDocument

    queryset = PackageDocument.objects.none()
    if invoice.customer_id:
        queryset = PackageDocument.objects.filter(customer_id=invoice.customer_id)
    package = invoice.booking.package if invoice.booking_id else None
    if package is not None:
        queryset = queryset | PackageDocument.objects.filter(package=package)
    return queryset.distinct().order_by("-created_at")[:100]


def confirm_vat(invoice_id, actor, amount, reason, evidence_ids, tax_period=None):
    """An authorised reviewer approves how much supplier VAT is recoverable.

    The ONLY place "Bevestigd terug te vragen btw" is written. Rules:
      * only an authorised reviewer (can_confirm_vat);
      * the extraction must be checked, with no unresolved blockers, and the
        invoice must not be a (suspected) duplicate;
      * 0 <= amount <= the VAT printed on the invoice (mirrored for a credit note);
      * a written reason, and at least one supporting document unless 0;
      * supporting documents must belong to the same customer or shipment.
    """
    if not can_confirm_vat(actor):
        raise NotAllowed("Only an authorised reviewer can confirm recoverable VAT.")
    if not (reason or "").strip():
        raise ReviewError("Write the reason for this decision.")
    parsed = reconcile.parse_amount(amount)
    if parsed is None:
        raise ReviewError("Enter the amount as a number, for example 21.00.")
    parsed = reconcile.money(parsed)

    with transaction.atomic():
        invoice = _lock(invoice_id)
        if invoice.status != Status.REVIEWED:
            raise ReviewError("Check the extraction first (the invoice must be marked as checked).")
        if checks.open_blockers(invoice):
            raise ReviewError("There are still unresolved points on the invoice.")
        if not invoice.counts_in_totals:
            raise ReviewError("This invoice is a possible duplicate and cannot be confirmed.")
        if invoice.total_vat is None:
            raise ReviewError("The invoice has no VAT amount.")

        printed = invoice.total_vat
        low, high = sorted((Decimal(0), printed))
        if not low <= parsed <= high:
            raise ReviewError(f"The amount must be between 0 and the VAT on the invoice ({printed}).")

        documents = []
        if evidence_ids:
            allowed = {document.pk: document for document in evidence_candidates(invoice)}
            for pk in evidence_ids:
                try:
                    documents.append(allowed[int(pk)])
                except (KeyError, TypeError, ValueError):
                    raise ReviewError("A supporting document does not belong to this customer or shipment.") from None
        if parsed != 0 and not documents:
            raise ReviewError("Choose at least one supporting document.")

        if tax_period not in (None, ""):
            if not TAX_PERIOD.match(str(tax_period)):
                raise ReviewError("The tax period looks like 2026-Q4.")

        before = {"amount": _json(invoice.confirmed_recoverable), "reason": invoice.confirmed_reason}
        # What the rules said at the moment of the decision, for the audit log.
        invoice.suggestion = rules.suggest(invoice)
        invoice.confirmed_recoverable = parsed
        invoice.confirmed_reason = reason.strip()[:2000]
        invoice.confirmed_by, invoice.confirmed_at = actor, timezone.now()
        invoice.save()
        invoice.evidence_documents.set(documents)
        if tax_period not in (None, ""):
            _write_tax_period(invoice, actor, str(tax_period))
        record(
            invoice,
            Action.VAT_CONFIRMED,
            actor,
            field="confirmed_recoverable",
            before=before,
            after={
                "amount": str(parsed),
                "supporting_documents": [document.pk for document in documents],
                "suggestion_route": (invoice.suggestion or {}).get("route"),
                "suggested_amount": (invoice.suggestion or {}).get("amount"),
                "rules_version": (invoice.suggestion or {}).get("rules_version"),
            },
            reason=reason,
        )
    return invoice


def withdraw_vat(invoice_id, actor, reason):
    """Take a confirmation back (back to "Nog te beoordelen"). Authorised reviewers only."""
    if not can_confirm_vat(actor):
        raise NotAllowed("Only an authorised reviewer can withdraw a VAT confirmation.")
    if not (reason or "").strip():
        raise ReviewError("Write the reason.")
    with transaction.atomic():
        invoice = _lock(invoice_id)
        if not invoice.vat_confirmed:
            raise ReviewError("Nothing is confirmed on this invoice.")
        before = {"amount": _json(invoice.confirmed_recoverable), "by": person(invoice.confirmed_by)}
        invoice.confirmed_recoverable = None
        invoice.confirmed_reason = ""
        invoice.confirmed_by, invoice.confirmed_at = None, None
        invoice.save()
        invoice.evidence_documents.clear()
        record(invoice, Action.VAT_WITHDRAWN, actor, field="confirmed_recoverable", before=before, reason=reason)
    return invoice


def _write_tax_period(invoice, actor, period):
    before = invoice.tax_period
    if before == period:
        return
    invoice.tax_period = period
    invoice.tax_period_by = actor if period else None
    invoice.tax_period_at = timezone.now() if period else None
    invoice.save(update_fields=["tax_period", "tax_period_by", "tax_period_at", "updated_at"])
    record(invoice, Action.TAX_PERIOD_SET, actor, field="tax_period", before=before, after=period)


def set_tax_period(invoice_id, actor, period):
    """Record the VAT return period confirmed by accounting ("2026-Q4"; "" clears it)."""
    if not can_confirm_vat(actor):
        raise NotAllowed("Only an authorised reviewer can set the tax period.")
    period = (period or "").strip()
    if period and not TAX_PERIOD.match(period):
        raise ReviewError("The tax period looks like 2026-Q4.")
    with transaction.atomic():
        invoice = _lock(invoice_id)
        _write_tax_period(invoice, actor, period)
    return invoice


# ------------------------------------------------- credit notes and refunds


def add_adjustment(invoice_id, actor, kind, vat_amount=None, credit_note_id=None, note=""):
    """Record a supplier credit note or refund that resolves part of the VAT.

    The total settled can never be more than the VAT printed on the invoice.
    With a credit note given, its own VAT is the default amount and the credit
    note is linked to this invoice.
    """
    if kind not in SupplierVatAdjustment.Kind.values:
        raise ReviewError("Choose credit_note or refund.")
    with transaction.atomic():
        invoice = _lock(invoice_id)
        credit = None
        if credit_note_id not in (None, ""):
            credit = SupplierInvoice.objects.filter(pk=credit_note_id).first()
            if credit is None or credit.kind != SupplierInvoice.Kind.CREDIT_NOTE:
                raise ReviewError("Choose a credit note.")
            if credit.customer_id != invoice.customer_id:
                raise ReviewError("The credit note belongs to another customer.")
            if credit.pk == invoice.pk:
                raise ReviewError("A credit note cannot correct itself.")
        if vat_amount in (None, ""):
            if credit is None or credit.total_vat is None:
                raise ReviewError("Enter the VAT amount.")
            amount = abs(credit.total_vat)
        else:
            amount = reconcile.parse_amount(vat_amount)
            if amount is None:
                raise ReviewError("Enter the VAT amount as a number.")
            amount = reconcile.money(abs(amount))
        if amount <= 0:
            raise ReviewError("The amount must be more than zero.")
        printed = abs(invoice.total_vat or Decimal(0))
        resolved = sum((row.vat_amount for row in invoice.adjustments.all()), Decimal(0))
        if resolved + amount > printed:
            raise ReviewError(f"That is more than the VAT on the invoice ({printed}); {resolved} is already resolved.")
        row = SupplierVatAdjustment.objects.create(
            invoice=invoice, kind=kind, vat_amount=amount, credit_note=credit, note=(note or "")[:300], created_by=actor
        )
        if credit is not None and credit.credit_for_id != invoice.pk:
            credit.credit_for = invoice
            credit.save(update_fields=["credit_for", "updated_at"])
            refresh(credit)
        record(
            invoice,
            Action.ADJUSTMENT_ADDED,
            actor,
            field=kind,
            after={"vat_amount": str(amount), "credit_note": credit.pk if credit else None},
            reason=note or "",
        )
    return row
