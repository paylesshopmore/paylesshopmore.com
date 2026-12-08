"""Is a person at customer service available right now?

The opening hours are stored as written ("Monday 09:00-17:00") together with
the time zone they are written in, and compared with the current time in that
zone. So summer and winter time take care of themselves.

The AI itself is always available; this is only about people.
"""

from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from django.utils import timezone

# Monday first, matching date.weekday() (Monday = 0).
DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
# How far ahead to look for the next opening. Longer than any holiday break.
LOOK_AHEAD_DAYS = 60


def _time(text):
    return datetime.strptime(text, "%H:%M").time()


def clean_weekly_hours(raw):
    """Check what an admin sent. Returns the tidy version, or raises ValueError.

    {"mon": {"open": "09:00", "close": "17:00"}, "tue": None}
        -> {"mon": {"open": "09:00", "close": "17:00"}}
    """
    if not isinstance(raw, dict):
        raise ValueError("Send the opening hours per day.")
    cleaned = {}
    for day, window in raw.items():
        if day not in DAYS:
            raise ValueError(f"Unknown day: {day}.")
        if not window:
            continue  # closed that day
        try:
            opens, closes = _time(window["open"]), _time(window["close"])
        except (KeyError, TypeError, ValueError):
            raise ValueError(f"Write the times for {day} as 09:00.") from None
        if opens >= closes:
            raise ValueError(f"The closing time for {day} must be after the opening time.")
        cleaned[day] = {"open": opens.strftime("%H:%M"), "close": closes.strftime("%H:%M")}
    return cleaned


def clean_closed_dates(raw):
    """["2026-12-26", "2026-12-25"] -> sorted, without doubles. Raises ValueError."""
    if not isinstance(raw, list) or len(raw) > 100:
        raise ValueError("Send at most 100 dates.")
    try:
        return sorted({date.fromisoformat(item).isoformat() for item in raw})
    except (TypeError, ValueError):
        raise ValueError("Write dates as 2026-12-25.") from None


def status(config, now=None):
    """The availability of `config` (a HelpdeskSettings) at `now`.

    Returns:
        configured  False while no hours are set: claim nothing either way
        open_now    True inside today's window
        closes_at   "17:00" when open
        next_open   {"date": "2026-12-14", "day": "mon", "time": "09:00"} when closed
    """
    result = {"configured": bool(config.weekly_hours), "open_now": False, "closes_at": None, "next_open": None}
    if not result["configured"]:
        return result

    local = (now or timezone.now()).astimezone(ZoneInfo(config.timezone))
    clock = local.time()

    for offset in range(LOOK_AHEAD_DAYS):
        day = local.date() + timedelta(days=offset)
        name = DAYS[day.weekday()]
        window = config.weekly_hours.get(name)
        if not window or day.isoformat() in config.closed_dates:
            continue
        if offset == 0:
            if _time(window["open"]) <= clock < _time(window["close"]):
                result.update(open_now=True, closes_at=window["close"])
                return result
            if clock >= _time(window["close"]):
                continue  # today is over
        result["next_open"] = {"date": day.isoformat(), "day": name, "time": window["open"]}
        return result
    return result
