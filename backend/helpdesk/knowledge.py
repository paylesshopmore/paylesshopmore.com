"""What the AI is told about the company, built fresh for every question.

Three sources, all editable without a code change:

    KnowledgeEntry (use_for_ai)  facts and FAQ answers
    contact_details()            customer service phone and e-mail
    HelpdeskSettings             opening hours, and whether we are open now

Prices are NOT in here: those only come from the calculator tool.
"""

import re

from accounts.models import SiteSettings

from . import availability
from .models import HelpdeskSettings, KnowledgeEntry

LANGUAGES = ("nl", "en", "pap")
# Every character is sent (and paid for) with every question, so the knowledge
# base has a ceiling. The dashboard refuses a save that would go over it,
# rather than silently dropping facts here.
MAX_AI_CHARACTERS = 30_000

DAY_NAMES = dict(zip(availability.DAYS, ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]))


def contact_details(config=None):
    """The official customer service details: the helpdesk's own if set,
    otherwise the company's (the ones printed on invoices).

    A Dutch number written as "010 310 5317" is returned with the country code
    ("+31 10 310 5317"), because most customers call from the islands.
    """
    config = config or HelpdeskSettings.load()
    company = SiteSettings.load()
    phone = (config.support_phone or company.company_phone or "").strip()
    if phone.startswith("0") and not phone.startswith("00"):
        phone = f"+31 {phone[1:].lstrip()}"
    # tel: links want digits only, with a leading + (00 means the same).
    digits = re.sub(r"[^\d+]", "", phone.replace("(0)", ""))
    if digits.startswith("00"):
        digits = "+" + digits[2:]
    return {
        "phone": phone,
        "phone_href": f"tel:{digits}" if digits else "",
        "email": config.support_email or company.company_email,
    }


def in_language(entry, language):
    """(question, answer) in `language`, else English, Dutch or Papiamentu."""
    for code in (language, "en", "nl", "pap"):
        question, answer = getattr(entry, f"question_{code}", ""), getattr(entry, f"answer_{code}", "")
        if question and answer:
            return question, answer
    return "", ""


def size_for_ai(entry):
    """How many characters this entry adds to the AI's instructions, at most."""
    return max(len(getattr(entry, f"question_{c}")) + len(getattr(entry, f"answer_{c}")) for c in LANGUAGES)


def _hours_lines(config):
    state = availability.status(config)
    if not state["configured"]:
        return ["- Opening hours of customer service: not published. Do not guess them."]
    week = ", ".join(
        f"{DAY_NAMES[day]} {config.weekly_hours[day]['open']}-{config.weekly_hours[day]['close']}"
        for day in availability.DAYS
        if day in config.weekly_hours
    )
    now = "OPEN now" if state["open_now"] else "CLOSED now (the visitor can leave a message)"
    lines = [f"- Customer service by people ({config.get_timezone_display()} time): {week}. It is {now}."]
    if config.closed_dates:
        lines.append(f"- Closed on these dates: {', '.join(config.closed_dates[:20])}.")
    return lines


def facts_for_ai(language="en"):
    """The FACTS block of the assistant's instructions, as plain text."""
    config = HelpdeskSettings.load()
    contact = contact_details(config)
    lines = [f"- Contact: phone {contact['phone']}, e-mail {contact['email']}."]
    lines += _hours_lines(config)
    for entry in KnowledgeEntry.objects.filter(use_for_ai=True):
        question, answer = in_language(entry, language)
        if answer:
            lines.append(f"- {question}: {answer}")
    return "\n".join(lines) + "\n"
