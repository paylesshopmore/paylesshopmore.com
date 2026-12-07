"""Who a worker is: keeping their name and e-mail address trustworthy.

Three rules, all enforced here or by what is here:

1. A warehouse worker cannot change their own name or e-mail address, or
   delete their account. An admin or a warehouse manager does that.
2. Every change to a staff account's name or e-mail address is written to the
   audit trail (FloorEvent), with the old and new value and who did it.
3. A history record keeps the name the person had WHEN IT HAPPENED
   (KeepsNames), so renaming somebody later does not rewrite the past.

This module imports no models at the top, because accounts/models.py imports
it.
"""


def display_name(user):
    """The name to write on a record: full name, else e-mail, else the id."""
    if user is None:
        return ""
    return user.get_full_name() or user.email or f"#{user.pk}"


class KeepsNames:
    """Mixin for history models: copies a person's name onto the row.

    `NAMES` maps a foreign key to the column that keeps the name, for example
    {"user": "user_name"}. The column is filled once, while it is still empty,
    and never updated after that.

    Put it FIRST in the bases: class Thing(KeepsNames, models.Model).
    """

    NAMES = {}

    def save(self, *args, **kwargs):
        for relation, column in self.NAMES.items():
            if not getattr(self, column) and getattr(self, f"{relation}_id"):
                setattr(self, column, display_name(getattr(self, relation)))
        return super().save(*args, **kwargs)


def identity_is_locked(user):
    """May this person NOT change their own name and e-mail address?

    True for warehouse workers. Everything they scan and fill in is signed
    with that identity, so it is not theirs to edit.
    """
    from .models import User

    return user.role == User.Role.WAREHOUSE and not user.is_superuser


def record_identity_change(target, actor, *, old_name, old_email):
    """Write a name or e-mail change on a staff account to the audit trail.

    Call it after the save, with the values from before. Customers are left
    out: this trail is about who the people doing the work are.
    """
    from .models import FloorEvent, User

    if target.role == User.Role.CUSTOMER:
        return None

    changes = {}
    if old_name != target.get_full_name():
        changes.update(from_name=old_name, to_name=target.get_full_name())
    if (old_email or "").lower() != (target.email or "").lower():
        changes.update(from_email=old_email, to_email=target.email)
    if not changes:
        return None

    return FloorEvent.objects.create(
        kind=FloorEvent.Kind.IDENTITY_CHANGED, user=target, actor=actor, details=changes
    )


def record_erasure(target, actor, *, old_name):
    """Note that an admin erased a staff account (User.anonymise).

    Separate from record_identity_change because anonymise() turns the
    account into a customer, which that function skips. The old e-mail
    address is deliberately not kept: erasing is meant to remove it.
    """
    from .models import FloorEvent

    return FloorEvent.objects.create(
        kind=FloorEvent.Kind.IDENTITY_CHANGED,
        user=target,
        actor=actor,
        details={"from_name": old_name, "to_name": target.get_full_name()},
    )
