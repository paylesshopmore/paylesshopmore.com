"""Which ways into the warehouse are open (settings.WAREHOUSE_EMAIL_PIN_ONLY).

Put OtherSignInWaysOpen on every view that is a way in other than e-mail and
PIN. The screens hide them too, but this is what actually refuses them.
"""

from django.conf import settings
from rest_framework.permissions import BasePermission


class OtherSignInWaysOpen(BasePermission):
    message = "This way of signing in is switched off. Use your e-mail address and PIN."

    def has_permission(self, request, view):
        return not settings.WAREHOUSE_EMAIL_PIN_ONLY
