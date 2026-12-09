"""Trusted devices: a worker's own browser, remembered after a password sign-in.

The idea in one paragraph. A warehouse worker signs in with e-mail and password
on a browser nobody has seen before. The server hands that browser a long random
token in an HttpOnly cookie and keeps only its SHA-256 digest (TrustedDevice).
From then on the login screen on that browser shows the worker's name and a PIN
pad. A PIN is never checked unless the request carries a token that maps to a
live TrustedDevice of the worker whose PIN is being tried - so a PIN is worth
nothing on any other browser, which is what makes a short secret acceptable.

One cookie can hold the tokens of several workers (a shared phone), joined with
".", which is not part of the token alphabet and is a legal cookie character.
The cookie never holds anything but tokens; names come from the database.

What bounds guessing is the same as for the older floor PINs (floor.py): five
wrong tries lock the PIN, here for 15 minutes, and a password sign-in unlocks
it early. A device lasts 30 days from the last password sign-in.

Nothing here reads the request body or touches the session: the views do that.
"""

import hashlib
import secrets
from datetime import timedelta

from django.conf import settings
from django.utils import timezone

from . import floor
from .models import TrustedDevice, WarehousePin
from .signin_codes import refusal_reason

COOKIE = "plsm_trusted_devices"
SEPARATOR = "."
# A cookie that grows without end is a cookie a proxy refuses. Ten workers on
# one shared phone is already a lot.
MAX_TOKENS = 10

# Session key: how many seconds of idleness lock the warehouse (see
# WarehouseIdleMiddleware). Only set on sessions that can be unlocked again
# with a PIN, so a lock never strands somebody with no way back in.
LOCK_AFTER_KEY = "warehouse_lock_after"
# Session key: this password sign-in still owes a PIN before the warehouse opens.
PIN_SETUP_KEY = "pin_setup_required"


class PinNotAccepted(Exception):
    """Base class: the PIN did not sign anybody in."""


class NotTrusted(PinNotAccepted):
    """This browser is not trusted for that worker (or never was). Not counted
    against anybody's PIN: the PIN was never looked at."""


class NoPin(PinNotAccepted):
    """The worker has no PIN (a manager reset it, or it was never set)."""


class WrongPin(PinNotAccepted):
    def __init__(self, tries_left, locked):
        super().__init__("wrong pin")
        self.tries_left = tries_left
        self.locked = locked


class PinLocked(PinNotAccepted):
    """Too many wrong tries lately. Counted nowhere: nothing was compared."""


def _digest(token):
    # Plain SHA-256 is right for a 256-bit random token: there is nothing to
    # brute-force, so a slow hash would only make every request slower.
    return hashlib.sha256(token.encode()).hexdigest()


def trust_lifetime():
    return timedelta(days=settings.TRUSTED_DEVICE_DAYS)


def _tokens(request):
    raw = request.COOKIES.get(COOKIE, "")
    tokens = [t for t in raw.split(SEPARATOR) if t]
    return tokens[:MAX_TOKENS]


def _live(request):
    """(by_hash, devices): the cookie's tokens by digest, and the live devices
    they belong to. Expired and revoked ones are simply not there."""
    by_hash = {_digest(token): token for token in _tokens(request)}
    if not by_hash:
        return by_hash, []
    devices = list(
        TrustedDevice.objects.filter(
            token_hash__in=by_hash,
            revoked_at__isnull=True,
            expires_at__gt=timezone.now(),
        ).select_related("user")
    )
    return by_hash, devices


def device_for_user(request, user):
    """This browser's live trusted device for `user`, or None."""
    for device in _live(request)[1]:
        if device.user_id == user.pk:
            return device
    return None


def _label(user):
    return floor._short_name(user)


def workers_for(request):
    """The workers who may pick their name on this browser: [{id, name}].

    Name only, never an e-mail address. Empty for a browser that has no live
    token, so the list is not something anybody can fetch from elsewhere.
    """
    users = [d.user for d in _live(request)[1] if refusal_reason(d.user) is None]
    users.sort(key=lambda u: (u.first_name, u.last_name, u.pk))
    names = [_label(u) for u in users]
    return [
        {"id": u.pk, "name": f"{n} (#{u.pk})" if names.count(n) > 1 else n} for u, n in zip(users, names, strict=True)
    ]


def default_name(request):
    """A name for a new device, from the User-Agent: "Android phone"."""
    agent = request.META.get("HTTP_USER_AGENT", "")
    for needle, name in (
        ("iPhone", "iPhone"),
        ("iPad", "iPad"),
        ("Android", "Android device"),
        ("Windows", "Windows computer"),
        ("Macintosh", "Mac"),
        ("Linux", "Linux computer"),
    ):
        if needle in agent:
            return name
    return "Unknown device"


def trust(request, user, name=""):
    """Trust this browser for `user`, after a password sign-in.

    Returns (device, cookie_value, created). A browser that is already trusted
    for this worker keeps its token and gets a fresh 30 days; anything else
    gets a new token. The cookie value keeps the other workers' live tokens and
    drops dead ones.
    """
    by_hash, live = _live(request)
    now = timezone.now()
    expires_at = now + trust_lifetime()

    mine = next((d for d in live if d.user_id == user.pk), None)
    if mine is not None:
        mine.expires_at = expires_at
        mine.save(update_fields=["expires_at"])
        token, created = by_hash[mine.token_hash], False
    else:
        token = secrets.token_urlsafe(32)
        mine = TrustedDevice.objects.create(
            user=user,
            token_hash=_digest(token),
            name=(name or default_name(request)).strip()[:80] or "Unknown device",
            expires_at=expires_at,
        )
        created = True

    others = [by_hash[d.token_hash] for d in live if d.pk != mine.pk]
    return mine, SEPARATOR.join((others + [token])[-MAX_TOKENS:]), created


def set_cookie(response, value):
    # Strict: the cookie is only ever needed by requests the site makes itself.
    # The exception is a deployment whose API is on another site, where the
    # session cookie already has to be SameSite=None (see settings.py) and a
    # Strict cookie would never be sent at all.
    samesite = "None" if settings.SESSION_COOKIE_SAMESITE == "None" else "Strict"
    response.set_cookie(
        COOKIE,
        value,
        max_age=int(trust_lifetime().total_seconds()),
        httponly=True,
        secure=settings.SESSION_COOKIE_SECURE,
        samesite=samesite,
    )


def revoke(device):
    """Stop trusting a device, at once. False if it was already revoked."""
    return bool(TrustedDevice.objects.filter(pk=device.pk, revoked_at__isnull=True).update(revoked_at=timezone.now()))


def check_pin(request, worker_id, pin):
    """The (user, device) when `pin` is `worker_id`'s PIN and this browser is
    trusted for them. Otherwise one of the PinNotAccepted exceptions.

    The order matters. The browser is checked first and nothing is counted
    against a PIN when it fails: a stranger's request must not be able to use
    up a worker's five tries.
    """
    if not str(worker_id).isdigit():
        raise NotTrusted()
    devices = [d for d in _live(request)[1] if d.user_id == int(worker_id)]
    if not devices:
        raise NotTrusted()
    device = devices[0]
    return check_pin_for(device, pin)


def check_pin_for(device, pin):
    user = device.user
    if refusal_reason(user) is not None:
        raise NotTrusted()
    return _compare(user, device, (pin or "").strip())


def _compare(user, device, pin):
    floor.release_expired_lock(user)
    row = WarehousePin.objects.filter(user=user).first()
    if row is None:
        raise NoPin()
    if row.locked_at:
        raise PinLocked()

    if floor.looks_like_pin(pin) and floor.pin_matches(user, pin):
        TrustedDevice.objects.filter(pk=device.pk).update(last_used_at=timezone.now())
        return user, device

    row = WarehousePin.objects.get(user=user)
    # A malformed PIN is a wrong one, but it is not counted (it was never
    # compared), so it must not say "tries left" as though it were.
    raise WrongPin(
        tries_left=max(0, floor.MAX_PIN_ATTEMPTS - row.failed_attempts),
        locked=bool(row.locked_at),
    )


def pin_state(user):
    """(has_pin, locked) for the profile answer, with an ended lock released."""
    floor.release_expired_lock(user)
    row = WarehousePin.objects.filter(user=user).first()
    return row is not None, bool(row and row.locked_at)
