"""The public and customer side of the helpdesk.

    GET  /api/support/info/                  anybody: contact details, open now?
    GET  /api/support/faq/                   anybody: the managed FAQ questions
    GET  /api/support/tickets/               signed in: your own tickets
    POST /api/support/tickets/               signed in: make a ticket
    GET  /api/support/tickets/references/    signed in: your package/booking numbers
    POST /api/support/tickets/<id>/messages/ signed in: write more on your ticket

Every ticket query starts from `customer=request.user`, so somebody else's id
is simply "not found".
"""

from django.db.models import Prefetch
from rest_framework import status
from rest_framework.exceptions import ValidationError
from rest_framework.generics import get_object_or_404
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from config import abuse
from enquiries.models import ContactReply

from . import availability, knowledge, services
from .models import HelpdeskSettings, KnowledgeEntry, SupportTicket
from .serializers import FollowUpSerializer, MyTicketSerializer, NewTicketSerializer

# A customer has a handful of tickets; the newest fifty is plenty.
MAX_LISTED = 50


class SupportInfoView(APIView):
    """How to reach a person, and whether one is there now."""

    permission_classes = [AllowAny]
    # Asked whenever the chat offers a person; costs nothing to answer.
    throttle_classes = []

    def get(self, request):
        config = HelpdeskSettings.load()
        return Response(
            {
                **knowledge.contact_details(config),
                "timezone": config.timezone,
                "weekly_hours": config.weekly_hours,
                "availability": availability.status(config),
            }
        )


class FaqView(APIView):
    permission_classes = [AllowAny]
    throttle_classes = []

    def get(self, request):
        fields = [f"{kind}_{code}" for code in knowledge.LANGUAGES for kind in ("question", "answer")]
        return Response(list(KnowledgeEntry.objects.filter(show_on_faq=True).values("id", *fields)))


def _own_tickets(user):
    return (
        SupportTicket.objects.filter(customer=user)
        .select_related("message")
        .prefetch_related(
            Prefetch("message__replies", queryset=ContactReply.objects.select_related("author"))
        )
        .order_by("-created_at", "-pk")
    )


class _ThrottledPost(APIView):
    permission_classes = [IsAuthenticated]
    throttle_scope = "support"

    def get_throttles(self):
        # Only writing is limited; reading your own tickets uses the usual budget.
        if self.request.method == "POST":
            return [ScopedRateThrottle()]
        return super().get_throttles()


class MyTicketsView(_ThrottledPost):
    def get(self, request):
        return Response(MyTicketSerializer(_own_tickets(request.user)[:MAX_LISTED], many=True).data)

    def post(self, request):
        abuse.check("support")
        form = NewTicketSerializer(data=request.data)
        form.is_valid(raise_exception=True)
        data = form.validated_data

        reference = data["reference"]
        if reference and reference not in {row["number"] for row in services.references_for(request.user)}:
            raise ValidationError({"reference": ["Choose one of your own packages or bookings."]})

        ticket = services.create_ticket(user=request.user, **data)
        abuse.record("support")
        return Response(
            MyTicketSerializer(_own_tickets(request.user).get(pk=ticket.pk)).data,
            status=status.HTTP_201_CREATED,
        )


class MyTicketReferencesView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        return Response(services.references_for(request.user))


class MyTicketMessageView(_ThrottledPost):
    def post(self, request, pk):
        ticket = get_object_or_404(_own_tickets(request.user), pk=pk)
        if ticket.status == SupportTicket.Status.CLOSED:
            raise ValidationError({"body": ["This ticket is closed. Please make a new one."]})
        form = FollowUpSerializer(data=request.data)
        form.is_valid(raise_exception=True)
        services.add_customer_message(ticket, form.validated_data["body"])
        return Response(
            MyTicketSerializer(_own_tickets(request.user).get(pk=pk)).data, status=status.HTTP_201_CREATED
        )
