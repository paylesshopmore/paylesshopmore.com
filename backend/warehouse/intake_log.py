"""The history of intake sheets: who did what, and when.

Package work already has PackageActivity. An intake sheet often has no package
yet, so it has its own trail, shown with the rest in the warehouse manager's
activity log (manager.py).

Call record() inside the same transaction as the change it describes.
"""

from .models import IntakeActivity

Action = IntakeActivity.Action


def record(sheet, user, action, description=""):
    """One line of history. `user` is the signed-in account (request.user),
    never anything the browser sent."""
    return IntakeActivity.objects.create(
        sheet=sheet,
        # Copied: the number must still read right if the sheet is deleted.
        reference=sheet.reference,
        user=user,
        action=action,
        description=description[:500],
    )
