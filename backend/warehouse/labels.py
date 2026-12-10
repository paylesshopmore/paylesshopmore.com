"""Package labels: one per piece (colli) of an intake, built from saved data.

A "piece" is a Measurement row of the sheet - the same record the Colli
section of the intake form edits. Nothing here writes to the database: a label
is a read of the saved piece, so printing or reprinting can never create,
change or duplicate a piece.

A row saved with quantity above 1 (older sheets, from before every physical
item had its own row) stands for that many identical items and gives that many
labels, all from the one record, numbered one after the other.

The label text itself is drawn by the browser (frontend, Dashboard/labels) at
the size of the configured stock, see settings.LABEL_WIDTH_MM / LABEL_HEIGHT_MM.
"""

from decimal import Decimal

from django.conf import settings

# The words printed when nobody has confirmed whose goods these are yet.
UNASSIGNED = "Klant nog niet toegewezen"

# What a piece must have before it can be printed.
REQUIRED = ("packaging", "length_cm", "width_cm", "height_cm", "weight_kg")


def _number(value):
    """325.00 -> "325", 12.50 -> "12,5": the Dutch way, no needless zeros."""
    text = format(Decimal(value).normalize(), "f")
    return text.replace(".", ",")


def problems_for(piece):
    """The fields of a piece that are missing or not above zero."""
    bad = []
    if not piece.packaging:
        bad.append("packaging")
    for field in REQUIRED[1:]:
        value = getattr(piece, field)
        if value is None or value <= 0:
            bad.append(field)
    return bad


def stock():
    """The label stock the Zebra is loaded with, in millimetres."""
    return {
        "width_mm": float(settings.LABEL_WIDTH_MM),
        "height_mm": float(settings.LABEL_HEIGHT_MM),
    }


def build(sheet, piece_id=None):
    """Every label of the sheet (or of one piece), in print order.

    Numbering is over the WHOLE sheet, so reprinting only the second box still
    says Colli 2/3.
    """
    pieces = list(sheet.measurements.all())
    total = sum(piece.quantity for piece in pieces)

    customer = sheet.customer
    name = ""
    if customer is not None:
        name = customer.get_full_name().strip() or customer.email
    received = sheet.received_on

    labels = []
    number = 0
    for index, piece in enumerate(pieces):
        bad = problems_for(piece)
        for _ in range(piece.quantity):
            number += 1
            if piece_id is not None and piece.pk != piece_id:
                continue
            labels.append(
                {
                    "piece": piece.pk,
                    "index": index,
                    "number": number,
                    "total": total,
                    "intake_number": sheet.label,
                    "heading": f"{sheet.label} · Colli {number}/{total}",
                    "customer_name": name,
                    "unassigned_text": "" if name else UNASSIGNED,
                    "packaging": (piece.get_packaging_display() or "").upper(),
                    "dimensions": (
                        " × ".join(
                            _number(v) for v in (piece.length_cm, piece.width_cm, piece.height_cm)
                        )
                        + " cm (L × B × H)"
                    )
                    if not {"length_cm", "width_cm", "height_cm"} & set(bad)
                    else "",
                    "weight": f"{_number(piece.weight_kg)} kg" if "weight_kg" not in bad else "",
                    "received_on": received.strftime("%d-%m-%Y") if received else "",
                    "problems": bad,
                    "ready": not bad,
                }
            )
    return labels


__all__ = ["build", "stock", "problems_for", "UNASSIGNED"]
