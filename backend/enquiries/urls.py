"""Public form routes, mounted under /api/ by config/urls.py."""

from django.urls import path

from . import customer_views, views

urlpatterns = [
    path("contact/", views.ContactMessageView.as_view(), name="contact"),
    path("quote/", views.QuoteRequestView.as_view(), name="quote"),
    # A signed-in customer's own requests and our answers.
    path("my-requests/", customer_views.MyRequestListView.as_view(), name="my-requests"),
]
