"""Do the numbers on a supplier invoice add up? Decimal arithmetic only.

READ THIS FIRST
---------------
Nothing in this file uses `float`, and nothing here calls the AI. The AI only
READS the numbers; this file CHECKS them. That keeps the maths exact:

    >>> 0.1 + 0.2            # float: 0.30000000000000004
    >>> Decimal("0.1") + Decimal("0.2")   # 0.3

What is checked (each problem becomes one entry in the returned list):

  line_math       quantity x unit price - discount = the line's net amount
  line_sum        the lines (minus a document discount) add up to "total excl. VAT"
  rate_base       per VAT rate: the lines at that rate add up to the printed base
  rate_vat        per VAT rate: base x rate % = the printed VAT (within rounding)
  vat_sum         the VAT of all rates adds up to "total VAT"
  base_sum        the bases of all rates add up to "total excl. VAT"
  total           total excl. VAT + total VAT = total incl. VAT

Rounding: shops round to whole cents at different moments (per line, per rate,
or once at the end), so two honest invoices can differ by a cent or two.
`tolerance()` allows that and nothing more; a bigger difference is a mismatch
that a person must look at.

Credit notes carry NEGATIVE amounts, and every check works the same way on
negative numbers: -10.00 + -2.10 = -12.10.

Worked example (mixed rates):

    line 1   100.00 at 21 %      line 2   50.00 at 9 %
    breakdown: 21 %: base 100.00 vat 21.00 ; 9 %: base 50.00 vat 4.50
    total excl 150.00 + total vat 25.50 = total incl 175.50     -> no problems
"""

import re
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

CENT = Decimal("0.01")
MAX_ABS = Decimal("99999999999.99")  # fits the money columns

# Strings such as "1.370,48", "1,370.48", "€ 12,50", "-12.5", "(12.50)", "12,50-".
_NUMBER = re.compile(r"[^\d,.\-()]")


def parse_amount(value):
    """Turn what was printed into a Decimal, or None when it is not readable.

    Handles European ("1.370,48") and English ("1,370.48") notation, currency
    signs, a trailing minus ("12,50-") and accounting brackets ("(12.50)").
    Never raises. A number with a separator that cannot be placed ("1.2.3")
    is None, not a guess.

        parse_amount("1.370,48")  -> Decimal("1370.48")
        parse_amount("1,370.48")  -> Decimal("1370.48")
        parse_amount("12,5")      -> Decimal("12.5")
        parse_amount("1.370")     -> Decimal("1370")   (3 digits after the only
                                                        separator = thousands)
        parse_amount("abc")       -> None
    """
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, Decimal):
        return value if value.is_finite() else None
    if isinstance(value, int):
        return Decimal(value)
    if isinstance(value, float):
        # A float should not reach us (the AI sends strings), but if one does,
        # go through its shortest text form instead of its binary value.
        return parse_amount(repr(value))
    text = str(value).strip()
    if not text:
        return None

    negative = False
    if text.startswith("(") and text.endswith(")"):
        negative, text = True, text[1:-1]
    if text.endswith("-"):
        negative, text = True, text[:-1]
    text = _NUMBER.sub("", text)
    if text.startswith("-"):
        negative = not negative  # "(-5)" is a double negative; keep it simple
        text = text[1:]
    if "-" in text or "(" in text or ")" in text or not text:
        return None

    last_comma, last_dot = text.rfind(","), text.rfind(".")
    if last_comma != -1 and last_dot != -1:
        # Both present: the one that comes last is the decimal mark.
        decimal_mark = "," if last_comma > last_dot else "."
    elif last_comma != -1 or last_dot != -1:
        mark = "," if last_comma != -1 else "."
        parts = text.split(mark)
        if len(parts) > 2:
            # "1.234.567": the mark repeats, so it is a thousands separator.
            decimal_mark = None
        elif len(parts[1]) == 3 and parts[0] not in ("", "0"):
            decimal_mark = None  # "1.370" = one thousand three hundred seventy
        else:
            decimal_mark = mark
    else:
        decimal_mark = None

    if decimal_mark is None:
        digits = text.replace(",", "").replace(".", "")
    else:
        other = "." if decimal_mark == "," else ","
        whole, _, fraction = text.rpartition(decimal_mark)
        if other in fraction or decimal_mark in whole:
            return None
        digits = whole.replace(other, "") + "." + fraction
    try:
        number = Decimal(digits)
    except InvalidOperation:
        return None
    if not number.is_finite() or abs(number) > MAX_ABS:
        return None
    return -number if negative else number


def money(value):
    """Round to whole cents, half up (what invoices do): 2.345 -> 2.35."""
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


def parse_rate(value):
    """A VAT rate as a Decimal percentage: "21%" -> 21, "9,0" -> 9, "0" -> 0.
    None when unreadable or not between 0 and 100."""
    if isinstance(value, str):
        value = value.replace("%", "").strip()
    rate = parse_amount(value)
    if rate is None or rate < 0 or rate > 100:
        return None
    return rate.normalize() if rate != rate.to_integral() else rate.to_integral()


def rate_key(rate):
    """The text used to group by rate: Decimal("21.0") and Decimal("21") are one."""
    return format(rate.normalize(), "f") if rate else "0"


def tolerance(number_of_parts=1):
    """How many cents of rounding difference is acceptable.

    One cent for a single rounded number; one more cent for every two parts
    that were each rounded on their own, never more than five cents."""
    extra = max(0, (number_of_parts - 1) // 2)
    return min(CENT * (1 + extra), CENT * 5)


def _problem(code, field, message, expected, actual):
    difference = actual - expected
    return {
        "code": code,
        "field": field,
        "message": message,
        "expected": str(money(expected)),
        "actual": str(money(actual)),
        "difference": str(money(difference)),
    }


def line_tolerance(quantity):
    """Rounding allowed on ONE line: quantity x unit price - discount against the printed line amount.

    A printed unit price is usually rounded to 2 decimals (9.99 for 9.9949), and
    that rounding is multiplied by the quantity: half a cent per unit, plus a cent
    for the rounding of the line amount itself."""
    return abs(quantity or Decimal(1)) * Decimal("0.005") + CENT


def _near(a, b, allowed):
    return abs(a - b) <= allowed


def _line_values(line):
    return {
        "quantity": parse_amount(line.get("quantity")),
        "unit_price": parse_amount(line.get("unit_price")),
        "discount": parse_amount(line.get("discount")) or Decimal(0),
        "net": parse_amount(line.get("net_amount")),
        "rate": parse_rate(line.get("vat_rate")),
    }


def reconcile(*, lines, breakdown, total_excl, total_vat, total_incl, document_discount=None):
    """Check one invoice. All arguments are as stored (strings or Decimals).

    Returns a list of problems, empty when everything adds up. Each problem is
    {"code", "field", "message", "expected", "actual", "difference"}.
    Anything missing is skipped here: a missing value is reported by
    checks.py as "missing", not as a maths error.
    """
    problems = []
    lines = lines or []
    breakdown = breakdown or []
    excl, vat, incl = parse_amount(total_excl), parse_amount(total_vat), parse_amount(total_incl)
    doc_discount = parse_amount(document_discount) or Decimal(0)

    # --- the lines ---
    line_nets = []
    per_rate_lines = {}
    for number, line in enumerate(lines, start=1):
        values = _line_values(line)
        net = values["net"]
        if net is None:
            continue
        line_nets.append(net)
        if values["quantity"] is not None and values["unit_price"] is not None:
            expected = values["quantity"] * values["unit_price"] - values["discount"]
            if not _near(expected, net, line_tolerance(values["quantity"])):
                problems.append(
                    _problem(
                        f"line_math:{number}",
                        "lines",
                        f"Line {number}: quantity x price - discount does not equal the line amount.",
                        expected,
                        net,
                    )
                )
        if values["rate"] is not None:
            per_rate_lines.setdefault(rate_key(values["rate"]), []).append(net)

    if line_nets and excl is not None:
        expected = sum(line_nets, Decimal(0)) - doc_discount
        if not _near(expected, excl, tolerance(len(line_nets))):
            problems.append(
                _problem(
                    "line_sum",
                    "total_excl",
                    "The lines (less any discount) do not add up to the total excluding VAT."
                    + (
                        " A shipping or other cost on the invoice may be missing from the lines: check the document."
                        if excl > expected
                        else ""
                    ),
                    expected,
                    excl,
                )
            )

    # --- the VAT breakdown, per rate ---
    printed = {}
    for row in breakdown:
        rate = parse_rate(row.get("rate"))
        base, row_vat = parse_amount(row.get("base")), parse_amount(row.get("vat"))
        if rate is None:
            continue
        key = rate_key(rate)
        entry = printed.setdefault(key, {"rate": rate, "base": Decimal(0), "vat": Decimal(0), "has_base": False})
        if base is not None:
            entry["base"] += base
            entry["has_base"] = True
        if row_vat is not None:
            entry["vat"] += row_vat

    for key, entry in printed.items():
        parts = len(per_rate_lines.get(key, [])) or 1
        if key in per_rate_lines and entry["has_base"]:
            lines_base = sum(per_rate_lines[key], Decimal(0))
            # A document discount cannot be pinned on one rate, so a rate's
            # lines are only compared when there is no document discount.
            if doc_discount == 0 and not _near(lines_base, entry["base"], tolerance(parts)):
                problems.append(
                    _problem(
                        f"rate_base:{key}",
                        "vat_breakdown",
                        f"The lines at {key}% do not add up to the amount printed for {key}%.",
                        lines_base,
                        entry["base"],
                    )
                )
        if entry["has_base"]:
            expected_vat = money(entry["base"] * entry["rate"] / 100)
            if not _near(expected_vat, entry["vat"], tolerance(parts)):
                problems.append(
                    _problem(
                        f"rate_vat:{key}",
                        "vat_breakdown",
                        f"{key}% of the base does not equal the VAT printed for {key}%.",
                        expected_vat,
                        entry["vat"],
                    )
                )

    # A rate used on the lines but missing from the printed breakdown.
    if printed:
        for key in per_rate_lines:
            if key not in printed:
                lines_base = sum(per_rate_lines[key], Decimal(0))
                rate = parse_rate(key)
                problems.append(
                    _problem(
                        f"rate_missing:{key}",
                        "vat_breakdown",
                        f"The lines use {key}% VAT but the VAT breakdown has no {key}% row.",
                        money(lines_base * rate / 100),
                        Decimal(0),
                    )
                )

    if printed and vat is not None:
        expected = sum((entry["vat"] for entry in printed.values()), Decimal(0))
        if not _near(expected, vat, tolerance(len(printed))):
            problems.append(
                _problem(
                    "vat_sum",
                    "total_vat",
                    "The VAT of all rates does not add up to the total VAT.",
                    expected,
                    vat,
                )
            )
    if printed and excl is not None and all(entry["has_base"] for entry in printed.values()):
        expected = sum((entry["base"] for entry in printed.values()), Decimal(0))
        if not _near(expected, excl, tolerance(len(printed))):
            problems.append(
                _problem(
                    "base_sum",
                    "total_excl",
                    "The amounts per VAT rate do not add up to the total excluding VAT.",
                    expected,
                    excl,
                )
            )

    # --- the totals ---
    if excl is not None and vat is not None and incl is not None:
        expected = excl + vat
        if not _near(expected, incl, tolerance()):
            problems.append(
                _problem(
                    "total",
                    "total_incl",
                    "Total excluding VAT plus VAT does not equal the total including VAT.",
                    expected,
                    incl,
                )
            )
    return problems


def breakdown_from_lines(lines):
    """The VAT breakdown the lines imply, as the same list shape the invoice
    prints: [{"rate": "21", "base": "100.00", "vat": "21.00"}]. Used to fill
    in or compare against a breakdown the AI could not read."""
    bases = {}
    for line in lines or []:
        values = _line_values(line)
        if values["net"] is None or values["rate"] is None:
            continue
        key = rate_key(values["rate"])
        bases[key] = bases.get(key, Decimal(0)) + values["net"]
    rows = []
    for key in sorted(bases, key=lambda item: Decimal(item), reverse=True):
        rate = parse_rate(key)
        rows.append({"rate": key, "base": str(money(bases[key])), "vat": str(money(bases[key] * rate / 100))})
    return rows
