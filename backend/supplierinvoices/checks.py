"""Everything that can be wrong with a supplier invoice, as a list of flags.

READ THIS FIRST
---------------
`compute_flags(invoice)` looks at the invoice as it is stored right now and
returns the problems staff must look at. It is called again after every
change, so a flag disappears as soon as the cause is fixed.

A flag looks like:

    {"code": "recon:vat_sum", "severity": "blocking", "field": "total_vat",
     "message": "...", "acknowledgeable": True}

  severity "blocking"   the extraction cannot be marked "checked" (and VAT
                        cannot be confirmed) until it is fixed or, when
                        acknowledgeable, a person accepts it with a note
  severity "warning"    shown, but does not block
  severity "info"       shown only

Why "acknowledgeable": sometimes the SUPPLIER made the mistake (their VAT does
not add up). Staff cannot fix a number that is printed wrongly, but they can
say "I saw it, the PDF really says this". A missing or unreadable value is
never acknowledgeable: it has to be filled in.

The groups of flags:

  missing:<field> / unreadable:<field>   required values not found / not legible
  conflict:<field>                       an amount is not in the page's own text
  ocr:<field>                            an amount was read from a scan (info)
  recon:<problem>                        the maths (reconcile.py)
  order:*                                the PDF's order number vs the booking
  duplicate:suspected                    looks like an invoice we already have
  credit_note:unlinked / sign:*          credit note handling
  vat:*                                  hints for the VAT assessment
"""

import re
from datetime import timedelta

from django.utils import timezone

from . import extraction, reconcile
from .models import SupplierInvoice

BLOCKING_FIELDS = {
    "supplier_name": "supplier name",
    "invoice_number": "invoice number",
    "invoice_date": "invoice date",
    "currency": "currency",
    "total_excl": "total excluding VAT",
    "total_vat": "total VAT",
    "total_incl": "total including VAT",
}
WARNING_FIELDS = {
    "supplier_vat_id": "supplier VAT ID",
    "buyer_name": "buyer name",
    "billing_address": "billing address",
    "delivery_address": "delivery address",
    "order_reference": "order reference",
}


def flag(code, severity, field, message, acknowledgeable=False):
    return {
        "code": code,
        "severity": severity,
        "field": field,
        "message": message,
        "acknowledgeable": acknowledgeable,
    }


# ------------------------------------------------------------- order matching


def squash(value):
    """Letters and digits only, upper case: "#NL-1234 / 5" -> "NL12345"."""
    return re.sub(r"[^0-9A-Z]", "", (value or "").upper())


def same_order_number(a, b):
    """Do two order numbers mean the same order?

    Equal after squashing, or one ends with the other and the shorter one has
    at least 5 characters ("NL-123456" vs "123456"). Short numbers must match
    exactly, so order 12 never matches order 123.
    """
    a, b = squash(a), squash(b)
    if not a or not b:
        return False
    if a == b:
        return True
    short, long_ = sorted((a, b), key=len)
    return len(short) >= 5 and long_.endswith(short)


def order_flags(invoice):
    """Compare the order number printed on the PDF with the booking.

    The customer chose a store row when uploading (invoice.order). Three
    outcomes: it matches (nothing to say), it matches ANOTHER row of the same
    booking or contradicts the chosen one (blocking: staff must decide), or we
    simply cannot tell (info).
    """
    reference = invoice.order_reference
    if not reference:
        return [flag("order:no_reference", "warning", "order_reference", "The invoice shows no order reference.", True)]
    if invoice.booking_id is None:
        return []
    orders = list(invoice.booking.orders.all())
    chosen = invoice.order
    if chosen is not None and same_order_number(reference, chosen.order_number):
        return []
    others = [order for order in orders if (chosen is None or order.pk != chosen.pk)]
    for other in others:
        if same_order_number(reference, other.order_number):
            return [
                flag(
                    "order:different_order",
                    "blocking",
                    "order_reference",
                    f"The invoice refers to order {reference}, which is another store on this booking "
                    f"({other.shop_name}), not the one it was uploaded on.",
                    True,
                )
            ]
    if chosen is not None and chosen.order_number:
        return [
            flag(
                "order:different_order",
                "blocking",
                "order_reference",
                f"The invoice refers to order {reference}, but the order number on this booking is "
                f"{chosen.order_number}.",
                True,
            )
        ]
    return [
        flag(
            "order:unchecked",
            "info",
            "order_reference",
            f"The invoice refers to order {reference}. The booking has no order number to compare it with.",
        )
    ]


# ---------------------------------------------------------------- duplicates


def supplier_key(invoice):
    """Who sent it, for duplicate matching: the VAT ID when we have one,
    otherwise the supplier's name. Letters and digits only."""
    return squash(invoice.supplier_vat_id) or squash(invoice.supplier_name)


def find_duplicate(invoice):
    """The OLDER invoice this one probably repeats, with the reason, or (None, "").

    The newer of two matching invoices is the suspect: the first one in stays
    counted. Three tests, strongest first:

      1. exactly the same PDF file (same SHA-256)
      2. same supplier + same invoice number + same currency + same kind
      3. same supplier + same date + same total incl. VAT + same currency
         (a different number, but the same money on the same day)
    """
    others = SupplierInvoice.objects.exclude(pk=invoice.pk).filter(pk__lt=invoice.pk or 10**12)
    others = others.exclude(duplicate_status=SupplierInvoice.DuplicateStatus.CONFIRMED)
    if invoice.sha256:
        same_file = others.filter(sha256=invoice.sha256).order_by("pk").first()
        if same_file is not None:
            return same_file, "It is the same PDF file as an invoice we already have."
    key = supplier_key(invoice)
    if not key:
        return None, ""
    number = squash(invoice.invoice_number)
    for other in others.filter(kind=invoice.kind, currency=invoice.currency).order_by("pk"):
        if supplier_key(other) != key:
            continue
        if number and squash(other.invoice_number) == number:
            return other, "An invoice from the same supplier with the same number already exists."
        if (
            invoice.invoice_date is not None
            and other.invoice_date == invoice.invoice_date
            and invoice.total_incl is not None
            and other.total_incl == invoice.total_incl
        ):
            return other, "Same supplier, same date and same total as an invoice we already have."
    return None, ""


# --------------------------------------------------------------- the assessment


def _words(name):
    """Lower-case words of a name without company suffixes: "Jansen B.V." -> {"jansen"}."""
    cleaned = re.sub(r"[^\w\s]", " ", (name or "").casefold())
    return {w for w in cleaned.split() if w not in {"bv", "b", "v", "nv", "n", "vof", "de", "het", "the", "mr", "mrs"}}


def derive_addressee(invoice):
    """Who is the invoice addressed to? Returns "paylessshopmore", "customer",
    "other" or "unknown". A GUESS from the printed name, used until a person
    sets it."""
    buyer = invoice.buyer_name
    if not buyer.strip():
        return SupplierInvoice.Party.UNKNOWN
    from accounts.models import SiteSettings

    company = SiteSettings.load().company_name or "Pay Less Shop More"
    buyer_squash = squash(buyer)
    company_squash = squash(company)
    if (company_squash and company_squash in buyer_squash) or "PAYLESSHOPMORE" in buyer_squash:
        return SupplierInvoice.Party.PAYLESSSHOPMORE

    names = []
    if invoice.customer is not None:
        names.append(invoice.customer.get_full_name())
    if invoice.booking is not None:
        names.append(f"{invoice.booking.sender_first_name} {invoice.booking.sender_last_name}")
        names.append(f"{invoice.booking.recipient_first_name} {invoice.booking.recipient_last_name}")
    buyer_words = _words(buyer)
    for name in names:
        words = _words(name)
        if len(words) >= 2 and words <= buyer_words:
            return SupplierInvoice.Party.CUSTOMER
    return SupplierInvoice.Party.OTHER


# --------------------------------------------------------------------- the flags


def compute_flags(invoice):
    """The full, current list of flags for one invoice (see the module docstring)."""
    # Nothing is "missing" before the reading has finished: the fields are empty
    # because nobody has looked yet, and a failed reading says so itself
    # (last_error). Warnings about the invoice start once there is a reading.
    if invoice.status not in (invoice.Status.NEEDS_REVIEW, invoice.Status.REVIEWED):
        return []

    flags = []
    unreadable = set(invoice.unreadable_fields or [])

    # 1. Required values.
    for name, label in {**BLOCKING_FIELDS, **WARNING_FIELDS}.items():
        value = getattr(invoice, name)
        blocking = name in BLOCKING_FIELDS
        if name in unreadable:
            flags.append(
                flag(f"unreadable:{name}", "blocking", name, f"The {label} is on the invoice but could not be read.")
            )
        elif value in (None, ""):
            severity = "blocking" if blocking else "warning"
            flags.append(
                flag(f"missing:{name}", severity, name, f"The {label} was not found.", acknowledgeable=not blocking)
            )
    # A date that exists but cannot be right (years ago, or in the future) is for a person to look at.
    day = invoice.invoice_date
    if day is not None and (day.year < 2000 or day > timezone.localdate() + timedelta(days=1)):
        flags.append(
            flag("date:implausible", "blocking", "invoice_date", f"The invoice date {day.isoformat()} looks wrong. Check it in the document.", True)
        )
    if "document_type" in unreadable:
        flags.append(
            flag(
                "unreadable:document_type",
                "blocking",
                "kind",
                "This document does not look like an invoice or credit note. Check the PDF and set the type.",
            )
        )

    # 2. Amounts against the PDF's own text.
    amounts = {name: getattr(invoice, name) for name in ("total_excl", "total_vat", "total_incl")}
    for item in extraction.check_amounts_in_text(amounts, invoice.amount_pages, invoice.page_texts):
        if item["code"] == "conflict":
            flags.append(flag(f"conflict:{item['field']}", "blocking", item["field"], item["message"], True))
        elif item["code"] == "ocr_unverified":
            flags.append(flag(f"ocr:{item['field']}", "info", item["field"], item["message"]))
        else:
            flags.append(flag(f"nopage:{item['field']}", "info", item["field"], item["message"]))

    # 3. The maths.
    for problem in reconcile.reconcile(
        lines=invoice.lines,
        breakdown=invoice.vat_breakdown,
        total_excl=invoice.total_excl,
        total_vat=invoice.total_vat,
        total_incl=invoice.total_incl,
        document_discount=invoice.document_discount,
    ):
        message = f"{problem['message']} (expected {problem['expected']}, found {problem['actual']})"
        flags.append(flag(f"recon:{problem['code']}", "blocking", problem["field"], message, True))

    # 4. Credit notes and signs.
    is_credit = invoice.kind == SupplierInvoice.Kind.CREDIT_NOTE
    if is_credit and invoice.credit_for_id is None:
        flags.append(
            flag(
                "credit_note:unlinked",
                "warning",
                "credit_for",
                "This credit note is not linked to the invoice it corrects.",
                True,
            )
        )
    if invoice.total_incl is not None and invoice.total_incl != 0:
        if is_credit and invoice.total_incl > 0:
            flags.append(
                flag("sign:positive_credit_note", "blocking", "total_incl", "A credit note must be negative.", True)
            )
        if not is_credit and invoice.total_incl < 0:
            flags.append(
                flag(
                    "sign:negative_invoice",
                    "blocking",
                    "total_incl",
                    "An invoice with a negative total is probably a credit note.",
                    True,
                )
            )

    # 5. The order on the booking.
    flags.extend(order_flags(invoice))

    # 6. Duplicates.
    if invoice.duplicate_status == SupplierInvoice.DuplicateStatus.SUSPECTED:
        original = invoice.duplicate_of
        which = f"invoice {original.invoice_number or original.pk}" if original else "another invoice"
        flags.append(
            flag(
                "duplicate:suspected",
                "blocking",
                "invoice_number",
                f"Possible duplicate of {which}. It is not counted in the totals until a person decides.",
            )
        )
    elif invoice.duplicate_status == SupplierInvoice.DuplicateStatus.CONFIRMED:
        flags.append(flag("duplicate:confirmed", "info", "invoice_number", "Marked as a duplicate. Not counted."))

    # 7. VAT assessment hints (never blocking the extraction check).
    if invoice.addressed_to == SupplierInvoice.Party.CUSTOMER:
        flags.append(
            flag("vat:addressed_to_customer", "info", "addressed_to", "Addressed to the customer: manual VAT review.")
        )
    elif invoice.addressed_to == SupplierInvoice.Party.UNKNOWN:
        flags.append(
            flag("vat:addressee_unknown", "info", "addressed_to", "Who the invoice is addressed to is unclear.")
        )
    return flags


# The fields shown with a status: found, not found or needs review.
STATUS_FIELDS = (
    "supplier_name",
    "billing_address",
    "delivery_address",
    "invoice_date",
    "total_excl",
    "total_vat",
    "vat_rate",
    "total_incl",
    "currency",
)
# A flag on one of these belongs to the status of that field.
_FLAG_FIELDS = {"vat_rate": ("vat_breakdown", "lines", "vat_rate")}


def vat_rates(invoice):
    """The VAT rates on the invoice, from its own VAT summary (or its lines when it prints none). Never guessed."""
    rates = []
    for row in invoice.vat_breakdown or []:
        if row.get("rate") not in (None, "") and row["rate"] not in rates:
            rates.append(row["rate"])
    if not rates:
        for line in invoice.lines or []:
            if line.get("vat_rate") not in (None, "") and line["vat_rate"] not in rates:
                rates.append(line["vat_rate"])
    return rates


def field_statuses(invoice):
    """{field: {"status": "found" | "not_found" | "needs_review", "value": ...}} once a reading has finished.

    * not_found     the document did not say (the value is empty, never guessed or assumed)
    * needs_review  the reader was unsure, or a check on this field failed and nobody has accepted it.
                    The value that was read (if any) is still given.
    * found         a value, and nothing against it.
    A check is not the AI's own confidence: sums, VAT against the rate and the date are checked in code.
    """
    if invoice.status not in (invoice.Status.NEEDS_REVIEW, invoice.Status.REVIEWED):
        return {}
    unreadable = set(invoice.unreadable_fields or [])
    accepted = invoice.acknowledged or {}
    result = {}
    for name in STATUS_FIELDS:
        if name == "vat_rate":
            rates = vat_rates(invoice)
            value = ", ".join(rates) if rates else None
        else:
            value = getattr(invoice, name)
            value = None if value in ("", None) else (value.isoformat() if hasattr(value, "isoformat") else str(value))
        watched = _FLAG_FIELDS.get(name, (name,))
        doubtful = any(
            item["field"] in watched
            and not item["code"].startswith("missing:")
            and item["severity"] in ("blocking", "warning")
            and item["code"] not in accepted
            for item in invoice.flags or []
        )
        if name in unreadable or doubtful:
            status = "needs_review"
        elif value is None:
            status = "not_found"
        else:
            status = "found"
        result[name] = {"status": status, "value": value}
    return result


def open_blockers(invoice):
    """The blocking flags nobody has accepted yet. Empty = the extraction can be marked checked."""
    accepted = invoice.acknowledged or {}
    return [
        item
        for item in invoice.flags or []
        if item["severity"] == "blocking" and not (item["acknowledgeable"] and item["code"] in accepted)
    ]
