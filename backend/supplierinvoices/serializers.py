"""What the screens receive. Everything here is read-only: changes go through
the actions in views.py -> services.py.

Two audiences, two shapes:

  staff     StaffInvoiceSerializer - every field, flags, the assessment, the audit log
  customer  customer_row()         - the file name, the store and a status word. NO amounts,
                                     no flags, no VAT: those are the office's work, not the customer's.
"""

from . import checks, reports, rules, services
from .models import SupplierInvoice

# What the customer is told, in plain words.
CUSTOMER_STATUS = {
    SupplierInvoice.Status.QUEUED: "received",
    SupplierInvoice.Status.READING: "received",
    SupplierInvoice.Status.NEEDS_REVIEW: "in_review",
    SupplierInvoice.Status.FAILED: "in_review",
    SupplierInvoice.Status.REVIEWED: "processed",
}


def customer_row(invoice):
    return {
        "id": invoice.pk,
        "attachment_id": invoice.attachment_id,
        "original_name": invoice.original_name,
        "order_id": invoice.order_id,
        "shop_name": invoice.order.shop_name if invoice.order else "",
        "status": CUSTOMER_STATUS[invoice.status],
        "submitted_at": invoice.created_at.isoformat(),
        # True for a PDF the office added and then shared (not one the customer sent).
        "added_by_office": invoice.source == invoice.Source.EMAIL,
        # Never: the internal note, the amounts, the VAT review, who uploaded it.
    }


def _event(event):
    return {
        "id": event.pk,
        "action": event.action,
        "action_display": event.get_action_display(),
        "actor": services.person(event.actor) if event.actor_id else "",
        "field": event.field,
        "before": event.before,
        "after": event.after,
        "reason": event.reason,
        "created_at": event.created_at.isoformat(),
    }


def staff_detail(invoice, user):
    """The whole invoice for the review panel."""
    data = reports.row(invoice)
    acknowledged = invoice.acknowledged or {}
    flags = [{**item, "accepted": acknowledged.get(item["code"])} for item in invoice.flags or []]
    adjustments = list(invoice.adjustments.select_related("created_by", "credit_note"))
    resolved = reports.resolved_vat(invoice, adjustments)
    data.update(
        {
            "status_display": invoice.get_status_display(),
            "kind_display": invoice.get_kind_display(),
            "duplicate_status_display": invoice.get_duplicate_status_display(),
            "duplicate_of": (
                {"id": invoice.duplicate_of_id, "invoice_number": invoice.duplicate_of.invoice_number}
                if invoice.duplicate_of_id
                else None
            ),
            "credit_for": invoice.credit_for_id,
            "supplier_vat_id": invoice.supplier_vat_id,
            "buyer_name": invoice.buyer_name,
            "billing_address": invoice.billing_address,
            "delivery_address": invoice.delivery_address,
            "content_type": invoice.content_type,
            "has_reviewed_values": services.has_reviewed_values(invoice),
            "field_status": checks.field_statuses(invoice),
            "vat_rates": checks.vat_rates(invoice),
            "order_reference": invoice.order_reference,
            "document_discount": None if invoice.document_discount is None else str(invoice.document_discount),
            "lines": invoice.lines,
            "vat_breakdown": invoice.vat_breakdown,
            "amount_pages": invoice.amount_pages,
            "unreadable_fields": invoice.unreadable_fields,
            "page_count": invoice.page_count,
            "is_scanned": invoice.is_scanned,
            "original_name": invoice.original_name,
            "file_url": f"/api/staff/supplier-invoices/{invoice.pk}/file/",
            "last_error": invoice.last_error,
            "extraction_model": invoice.extraction_model,
            # The AI's first answer, never edited, next to the current values.
            "original_extraction": invoice.original_extraction,
            "flags": flags,
            "open_blockers": len(checks.open_blockers(invoice)),
            "reviewed_by": services.person(invoice.reviewed_by),
            "reviewed_at": invoice.reviewed_at.isoformat() if invoice.reviewed_at else None,
            "assessment": rules.assessment(invoice),
            # Bevestigd terug te vragen btw, and the people and papers behind it.
            "confirmation": {
                "confirmed": invoice.vat_confirmed,
                "amount": None if invoice.confirmed_recoverable is None else str(invoice.confirmed_recoverable),
                "label": reports.NOT_YET_LABEL
                if invoice.confirmed_recoverable is None
                else reports.money_text(invoice.confirmed_recoverable),
                "reason": invoice.confirmed_reason,
                "by": services.person(invoice.confirmed_by),
                "at": invoice.confirmed_at.isoformat() if invoice.confirmed_at else None,
                "documents": [
                    {"id": document.pk, "name": document.original_name or f"Document {document.pk}"}
                    for document in invoice.evidence_documents.all()
                ],
                "tax_period_by": services.person(invoice.tax_period_by),
                "tax_period_at": invoice.tax_period_at.isoformat() if invoice.tax_period_at else None,
            },
            "adjustments": [
                {
                    "id": item.pk,
                    "kind": item.kind,
                    "kind_display": item.get_kind_display(),
                    "vat_amount": str(item.vat_amount),
                    "credit_note": item.credit_note_id,
                    "note": item.note,
                    "by": services.person(item.created_by),
                    "at": item.created_at.isoformat(),
                }
                for item in adjustments
            ],
            "resolved_vat": reports.money_text(resolved),
            "credit_notes": [
                {
                    "id": note.pk,
                    "invoice_number": note.invoice_number,
                    "total_vat": None if note.total_vat is None else str(note.total_vat),
                }
                for note in invoice.credit_notes.all()
            ],
            "events": [_event(event) for event in invoice.events.select_related("actor")],
            # What the screen offers in its drop-down lists. Only this customer's
            # own records, so nothing of another customer is ever offered.
            "booking_orders": [
                {"id": order.pk, "label": f"{order.shop_name} {order.order_number}".strip()}
                for order in (invoice.booking.orders.all() if invoice.booking_id else [])
            ],
            "related_invoices": [
                {
                    "id": other.pk,
                    "kind": other.kind,
                    "label": f"{other.invoice_number or other.pk} · {other.supplier_name}".strip(" ·"),
                }
                for other in SupplierInvoice.objects.filter(customer_id=invoice.customer_id)
                .exclude(pk=invoice.pk)
                .order_by("-created_at")[:50]
            ]
            if invoice.customer_id
            else [],
            "can_confirm_vat": services.can_confirm_vat(user),
            "customer_id": invoice.customer_id,
        }
    )
    return data
