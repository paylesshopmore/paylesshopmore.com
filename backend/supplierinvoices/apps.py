from django.apps import AppConfig


class SupplierInvoicesConfig(AppConfig):
    """Supplier invoice scanner and VAT review. Start at supplierinvoices/models.py."""

    default_auto_field = "django.db.models.BigAutoField"
    name = "supplierinvoices"
    verbose_name = "Supplier invoices"
