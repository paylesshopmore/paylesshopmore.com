# Backend Documentation (Django)

Everything under `backend/`. Covers the source-code part of the brief (§4) for
the server: important files, classes and functions, services, tasks,
commands, real code examples and the reasons behind them.

**Contents**

1. [Project configuration (`config/`)](#1-project-configuration-config)
2. [Apps and their important files](#2-apps-and-their-important-files)
3. [Core domain rules, with code](#3-core-domain-rules-with-code)
4. [Permissions](#4-permission-classes)
5. [Serializers and validation](#5-serializers-and-validation)
6. [Background tasks (Celery)](#6-background-tasks-celery)
7. [Management commands](#7-management-commands)
8. [E-mail](#8-e-mail)
9. [Files and storage](#9-files-and-storage)
10. [Logging](#10-logging)
11. [Django admin](#11-django-admin)

---

## 1. Project configuration (`config/`)

| File | What it does |
|---|---|
| `config/settings.py` | All settings, read from environment variables (≈1,340 lines, heavily commented). Sections: secrets & hosts, apps, middleware, database, passwords, REST framework & throttles, login limits, CORS/CSRF/cookies, HTTPS, e-mail, warehouse/session timers, 2FA, tracking, admin IP list, object storage, Celery, logging, Sentry, AI, backups, cache, tests, login activity. |
| `config/urls.py` | Root URL table: `/admin/`, `/api/health/`, `/api/ready/`, then each app's `urls.py` (see [API.md](API.md)). |
| `config/celery.py` | Celery app reading `CELERY_*` settings; autodiscovers `tasks.py`. |
| `config/health.py` | `health()` liveness (`{"status":"ok"}`) and `ready()` readiness (DB `SELECT 1` + cache write/read → 200 or 503). |
| `config/client_ip.py` | `TrustedClientIPMiddleware`: replaces `X-Forwarded-For` with the single IP from `DJANGO_CLIENT_IP_HEADER`. |
| `config/request_limits.py` | `PublicRequestSizeLimitMiddleware`: 413 for anonymous uploads over `DJANGO_PUBLIC_REQUEST_MAX_BYTES` (25 MB). |
| `config/security_headers.py` | `ApiContentSecurityPolicyMiddleware`: CSP header on API responses. |
| `config/admin_access.py` | `AdminIpAllowListMiddleware`: `/admin/` only from `DJANGO_ADMIN_ALLOWED_IPS` (when set). |
| `config/admin_login.py` | `throttled_admin_login`: the admin login shares the per-account lockout with the API. |
| `config/abuse.py` | `check(name)` / `record(name)`: site-wide ceilings per form (`SITE_WIDE_LIMITS`: signup 100, contact 200, quote 200, booking 200, assistant 2000, feedback 300 per hour, across all visitors). |
| `config/pagination.py` | `AdjustablePagination`: 25/page, `?page_size=` ≤ 200. |
| `config/checks.py` | Custom `manage.py check` warnings for risky production configuration. |
| `config/testing.py` | Test helpers: `ReauthenticatedAPIClient`, `ThrottleFreeAPITestCase`. |
| `config/wsgi.py`, `config/asgi.py` | Server entry points (`gunicorn config.wsgi:application`). |

## 2. Apps and their important files

Only the files a maintainer needs first. Every app also has `apps.py`,
`admin.py`, `migrations/` and tests.

### `accounts` — people, shipments, sign-in

| File | Key contents |
|---|---|
| `models.py` (≈89 KB) | `User` (roles, flags, `customer_number`, `anonymise()`), `Address`, **`Package`** (shipment: status, warehouse stage, lock tiers, transitions), `PackageDocument`, `PackageEvent` (customer timeline), `DeliveryConfirmation`, `WarehouseSignInCode`, `FloorDevice`, `FloorLocation`, `FloorDeviceAccess`, `WarehousePin`, `FloorEvent`, `SiteSettings`, `AboutPage`, `TwoFactorPolicy`, `TwoFactorDevice`, `TwoFactorRecoveryCode`, `TwoFactorAuditEvent`, sequences. |
| `views.py` | Sign-up, login (password/code/PIN/warehouse), logout, re-auth, password change/reset, profile, account delete, `AddressViewSet`, customer `PackageViewSet`, `PackageDocumentViewSet`. |
| `serializers.py` | `UserSerializer`, `SignupSerializer`, `LoginSerializer` (e-mail → username lookup), address/package/document serializers. |
| `public.py` | Public endpoints: `/api/track/<n>/`, `/api/stats/`, `/api/site/`, `/api/about/`. |
| `driver.py` | `DeliveryViewSet`: driver's list, `deliver` (proof photo), `photo`. |
| `lockout.py` | Per-account failed-login ceiling (shared with `/admin/`), password-reset mail limit. |
| `signin_codes.py` | 4-digit e-mailed codes for warehouse-only accounts (HMAC-stored, 5 tries, 15 min). |
| `floor.py` | Floor devices (cookie token), locations, PINs, roster, cool-off after wrong PINs. |
| `twofactor.py`, `twofactor_crypto.py`, `twofactor_views.py` | TOTP 2FA, recovery codes, policy modes, Fernet encryption of secrets. |
| `reauth.py` | `require_recent_reauth(request)` → 403 `reauth_required` unless password confirmed in the last 10 min. |
| `middleware.py` | `WarehouseIdleMiddleware`, `TwoFactorMiddleware`. |
| `events.py` | `record_event()` — writes `PackageEvent` rows and emits webhooks. |
| `emails.py` | Account e-mails (reset, invitations, codes). |
| `errors.py` | DRF exception handler mapping shipment-lock errors to 409. |
| `staff_sessions.py` | Runs on Django's `user_logged_in` signal for every sign-in path (site, `/admin/`, code): restarts the 2FA check and prepares the new session. |
| `warehouse.py` | Warehouse-unlock helpers for accounts signed in with a password. |

### `bookings` — the booking form

| File | Key contents |
|---|---|
| `models.py` | `Booking` (sender, recipient, freight, destination, packing, payment, insurance, signature, status), `BookingOrder` (one webshop), `BookingProduct` (one product line, office price check, received state), `BookingAttachment`, `ShippingNumberSequence`. |
| `views.py` | `BookingCreateView` (public, multipart), "mine" views for customers. |
| `serializers.py` | Booking input validation incl. nested orders/products/files. |
| `shipments.py` | Turns a booking into a `Package` when the office starts on it. |
| `notify.py`, `tasks.py` | Office e-mail for a new booking (`send_new_booking_email`). |

### `invoicing` — invoices and money

| File | Key contents |
|---|---|
| `models.py` (≈49 KB) | `Invoice` (state machine `ALLOWED_FROM`, `submit_for_review`, `approve`, `reject`, `mark_sent`), `InvoiceLine`, `InvoiceNumberSequence` (per year), `InvoiceSettings`, `Port`, `ChargeType`, `InvoiceHistory`. |
| `calculation.py` | **The authority for every number on an invoice**: subtotal, adjustments, VAT, total, volume weight (÷ 6000). |
| `composer.py` | `prepare()` — turns the editor form into fields + lines; computes server-owned figures. |
| `pdf.py` | ReportLab rendering of the invoice PDF. |
| `tasks.py` | `render_approved_invoice` (idempotent, retries on `OSError`). |
| `services.py` | Where an invoice comes from: creates the draft invoice when staff mark a package paid (a function called from `staff/views.py`, deliberately not a `post_save` signal). |
| `pricing_views.py` | `GET /api/pricing/handling/` public handling-fee table. |
| `views.py` | Customer read-only invoice list + PDF. |

### `staff` — the office dashboard API (no models)

| File | Key contents |
|---|---|
| `views.py` (≈110 KB) | `StaffViewSet` base; quotes, messages, packages, bookings, booking products, invoices, customers viewsets; overview, daily summary, request-origin, sign-in codes. |
| `permissions.py` | `IsStaff`, `IsAdmin`, `IsWarehouseManager`, `IsStaffOrWarehouseManager`, `IsDriverOrStaff`, `IsWarehouseOrStaff`, `WarehouseRateThrottle`. |
| `serializers.py` | Staff-side serializers (more fields than the customer ones). |
| `invoice_editor.py`, `invoice_config.py` | Invoice editor mixin; settings, ports and charge types. |
| `floor.py` | Floor devices/locations, PIN reset/issue, floor events. |
| `reports.py`, `daily_summary.py` | Monthly report, daily summary e-mail. |
| `customs_check.py` | Customs-paperwork readiness per shipment. |
| `security.py`, `site_settings.py`, `about_page.py` | 2FA policy, website switches, About page editor (admin). |
| `urls.py` | Router + views mounted at `/api/staff/`. |

### `warehouse` — the floor

| File | Key contents |
|---|---|
| `models.py` (≈63 KB) | `IntakeSheet`, `Measurement`, `AppendOnlyModel`, `PackageMeasurement`, `PackagePackaging`, `PackageDamageReport`, `PackageDamagePhoto`, `PackagePhoto`, `IntakeSheetPhoto`, `PackageActivity`, `IntakeAssignment`, `IntakeReview`, `WarehouseAccess`, `IntakeNumber`, `IntakeDeletion`, `FreedReference`, `ProductReceipt`, `ProductReceiptChange`; `VOLUMETRIC_DIVISORS`. |
| `operations.py` | **Every warehouse action** (stage change, measure, pack, damage, photo…): checks permission, writes, logs `PackageActivity`, in one transaction. |
| `views.py` | `IntakeSheetViewSet` (release, reopen, review, assign customer, read label, photos, products, scan, courier arrival). |
| `shipments.py` | `ShipmentViewSet` (lookup, scan, stage, location, problem, measurements, packaging, damage, photos, board). |
| `records.py` | Read-only activity/measurement/packaging/damage lists; `WarehouseReportView`. |
| `intake_numbers.py` | Allocate/free intake numbers, delete empty sheets, archive. |
| `receipts.py` | Ordered vs received product counts per intake sheet. |
| `customers.py` | Matching an intake to a customer. |
| `review.py`, `manager.py` | Manager review queue, stats and activity. |
| `access.py` | `WarehouseAccess` switches and `SectionAllowed` permission. |
| `label_ai.py`, `scanning.py` | AI label reading; barcode/courier scan resolution. |
| `recipients.py`, `messages.py`, `tasks.py`, `report.py` | Who gets handover mails; mail texts; e-mail tasks; daily report. |

### Other apps

| App | Important files |
|---|---|
| `enquiries` | `models.py` (`ContactMessage`, `ContactReply`, `QuoteRequest`, `QuoteReply`), `views.py` (public POST), `replies.py` (office replies by e-mail), `sorting.py` + `tasks.py` (AI topic/urgency/summary). |
| `notifications` | `models.py` (`Notification` kinds `invoice_sent`, `shipment_status`), `services.py` (raise + queue e-mail), `messages.py` (texts NL/EN), `views.py` (list, read, read-all). |
| `tracking` | `models.py` (`Carrier`, `CarrierShipment`, `TrackingEvent`, `TrackingSyncLog`, `TrackingNumberChange`, `CarrierIntegration`), `sync.py` (push + poll → `apply_result()`), `providers.py` (17TRACK client), `adapters/` (`base`, `seventeen_track`, `dhl`, `postnl`, `dpd`, `fedex`, `amazon`, `mock`), `statuses.py`, `normalize.py`, `matching.py`, `staff_views.py`, `integration_views.py`. Guide: [TRACKING.md](TRACKING.md). |
| `prealerts` | `models.py` (`PreAlert`, `PreAlertDocument`), `views.py` (customer + staff viewsets), `reading.py` (AI reads an order screenshot). Guide: [PREALERTS.md](PREALERTS.md). |
| `integrations` | `models.py` (`ApiKey`, `InboundEvent`, `WebhookEndpoint`, `WebhookDelivery`, `Scope`, event types), `authentication.py` (`ApiKeyAuthentication`, `IntegrationUser`), `keys.py` (generate/hash), `permissions.py` (`HasApiKeyScope`), `views.py` (v1 API), `webhooks.py` (build/sign/send), `staff_api.py` (admin page API). Guide: [INTEGRATIONS.md](INTEGRATIONS.md). |
| `docreview` | `models.py` (`DocumentJob`, `DocumentJobAttempt`, `DocumentJobEvent`), `pipeline.py` (steps 1–7), `ai.py` (OpenAI extraction), `validation.py`, `matching.py` (link to customer/shipment/order/invoice), `views.py`. Guide: [DOCUMENT_REVIEW.md](DOCUMENT_REVIEW.md). |
| `assistant` | `ai.py` (one OpenAI call per turn, system prompt, tools), `account_tools.py` (signed-in lookups), `drafts.py` (reply drafts for staff), `views.py`. |
| `payments` | `models.py` (`PaymentInvoice`), `views.py` (`CheckoutView`, `webhook`, `mark_paid`). |
| `shops` | `Shop` model; public list + logo; staff CRUD + reorder. |
| `blog` | `BlogPost` (NL/EN, slug unique per language); public list/detail/cover; staff CRUD. |
| `feedback` | `Feedback` (site / delivery review); public POST; staff list. |
| `loginactivity` | `LoginActivity`, `SecuritySettings`, `BlockedIP`; `recorder.py` (`record()` from every sign-in path), `client.py` (IP, UA), `geo.py`, `security.py` (flag rules), `signals.py`, `views.py` (list, stats, map, suspicious, review, CSV export). |
| `ops` | `BackupRun`; `backup.py` (pg_dump → bucket, prune), `monitoring.py`, `views.py` (`ClientErrorView`, `SystemStatusView`). Guide: [BACKUPS.md](BACKUPS.md). |

## 3. Core domain rules, with code

### 3.1 The shipment lock (`accounts/models.py`)

A shipment cannot be edited once it has gone too far. The rule lives on the
model so the API, the admin, commands and the shell all obey it.

```python
# backend/accounts/models.py — class Package (real code, comments added)

# Who may still change a shipment, by status:
OPEN_STATUSES = (Status.QUOTED, Status.PAID, Status.PURCHASED)          # customer and staff
STAFF_ONLY_STATUSES = (Status.READY_FOR_SHIPPING,)                     # staff only (late parcel into the crate)
LOCKED_STATUSES = (Status.IN_TRANSIT, Status.ARRIVED,                  # nobody
                   Status.DELIVERED, Status.CANCELLED)

# The facts that describe *what was sent and where* — frozen once locked.
FROZEN_FIELDS = ("user", "delivery_address", "delivery_address_text",
                 "description", "weight_kg", "value_eur")

def can_change(self, *, by_staff=False):
    """The one question every write path asks, answered in one place."""
    if self.locked:                       # in transit, arrived, delivered, cancelled
        return False
    return True if by_staff else not self.locked_for_customer

def check_can_change(self, *, by_staff=False):
    """can_change(), but raising. ShipmentLocked becomes HTTP 409 (accounts/errors.py)."""
    if not self.can_change(by_staff=by_staff):
        raise ShipmentLocked(self.lock_reason)
```

Status moves are **forward-only** along `STAGE_ORDER` (stages may be skipped);
`cancelled` is allowed only before the shipment leaves; `delivered` and
`cancelled` are terminal (`Package.check_transition()`). A bulk
`QuerySet.update()` cannot bypass it either (`PackageQuerySet`).

**Why:** "once the crate is on the water, changing what the row says about it
stops being a correction and starts being a lie" (model comment).

### 3.2 The invoice state machine (`invoicing/models.py`)

```python
# backend/invoicing/models.py — class Invoice
class Status(models.TextChoices):
    DRAFT = "draft", "Draft"
    PENDING_REVIEW = "pending_review", "Pending review"
    APPROVED = "approved", "Approved"
    REJECTED = "rejected", "Rejected"
    SENT = "sent", "Sent"

# "To enter this state, the invoice must currently be in one of these."
ALLOWED_FROM = {
    Status.PENDING_REVIEW: (Status.DRAFT, Status.REJECTED),
    Status.APPROVED: (Status.PENDING_REVIEW,),
    Status.REJECTED: (Status.PENDING_REVIEW,),
    Status.SENT: (Status.APPROVED,),
}

def approve(self, reviewed_by):
    self._transition(self.Status.APPROVED, reviewed_by=reviewed_by,
                     reviewed_at=timezone.now(), rejection_reason="")
    record_event(self.package, PackageEvent.Kind.INVOICE_APPROVED,
                 actor=reviewed_by, invoice_id=self.pk)
    from .tasks import render_approved_invoice
    # Queue only AFTER the approval is committed, or the worker can read
    # the row while it still says PENDING_REVIEW and do nothing.
    transaction.on_commit(lambda: self._queue_render(render_approved_invoice))
    return self
```

```mermaid
stateDiagram-v2
    [*] --> draft
    draft --> pending_review: submit_for_review()
    rejected --> pending_review: submit_for_review()
    pending_review --> approved: approve(reviewer)
    pending_review --> rejected: reject(reviewer, reason)
    approved --> sent: render_approved_invoice → mark_sent()
    sent --> [*]
```

A database check constraint requires `reviewed_by` on approved/sent invoices.
If the PDF never renders (no worker, broker down), the invoice stays
`approved` — recover with `python manage.py rerender_invoices`.

### 3.3 Append-only records (`warehouse/models.py`)

```python
# backend/warehouse/models.py
class AppendOnlyQuerySet(models.QuerySet):
    """Refuses bulk update() and delete(), which bypass Model.save()."""
    def update(self, **kwargs):
        raise ImmutableRecord(f"{self.model.__name__} rows cannot be changed.")
    def delete(self):
        raise ImmutableRecord(f"{self.model.__name__} rows cannot be deleted.")

class AppendOnlyModel(models.Model):
    """Write once. Corrections are new rows, never edits."""
    objects = AppendOnlyQuerySet.as_manager()
    class Meta:
        abstract = True
    def save(self, *args, **kwargs):
        if not self._state.adding:          # an existing row → refuse
            raise ImmutableRecord(f"{self.__class__.__name__} rows are append-only. Record a new one instead.")
        return super().save(*args, **kwargs)
    def delete(self, *args, **kwargs):
        raise ImmutableRecord(f"{self.__class__.__name__} rows cannot be deleted.")
```

Used by `PackageMeasurement` (re-measuring writes a new row that `supersedes`
the old one), `PackagePackaging`, `PackageDamagePhoto`, `PackageActivity`,
`IntakeAssignment`, `IntakeReview`, `IntakeDeletion`, `ProductReceiptChange`.
**Why:** these rows are evidence (who measured what, when).

### 3.4 Roles drive flags (`accounts/models.py`)

```python
# (is_staff, is_warehouse) for each role — the flags can never drift from the role.
ROLE_FLAGS = {
    Role.CUSTOMER:  (False, False),
    Role.ADMIN:     (True,  False),
    Role.OFFICE:    (True,  True),
    Role.WAREHOUSE: (False, True),
    Role.MANAGER:   (False, True),   # runs the floor; not the office, not /admin/
    Role.DRIVER:    (False, False),
}
```

`User.save()` calls `_sync_role()`, which sets the flags from the role (and
keeps `is_staff` for superusers), and assigns the next `customer_number`.

### 3.5 Server-side money

- Invoice totals: `invoicing/calculation.py` (Decimal, `ROUND_HALF_UP`). The editor's `invoiceMath.js` is a preview copy.
- Stripe amounts: `payments/views.py` takes the amount from `PaymentInvoice.amount` (cents), never from the browser, and the webhook re-checks `amount_total` and currency before marking paid.

## 4. Permission classes

Defined in `backend/staff/permissions.py` (plus `HasApiKeyScope` in
`integrations/permissions.py`, `SectionAllowed` in `warehouse/access.py`):

```python
class IsStaff(BasePermission):
    """Only active staff accounts. Checked on the server for every request —
    the React app hiding the dashboard is only tidiness."""
    message = "This area is for staff accounts only."
    def has_permission(self, request, view):
        user = request.user
        return bool(user and user.is_authenticated and user.is_active and user.is_staff)
```

| Class | Allows |
|---|---|
| `IsStaff` | active `is_staff` (office, admin, superuser) |
| `IsAdmin` | `user.is_admin` (role admin or superuser) |
| `IsWarehouseManager` | `user.can_manage_warehouse` (admin or warehouse manager) |
| `IsStaffOrWarehouseManager` | staff, or warehouse manager |
| `IsDriverOrStaff` | role driver, or staff |
| `IsWarehouseOrStaff` | staff; warehouse managers; a warehouse account only with an unlocked warehouse session and no pending PIN change |
| `ReadStaffWriteAdmin` | staff may read; only admins may write (`staff/invoice_config.py`) |
| `SectionAllowed` | the warehouse section is switched on for workers and for this floor device |
| `HasApiKeyScope` | API key has `view.required_scope` |

Full matrix per endpoint: [API.md](API.md). Tested in
`config/test_access_matrix.py`.

## 5. Serializers and validation

- Each app's `serializers.py` validates input (DRF field types, `extra_kwargs` required/blank rules, `validate()` methods).
- E-mails are lower-cased on input (`lowercase_email()` in `accounts/serializers.py`); uniqueness is case-insensitive at the DB level (`user_email_ci_unique`).
- Passwords: Django validators with **minimum length 12**, similarity, common-password and numeric checks.
- Uploads: type and size checked per file in the serializer; whole-request size capped by middleware for anonymous endpoints.
- Customer vs staff serializers are separate classes so a customer can never write staff-only fields.

## 6. Background tasks (Celery)

| Task | File | Triggered by |
|---|---|---|
| `render_approved_invoice` | `invoicing/tasks.py` | `Invoice.approve()` (on commit) |
| `send_notification_email` | `notifications/tasks.py` | `notifications/services.py` |
| `send_new_booking_email` | `bookings/tasks.py` | new booking |
| `send_feedback_email` | `feedback/tasks.py` | new feedback |
| `sort_contact_message` | `enquiries/tasks.py` | new contact message (AI) |
| `process_document_job` | `docreview/tasks.py` | `docreview.pipeline.create_job()` |
| `deliver_webhook` | `integrations/tasks.py` | `integrations.webhooks.emit()` |
| `locate_login_activity` | `loginactivity/tasks.py` | `loginactivity.recorder.record()` |
| `send_intake_release_email` | `warehouse/tasks.py` | intake sheet released |
| `send_damage_report_email` | `warehouse/tasks.py` | damage report filed |

Conventions: tasks take an **id**, re-load the row, and exit quietly if it is
gone or already processed (idempotent, because `ACKS_LATE`).

## 7. Management commands

Run with `python manage.py <command>` from `backend/`.

| Command | App | Purpose | Options |
|---|---|---|---|
| `backup_database` | ops | Dump DB → private bucket, prune old copies, write `BackupRun` | — |
| `check_storage` | ops | Write/read/delete a test file in upload storage | — |
| `sync_carrier_tracking` | tracking | Poll tracking for shipments whose `next_sync_at` is due | `--limit` |
| `send_warehouse_report` | warehouse | E-mail the day's warehouse report (CSV) | `--date`, `--yesterday` |
| `send_office_summary` | staff | E-mail the office daily summary | `--date` |
| `purge_login_activity` | loginactivity | Delete login records older than `LOGIN_ACTIVITY_RETENTION_DAYS` (90) | `--dry-run` |
| `rerender_invoices` | invoicing | Re-queue PDFs for approved-but-unrendered invoices | `--invoice`, `--min-age`, `--limit`, `--dry-run` |
| `send_webhooks` | integrations | Send due webhook deliveries (dev / safety net) | — |
| `create_api_key` | integrations | Create an API key, print it once | `name`, `scopes…` |
| `read_document` | docreview | Try the AI reader on one file (saves nothing) | `path`, `--context` |
| `reset_two_factor` | accounts | Remove a user's authenticator (lost phone, last resort) | `email` |
| `rotate_two_factor_key` | accounts | Re-encrypt 2FA secrets with the first key in `DJANGO_TWO_FACTOR_ENCRYPTION_KEYS` | — |
| `seed_demo` | staff | Demo data (DEBUG only) | `--clear`, `--fresh`, `--for` |
| `create_test_invoices` | payments | Three open `PaymentInvoice` rows (dev) | — |

## 8. E-mail

- Backend: console in DEBUG, SMTP otherwise (`DJANGO_EMAIL_BACKEND` overrides). From: `DJANGO_FROM_EMAIL`; Reply-To: `DJANGO_REPLY_TO_EMAIL`.
- Internal alerts (new booking, feedback, pre-alert, damage, backup failure, intake submitted, daily reports) go to one shared inbox, info@paylesshopmore.com, and each has an on/off toggle under Admin Dashboard > Settings > Notifications (`notifications/internal_alerts.py`). Account and customer e-mails are never routed there.
- Customer e-mails respect `notify_shipping` and the user's `language`.
- Warehouse handover mails go to staff with `notify_warehouse` (`warehouse/recipients.py`).

## 9. Files and storage

- `MEDIA_ROOT = backend/media/` unless `AWS_STORAGE_BUCKET_NAME` is set, then an S3-compatible bucket (R2, Spaces, B2, MinIO, S3).
- **Private files are never served from a public URL.** Views stream them after a permission check (e.g. `PackageDocumentViewSet.file`, `PreAlertViewSet.documents`, damage/package photos, invoice PDFs).
- In DEBUG only, `config/urls.py` serves `MEDIA_URL` for convenience.
- On DigitalOcean without a bucket, files on the container disk are **lost on every deploy** — run `check_storage` after configuring.

## 10. Logging

`LOGGING` in `settings.py`: one line per event to **stdout**, level from
`DJANGO_LOG_LEVEL` (default `INFO`). `django.request` logs every 4xx/5xx.
Celery logs under `celery`. With `SENTRY_DSN`, unhandled exceptions go to
Sentry (no personal data). Where to read logs: [TROUBLESHOOTING.md §4](TROUBLESHOOTING.md#4-application-logs).

## 11. Django admin

`/admin/` is available to `is_staff` accounts, throttled and sharing the
per-account lockout, optionally restricted by IP. Each app's `admin.py`
registers its models. Some settings are **only** editable there (e.g.
`PaymentInvoice` rows, `BlockedIP`, `SecuritySettings`).
