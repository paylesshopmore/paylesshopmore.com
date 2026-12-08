"""Everything that changes helpdesk data.

The views check who is asking and what they typed; the functions here do the
work, so the same rules apply wherever they are called from.
"""

import re
import uuid
from datetime import timedelta

from django.conf import settings
from django.core.cache import cache
from django.db import transaction
from django.utils import timezone

from accounts.models import Package
from bookings.models import Booking
from enquiries.models import ContactMessage, ContactReply
from enquiries.sorting import sort_when_received
from notifications.models import Notification

from .models import AiConversation, AiMessage, SupportTicket

# How much of the chat is copied onto a ticket.
TRANSCRIPT_LINES = 20

# "my password is hunter2", "pin: 1234" -> the secret is cut out before the
# text is stored. A safety net for people who type it anyway; not a promise.
_SECRET = re.compile(
    r"\b(password|passcode|wachtwoord|kontraseña|pin[ -]?code|pincode|pin)\b"
    r"(\s*(?:is|=|:|ta)\s*)(\S+)",
    re.IGNORECASE,
)


def redact(text):
    return _SECRET.sub(lambda m: f"{m.group(1)}{m.group(2)}[removed]", text or "")


# ---- chats with the assistant ----------------------------------------------


def conversation_for(conversation_id, user):
    """The chat with this id, if `user` may add to it. Otherwise None.

    A signed-in customer gets only their own chats, or one they started before
    signing in (it becomes theirs). A visitor gets only anonymous chats.
    """
    try:
        key = uuid.UUID(str(conversation_id))
    except ValueError:
        return None
    conversation = AiConversation.objects.filter(pk=key).first()
    if conversation is None:
        return None
    if conversation.user_id is None:
        if user is not None:
            conversation.user = user
            conversation.save(update_fields=["user", "updated_at"])
        return conversation
    return conversation if user is not None and conversation.user_id == user.pk else None


def record_turn(*, conversation_id, user, language, question, answer, needs_human):
    """Add the newest question and answer to the stored chat. Returns the chat.

    Only what is new is stored - the visitor's latest message and the answer
    the server itself got - never the history the browser sends along.
    """
    conversation = conversation_for(conversation_id, user) if conversation_id else None
    if conversation is None:
        _purge_now_and_then()
        conversation = AiConversation.objects.create(user=user, language=language)

    lines = [(AiMessage.Role.USER, question), (AiMessage.Role.ASSISTANT, answer)]
    AiMessage.objects.bulk_create(
        AiMessage(conversation=conversation, role=role, content=redact(text)) for role, text in lines if text
    )
    conversation.needs_human = conversation.needs_human or needs_human
    conversation.language = language
    conversation.save()
    return conversation


def purge_old_conversations():
    """Delete chats older than HELPDESK_CONVERSATION_DAYS. Returns how many."""
    limit = timezone.now() - timedelta(days=settings.HELPDESK_CONVERSATION_DAYS)
    old = AiConversation.objects.filter(updated_at__lt=limit)
    count = old.count()
    old.delete()
    return count


def _purge_now_and_then():
    """Once a day, tidy up while somebody starts a new chat. No cron needed."""
    if cache.add("helpdesk:purged", 1, 24 * 60 * 60):
        purge_old_conversations()


# ---- tickets ---------------------------------------------------------------


def references_for(user):
    """The package and booking numbers `user` may attach to a ticket."""
    found = {}
    for package in Package.objects.filter(user=user).order_by("-created_at")[:50]:
        found[package.tracking_number] = {"number": package.tracking_number, "type": "package"}
    for booking in Booking.objects.filter(user=user).order_by("-created_at")[:50]:
        # A confirmed booking has the same number as its package: list it once.
        found.setdefault(booking.reference, {"number": booking.reference, "type": "booking"})
    return list(found.values())


@transaction.atomic
def create_ticket(*, user, subject, description, reference="", conversation_id=None, language=""):
    """A new ticket for `user`. Name and e-mail come from their account."""
    conversation = conversation_for(conversation_id, user) if conversation_id else None
    transcript = []
    if conversation is not None:
        newest = list(conversation.messages.order_by("-id")[:TRANSCRIPT_LINES])
        transcript = [
            {"role": line.role, "content": line.content, "at": line.created_at.isoformat()}
            for line in reversed(newest)
        ]
        conversation.needs_human = True
        conversation.save(update_fields=["needs_human", "updated_at"])

    message = ContactMessage.objects.create(
        name=(user.get_full_name().strip() or user.username)[:150],
        email=user.email,
        subject=redact(subject)[:100],
        message=redact(description),
        language=language,
    )
    ticket = SupportTicket.objects.create(
        message=message,
        customer=user,
        reference=reference,
        transcript=transcript,
        conversation=conversation,
    )
    # The same AI sorting (topic, urgency) as a contact form message.
    sort_when_received(message)
    return ticket


def _set_handled(message, handled):
    if message.handled != handled:
        message.handled = handled
        message.save(update_fields=["handled"])


@transaction.atomic
def set_status(ticket, status):
    ticket.status = status
    ticket.save(update_fields=["status", "updated_at"])
    _set_handled(ticket.message, status in SupportTicket.HANDLED_STATUSES)


def follow_message_handled(ticket, handled):
    """The office pressed "Mark handled" (or undid it) on the Messages page."""
    if handled and ticket.status not in SupportTicket.HANDLED_STATUSES:
        ticket.status = SupportTicket.Status.RESOLVED
    elif not handled and ticket.status in SupportTicket.HANDLED_STATUSES:
        ticket.status = SupportTicket.Status.OPEN
    else:
        return
    ticket.save(update_fields=["status", "updated_at"])


@transaction.atomic
def add_customer_message(ticket, body):
    """The customer writes again: back on the office's list."""
    ContactReply.objects.create(
        message=ticket.message, author=ticket.customer, body=redact(body), from_customer=True
    )
    set_status(ticket, SupportTicket.Status.OPEN)


def on_staff_reply(ticket, reply):
    """Called by enquiries.replies.send_reply once our answer was e-mailed.

    The answer itself is already in the customer's inbox, so the notification
    only lights up the bell on the website: `emailed_at` is filled in so no
    second e-mail is ever sent for it.
    """
    if ticket.status in (SupportTicket.Status.OPEN, SupportTicket.Status.IN_PROGRESS):
        ticket.status = SupportTicket.Status.WAITING
    ticket.save(update_fields=["status", "updated_at"])

    if ticket.customer_id:
        Notification.objects.create(
            user_id=ticket.customer_id,
            kind=Notification.Kind.SUPPORT_REPLY,
            context={"ticket_number": ticket.number, "subject": ticket.message.subject},
            emailed_at=reply.emailed_at,
        )


@transaction.atomic
def erase_customer(user):
    """The account is being deleted: remove what the person typed to us."""
    for ticket in SupportTicket.objects.filter(customer=user).select_related("message"):
        message = ticket.message
        message.name, message.email = "Deleted customer", f"deleted-{user.pk}@deleted.invalid"
        message.subject, message.message, message.ai_summary = "(removed)", "(removed)", ""
        message.save(update_fields=["name", "email", "subject", "message", "ai_summary"])
        message.replies.all().delete()
        ticket.transcript, ticket.reference = [], ""
        ticket.save(update_fields=["transcript", "reference", "updated_at"])
    AiConversation.objects.filter(user=user).delete()
