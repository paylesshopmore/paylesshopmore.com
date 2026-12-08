"""Phone numbers are stored in one form: E.164 ("+31622836446").

People type local numbers ("06 22836446"), so the caller says which countries
a number without "+" may belong to. Checked with `phonenumbers`, the Python
port of Google's libphonenumber.

Lenient on purpose: a number is refused only when no number of that country has
that length. A strict "is this range in use" check would turn away real island
numbers whenever the library's tables are behind.
"""

import phonenumbers
from rest_framework import serializers

MESSAGE = "Enter a valid phone number, for example +599 9 512 3456."


def to_e164(text, regions=("NL",)):
    """`text` as E.164, or None when it is not a phone number anywhere in `regions`."""
    text = (text or "").strip()
    # "0031 6 ..." is "+31 6 ...".
    if text.startswith("00"):
        text = "+" + text[2:]

    possible = []
    for region in regions:
        try:
            number = phonenumbers.parse(text, region)
        except phonenumbers.NumberParseException:
            continue
        # A number really in use wins; one that only has a fitting length is
        # kept in case no country does better.
        if phonenumbers.is_valid_number(number):
            return phonenumbers.format_number(number, phonenumbers.PhoneNumberFormat.E164)
        if phonenumbers.is_possible_number(number):
            possible.append(number)
    if possible:
        return phonenumbers.format_number(possible[0], phonenumbers.PhoneNumberFormat.E164)
    return None


def clean_phone(text, regions=("NL",)):
    """For a serializer: the E.164 form, or a ValidationError."""
    number = to_e164(text, regions)
    if number is None:
        raise serializers.ValidationError(MESSAGE)
    return number
