# Database Documentation

The data model of PayLessShopMore: every table, its columns and keys, how the
tables relate, and how to change the schema safely.

**Contents**

1. [Overview](#1-overview)
2. [Conventions](#2-conventions)
3. [Entity Relationship Diagrams](#3-entity-relationship-diagrams)
4. [Relationships explained](#4-relationships-explained)
5. [Status and choice values](#5-status-and-choice-values)
6. [Migrations](#6-migrations)
7. [Table reference (every model)](#7-table-reference)

---

## 1. Overview

| Item | Value |
|---|---|
| ORM | Django models (`backend/<app>/models.py`) |
| Production engine | PostgreSQL 17 (DigitalOcean managed, `.do/app.yaml`) |
| Local engines | SQLite (`backend/db.sqlite3`, default) or PostgreSQL 16 (`backend/docker-compose.yml`) |
| Concrete models | **76** in 16 apps (`staff`, `assistant` have none) |
| User model | `accounts.User` (`AUTH_USER_MODEL`) |
| Default primary key | `id` `BigAutoField` (`DEFAULT_AUTO_FIELD`) |
| Time zone | All timestamps stored in UTC (`USE_TZ = True`, `TIME_ZONE = 'UTC'`) |
| Money | `DecimalField` in euros (2 decimals), except `payments.PaymentInvoice.amount` which is **integer cents** |
| Cache table | `django_cache` (created by `createcachetable` when Redis is not used) |
| Django built-in tables | `auth_*`, `django_session`, `django_admin_log`, `django_content_type`, `django_migrations` |

Model counts per app: accounts 19 · warehouse 17 · invoicing 7 · tracking 6 ·
bookings 5 · enquiries 4 · integrations 4 · docreview 3 · loginactivity 3 ·
prealerts 2 · blog, feedback, notifications, ops, payments, shops 1 each.

## 2. Conventions

- **Table names** are `<app>_<model>` (Django default) unless `Meta.db_table` sets one (e.g. `package_measurements`, `package_activity`, `warehouse_access`).
- **Foreign key columns** end in `_id`. `on_delete` is chosen deliberately:
  - `CASCADE` — the child is meaningless without the parent (addresses, invoice lines, photos).
  - `SET_NULL` — keep the record if the related row goes (e.g. `Booking.user`, `Notification.package`).
  - `PROTECT` — an audit row must keep naming the person (e.g. `PackageMeasurement.worker`, `PackageEvent.actor`, `Invoice.reviewed_by`).
- **`related_name='+'`** means "no reverse accessor" (used for audit "by" columns).
- **Choices** are `TextChoices` enums inside the model; the DB stores the short value (`"in_transit"`), the label is for display.
- **Singleton settings tables** have one row: `SiteSettings`, `AboutPage`, `TwoFactorPolicy`, `InvoiceSettings`, `SecuritySettings` (pk=1), `WarehouseAccess`.
- **Sequences** for human numbers: `CustomerNumberSequence` (PLSM-C00001), `ShippingNumberSequence` (PLSM-00001), `InvoiceNumberSequence` (per year), `IntakeNumber` (register with reuse rules).
- **Append-only tables** inherit `warehouse.models.AppendOnlyModel` or enforce immutability in their queryset (`FloorEventQuerySet`, `DocumentJobEvent`): no updates, no deletes.
- `created_at` / `updated_at` use `auto_now_add` / `auto_now`.

## 3. Entity Relationship Diagrams

The full schema has 76 tables, so it is drawn as one core diagram plus one
per domain. Only key columns are shown; every column is in [§7](#7-table-reference).

### 3.1 Core: customers, shipments, bookings, invoices

```mermaid
erDiagram
    USER ||--o{ ADDRESS : "has"
    USER ||--o{ PACKAGE : "owns"
    USER ||--o{ BOOKING : "submits (nullable)"
    USER ||--o{ PACKAGE_DOCUMENT : "uploads"
    USER ||--o{ NOTIFICATION : "receives"
    USER ||--o{ PREALERT : "sends"
    ADDRESS ||--o{ PACKAGE : "delivery_address"
    PACKAGE ||--o| BOOKING : "booking (1:1)"
    PACKAGE ||--o| INVOICE : "invoice (1:1)"
    PACKAGE ||--o{ PACKAGE_EVENT : "timeline"
    PACKAGE ||--o{ PACKAGE_DOCUMENT : "documents"
    PACKAGE ||--o| DELIVERY_CONFIRMATION : "proof (1:1)"
    PACKAGE ||--o{ NOTIFICATION : "about"
    BOOKING ||--o{ BOOKING_ORDER : "orders (webshops)"
    BOOKING_ORDER ||--o{ BOOKING_PRODUCT : "products"
    BOOKING ||--o{ BOOKING_ATTACHMENT : "files"
    BOOKING_ORDER ||--o{ BOOKING_ATTACHMENT : "screenshots"
    SHOP ||--o{ BOOKING_ORDER : "shop (nullable)"
    INVOICE ||--o{ INVOICE_LINE : "lines"
    INVOICE ||--o{ INVOICE_HISTORY : "history"
    INVOICE ||--o{ NOTIFICATION : "about"

    USER { bigint id PK  string email UK  string role  int customer_number UK }
    PACKAGE { bigint id PK  bigint user_id FK  string tracking_number UK  string status  string warehouse_stage }
    BOOKING { bigint id PK  bigint user_id FK  bigint package_id FK  string status  string shipping_number }
    INVOICE { bigint id PK  bigint package_id FK  string status  string reference UK }
```

### 3.2 Warehouse

```mermaid
erDiagram
    INTAKE_SHEET }o--o| BOOKING : "booking"
    INTAKE_SHEET }o--o| PACKAGE : "package"
    INTAKE_SHEET }o--o| USER : "customer (PROTECT)"
    INTAKE_SHEET ||--o{ MEASUREMENT : "measured lines"
    INTAKE_SHEET ||--o{ INTAKE_SHEET_PHOTO : "photos"
    INTAKE_SHEET ||--o{ INTAKE_ASSIGNMENT : "customer moves (append-only)"
    INTAKE_SHEET ||--o{ INTAKE_REVIEW : "manager verdicts (append-only)"
    INTAKE_SHEET ||--o{ PRODUCT_RECEIPT : "counts"
    INTAKE_SHEET ||--o| INTAKE_NUMBER : "number entry"
    BOOKING_PRODUCT ||--o{ PRODUCT_RECEIPT : "received qty"
    PACKAGE ||--o{ PACKAGE_MEASUREMENT : "weighings (append-only)"
    PACKAGE_MEASUREMENT ||--o| PACKAGE_MEASUREMENT : "supersedes"
    PACKAGE ||--o{ PACKAGE_PACKAGING : "packaging (append-only)"
    PACKAGE ||--o{ PACKAGE_DAMAGE_REPORT : "damage"
    PACKAGE_DAMAGE_REPORT ||--o{ PACKAGE_DAMAGE_PHOTO : "photos"
    PACKAGE ||--o{ PACKAGE_PHOTO : "photos"
    PACKAGE ||--o{ PACKAGE_ACTIVITY : "audit log (append-only)"
    USER ||--o{ PACKAGE_ACTIVITY : "worker (PROTECT)"
```

### 3.3 Tracking and pre-alerts

```mermaid
erDiagram
    CARRIER ||--o{ CARRIER_SHIPMENT : "carrier (PROTECT)"
    CARRIER ||--o{ PREALERT : "carrier (PROTECT)"
    BOOKING_ORDER ||--o{ CARRIER_SHIPMENT : "incoming"
    PREALERT ||--o| CARRIER_SHIPMENT : "1:1"
    PACKAGE ||--o{ CARRIER_SHIPMENT : "onward"
    CARRIER_SHIPMENT ||--o{ TRACKING_EVENT : "history"
    CARRIER_SHIPMENT ||--o{ TRACKING_SYNC_LOG : "sync log"
    CARRIER_SHIPMENT ||--o{ TRACKING_NUMBER_CHANGE : "corrections"
    PREALERT ||--o{ PREALERT_DOCUMENT : "shop invoice files"
    PREALERT }o--o| PACKAGE : "added to"
    PREALERT }o--o| SHOP : "shop"
    USER ||--o{ PREALERT : "owner"
```

A `CarrierShipment` belongs to **exactly one** of `order`, `prealert` or
`onward_package` (database check constraint).

### 3.4 Sign-in, security and floor devices

```mermaid
erDiagram
    USER ||--o| TWO_FACTOR_DEVICE : "authenticator (1:1)"
    USER ||--o{ TWO_FACTOR_RECOVERY_CODE : "10 codes"
    USER ||--o| WAREHOUSE_PIN : "PIN (1:1)"
    USER ||--o{ WAREHOUSE_SIGN_IN_CODE : "e-mailed codes"
    FLOOR_DEVICE ||--o{ FLOOR_DEVICE_ACCESS : "grants"
    FLOOR_LOCATION ||--o{ FLOOR_DEVICE_ACCESS : "grants"
    FLOOR_DEVICE ||--o{ FLOOR_EVENT : "events"
    USER ||--o{ FLOOR_EVENT : "events"
    USER ||--o{ LOGIN_ACTIVITY : "attempts"
```

### 3.5 Integrations, AI document review, payments

```mermaid
erDiagram
    API_KEY ||--o{ INBOUND_EVENT : "sent (PROTECT)"
    WEBHOOK_ENDPOINT ||--o{ WEBHOOK_DELIVERY : "deliveries"
    DOCUMENT_JOB ||--o{ DOCUMENT_JOB_ATTEMPT : "attempts"
    DOCUMENT_JOB ||--o{ DOCUMENT_JOB_EVENT : "audit (append-only)"
    DOCUMENT_JOB }o--o| PACKAGE_DOCUMENT : "source / filed"
    DOCUMENT_JOB }o--o| BOOKING_ATTACHMENT : "source"
    DOCUMENT_JOB }o--o| USER : "customer"
    DOCUMENT_JOB }o--o| PACKAGE : "linked"
    DOCUMENT_JOB }o--o| BOOKING_ORDER : "linked"
    DOCUMENT_JOB }o--o| INVOICE : "linked"
    PAYMENT_INVOICE { string number UK  int amount_cents  string status  string stripe_session_id }
```

> ⚠️ **Gap:** `payments.PaymentInvoice` has **no foreign key** to
> `invoicing.Invoice` or `accounts.Package`. It is matched only by the printed
> number (`PLSM-` + 4–8 digits). Marking it paid does not change the invoice or
> the shipment status. This is intentional in the current code (see the model
> docstring) but means the office must reconcile payments by hand.

## 4. Relationships explained

| Relationship | Type | Meaning / rule |
|---|---|---|
| `User` → `Address` | one-to-many, CASCADE | A customer has many addresses; exactly one is default (partial unique constraint `unique_default_address_per_user`). |
| `User` → `Package` | one-to-many, CASCADE | Shipments belong to one customer. Deleting a customer with shipments is replaced by **anonymisation** (`AccountDeleteView`). |
| `Package` → `Address` | many-to-one, SET_NULL | Plus `delivery_address_text`, a frozen copy, so the shipment keeps its address even if the address row changes. |
| `Booking` ↔ `Package` | one-to-one, SET_NULL | Created when the office starts work on a booking (`bookings/shipments.py`). |
| `Booking` → `BookingOrder` → `BookingProduct` | one-to-many chains | Booking = form; order = one webshop; product = one line with price check and received state. |
| `Package` ↔ `Invoice` | one-to-one, CASCADE | One invoice per shipment. |
| `Invoice` → `InvoiceLine` | one-to-many, CASCADE | Charge/adjustment lines of a composed invoice. |
| `Invoice` → `InvoiceHistory` | one-to-many, SET_NULL | Who did what, with a JSON snapshot; survives invoice deletion. |
| `Package` → `PackageEvent` | one-to-many, CASCADE | The customer-visible timeline ("kept for good"). Check constraint on invoice event kinds. |
| `IntakeSheet` → `Package` / `Booking` / customer | many-to-one, SET_NULL / PROTECT | An intake (one delivery) is tied to a customer and optionally to a shipment and booking. |
| `ProductReceipt` (`IntakeSheet` × `BookingProduct`) | junction with payload | One row per sheet + product (`one_receipt_per_sheet_product`), quantity received. History in `ProductReceiptChange`. |
| `FloorDeviceAccess` (`FloorDevice` × `FloorLocation`) | many-to-many via junction | Which devices may be used in which warehouse areas (`unique_floor_device_location`). |
| `PackageMeasurement.supersedes` | self one-to-one | Re-measuring creates a new row pointing at the old one. |
| `CarrierShipment` | polymorphic owner | Exactly one of booking order / pre-alert / onward package (check constraint). |
| `InboundEvent` (`api_key`, `external_id`) | unique when `external_id` set | Idempotent event intake from other programs. |
| `Feedback.package` | unique when `kind='delivery'` | One delivery review per shipment. |
| `BlogPost` (`slug`, `language`) | unique together | Same slug allowed once per language. |

## 5. Status and choice values

### Shipment (`accounts.Package.status`)

```mermaid
stateDiagram-v2
    [*] --> quoted
    quoted --> paid
    paid --> purchased
    purchased --> ready_for_shipping
    ready_for_shipping --> in_transit
    in_transit --> arrived
    arrived --> delivered
    quoted --> cancelled
    paid --> cancelled
    purchased --> cancelled
    ready_for_shipping --> cancelled
    delivered --> [*]
    cancelled --> [*]
```

Forward moves may skip stages; backward moves are refused; `delivered` and
`cancelled` are terminal; `cancelled` only before `in_transit`
(`Package.check_transition`). Lock tiers: open = quoted/paid/purchased;
staff-only = ready_for_shipping; locked = in_transit/arrived/delivered/cancelled.

### Warehouse stage (`accounts.Package.warehouse_stage`)

`awaiting_pickup` (Package expected) → `received` → `awaiting_measurement` →
`measured` → `awaiting_packaging` → `packed` → `ready` → `shipped`. May move
both ways (corrections). Warehouse workers may only set `received`,
`awaiting_measurement`, `measured` (`WAREHOUSE_WORKER_STAGES`); time limits
per stage in `WAREHOUSE_STAGE_LIMITS` drive the "waiting too long" board.

### Other enums

| Field | Values |
|---|---|
| `User.role` | `customer`, `admin`, `office`, `warehouse`, `driver`, `manager` |
| `Booking.status` | `new`, `confirmed`, `booked_in`, `shipped`, `cancelled` |
| `Booking.freight` / `Package.freight` | `sea`, `air` |
| `Invoice.status` | `draft`, `pending_review`, `approved`, `rejected`, `sent` |
| `PaymentInvoice.status` | `open`, `paid` |
| `TwoFactorPolicy.mode` | `disabled`, `optional`, `required_admins`, `required_all` |
| `Notification.kind` | `invoice_sent`, `shipment_status` |
| `ApiKey.scopes` (JSON list) | `shipments:read`, `invoices:read`, `events:write`, `documents:write` |
| Webhook event types | `shipment.status_changed`, `invoice.approved`, `invoice.sent`, `ping` |

Other enums (damage types, packaging types, tracking statuses, document job
statuses, …) are `TextChoices` classes inside their models.

## 6. Migrations

### Everyday commands (run in `backend/`)

| Task | Command |
|---|---|
| Apply all pending migrations | `python manage.py migrate` |
| See which are applied | `python manage.py showmigrations` |
| Create migrations after changing `models.py` | `python manage.py makemigrations <app>` |
| Check nothing is missing (CI does this) | `python manage.py makemigrations --check --dry-run` |
| Show the SQL a migration will run | `python manage.py sqlmigrate <app> <number>` |
| Roll an app back to a migration | `python manage.py migrate <app> <number>` 🟠 |

### Rules for this project

1. **Every model change ships with its migration in the same commit.** CI fails otherwise (`ci.yml` → "Missing migrations").
2. **Name migrations** descriptively: `python manage.py makemigrations warehouse --name product_receipts` (the existing ones follow this style, e.g. `0015_product_receipts.py`).
3. **Data migrations** (`RunPython`) are used for back-fills and seeds — e.g. `accounts/0008_backfill_package_events.py`, `accounts/0031_number_existing_customers.py`, `tracking/0002_seed_carriers.py`, `invoicing/0006_seed_ports_and_charges.py`. Always give a reverse function (or `migrations.RunPython.noop`).
4. **Adding a non-null column** to a table with data: add it nullable or with a default, back-fill in a data migration, then tighten.
5. **Test on PostgreSQL** before deploying a migration that adds constraints, changes types or uses database functions — CI runs on SQLite (see [TESTING.md](TESTING.md)).
6. **Production applies migrations automatically**: `backend/entrypoint.sh` runs `migrate --noinput` on every start; if it fails, gunicorn never starts and the health check fails. Make migrations backward-compatible with the previous code for zero-surprise deploys.
7. **Back up first** for destructive migrations: `python manage.py backup_database` ([BACKUPS.md](BACKUPS.md)).

### Migration counts per app (2026-11-26)

accounts 40 · warehouse 15 · bookings 13 · tracking 8 · invoicing 6 ·
enquiries 4 · prealerts 2 · integrations 1 · docreview 1 · loginactivity 1 ·
payments 1 · blog, feedback, notifications, ops, shops: see their `migrations/` folders.

---

## 7. Table reference

Generated from the model definitions on 2026-11-26. Columns inherited from
Django (`AbstractUser`) are marked. `FK →` columns store the target's `id`.
Choice enums are named; their values are in the model file.

### `accounts`

#### User  
`accounts_user` — Every account (customers, staff, warehouse, drivers). Docstring: "A customer."

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** |
| `password` | varchar(128) | hashed (Argon2id) (from `AbstractUser`) |
| `last_login` | timestamp | null (from `AbstractUser`) |
| `is_superuser` | boolean |  (from `AbstractUser`) |
| `username` | varchar(150) | unique (= e-mail for sign-ups) (from `AbstractUser`) |
| `first_name` | varchar(150) |  (from `AbstractUser`) |
| `last_name` | varchar(150) |  (from `AbstractUser`) |
| `is_staff` | boolean | set from role (from `AbstractUser`) |
| `is_active` | boolean |  (from `AbstractUser`) |
| `date_joined` | timestamp |  (from `AbstractUser`) |
| `email` | varchar(254) email | unique |
| `phone_number` | varchar(20) |  |
| `is_warehouse` | boolean | default `False` |
| `role` | varchar(10) | choices: Role, default `Role.CUSTOMER`, indexed |
| `notify_shipping` | boolean | default `True` |
| `notify_offers` | boolean | default `False` |
| `notify_newsletter` | boolean | default `False` |
| `notify_warehouse` | boolean | default `True` |
| `language` | varchar(5) | choices: Language |
| `anonymised_at` | timestamp | null |
| `customer_number` | integer ≥0 | unique, null |
| `created_at` | timestamp |  |
| `updated_at` | timestamp |  |

Constraints: `user_email_ci_unique`

#### CustomerNumberSequence  
`accounts_customernumbersequence` — The customer numbers, counting up: 1, 2, 3 ... (shown as PLSM-C00001).

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `last_number` | integer ≥0 | default `0` |

#### Address  
`accounts_address` — One of a customer's delivery addresses.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `user_id` | FK → `accounts.User` | on delete CASCADE |
| `label` | varchar(50) |  |
| `street` | varchar(255) |  |
| `house_number` | varchar(20) |  |
| `postal_code` | varchar(20) |  |
| `city` | varchar(100) |  |
| `country` | varchar(2) | choices: Country, default `Country.CURACAO` |
| `is_default` | boolean | default `False` |
| `created_at` | timestamp |  |
| `updated_at` | timestamp |  |

Constraints: `unique_default_address_per_user`

#### Package  
`accounts_package` — A shipment belonging to a customer.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `user_id` | FK → `accounts.User` | on delete CASCADE |
| `warehouse_stage` | varchar(20) | choices: WarehouseStage, default `WarehouseStage.AWAITING_PIC…` |
| `warehouse_stage_at` | timestamp | default `timezone.now` |
| `warehouse_location` | varchar(40) |  |
| `received_at` | timestamp | null |
| `sent_to_warehouse_at` | timestamp | null |
| `problem_note` | varchar(500) |  |
| `problem_reported_at` | timestamp | null |
| `problem_reported_by_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `delivery_address_id` | FK → `accounts.Address` | null, on delete SET_NULL |
| `delivery_address_text` | text |  |
| `tracking_number` | varchar(50) | unique |
| `description` | text |  |
| `freight` | varchar(10) | choices: Freight |
| `handover` | varchar(10) | choices: Handover, default `Handover.DELIVERY` |
| `handover_chosen_at` | timestamp | null |
| `status` | varchar(20) | choices: Status, default `Status.QUOTED` |
| `weight_kg` | decimal(8,3) | null |
| `value_eur` | decimal(10,2) | null |
| `shipped_at` | timestamp | null |
| `delivered_at` | timestamp | null |
| `estimated_arrival` | date | null |
| `created_at` | timestamp |  |
| `updated_at` | timestamp |  |

#### PackageDocument  
`accounts_packagedocument` — A file the customer attached to their own shipment.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `customer_id` | FK → `accounts.User` | on delete CASCADE |
| `package_id` | FK → `accounts.Package` | null, on delete SET_NULL |
| `uploaded_by_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `kind` | varchar(20) | choices: Kind, default `Kind.RECEIPT` |
| `file` | varchar(100) file path |  |
| `original_name` | varchar(255) |  |
| `content_type` | varchar(100) |  |
| `size_bytes` | integer ≥0 | default `0` |
| `note` | varchar(255) |  |
| `created_at` | timestamp |  |

#### PackageEvent  
`accounts_packageevent` — One thing that happened to an order, kept for good.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `package_id` | FK → `accounts.Package` | on delete CASCADE |
| `kind` | varchar(32) | choices: Kind |
| `at` | timestamp | default `timezone.now` |
| `recorded_at` | timestamp |  |
| `actor_id` | FK → `accounts.User` | null, on delete PROTECT |
| `context` | json | default `dict` |

#### DeliveryConfirmation  
`accounts_deliveryconfirmation` — Proof that a driver handed a shipment over: who took it, and a photo.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `package_id` | 1:1 → `accounts.Package` | on delete CASCADE |
| `driver_id` | FK → `accounts.User` | on delete PROTECT |
| `recipient_name` | varchar(150) |  |
| `note` | varchar(500) |  |
| `photo` | varchar(100) file path |  |
| `photo_content_type` | varchar(20) |  |
| `delivered_at` | timestamp | default `timezone.now`, indexed |

#### WarehouseSignInCode  
`accounts_warehousesignincode` — A short code an admin has e-mailed to a warehouse worker so they can sign in.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `user_id` | FK → `accounts.User` | on delete CASCADE |
| `code_hash` | varchar(64) |  |
| `issued_by_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `created_at` | timestamp |  |
| `expires_at` | timestamp |  |
| `used_at` | timestamp | null |
| `attempts` | smallint ≥0 | default `0` |
| `shown_on_screen` | boolean | default `False` |

#### FloorDevice  
`accounts_floordevice` — A phone or scanner the warehouse floor shares, registered by an admin.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `name` | varchar(80) |  |
| `token_hash` | varchar(64) | unique |
| `created_at` | timestamp |  |
| `created_by_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `last_seen_at` | timestamp | null |
| `revoked_at` | timestamp | null |
| `revoked_by_id` | FK → `accounts.User` | null, on delete SET_NULL |

#### FloorLocation  
`accounts_floorlocation` — An area of the warehouse a floor device can be allowed into.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `name` | varchar(80) | unique |
| `description` | varchar(200) |  |
| `sections` | json | default `list` |
| `created_at` | timestamp |  |
| `updated_at` | timestamp |  |

#### FloorDeviceAccess  
`accounts_floordeviceaccess` — One grant: this floor device may be used in this location.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `device_id` | FK → `accounts.FloorDevice` | on delete CASCADE |
| `location_id` | FK → `accounts.FloorLocation` | on delete CASCADE |
| `granted_by_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `granted_at` | timestamp |  |

Constraints: `unique_floor_device_location`

#### WarehousePin  
`accounts_warehousepin` — A warehouse worker's four-digit PIN, for signing in on a floor device.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `user_id` | 1:1 → `accounts.User` | on delete CASCADE |
| `pin_hash` | varchar(128) |  |
| `set_at` | timestamp |  |
| `failed_attempts` | smallint ≥0 | default `0` |
| `locked_at` | timestamp | null |
| `must_change` | boolean | default `False` |

#### FloorEvent  
`accounts_floorevent` — Who signed in on which floor device, what happened to their PIN, and who opened, switched off or changed a warehouse account.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `kind` | varchar(20) | choices: Kind |
| `user_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `device_id` | FK → `accounts.FloorDevice` | null, on delete SET_NULL |
| `actor_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `location_id` | FK → `accounts.FloorLocation` | null, on delete SET_NULL |
| `location_name` | varchar(80) |  |
| `details` | json | default `dict` |
| `created_at` | timestamp |  |

#### SiteSettings  
`accounts_sitesettings` — Switches for the public website, set by an admin in the Django admin.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `show_stats_band` | boolean | default `False` |
| `show_calculator` | boolean | default `True` |
| `show_pay_online` | boolean | default `False` |
| `show_about_page` | boolean | default `True` |
| `maintenance_mode` | boolean | default `False` |
| `company_name` | varchar(100) | default `'Pay Less Shop More'` |
| `company_street` | varchar(100) | default: company detail (see model) |
| `company_postcode_city` | varchar(100) | default: company detail (see model) |
| `company_kvk` | varchar(20) | default: company detail (see model) |
| `company_vat` | varchar(20) | default: company detail (see model) |
| `company_iban` | varchar(34) | default: company detail (see model) |
| `company_email` | varchar(254) email | default: company detail (see model) |
| `company_website` | varchar(100) | default `'www.paylessshopmore.com'` |
| `company_phone` | varchar(30) | default: company detail (see model) |

#### AboutPage  
`accounts_aboutpage` — The words on the About us page that an admin can change.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `years_in_business` | smallint ≥0 | default `14` |
| `headline_nl` | varchar(200) |  |
| `headline_en` | varchar(200) |  |
| `intro_nl` | text |  |
| `intro_en` | text |  |
| `story_nl` | text |  |
| `story_en` | text |  |

#### TwoFactorPolicy  
`accounts_twofactorpolicy` — The admin's choice of how strict two-factor sign-in is. One row only.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `mode` | varchar(20) | choices: Mode, default `Mode.DISABLED` |
| `updated_at` | timestamp |  |
| `updated_by_id` | FK → `accounts.User` | null, on delete SET_NULL |

#### TwoFactorDevice  
`accounts_twofactordevice` — A person's authenticator app.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `user_id` | 1:1 → `accounts.User` | on delete CASCADE |
| `secret_encrypted` | text |  |
| `created_at` | timestamp |  |
| `confirmed_at` | timestamp | null |
| `last_used_step` | bigint | default `0` |

#### TwoFactorRecoveryCode  
`accounts_twofactorrecoverycode` — A one-time code for when the phone is lost. Ten are made at setup.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `user_id` | FK → `accounts.User` | on delete CASCADE |
| `lookup` | varchar(8) |  |
| `code_hash` | varchar(200) |  |
| `used_at` | timestamp | null |

#### TwoFactorAuditEvent  
`accounts_twofactorauditevent` — What happened with two-factor sign-in, and who did it. Never a secret, a code or a password - only the fact that something happened.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `kind` | varchar(30) | choices: Kind |
| `user_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `actor_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `detail` | json | default `dict` |
| `ip_address` | inet | null |
| `created_at` | timestamp |  |


### `bookings`

#### Booking  
`bookings_booking` — One booking form.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `shipping_number` | varchar(50) |  |
| `status` | varchar(20) | choices: Status, default `Status.NEW` |
| `volume_m3` | decimal(8,3) | null |
| `weight_kg` | decimal(8,2) | null |
| `packing_quality` | varchar(10) | choices: PackingQuality |
| `office_notes` | text |  |
| `office_emailed_at` | timestamp | null |
| `freight` | varchar(10) | choices: Freight, default `Freight.SEA` |
| `destination` | varchar(10) | choices: Destination |
| `destination_other` | varchar(100) |  |
| `sender_first_name` | varchar(150) |  |
| `sender_last_name` | varchar(150) |  |
| `sender_address` | varchar(255) |  |
| `sender_postal_code` | varchar(20) |  |
| `sender_city` | varchar(100) |  |
| `sender_phone` | varchar(20) |  |
| `sender_email` | varchar(254) email |  |
| `recipient_first_name` | varchar(150) |  |
| `recipient_last_name` | varchar(150) |  |
| `recipient_address` | varchar(255) |  |
| `recipient_city` | varchar(100) |  |
| `recipient_phone` | varchar(20) |  |
| `recipient_email` | varchar(254) email |  |
| `recipient_crib_number` | varchar(30) |  |
| `packing` | varchar(10) | choices: Packing, default `Packing.SENDER` |
| `payment` | varchar(10) | choices: Payment, default `Payment.BANK` |
| `quantity` | integer ≥0 | null |
| `unit` | varchar(10) | choices: Unit, default `Unit.BOXES` |
| `contents` | text |  |
| `contents_attached` | boolean | default `False` |
| `value_eur` | decimal(10,2) | null |
| `vehicle` | varchar(12) | choices: Vehicle, default `Vehicle.NOT_APPLICABLE` |
| `emigration` | boolean | default `False` |
| `id_present` | boolean | default `False` |
| `deregistered` | boolean | default `False` |
| `deregistration_present` | boolean | default `False` |
| `insured` | boolean | default `False` |
| `insured_value_eur` | decimal(10,2) | null |
| `notes` | text |  |
| `signature_name` | varchar(200) |  |
| `agreed_terms` | boolean | default `False` |
| `signed_at` | timestamp | null |
| `user_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `language` | varchar(5) |  |
| `package_id` | 1:1 → `accounts.Package` | null, on delete SET_NULL |
| `created_at` | timestamp |  |
| `updated_at` | timestamp |  |

#### BookingOrder  
`bookings_bookingorder` — One store on the booking form: which webshop the customer bought from and what they bought there ("Uw bestellingen" on the form). A booking has one or more, and each can carry a screenshot of the order (BookingAttachment.order).

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `booking_id` | FK → `bookings.Booking` | on delete CASCADE |
| `shop_id` | FK → `shops.Shop` | null, on delete SET_NULL |
| `shop_name` | varchar(80) |  |
| `description` | varchar(255) |  |
| `tracking_code` | varchar(255) |  |
| `position` | smallint ≥0 | default `0` |
| `order_number` | varchar(100) |  |
| `invoice_requested_at` | timestamp | null |
| `invoice_requested_by_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `confirmation_requested_at` | timestamp | null |
| `confirmation_requested_by_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `received_at` | timestamp | null |
| `received_by_id` | FK → `accounts.User` | null, on delete SET_NULL |

#### BookingAttachment  
`bookings_bookingattachment` — A file about a webshop order on a booking.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `booking_id` | FK → `bookings.Booking` | on delete CASCADE |
| `order_id` | FK → `bookings.BookingOrder` | null, on delete CASCADE |
| `file` | varchar(100) file path |  |
| `kind` | varchar(20) | choices: Kind, default `Kind.SCREENSHOT` |
| `original_name` | varchar(255) |  |
| `content_type` | varchar(100) |  |
| `size_bytes` | integer ≥0 | default `0` |
| `created_at` | timestamp |  |

#### BookingProduct  
`bookings_bookingproduct` — One product within a store row: what exactly the customer bought, with a link to it on the webshop, the price they paid and how many.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `order_id` | FK → `bookings.BookingOrder` | on delete CASCADE |
| `booking_id` | FK → `bookings.Booking` | on delete CASCADE |
| `description` | varchar(255) |  |
| `url` | varchar(2000) url |  |
| `customer_price_eur` | decimal(10,2) | null |
| `quantity` | integer ≥0 | default `1` |
| `screenshot_id` | 1:1 → `bookings.BookingAttachment` | null, on delete SET_NULL |
| `verified_price_eur` | decimal(10,2) | null |
| `verification_status` | varchar(20) | choices: Verification, default `Verification.NOT_CHECKED` |
| `staff_notes` | text |  |
| `verified_by_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `verified_at` | timestamp | null |
| `received_at` | timestamp | null |
| `received_by_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `position` | smallint ≥0 | default `0` |
| `created_at` | timestamp |  |
| `updated_at` | timestamp |  |

#### ShippingNumberSequence  
`bookings_shippingnumbersequence` — The office's shipping numbers, counting up: PLSM-00001, PLSM-00002, ...

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `last_number` | integer ≥0 | default `0` |


### `enquiries`

#### ContactMessage  
`enquiries_contactmessage` — A message from the contact page.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `name` | varchar(150) |  |
| `email` | varchar(254) email |  |
| `subject` | varchar(100) |  |
| `message` | text |  |
| `handled` | boolean | default `False` |
| `language` | varchar(5) |  |
| `created_at` | timestamp |  |
| `ai_topic` | varchar(20) | choices: Topic |
| `ai_urgency` | varchar(10) | choices: Urgency |
| `ai_summary` | varchar(200) |  |
| `ai_sorted_at` | timestamp | null |

#### ContactReply  
`enquiries_contactreply` — One answer the office sent to a contact message, from the dashboard.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `message_id` | FK → `enquiries.ContactMessage` | on delete CASCADE |
| `author_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `body` | text |  |
| `created_at` | timestamp |  |
| `emailed_at` | timestamp | null |
| `send_error` | varchar(300) |  |

#### QuoteRequest  
`enquiries_quoterequest` — A "request a quote" submission from a destination page.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `destination` | varchar(100) |  |
| `first_name` | varchar(150) |  |
| `last_name` | varchar(150) |  |
| `email` | varchar(254) email |  |
| `message` | text |  |
| `file` | varchar(100) file path | null |
| `status` | varchar(20) | choices: Status, default `Status.NEW` |
| `language` | varchar(5) |  |
| `created_at` | timestamp |  |
| `updated_at` | timestamp |  |

#### QuoteReply  
`enquiries_quotereply` — One answer the office sent to a quote request, from the dashboard.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `quote_id` | FK → `enquiries.QuoteRequest` | on delete CASCADE |
| `author_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `body` | text |  |
| `created_at` | timestamp |  |
| `emailed_at` | timestamp | null |
| `send_error` | varchar(300) |  |


### `invoicing`

#### Invoice  
`invoicing_invoice` — The invoice for one shipment, and its position in the review flow.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `package_id` | 1:1 → `accounts.Package` | on delete CASCADE |
| `status` | varchar(20) | choices: Status, default `Status.DRAFT` |
| `reviewed_by_id` | FK → `accounts.User` | null, on delete PROTECT |
| `reviewed_at` | timestamp | null |
| `rejection_reason` | text |  |
| `created_by_id` | FK → `accounts.User` | null, on delete PROTECT |
| `invoice_date` | date | null |
| `created_at` | timestamp |  |
| `updated_at` | timestamp |  |
| `sent_at` | timestamp | null |
| `pdf` | varchar(100) file path |  |
| `document_filename` | varchar(255) |  |
| `document_size` | integer ≥0 | null |
| `document_content_type` | varchar(100) |  |
| `document_uploaded_at` | timestamp | null |
| `document_uploaded_by_id` | FK → `accounts.User` | null, on delete PROTECT |
| `composed` | boolean | default `False` |
| `reference` | varchar(30) | unique, null |
| `bill_to` | text |  |
| `phone` | varchar(30) |  |
| `relation_number` | varchar(50) |  |
| `order_number` | varchar(50) |  |
| `shipment_number` | varchar(50) |  |
| `freight` | varchar(10) | choices: Freight |
| `port_of_loading` | varchar(100) |  |
| `port_of_discharge` | varchar(100) |  |
| `goods_description` | varchar(300) |  |
| `pieces` | integer ≥0 | null |
| `weight_kg` | decimal(10,2) | null |
| `volume_m3` | decimal(10,3) | null |
| `volume_weight_kg` | decimal(10,2) | null |
| `measurements` | json | default `list` |
| `insured_value` | decimal(12,2) | null |
| `own_risk` | decimal(10,2) | null |
| `export_verified` | boolean | default `False` |
| `vat_rate` | decimal(5,2) | default `0` |
| `texts` | json | default `dict` |

#### InvoiceLine  
`invoicing_invoiceline` — One line of money on a composed invoice.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `invoice_id` | FK → `invoicing.Invoice` | on delete CASCADE |
| `kind` | varchar(12) | choices: Kind, default `Kind.CHARGE` |
| `position` | smallint ≥0 | default `0` |
| `description` | varchar(300) |  |
| `amount` | decimal(12,2) |  |

#### InvoiceNumberSequence  
`invoicing_invoicenumbersequence` — The last invoice number handed out, per year.

| Column | Type | Notes |
|---|---|---|
| `year` | smallint ≥0 | **PK** |
| `last_number` | integer ≥0 | default `0` |

#### InvoiceSettings  
`invoicing_invoicesettings` — How invoices are numbered, taxed and worded. One row, edited by admins.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `number_prefix` | varchar(10) | default `'PLSM'` |
| `number_include_year` | boolean | default `True` |
| `number_digits` | smallint ≥0 | default `4` |
| `standard_vat_rate` | decimal(5,2) | default `Decimal('21.00')` |
| `export_vat_rate` | decimal(5,2) | default `Decimal('0.00')` |
| `insurance_rate_percent` | decimal(6,3) | null |
| `insurance_minimum` | decimal(10,2) | null |
| `payment_instructions` | text | default `'Gelieve bij betaling het z…` |
| `terms_intro` | text | default `'Wanneer u een zending doet…` |
| `terms_items` | text | default `'De Algemene voorwaarden va…` |
| `exclusions_title` | text | default `'{bedrijf} is niet verantwo…` |
| `exclusions_items` | text | default `'Opslag en/of havenkosten\n…` |
| `export_vat_note` | text | default `'0% Nederlandse omzetbelast…` |
| `footer_text` | text | default `'On all our warehousing ser…` |

#### Port  
`invoicing_port` — A port (or airport) offered in the editor's Laadhaven/Loshaven lists.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `name` | varchar(100) | unique |
| `freight` | varchar(4) | choices: FreightScope, default `FreightScope.SEA` |
| `for_loading` | boolean | default `False` |
| `for_discharge` | boolean | default `True` |
| `destination_code` | varchar(10) |  |
| `is_default` | boolean | default `False` |
| `position` | smallint ≥0 | default `0` |
| `active` | boolean | default `True` |

#### ChargeType  
`invoicing_chargetype` — A service the editor offers as a charge line: "Zeevracht", "Laadkosten".

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `name` | varchar(200) | unique |
| `freight` | varchar(4) | choices: FreightScope, default `FreightScope.BOTH` |
| `default_amount` | decimal(10,2) | null |
| `position` | smallint ≥0 | default `0` |
| `active` | boolean | default `True` |

#### InvoiceHistory  
`invoicing_invoicehistory` — Who did what to an invoice, and what it looked like afterwards.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `invoice_id` | FK → `invoicing.Invoice` | null, on delete SET_NULL |
| `reference` | varchar(30) |  |
| `action` | varchar(10) | choices: Action |
| `actor_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `at` | timestamp |  |
| `snapshot` | json | default `dict` |


### `payments`

#### PaymentInvoice  
`payments_paymentinvoice` — 

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `number` | varchar(20) | unique |
| `amount` | integer ≥0 |  |
| `currency` | varchar(3) | default `'eur'` |
| `status` | varchar(10) | choices: Status, default `Status.OPEN` |
| `created_at` | timestamp |  |
| `paid_at` | timestamp | null |
| `stripe_session_id` | varchar(255) |  |


### `notifications`

#### Notification  
`notifications_notification` — One thing worth telling one customer.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `user_id` | FK → `accounts.User` | on delete CASCADE |
| `kind` | varchar(32) | choices: Kind |
| `context` | json | default `dict` |
| `package_id` | FK → `accounts.Package` | null, on delete SET_NULL |
| `invoice_id` | FK → `invoicing.Invoice` | null, on delete SET_NULL |
| `created_at` | timestamp |  |
| `read_at` | timestamp | null |
| `emailed_at` | timestamp | null |


### `shops`

#### Shop  
`shops_shop` — One webshop, as shown on the services page.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `name` | varchar(80) | unique |
| `url` | varchar(300) url |  |
| `logo` | varchar(100) file path |  |
| `description` | varchar(200) |  |
| `sort_order` | integer ≥0 | default `0` |
| `is_active` | boolean | default `True` |
| `created_at` | timestamp |  |
| `updated_at` | timestamp |  |


### `blog`

#### BlogPost  
`blog_blogpost` — 

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `language` | varchar(3) | choices: Language, default `Language.DUTCH` |
| `slug` | varchar(120) slug |  |
| `title` | varchar(160) |  |
| `summary` | varchar(300) |  |
| `body` | text |  |
| `cover` | varchar(100) file path |  |
| `is_published` | boolean | default `False` |
| `published_at` | timestamp | null |
| `author_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `created_at` | timestamp |  |
| `updated_at` | timestamp |  |

Constraints: `blog_unique_slug_per_language`


### `warehouse`

#### IntakeSheet  
`warehouse_intakesheet` — One intake sheet - one delivery of goods, received at the warehouse.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `status` | varchar(10) | choices: Status, default `Status.DRAFT` |
| `reference` | varchar(50) |  |
| `pickup` | boolean | default `False` |
| `upper_floor` | boolean | default `False` |
| `employees` | varchar(255) |  |
| `pickup_location` | varchar(255) |  |
| `received_on` | date | null |
| `packing_required` | boolean | default `False` |
| `pallet_box` | boolean | default `False` |
| `volume_m3` | decimal(8,3) | null |
| `packed_well` | varchar(3) | choices: Check |
| `damage_present` | varchar(3) | choices: Check |
| `address_label_present` | varchar(3) | choices: Check |
| `check_notes` | text |  |
| `supplier` | varchar(255) |  |
| `sender` | varchar(255) |  |
| `destination` | varchar(255) |  |
| `recipient` | varchar(255) |  |
| `notes` | text |  |
| `colli_count` | integer ≥0 | null |
| `packaging` | varchar(10) | choices: Packaging |
| `packaging_other` | varchar(100) |  |
| `dimensions_weight` | text |  |
| `freight` | varchar(10) | choices: Freight |
| `shipment_details` | json | default `dict` |
| `label_scans` | json | default `list` |
| `employee_name` | varchar(150) |  |
| `booking_id` | FK → `bookings.Booking` | null, on delete SET_NULL |
| `package_id` | FK → `accounts.Package` | null, on delete SET_NULL |
| `customer_id` | FK → `accounts.User` | null, on delete PROTECT |
| `created_by_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `released_by_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `released_at` | timestamp | null |
| `emailed_at` | timestamp | null |
| `revision` | integer ≥0 | default `1` |
| `review_status` | varchar(20) | choices: Review, indexed |
| `review_note` | varchar(500) |  |
| `reviewed_by_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `reviewed_at` | timestamp | null |
| `number` | integer ≥0 | unique, null |
| `archived_at` | timestamp | null |
| `archived_by_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `archive_reason` | varchar(500) |  |
| `created_at` | timestamp |  |
| `updated_at` | timestamp |  |

#### Measurement  
`warehouse_measurement` — One line of what was measured on a sheet: so many items of one size.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `sheet_id` | FK → `warehouse.IntakeSheet` | on delete CASCADE |
| `position` | integer ≥0 | default `0` |
| `quantity` | integer ≥0 | default `1` |
| `packaging` | varchar(10) | choices: IntakeSheet.Packaging |
| `length_cm` | decimal(7,1) | null |
| `width_cm` | decimal(7,1) | null |
| `height_cm` | decimal(7,1) | null |
| `weight_kg` | decimal(8,2) | null |
| `volumetric_weight_kg` | decimal(8,2) | null |
| `chargeable_weight_kg` | decimal(8,2) | null |
| `weight_unit` | varchar(2) | choices: WeightUnit, default `WeightUnit.KG` |
| `dimension_unit` | varchar(2) | choices: DimensionUnit, default `DimensionUnit.CM` |
| `note` | varchar(255) |  |

#### PackageMeasurement  
`package_measurements` — One weighing and measuring of one package.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `package_id` | FK → `accounts.Package` | on delete CASCADE |
| `worker_id` | FK → `accounts.User` | on delete PROTECT |
| `weight_kg` | decimal(8,2) |  |
| `length_cm` | decimal(6,1) |  |
| `width_cm` | decimal(6,1) |  |
| `height_cm` | decimal(6,1) |  |
| `volume_m3` | decimal(12,4) |  |
| `dimensional_weight_kg` | decimal(12,2) |  |
| `supersedes_id` | 1:1 → `(self)` | null, on delete PROTECT |
| `measured_at` | timestamp | default `timezone.now`, indexed |

#### PackagePackaging  
`package_packaging` — One packaging action: so much bubble wrap, a box, tape.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `package_id` | FK → `accounts.Package` | on delete CASCADE |
| `worker_id` | FK → `accounts.User` | on delete PROTECT |
| `packaging_type` | varchar(20) | choices: Type |
| `quantity` | integer ≥0 | default `1` |
| `notes` | varchar(500) |  |
| `created_at` | timestamp | default `timezone.now`, indexed |

Constraints: `package_packaging_quantity_positive`

#### PackageDamageReport  
`package_damage_reports` — Damage found on a package, and whether it has been dealt with.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `package_id` | FK → `accounts.Package` | on delete CASCADE |
| `worker_id` | FK → `accounts.User` | on delete PROTECT |
| `damage_type` | varchar(20) | choices: DamageType |
| `description` | text |  |
| `resolution_status` | varchar(10) | choices: Resolution, default `Resolution.OPEN`, indexed |
| `resolution_note` | varchar(500) |  |
| `resolved_by_id` | FK → `accounts.User` | null, on delete PROTECT |
| `resolved_at` | timestamp | null |
| `emailed_at` | timestamp | null |
| `created_at` | timestamp | default `timezone.now`, indexed |

Constraints: `package_damage_resolved_has_resolver`

#### PackageDamagePhoto  
`package_damage_photos` — A photograph attached to a damage report.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `report_id` | FK → `warehouse.PackageDamageReport` | on delete CASCADE |
| `image` | varchar(100) file path |  |
| `content_type` | varchar(20) |  |
| `size_bytes` | integer ≥0 | default `0` |
| `uploaded_at` | timestamp | default `timezone.now` |

#### PackagePhoto  
`package_photos` — A photo of a customer's package, taken at the warehouse.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `package_id` | FK → `accounts.Package` | on delete CASCADE |
| `worker_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `image` | varchar(100) file path |  |
| `content_type` | varchar(20) |  |
| `size_bytes` | integer ≥0 | default `0` |
| `uploaded_at` | timestamp | default `timezone.now` |

#### IntakeSheetPhoto  
`warehouse_intakesheetphoto` — A photo on an intake sheet - of the damage, when "Schade aanwezig?" is Ja.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `sheet_id` | FK → `warehouse.IntakeSheet` | on delete CASCADE |
| `worker_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `image` | varchar(100) file path |  |
| `content_type` | varchar(20) |  |
| `size_bytes` | integer ≥0 | default `0` |
| `uploaded_at` | timestamp | default `timezone.now` |

#### PackageActivity  
`package_activity` — One warehouse action on one package. Immutable.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `package_id` | FK → `accounts.Package` | on delete CASCADE |
| `user_id` | FK → `accounts.User` | on delete PROTECT |
| `action` | varchar(32) | choices: Action, indexed |
| `description` | varchar(500) |  |
| `context` | json | default `dict` |
| `timestamp` | timestamp | default `timezone.now`, indexed |

#### IntakeAssignment  
`warehouse_intakeassignment` — Somebody tied an intake sheet's goods to a customer - or moved them to another. Immutable: a correction is a new row, so the trail shows every customer the goods were ever put under, by whom, and why.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `sheet_id` | FK → `warehouse.IntakeSheet` | on delete CASCADE |
| `kind` | varchar(20) | choices: Kind |
| `from_customer_id` | FK → `accounts.User` | null, on delete PROTECT |
| `to_customer_id` | FK → `accounts.User` | on delete PROTECT |
| `package_id` | FK → `accounts.Package` | null, on delete SET_NULL |
| `booking_id` | FK → `bookings.Booking` | null, on delete SET_NULL |
| `matched_by` | varchar(200) |  |
| `reason` | varchar(500) |  |
| `user_id` | FK → `accounts.User` | on delete PROTECT |
| `created_at` | timestamp | default `timezone.now`, indexed |

#### IntakeReview  
`warehouse_intakereview` — A manager's verdict on a released sheet. Immutable: the sheet holds the latest verdict, these rows hold every one, so a sheet sent back twice shows both notes, who wrote them and when.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `sheet_id` | FK → `warehouse.IntakeSheet` | on delete CASCADE |
| `decision` | varchar(20) | choices: Decision |
| `note` | varchar(500) |  |
| `issues` | json | default `list` |
| `revision` | integer ≥0 | default `1` |
| `user_id` | FK → `accounts.User` | on delete PROTECT |
| `created_at` | timestamp | default `timezone.now`, indexed |

#### WarehouseAccess  
`warehouse_access` — What warehouse workers may see and use - one setting for all of them.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `sections` | json | default `dict` |
| `updated_at` | timestamp |  |
| `updated_by_id` | FK → `accounts.User` | null, on delete SET_NULL |

#### IntakeNumber  
`warehouse_intakenumber` — The register of intake numbers: which are in use, which are free.

| Column | Type | Notes |
|---|---|---|
| `number` | integer ≥0 | **PK** |
| `state` | varchar(10) | choices: State, default `State.IN_USE` |
| `sheet_id` | 1:1 → `warehouse.IntakeSheet` | null, on delete SET_NULL |
| `times_used` | integer ≥0 | default `1` |
| `released_at` | timestamp | null |
| `released_by_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `updated_at` | timestamp |  |

#### IntakeDeletion  
`warehouse_intakedeletion` — The record that an empty intake sheet was deleted. Never edited.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `number` | integer ≥0 | null |
| `sheet_id_was` | integer ≥0 |  |
| `reference` | varchar(50) |  |
| `created_by_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `sheet_created_at` | timestamp | null |
| `deleted_by_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `deleted_at` | timestamp | default `timezone.now` |

#### FreedReference  
`warehouse_freedreference` — A PLSM shipment number given back by deleting an EMPTY intake sheet.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `reference` | varchar(50) | unique |
| `freed_at` | timestamp | default `timezone.now` |
| `freed_by_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `reused_at` | timestamp | null |
| `reused_by_id` | FK → `warehouse.IntakeSheet` | null, on delete SET_NULL |

#### ProductReceipt  
`warehouse_productreceipt` — How many units of ONE order line arrived in ONE delivery (intake sheet).

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `sheet_id` | FK → `warehouse.IntakeSheet` | on delete CASCADE |
| `product_id` | FK → `bookings.BookingProduct` | on delete CASCADE |
| `quantity` | integer ≥0 |  |
| `confirmed_by_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `confirmed_at` | timestamp | default `timezone.now` |

Constraints: `one_receipt_per_sheet_product`

#### ProductReceiptChange  
`warehouse_productreceiptchange` — Every time a count was confirmed or corrected. Write-once.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `sheet_id` | FK → `warehouse.IntakeSheet` | on delete CASCADE |
| `product_id` | FK → `bookings.BookingProduct` | on delete CASCADE |
| `quantity_before` | integer ≥0 | null |
| `quantity_after` | integer ≥0 |  |
| `user_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `created_at` | timestamp | default `timezone.now`, indexed |


### `tracking`

#### Carrier  
`tracking_carrier` — A courier in the "Courier company" list.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `code` | varchar(40) slug | unique |
| `name` | varchar(80) |  |
| `seventeen_track_code` | integer ≥0 | null |
| `tracking_url_template` | varchar(300) url |  |
| `trackable` | boolean | default `True` |
| `is_active` | boolean | default `True` |
| `position` | smallint ≥0 | default `100` |

#### CarrierShipment  
`tracking_carriershipment` — One courier tracking number for one stage of a parcel, and its latest state.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `stage` | varchar(10) | choices: Stage, default `Stage.INCOMING` |
| `order_id` | FK → `bookings.BookingOrder` | null, on delete CASCADE |
| `prealert_id` | 1:1 → `prealerts.PreAlert` | null, on delete CASCADE |
| `onward_package_id` | FK → `accounts.Package` | null, on delete CASCADE |
| `entered_by_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `owner_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `carrier_id` | FK → `tracking.Carrier` | null, on delete PROTECT |
| `tracking_number` | varchar(64) | indexed |
| `status` | varchar(32) | choices: TrackingStatus, default `TrackingStatus.ORDER_REGIST…` |
| `last_location` | varchar(200) |  |
| `estimated_delivery` | date | null |
| `delivered_at` | timestamp | null |
| `provider` | varchar(20) | choices: PROVIDER_CHOICES |
| `provider_carrier_code` | integer ≥0 | null |
| `registered_at` | timestamp | null |
| `last_synced_at` | timestamp | null |
| `next_sync_at` | timestamp | null, indexed |
| `sync_failures` | smallint ≥0 | default `0` |
| `last_sync_error` | varchar(300) |  |
| `created_at` | timestamp |  |
| `updated_at` | timestamp |  |

#### TrackingEvent  
`tracking_trackingevent` — One line in a courier shipment's history.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `shipment_id` | FK → `tracking.CarrierShipment` | on delete CASCADE |
| `status` | varchar(32) | choices: TrackingStatus |
| `description` | varchar(500) |  |
| `location` | varchar(200) |  |
| `occurred_at` | timestamp | null |
| `source` | varchar(20) | choices: Source |
| `created_by_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `external_id` | varchar(64) |  |
| `voided_at` | timestamp | null |
| `voided_by_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `void_reason` | varchar(300) |  |
| `created_at` | timestamp |  |

Constraints: `tracking_event_unique_external_id`

#### TrackingSyncLog  
`tracking_trackingsynclog` — One conversation with the tracking service - kept for troubleshooting.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `kind` | varchar(20) | choices: Kind |
| `shipment_id` | FK → `tracking.CarrierShipment` | null, on delete SET_NULL |
| `numbers` | smallint ≥0 | default `0` |
| `ok` | boolean | default `False` |
| `http_status` | smallint ≥0 | null |
| `message` | varchar(500) |  |
| `events_added` | integer ≥0 | default `0` |
| `created_at` | timestamp | indexed |

#### TrackingNumberChange  
`tracking_trackingnumberchange` — A courier or tracking number corrected by staff - kept for the record.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `shipment_id` | FK → `tracking.CarrierShipment` | on delete CASCADE |
| `old_carrier_id` | FK → `tracking.Carrier` | null, on delete SET_NULL |
| `old_tracking_number` | varchar(64) |  |
| `new_carrier_id` | FK → `tracking.Carrier` | null, on delete SET_NULL |
| `new_tracking_number` | varchar(64) |  |
| `reason` | varchar(300) |  |
| `changed_by_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `changed_at` | timestamp |  |

#### CarrierIntegration  
`tracking_carrierintegration` — The state of one carrier's own API connection (tracking/adapters/).

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `code` | varchar(20) slug | unique |
| `enabled` | boolean | default `False` |
| `environment` | varchar(12) | choices: Environment, default `Environment.SANDBOX` |
| `last_test_at` | timestamp | null |
| `last_test_ok` | boolean | null |
| `last_test_message` | varchar(300) |  |
| `verified_at` | timestamp | null |
| `last_sync_at` | timestamp | null |
| `last_error` | varchar(300) |  |
| `last_error_at` | timestamp | null |
| `updated_by_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `updated_at` | timestamp |  |


### `prealerts`

#### PreAlert  
`prealerts_prealert` — 

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `reference` | varchar(20) | unique |
| `user_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `carrier_id` | FK → `tracking.Carrier` | on delete PROTECT |
| `tracking_number` | varchar(64) | indexed |
| `shop_id` | FK → `shops.Shop` | null, on delete SET_NULL |
| `shop_name` | varchar(80) |  |
| `description` | varchar(500) |  |
| `consignee_name` | varchar(150) |  |
| `consignee_address_id` | FK → `accounts.Address` | null, on delete SET_NULL |
| `consignee_address_text` | text |  |
| `declared_value` | decimal(10,2) | null |
| `currency` | varchar(3) | choices: Currency, default `Currency.EUR` |
| `restricted_items_confirmed_at` | timestamp |  |
| `status` | varchar(20) | choices: Status, default `Status.SUBMITTED` |
| `arrived_at` | timestamp | null |
| `arrived_by_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `package_id` | FK → `accounts.Package` | null, on delete SET_NULL |
| `created_at` | timestamp |  |
| `updated_at` | timestamp |  |

Constraints: `prealert_one_live_per_tracking_number`

#### PreAlertDocument  
`prealerts_prealertdocument` — One file of the shop's invoice. Served only through a view that checks who is asking - never from a public URL.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `prealert_id` | FK → `prealerts.PreAlert` | on delete CASCADE |
| `file` | varchar(100) file path |  |
| `original_name` | varchar(255) |  |
| `content_type` | varchar(100) |  |
| `size_bytes` | integer ≥0 |  |
| `created_at` | timestamp |  |


### `integrations`

#### ApiKey  
`integrations_apikey` — One outside program's key.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `name` | varchar(100) |  |
| `prefix` | varchar(32) | unique |
| `key_hash` | varchar(64) |  |
| `scopes` | json | default `list` |
| `created_by_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `created_at` | timestamp |  |
| `last_used_at` | timestamp | null |
| `expires_at` | timestamp | null |
| `revoked_at` | timestamp | null |

#### InboundEvent  
`integrations_inboundevent` — A message an outside program sent us with POST /api/integrations/v1/events/.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `api_key_id` | FK → `integrations.ApiKey` | on delete PROTECT |
| `external_id` | varchar(100) |  |
| `type` | varchar(100) |  |
| `payload` | json | default `dict` |
| `received_at` | timestamp |  |
| `processed_at` | timestamp | null |

Constraints: `inbound_event_once_per_external_id`

#### WebhookEndpoint  
`integrations_webhookendpoint` — Where we send events, and which ones.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `name` | varchar(100) |  |
| `url` | varchar(500) url |  |
| `secret` | varchar(100) |  |
| `events` | json | default `list` |
| `is_active` | boolean | default `True` |
| `created_at` | timestamp |  |

#### WebhookDelivery  
`integrations_webhookdelivery` — One event on its way to one endpoint, with its attempts.

| Column | Type | Notes |
|---|---|---|
| `id` | uuid | **PK**, default `uuid.uuid4` |
| `endpoint_id` | FK → `integrations.WebhookEndpoint` | on delete CASCADE |
| `event_type` | varchar(50) |  |
| `payload` | json |  |
| `status` | varchar(10) | choices: Status, default `Status.PENDING` |
| `attempts` | smallint ≥0 | default `0` |
| `last_status_code` | smallint ≥0 | null |
| `last_error` | varchar(300) |  |
| `created_at` | timestamp |  |
| `next_attempt_at` | timestamp | default `timezone.now` |
| `delivered_at` | timestamp | null |


### `docreview`

#### DocumentJob  
`docreview_documentjob` — 

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `source` | varchar(20) | choices: Source |
| `status` | varchar(20) | choices: Status, default `Status.QUEUED`, indexed |
| `dedupe_key` | varchar(200) | unique |
| `file` | varchar(100) file path |  |
| `package_document_id` | FK → `accounts.PackageDocument` | null, on delete SET_NULL |
| `booking_attachment_id` | FK → `bookings.BookingAttachment` | null, on delete SET_NULL |
| `original_name` | varchar(255) |  |
| `content_type` | varchar(100) |  |
| `size_bytes` | integer ≥0 | default `0` |
| `sha256` | varchar(64) | indexed |
| `source_meta` | json | default `dict` |
| `uploaded_by_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `note` | varchar(255) |  |
| `extracted` | json | default `dict` |
| `text` | text |  |
| `validation` | json | default `list` |
| `review_reasons` | json | default `list` |
| `proposals` | json | default `dict` |
| `selected` | json | default `dict` |
| `rejected` | json | default `dict` |
| `customer_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `package_id` | FK → `accounts.Package` | null, on delete SET_NULL |
| `booking_order_id` | FK → `bookings.BookingOrder` | null, on delete SET_NULL |
| `invoice_id` | FK → `invoicing.Invoice` | null, on delete SET_NULL |
| `filed_document_id` | FK → `accounts.PackageDocument` | null, on delete SET_NULL |
| `auto_linked` | boolean | default `False` |
| `attempts_count` | integer ≥0 | default `0` |
| `last_error` | text |  |
| `resolved_by_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `resolved_at` | timestamp | null |
| `created_at` | timestamp |  |
| `updated_at` | timestamp |  |

#### DocumentJobAttempt  
`docreview_documentjobattempt` — One go at reading the document. Kept for ever, also when it failed.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `job_id` | FK → `docreview.DocumentJob` | on delete CASCADE |
| `number` | integer ≥0 |  |
| `started_at` | timestamp |  |
| `finished_at` | timestamp | null |
| `ok` | boolean | default `False` |
| `model` | varchar(60) |  |
| `raw_result` | json | default `dict` |
| `error` | text |  |
| `input_tokens` | integer ≥0 | default `0` |
| `output_tokens` | integer ≥0 | default `0` |
| `requested_by_id` | FK → `accounts.User` | null, on delete SET_NULL |

Constraints: `document_attempt_number_once`

#### DocumentJobEvent  
`docreview_documentjobevent` — The audit log. Append-only: rows are written, never changed.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `job_id` | FK → `docreview.DocumentJob` | on delete CASCADE |
| `action` | varchar(20) | choices: Action |
| `actor_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `field` | varchar(60) |  |
| `before` | json | null |
| `after` | json | null |
| `reason` | text |  |
| `created_at` | timestamp |  |


### `feedback`

#### Feedback  
`feedback_feedback` — 

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `kind` | varchar(10) | choices: Kind |
| `rating` | smallint ≥0 |  |
| `comment` | text |  |
| `user_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `email` | varchar(254) email |  |
| `page` | varchar(200) |  |
| `language` | varchar(5) |  |
| `package_id` | FK → `accounts.Package` | null, on delete SET_NULL |
| `handled_at` | timestamp | null |
| `handled_by_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `staff_note` | varchar(500) |  |
| `office_emailed_at` | timestamp | null |
| `created_at` | timestamp |  |

Constraints: `feedback_one_review_per_package`


### `loginactivity`

#### LoginActivity  
`loginactivity_loginactivity` — One sign-in attempt.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `user_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `identifier` | varchar(254) | indexed |
| `ip_address` | inet | null, indexed |
| `country` | varchar(100) |  |
| `country_code` | varchar(2) |  |
| `region` | varchar(100) |  |
| `city` | varchar(100) |  |
| `latitude` | float | null |
| `longitude` | float | null |
| `browser` | varchar(60) |  |
| `os` | varchar(60) |  |
| `device_type` | varchar(20) |  |
| `status` | varchar(10) | choices: Status, indexed |
| `method` | varchar(20) |  |
| `session_hash` | varchar(16) |  |
| `security_status` | varchar(12) | choices: Security, default `Security.NORMAL`, indexed |
| `flags` | json | default `list` |
| `reviewed_at` | timestamp | null |
| `reviewed_by_id` | FK → `accounts.User` | null, on delete SET_NULL |
| `created_at` | timestamp | default `timezone.now`, indexed |

#### SecuritySettings  
`loginactivity_securitysettings` — The thresholds for flagging an attempt. ONE row (pk=1).

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `failed_per_ip` | integer ≥0 | default `5` |
| `failed_per_account` | integer ≥0 | default `5` |
| `failed_window_minutes` | integer ≥0 | default `15` |
| `countries_threshold` | integer ≥0 | default `3` |
| `countries_window_minutes` | integer ≥0 | default `60` |
| `history_min_logins` | integer ≥0 | default `3` |

#### BlockedIP  
`loginactivity_blockedip` — An address that may not sign in. Managed in Django's admin.

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `ip_address` | inet | unique |
| `reason` | varchar(200) |  |
| `created_at` | timestamp | default `timezone.now` |
| `created_by_id` | FK → `accounts.User` | null, on delete SET_NULL |


### `ops`

#### BackupRun  
`ops_backuprun` — 

| Column | Type | Notes |
|---|---|---|
| `id` | bigint | **PK** (auto) |
| `started_at` | timestamp |  |
| `finished_at` | timestamp | null |
| `status` | varchar(10) | choices: Status, default `Status.RUNNING` |
| `location` | varchar(500) |  |
| `size_bytes` | bigint | null |
| `pruned` | integer ≥0 | default `0` |
| `error` | text |  |
