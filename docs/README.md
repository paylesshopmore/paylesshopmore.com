# PayLessShopMore — Developer Documentation

This folder is the starting point for any developer who takes over the
PayLessShopMore web application. It explains what the system does, how to run
it, how it is built, and how to change it safely — without needing the
original author.

> **Checked against:** the working copy of `pay-les-shop-more` on
> **2026-11-26**. Every file path, model, endpoint and setting named in these
> documents was read from the source on that date. If you change the code,
> update the document that describes it (see [CONTRIBUTING.md](CONTRIBUTING.md#9-keeping-the-docs-true)).

> 🚨 **Something is broken right now?** Go straight to
> [TROUBLESHOOTING.md](TROUBLESHOOTING.md): start with *The first five minutes*,
> then use the *Symptom finder*. Every error message a user can see and every
> warning the backend logs is listed there with its cause and fix.

---

## Documentation map

| # | Document | Read it when you want to… |
|---|---|---|
| 1 | **README.md** (this file) | Get the one-page overview, the doc map and the glossary |
| 2 | [INSTALLATION.md](INSTALLATION.md) | Run the project on your own computer for the first time |
| 3 | [ARCHITECTURE.md](ARCHITECTURE.md) | Understand how the frontend, backend, database and services fit together |
| 4 | [FRONTEND.md](FRONTEND.md) | Work on the React app: routing, state, API layer, components, styling, i18n |
| 5 | [BACKEND.md](BACKEND.md) | Work on the Django apps: layers, important modules, tasks, commands |
| 6 | [DATABASE.md](DATABASE.md) | See every table, its columns and relations, the ERD and migrations |
| 7 | [API.md](API.md) | Call or add an endpoint: every route, method, permission, status code |
| 8 | [SECURITY.md](SECURITY.md) | Understand sign-in, roles, sessions, 2FA, throttling, secrets |
| 9 | [FEATURES.md](FEATURES.md) | See every feature, the files behind it and how data flows through it |
| 10 | [TESTING.md](TESTING.md) | Run the test suites, test by hand, write tests for new work |
| 11 | [DEPLOYMENT.md](DEPLOYMENT.md) | Deploy, configure production, update, back up and restore |
| 12 | [TROUBLESHOOTING.md](TROUBLESHOOTING.md) | Fix something that is broken, find the logs |
| 13 | [CONTRIBUTING.md](CONTRIBUTING.md) | Add a page, component, endpoint, model or feature; coding conventions; Git workflow |
| 14 | [MAINTENANCE.md](MAINTENANCE.md) | Keep the system healthy; known limitations; recommended improvements |
| 15 | [CHANGELOG.md](CHANGELOG.md) | See how the system grew and record what you change |

### Documents that already existed (kept, linked, not duplicated)

These were written alongside the code and go deeper on one topic. The files
above link to them where relevant.

| Document | Topic |
|---|---|
| [`handbook/README.md`](handbook/README.md) | The long-form *Software Developer Handbook* plan (10 volumes) |
| [`handbook/vol-01-architecture.md`](handbook/vol-01-architecture.md) | Volume 1 — very detailed architecture walkthrough |
| [`WEBSITE-MAP.md`](WEBSITE-MAP.md) | Every page, which file draws it and which API it calls |
| [`BACKUPS.md`](BACKUPS.md) | Nightly database backup, restore, error monitoring |
| [`TWO-FACTOR.md`](TWO-FACTOR.md) | Two-factor sign-in in depth |
| [`TRACKING.md`](TRACKING.md), [`CARRIER_INTEGRATIONS.md`](CARRIER_INTEGRATIONS.md) | Courier tracking (17TRACK and carrier APIs) |
| [`INTEGRATIONS.md`](INTEGRATIONS.md) | API keys and outgoing webhooks, for the *other* program's developer |
| [`PREALERTS.md`](PREALERTS.md) | Customer pre-alerts |
| [`DOCUMENT_REVIEW.md`](DOCUMENT_REVIEW.md) | AI document reading with human review |
| [`measurement-station.md`](measurement-station.md), [`camera-frame.md`](camera-frame.md) | Warehouse camera measuring |
| [`TRANSLATION_REVIEW.md`](TRANSLATION_REVIEW.md) | Translations waiting for a native-speaker check |
| [`chatbot-tutorial-prompt.md`](chatbot-tutorial-prompt.md) | Prompt notes for the chat assistant / tutorial |
| [`../DEPLOYMENT.md`](../DEPLOYMENT.md), [`../DIGITALOCEAN_DEPLOYMENT.md`](../DIGITALOCEAN_DEPLOYMENT.md) | Original deployment notes (repository root) |

### How these documents mark things

| Marker | Meaning |
|---|---|
| `path/to/file.py` | A real file, relative to the repository root. |
| ✅ **Existing** | Implemented in the code today. |
| 💡 **Recommendation** | Not in the code. A suggested improvement — never described as if it exists. |
| ⚠️ **Gap** | Missing, incomplete or inconsistent in the current code or docs. |

Secrets are **never** reproduced. Where a file holds one (`backend/.env`,
`.do/local/*`), only the variable *name* is given.

---

## 1. Project overview

### Project name

**PayLessShopMore** (also written *Pay Less Shop More*, short code **PLSM**).
GitHub repository: `paylesshopmore/paylesshopmore.com` (from `.do/app.yaml`).

### Purpose of the website

PayLessShopMore is a **shop-and-ship logistics company** between the
Netherlands and the Dutch Caribbean. Customers on **Aruba, Bonaire and
Curaçao** buy from Dutch and European webshops (Bol.com, Coolblue, IKEA, …),
the parcels are delivered to the company's warehouse in the Netherlands, and
the company receives, measures, packs and ships them by **sea or air** to the
island, where they are delivered or collected.

The website runs the whole business: the public marketing site, the customer
account, the office back-office, the warehouse floor, the island drivers and a
machine-to-machine API.

### Target users

| User | Role value (`accounts.User.role`) | Main area of the site |
|---|---|---|
| Visitor (not signed in) | — | Public pages: home, services, destinations, calculator, booking form, FAQ, blog, contact, pay online |
| Customer | `customer` | `/profile` (shipments, bookings, invoices, documents, pre-alerts, 2FA) |
| Office worker | `office` | `/dashboard` (everything the office does) and `/warehouse` |
| Administrator | `admin` (or Django superuser) | Everything above plus roles, security, site settings, integrations, `/admin/` |
| Warehouse worker | `warehouse` | `/warehouse` (scan, intake, measure, pack, photos, damage) |
| Warehouse manager | `manager` | `/warehouse/manager` and the floor-management parts of `/dashboard` |
| Driver | `driver` | `/driver` (deliveries and proof of delivery) |
| Other software | API key (`integrations.ApiKey`) | `/api/integrations/v1/` |

Roles and the flags they set are defined in `backend/accounts/models.py`
(`User.Role` and `User.ROLE_FLAGS`). See [SECURITY.md](SECURITY.md#3-user-roles-and-permissions).

### Main functionality (summary — full list in [FEATURES.md](FEATURES.md))

- Public website in **Dutch (default) and English**, prerendered for SEO.
- **Shipping calculator** and live **handling-fee** pricing.
- **Booking form** (with webshop orders, products, screenshots) and **quote requests**.
- **Customer accounts**: addresses, shipments with a timeline, bookings, invoices, documents, pre-alerts, notifications, account deletion/anonymisation.
- **Office dashboard**: quotes, messages (AI-sorted), packages, bookings, invoice editor + PDF, customers, workers, shops, blog, courier tracking, pre-alerts, AI document review, customs check, reports, security, login-activity map, website switches, system status.
- **Warehouse floor**: barcode scanning, intake sheets with numbering, OCR/AI label reading, camera measuring, packaging, damage reports, photos, product receipts, shipping labels, manager review.
- **Sign-in options**: password, e-mailed 4-digit code, shared floor device + PIN, two-factor (TOTP).
- **Courier tracking** through 17TRACK (webhook + polling) with carrier adapters.
- **Online payment** of invoices through **Stripe Checkout**.
- **Integrations API** with scoped API keys and signed outgoing webhooks.
- **AI features** (all inert without `OPENAI_API_KEY`): chat assistant, document reading, contact-message sorting, label reading, pre-alert screenshot reading, reply drafts.
- **Operations**: health/readiness probes, nightly backups, error reporting, daily e-mail reports.

### Technology stack

| Layer | Technology (version pinned in the repo) | Where it is declared |
|---|---|---|
| Frontend language | JavaScript (ES modules) + JSX | `frontend/src/` |
| UI library | React 19.2 | `frontend/package.json` |
| Build tool / dev server | Vite 8 | `frontend/vite.config.js` |
| Routing | React Router 7 (`react-router-dom`) | `frontend/src/App.jsx` |
| Styling | CSS Modules, global CSS variables, Sass + Bootstrap 5.3.8 (invoice pages only) | `frontend/src/**/*.module.css`, `frontend/src/index.css` |
| Maps | Leaflet 1.9 (+ heat, markercluster) | login-activity map |
| Barcode / OCR | `@zxing/browser`, Tesseract.js 7 | warehouse scanning and label reading |
| Frontend tests | Vitest 5, Testing Library, jsdom | `frontend/vite.config.js` (`test:`) |
| Frontend lint | ESLint 10 | `frontend/eslint.config.js` |
| Runtime (frontend tooling) | Node.js 22 | `.nvmrc`, `package.json` `engines` |
| Backend language | Python 3.12 | `backend/Dockerfile`, `.github/workflows/ci.yml` |
| Web framework | Django 5.2.17 | `backend/requirements.txt` |
| REST API | Django REST Framework 3.18 | `backend/requirements.txt` |
| Background jobs | Celery 5.6 (broker: Redis) | `backend/config/celery.py` |
| Database | PostgreSQL in production (17 on DigitalOcean), SQLite in development | `backend/config/settings.py` |
| Cache / rate limits | Redis, or the Postgres cache table when Redis is absent | `backend/config/settings.py` |
| PDF generation | ReportLab 5 | `backend/invoicing/pdf.py` |
| Payments | Stripe SDK 17 | `backend/payments/` |
| AI | OpenAI SDK 3.37 | `backend/docreview/ai.py`, `backend/assistant/ai.py` |
| File storage | Local disk, or any S3-compatible bucket via `django-storages` + `boto3` | `backend/config/settings.py` ("Object storage") |
| Password hashing | Argon2id (`argon2-cffi`) | `PASSWORD_HASHERS` |
| 2FA secret encryption | Fernet (`cryptography`) | `backend/accounts/twofactor_crypto.py` |
| WSGI server | gunicorn 23 | `backend/entrypoint.sh` |
| Static admin files | WhiteNoise | `MIDDLEWARE` |
| Error reporting | Sentry SDK (optional) | `SENTRY_DSN` |
| Backend lint | ruff 0.14.5 | `backend/ruff.toml` |
| Hosting | DigitalOcean App Platform (region `ams`) | `.do/app.yaml` |
| CI | GitHub Actions | `.github/workflows/ci.yml`, `smoke.yml` |

> **Note on the stack:** this project is **React + Vite (a single-page app)
> with a Django REST backend**. It does **not** use Next.js, TypeScript,
> Tailwind or Prisma. The database layer is the **Django ORM** and schema
> changes are **Django migrations**.

---

## Quick start (details in [INSTALLATION.md](INSTALLATION.md))

```bash
# 1. Backend (terminal 1)
cd backend
python -m venv .venv
.venv\Scripts\activate          # Windows   (macOS/Linux: source .venv/bin/activate)
pip install -r requirements-dev.txt
echo DJANGO_DEBUG=1 > .env      # development mode: SQLite, console e-mail
python manage.py migrate
python manage.py createsuperuser
python manage.py runserver      # http://127.0.0.1:8000

# 2. Frontend (terminal 2)
cd frontend
npm install
npm run dev                     # http://localhost:5173  (proxies /api to :8000)
```

Open <http://localhost:5173>, sign in with the superuser's e-mail and
password, and go to `/dashboard`.

---

## 15. Glossary

Terms used throughout these documents. Dutch terms appear in the code and UI
because the business runs in Dutch.

| Term | Meaning in this project |
|---|---|
| **ABC islands** | Aruba, Bonaire, Curaçao — the destinations. |
| **Admin (Django)** | The built-in site at `/admin/`, for staff only, IP-restrictable. |
| **Anonymise** | Removing a customer's personal data but keeping the row, because shipments must be kept for tax reasons (`User.anonymise()`). |
| **API key** | A secret that lets another program call `/api/integrations/v1/`. Format `plsm_<prefix>_<secret>`; only a hash is stored. |
| **App (Django)** | A feature folder in `backend/` with its own models, views and URLs (e.g. `bookings`). |
| **Append-only model** | A table whose rows can be added but never edited or deleted (`warehouse.models.AppendOnlyModel`). Corrections are new rows. |
| **Booking** | What a customer submits on the booking form (`bookings.Booking`). Becomes a shipment when the office starts working on it. |
| **Booking order** | One webshop on a booking (`BookingOrder`) — which shop, what was bought, tracking code. |
| **Celery** | The background-job runner. Without a broker, tasks run inline ("eager"). |
| **Chargeable weight** | The larger of actual weight and volumetric weight. |
| **Colli** | Number of packages/pieces (Dutch logistics term). |
| **CORS / CSRF** | Browser security rules for cross-origin requests and forged form posts. See [SECURITY.md](SECURITY.md). |
| **Customer number** | `PLSM-C00001` style number, from `CustomerNumberSequence`. |
| **DRF** | Django REST Framework — the library that turns Django into a JSON API. |
| **Eager mode** | Celery running tasks inside the request because `CELERY_BROKER_URL` is not set. |
| **Floor device** | A shared phone/scanner registered by an admin; workers sign in on it with a PIN. |
| **Freight** | `sea` (Zeevracht) or `air` (Luchtvracht). |
| **Handover** | How a shipment reaches the customer on the island: delivery or pickup. |
| **Handling fee** | The service fee by purchase value, served by `/api/pricing/handling/`. |
| **Intake sheet** | One delivery received at the warehouse (`warehouse.IntakeSheet`), the digital "ontvangstformulier". |
| **Intake number** | 001, 002, … allocated to intake sheets; reusable only if the first sheet was empty. |
| **KVK / BTW** | Dutch Chamber of Commerce number / VAT number (on invoices). |
| **Laadhaven / Loshaven** | Port of loading / port of discharge. |
| **LCL** | Less-than-container-load sea freight. Volumetric divisor 1000. |
| **Lock tiers** | Open → staff-only → locked: who may still change a shipment, by status (`Package.can_change`). |
| **Migration** | A versioned Python file that changes the database schema (`*/migrations/`). |
| **Package** | The code's name for a **shipment** (`accounts.Package`). |
| **Pre-alert** | A customer telling the warehouse a parcel is coming, with courier and tracking number. |
| **Prerender** | At build time, writing a real HTML file per public route so search engines see titles and descriptions. |
| **Re-authentication** | "Confirm it's you" — typing the password again before a sensitive admin action. |
| **Role** | `customer`, `office`, `admin`, `warehouse`, `manager`, `driver`. Sets `is_staff` / `is_warehouse`. |
| **Scope** | What an API key may do: `shipments:read`, `invoices:read`, `events:write`, `documents:write`. |
| **Serializer** | DRF class that validates input and shapes JSON output. |
| **Shipping number** | `PLSM-00001`, from `ShippingNumberSequence`. |
| **SPA** | Single-page application: one HTML page; React swaps the views. |
| **Stage (warehouse)** | Where a shipment is on the floor: expected, received, measuring, measured, packaging, packed, ready, shipped. |
| **Status (shipment)** | Customer-facing: quoted → paid → purchased → ready for shipping → in transit → arrived → delivered (or cancelled). |
| **Throttle** | A rate limit, e.g. `login: 10/hour`. |
| **TOTP** | Time-based one-time password — the 6-digit code from an authenticator app. |
| **Volumetric weight** | L × W × H (cm) ÷ divisor. Air 6000, sea 1000. |
| **17TRACK** | Third-party tracking aggregator used for courier tracking. |
