"""The offer as a PDF: the invoice's layout (invoicing/pdf.py) headed OFFERTE,
with "valid until" where the invoice has its payment instructions.

Dutch whatever language the customer reads, like the invoice: it is the
business document. The e-mail around it is in their language (emails.py).
"""

from io import BytesIO

from django.conf import settings
from reportlab.pdfgen import canvas

from invoicing import pdf as invoice_pdf
from invoicing.models import InvoiceSettings

# The offer's fields that are printed, as invoicing.pdf names them.
_PRINTED = (
    "port_of_loading", "port_of_discharge", "goods_description", "pieces",
    "weight_kg", "volume_m3", "vat_rate", "export_verified",
)


def render_offer_pdf(
    offer, lines, *, number, offer_date, valid_until, valid_from=None, company=None
):
    """PDF bytes for an offer.

    offer  an Offer, saved or not (the preview draws one that is not)
    lines  a list of (kind, description, amount) tuples
    """
    if company is None:
        from accounts.models import SiteSettings

        company = SiteSettings.load()

    texts = InvoiceSettings.load().text_snapshot()
    first = valid_from or offer_date
    days = (valid_until - first).days
    # "From" is only said for a price that starts after the offer's own date.
    since = f"van {first:%d-%m-%Y} " if first > offer_date else ""
    texts["payment_instructions"] = (
        f"Deze offerte is geldig {since}tot en met {valid_until:%d-%m-%Y} ({days} dagen)."
    )

    values = {name: getattr(offer, name) for name in _PRINTED}
    address = (offer.customer_address or "").strip()
    values["bill_to"] = f"{offer.customer_name}\n{address}"
    values["texts"] = texts
    doc = invoice_pdf.document_from_values(number, offer_date, values, lines)

    buffer = BytesIO()
    page = canvas.Canvas(buffer, pagesize=invoice_pdf.A4, pageCompression=0)
    page.setTitle(f"Offerte {number}")
    page.setAuthor(settings.DEFAULT_FROM_EMAIL)

    pen = invoice_pdf._Pen(page, number, title="Offerte")
    invoice_pdf._draw_header(pen, doc, company, heading="OFFERTE")
    invoice_pdf._draw_shipment(
        pen,
        doc,
        first_row=(
            ("Offertenummer", "Offertedatum", "Geldig tot", ""),
            (number, f"{offer_date:%d-%m-%Y}", f"{valid_until:%d-%m-%Y}", ""),
        ),
    )
    invoice_pdf._draw_lines(pen, doc)
    # The totals and conditions move to a second page together when they do not
    # fit under the charges, exactly as on an invoice.
    if pen.y - invoice_pdf._closing_height(doc, company) < (
        invoice_pdf.FOOTER_TOP + invoice_pdf.FOOTER_GAP
    ):
        pen.new_page()
    invoice_pdf._draw_totals(pen, doc, total_label="Totaal offerte:")
    invoice_pdf._draw_conditions(pen, doc, company)

    page.showPage()
    page.save()
    return buffer.getvalue()
