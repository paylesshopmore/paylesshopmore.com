# Project Architecture

How the pieces of PayLessShopMore fit together. For a much longer, line-by-line
walkthrough see [handbook/vol-01-architecture.md](handbook/vol-01-architecture.md);
this document is the working summary.

**Contents**

1. [The system at a glance](#1-the-system-at-a-glance)
2. [Frontend architecture](#2-frontend-architecture)
3. [Backend architecture](#3-backend-architecture)
4. [Database architecture](#4-database-architecture)
5. [Communication between components](#5-communication-between-components)
6. [Folder structure](#6-folder-structure)
7. [Key design decisions](#7-key-design-decisions-and-why)

---

## 1. The system at a glance

```mermaid
flowchart LR
    subgraph Browser
        SPA["React SPA<br/>(frontend/dist)"]
    end

    subgraph DO["DigitalOcean App Platform (one origin)"]
        Static["static_site: frontend<br/>catch-all index.html"]
        API["service: api<br/>Django + gunicorn<br/>(backend/Dockerfile)"]
        Worker["worker: Celery<br/>(commented out in .do/app.yaml)"]
        Jobs["scheduled jobs<br/>(commented out)"]
        DB[("Managed PostgreSQL 17")]
    end

    Redis[("Redis<br/>(optional)")]
    S3[("S3-compatible bucket<br/>(optional)")]
    Ext["Stripe · OpenAI · 17TRACK<br/>SMTP · Sentry"]
    Other["Other software<br/>(API keys)"]

    SPA -- "/ , /assets" --> Static
    SPA -- "/api , /admin , /static" --> API
    Other -- "/api/integrations/v1/" --> API
    API --> DB
    API -.-> Redis
    API -.-> S3
    API -.-> Ext
    Worker -.-> DB
    Worker -.-> Redis
    Jobs -.-> DB
    Ext -- "webhooks:<br/>/api/payments/webhook/<br/>/api/tracking/webhooks/17track/" --> API
```

Dashed lines are optional: each service is switched on by an environment
variable (see [DEPLOYMENT.md §3](DEPLOYMENT.md#3-environment-variables)).

The single most important architectural rule:

> **The React site and the Django API are served from the same origin.**
> `/api`, `/admin` and `/static` go to Django; everything else goes to the
> static files. That keeps the session cookie *first-party*, which Safari and
> Firefox require. In development the Vite dev server does the same routing
> (`frontend/vite.config.js` → `server.proxy`); in production DigitalOcean's
> routes do it (`.do/app.yaml` → `services.api.routes`).

---

## 2. Frontend architecture

A **single-page application** built with React 19 and Vite 8, plain
JavaScript (no TypeScript).

### 2.1 Boot sequence

`frontend/index.html` → `frontend/src/main.jsx`:

```jsx
// frontend/src/main.jsx (comments shortened)
installErrorReporting();                 // sends uncaught browser errors to /api/client-errors/

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>                      {/* URL ↔ component routing */}
      <LanguageProvider>                 {/* active language + t() */}
        <AuthProvider>                   {/* who is signed in */}
          <LanguageSync />               {/* tells the server the user's language, for e-mails */}
          <App />                        {/* the route table */}
        </AuthProvider>
      </LanguageProvider>
    </BrowserRouter>
  </StrictMode>,
);
```

The order matters: `AuthProvider` uses the router (to redirect) and the
language (for messages), so it sits inside both.

### 2.2 Layers

```mermaid
flowchart TB
    Pages["pages/*  (one folder per screen)"]
    Comps["components/*  (reusable UI)"]
    Hooks["hooks/*  ·  pages/Dashboard/useCollection.js"]
    Ctx["Contexts: auth/AuthContext · i18n/LanguageContext<br/>Notifications · Tutorial · ChatAssistant"]
    Api["api/*.js  (one module per backend area)"]
    Client["api/client.js  request()"]
    Django["Django /api/*"]

    Pages --> Comps
    Pages --> Hooks
    Pages --> Ctx
    Comps --> Ctx
    Hooks --> Api
    Pages --> Api
    Ctx --> Api
    Api --> Client --> Django
```

| Layer | Folder | Responsibility |
|---|---|---|
| Route table | `src/App.jsx` | Maps URLs to pages; wraps protected areas in guards; lazy-loads pages. |
| Pages | `src/pages/<Area>/` | One screen each (`Home`, `Booking`, `Profile`, `Dashboard/*`, `Warehouse/*`, …). |
| Components | `src/components/<Name>/` | Reusable pieces with a co-located `*.module.css` and tests. |
| Guards | `components/RequireAuth`, `RequireStaff`, `RequireWarehouse`, `RequireDriver` | Redirect people who should not see a page. **Presentation only** — the API enforces access. |
| Contexts | `src/auth/`, `src/i18n/`, `components/Notifications/`, `components/Tutorial/`, `components/ChatAssistant/` | Shared state without a state library. |
| API modules | `src/api/*.js` | One function per endpoint (e.g. `api/booking.js`, `api/staff.js`). |
| HTTP client | `src/api/client.js` | Base URL, cookies, CSRF header, error mapping, re-auth retry. |
| Domain logic | `src/calculator/`, `src/utils/volumeWeight.js`, `src/ocr/`, `src/measurement/`, `src/labels/` | Pure functions, heavily unit-tested. |
| Static data | `src/data/` | Company details, destinations, shops fallback, terms text. |
| Translations | `src/i18n/` | Dutch (default) and English dictionaries. |

State management uses **React Context + local component state** only — no
Redux/Zustand. Server data is fetched per page (e.g. `useCollection` for
dashboard tables). See [FRONTEND.md](FRONTEND.md).

### 2.3 Build-time SEO prerendering

`frontend/scripts/prerender.js` is a Vite plugin. During `npm run build` it
writes a real `dist/<route>/index.html` for every **public** route in
`frontend/scripts/routes.js`, with that route's `<title>`, description and
Open Graph tags, plus `dist/sitemap.xml`. Private areas (`/dashboard`,
`/warehouse`, `/profile`) are not prerendered.

---

## 3. Backend architecture

A **Django 5.2 project** (`backend/config/`) with **18 local apps**, exposing
a JSON API through **Django REST Framework**.

### 3.1 Project vs. apps

| Folder | Role |
|---|---|
| `backend/config/` | The *project*: `settings.py`, root `urls.py`, `celery.py`, WSGI/ASGI, and cross-cutting middleware (`client_ip.py`, `request_limits.py`, `security_headers.py`, `admin_access.py`), `health.py`, `pagination.py`, `abuse.py`, `checks.py`. |
| `backend/<app>/` | One business area each. |

| App | Owns |
|---|---|
| `accounts` | Users and roles, addresses, **packages (shipments)**, package events/documents, delivery confirmations, sign-in (password, code, PIN, floor devices), 2FA, site settings, About page |
| `bookings` | Booking form, webshop orders, products, attachments, shipping numbers |
| `enquiries` | Contact messages, quote requests, office replies, AI sorting |
| `invoicing` | Invoices (state machine), lines, numbering, settings, ports, charge types, PDF rendering, pricing |
| `payments` | Stripe Checkout for online invoice payment |
| `notifications` | In-app + e-mail notifications to customers |
| `shops` | Webshop list shown on the services page |
| `blog` | Blog posts (NL/EN) |
| `staff` | The office dashboard API (no models of its own): overview, reports, customers, workers, invoice editor, site settings, customs check |
| `warehouse` | Intake sheets, measurements, packaging, damage, photos, activity log, intake numbers, product receipts, manager review, access switches |
| `tracking` | Couriers, courier shipments and events, 17TRACK sync, carrier adapters |
| `prealerts` | Customer pre-alerts and their documents |
| `integrations` | API keys, inbound events, outgoing webhooks |
| `docreview` | AI document reading jobs with human review |
| `assistant` | Website chat assistant (OpenAI), no models |
| `feedback` | Site feedback and delivery reviews |
| `loginactivity` | Sign-in log, geo lookup, suspicious-login rules, blocked IPs |
| `ops` | Backups, client error reports, system status |

### 3.2 Inside an app: the layers of one request

```mermaid
flowchart LR
    R["HTTP request"] --> MW["Middleware stack<br/>(config/settings.py MIDDLEWARE)"]
    MW --> U["urls.py"]
    U --> V["View / ViewSet<br/>permission_classes · throttles"]
    V --> S["Serializer<br/>(validate input, shape output)"]
    V --> SV["Service module<br/>(e.g. warehouse/operations.py,<br/>bookings/shipments.py)"]
    S --> M["Model<br/>(rules enforced in save())"]
    SV --> M
    M --> DB[("Database")]
    SV -. "transaction.on_commit" .-> T["Celery task (tasks.py)"]
```

Typical files per app: `models.py`, `serializers.py`, `views.py`, `urls.py`,
`admin.py`, `tasks.py`, `tests.py`/`test_*.py`, `migrations/`, plus service
modules named after what they do (`shipments.py`, `operations.py`,
`calculation.py`, `pipeline.py`, …).

**Where business rules live:** on the **model** when every write path must
obey them (e.g. the shipment lock in `Package.save()`, the invoice state
machine in `Invoice._transition()`, append-only records), otherwise in a
**service module** that views call. Views stay thin.

### 3.3 "Closed by default" API settings

From `REST_FRAMEWORK` in `backend/config/settings.py`:

| Setting | Value | Effect |
|---|---|---|
| `DEFAULT_AUTHENTICATION_CLASSES` | `SessionAuthentication` only | Browser cookie sessions. API keys are added *only* on integration views. |
| `DEFAULT_PERMISSION_CLASSES` | `IsAuthenticated` | A new view is private unless it says `AllowAny`. |
| `DEFAULT_THROTTLE_CLASSES` | Anon + User rate throttles | `anon: 60/hour`, `user: 1000/hour`, plus ~22 named scopes. |
| `DEFAULT_PAGINATION_CLASS` | `config.pagination.AdjustablePagination` | 25 per page, `?page_size=` up to 200. |
| `EXCEPTION_HANDLER` | `accounts.errors.api_exception_handler` | Turns `ShipmentLocked` / `InvalidShipmentTransition` into HTTP 409. |
| `DEFAULT_RENDERER_CLASSES` | JSON (+ Browsable API when DEBUG) | |

### 3.4 Middleware stack (order matters)

| # | Middleware | Purpose |
|---|---|---|
| 1 | `config.client_ip.TrustedClientIPMiddleware` | Use the visitor's real IP from `DJANGO_CLIENT_IP_HEADER` (DigitalOcean: `Do-Connecting-Ip`) for rate limits. |
| 2 | `SecurityMiddleware` | HTTPS redirect, HSTS, nosniff (when DEBUG off). |
| 3 | `whitenoise.middleware.WhiteNoiseMiddleware` | Serves `/static/` (admin CSS) — only if installed. |
| 4 | `corsheaders.middleware.CorsMiddleware` | CORS for allowed origins. |
| 5 | `config.request_limits.PublicRequestSizeLimitMiddleware` | 413 for oversized anonymous uploads (default 25 MB). |
| 6 | `SessionMiddleware` | Cookie sessions. |
| 7 | `CommonMiddleware` | |
| 8 | `CsrfViewMiddleware` | CSRF protection. |
| 9 | `AuthenticationMiddleware` | `request.user`. |
| 10 | `accounts.middleware.WarehouseIdleMiddleware` | Ends idle floor (code/PIN) sessions. |
| 11 | `accounts.middleware.TwoFactorMiddleware` | Blocks a session that still owes a 2FA code. |
| 12 | `config.security_headers.ApiContentSecurityPolicyMiddleware` | CSP on API responses. |
| 13 | `config.admin_access.AdminIpAllowListMiddleware` | `/admin/` only from `DJANGO_ADMIN_ALLOWED_IPS` (if set). |
| 14 | `MessageMiddleware`, `XFrameOptionsMiddleware` | Django defaults. |

### 3.5 Background work

- Celery app: `backend/config/celery.py`, tasks auto-discovered from each app's `tasks.py`.
- **No broker → eager mode:** `CELERY_TASK_ALWAYS_EAGER = not CELERY_BROKER_URL`. Tasks run inside the request; the site still works, just slower for e.g. invoice PDF rendering.
- Tasks are queued with `transaction.on_commit(...)` so a worker never sees a row before its transaction commits (see `Invoice.approve()`).
- `CELERY_TASK_ACKS_LATE = True` → tasks must be idempotent (they are written to be safe to run twice).
- **There is no Celery beat.** Recurring work is done by **management commands run as scheduled jobs** (`.do/app.yaml` `jobs:`), see [DEPLOYMENT.md §7](DEPLOYMENT.md#7-scheduled-jobs).

### 3.6 External services

| Service | Used by | Switched on by |
|---|---|---|
| Stripe Checkout + webhook | `payments/views.py` | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` |
| OpenAI | `assistant/ai.py`, `docreview/ai.py`, `enquiries/sorting.py`, `warehouse/label_ai.py`, `prealerts/reading.py`, `assistant/drafts.py` | `OPENAI_API_KEY` (+ `ASSISTANT_ENABLED`, `DOCUMENT_AI_AUTO`) |
| 17TRACK | `tracking/providers.py`, `tracking/sync.py`, `tracking/adapters/` | `SEVENTEEN_TRACK_API_KEY` |
| SMTP | `accounts/emails.py`, `notifications/`, reports | `EMAIL_*` |
| S3-compatible storage | `django-storages` | `AWS_STORAGE_BUCKET_NAME` |
| IP geolocation | `loginactivity/geo.py` | `LOGIN_GEO_PROVIDER` (`ipwhois` default, `maxmind`, `none`) |
| Sentry | `config/settings.py` | `SENTRY_DSN` |

---

## 4. Database architecture

- **ORM:** Django models; schema changes via migrations in each app's `migrations/`.
- **Engines:** PostgreSQL in production (DigitalOcean managed PG 17; local Docker PG 16); SQLite for development and CI.
- **Size:** **76 concrete models** across 16 apps (`staff` and `assistant` have none).
- **Primary keys:** `BigAutoField` by default (`DEFAULT_AUTO_FIELD`); exceptions: `WebhookDelivery.id` (UUID), `InvoiceNumberSequence.year`, `IntakeNumber.number`.
- **User model:** `accounts.User` (custom, extends `AbstractUser`; `AUTH_USER_MODEL = 'accounts.User'`).
- **Hub table:** `accounts.Package` (a shipment). Bookings, invoices, intake sheets, measurements, tracking, pre-alerts, notifications and documents all point to it.
- **Integrity rules in the database:** unique constraints (e.g. case-insensitive e-mail), check constraints (e.g. an approved invoice must have a reviewer), and partial unique constraints (one default address per customer).
- **Audit tables are append-only:** `PackageEvent`, `PackageActivity`, `PackageMeasurement`, `IntakeReview`, `IntakeAssignment`, `ProductReceiptChange`, `FloorEvent`, `DocumentJobEvent`, `InvoiceHistory`, …
- **Cache table:** `django_cache` (created by `createcachetable` in `entrypoint.sh`) when Redis is not configured.

Full table reference and ERD: [DATABASE.md](DATABASE.md).

---

## 5. Communication between components

### 5.1 Browser ↔ API

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser (React)
    participant C as api/client.js request()
    participant D as Django

    B->>C: login({username, password})
    C->>D: GET /api/auth/csrf/   (only if no csrftoken cookie yet)
    D-->>C: Set-Cookie: csrftoken
    C->>D: POST /api/auth/login/  X-CSRFToken, credentials: include
    D-->>C: 200 user JSON + Set-Cookie: sessionid (HttpOnly)
    C-->>B: user object → AuthContext
    B->>C: any later request
    C->>D: cookie sessionid (+ X-CSRFToken on writes)
    alt 403 code=reauth_required
        D-->>C: 403
        C->>B: show "Confirm it's you" dialog
        B->>C: password (+ 2FA code)
        C->>D: POST /api/auth/reauthenticate/ then retry once
    end
```

- **Auth on the wire:** Django session cookie (`sessionid`, `HttpOnly`, `SameSite=Lax` by default). Writes send the `csrftoken` cookie value in the `X-CSRFToken` header.
- **Background polling** (notifications, boards) sends `X-Background-Refresh: 1` so it does not count as activity for floor idle timeouts.
- **Errors** are mapped to `ApiError` codes in `client.js`: `401 → INVALID_CREDENTIALS`, `403 → UNAUTHENTICATED` (and an auth re-check), `429 → RATE_LIMITED`, `400 → VALIDATION` / `EMAIL_TAKEN`, network failure or other → `UNAVAILABLE`.

### 5.2 API ↔ outside world

| Direction | Path | Auth |
|---|---|---|
| Stripe → us | `POST /api/payments/webhook/` | Stripe signature (`STRIPE_WEBHOOK_SECRET`), CSRF-exempt |
| 17TRACK → us | `POST /api/tracking/webhooks/17track/` | 17TRACK signature (see `tracking/views.py`) |
| Other software → us | `/api/integrations/v1/*` | `Authorization: Bearer plsm_…` API key + scope |
| Mail service → us | `POST /api/integrations/v1/documents/` | API key with `documents:write` |
| Us → other software | Outgoing webhooks (`integrations/webhooks.py`) | HMAC-signed body |
| Browser → us (errors) | `POST /api/client-errors/` | Anonymous, throttled |

### 5.3 Data flow of the core business (summary)

```mermaid
flowchart LR
    Q["Quote request /<br/>Calculator"] --> BK["Booking<br/>(bookings.Booking)"]
    BK -- "office starts work<br/>(bookings/shipments.py)" --> PK["Shipment<br/>(accounts.Package)"]
    PA["Pre-alert"] --> PK
    PK --> IS["Intake sheet<br/>(warehouse)"]
    IS --> MS["Measure · pack · photos"]
    MS --> INV["Invoice<br/>draft → review → approved → sent"]
    INV --> PDF["PDF (Celery)"]
    INV --> NT["Notification + e-mail"]
    INV -.-> PAY["Online payment<br/>(payments, separate record)"]
    PK --> TR["Courier tracking"]
    PK --> DRV["Driver delivery<br/>+ proof photo"]
```

Detailed flows per feature: [FEATURES.md](FEATURES.md).

---

## 6. Folder structure

```text
pay-les-shop-more/
├── .do/
│   ├── app.yaml                 DigitalOcean App Platform spec (committed, no secrets)
│   └── local/                   Developer-machine copies of specs/secrets (git-ignored — never commit)
├── .githooks/pre-push           Runs lint/tests for what you are pushing (enable with core.hooksPath)
├── .github/
│   ├── dependabot.yml           Weekly grouped dependency PRs (pip, npm, actions)
│   └── workflows/
│       ├── ci.yml               Django + React + origins checks on every push / PR
│       └── smoke.yml            Twice-daily GET-only checks of the live site
├── backend/                     Django project
│   ├── config/                  Settings, root URLs, Celery, middleware, health
│   ├── accounts/ … warehouse/   18 apps (see §3.1)
│   ├── media/                   Uploaded files in development (git-ignored content)
│   ├── staticfiles/             collectstatic output
│   ├── Dockerfile, entrypoint.sh, docker-compose.yml
│   ├── requirements*.txt, ruff.toml, manage.py
│   └── .env                     Local secrets (git-ignored)
├── frontend/                    React app
│   ├── index.html               HTML shell (+ social card tags)
│   ├── public/                  Icons, robots.txt, og-image, OCR data (copied in)
│   ├── scripts/                 prerender, routes (sitemap), image/logo optimisers, checks
│   ├── src/
│   │   ├── App.jsx, main.jsx, index.css, App.css
│   │   ├── api/                 One module per backend area + client.js
│   │   ├── auth/                AuthContext, useAuth, LanguageSync, 2FA helpers
│   │   ├── calculator/          Shipping price rules (pure functions)
│   │   ├── components/          Reusable UI (Header, Footer, guards, Tutorial, Chat, …)
│   │   ├── data/                Company info, destinations, terms, shops fallback
│   │   ├── hooks/               usePageMeta, useShops, useSiteSwitches, useSpeech, …
│   │   ├── i18n/                Translations (nl, en) and per-page dictionaries
│   │   ├── images/              Source photographs (optimised by npm run images)
│   │   ├── labels/              Code 128 barcode generation for shipping labels
│   │   ├── measurement/         Camera measuring station services
│   │   ├── ocr/                 Label text reading (Tesseract)
│   │   ├── pages/               One folder per screen/area
│   │   ├── test/                Vitest setup + helpers
│   │   └── utils/               Small helpers (volumeWeight, phone, errorReporting, …)
│   ├── vite.config.js, eslint.config.js, package.json
├── scripts/
│   ├── check-origins.mjs        CI: canonical origin agrees across 4 files
│   └── smoke.mjs                Live-site smoke test
├── docs/                        This documentation (+ handbook/ and topic docs)
├── DEPLOYMENT.md, DIGITALOCEAN_DEPLOYMENT.md
└── .gitattributes, .gitignore, .nvmrc
```

> ⚠️ **Gap:** a root `node_modules/` folder exists in the working copy and the
> root `.gitignore` notes that some of it was tracked in Git at one point
> (`git rm -r --cached node_modules`). Neither app uses it. See
> [MAINTENANCE.md](MAINTENANCE.md#6-known-limitations).

> ⚠️ **Gap:** there is no top-level `README.md` in the repository, and
> `frontend/README.md` is the unchanged Vite template. Point both at
> `docs/README.md`.

---

## 7. Key design decisions (and why)

| Decision | Why (from the code's own comments) |
|---|---|
| Same-origin deployment | First-party session cookie; works in Safari/Firefox; CSP `connect-src 'self'` is enough. |
| Session cookies, not JWT | Built into Django, `HttpOnly` (unreadable by JS), server-side revocation ("sign out everywhere"). |
| Rules on the model (`save()`), not just serializers | Every write path — API, admin, shell, commands — obeys the shipment lock and state machines. |
| Append-only audit tables | Warehouse measurements and events are evidence; corrections are new rows. |
| Server is the authority for money | Invoice totals are computed in `invoicing/calculation.py`; the browser copy (`invoiceMath.js`) only previews. Stripe amounts come from the DB, never the browser. |
| "Inert unless configured" services | A fresh clone runs with one variable; production features switch on by configuration. |
| Eager Celery fallback | No worker needed to run the site; the worker is a performance upgrade. |
| Management commands instead of Celery beat | Scheduled jobs are visible and individually monitored on the host. |
| One permission source of truth on the server | Frontend guards only hide UI; `staff/permissions.py` and model properties decide. |
| SQLite in dev/CI, Postgres in prod | Zero-setup clone. ⚠️ Risk: Postgres-only behaviour is not tested in CI (see [TESTING.md](TESTING.md)). |
