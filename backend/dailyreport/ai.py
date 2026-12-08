"""The short written summary on top of the report.

READ THIS FIRST
---------------
The AI only puts words around numbers the backend already worked out. It gets
counts and statuses - no names, addresses, message text or record numbers.
Its answer is checked before it is kept: at most three priorities, and no
figure that was not in what it was given. Anything wrong, and the report is
simply shown without a summary.
"""

import json
import logging
import re

from django.conf import settings

logger = logging.getLogger(__name__)

# What each section is, in the AI's words. Also the figures it may see.
FACTS = {
    "received": ("packages the warehouse received yesterday", ["count"]),
    "invoices": ("invoices not sent yet", ["count", "by_status", "overdue_count", "payment_days"]),
    "messages": ("customers waiting for a staff reply", ["count", "over_24_hours", "longest_hours"]),
    "unassigned": ("received packages with no customer", ["count", "with_suggestion"]),
    "delayed": ("delayed shipments (check_count: tracking needs checking, NOT delayed)", ["count", "check_count"]),
    "bookings": ("bookings needing attention", ["count", "confirmation_pending", "measurements_missing"]),
}

INSTRUCTIONS = """\
You write the morning summary for the staff of Pay Less Shop More, a shipping
company. You get verified figures as JSON. Write in plain English:
- "summary": two or three short sentences on the state of the work.
- "priorities": at most three short sentences on what to do first, most urgent
  first, for example "3 customer messages have been waiting for more than 24
  hours." Only things that need action; an empty list if nothing does.
Use only the figures given, written as digits. Never add, subtract or estimate
figures, and do not mention dates. A section marked unavailable is unknown:
say it could not be read, never that it is zero."""

SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": ["summary", "priorities"],
    "properties": {
        "summary": {"type": "string"},
        "priorities": {"type": "array", "items": {"type": "string"}},
    },
}


def facts(sections):
    """The figures the AI is given."""
    out = {}
    for name, section in sections.items():
        about, keys = FACTS[name]
        if not section.get("available"):
            out[name] = {"about": about, "unavailable": True}
        else:
            out[name] = {"about": about, **{key: section[key] for key in keys}}
    return out


def _numbers(value):
    if isinstance(value, bool):
        return set()
    if isinstance(value, int):
        return {value}
    if isinstance(value, dict):
        return set().union(set(), *map(_numbers, value.values()))
    return set()


def _check(answer, data):
    """The cleaned answer, or ValueError when it cannot be trusted."""
    text = str(answer["summary"]).strip()
    priorities = [str(line).strip() for line in answer["priorities"] if str(line).strip()][:3]
    if not text:
        raise ValueError("empty summary")
    # 24 is "more than 24 hours".
    allowed = _numbers(data) | {24}
    said = {int(n) for n in re.findall(r"\d+", " ".join([text, *priorities]))}
    if said - allowed:
        raise ValueError(f"figures not in the report: {sorted(said - allowed)}")
    return {"status": "ok", "text": text[:1000], "priorities": [line[:300] for line in priorities]}


def summarise(sections):
    """{"status": "ok"|"off"|"failed", "text", "priorities"}. Never raises."""
    empty = {"text": "", "priorities": []}
    if not getattr(settings, "OPENAI_API_KEY", ""):
        return {"status": "off", **empty}
    try:
        import openai

        data = facts(sections)
        options = {}
        if settings.ASSISTANT_AI_REASONING:
            options["reasoning"] = {"effort": settings.ASSISTANT_AI_REASONING}
        client = openai.OpenAI(api_key=settings.OPENAI_API_KEY, timeout=60.0)
        response = client.responses.create(
            model=settings.ASSISTANT_AI_MODEL,
            instructions=INSTRUCTIONS,
            input=[{"role": "user", "content": json.dumps(data)}],
            max_output_tokens=1500,
            store=False,
            text={"format": {"type": "json_schema", "name": "daily_summary", "schema": SCHEMA, "strict": True}},
            **options,
        )
        return _check(json.loads(response.output_text), data)
    except Exception:  # noqa: BLE001 - the report is shown without a summary
        logger.exception("Writing the daily report summary failed")
        return {"status": "failed", **empty}
