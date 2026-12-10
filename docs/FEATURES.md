# Features and Business Logic

Every feature of the website: what it does, how it works, which files are
responsible, how data moves, and **where to look when it breaks**. Pages and
their APIs are also mapped in [WEBSITE-MAP.md](WEBSITE-MAP.md).

**Contents**

1. [The business flow end to end](#1-the-business-flow-end-to-end)
2. [Public website](#2-public-website)
3. [Calculator and pricing](#3-calculator-and-pricing)
4. [Quotes and contact](#4-quotes-and-contact)
5. [Booking form](#5-booking-form)
6. [Customer accounts](#6-customer-accounts)
7. [Shipments (packages)](#7-shipments-packages)
8. [Pre-alerts](#8-pre-alerts)
9. [Warehouse floor](#9-warehouse-floor)
10. [Invoices](#10-invoices)
11. [Online payment](#11-online-payment)
12. [Notifications and e-mails](#12-notifications-and-e-mails)
13. [Courier tracking](#13-courier-tracking)
14. [Drivers and proof of delivery](#14-drivers-and-proof-of-delivery)
15. [AI document review](#15-ai-document-review)
16. [Chat assistant and other AI helpers](#16-chat-assistant-and-other-ai-helpers)
17. [Office dashboard tools](#17-office-dashboard-tools)
18. [Staff, workers and floor devices](#18-staff-workers-and-floor-devices)
19. [Security features for admins](#19-security-features-for-admins)
20. [Website management](#20-website-management)
21. [Integrations](#21-integrations)
22. [Operations](#22-operations)
23. [Missing or incomplete functionality](#23-missing-or-incomplete-functionality)

---

## 1. The business flow end to end

```mermaid
flowchart TD
    V["Visitor"] -->|calculator / quote / contact| Q["Quote or message<br/>(enquiries)"]
    V -->|booking form| B["Booking: status new<br/>(bookings.Booking + orders + products)"]
    C["Customer"] -->|pre-alert| PA["Pre-alert<br/>(prealerts)"]
    B -->|office changes status away from new| P["Shipment created<br/>(accounts.Package, quoted)"]
    PA -->|office: add to shipment| P
    W["Webshop courier"] -->|parcel arrives| IS["Intake sheet<br/>(warehouse)"]
    IS -->|scan matches order / pre-alert| P
    IS --> R["Counted products<br/>(ProductReceipt)"]
    P --> M["Measure · pack · photos · damage<br/>(append-only records)"]
    P -->|office marks paid| INV["Draft invoice"]
    INV --> REV["Review → approve"]
    REV --> PDF["PDF rendered + sent<br/>(Celery)"]
    PDF --> N["Notification + e-mail<br/>to customer"]
    P --> T["In transit → arrived<br/>(+ courier tracking)"]
    T --> D["Driver delivers<br/>+ photo proof"]
    D --> FB["Delivery review<br/>(feedback)"]
```

## 2. Public website

| | |
|---|---|
| What | Marketing pages (home, services, tutorial, destinations per island, FAQ, privacy, terms, about, blog) in Dutch and English. |
| How | React pages; public routes are prerendered at build time for SEO; shops, blog posts, about-page text and statistics come from public APIs. |
| Files | `frontend/src/pages/{Home,Services,Tutorial,Destinations,Destination,Faq,Privacy,Terms,About,Blog}/`, `frontend/scripts/prerender.js`, `frontend/scripts/routes.js`, `backend/accounts/public.py` (`/api/stats/`, `/api/site/`, `/api/about/`), `backend/shops/`, `backend/blog/` |
| Data | Browser → `GET /api/shops/`, `/api/blog/`, `/api/about/`, `/api/stats/` → JSON → rendered. |
| When it breaks | [TROUBLESHOOTING §6](TROUBLESHOOTING.md#6-website-and-browser-problems) |

## 3. Calculator and pricing

| | |
|---|---|
| What | Estimate of shipping cost by destination, sea/air, size and value; handling fee by purchase value. |
| How | Pure functions in the browser; the handling-fee table comes from the server so the office can change it in one place. Volumetric weight: air ÷ 6000, sea ÷ 1000. |
| Files | `frontend/src/calculator/calculate.js`, `rates.js`, `frontend/src/pages/Calculator/`, `frontend/src/utils/volumeWeight.js`, `backend/invoicing/pricing_views.py` (`GET /api/pricing/handling/`) |
| Switch | Dashboard → Website → *Show calculator* (`SiteSettings.show_calculator`). |
| When it breaks | Wrong numbers → compare `rates.js` with current tariffs; page missing → switch ([TROUBLESHOOTING §6.6](TROUBLESHOOTING.md#66-a-page-or-menu-item-disappeared)). |

## 4. Quotes and contact

| | |
|---|---|
| What | "Request a quote" (with optional file) on destination pages; contact form; office replies by e-mail from the dashboard; AI sorts messages by topic and urgency and can draft replies. |
| Files | `frontend/src/components/QuoteForm/`, `components/Contact/`, `api/quote.js`, `api/contact.js`; `backend/enquiries/` (`models.py`, `views.py`, `replies.py`, `sorting.py`, `tasks.py`); staff: `backend/staff/views.py` `QuoteRequestViewSet`, `ContactMessageViewSet`; `frontend/src/pages/Dashboard/Quotes.jsx`, `Messages.jsx` |
| Data | Form → `POST /api/quote/` or `/api/contact/` → `QuoteRequest` / `ContactMessage` (+ `sort_contact_message` task) → Dashboard → reply → `QuoteReply`/`ContactReply` + e-mail. |
| Limits | 20/hour per visitor (`forms`), site-wide 200/hour each; message ≥ 10 characters; file ≤ 10 MB PDF/JPG/PNG. |
| When it breaks | Reply not delivered → `send_error` on the reply row, [TROUBLESHOOTING §12](TROUBLESHOOTING.md#12-e-mail); no sorting → [§15](TROUBLESHOOTING.md#15-ai-features). |

## 5. Booking form

| | |
|---|---|
| What | The full shipping order: sender, recipient (with CRIB number), sea/air, destination, packing, payment method, insurance, vehicles, emigration documents, signature and terms; one or more **webshop orders**, each with **products** (link, price, quantity, screenshot). |
| How | Public multipart `POST /api/bookings/`; validated in `bookings/serializers.py`; office e-mailed (`send_new_booking_email`). Signed-in customers see it under "My bookings" and can add tracking codes, order numbers and order documents later. |
| Files | `frontend/src/pages/Booking/Booking.jsx`, `OrdersField.jsx`, `orders.js`, `api/booking.js`; `backend/bookings/` (`models.py`, `serializers.py`, `views.py`, `notify.py`, `tasks.py`, `shipments.py`); staff `BookingViewSet`, `BookingProductViewSet` |
| Office actions | Change status (`new → confirmed → booked_in → shipped`, or `cancelled`); verify product prices; mark orders/products received; request the webshop invoice or confirmation from the customer; send to warehouse; delete (admin, cancelled only). |
| Business rule | Changing status away from `new` creates **one** shipment (`ensure_package_for_booking`); booking *shipped* → shipment *in transit*; booking *cancelled* → shipment *cancelled*. |
| When it breaks | [TROUBLESHOOTING §9.2](TROUBLESHOOTING.md#92-booking-form-problems), [§9.3](TROUBLESHOOTING.md#93-booking-does-not-appear-under-my-shipments) |

## 6. Customer accounts

| | |
|---|---|
| What | Sign-up, sign-in, password reset, profile and notification preferences, addresses (one default), language, my shipments (timeline, photos, order overview, handover choice), my bookings, invoices, documents, pre-alerts, notifications, delivery reviews, 2FA, warehouse-address card, delete account. |
| Files | `frontend/src/pages/{Login,Signup,PasswordReset,Profile,TwoFactor}/`, `auth/AuthContext.jsx`, `api/auth.js`, `api/profile.js`; `backend/accounts/views.py`, `serializers.py`, `twofactor*.py` |
| Rules | Customers only ever see their own data (404 otherwise); e-mail change needs the current password; deleting an account with shipments anonymises it. |
| When it breaks | [TROUBLESHOOTING §7](TROUBLESHOOTING.md#7-signing-in-accounts-and-two-factor) |

## 7. Shipments (packages)

| | |
|---|---|
| What | The thing the company moves: tracking number, customer, address, freight, value, weight, customer-facing **status**, warehouse **stage** and location, handover (delivery/pickup), timeline. |
| Status flow | quoted → paid → purchased → ready_for_shipping → in_transit → arrived → delivered (cancel before leaving). Forward only. |
| Lock tiers | open (customer + staff) / staff-only (ready_for_shipping) / locked (in transit and later) — `Package.can_change`. |
| Files | `backend/accounts/models.py` (`Package`, `PackageEvent`), `backend/accounts/events.py`, staff `PackageViewSet` (`backend/staff/views.py`), `frontend/src/pages/Dashboard/Packages.jsx`, `PackageHistory.jsx`, customer `pages/Profile/Shipments.jsx`, `ShipmentDetails.jsx` |
| Data | Every status change writes a `PackageEvent` (timeline), may raise a notification and a webhook (`shipment.status_changed`). |
| Customs check | `GET /api/staff/packages/<id>/customs-check/` (`staff/customs_check.py`) lists missing invoices/packing lists/values before the shipment leaves. |
| When it breaks | [TROUBLESHOOTING §9.1](TROUBLESHOOTING.md#91-a-shipment-cannot-be-changed-409) |

## 8. Pre-alerts

| | |
|---|---|
| What | A customer tells the warehouse a parcel is coming: courier, tracking number, shop, contents, recipient, value, shop invoice files; must confirm the restricted-items list. AI can pre-fill from a screenshot. |
| Files | `backend/prealerts/` (`models.py`, `views.py`, `serializers.py`, `reading.py`), `frontend/src/pages/PreAlert/PreAlertForm.jsx`, `pages/Profile/PreAlerts.jsx`, `pages/Dashboard/PreAlerts.jsx`; guide [PREALERTS.md](PREALERTS.md) |
| Flow | Submitted → (warehouse scans courier barcode → matched by `tracking/matching.py`) arrived → office adds to a shipment. Customer can cancel until it arrives. |
| When it breaks | "This parcel is already at our warehouse; contact us to change it." is expected after arrival; AI read failures → fill in by hand. |

## 9. Warehouse floor

| Part | What | Files |
|---|---|---|
| Sign-in | Codes, floor devices + PINs, idle sign-out | `backend/accounts/signin_codes.py`, `floor.py`, `middleware.py`; `frontend/src/pages/Warehouse/WarehouseLogin.jsx`, `pages/Login/FloorSignIn.jsx`, `SetPinPage.jsx` |
| Home / board | Shipments per stage, "waiting too long" (per-stage time limits) | `warehouse/shipments.py` (`board`), `pages/Warehouse/WarehouseHome.jsx` |
| Scan | Barcode → shipment, booking order or pre-alert | `warehouse/scanning.py`, `tracking/matching.py`, `pages/Dashboard/Scan.jsx` (`@zxing/browser`) |
| Intake sheets | One delivery received: numbered 001…, supplier/sender/recipient, colli, packaging, checks (packed well, damage, label), photos, label scans (OCR or AI), measurements, product counts, release → handover e-mail; manager review (approve/send back); archive; delete only if empty | `warehouse/views.py` (`IntakeSheetViewSet`), `intake_numbers.py`, `receipts.py`, `review.py`, `label_ai.py`; `pages/Dashboard/Intake.jsx`, `IntakePhotos.jsx`, `IntakeProducts.jsx`, `LabelReader.jsx` |
| Assign customer | Tie unassigned goods to a customer (append-only trail) | `warehouse/customers.py`, `pages/Warehouse/UnassignedQueue.jsx`, `AssignCustomer.jsx` |
| Package page | Stage, location, problem, measurements (append-only, supersedes), packaging, damage reports with photos, photos, activity | `warehouse/operations.py`, `shipments.py`, `records.py`; `pages/Warehouse/PackagePage.jsx`, `MeasurementForm.jsx`, `PackageMeasurement.jsx`, `DamageForm.jsx`, `PackagePhotos.jsx` |
| Camera measuring | Measure boxes with cameras and calibration markers | `frontend/src/measurement/`, `pages/Warehouse/camera/`; [measurement-station.md](measurement-station.md), [camera-frame.md](camera-frame.md) |
| Shipping label | Printable label with Code 128 barcode | `pages/Warehouse/ShipmentLabel.jsx`, `frontend/src/labels/code128.js` |
| Manager | Overview stats, review queue, worker activity, intakes, workers | `warehouse/manager.py`, `review.py`; `pages/Warehouse/Manager*.jsx` |
| Access switches | Which sections workers may use; per-device locations | `warehouse/access.py`, `staff/floor.py`; `pages/Dashboard/WarehouseAccess.jsx`, `FloorDevices.jsx` |
| Reports | Daily per-worker report with CSV | `warehouse/report.py`, `send_warehouse_report` |

Rules enforced on the server: workers may only set *received*, *awaiting
measurement*, *measured*; released sheets are read-only; only the creator or a
manager edits a sheet; every action writes `PackageActivity`.

When it breaks: [TROUBLESHOOTING §8](TROUBLESHOOTING.md#8-warehouse-floor).

```mermaid
sequenceDiagram
    participant Worker
    participant UI as Warehouse UI
    participant API as /api/staff/intake/
    participant DB
    participant Mail as E-mail task
    Worker->>UI: New intake, scan label, add photos, count products
    UI->>API: POST / PATCH / photos / products
    API->>DB: IntakeSheet (draft), IntakeNumber, ProductReceipt (+ Change rows)
    Worker->>UI: Release
    UI->>API: POST {id}/release/
    API->>DB: status released, revision++
    API-->>Mail: on commit: send_intake_release_email
    Note over API,DB: Manager: review-decision → IntakeReview (append-only)
```

## 10. Invoices

| | |
|---|---|
| What | One invoice per shipment: header (bill-to, numbers, ports, freight), measured boxes and volume weight, charge lines from charge types, insurance, VAT (standard 21 % or 0 % export), texts; review by a second person; PDF; sent to customer. Manual upload of an own PDF also possible. |
| Flow | draft → pending_review → approved → (PDF task) → sent; rejected → back to review. Server computes every number. |
| Files | `backend/invoicing/` (`models.py`, `calculation.py`, `composer.py`, `pdf.py`, `tasks.py`, `services.py`), `backend/staff/invoice_editor.py`, `invoice_config.py`; `frontend/src/pages/Dashboard/invoice/` (`InvoiceEditor.jsx`, sections, `invoiceForm.js`, `invoiceMath.js`, `InvoiceTemplate.jsx`, `InvoiceSettingsPage.jsx`), `pages/Dashboard/Invoices.jsx`; customer `pages/Profile/OrderInvoice.jsx` |
| Settings | Number format (prefix, year, digits), VAT rates, insurance rate/minimum, texts, ports, charge types — Dashboard → Invoices → Settings (admin). |
| When it breaks | [TROUBLESHOOTING §10](TROUBLESHOOTING.md#10-invoices-and-pdfs) |

## 11. Online payment

| | |
|---|---|
| What | Customer pays an invoice by entering its number on `/pay`; Stripe Checkout; webhook marks it paid. |
| Files | `backend/payments/` (`models.py`, `views.py`, `serializers.py`), `frontend/src/pages/Pay/`, `api/payments.js` |
| Data | Office creates `PaymentInvoice` (number, amount in cents) in Django admin → customer `POST /api/payments/checkout/` → Stripe → `POST /api/payments/webhook/` → status `paid`. |
| Switch | Dashboard → Website → *Pay online*. |
| When it breaks | [TROUBLESHOOTING §11](TROUBLESHOOTING.md#11-online-payments-stripe) |

```mermaid
sequenceDiagram
    participant Cust as Customer
    participant Site as /pay
    participant API as Django
    participant S as Stripe
    Cust->>Site: invoice number
    Site->>API: POST /api/payments/checkout/ {number}
    API->>API: find OPEN PaymentInvoice (amount from DB)
    API->>S: Checkout Session (amount, metadata invoice_id)
    S-->>API: session.url
    API-->>Site: {url}
    Site->>S: redirect, customer pays
    S->>API: webhook checkout.session.completed (signed)
    API->>API: verify signature, lock row, check amount+currency, mark paid
```

## 12. Notifications and e-mails

| Trigger | In-app notification | E-mail to |
|---|---|---|
| Invoice sent | ✓ `invoice_sent` | Customer (if `notify_shipping`) |
| Shipment status changed (staff) | ✓ `shipment_status` | Customer |
| New booking | — | Shared inbox (toggle in Settings > Notifications) |
| New feedback / delivery review | — | Shared inbox (toggle in Settings > Notifications) |
| Intake submitted | ✓ dashboard (Warehouse submissions) | Shared inbox (toggle) |
| Damage report | — | Shared inbox (toggle), photos attached |
| Missing/received order documents, received products | — | Customer |
| Password reset, sign-in code | — | User |
| Backup failed | — | Admins |
| Daily reports | — | Office (scheduled jobs) |

Files: `backend/notifications/` (`services.py`, `messages.py` NL/EN texts,
`tasks.py`), `backend/accounts/emails.py`, `backend/warehouse/tasks.py`,
`frontend/src/components/Notifications/`. When it breaks:
[TROUBLESHOOTING §12](TROUBLESHOOTING.md#12-e-mail).

## 13. Courier tracking

| | |
|---|---|
| What | Follow the webshop's courier (incoming), pre-alert parcels, and onward shipments; statuses, events, ETA; staff can add/void events and correct numbers. |
| How | 17TRACK webhook (push) + `sync_carrier_tracking` (poll, back-off, give up after 60 days); carrier adapters for direct APIs (DHL, PostNL, DPD, FedEx, Amazon — partly stubs); mock provider for development. |
| Files | `backend/tracking/` (see [BACKEND.md](BACKEND.md)), `frontend/src/pages/Dashboard/CourierTracking.jsx`, `components/CourierTracking/`, `components/TrackingPanel/`; guides [TRACKING.md](TRACKING.md), [CARRIER_INTEGRATIONS.md](CARRIER_INTEGRATIONS.md) |
| When it breaks | [TROUBLESHOOTING §14](TROUBLESHOOTING.md#14-courier-tracking) |

## 14. Drivers and proof of delivery

Drivers (`role=driver`) see their deliveries at `/driver`, record the
recipient's name, a note and a photo; this creates a `DeliveryConfirmation`
(one per shipment) and marks the shipment delivered. Files:
`backend/accounts/driver.py`, `frontend/src/pages/Driver/DriverPage.jsx`,
`api/driver.js`. Error "This shipment cannot be marked delivered." → wrong
status for delivery.

## 15. AI document review

| | |
|---|---|
| What | Receipts, invoices and labels (customer uploads, booking attachments, e-mailed documents via the integrations API) are read by AI, validated, matched to customer/shipment/order/invoice, and either linked automatically or put in a review queue. Money-related links always need a person. |
| Files | `backend/docreview/` (`pipeline.py`, `ai.py`, `validation.py`, `matching.py`, `views.py`), `frontend/src/pages/Dashboard/DocumentReview.jsx`, `DocumentJobPanel.jsx`; guide [DOCUMENT_REVIEW.md](DOCUMENT_REVIEW.md) |
| States | queued → processing → linked / needs_review → resolved; failed after 3 automatic attempts. Every attempt and decision is kept. |
| When it breaks | [TROUBLESHOOTING §15](TROUBLESHOOTING.md#15-ai-features) |

## 16. Chat assistant and other AI helpers

| Helper | Where | File |
|---|---|---|
| Website chat assistant (answers questions, can pre-fill the booking form, look up the signed-in customer's own data) | Every public page | `backend/assistant/ai.py`, `account_tools.py`; `frontend/src/components/ChatAssistant/` |
| Reply drafts for quotes/messages | Dashboard | `backend/assistant/drafts.py` |
| Contact message sorting | Dashboard → Messages | `backend/enquiries/sorting.py` |
| Label reading (intake) | Warehouse | `backend/warehouse/label_ai.py` (OCR alternative in the browser: `frontend/src/ocr/`) |
| Pre-alert screenshot reading | Pre-alert form | `backend/prealerts/reading.py` |
| Customs-check notes, daily summary highlights | Dashboard | `backend/staff/customs_check.py`, `daily_summary.py` |

All are optional (`OPENAI_API_KEY`) and have manual fallbacks.

## 17. Office dashboard tools

| Page | Purpose | Backend |
|---|---|---|
| Overview | Counters, activity chart, what needs action | `/api/staff/overview/`, `/api/staff/summary/` |
| Reports | Monthly figures | `staff/reports.py` |
| Customers | Search, edit, addresses, roles, activate, sign out everywhere, reset 2FA | `CustomerViewSet` |
| Documents | Customer documents, filing | `PackageDocumentViewSet`, document jobs |
| Measurements | All warehouse measurements | `warehouse/records.py` |
| Feedback | Site feedback and delivery reviews | `feedback/` |
| Shops | Webshop list with logos, order | `shops/` |
| Blog | Write/publish posts NL/EN | `blog/` |
| System | Backups, e-mail, Sentry status | `ops/views.py` |

## 18. Staff, workers and floor devices

Workers page (`pages/Dashboard/Workers.jsx`): create accounts with roles
(admin for staff roles; managers only for warehouse workers), send sign-in
codes, reset/issue PINs, see floor events. Floor devices page: register the
current browser as a device, grant locations, revoke. Files:
`backend/staff/views.py`, `staff/floor.py`, `accounts/floor.py`,
`accounts/signin_codes.py`.

## 19. Security features for admins

Security page (2FA policy), Login activity (map, suspicious, export), Blocked
IPs and Security settings (Django admin), re-auth dialog, sign out
everywhere. See [SECURITY.md](SECURITY.md).

## 20. Website management

Dashboard → Website (admin): four switches — show calculator, pay online,
about page, and **maintenance mode** (`staff/site_settings.py` `SWITCHES`).
The home-page statistics band switch and the company details used on
invoices (`SiteSettings` fields) are edited in Django admin → *Site settings*. About page editor (`AboutPage`, NL/EN). Files:
`backend/staff/site_settings.py`, `about_page.py`,
`frontend/src/pages/Dashboard/WebsiteSettings.jsx`, `AboutPageEditor.jsx`.

## 21. Integrations

API keys with scopes, inbound events, documents by e-mail, outgoing signed
webhooks with retries and a delivery log. Admin page:
`/api/staff/integrations/` (`integrations/staff_api.py`). Developer guide for
the other side: [INTEGRATIONS.md](INTEGRATIONS.md). When it breaks:
[TROUBLESHOOTING §16](TROUBLESHOOTING.md#16-integrations-api-keys-and-webhooks).

## 22. Operations

Health/ready probes, nightly backups with alerts, browser error reporting
(`/api/client-errors/`), Sentry, smoke tests, daily reports, login-log purge.
See [DEPLOYMENT.md](DEPLOYMENT.md) and [MAINTENANCE.md](MAINTENANCE.md).

## 23. Missing or incomplete functionality

Found in the code on 2026-11-26. Each is **existing behaviour** described
honestly, with a recommendation.

| | Finding | Evidence | 💡 Recommendation |
|---|---|---|---|
| ⚠️ | Online payments are not linked to invoices or shipments; "paid" changes nothing else. | `payments/models.py` docstring | Link `PaymentInvoice` to `invoicing.Invoice` (or generate it from a sent invoice) and record the payment on the invoice/shipment. |
| ⚠️ | No payment notification to the office or the customer when a payment arrives. | `payments/views.py` `mark_paid` | Notify the office and e-mail a receipt. |
| ⚠️ | Inbound integration events are stored but never processed. | `integrations/views.py` ("Nothing acts on these yet") | Add handlers per event type when an integration needs them. |
| ⚠️ | Some carrier adapters are stubs ("This carrier's API calls are not built yet."). | `tracking/adapters/`, `tracking/integration_views.py` | Rely on 17TRACK or implement the adapter. |
| ⚠️ | No e-mail verification at sign-up. | `accounts/views.py` `SignupView` | Add confirmation e-mail. |
| ⚠️ | Papiamentu language prepared but switched off. | `LANGUAGES` in `frontend/src/i18n/translations.js` | Finish translations, enable. |
| ⚠️ | Scheduled jobs and Celery worker not enabled in the committed spec. | `.do/app.yaml` | Enable at least `database-backup` ([DEPLOYMENT §7](DEPLOYMENT.md#7-scheduled-jobs)). |
| ⚠️ | Stale frontend strings/constants mention features "not connected yet" (sign-up `notImplemented` text, `API_ERRORS.NOT_IMPLEMENTED`). | `frontend/src/i18n/translations.js`, `frontend/src/api/client.js` | Remove dead code/text. |
| ⚠️ | `docs/WEBSITE-MAP.md` §8 says `/about-us` and `/cookies` do not exist; `/about-us` now exists and the footer no longer links `/cookies`. | `frontend/src/App.jsx`, `Footer.jsx` | Update that section. |
