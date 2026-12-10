"""The words printed on an invoice around the data: "Factuurnummer", "Stuks", ...

They used to be written into the PDF code. They live in InvoiceSettings.labels
now (edited on Dashboard > Invoices > Settings, admins only), so changing a
word is a setting and not a deploy. Whatever is not set, or is blank, uses the
default below, so a fresh install prints exactly what it always printed.

The invoice wording (conditions, payment instructions) is separate: those are
the text fields on InvoiceSettings and are copied onto each invoice.
"""

# key -> default. The order is the order on the settings page.
DEFAULTS = {
    "title": "FACTUUR",
    "invoice_number": "Factuurnummer",
    "invoice_date": "Factuurdatum",
    "order_number": "Ordernummer",
    "shipment_number": "Zendingsnummer",
    "loading_port": "Laadhaven",
    "discharge_port": "Loshaven",
    "goods": "Goederen omschrijving",
    "pieces": "Stuks",
    "weight": "Gewicht",
    "volume": "Volume",
    "volume_weight": "Volumegewicht",
    "subtotal": "Subtotaal dienstverlening",
    "total_excl": "Totaal excl. BTW:",
    "vat": "Totaal BTW",
    "vat_export": "Export",
    "total": "Totaal te betalen:",
    "credit": "Creditbedrag (te ontvangen):",
    "kvk": "KVK",
    "vat_number": "BTW",
    "iban": "IBAN",
    "email": "E-mail",
    "website": "Website",
    "phone": "Telefoonnummer",
    "continued": "(vervolg)",
}

MAX_LENGTH = 60


def merged(stored):
    """The defaults with the stored words laid over them (blank = default)."""
    stored = stored if isinstance(stored, dict) else {}
    return {
        key: (str(stored.get(key) or "").strip() or default)[:MAX_LENGTH]
        for key, default in DEFAULTS.items()
    }


def current():
    """The labels as set now. Read from the database each time an invoice is drawn."""
    from .models import InvoiceSettings

    return merged(InvoiceSettings.load().labels)
