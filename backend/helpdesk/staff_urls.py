"""The AI Helpdesk page's routes, mounted under /api/staff/helpdesk/."""

from django.urls import include, path
from rest_framework.routers import SimpleRouter

from . import staff_views

router = SimpleRouter()
router.register("tickets", staff_views.TicketViewSet, basename="staff-helpdesk-ticket")
router.register("conversations", staff_views.ConversationViewSet, basename="staff-helpdesk-conversation")
router.register("knowledge", staff_views.KnowledgeViewSet, basename="staff-helpdesk-knowledge")

urlpatterns = [
    path("assignees/", staff_views.AssigneeListView.as_view(), name="staff-helpdesk-assignees"),
    path("settings/", staff_views.SettingsView.as_view(), name="staff-helpdesk-settings"),
    path("", include(router.urls)),
]
