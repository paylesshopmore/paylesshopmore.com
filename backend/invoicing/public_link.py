"""A link that opens one sent invoice without signing in.

For customers without an account: they cannot sign in, so the profile page is
no use to them, and this link goes in their invoice e-mail instead.

The invoice's id is signed with Django's SECRET_KEY. Nobody can make a working
link themselves, and changing the id in a link breaks the signature, so a link
only ever opens the invoice it was made for. Whoever has the link can open that
invoice - the same as whoever has the e-mail with the PDF attached.
"""

from django.conf import settings
from django.core import signing
from django.http import FileResponse, Http404
from django.urls import reverse
from django.views.decorators.http import require_safe

from .models import Invoice
from .pdf import invoice_number

# A signature made for this purpose cannot be used for any other.
SALT = "invoicing.public-link"


def link_for(invoice_id):
    """The full address to put in an e-mail."""
    token = signing.dumps(invoice_id, salt=SALT)
    return settings.FRONTEND_URL + reverse("invoice-public-link", args=[token])


@require_safe
def open_invoice(request, token):
    try:
        invoice_id = signing.loads(token, salt=SALT)
    except signing.BadSignature as error:
        raise Http404("This link is not valid.") from error

    invoice = Invoice.objects.filter(pk=invoice_id, status=Invoice.Status.SENT).first()
    if invoice is None or not invoice.pdf:
        raise Http404("This invoice is not available.")

    try:
        handle = invoice.pdf.open("rb")
    except FileNotFoundError as error:
        raise Http404("This invoice's document is missing.") from error

    response = FileResponse(
        handle, filename=f"{invoice_number(invoice)}.pdf", content_type="application/pdf"
    )
    # Somebody's bill: not for caches or search engines to keep.
    response["Cache-Control"] = "private, no-store"
    response["X-Robots-Tag"] = "noindex"
    return response
