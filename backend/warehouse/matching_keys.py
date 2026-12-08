"""Tidying a courier name and a tracking number so two records can be compared.

Kept apart from checks.py because models.py needs these when saving a sheet,
and checks.py needs the models.
"""

from tracking.normalize import InvalidTrackingNumber, normalize_tracking_number

# A label says "DHL Express", a worker types "dhl": the same courier.
COURIER_FAMILIES = (
    "postnl", "dhl", "dpd", "ups", "gls", "fedex", "usps", "amazon", "tnt", "bpost", "royalmail",
)


def tracking_key(value):
    """"8796 3229-7750" -> "879632297750". "" when it is not a tracking number."""
    try:
        return normalize_tracking_number(str(value or "")).replace("-", "")
    except InvalidTrackingNumber:
        return ""


def courier_key(value):
    """"Post NL" -> "postnl", "DHL Parcel" -> "dhl". "" when not given."""
    squashed = "".join(character for character in str(value or "").lower() if character.isalnum())
    for family in COURIER_FAMILIES:
        if squashed.startswith(family):
            return family
    return squashed[:40]


def same_courier(first, second):
    """Whether two courier keys can be the same courier. Unknown matches any."""
    return not first or not second or first == second
