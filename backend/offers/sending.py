"""E-mailing an offer, with its PDF attached.

An offer becomes "sent" only when the e-mail really went out. If the mail
server fails, it stays a draft with the reason in `send_error`, so nobody
thinks the customer has a price that never arrived - and its 32 days have not
started.
"""

import logging

from django.conf import settings
from django.core.files.base import ContentFile
from django.core.mail import EmailMessage
from django.db import transaction
from django.utils import timezone

from enquiries.models import QuoteRequest
from invoicing.pdf import money

from .models import Offer
from .pdf import render_offer_pdf

logger = logging.getLogger(__name__)

# The e-mail, in each language an offer can be sent in. The Papiamentu needs
# review by a native speaker, like the rest of the site's Papiamentu.
WORDING = {
    "nl": {
        "subject": "Uw offerte {number}",
        "body": (
            "Beste {name},\n\n"
            "In de bijlage vindt u onze offerte {number}.\n"
            "Totaal: {total}\n"
            "Deze prijs is geldig tot en met {until}.\n\n"
            "Heeft u vragen? Beantwoord dan deze e-mail.\n"
        ),
        "profile": "U vindt de offerte ook op uw profielpagina: {url}\n",
    },
    "en": {
        "subject": "Your offer {number}",
        "body": (
            "Dear {name},\n\n"
            "Attached you will find our offer {number}.\n"
            "Total: {total}\n"
            "This price is valid until {until}.\n\n"
            "Any questions? Just reply to this e-mail.\n"
        ),
        "profile": "You can also find the offer on your profile page: {url}\n",
    },
    "pap": {
        "subject": "Bo ofèrta {number}",
        "body": (
            "Apresiabel {name},\n\n"
            "Den e adhunto bo ta haña nos ofèrta {number}.\n"
            "Total: {total}\n"
            "E preis aki ta bálido te ku {until}.\n\n"
            "Bo tin pregunta? Kontestá e e-mail aki.\n"
        ),
        "profile": "Bo ta haña e ofèrta tambe riba bo página di perfil: {url}\n",
    },
}


class AlreadySent(Exception):
    """The offer is no longer a draft: somebody else sent it first."""


def lines_of(offer):
    return [(line.kind, line.description, line.amount) for line in offer.lines.all()]


def build_email(offer, pdf):
    """The e-mail for one offer. Split out so a test can read it."""
    words = WORDING.get(offer.language, WORDING["nl"])
    values = {
        "name": offer.customer_name,
        "number": offer.number,
        "total": money(offer.totals()["total"]),
        "until": f"{offer.valid_until:%d-%m-%Y}",
    }
    body = words["body"].format(**values)
    if offer.customer_id:
        body += "\n" + words["profile"].format(url=f"{settings.FRONTEND_URL}/profile#offers")
    email = EmailMessage(
        subject=words["subject"].format(**values),
        body=body + "\n--\nPayLesShopMore.com\n",
        to=[offer.email],
        reply_to=[settings.OFFICE_REPLY_TO_EMAIL] if settings.OFFICE_REPLY_TO_EMAIL else None,
    )
    email.attach(f"{offer.number}.pdf", pdf, "application/pdf")
    return email


def send_offer(offer_id):
    """E-mail a draft offer. Returns the offer as it now stands.

    Raises AlreadySent. Does not raise for a mail failure: check `send_error`.
    """
    with transaction.atomic():
        # Locked while it goes out, so two clicks cannot send it twice.
        offer = Offer.objects.select_for_update().get(pk=offer_id)
        if offer.status != Offer.Status.DRAFT:
            raise AlreadySent()

        # The account may have been made after the draft was saved.
        offer.link_by_email()
        today = timezone.localdate()
        offer.offer_date = today
        offer.valid_until = Offer.last_valid_day(today)
        pdf = render_offer_pdf(
            offer,
            lines_of(offer),
            number=offer.number,
            offer_date=offer.offer_date,
            valid_until=offer.valid_until,
        )

        try:
            build_email(offer, pdf).send(fail_silently=False)
        except Exception as error:  # noqa: BLE001 - any mail failure is reported, not raised
            logger.exception("Offer %s could not be e-mailed.", offer.pk)
            reason = str(error)[:300] or error.__class__.__name__
            # Only the reason is saved: the dates above are thrown away.
            Offer.objects.filter(pk=offer.pk).update(send_error=reason)
            offer.refresh_from_db()
            return offer

        offer.pdf.save(f"{offer.number}.pdf", ContentFile(pdf), save=False)
        offer.status = Offer.Status.SENT
        offer.sent_at = timezone.now()
        offer.send_error = ""
        offer.save()

        # Answering a quote request with an offer is "Quote sent".
        if offer.quote_id:
            QuoteRequest.objects.filter(pk=offer.quote_id, status=QuoteRequest.Status.NEW).update(
                status=QuoteRequest.Status.QUOTED, updated_at=timezone.now()
            )
    return offer
