"""The dashboard's Settings > Notifications page: internal alert e-mail.

    GET /api/staff/notification-settings/
        {"recipient": "info@paylesshopmore.com",
         "alerts": [{"key": "...", "label": "...", "description": "...", "email": true}]}

    PUT /api/staff/notification-settings/   {"alerts": {"new_booking": false}}
        Switch alerts on or off. ADMINS ONLY (read and write).

The recipient is read-only: every internal alert goes to one shared inbox
(notifications/internal_alerts.py). Only the on/off switches are saved.
"""

import logging

from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView

from notifications import internal_alerts
from notifications.models import InternalAlertSettings

from .permissions import IsAdmin

logger = logging.getLogger(__name__)


def state():
    current = internal_alerts.toggles()
    return {
        "recipient": internal_alerts.SHARED_INBOX,
        "alerts": [
            {"key": key, "label": label, "description": description, "email": current[key]}
            for key, (label, description) in internal_alerts.ALERTS.items()
        ],
    }


class NotificationSettingsView(APIView):
    permission_classes = [IsAdmin]

    def get(self, request):
        return Response(state())

    def put(self, request):
        changes = request.data.get("alerts")
        if not isinstance(changes, dict):
            return Response({"alerts": ["Send an object of alert keys."]}, status=status.HTTP_400_BAD_REQUEST)

        for key, value in changes.items():
            if key not in internal_alerts.ALERTS:
                return Response({"alerts": [f"Unknown alert: {key}"]}, status=status.HTTP_400_BAD_REQUEST)
            # A real true/false only: "false" as a string must not count as on.
            if not isinstance(value, bool):
                return Response({key: ["Must be true or false."]}, status=status.HTTP_400_BAD_REQUEST)

        row = InternalAlertSettings.load()
        row.email_toggles = {**row.email_toggles, **changes}
        row.updated_by = request.user
        row.save()
        logger.info("Internal alert e-mail settings changed by user %s: %s", request.user.pk, changes)
        return Response(state())
