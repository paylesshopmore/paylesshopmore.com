"""What the offer builder sends, and what it gets back."""

from datetime import timedelta
from decimal import Decimal

from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework import serializers

from enquiries.models import QuoteRequest
from invoicing.calculation import is_credit
from invoicing.models import Invoice

from .models import MAX_VALID_DAYS, VALID_DAYS, Offer, OfferLine

User = get_user_model()

MAX_LINES = 60

WRONG_ACCOUNT = (
    "The e-mail address on the offer is not that account's. "
    "Choose the customer again, or remove the link."
)


class OfferLineSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=OfferLine.Kind.choices, default=OfferLine.Kind.CHARGE)
    # Blank is allowed for an adjustment, which then gets the standard wording.
    description = serializers.CharField(max_length=300, allow_blank=True, default="")
    amount = serializers.DecimalField(max_digits=12, decimal_places=2)


class OfferInputSerializer(serializers.Serializer):
    """Everything the builder sends, checked before anything is saved.

    Context the view must pass: "request", and "offer" when changing one.

    The rules that are about people:
      * only an admin may CHANGE the name on an offer - away from the name on
        the quote request it answers, or from the name already saved. Typing
        the name on a new blank offer is not a change.
      * only an admin may add or change a contractual adjustment (the same
        rule as on invoices).
    """

    quote = serializers.PrimaryKeyRelatedField(
        queryset=QuoteRequest.objects.all(), required=False, allow_null=True, default=None
    )
    # The account that will see it on its profile page, or nothing.
    customer = serializers.PrimaryKeyRelatedField(
        queryset=User.objects.filter(is_active=True),
        required=False, allow_null=True, default=None,
    )
    customer_name = serializers.CharField(max_length=300)
    customer_address = serializers.CharField(max_length=1000, allow_blank=True, default="")
    email = serializers.EmailField()
    language = serializers.ChoiceField(choices=Offer.Language.choices, default=Offer.Language.DUTCH)
    freight = serializers.ChoiceField(choices=Invoice.Freight.choices, default=Invoice.Freight.SEA)
    port_of_loading = serializers.CharField(max_length=100, allow_blank=True, default="")
    port_of_discharge = serializers.CharField(max_length=100, allow_blank=True, default="")
    goods_description = serializers.CharField(max_length=300, allow_blank=True, default="")
    pieces = serializers.IntegerField(
        min_value=0, max_value=100000, required=False, allow_null=True, default=None
    )
    weight_kg = serializers.DecimalField(
        max_digits=10, decimal_places=2, min_value=Decimal("0"),
        required=False, allow_null=True, default=None,
    )
    volume_m3 = serializers.DecimalField(
        max_digits=10, decimal_places=3, min_value=Decimal("0"),
        required=False, allow_null=True, default=None,
    )
    export_verified = serializers.BooleanField(default=False)
    # The days the price counts, when the office picks them.
    valid_from = serializers.DateField(required=False, allow_null=True, default=None)
    valid_until = serializers.DateField(required=False, allow_null=True, default=None)
    lines = OfferLineSerializer(many=True)

    def validate_valid_from(self, value):
        return self._pickable(value, "first")

    def validate_valid_until(self, value):
        return self._pickable(value, "last")

    def _pickable(self, value, which):
        if value is None:
            return value
        today = timezone.localdate()
        if value < today:
            raise serializers.ValidationError(f"The {which} day cannot be in the past.")
        if value > today + timedelta(days=MAX_VALID_DAYS):
            raise serializers.ValidationError(
                f"The {which} day can be at most {MAX_VALID_DAYS} days from today."
            )
        return value

    def validate_lines(self, value):
        if not value:
            raise serializers.ValidationError("Add at least one charge.")
        if len(value) > MAX_LINES:
            raise serializers.ValidationError(f"An offer can have at most {MAX_LINES} lines.")

        errors = []
        for number, line in enumerate(value, start=1):
            line["description"] = line["description"].strip()
            if line["kind"] == OfferLine.Kind.ADJUSTMENT:
                line["description"] = (
                    line["description"] or "Contractuele verrekening conform overeenkomst"
                )
                continue
            if not line["description"]:
                errors.append(f"Line {number}: a charge needs a description.")
            if line["amount"] < 0:
                errors.append(
                    f"Line {number}: a charge cannot be negative. Use a contractual "
                    "adjustment for money back."
                )
        if errors:
            raise serializers.ValidationError(errors)
        return value

    def validate(self, attrs):
        user = self.context["request"].user
        offer = self.context.get("offer")
        # An offer that answers a request keeps answering that one; one that
        # answers none yet may still be tied to one.
        quote = offer.quote if offer and offer.quote else attrs.get("quote")
        attrs["quote"] = quote

        first = attrs.get("valid_from") or timezone.localdate()
        last = attrs.get("valid_until")
        if last and last < first:
            raise serializers.ValidationError(
                {"valid_until": ["The last day cannot be before the first day."]}
            )

        account = attrs.get("customer")
        if account and not Offer.account_matches(account, attrs["email"]):
            raise serializers.ValidationError({"customer": [WRONG_ACCOUNT]})

        if not user.is_admin:
            if offer is not None:
                expected = offer.customer_name
            else:
                expected = quote.full_name if quote else None
            if expected and attrs["customer_name"] != expected:
                raise serializers.ValidationError(
                    {"customer_name": ["Only an admin can change the name on an offer."]}
                )

            def adjustments(lines):
                return [
                    (line["description"], line["amount"])
                    for line in lines
                    if line["kind"] == OfferLine.Kind.ADJUSTMENT
                ]

            saved = (
                [
                    {"kind": line.kind, "description": line.description, "amount": line.amount}
                    for line in offer.lines.all()
                ]
                if offer
                else []
            )
            if adjustments(attrs["lines"]) != adjustments(saved):
                raise serializers.ValidationError(
                    {"lines": ["Only an admin can add or change a contractual adjustment."]}
                )
        return attrs


class OfferSerializer(serializers.ModelSerializer):
    """An offer as the dashboard reads it. Read-only: changes go through
    OfferInputSerializer."""

    number = serializers.CharField(read_only=True)
    state = serializers.CharField(read_only=True)
    lines = serializers.SerializerMethodField()
    totals = serializers.SerializerMethodField()
    # The standard length of a price, for a draft without a picked last day.
    valid_days = serializers.SerializerMethodField()
    is_credit = serializers.SerializerMethodField()
    created_by_name = serializers.SerializerMethodField()
    # Whose profile page shows it (their name), or null.
    account_name = serializers.SerializerMethodField()
    # What this person may do with it. The server checks each again.
    can_edit = serializers.SerializerMethodField()
    can_rename = serializers.SerializerMethodField()

    class Meta:
        model = Offer
        fields = [
            "id", "number", "state", "status", "quote", "customer", "account_name",
            "customer_name", "customer_address", "email", "language",
            "freight", "port_of_loading", "port_of_discharge", "goods_description",
            "pieces", "weight_kg", "volume_m3", "export_verified", "vat_rate",
            "offer_date", "valid_from", "valid_until", "valid_days", "sent_at", "send_error",
            "lines", "totals", "is_credit",
            "created_at", "updated_at", "created_by_name", "can_edit", "can_rename",
        ]
        read_only_fields = fields

    def get_lines(self, offer):
        return [
            {"kind": line.kind, "description": line.description, "amount": str(line.amount)}
            for line in offer.lines.all()
        ]

    def get_totals(self, offer):
        return {key: str(value) for key, value in offer.totals().items()}

    def get_valid_days(self, offer):
        return VALID_DAYS

    def get_is_credit(self, offer):
        return is_credit(offer.totals()["total"])

    def get_created_by_name(self, offer):
        return str(offer.created_by) if offer.created_by_id else None

    def get_account_name(self, offer):
        return str(offer.customer) if offer.customer_id else None

    def get_can_edit(self, offer):
        return offer.status == Offer.Status.DRAFT

    def get_can_rename(self, offer):
        return bool(self.context["request"].user.is_admin)
