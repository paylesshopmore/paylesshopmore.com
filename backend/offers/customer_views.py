"""A customer's own offers, for "My offers" on the profile page.

    GET offers/             the offers sent to them, newest first
    GET offers/<id>/        one of them
    GET offers/<id>/pdf/    its PDF (?view=1 shows it instead of saving it)

Only SENT offers linked to this account (Offer.customer): the account the
office chose, or the only one with the offer's e-mail address (see
Offer.link_by_email). A draft is the office's own work and is never shown.
"""

from django.http import FileResponse, Http404
from django.urls import reverse
from rest_framework import mixins, serializers, viewsets
from rest_framework.decorators import action
from rest_framework.permissions import IsAuthenticated

from .models import Offer


class MyOfferSerializer(serializers.ModelSerializer):
    """What the customer reads. Nothing about who made it in the office."""

    number = serializers.CharField(read_only=True)
    # "sent" while the price counts, "expired" after valid_until.
    state = serializers.CharField(read_only=True)
    total_eur = serializers.SerializerMethodField()
    view_url = serializers.SerializerMethodField()
    download_url = serializers.SerializerMethodField()

    class Meta:
        model = Offer
        fields = [
            "id", "number", "state", "offer_date", "sent_at", "valid_from", "valid_until",
            "goods_description", "port_of_discharge", "total_eur",
            "view_url", "download_url",
        ]
        read_only_fields = fields

    def get_total_eur(self, offer):
        return str(offer.totals()["total"])

    def get_download_url(self, offer):
        # A path, not an absolute address: see CustomerInvoiceSerializer.
        return reverse("offer-pdf", kwargs={"pk": offer.pk})

    def get_view_url(self, offer):
        return f"{self.get_download_url(offer)}?view=1"


class MyOfferViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    serializer_class = MyOfferSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        # Narrowed here, so somebody else's offer is a 404 on every route.
        return (
            Offer.objects.filter(customer=self.request.user, status=Offer.Status.SENT)
            .prefetch_related("lines")
            .order_by("-sent_at")
        )

    @action(detail=True, methods=["get"])
    def pdf(self, request, pk=None):
        """The very document that was e-mailed."""
        offer = self.get_object()
        if not offer.pdf:
            raise Http404("This offer has no document.")
        try:
            handle = offer.pdf.open("rb")
        except FileNotFoundError as error:
            raise Http404("This offer's document is missing.") from error
        return FileResponse(
            handle,
            as_attachment=request.query_params.get("view") != "1",
            filename=f"{offer.number}.pdf",
            content_type="application/pdf",
        )
