"""Mounted at /api/staff/warehouse-mail/ - config/urls.py."""

from django.urls import path

from . import mailbox

urlpatterns = [
    path("", mailbox.MailListView.as_view(), name="warehouse-mail-list"),
    path("<int:pk>/read/", mailbox.MailReadView.as_view(), name="warehouse-mail-read"),
]
