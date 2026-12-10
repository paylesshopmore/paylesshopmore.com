"""Turning a released intake sheet into the e-mail that lands on a desk.

Plain text, and the whole sheet rather than a link to it. That is the opposite
of the choice notifications/messages.py makes for customers, and deliberately:
a customer's e-mail is a nudge towards a page they are already signed in to,
while this one is read on a phone in a warehouse by somebody who needs the
colli count before they have found a laptop. The link is there too, at the
bottom, for the half of the job that needs the dashboard.

English, like every other e-mail the system sends, with the Dutch words from
the paper form kept where they are what people actually say - Ophalen,
Palletdoos, colli. Somebody comparing the mail against the clipboard should be
able to read down both at once.

Kept apart from tasks.py so that what a message says can be tested without an
outbox, and apart from models.py so that a wording change is not a migration.
"""

from django.conf import settings

from .models import IntakeSheet, measurement_totals

# What a Ja / Nee box reads as when nobody ticked it. Said out loud rather
# than left blank: a silent gap in a damage report looks like "no damage".
NOT_CHECKED = "not checked"

CHECK_WORDS = {
    IntakeSheet.Check.YES: "Ja",
    IntakeSheet.Check.NO: "Nee",
    "": NOT_CHECKED,
}


def _yes_no(value):
    return "Ja" if value else "Nee"


def _check(value):
    return CHECK_WORDS.get(value, NOT_CHECKED)


def _blank(value):
    """A dash for anything the sheet leaves empty.

    An empty line after a label reads as a rendering fault; a dash reads as a
    person who had nothing to write there.
    """
    text = "" if value is None else str(value).strip()
    return text or "-"


def _packaging(sheet):
    """Verpakking, with the write-in line folded into it."""
    if sheet.packaging == IntakeSheet.Packaging.OTHER:
        return _blank(sheet.packaging_other)

    return sheet.get_packaging_display() if sheet.packaging else "-"


def _measurement_lines(sheet):
    """The measured lines and their totals, or nothing when there are none.

    Sheets released before measuring existed have no lines, and a heading
    over an empty table would read as measurements that got lost.
    """
    measured = list(sheet.measurements.all())
    if not measured:
        return []

    lines = ["Measurements"]

    for line in measured:
        size = " x ".join(
            _blank(value) for value in (line.length_cm, line.width_cm, line.height_cm)
        )
        kind = (
            f" {line.get_packaging_display().lower()}" if line.packaging else ""
        )
        text = f"  {line.quantity}{kind} - {size} cm - {_blank(line.weight_kg)} kg each"
        if line.note:
            text += f" ({line.note})"
        lines.append(text)

    totals = measurement_totals(measured, sheet.freight)
    lines.append(
        f"  Total: {_blank(totals['colli'])} colli, "
        f"{_blank(totals['volume_m3'])} m3, {_blank(totals['weight_kg'])} kg"
    )
    # By the sheet's own transport: sea and air weigh a cubic metre differently.
    if sheet.freight:
        freight = sheet.get_freight_display().lower()
        lines += [
            f"  Volumetric weight ({freight}): {_blank(totals['volumetric_weight_kg'])} kg",
            f"  Chargeable weight ({freight}): {_blank(totals['chargeable_weight_kg'])} kg",
        ]
    else:
        lines.append("  Chargeable weight: - (no transport chosen)")

    if sheet.package_id and sheet.package.weight_kg is not None:
        lines.append(f"  Declared on the shipment: {sheet.package.weight_kg} kg")

    lines.append("")
    return lines


def subject_for(sheet):
    """The subject line.

    Leads with the word that makes it findable in a full inbox, then the
    sheet's own name, then where it is going - which is how somebody decides
    whether this one is theirs without opening it.
    """
    # A correction has to be findable as one in a list of subject lines,
    # which is why this leads rather than trails: somebody scanning an inbox
    # reads the first few words of each line and nothing else.
    lead = "Intake sheet" if sheet.revision <= 1 else "CORRECTED intake sheet"

    parts = [f"{lead} {sheet.label}"]

    destination = sheet.destination.strip()
    if destination:
        parts.append(destination)

    return " - ".join(parts)


def body_for(sheet):
    """The plain-text body: the whole sheet, in the order of the paper form.

    Read top to bottom it is the clipboard. The one thing added is the line
    about damage, which is repeated near the top when there is any, because a
    damaged consignment changes what the reader does before they have got as
    far as the checks.
    """
    released_by = ""
    if sheet.released_by is not None:
        released_by = (
            sheet.released_by_signature or sheet.released_by.get_full_name() or sheet.released_by.email
        )

    signed = sheet.employee_name.strip() or released_by

    if sheet.revision <= 1:
        lines = [
            f"Intake sheet {sheet.label} has been released by the warehouse.",
            "",
        ]
    else:
        # Said twice - the opening line and the version number - because these
        # get printed and carried around, and a sheet on a desk has to be
        # checkable against one in an inbox.
        lines = [
            f"Intake sheet {sheet.label} has been CORRECTED by the warehouse.",
            "",
            f"This is version {sheet.revision} and it replaces the copy sent "
            "earlier. Work from this one.",
            "",
        ]

    if sheet.damage_present == IntakeSheet.Check.YES:
        lines += [
            "This consignment was received DAMAGED. See the checks below.",
            "",
        ]

    lines += [
        "Collection",
        f"  Ophalen: {_yes_no(sheet.pickup)}",
        f"  Verdieping: {_yes_no(sheet.upper_floor)}",
        f"  Werknemers: {_blank(sheet.employees)}",
        f"  Plaats van ophalen: {_blank(sheet.pickup_location)}",
        f"  Datum aanname goederen: {_blank(sheet.received_on)}",
        "",
        "Packing",
        f"  Inpakken: {_yes_no(sheet.packing_required)}",
        f"  Palletdoos: {_yes_no(sheet.pallet_box)}",
        f"  Aantal kuub: {_blank(sheet.volume_m3)} m3",
        "",
        "Checks",
        f"  Goed ingepakt: {_check(sheet.packed_well)}",
        f"  Schade aanwezig: {_check(sheet.damage_present)}",
        f"  Adreslabel aanwezig: {_check(sheet.address_label_present)}",
        f"  Opmerkingen: {_blank(sheet.check_notes)}",
        "",
        "Consignment",
        f"  Leverancier: {_blank(sheet.supplier)}",
        f"  Afzender: {_blank(sheet.sender)}",
        f"  Bestemming: {_blank(sheet.destination)}",
        f"  Ontvanger: {_blank(sheet.recipient)}",
        f"  Opmerkingen: {_blank(sheet.notes)}",
        "",
        "Goods",
        f"  Aantal colli: {_blank(sheet.colli_count)}",
        f"  Verpakking: {_packaging(sheet)}",
        f"  Afmetingen & gewicht: {_blank(sheet.dimensions_weight)}",
        (
            "  Transportwijze: "
            f"{sheet.get_freight_display() if sheet.freight else '-'}"
        ),
        "",
        *_measurement_lines(sheet),
        f"Naam werknemer: {_blank(signed)}",
    ]

    if sheet.booking_id:
        lines.append(f"Booking on file: #{sheet.booking_id}")
    if sheet.package_id:
        lines.append(f"Shipment on file: #{sheet.package_id}")

    lines += [
        "",
        "Open it in the dashboard to work on it:",
        # The warehouse address rather than /dashboard, because this mail goes
        # to the floor as well as the office and only this one opens for both.
        f"{settings.FRONTEND_URL}/warehouse/intake?sheet={sheet.pk}",
        "",
        "PayLesShopMore.com",
    ]

    return "\n".join(lines)


def alert_body_for(sheet):
    """The internal alert e-mail for a submitted intake.

    Short on purpose: who, what, when and a link. The full sheet is one click
    away in the dashboard, where it can also be reviewed and assigned.
    """
    from django.utils import timezone

    submitter = ""
    if sheet.released_by is not None:
        submitter = sheet.released_by.get_full_name() or sheet.released_by.email
    submitter = submitter or sheet.employee_name.strip() or "unknown"

    submitted_at = sheet.released_at or timezone.now()
    when = timezone.localtime(submitted_at).strftime("%d-%m-%Y %H:%M")

    kind = "submitted" if sheet.revision <= 1 else f"re-submitted (version {sheet.revision})"
    damage = ["This consignment was received DAMAGED.", ""] if sheet.damage_present == IntakeSheet.Check.YES else []
    return "\n".join(
        [
            f"A warehouse intake has been {kind}.",
            "",
            *damage,
            f"Intake number: {sheet.label}",
            f"Submitted by:  {submitter}",
            f"Submitted at:  {when}",
            "",
            "Open it in the dashboard:",
            f"{settings.FRONTEND_URL}/warehouse/intake?sheet={sheet.pk}",
            "",
            "PayLesShopMore.com",
        ]
    )
