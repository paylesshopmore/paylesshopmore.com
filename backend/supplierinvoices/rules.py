"""The VAT assessment: what we know, and what the approved rules suggest.

READ THIS FIRST
---------------
This module answers "may PayLessShopMore get the VAT on this supplier invoice
back?" with FACTS and a SUGGESTION - never with a decision.

    assessment(invoice)   everything the admin screen shows in "Btw-beoordeling"
    suggest(invoice)      the suggested amount (or why a person must decide)

Who decides what
----------------
* The AI reads the invoice (extraction.py) and may explain it. It never calls
  anything in this file.
* The RULES are the accountant's, supplied in settings.SUPPLIER_VAT_RULES.
  They ship switched off ("approved": False). While off, every invoice is
  routed to manual review and the suggested amount is empty. Nobody should
  edit tax logic in this file; edit the approved settings.
* The DECISION is made by an authorised reviewer in services.confirm_vat.
  Nothing here writes "confirmed" and nothing here files anything.

Three kinds of VAT are kept apart on purpose (the screen shows all three):

    supplier VAT          the VAT on THIS invoice (what this module assesses)
    freight invoice VAT   the VAT on OUR invoice to the customer for the
                          freight - assessed separately, never added here
    destination taxes     import duties/VAT due at the destination - assessed
                          separately, never added here

A suggestion is only made when EVERY condition holds. If any is missing or
unclear the route is "manual_review" and the reasons say why.
"""

from django.conf import settings

from accounts.models import Package, PackageDocument
from bookings.models import Booking

from .models import SupplierInvoice

# Package statuses that mean "the goods have left" (accounts.models.Package.Status).
LEFT_STATUSES = (Package.Status.IN_TRANSIT, Package.Status.ARRIVED, Package.Status.DELIVERED)


def rules():
    """The accountant's rule set as configured (see settings.SUPPLIER_VAT_RULES)."""
    return dict(getattr(settings, "SUPPLIER_VAT_RULES", {}) or {})


def booking_facts(booking):
    """What the booking tells us: destination, freight and whether it left.

    sea_status:
        "not_sea"     the booking is not sea freight
        "shipped"     sea freight, and the goods have left
        "not_shipped" sea freight, not left yet
        "unknown"     no booking
    """
    if booking is None:
        return {"destination": "", "destination_label": "", "freight": "", "freight_label": "", "sea_status": "unknown"}
    package = booking.package
    left = booking.status == Booking.Status.SHIPPED or (package is not None and package.status in LEFT_STATUSES)
    if booking.freight != Booking.Freight.SEA:
        sea = "not_sea"
    else:
        sea = "shipped" if left else "not_shipped"
    destination = booking.destination
    label = booking.destination_other if destination == Booking.Destination.OTHER else booking.get_destination_display()
    return {
        "destination": destination,
        "destination_label": label or booking.get_destination_display(),
        "freight": booking.freight,
        "freight_label": booking.get_freight_display(),
        "sea_status": sea,
        "booking_status": booking.status,
        "booking_status_label": booking.get_status_display(),
    }


def export_evidence(invoice):
    """The export (customs) documents linked to this case.

    Two places count: customs forms filed on the booking's shipment
    (PackageDocument kind "customs"), and documents a reviewer explicitly
    linked to this invoice. Returns {"status": "present"|"missing", "documents": [...]}.
    """
    documents = {}
    booking = invoice.booking
    package = booking.package if booking is not None else None
    if package is not None:
        for document in package.documents.filter(kind=PackageDocument.Kind.CUSTOMS):
            documents[document.pk] = document
    if invoice.pk:
        for document in invoice.evidence_documents.all():
            documents[document.pk] = document
    listed = [
        {"id": d.pk, "name": d.original_name or f"Document {d.pk}", "kind": d.kind, "kind_label": d.get_kind_display()}
        for d in documents.values()
    ]
    return {"status": "present" if listed else "missing", "documents": listed}


def suggest(invoice):
    """The suggested recoverable amount, or the reasons it goes to manual review.

    Returns {"route": "suggested" | "manual_review", "amount": "21.00" | None,
             "reasons": [{"code", "message"}], "rules_version": "..."}.
    """
    config = rules()
    reasons = []

    def need(code, message):
        reasons.append({"code": code, "message": message})

    if not config.get("approved"):
        need(
            "rules_not_approved",
            "The accountant has not approved the VAT rules yet, so every case is reviewed by hand.",
        )

    # The facts the rules need.
    if invoice.addressed_to == SupplierInvoice.Party.CUSTOMER:
        need("addressed_to_customer", "The invoice is addressed to the customer.")
    elif invoice.addressed_to != SupplierInvoice.Party.PAYLESSSHOPMORE:
        need("addressee_unclear", "It is not clear who the invoice is addressed to.")
    if invoice.purchaser == SupplierInvoice.Party.CUSTOMER:
        need("purchaser_customer", "The customer bought the goods.")
    elif invoice.purchaser != SupplierInvoice.Party.PAYLESSSHOPMORE:
        need("purchaser_unclear", "It is not clear who bought the goods.")
    if invoice.role == SupplierInvoice.Role.UNCLEAR:
        need("role_unclear", "It is not clear whether PayLessShopMore acted as buyer or as freight forwarder.")
    elif invoice.role not in config.get("eligible_roles", []):
        need("role_not_covered", "The approved rules do not cover this role.")

    facts = booking_facts(invoice.booking)
    if invoice.booking is None:
        need("no_booking", "The invoice is not linked to a booking any more.")
    else:
        if facts["destination"] not in config.get("eligible_destinations", []):
            need(
                "destination_not_covered",
                f"The approved rules do not cover the destination {facts['destination_label']}.",
            )
        if facts["sea_status"] == "not_sea":
            need("not_sea_freight", "The booking is not sea freight, which the approved rules do not cover.")
        elif config.get("requires_sea_shipped", True) and facts["sea_status"] != "shipped":
            need("sea_not_shipped", "The sea shipment has not left yet.")
    evidence = export_evidence(invoice)
    if config.get("requires_export_evidence", True) and evidence["status"] == "missing":
        need("export_evidence_missing", "No export evidence is linked to this shipment.")

    # Problems with the invoice itself.
    if invoice.total_vat is None:
        need("no_vat_amount", "The VAT amount on the invoice is missing.")
    if invoice.duplicate_status in (
        SupplierInvoice.DuplicateStatus.SUSPECTED,
        SupplierInvoice.DuplicateStatus.CONFIRMED,
    ):
        need("duplicate", "The invoice is a possible duplicate.")
    if invoice.kind == SupplierInvoice.Kind.CREDIT_NOTE:
        need("credit_note", "Credit notes are assessed by a person.")
    if config.get("amount_rule", "full_invoice_vat") != "full_invoice_vat":
        need("unknown_amount_rule", "The approved amount rule is not one this system can calculate.")

    if reasons:
        return {
            "route": "manual_review",
            "amount": None,
            "reasons": reasons,
            "rules_version": config.get("version", ""),
        }
    return {
        "route": "suggested",
        "amount": str(invoice.total_vat),
        "reasons": [],
        "rules_version": config.get("version", ""),
    }


def assessment(invoice):
    """Everything the "Btw-beoordeling" block of the admin screen shows."""
    config = rules()
    facts = booking_facts(invoice.booking)
    return {
        "addressed_to": invoice.addressed_to,
        "addressed_to_label": invoice.get_addressed_to_display(),
        "buyer_name": invoice.buyer_name,
        "purchaser": invoice.purchaser,
        "purchaser_label": invoice.get_purchaser_display(),
        "role": invoice.role,
        "role_label": invoice.get_role_display(),
        "note": invoice.assessment_note,
        "edited": invoice.assessment_edited_at is not None,
        "booking": facts,
        "export_evidence": export_evidence(invoice),
        # Worked out fresh: the booking, the evidence or the rules may have changed
        # since the invoice was last saved.
        "suggestion": suggest(invoice),
        "rules": {
            "approved": bool(config.get("approved")),
            "version": config.get("version", ""),
            "approved_by": config.get("approved_by", ""),
            "approved_on": config.get("approved_on", ""),
        },
        # The three kinds of VAT are never added together.
        "scope": {
            "supplier_vat": "this_invoice",
            "freight_invoice_vat": "assessed_separately",
            "destination_taxes": "assessed_separately",
        },
    }
