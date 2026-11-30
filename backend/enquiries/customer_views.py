"""A customer's own quote requests, with our answers, for "My requests" on the
profile page.

    GET /api/my-requests/    newest first; each with the replies we e-mailed
                             and the offers we sent for it

A request belongs to the account in QuoteRequest.customer: whoever was signed
in when they sent it, otherwise the account with the e-mail address they
filled in (see models.account_for_email).
"""

from django.db.models import Prefetch
from rest_framework import generics, serializers
from rest_framework.permissions import IsAuthenticated

from offers.customer_views import MyOfferSerializer
from offers.models import Offer

from .models import QuoteReply, QuoteRequest


class MyReplySerializer(serializers.ModelSerializer):
    sent_at = serializers.DateTimeField(source="emailed_at", read_only=True)
    # Who wrote it, by first name only: "Christopher", never an e-mail address.
    author_name = serializers.SerializerMethodField()

    class Meta:
        model = QuoteReply
        fields = ["id", "body", "sent_at", "author_name"]
        read_only_fields = fields

    def get_author_name(self, reply):
        return reply.author.first_name.strip() if reply.author else ""


class MyRequestSerializer(serializers.ModelSerializer):
    """What the customer reads back. Nothing the office keeps for itself."""

    # Only replies that were really sent: a failed one is typed again.
    replies = MyReplySerializer(source="sent_replies", many=True, read_only=True)
    offers = MyOfferSerializer(source="my_offers", many=True, read_only=True)

    class Meta:
        model = QuoteRequest
        fields = ["id", "destination", "message", "status", "created_at", "replies", "offers"]
        read_only_fields = fields


class MyRequestListView(generics.ListAPIView):
    serializer_class = MyRequestSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        user = self.request.user
        return (
            QuoteRequest.objects.filter(customer=user)
            .prefetch_related(
                Prefetch(
                    "replies",
                    queryset=QuoteReply.objects.filter(emailed_at__isnull=False)
                    .select_related("author")
                    .order_by("emailed_at", "id"),
                    to_attr="sent_replies",
                ),
                Prefetch(
                    "offers",
                    # The same rule as "My offers": theirs, and sent.
                    queryset=Offer.objects.filter(customer=user, status=Offer.Status.SENT)
                    .prefetch_related("lines")
                    .order_by("sent_at"),
                    to_attr="my_offers",
                ),
            )
            .order_by("-created_at", "-pk")
        )
