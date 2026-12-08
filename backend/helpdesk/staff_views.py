"""The office side: the dashboard's "AI Helpdesk" page.

Who may do what:

    tickets, conversations      office staff and admins (they hold customer data)
    knowledge base, settings    read: office staff, admins, warehouse managers
                                change: admins and warehouse managers
"""

from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError as ModelValidationError
from django.db.models import Prefetch, Q
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import SAFE_METHODS, BasePermission
from rest_framework.response import Response
from rest_framework.views import APIView

from enquiries.models import ContactReply
from enquiries.replies import send_reply
from staff.permissions import IsStaff, IsStaffOrWarehouseManager, IsWarehouseManager

from . import availability, knowledge, services
from .models import AiConversation, HelpdeskSettings, KnowledgeEntry, SupportTicket
from .serializers import KnowledgeEntrySerializer, StaffConversationSerializer, StaffTicketSerializer

User = get_user_model()
MAX_REPLY_LENGTH = 10_000


class CanEditHelpdeskContent(BasePermission):
    """Office and managers read; only admins and managers change."""

    message = "Only an admin or a manager can change this."

    def has_permission(self, request, view):
        rule = IsStaffOrWarehouseManager if request.method in SAFE_METHODS else IsWarehouseManager
        return rule().has_permission(request, view)


class TicketViewSet(
    mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.UpdateModelMixin, viewsets.GenericViewSet
):
    """List, read, assign, change status, reply. Tickets are never deleted.

    ?status=open  ?assigned=me|none  ?search=
    """

    permission_classes = [IsStaff]
    serializer_class = StaffTicketSerializer
    http_method_names = ["get", "patch", "post", "head", "options"]

    def get_queryset(self):
        return (
            SupportTicket.objects.select_related("message", "customer", "assigned_to")
            .prefetch_related(
                Prefetch("message__replies", queryset=ContactReply.objects.select_related("author"))
            )
            .order_by("-created_at", "-pk")
        )

    def filter_queryset(self, queryset):
        params = self.request.query_params
        if params.get("status") in SupportTicket.Status.values:
            queryset = queryset.filter(status=params["status"])
        if params.get("assigned") == "me":
            queryset = queryset.filter(assigned_to=self.request.user)
        elif params.get("assigned") == "none":
            queryset = queryset.filter(assigned_to__isnull=True)

        search = params.get("search", "").strip()
        if search:
            matches = Q()
            for field in ("message__name", "message__email", "message__subject", "message__message", "reference"):
                matches |= Q(**{f"{field}__icontains": search})
            # "SUP-00012" or just "12" finds ticket 12.
            digits = search.upper().removeprefix("SUP-")
            if digits.isdigit() and len(digits) < 10:
                matches |= Q(pk=int(digits))
            queryset = queryset.filter(matches)
        return queryset

    def perform_update(self, serializer):
        new_status = serializer.validated_data.pop("status", None)
        ticket = serializer.save()
        if new_status:
            services.set_status(ticket, new_status)

    @action(detail=True, methods=["post"])
    def reply(self, request, pk=None):
        """E-mail an answer: exactly what the Messages page does."""
        ticket = self.get_object()
        body = str(request.data.get("body", "")).strip()
        if not body or len(body) > MAX_REPLY_LENGTH:
            raise ValidationError({"body": [f"Write a reply of at most {MAX_REPLY_LENGTH} characters."]})
        send_reply(ticket.message, request.user, body)
        ticket = self.get_queryset().get(pk=ticket.pk)
        return Response(self.get_serializer(ticket).data, status=status.HTTP_201_CREATED)


class AssigneeListView(APIView):
    """Who a ticket can be given to: the office."""

    permission_classes = [IsStaff]

    def get(self, request):
        staff = User.objects.filter(is_staff=True, is_active=True).order_by("first_name", "last_name", "pk")
        return Response([{"id": user.pk, "name": str(user), "me": user.pk == request.user.pk} for user in staff])


class ConversationViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    """Read-only review of the AI's chats. ?flagged=1 for the ones that went wrong."""

    permission_classes = [IsStaff]
    serializer_class = StaffConversationSerializer

    def get_queryset(self):
        queryset = AiConversation.objects.select_related("user").prefetch_related("messages", "tickets")
        if self.request.query_params.get("flagged") == "1":
            queryset = queryset.filter(Q(needs_human=True) | Q(unhappy=True))
        search = self.request.query_params.get("search", "").strip()
        if search:
            queryset = queryset.filter(
                Q(messages__content__icontains=search)
                | Q(user__first_name__icontains=search)
                | Q(user__last_name__icontains=search)
                | Q(user__email__icontains=search)
            ).distinct()
        return queryset.order_by("-updated_at", "pk")


class KnowledgeViewSet(viewsets.ModelViewSet):
    permission_classes = [CanEditHelpdeskContent]
    serializer_class = KnowledgeEntrySerializer
    queryset = KnowledgeEntry.objects.all()
    # A few dozen entries: the page shows them all.
    pagination_class = None

    def perform_create(self, serializer):
        serializer.save(updated_by=self.request.user)

    def perform_update(self, serializer):
        serializer.save(updated_by=self.request.user)


class SettingsView(APIView):
    """GET/PUT /api/staff/helpdesk/settings/ - contact details and opening hours."""

    permission_classes = [CanEditHelpdeskContent]

    def _state(self, config):
        return {
            "support_phone": config.support_phone,
            "support_email": config.support_email,
            "timezone": config.timezone,
            "timezones": [{"value": v, "label": label} for v, label in HelpdeskSettings.TimeZone.choices],
            "weekly_hours": config.weekly_hours,
            "closed_dates": config.closed_dates,
            # What customers see right now, company defaults filled in.
            "shown": knowledge.contact_details(config),
            "availability": availability.status(config),
        }

    def get(self, request):
        return Response(self._state(HelpdeskSettings.load()))

    def put(self, request):
        config = HelpdeskSettings.load()
        for name, clean in (
            ("weekly_hours", availability.clean_weekly_hours),
            ("closed_dates", availability.clean_closed_dates),
        ):
            if name in request.data:
                try:
                    setattr(config, name, clean(request.data[name]))
                except ValueError as error:
                    raise ValidationError({name: [str(error)]}) from None
        for name in ("support_phone", "support_email", "timezone"):
            if name in request.data:
                setattr(config, name, str(request.data[name] or "").strip())
        try:
            config.full_clean(exclude=["weekly_hours", "closed_dates"], validate_unique=False)
        except ModelValidationError as error:
            raise ValidationError(error.message_dict) from None
        config.save()
        return Response(self._state(config))
