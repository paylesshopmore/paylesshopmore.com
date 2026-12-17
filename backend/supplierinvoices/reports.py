"""Totals for the order view, the quarterly spreadsheet view and the VAT report.

READ THIS FIRST
---------------
The screens show ONE ROW PER SUPPLIER INVOICE. This module groups those rows
and adds them up - always with Decimal, always on the server, so the browser
never does money arithmetic.

Three ways to group (the `view` argument):

    "order"    by booking + store row ("order"), then by currency
    "quarter"  by the quarter of the INVOICE DATE (the spreadsheet-style view),
               then by currency
    "vat"      by the TAX PERIOD CONFIRMED BY ACCOUNTING (invoice.tax_period),
               then by currency. This is the one to use for VAT reporting: an
               invoice dated 28 September may belong to the Q4 return.

Groups are never mixed across currencies: 100 EUR + 100 USD is not 200.

What each group adds up (all signed, so a credit note subtracts):

    total_excl       total excluding VAT
    vat_charged      "Btw op leveranciersfactuur": the VAT printed on the invoices
    total_incl       total including VAT
    confirmed_recoverable   only invoices a reviewer confirmed. Invoices still
                     waiting are counted in `awaiting_review`, NOT as zero:
                     a missing decision is not a decision of 0.
    resolved_vat     VAT already settled by linked credit notes and refunds

Duplicates (suspected or confirmed) are left out of the sums and counted in
`excluded_duplicates`, so nothing is counted twice. An invoice whose numbers
are not read yet is counted in `incomplete`.
"""

from decimal import Decimal

from .models import SupplierInvoice

ZERO = Decimal("0.00")
NOT_YET_LABEL = "Nog te beoordelen"


def quarter_of(day):
    """date -> "2026-Q4"; None -> ""."""
    if day is None:
        return ""
    return f"{day.year}-Q{(day.month - 1) // 3 + 1}"


def money_text(value):
    return str(Decimal(value).quantize(Decimal("0.01")))


def resolved_vat(invoice, adjustments=None):
    rows = adjustments if adjustments is not None else invoice.adjustments.all()
    return sum((row.vat_amount for row in rows), ZERO)


def row(invoice):
    """One invoice as one row of a table."""
    order = invoice.order
    booking = invoice.booking
    confirmed = invoice.confirmed_recoverable
    return {
        "id": invoice.pk,
        "booking_id": invoice.booking_id,
        "shipping_number": booking.shipping_number if booking else "",
        "order_id": invoice.order_id,
        "shop_name": order.shop_name if order else "",
        "order_number": order.order_number if order else "",
        "customer": invoice.customer.get_full_name().strip() or invoice.customer.email if invoice.customer else "",
        "kind": invoice.kind,
        "supplier_name": invoice.supplier_name,
        "invoice_number": invoice.invoice_number,
        "invoice_date": invoice.invoice_date.isoformat() if invoice.invoice_date else None,
        "quarter": quarter_of(invoice.invoice_date),
        "year": invoice.invoice_date.year if invoice.invoice_date else None,
        "currency": invoice.currency,
        "total_excl": None if invoice.total_excl is None else str(invoice.total_excl),
        "vat_charged": None if invoice.total_vat is None else str(invoice.total_vat),
        "total_incl": None if invoice.total_incl is None else str(invoice.total_incl),
        "confirmed_recoverable": None if confirmed is None else str(confirmed),
        # The words the screens show while nobody has decided.
        "recoverable_label": NOT_YET_LABEL if confirmed is None else money_text(confirmed),
        "resolved_vat": money_text(resolved_vat(invoice)),
        "tax_period": invoice.tax_period,
        "status": invoice.status,
        "duplicate_status": invoice.duplicate_status,
        "counts_in_totals": invoice.counts_in_totals,
        # Where it came from and who added it (staff only: this row is never sent to a customer).
        "source": invoice.source,
        "source_label": invoice.get_source_display(),
        "original_name": invoice.original_name,
        "uploaded_by": _name(invoice.uploaded_by),
        "uploaded_at": invoice.created_at.isoformat(),
        "internal_note": invoice.internal_note,
        "visible_to_customer": invoice.visible_to_customer,
        "shared_by": _name(invoice.shared_by),
        "shared_at": invoice.shared_at.isoformat() if invoice.shared_at else None,
        "document_job_id": invoice.document_job_id,
    }


def _name(user):
    if user is None:
        return ""
    return user.get_full_name().strip() or user.email


def _empty_totals():
    return {
        "invoice_count": 0,
        "total_excl": ZERO,
        "vat_charged": ZERO,
        "total_incl": ZERO,
        "confirmed_recoverable": ZERO,
        "resolved_vat": ZERO,
        "awaiting_review": 0,
        "incomplete": 0,
        "excluded_duplicates": 0,
    }


def _add(totals, invoice, adjustments):
    if not invoice.counts_in_totals:
        totals["excluded_duplicates"] += 1
        return
    totals["invoice_count"] += 1
    for value in (invoice.total_excl, invoice.total_vat, invoice.total_incl):
        if value is None:
            totals["incomplete"] += 1
            break
    totals["total_excl"] += invoice.total_excl or ZERO
    totals["vat_charged"] += invoice.total_vat or ZERO
    totals["total_incl"] += invoice.total_incl or ZERO
    if invoice.confirmed_recoverable is None:
        totals["awaiting_review"] += 1
    else:
        totals["confirmed_recoverable"] += invoice.confirmed_recoverable
    totals["resolved_vat"] += resolved_vat(invoice, adjustments)


def _text(totals):
    return {name: (money_text(value) if isinstance(value, Decimal) else value) for name, value in totals.items()}


def overview_totals(queryset, include_unreviewed=False):
    """The totals of the overview: one set per currency, over ALL the invoices of the (already filtered) queryset.

    Rules, in this order, for each invoice:
      * a suspected or confirmed duplicate            -> left out ("duplicates")
      * not read (waiting, being read, reading failed) -> left out ("not_read")
      * not reviewed yet                               -> left out ("not_reviewed"), unless include_unreviewed
      * no currency                                    -> left out ("unknown_currency"): it cannot be added to any total
      * one of the three amounts missing               -> left out ("missing_amounts")
    A credit note is SUBTRACTED whatever sign was stored. Currencies are never added together
    or converted: EUR and USD get a line each. Everything is Decimal.
    """
    Status = SupplierInvoice.Status
    per_currency = {}
    excluded = {"duplicates": 0, "not_read": 0, "not_reviewed": 0, "unknown_currency": 0, "missing_amounts": 0}
    for invoice in queryset.prefetch_related(None).select_related(None):
        if not invoice.counts_in_totals:
            excluded["duplicates"] += 1
        elif invoice.status in (Status.QUEUED, Status.READING, Status.FAILED):
            excluded["not_read"] += 1
        elif invoice.status == Status.NEEDS_REVIEW and not include_unreviewed:
            excluded["not_reviewed"] += 1
        elif not invoice.currency:
            excluded["unknown_currency"] += 1
        elif None in (invoice.total_excl, invoice.total_vat, invoice.total_incl):
            excluded["missing_amounts"] += 1
        else:
            entry = per_currency.setdefault(
                invoice.currency,
                {"currency": invoice.currency, "invoice_count": 0, "credit_notes": 0, "total_excl": ZERO, "total_vat": ZERO, "total_incl": ZERO},
            )
            sign = -1 if invoice.kind == SupplierInvoice.Kind.CREDIT_NOTE else 1
            entry["invoice_count"] += 1
            entry["credit_notes"] += 1 if sign < 0 else 0
            for name in ("total_excl", "total_vat", "total_incl"):
                entry[name] += sign * abs(getattr(invoice, name))
    return {
        "totals": [
            {key: (money_text(value) if isinstance(value, Decimal) else value) for key, value in entry.items()}
            for _currency, entry in sorted(per_currency.items())
        ],
        "excluded": excluded,
        "excluded_count": sum(excluded.values()),
        "include_unreviewed": bool(include_unreviewed),
    }


def build(queryset, view, year=None):
    """The groups for one view. `queryset` is already filtered (and narrowed to
    what the caller may see). Returns {"view", "groups": [...], "grand_totals": {currency: totals}}."""
    invoices = list(queryset.select_related("booking", "order", "customer").prefetch_related("adjustments"))
    groups = {}
    grand = {}

    for invoice in invoices:
        if view == "order":
            key = (invoice.booking_id or 0, invoice.order_id or 0, invoice.currency or "?")
            label = (
                (invoice.booking.shipping_number or f"Booking {invoice.booking_id}")
                if invoice.booking
                else "No booking"
            )
            sub_label = invoice.order.shop_name if invoice.order else ""
            period = ""
        elif view == "quarter":
            period = quarter_of(invoice.invoice_date) or "Undated"
            key = (period, invoice.currency or "?")
            label, sub_label = period, ""
        elif view == "vat":
            period = invoice.tax_period or "Not set"
            key = (period, invoice.currency or "?")
            label, sub_label = period, ""
        else:
            raise ValueError("view must be order, quarter or vat")
        if (
            year
            and view in ("quarter", "vat")
            and period not in ("Undated", "Not set")
            and not period.startswith(f"{year}-")
        ):
            continue

        group = groups.setdefault(
            key,
            {
                "label": label,
                "sub_label": sub_label,
                "period": period,
                "currency": invoice.currency or "?",
                "booking_id": invoice.booking_id,
                "order_id": invoice.order_id,
                "totals": _empty_totals(),
                "invoices": [],
            },
        )
        group["invoices"].append(row(invoice))
        adjustments = list(invoice.adjustments.all())
        _add(group["totals"], invoice, adjustments)
        _add(grand.setdefault(invoice.currency or "?", _empty_totals()), invoice, adjustments)

    ordered = sorted(
        groups.values(), key=lambda g: (g["period"], g["label"], g["sub_label"], g["currency"]), reverse=view != "order"
    )
    for group in ordered:
        group["totals"] = _text(group["totals"])
    return {
        "view": view,
        "groups": ordered,
        "grand_totals": {currency: _text(totals) for currency, totals in sorted(grand.items())},
    }
