"""Invoicing somebody who has no account on the website.

An invoice always belongs to a shipment, and a shipment always belongs to a
User row. So "invoice a person without an account" means: make both rows for
them, then use the invoice editor exactly as for anybody else.

The User made here has no password, so nobody can sign in with it, and no
invitation is e-mailed. Their invoice e-mail gets the PDF attached instead of
a link to their profile (notifications/tasks.py). If they ever want to use the
website, "forgot my password" with the same address gives them this account,
with their invoices already on it.
"""

import uuid

from django.db import IntegrityError, transaction
from rest_framework import serializers

from accounts.models import Package, User
from config.phones import clean_phone

# User.email is required and unique, but plenty of these people give us no
# address. They get a made-up one on this domain. ".invalid" is reserved and
# can never be a real domain, and has_real_email() keeps us from mailing it.
NO_EMAIL_DOMAIN = "no-email.invalid"


def has_real_email(user):
    """False when there is no address, or only the placeholder from above."""
    return bool(user.email) and not user.email.lower().endswith(f"@{NO_EMAIL_DOMAIN}")


class WalkInSerializer(serializers.Serializer):
    """What the office types about the person. Only the name is required."""

    name = serializers.CharField(max_length=150)
    email = serializers.EmailField(required=False, allow_blank=True, default="")
    phone = serializers.CharField(max_length=30, required=False, allow_blank=True, default="")
    address = serializers.CharField(max_length=1000, required=False, allow_blank=True, default="")
    language = serializers.ChoiceField(choices=User.Language.choices, default=User.Language.DUTCH)

    def validate_phone(self, value):
        if not value:
            return ""
        return clean_phone(value, ("NL", "CW", "AW", "BQ", "SX", "SR"))

    def validate(self, attrs):
        email = attrs["email"].strip().lower()
        attrs["email"] = email
        attrs["user"] = User.objects.filter(email__iexact=email).first() if email else None

        # A known address means a known person: the invoice goes on the account
        # they already have. But only if that account really is a customer.
        user = attrs["user"]
        if user is not None and (
            user.role != User.Role.CUSTOMER or user.is_staff or not user.is_active
        ):
            raise serializers.ValidationError(
                {"email": "This e-mail address belongs to an account that cannot be invoiced."}
            )
        return attrs

    def create(self, validated_data):
        with transaction.atomic():
            user = validated_data["user"] or self._new_user(validated_data)
            return Package.objects.create(
                user=user,
                tracking_number=_free_tracking_number(user),
                delivery_address_text=validated_data["address"].strip(),
            )

    def _new_user(self, data):
        email = data["email"] or f"{uuid.uuid4().hex}@{NO_EMAIL_DOMAIN}"
        first_name, _, last_name = " ".join(data["name"].split()).partition(" ")
        user = User(
            username=email,
            email=email,
            first_name=first_name,
            last_name=last_name,
            phone_number=data["phone"],
            language=data["language"],
        )
        user.set_unusable_password()
        try:
            # Its own savepoint, so a clash can be answered as a normal 400.
            with transaction.atomic():
                user.save()
        except IntegrityError as error:
            raise serializers.ValidationError(
                {"email": "An account with this e-mail address already exists."}
            ) from error
        return user


def _free_tracking_number(user):
    """PLSM-I00042 for customer 42, then -2, -3 ... for their next invoices."""
    base = f"PLSM-I{user.customer_number or user.pk:05d}"
    candidate, suffix = base, 2
    while Package.objects.filter(tracking_number__iexact=candidate).exists():
        candidate = f"{base}-{suffix}"
        suffix += 1
    return candidate
