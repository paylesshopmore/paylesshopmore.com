"""The AI customer helpdesk: what is stored.

READ THIS FIRST
---------------
There is deliberately NO second messaging system. A support ticket is an
ordinary contact message (enquiries.ContactMessage) with a few extra facts
about it:

    ContactMessage        name, e-mail, subject, the problem   <- Messages page
      |-- ContactReply    our answers, and the customer's follow-ups
      '-- SupportTicket   status, who handles it, which parcel, the chat

So the office sees a new ticket on the Messages page like any other message,
answers it with the same e-mail code (enquiries/replies.py), and the AI
Helpdesk page only adds the ticket-specific controls.

The rest of this file:

    HelpdeskSettings   customer service phone/e-mail and opening hours (one row)
    KnowledgeEntry     what the AI may tell customers, and the managed FAQ
    AiConversation     a chat with the assistant, kept for staff to review
    AiMessage          one line of that chat
"""

import uuid

from django.conf import settings
from django.db import models


class HelpdeskSettings(models.Model):
    """Customer service contact details and opening hours. Only one row (pk=1)."""

    class TimeZone(models.TextChoices):
        NETHERLANDS = "Europe/Amsterdam", "Netherlands"
        CURACAO = "America/Curacao", "Curaçao"
        ARUBA = "America/Aruba", "Aruba"
        BONAIRE = "America/Kralendijk", "Bonaire"

    # Blank means "use the company's own details" (accounts.SiteSettings, the
    # ones printed on invoices). Filled in only when customer service has a
    # different number or mailbox.
    support_phone = models.CharField(max_length=30, blank=True)
    support_email = models.EmailField(blank=True)

    # The zone the opening hours below are written in.
    timezone = models.CharField(max_length=40, choices=TimeZone.choices, default=TimeZone.NETHERLANDS)
    # {"mon": {"open": "09:00", "close": "17:00"}, ...}. A day that is not in
    # here is closed. Empty means "not set yet": the site then does not claim
    # to be open OR closed, it just invites the customer to leave a message.
    weekly_hours = models.JSONField(default=dict, blank=True)
    # Holidays and other days off: ["2026-12-25", "2026-12-26"].
    closed_dates = models.JSONField(default=list, blank=True)

    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "helpdesk settings"
        verbose_name_plural = "helpdesk settings"

    def __str__(self):
        return "Helpdesk settings"

    def save(self, *args, **kwargs):
        self.pk = 1
        super().save(*args, **kwargs)

    @classmethod
    def load(cls):
        row, _ = cls.objects.get_or_create(pk=1)
        return row


class KnowledgeEntry(models.Model):
    """One question and answer, in up to three languages.

    use_for_ai  -> the assistant is told it (helpdesk/knowledge.py).
    show_on_faq -> it is also listed on the public FAQ page.

    Not every language has to be filled in: the AI translates, and the FAQ page
    falls back to another language.
    """

    question_nl = models.CharField(max_length=200, blank=True)
    answer_nl = models.TextField(blank=True)
    question_en = models.CharField(max_length=200, blank=True)
    answer_en = models.TextField(blank=True)
    question_pap = models.CharField(max_length=200, blank=True)
    answer_pap = models.TextField(blank=True)

    use_for_ai = models.BooleanField(default=True)
    show_on_faq = models.BooleanField(default=False)
    position = models.PositiveIntegerField(default=0)

    updated_at = models.DateTimeField(auto_now=True)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )

    class Meta:
        ordering = ["position", "id"]
        verbose_name_plural = "knowledge entries"

    def __str__(self):
        return self.question_en or self.question_nl or self.question_pap


class AiConversation(models.Model):
    """One chat with the assistant.

    The id is a random UUID: the browser sends it back to add to the same
    chat, so it must not be guessable. Deleted after
    settings.HELPDESK_CONVERSATION_DAYS (services.purge_old_conversations).
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    # Empty for a visitor who was not signed in.
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, null=True, blank=True, related_name="ai_conversations"
    )
    language = models.CharField(max_length=5, blank=True)
    # The assistant thought a person should take over.
    needs_human = models.BooleanField(default=False)
    # The customer pressed "This didn't help".
    unhappy = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-updated_at"]

    def __str__(self):
        return f"Chat {self.pk}"


class AiMessage(models.Model):
    class Role(models.TextChoices):
        USER = "user", "Customer"
        ASSISTANT = "assistant", "Assistant"

    conversation = models.ForeignKey(AiConversation, on_delete=models.CASCADE, related_name="messages")
    role = models.CharField(max_length=10, choices=Role.choices)
    content = models.TextField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return f"{self.get_role_display()}: {self.content[:60]}"


class SupportTicket(models.Model):
    """The ticket facts belonging to one contact message (see the top of the file)."""

    class Status(models.TextChoices):
        OPEN = "open", "Open"
        IN_PROGRESS = "in_progress", "In progress"
        WAITING = "waiting_customer", "Waiting for customer"
        RESOLVED = "resolved", "Resolved"
        CLOSED = "closed", "Closed"

    # Statuses where nobody in the office has anything to do right now. The
    # message counts as "handled" on the Messages page then.
    HANDLED_STATUSES = (Status.WAITING, Status.RESOLVED, Status.CLOSED)

    message = models.OneToOneField("enquiries.ContactMessage", on_delete=models.CASCADE, related_name="ticket")
    # Whose ticket it is. Set from the session, never from the request body.
    customer = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="support_tickets"
    )
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.OPEN)
    assigned_to = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="assigned_tickets"
    )
    # A tracking number or booking number of this customer, or blank.
    reference = models.CharField(max_length=50, blank=True)
    # A COPY of the chat at the moment the ticket was made, so it survives
    # the conversation being deleted: [{"role": ..., "content": ..., "at": ...}]
    transcript = models.JSONField(default=list, blank=True)
    conversation = models.ForeignKey(
        AiConversation, on_delete=models.SET_NULL, null=True, blank=True, related_name="tickets"
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [models.Index(fields=["status", "-created_at"])]

    def __str__(self):
        return f"{self.number} {self.message.subject}"

    @property
    def number(self):
        """SUP-00012: what the customer and the office call it."""
        return f"SUP-{self.pk:05d}"
