"""The customer's own supplier-invoice routes, mounted under /api/ by config/urls.py.

The office's routes are registered with the other staff routes in staff/urls.py."""

from django.urls import path

from . import views

urlpatterns = [
    path(
        "bookings/mine/<int:booking_id>/supplier-invoices/",
        views.MySupplierInvoiceListView.as_view(),
        name="my-supplier-invoices",
    ),
    path(
        "bookings/mine/<int:booking_id>/supplier-invoices/<int:invoice_id>/file/",
        views.MySupplierInvoiceFileView.as_view(),
        name="my-supplier-invoice-file",
    ),
]
