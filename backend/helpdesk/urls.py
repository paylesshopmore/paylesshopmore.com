"""The helpdesk's public and customer routes, mounted under /api/."""

from django.urls import path

from . import views

urlpatterns = [
    path("support/info/", views.SupportInfoView.as_view(), name="support-info"),
    path("support/faq/", views.FaqView.as_view(), name="support-faq"),
    path("support/tickets/", views.MyTicketsView.as_view(), name="support-tickets"),
    path("support/tickets/references/", views.MyTicketReferencesView.as_view(), name="support-references"),
    path("support/tickets/<int:pk>/messages/", views.MyTicketMessageView.as_view(), name="support-ticket-message"),
]
