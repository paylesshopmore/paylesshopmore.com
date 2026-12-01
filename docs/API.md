# API Documentation

Every HTTP endpoint the Django backend exposes, with its method, permission,
parameters and answers. All paths are relative to the site origin (e.g.
`https://paylesshopmore.com`). The machine-to-machine API for *other*
software also has its own guide: [INTEGRATIONS.md](INTEGRATIONS.md).

**Contents**

1. [Conventions](#1-conventions)
2. [Authentication requirements](#2-authentication-requirements)
3. [Status codes and error format](#3-status-codes-and-error-format)
4. [Rate limits](#4-rate-limits)
5. [Endpoint reference](#5-endpoint-reference)
6. [Request and response examples](#6-request-and-response-examples)
7. [Webhooks we receive](#7-webhooks-we-receive)
8. [Webhooks we send](#8-webhooks-we-send)

---

## 1. Conventions

| Topic | Rule |
|---|---|
| Format | JSON in and out (`Content-Type: application/json`), except file uploads (`multipart/form-data`) and file downloads (PDF/images). |
| Trailing slash | Every path ends in `/`. |
| Pagination | List endpoints that paginate answer `{"count", "next", "previous", "results"}`. 25 per page; `?page=2`; `?page_size=` up to 200. |
| Money | Decimal strings with two decimals (`"149.95"`) in integration payloads; `PaymentInvoice.amount` is integer cents. |
| Dates | ISO 8601, UTC (`2026-10-01T00:00:00Z`). |
| Router endpoints | `…/name/` = list (GET) / create (POST); `…/name/{id}/` = retrieve (GET), update (PUT/PATCH), delete (DELETE) — **only the methods the viewset enables** (see the tables). Extra actions are `…/name/{id}/<action>/` (detail) or `…/name/<action>/` (list). |
| Browsable API | HTML view of endpoints only when `DJANGO_DEBUG=1`. |

The authoritative source is the code: `backend/config/urls.py` and each
app's `urls.py`, `views.py` and `staff/urls.py`.

## 2. Authentication requirements

| Mechanism | Used by | How |
|---|---|---|
| **Session cookie** (default) | The React site, the Django admin | `POST /api/auth/login/` sets `sessionid` (HttpOnly). Send cookies with every request (`credentials: 'include'`). |
| **CSRF token** | Every non-GET request with a session | Read the `csrftoken` cookie (get one with `GET /api/auth/csrf/`) and send it as header `X-CSRFToken`. |
| **Two-factor** | Sessions that signed in with a password while 2FA is required/enabled | Until `POST /api/auth/2fa/verify/` succeeds, `TwoFactorMiddleware` refuses other requests. The profile/login answer includes `two_factor`: `off`, `verified`, `code_required`, `setup_required`. |
| **Re-authentication** | Sensitive admin actions (roles, deleting accounts, resetting 2FA, API keys, webhooks) | If the password was not confirmed in the last 10 min → `403 {"code":"reauth_required","needs_code":bool}`. Call `POST /api/auth/reauthenticate/`, then retry. The React client does this automatically. |
| **API key** | `/api/integrations/v1/*` only | `Authorization: Bearer plsm_<prefix>_<secret>`. Each view requires a scope. Keys never work on other routes. |
| **Signature** | Stripe and 17TRACK webhooks | Verified per provider; no session, CSRF-exempt. |

Permission names in the tables below:

| Name | Who |
|---|---|
| **Public** | anyone (`AllowAny`) |
| **User** | any signed-in account (`IsAuthenticated`), 2FA complete |
| **Staff** | `IsStaff` — office workers, admins, superusers |
| **Admin** | `IsAdmin` — role admin or superuser |
| **Manager** | `IsWarehouseManager` — admin or warehouse manager |
| **Staff/Mgr** | `IsStaffOrWarehouseManager` |
| **Floor** | `IsWarehouseOrStaff` (+ `SectionAllowed` where noted) — staff, managers, warehouse workers with an unlocked warehouse session |
| **Driver** | `IsDriverOrStaff` |
| **Key:scope** | API key with that scope |

## 3. Status codes and error format

| Code | When | Body |
|---|---|---|
| `200 OK` | Success with a body | the resource |
| `201 Created` | Created (sign-up, booking, contact, quote, …) | the resource, or empty |
| `202 Accepted` | Integration event stored for later | `{"id", "type", "status"…}` |
| `204 No Content` | Success without a body (deletes) | — |
| `400 Bad Request` | Validation failed | `{"field": ["message", …], …}` or `{"detail": "…"}`; sign-up adds `"code": "email_taken"` |
| `401 Unauthorized` | Wrong credentials; bad API key; bad webhook signature | `{"detail": "Unable to log in with the credentials provided."}` |
| `403 Forbidden` | Not signed in (session APIs answer 403, not 401), not allowed, 2FA pending, re-auth needed | `{"detail": "This area is for staff accounts only."}` / `{"detail": "…", "code": "reauth_required", "needs_code": false}` |
| `404 Not Found` | No such object **or** not yours (objects of other customers are invisible) | `{"detail": "Not found."}`; checkout: `{"code": "INVOICE_UNAVAILABLE", "detail": "…"}` |
| `405 Method Not Allowed` | Method not enabled on that endpoint | `{"detail": "Method \"DELETE\" not allowed."}` |
| `409 Conflict` | Shipment locked or invalid status move; state-machine refusals (e.g. invoice already exists) | `{"detail": "This shipment has already been sent and can no longer be changed. …"}` |
| `413 Payload Too Large` | Anonymous upload over `DJANGO_PUBLIC_REQUEST_MAX_BYTES` (25 MB) | — |
| `429 Too Many Requests` | Throttle or account lockout | `{"detail": "Request was throttled. Expected available in N seconds."}` / `{"detail": "Too many failed sign-ins for this account. Try again later."}` |
| `503 Service Unavailable` | Readiness failed; Stripe/AI not configured | `{"status":"degraded","checks":{…}}` / `{"code":"UNAVAILABLE","detail":"Online payment is not available right now."}` |

Domain errors raised from models (`ShipmentLocked`,
`InvalidShipmentTransition`) are converted to **409** by
`accounts.errors.api_exception_handler` — no view needs to catch them.

## 4. Rate limits

Defaults: anonymous **60/hour**, signed-in **1000/hour** per client. Named
scopes (`REST_FRAMEWORK['DEFAULT_THROTTLE_RATES']`):

| Scope | Rate | Scope | Rate |
|---|---|---|---|
| `login` (login, sign-up) | 10/hour | `forms` (contact, quote, feedback) | 20/hour |
| `password_reset` | 5/hour | `assistant` | 60/hour |
| `two_factor` | 30/hour | `tracking` | 40/hour |
| `code_login` | 240/hour | `tracking_refresh` | 60/hour |
| `warehouse_code_send` | 60/hour | `prealerts` / `prealert_read` | 60 / 20 per hour |
| `floor_roster` | 600/hour | `label_read` | 300/hour |
| `pin_login` | 300/hour | `booking_documents` | 60/hour |
| `warehouse_unlock` | 30/hour | `client_errors` | 30/hour |
| `warehouse_login` | 60/hour | `payment_checkout` | 20/hour |
| `warehouse` (floor work) | 6000/hour | `login_activity_export` | 10/hour |
| `integration` (per API key) | 3000/hour | | |

On top of that: per-account login lockout (`DJANGO_LOGIN_FAILURE_*`) and
site-wide ceilings per public form (`config/abuse.py`). See
[SECURITY.md](SECURITY.md#7-rate-limiting-and-abuse-protection).

## 5. Endpoint reference

### 5.1 Health

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/api/health/` | Public | Liveness. `{"status":"ok"}`. Touches nothing. |
| GET | `/api/ready/` | Public | Readiness: DB + cache. 200 or 503 with `checks`. |

### 5.2 Authentication and account (`accounts/urls.py`)

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/api/auth/csrf/` | Public | Sets the `csrftoken` cookie. |
| POST | `/api/auth/signup/` | Public | Create a customer account and sign in. Body: `username`, `email`, `first_name`, `last_name`, `phone_number`, `password`. |
| POST | `/api/auth/login/` | Public | Password sign-in. Body: `username` (the e-mail), `password`. |
| POST | `/api/auth/code-login/` | Public | Warehouse worker sign-in with e-mailed 4-digit code. Body: `email`, `code`. |
| GET | `/api/auth/floor/` | Public (registered floor device cookie) | "Who is working?" roster for a floor device. |
| POST | `/api/auth/pin-login/` | Public (floor device) | Sign in with name + PIN on a floor device. |
| POST | `/api/auth/warehouse-login/` | Public | `/warehouse/login` on a non-floor computer (e-mail + PIN). |
| POST | `/api/auth/warehouse-unlock/` | User | Password-signed-in worker opens the warehouse with e-mail + PIN. |
| POST | `/api/auth/warehouse-pin-setup/` | User | Set a new PIN using a sign-in code. |
| POST | `/api/auth/logout/` | User | End the session. |
| POST | `/api/auth/reauthenticate/` | User | Confirm password (+ 2FA code if needed) for sensitive actions. |
| GET | `/api/auth/2fa/` | User | 2FA status. |
| POST | `/api/auth/2fa/setup/` | User | Start setup: returns `{"secret", "otpauth_uri"}` for the QR code. |
| POST | `/api/auth/2fa/confirm/` | User | Confirm setup with the first code; returns `{"state": "verified", "recovery_codes": [10 codes]}` (shown once). |
| POST | `/api/auth/2fa/verify/` | User | Enter the 6-digit or recovery code after password sign-in. |
| POST | `/api/auth/2fa/recovery-codes/` | User | Replace recovery codes (10 new). |
| POST | `/api/auth/2fa/disable/` | User | Turn 2FA off (when policy allows). |
| POST | `/api/auth/password-reset/` | Public | Send a reset e-mail. Always answers `204` whether or not the address exists (no account enumeration). |
| POST | `/api/auth/password-reset/confirm/` | Public | Set a new password with `uid` + `token` from the e-mail link. |
| GET / PUT / PATCH | `/api/profile/` | User | Read / update own profile (`UserSerializer`). Changing e-mail needs `current_password`. |
| POST | `/api/profile/password/` | User | Change password. |
| POST | `/api/profile/pin/` | User | Change own warehouse PIN. |
| POST | `/api/profile/delete/` | User | Delete account (anonymises if shipments exist). Returns `{"anonymised": bool}`. |
| GET / POST | `/api/addresses/` | User | Own addresses. |
| GET / PUT / PATCH / DELETE | `/api/addresses/{id}/` | User | One address. |
| GET | `/api/packages/` , `/api/packages/{id}/` | User | Own shipments (read-only). |
| GET | `/api/packages/{id}/order-overview/` | User | Orders/products/received state for one shipment. |
| GET | `/api/packages/{id}/photos/{photo_id}/` | User | A warehouse photo of own shipment (streamed). |
| POST | `/api/packages/{id}/handover/` | User | Choose delivery or pickup on the island. |
| GET / POST | `/api/documents/` | User | Own documents (receipts, invoices) — upload multipart. |
| GET / DELETE | `/api/documents/{id}/` | User | One document. |
| POST | `/api/documents/{id}/attach/` | User | Attach a document to a shipment. |
| GET | `/api/documents/{id}/file/` | User | Download (streamed after permission check). |
| GET | `/api/track/{tracking_number}/` | **User** | Track a shipment by number (signed in only). |

### 5.3 Public content and forms

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/api/site/` | Public | Website switches: `show_calculator`, `show_pay_online`, `show_about_page`, `maintenance_mode`, … |
| GET | `/api/stats/` | Public | Numbers for the home-page stats band. |
| GET | `/api/about/` | Public | About-page texts (NL/EN). |
| GET | `/api/shops/` | Public | Active webshops. |
| GET | `/api/shops/{id}/logo/` | Public | Shop logo image. |
| GET | `/api/blog/` | Public | Published posts. |
| GET | `/api/blog/{slug}/` | Public | One post. |
| GET | `/api/blog/{id}/cover/` | Public | Cover image. |
| GET | `/api/pricing/handling/` | Public | Handling-fee rules for the calculator. |
| POST | `/api/contact/` | Public | Contact form: `name`, `email`, `subject`, `message`, `language`. → 201. |
| POST | `/api/quote/` | Public | Quote request (multipart): `destination`, `first_name`, `last_name`, `email`, `message`, optional `file` (PDF/JPG/PNG ≤ 10 MB), `language`. |
| POST | `/api/bookings/` | Public | Booking form (multipart, with orders, products, screenshots). |
| POST | `/api/feedback/` | Public | Site feedback (rating + comment). |
| GET / POST | `/api/feedback/deliveries/` | User | Own delivery reviews (one per shipment). |
| GET / POST | `/api/assistant/` | Public | GET: `{"enabled": bool}`. POST: `{"messages":[…], "language", "page"}` → assistant reply. |
| POST | `/api/client-errors/` | Public | Browser error report (from `utils/errorReporting.js`). |
| GET | `/api/tracking/carriers/` | User | Courier list for forms. |

### 5.4 Customer: bookings, invoices, notifications, pre-alerts, driver

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/api/bookings/mine/` | User | Own bookings. |
| GET / DELETE | `/api/bookings/mine/{booking_id}/attachments/{attachment_id}/` | User | Own booking file. |
| PATCH | `/api/bookings/mine/{booking_id}/orders/{order_id}/tracking/` | User | Add the webshop's courier tracking code. |
| PATCH | `/api/bookings/mine/{booking_id}/orders/{order_id}/order-number/` | User | Add the webshop order number. |
| POST | `/api/bookings/mine/{booking_id}/orders/{order_id}/documents/` | User | Upload the webshop invoice/confirmation. |
| GET | `/api/invoices/` , `/api/invoices/{id}/` | User | Own sent invoices. |
| GET | `/api/invoices/{id}/pdf/` | User | Invoice PDF as a download; `?view=1` opens it in the browser. |
| GET | `/api/notifications/` , `/api/notifications/{id}/` | User | Own notifications. |
| POST | `/api/notifications/{id}/read/` | User | Mark one read. |
| POST | `/api/notifications/read-all/` | User | Mark all read. |
| GET / POST | `/api/prealerts/` | User | Own pre-alerts / create one (multipart, with shop invoice). |
| GET | `/api/prealerts/{id}/` | User | One pre-alert. |
| POST | `/api/prealerts/read/` | User | AI: read an order screenshot to pre-fill the form (`prealert_read`). |
| POST | `/api/prealerts/{id}/cancel/` | User | Cancel. |
| GET | `/api/prealerts/{id}/documents/{document_id}/` | User | Download own document. |
| GET | `/api/driver/deliveries/` , `/{id}/` | Driver | Deliveries to make. |
| POST | `/api/driver/deliveries/{id}/deliver/` | Driver | Proof of delivery (recipient name, photo). |
| GET | `/api/driver/deliveries/{id}/photo/` | Driver | The proof photo. |

### 5.5 Payments (`payments/urls.py`)

| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/api/payments/checkout/` | Public | Body `{"number": "PLSM-10231"}`. Returns `{"url": "<Stripe Checkout URL>"}`. Same 404 for unknown, paid or malformed numbers. 503 when Stripe is not configured. |
| POST | `/api/payments/webhook/` | Stripe signature | See [§7](#7-webhooks-we-receive). |

### 5.6 Office dashboard (`/api/staff/`, `staff/urls.py`)

Router viewsets (`StaffViewSet` = list, retrieve, update):

| Path | Methods | Auth | Extra actions |
|---|---|---|---|
| `/api/staff/quotes/` | GET, PUT, PATCH | Staff | `{id}/reply/` POST, `{id}/draft-reply/` POST (AI), `{id}/file/` GET |
| `/api/staff/messages/` | GET, PUT, PATCH | Staff | `sort/` POST (AI), `{id}/reply/` POST, `{id}/draft-reply/` POST |
| `/api/staff/feedback/` | GET, PUT, PATCH | Staff | — |
| `/api/staff/packages/` | GET, PUT, PATCH | Staff | `{id}/customs-check/` GET, `{id}/invoice/` POST |
| `/api/staff/bookings/` | GET, PUT, PATCH, DELETE | Staff | `{id}/send-to-warehouse/` POST, `{id}/orders/{order_id}/received/` POST, `{id}/products/{product_id}/received/` POST, `{id}/orders/{order_id}/request-invoice/` POST, `{id}/orders/{order_id}/request-confirmation/` POST, `{id}/attachments/{attachment_id}/` GET |
| `/api/staff/booking-products/` | GET, PUT, PATCH | Staff | (price verification) |
| `/api/my-requests/` | GET | User | Own quote requests with the replies sent and linked offers. |
| `/api/offers/`, `/api/offers/{id}/pdf/` | GET | User | Own sent offers linked to the account; `?view=1` shows the PDF. |
| `/api/staff/offers/` | GET, POST, PUT, DELETE | Staff | Offer builder. `defaults/`, `preview/`, `{id}/send/`, `{id}/copy/`, `{id}/pdf/`. Sent offers are final; prices valid 30 days unless `valid_until` is chosen. |
| `/api/staff/invoices/` | GET, POST + editor | Staff | `{id}/pdf/` GET, `{id}/approve/` POST, `{id}/reject/` POST, `{id}/send/` POST, `{id}/document/` POST (upload own PDF), `{id}/` DELETE (admins; any status, kept in the history) |
| `/api/staff/invoice-ports/` | full CRUD | read Staff / write Admin | — |
| `/api/staff/invoice-charge-types/` | full CRUD | read Staff / write Admin | — |
| `/api/staff/customers/` | GET, POST, PUT, PATCH, DELETE | Staff/Mgr | `{id}/address/`, `{id}/role/`, `{id}/active/`, `{id}/sign-out-everywhere/`, `{id}/reset-two-factor/` (all POST). Re-auth required for `role`, `reset-two-factor`, DELETE, and for some creates/updates (`staff/views.py` `CustomerViewSet`) |
| `/api/staff/floor-devices/` | GET, POST | Manager | `{id}/revoke/`, `{id}/grant-location/`, `{id}/revoke-location/` (POST) |
| `/api/staff/floor-locations/` | full CRUD | Manager | — |
| `/api/staff/shops/` | full CRUD | Staff | `{id}/logo/` GET, `reorder/` POST |
| `/api/staff/blog/` | full CRUD | Staff | `{id}/cover/` GET |
| `/api/staff/document-jobs/` | GET, POST | Staff | `{id}/file/`, `{id}/candidates/` GET; `{id}/fields/`, `{id}/select/`, `{id}/reject/`, `{id}/confirm/`, `{id}/retry/`, `{id}/resolve/` POST |
| `/api/staff/carrier-tracking/` | GET, POST, PATCH | Staff | `lookup/` GET, `{id}/correct-number/`, `{id}/events/`, `{id}/events/{event_id}/void/`, `{id}/refresh/` POST |
| `/api/staff/prealerts/` | GET | Staff | `{id}/add-to-shipment/`, `{id}/cancel/` POST, `{id}/documents/{document_id}/` GET |

Single views:

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/api/staff/overview/` | Staff | Dashboard counters (sidebar pills, overview page). |
| GET | `/api/staff/summary/` | Staff | Daily summary. |
| GET | `/api/staff/reports/monthly/` | Staff | Monthly report. |
| GET | `/api/staff/system/` | Admin | Backups, storage, configuration status. |
| GET | `/api/staff/request-origin/` | Admin | Diagnostics: what IP/headers the server sees. |
| GET / PUT | `/api/staff/invoice-settings/` | read Staff / write Admin | Numbering, VAT, insurance, texts. |
| POST | `/api/staff/workers/sign-in-code/` | Manager | E-mail (or show) a 4-digit code to a worker. |
| POST | `/api/staff/workers/{id}/reset-pin/` | Manager | Remove a worker's PIN. |
| POST | `/api/staff/workers/{id}/issue-pin/` | Manager | Generate a PIN (shown once; worker must change it). |
| GET | `/api/staff/floor-events/` | Manager | Floor sign-in/PIN/account audit. |
| GET / PUT | `/api/staff/security/two-factor/` | Admin | 2FA policy mode. |
| GET / PUT | `/api/staff/site-settings/` | Admin | The four website switches: `show_calculator`, `show_pay_online`, `show_about_page`, `maintenance_mode`. |
| GET / PUT | `/api/staff/about-page/` | Admin | About page texts. |
| GET | `/api/staff/tracking-integrations/` | Admin | Carrier API connections. |
| PATCH | `/api/staff/tracking-integrations/{code}/` | Admin | Enable / switch environment. |
| POST | `/api/staff/tracking-integrations/{code}/test/` | Admin | Test a carrier connection. |

Integrations admin (`integrations/staff_urls.py`, mounted at
`/api/staff/integrations/`, **Admin**, sensitive writes need re-auth):

| Method | Path | Description |
|---|---|---|
| GET | `options/` | Scopes and event types with labels |
| GET / POST | `keys/` | List keys (never the secret) / create one — the key is returned **once** |
| POST | `keys/{id}/revoke/` | Revoke now |
| GET / POST | `webhooks/` | List / create endpoint — the signing secret is returned **once** |
| PATCH / DELETE | `webhooks/{id}/` | Edit / remove |
| POST | `webhooks/{id}/test/` | Send a `ping` |
| GET | `deliveries/` | Newest 50 deliveries |
| POST | `deliveries/{uuid}/retry/` | Retry a failed delivery |
| GET | `inbound-events/` | Newest 50 inbound events |

Login activity (`/api/admin/login-activity/`, **Staff**):

| Method | Path | Description |
|---|---|---|
| GET | `/api/admin/login-activity/` | Paginated sign-in attempts (filters) |
| GET | `stats/` | Counters |
| GET | `map/` | Points for the Leaflet map |
| GET | `suspicious/` | Flagged attempts |
| POST | `suspicious/{id}/review/` | Mark reviewed |
| GET | `export/` | CSV export (`login_activity_export` 10/hour) |

### 5.7 Warehouse (`/api/staff/…`, Floor)

| Path | Methods | Extra actions |
|---|---|---|
| `/api/staff/intake/` | GET, POST, PUT, PATCH, DELETE (empty sheets only) | `scan/` GET, `summary/` GET, `recipients/` GET, `read-label/` POST (AI), `courier-arrival/` POST; `{id}/release/`, `{id}/reopen/`, `{id}/freight/`, `{id}/archive/`, `{id}/unarchive/`, `{id}/assign-customer/`, `{id}/review-decision/` POST; `{id}/photos/` GET/POST, `{id}/photos/{photo_id}/` GET/DELETE; `{id}/products/` GET/PUT |
| `/api/staff/warehouse/shipments/` | GET | `lookup/` GET, `board/` GET; `{id}/scanned/`, `{id}/stage/`, `{id}/location/`, `{id}/problem/`, `{id}/resolve/` POST; `{id}/measurements/`, `{id}/packaging/`, `{id}/damage/`, `{id}/photos/` GET/POST; `{id}/photos/{photo_id}/` GET/DELETE; `{id}/activity/` GET |
| `/api/staff/warehouse/activity/` | GET | — |
| `/api/staff/warehouse/measurements/` | GET | — |
| `/api/staff/warehouse/packaging/` | GET | — |
| `/api/staff/warehouse/damage/` | GET | `{id}/` GET, `{id}/resolve/` POST, `{id}/photos/{photo_id}/` GET |

| Method | Path | Auth | Description |
|---|---|---|---|
| GET / PUT | `/api/staff/warehouse/access/` | read Floor / write Manager | Section switches for workers |
| GET | `/api/staff/warehouse/customers/` | Floor | Customer lookup for assigning intakes |
| GET | `/api/staff/warehouse/manager/stats/` | Manager | Manager overview numbers |
| GET | `/api/staff/warehouse/manager/review/` | Manager | Released sheets waiting for review |
| GET | `/api/staff/warehouse/manager/activity/` | Manager | Worker activity |
| GET | `/api/staff/warehouse/report/` | Staff/Mgr | Daily warehouse report |

Worker-only accounts are limited further on the server: they may set only
the stages `received`, `awaiting_measurement`, `measured`, and only use
sections switched on in *Warehouse access* (`SectionAllowed`).

### 5.8 Integrations API v1 (`/api/integrations/v1/`)

| Method | Path | Scope | Description |
|---|---|---|---|
| GET | `ping/` | any valid key | `{"ok": true, "key": "<name>", "scopes": [...]}` |
| GET | `shipments/` | `shipments:read` | Shipments; `?updated_since=<ISO time with TZ>` |
| GET | `invoices/` | `invoices:read` | Issued invoices; `?updated_since=` |
| GET | `invoices/{id}/pdf/` | `invoices:read` | Invoice PDF |
| POST | `events/` | `events:write` | `{"type": "shipment.tracking_updated", "id": "their-id", "data": {…}}` → 202 (or 200 if the same `id` was sent before) |
| POST | `documents/` | `documents:write` | Forwarded e-mail with attachments → AI document review jobs |

> ⚠️ **Gap:** inbound events are **stored but not processed** — the view's
> docstring says "Nothing acts on these yet - each type gets its handler once
> we know which" (`integrations/views.py`).

### 5.9 Courier tracking webhooks and Django admin

| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/api/tracking/webhooks/17track/` | 17TRACK signature | Tracking push. |
| * | `/admin/` | Staff (session), throttled, IP allow-list | Django admin. |

## 6. Request and response examples

### Sign in

```http
POST /api/auth/login/
Content-Type: application/json
X-CSRFToken: <value of csrftoken cookie>

{"username": "jane@example.com", "password": "••••••••••••"}
```

```http
HTTP/1.1 200 OK
Set-Cookie: sessionid=…; HttpOnly; SameSite=Lax; Secure

{
  "id": 42, "customer_code": "PLSM-C00042", "username": "jane@example.com",
  "first_name": "Jane", "last_name": "Doe", "email": "jane@example.com",
  "phone_number": "+5999…", "addresses": [],
  "notify_shipping": true, "notify_offers": false, "notify_newsletter": false,
  "notify_warehouse": true, "language": "nl", "date_joined": "2026-10-01T12:00:00Z",
  "is_staff": false, "is_warehouse": false, "role": "customer",
  "two_factor": "off"
}
```

Wrong password (same answer for unknown e-mail):

```http
HTTP/1.1 401 Unauthorized
{"detail": "Unable to log in with the credentials provided."}
```

### Sign up — e-mail already used

```http
HTTP/1.1 400 Bad Request
{"email": ["…"], "code": "email_taken"}
```

### Contact form

```http
POST /api/contact/
{"name": "Jan", "email": "jan@example.com", "subject": "Levertijd", "message": "Wanneer komt mijn pakket?", "language": "nl"}

HTTP/1.1 201 Created
```

### Pay an invoice online

```http
POST /api/payments/checkout/
{"number": "PLSM-10231"}

HTTP/1.1 200 OK
{"url": "https://checkout.stripe.com/c/pay/cs_test_…"}
```

```http
HTTP/1.1 404 Not Found
{"code": "INVOICE_UNAVAILABLE", "detail": "We could not find an open invoice with that number."}
```

### Changing a locked shipment

```http
PATCH /api/staff/packages/17/
{"description": "Extra box"}

HTTP/1.1 409 Conflict
{"detail": "This shipment has already been sent and can no longer be changed. Anything bought now will travel as a separate shipment with its own tracking number."}
```

### Sensitive admin action without recent password

```http
POST /api/staff/customers/9/role/
{"role": "admin"}

HTTP/1.1 403 Forbidden
{"detail": "Please confirm your password to continue.", "code": "reauth_required", "needs_code": false}
```

### Integration: list shipments

```http
GET /api/integrations/v1/shipments/?updated_since=2026-10-01T00:00:00Z
Authorization: Bearer plsm_xxxxxxxx_<secret>

HTTP/1.1 200 OK
{
  "count": 1, "next": null, "previous": null,
  "results": [{
    "id": 7, "tracking_number": "PLSM-0007", "package_number": "…",
    "status": "in_transit", "status_display": "In transit", "freight": "sea",
    "description": "3 boxes", "value_eur": "149.95",
    "customer": {"id": 42, "name": "Jane Doe", "email": "jane@example.com"},
    "created_at": "2026-10-02T09:00:00+00:00", "updated_at": "2026-10-20T14:10:00+00:00"
  }]
}
```

(Shape from `integrations/payloads.py` `shipment_data()`.)

### Readiness failure

```http
GET /api/ready/
HTTP/1.1 503 Service Unavailable
{"status": "degraded", "checks": {"database": "ok", "cache": "error"}}
```

## 7. Webhooks we receive

| Provider | Endpoint | Verification | Behaviour |
|---|---|---|---|
| Stripe | `POST /api/payments/webhook/` | `stripe.Webhook.construct_event` with `STRIPE_WEBHOOK_SECRET` over the raw body | 503 if secret unset; 400 bad signature; on `checkout.session.completed` / `async_payment_succeeded` with `payment_status == "paid"`, locks the `PaymentInvoice` row, checks amount + currency, marks paid. Always 200 for other events. |
| 17TRACK | `POST /api/tracking/webhooks/17track/` | `sha256(body + "/" + key)` compared with header `sign` (`hmac.compare_digest`) | 401 bad signature, 400 not JSON, else 200 `{"received": true}`; updates matching `CarrierShipment`s via `tracking/sync.py`. |

## 8. Webhooks we send

Configured by an admin (*Dashboard → Integrations*, or the admin site).
Events: `shipment.status_changed`, `invoice.approved`, `invoice.sent`, `ping`.
Each delivery is a `WebhookDelivery` row, POSTed as JSON, signed with the
endpoint's secret, retried with back-off (`integrations/webhooks.py`,
`integrations/tasks.py`). Receiving-side instructions and signature
verification: [INTEGRATIONS.md §3](INTEGRATIONS.md).
