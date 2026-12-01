"""The offer builder's API, under /api/staff/offers/ (staff only).

    GET    offers/                  the list; ?state=draft|sent|expired, ?search=
    POST   offers/                  save a new draft
    GET    offers/<id>/             one offer
    PUT    offers/<id>/             change a draft
    DELETE offers/<id>/             remove a draft
    GET    offers/defaults/         what a new offer starts with (?quote=<id>)
    POST   offers/preview/          the PDF of the form, nothing saved
    POST   offers/<id>/send/        e-mail it; the price counts from now
    POST   offers/<id>/copy/        a new draft with the same content
    POST   offers/<id>/link/        show it on a customer's profile page
                                    ({"customer": <id>}, or null to remove)
    GET    offers/<id>/pdf/         the PDF (?download=1 saves it)

A sent offer can only be read, downloaded and copied - see models.py.
"""

import base64

from django.contrib.auth import get_user_model
from django.db import transaction
from django.db.models import Q
from django.http import FileResponse, Http404, HttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import APIException, ValidationError
from rest_framework.response import Response

from enquiries.models import QuoteRequest
from invoicing.models import InvoiceSettings
from staff.permissions import IsStaff

from .models import VALID_DAYS, Offer, OfferLine
from .pdf import render_offer_pdf
from .sending import AlreadySent, DayPassed, lines_of, send_offer
from .serializers import WRONG_ACCOUNT, OfferInputSerializer, OfferSerializer

User = get_user_model()


class OfferLocked(APIException):
    """409: a sent offer is final."""

    status_code = status.HTTP_409_CONFLICT
    default_detail = (
        "This offer has been sent and can no longer be changed. Copy it to make a new one."
    )


def _apply(offer, data):
    """Put the checked form onto an Offer (not saved) and return its lines as
    (kind, description, amount)."""
    for name, value in data.items():
        if name != "lines":
            setattr(offer, name, value)
    offer.vat_rate = InvoiceSettings.load().vat_rate_for(offer.export_verified)
    return [(line["kind"], line["description"], line["amount"]) for line in data["lines"]]


def _save_lines(offer, lines):
    offer.lines.all().delete()
    OfferLine.objects.bulk_create(
        OfferLine(offer=offer, position=position, kind=kind, description=description, amount=amount)
        for position, (kind, description, amount) in enumerate(lines)
    )


class OfferViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    serializer_class = OfferSerializer
    permission_classes = [IsStaff]

    def get_queryset(self):
        queryset = Offer.objects.select_related(
            "quote", "created_by", "customer"
        ).prefetch_related("lines")
        if self.action != "list":
            return queryset

        today = timezone.localdate()
        wanted = self.request.query_params.get("state", "")
        if wanted == "draft":
            queryset = queryset.filter(status=Offer.Status.DRAFT)
        elif wanted == "sent":
            queryset = queryset.filter(status=Offer.Status.SENT, valid_until__gte=today)
        elif wanted == "expired":
            queryset = queryset.filter(status=Offer.Status.SENT, valid_until__lt=today)

        search = self.request.query_params.get("search", "").strip()
        if search:
            matches = Q(customer_name__icontains=search) | Q(email__icontains=search)
            # "PLSM-O-0007", or just "7": the digits at the end are the id.
            tail = search.upper().rsplit("-", 1)[-1]
            if tail.isdigit() and len(tail) <= 9:
                matches |= Q(pk=int(tail))
            queryset = queryset.filter(matches)
        return queryset

    def _answer(self, offer_id, code=status.HTTP_200_OK):
        offer = self.get_queryset().get(pk=offer_id)
        return Response(self.get_serializer(offer).data, status=code)

    def _input(self, offer=None):
        body = OfferInputSerializer(
            data=self.request.data, context={"request": self.request, "offer": offer}
        )
        body.is_valid(raise_exception=True)
        return body.validated_data

    # ---- reading -----------------------------------------------------------

    @action(detail=False, methods=["get"])
    def defaults(self, request):
        """What the form says before anybody types."""
        quote_id = request.query_params.get("quote", "")
        start = {"quote": None, "customer_name": "", "email": "", "language": "nl", "request": None}
        if quote_id:
            if not quote_id.isdigit():
                raise ValidationError({"quote": "Unknown quote request."})
            quote = get_object_or_404(QuoteRequest, pk=int(quote_id))
            language = (quote.language or "").lower().split("-")[0]
            start = {
                "quote": quote.pk,
                "customer_name": quote.full_name,
                "email": quote.email,
                "language": language if language in Offer.Language.values else "nl",
                # Shown beside the form, so the office can price what was asked.
                "request": {"destination": quote.destination, "message": quote.message},
            }
        return Response(
            {**start, "valid_days": VALID_DAYS, "can_rename": request.user.is_admin}
        )

    @action(detail=True, methods=["get"])
    def pdf(self, request, pk=None):
        """The stored PDF of a sent offer; a draft is drawn as it stands."""
        offer = self.get_object()
        download = request.query_params.get("download") == "1"
        filename = f"{offer.number}.pdf"

        if offer.pdf:
            try:
                handle = offer.pdf.open("rb")
            except FileNotFoundError as error:
                raise Http404("This offer's document is missing.") from error
            return FileResponse(
                handle, as_attachment=download, filename=filename, content_type="application/pdf"
            )

        today = timezone.localdate()
        first = offer.valid_from or today
        last = offer.valid_until or Offer.last_valid_day(first)
        response = HttpResponse(
            render_offer_pdf(
                offer,
                lines_of(offer),
                number=offer.number,
                offer_date=today,
                valid_from=first,
                valid_until=last,
            ),
            content_type="application/pdf",
        )
        kind = "attachment" if download else "inline"
        response["Content-Disposition"] = f'{kind}; filename="{filename}"'
        return response

    @action(detail=False, methods=["post"])
    def preview(self, request):
        """The PDF the form would give, as base64. Nothing is saved.
        ?offer=<id> when the form is a saved draft, for its number."""
        offer_id = request.query_params.get("offer", "")
        saved = get_object_or_404(Offer, pk=int(offer_id)) if offer_id.isdigit() else None
        data = self._input(saved)
        draft = Offer()
        lines = _apply(draft, data)
        number = saved.number if saved else "CONCEPT"
        today = timezone.localdate()
        first = draft.valid_from or today
        pdf = render_offer_pdf(
            draft, lines, number=number, offer_date=today, valid_from=first,
            valid_until=draft.valid_until or Offer.last_valid_day(first),
        )
        return Response({"filename": f"{number}.pdf", "pdf": base64.b64encode(pdf).decode("ascii")})

    # ---- changing ----------------------------------------------------------

    def create(self, request):
        data = self._input()
        with transaction.atomic():
            offer = Offer(created_by=request.user)
            lines = _apply(offer, data)
            offer.link_by_email()
            offer.save()
            _save_lines(offer, lines)
        return self._answer(offer.pk, status.HTTP_201_CREATED)

    def _locked_draft(self):
        """The offer, locked for the rest of the transaction; 409 once sent."""
        offer = Offer.objects.select_for_update().get(pk=self.get_object().pk)
        if offer.status != Offer.Status.DRAFT:
            raise OfferLocked()
        return offer

    def update(self, request, pk=None):
        with transaction.atomic():
            offer = self._locked_draft()
            data = self._input(offer)
            lines = _apply(offer, data)
            offer.link_by_email()
            offer.send_error = ""
            offer.save()
            _save_lines(offer, lines)
        return self._answer(offer.pk)

    def destroy(self, request, pk=None):
        """Drafts only: a sent offer is what the customer was told."""
        with transaction.atomic():
            self._locked_draft().delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=True, methods=["post"])
    def send(self, request, pk=None):
        """200 whether or not the e-mail went out: `state` says which, and
        `send_error` why not."""
        offer = self.get_object()
        try:
            send_offer(offer.pk)
        except AlreadySent:
            raise OfferLocked() from None
        except DayPassed as error:
            which = "first" if error.field == "valid_from" else "last"
            raise ValidationError(
                {error.field: [f"The {which} day you picked has passed. Pick a new one."]}
            ) from None
        return self._answer(offer.pk)

    @action(detail=True, methods=["post"])
    def link(self, request, pk=None):
        """Put this offer on a customer's profile page, or take it off.

        Allowed on a sent offer too: it changes who can read it on the website,
        not the price or a word of what was sent. The account's e-mail address
        must be the one the offer is for.
        """
        offer = self.get_object()
        wanted = request.data.get("customer")
        account = None
        if wanted not in (None, ""):
            if not str(wanted).isdigit():
                raise ValidationError({"customer": ["Unknown customer."]})
            account = get_object_or_404(User, pk=int(wanted), is_active=True)
            if not Offer.account_matches(account, offer.email):
                raise ValidationError({"customer": [WRONG_ACCOUNT]})
        # update(), so a sent offer's other columns cannot be written here.
        Offer.objects.filter(pk=offer.pk).update(customer=account, updated_at=timezone.now())
        return self._answer(offer.pk)

    @action(detail=True, methods=["post"])
    def copy(self, request, pk=None):
        """A new draft with the same content - how an expired offer is made
        again. Today's VAT rate; a new number; no dates yet."""
        source = self.get_object()
        with transaction.atomic():
            copied = {
                name: getattr(source, name)
                for name in (
                    "quote", "customer", "customer_name", "customer_address", "email", "language",
                    "freight", "port_of_loading", "port_of_discharge", "goods_description",
                    "pieces", "weight_kg", "volume_m3", "export_verified",
                )
            }
            offer = Offer(created_by=request.user, **copied)
            offer.vat_rate = InvoiceSettings.load().vat_rate_for(offer.export_verified)
            offer.link_by_email()
            offer.save()
            lines = lines_of(source)
            # An adjustment is an admin's decision: a copy made by somebody
            # else leaves it behind.
            if not request.user.is_admin:
                lines = [line for line in lines if line[0] != OfferLine.Kind.ADJUSTMENT]
            _save_lines(offer, lines)
        return self._answer(offer.pk, status.HTTP_201_CREATED)
