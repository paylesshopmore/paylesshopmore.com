"""What goes in and out of the helpdesk API.

Two audiences, two sets of serializers: the customer's never include who a
ticket is assigned to, another employee's details or anybody else's records.
"""

from django.contrib.auth import get_user_model
from rest_framework import serializers

from . import knowledge
from .models import AiConversation, KnowledgeEntry, SupportTicket

User = get_user_model()

MAX_DESCRIPTION = 5000
MAX_ANSWER = 2000


# ---- customer ---------------------------------------------------------------


class NewTicketSerializer(serializers.Serializer):
    subject = serializers.CharField(max_length=100)
    description = serializers.CharField(min_length=10, max_length=MAX_DESCRIPTION)
    reference = serializers.CharField(max_length=50, required=False, allow_blank=True, default="")
    conversation_id = serializers.UUIDField(required=False, allow_null=True, default=None)
    language = serializers.ChoiceField(choices=["nl", "en", "pap"], required=False, default="nl")


class FollowUpSerializer(serializers.Serializer):
    body = serializers.CharField(max_length=MAX_DESCRIPTION)


class MyTicketSerializer(serializers.ModelSerializer):
    number = serializers.CharField(read_only=True)
    subject = serializers.CharField(source="message.subject", read_only=True)
    description = serializers.CharField(source="message.message", read_only=True)
    messages = serializers.SerializerMethodField()

    class Meta:
        model = SupportTicket
        fields = ["id", "number", "subject", "description", "status", "reference", "created_at", "messages"]
        read_only_fields = fields

    def get_messages(self, ticket):
        """The customer's follow-ups and the answers that were really sent."""
        return [
            {
                "id": reply.pk,
                "from_customer": reply.from_customer,
                "body": reply.body,
                "sent_at": reply.created_at if reply.from_customer else reply.emailed_at,
                # An employee by first name only, never an e-mail address.
                "author_name": ""
                if reply.from_customer or reply.author is None
                else reply.author.first_name.strip(),
            }
            for reply in ticket.message.replies.all()
            if reply.from_customer or reply.emailed_at
        ]


# ---- office -----------------------------------------------------------------


def _name(user):
    return (user.get_full_name().strip() or user.email) if user else ""


class StaffTicketSerializer(serializers.ModelSerializer):
    number = serializers.CharField(read_only=True)
    subject = serializers.CharField(source="message.subject", read_only=True)
    description = serializers.CharField(source="message.message", read_only=True)
    language = serializers.CharField(source="message.language", read_only=True)
    customer = serializers.SerializerMethodField()
    assigned_to_name = serializers.SerializerMethodField()
    replies = serializers.SerializerMethodField()
    # With `status`, the only things staff change here.
    assigned_to = serializers.PrimaryKeyRelatedField(
        queryset=User.objects.filter(is_staff=True, is_active=True), allow_null=True, required=False
    )

    class Meta:
        model = SupportTicket
        fields = [
            "id", "number", "status", "subject", "description", "language", "reference",
            "customer", "assigned_to", "assigned_to_name", "transcript", "replies", "created_at", "updated_at",
        ]
        read_only_fields = ["reference", "transcript", "created_at", "updated_at"]

    def get_customer(self, ticket):
        user = ticket.customer
        if user is None:
            return {"id": None, "name": ticket.message.name, "email": ticket.message.email, "phone": "", "code": ""}
        return {
            "id": user.pk,
            "name": str(user),
            "email": user.email,
            "phone": user.phone_number,
            "code": user.customer_code or "",
        }

    def get_assigned_to_name(self, ticket):
        return _name(ticket.assigned_to)

    def get_replies(self, ticket):
        return [
            {
                "id": reply.pk,
                "from_customer": reply.from_customer,
                "body": reply.body,
                "author_name": _name(reply.author),
                "created_at": reply.created_at,
                "sent": reply.emailed_at is not None,
            }
            for reply in ticket.message.replies.all()
        ]


class StaffConversationSerializer(serializers.ModelSerializer):
    customer_name = serializers.SerializerMethodField()
    first_question = serializers.SerializerMethodField()
    messages = serializers.SerializerMethodField()
    tickets = serializers.SerializerMethodField()

    class Meta:
        model = AiConversation
        fields = [
            "id", "customer_name", "language", "needs_human", "unhappy",
            "first_question", "messages", "tickets", "created_at", "updated_at",
        ]
        read_only_fields = fields

    def get_customer_name(self, conversation):
        return str(conversation.user) if conversation.user else ""

    def get_first_question(self, conversation):
        return next((m.content[:140] for m in conversation.messages.all() if m.role == "user"), "")

    def get_messages(self, conversation):
        return [
            {"role": m.role, "content": m.content, "at": m.created_at} for m in conversation.messages.all()
        ]

    def get_tickets(self, conversation):
        return [{"id": t.pk, "number": t.number} for t in conversation.tickets.all()]


class KnowledgeEntrySerializer(serializers.ModelSerializer):
    class Meta:
        model = KnowledgeEntry
        fields = [
            "id", "question_nl", "answer_nl", "question_en", "answer_en", "question_pap", "answer_pap",
            "use_for_ai", "show_on_faq", "position", "updated_at",
        ]
        read_only_fields = ["updated_at"]
        extra_kwargs = {f"answer_{code}": {"max_length": MAX_ANSWER} for code in knowledge.LANGUAGES}

    def validate(self, attrs):
        # What the entry will look like after this save.
        entry = KnowledgeEntry()
        for name in self.Meta.fields:
            if name not in ("id", "updated_at"):
                current = getattr(self.instance or entry, name)
                setattr(entry, name, attrs.get(name, current))

        complete = False
        for code in knowledge.LANGUAGES:
            question, answer = getattr(entry, f"question_{code}"), getattr(entry, f"answer_{code}")
            if bool(question) != bool(answer):
                raise serializers.ValidationError(
                    {f"answer_{code}": "Fill in both the question and the answer, or neither."}
                )
            complete = complete or bool(question)
        if not complete:
            raise serializers.ValidationError("Fill in a question and answer in at least one language.")

        if entry.use_for_ai:
            others = KnowledgeEntry.objects.filter(use_for_ai=True)
            if self.instance:
                others = others.exclude(pk=self.instance.pk)
            total = sum(knowledge.size_for_ai(other) for other in others) + knowledge.size_for_ai(entry)
            if total > knowledge.MAX_AI_CHARACTERS:
                raise serializers.ValidationError(
                    "The AI knowledge base is full. Shorten or switch off some entries first."
                )
        return attrs
