"""Offers ("offertes"): a price the office puts together and e-mails.

Built like an invoice - charge lines, VAT, a PDF - but it is not one: there is
no shipment and no account behind it, only the name and address typed on it.

HOW LONG A PRICE IS VALID
    From `valid_from` until `valid_until`. The office may pick either day on a
    draft; without a choice the price counts from the day the offer is sent,
    for VALID_DAYS. After the last day the offer is "expired".
    A sent offer can never be changed, so the customer cannot be shown a
    different price or date under the same number; to offer again, the office
    copies it into a new draft (new number, new dates).

    draft  --send-->  sent  --the last day passes-->  expired

"expired" is not stored: it follows from valid_until and today's date, so no
nightly job has to run for it to be true.
"""

from datetime import timedelta

from django.conf import settings
from django.db import models
from django.utils import timezone

from enquiries.models import account_for_email
from invoicing.calculation import calculate_totals
from invoicing.models import Invoice, InvoiceLine

# How long a price stays valid after the offer is sent, unless the office picks
# another last day. The one place this number lives; the API sends it to the
# dashboard.
VALID_DAYS = 30
# The furthest last day that can be picked, counted from today.
MAX_VALID_DAYS = 365


def offer_pdf_path(instance, filename):
    """Where a sent offer's PDF is kept, under MEDIA_ROOT. Served only through
    the staff API, never from a public media address."""
    return f"offers/{timezone.localtime(instance.created_at):%Y}/{filename}"


class Offer(models.Model):
    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        SENT = "sent", "Sent"

    class Language(models.TextChoices):
        """The language of the e-mail. The PDF is Dutch, like the invoice."""

        DUTCH = "nl", "Nederlands"
        ENGLISH = "en", "English"
        PAPIAMENTU = "pap", "Papiamentu"

    # The website's quote request it answers, if it answers one.
    quote = models.ForeignKey(
        "enquiries.QuoteRequest",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="offers",
    )
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.DRAFT)

    # The account whose profile page shows this offer: the one the office
    # chose, or else the only account with the offer's e-mail address
    # (link_by_email, when it is saved or sent). Only a link: the name and address below are the offer's own text,
    # and changing them never changes the account. Its e-mail address must be
    # the offer's (account_matches), so an offer cannot land on somebody else.
    customer = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="offers",
    )

    # -- who it is for: text on this offer --
    customer_name = models.CharField(max_length=300)
    customer_address = models.TextField(blank=True, help_text="One line per line.")
    email = models.EmailField()
    language = models.CharField(max_length=3, choices=Language.choices, default=Language.DUTCH)

    # -- the shipment being priced --
    freight = models.CharField(
        max_length=10, choices=Invoice.Freight.choices, default=Invoice.Freight.SEA
    )
    port_of_loading = models.CharField(max_length=100, blank=True)
    port_of_discharge = models.CharField(max_length=100, blank=True)
    goods_description = models.CharField(max_length=300, blank=True)
    pieces = models.PositiveIntegerField(null=True, blank=True)
    weight_kg = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    volume_m3 = models.DecimalField(max_digits=10, decimal_places=3, null=True, blank=True)

    # -- VAT, copied from the invoice settings when the offer is saved --
    export_verified = models.BooleanField(default=False)
    vat_rate = models.DecimalField(max_digits=5, decimal_places=2, default=0)

    # -- sending --
    offer_date = models.DateField(null=True, blank=True, help_text="The day it was sent.")
    # On a draft: the days the office picked, or empty for "from sending" and
    # "VALID_DAYS later". Once sent: always filled in (offers sent before
    # valid_from existed count from offer_date).
    valid_from = models.DateField(null=True, blank=True)
    valid_until = models.DateField(null=True, blank=True)
    sent_at = models.DateTimeField(null=True, blank=True)
    # Why the last attempt to e-mail it failed; empty when it did not.
    send_error = models.CharField(max_length=300, blank=True)
    # The exact document the customer received.
    pdf = models.FileField(upload_to=offer_pdf_path, blank=True)

    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="created_offers",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at", "-pk"]
        indexes = [models.Index(fields=["status", "valid_until"])]

    def __str__(self):
        return f"{self.number} {self.customer_name}"

    @property
    def number(self):
        """PLSM-O-0007: "O" for offer, so it is never mistaken for one of our
        shipment numbers (PLSM-00007) or customer numbers (PLSM-C00007)."""
        return f"PLSM-O-{self.pk or 0:04d}"

    @staticmethod
    def account_matches(account, email):
        """May an offer e-mailed to `email` be shown on this account's page?"""
        return account.email.strip().lower() == (email or "").strip().lower()

    def link_by_email(self):
        """No account chosen: use the one with this offer's e-mail address,
        when there is one. Not saved here.

        Signing up does not prove an address is the person's own, so whoever
        registered with it reads the offer on the website. The office accepted
        that, and can take an offer off a profile again.
        """
        if self.customer_id:
            return
        self.customer = account_for_email(self.email)

    @staticmethod
    def last_valid_day(first_day):
        """The standard last day of a price that counts from `first_day`."""
        return first_day + timedelta(days=VALID_DAYS)

    @property
    def state(self):
        """"draft", "sent" or "expired" - what the dashboard shows."""
        if self.status == self.Status.DRAFT:
            return "draft"
        return "expired" if self.valid_until < timezone.localdate() else "sent"

    def totals(self):
        """The financial summary, by the same sums as an invoice."""
        lines = list(self.lines.all())
        adjustment = InvoiceLine.Kind.ADJUSTMENT
        return calculate_totals(
            charges=[line.amount for line in lines if line.kind != adjustment],
            adjustments=[line.amount for line in lines if line.kind == adjustment],
            vat_rate_percent=self.vat_rate,
        )


class OfferLine(models.Model):
    """One line of money on an offer. A charge, or a contractual adjustment
    (printed under the subtotal; admins only) - see invoicing.InvoiceLine."""

    class Kind(models.TextChoices):
        CHARGE = "charge", "Charge"
        ADJUSTMENT = "adjustment", "Contractual adjustment"

    offer = models.ForeignKey(Offer, on_delete=models.CASCADE, related_name="lines")
    kind = models.CharField(max_length=12, choices=Kind.choices, default=Kind.CHARGE)
    position = models.PositiveSmallIntegerField(default=0)
    description = models.CharField(max_length=300)
    amount = models.DecimalField(max_digits=12, decimal_places=2)

    class Meta:
        ordering = ["position", "pk"]

    def __str__(self):
        return f"{self.description}: {self.amount}"
