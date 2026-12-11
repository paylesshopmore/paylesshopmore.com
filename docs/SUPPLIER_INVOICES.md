# Supplier invoices and VAT review

Customer-uploaded supplier invoice PDFs (kind "invoice") are read automatically, linked to the booking, and queued in **Dashboard â†’ Document review**. Totals live on **Dashboard â†’ Supplier invoices**.

Code: `backend/supplierinvoices/` (start with `reconcile.py`, `services.py`) and `frontend/src/pages/Dashboard/supplierInvoice/`.

## Three VAT amounts, never mixed
| Field | Meaning | Who sets it |
|---|---|---|
| Btw op leveranciersfactuur | VAT printed on the invoice | Extraction (editable, audited) |
| Btw-beoordeling | Suggestion and evidence (addressee, purchaser, role, destination, sea status, export evidence) | Rules, live |
| Bevestigd terug te vragen btw | Approved recoverable amount, reason, evidence, tax period | Admin only. Empty means "Nog te beoordelen" |

VAT on our own freight invoice and destination taxes are assessed separately and never added here.

## Accountant rules are OFF
`settings.SUPPLIER_VAT_RULES` ships with `approved: False`, so every invoice goes to manual review. Fill in and approve the rules (JSON env var `SUPPLIER_VAT_RULES`) only after the accountant signs off.

## Behaviour
- Money is `Decimal`, checked on the server (lines, discounts, VAT per rate, totals; tolerance 0.01 per rounded step). Credit notes are negative.
- Scanned pages are read through the AI vision input; the text layer is used when present.
- Duplicates (same file, same supplier + number, same supplier + date + total) are flagged and excluded from totals until decided.
- Several invoices per order are allowed. A different order reference is flagged.
- Customers see only their own PDF and a status word (received, in review, processed), never amounts.
- Original extraction is frozen; every edit and confirmation is an append-only event.

## API
Staff: `/api/staff/supplier-invoices/` (list, summary, detail, file, fields, review, confirm-vat, ...). Customer: `/api/bookings/mine/<id>/supplier-invoices/`.

Tests: `python manage.py test supplierinvoices`.

## Adding an invoice received by e-mail (administrators)
Open a booking in **Dashboard → Bookings**. The **Documents** section lists its supplier invoices and has the button **Leveranciersfactuur toevoegen** (administrators only; the server enforces it).

1. The form shows the customer and booking number from the booking (read-only). Choose the PDF, optionally a store and an internal note.
2. **Check and continue** asks the server whether this exact PDF is already stored and shows a warning if so.
3. **Confirm and save** stores the PDF as a supplier invoice with source "Received by e-mail", who added it and when. The normal scan and VAT review start; the result is in **Document review**, where the PDF can be opened and the extraction corrected. The recoverable VAT stays "Nog te beoordelen" until approved.

Several invoices per booking are allowed. A copy (same file, or same supplier and invoice number, or same supplier, date and total) is marked as a possible duplicate and kept out of the totals until a person decides.

**Customer visibility:** an e-mailed invoice is hidden from the customer until an administrator ticks **Zichtbaar voor klant**. The customer then sees only the PDF on their own booking ("Facturen van uw leveranciers"). The internal note, amounts, VAT review and who uploaded it are never sent to a customer. Another customer's booking or invoice answers 404.

API (administrators): `POST /api/staff/supplier-invoices/check-upload/`, `POST .../upload/` (multipart: booking, file, order?, note?), `POST .../<id>/share/` (`{"visible": true}`).
Invoices issued by PayLessShopMore itself are not handled here: use "Send to customer" on the Invoices page.
