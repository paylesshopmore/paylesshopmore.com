# Installation Guide

How to get PayLessShopMore running on your own computer, from an empty machine
to a signed-in dashboard. Production deployment is in
[DEPLOYMENT.md](DEPLOYMENT.md).

**Contents**

1. [System requirements](#1-system-requirements)
2. [Required software](#2-required-software)
3. [Get the code](#3-get-the-code)
4. [Install the backend dependencies](#4-install-the-backend-dependencies)
5. [Configure environment variables](#5-configure-environment-variables)
6. [Set up the database](#6-set-up-the-database)
7. [Migrations and seed data](#7-migrations-and-seed-data)
8. [Install the frontend dependencies](#8-install-the-frontend-dependencies)
9. [Start the development servers](#9-start-the-development-servers)
10. [Build the production application](#10-build-the-production-application)
11. [Optional services](#11-optional-services-redis-celery-postgres-stripe-ai)
12. [Checklist: is it working?](#12-checklist-is-it-working)

---

## 1. System requirements

| Item | Minimum | Why |
|---|---|---|
| OS | Windows 10/11, macOS, or Linux | All dependencies in `requirements.txt` ship ready-built wheels (see its header comment). |
| RAM | 4 GB (8 GB recommended) | Vite + Django + optional Postgres/Redis containers. |
| Disk | ~2 GB | `node_modules`, Python virtualenv, SQLite DB, uploads. |
| Network | Internet for installing packages | Optional features (OpenAI, 17TRACK, Stripe) also need it at runtime. |

> **Windows note:** `gunicorn` (in `requirements-prod.txt`) does **not** run on
> Windows. For development you never need it — use `manage.py runserver`.

## 2. Required software

| Software | Version | Check with | Notes |
|---|---|---|---|
| Git | any recent | `git --version` | |
| Python | **3.12** | `python --version` | Same as `backend/Dockerfile` and CI. |
| Node.js | **22.x** | `node --version` | `.nvmrc` contains `22`; `package.json` has `"engines": {"node": "22.x"}`. |
| npm | ships with Node 22 | `npm --version` | |
| Docker Desktop *(optional)* | any recent | `docker --version` | Only to run Postgres 16 + Redis 7 locally (`backend/docker-compose.yml`). |
| PostgreSQL client tools *(optional)* | 18 | `pg_dump --version` | Only to test backups/restores against Postgres. |

If you use `nvm`, run `nvm use` in the repository root to pick up `.nvmrc`.

## 3. Get the code

```bash
git clone https://github.com/paylesshopmore/paylesshopmore.com.git pay-les-shop-more
cd pay-les-shop-more

# Once per clone: run the project's pre-push checks (lint + tests of what you changed).
git config core.hooksPath .githooks
```

The repository layout is explained in [ARCHITECTURE.md §6](ARCHITECTURE.md#6-folder-structure).

## 4. Install the backend dependencies

```bash
cd backend
python -m venv .venv

# Activate the virtual environment
.venv\Scripts\activate            # Windows (PowerShell / cmd)
source .venv/bin/activate         # macOS / Linux

python -m pip install --upgrade pip
pip install -r requirements-dev.txt
```

What each requirements file is for:

| File | Contains | Install it… |
|---|---|---|
| `backend/requirements.txt` | Everything the app needs to run and test (Django, DRF, Celery, Stripe, OpenAI SDK, ReportLab, …). Pure-Python or ready-built wheels only. | Always (included by the others) |
| `backend/requirements-dev.txt` | `requirements.txt` + `ruff` (linter/formatter) | On a developer machine and in CI |
| `backend/requirements-prod.txt` | `requirements.txt` + gunicorn, psycopg (Postgres), redis, sentry-sdk, django-storages, boto3 | In the Docker image / production. Optional locally if you want Postgres or Redis. |

> If you want to use the local Postgres/Redis from step 6B, also run
> `pip install "psycopg[binary]==3.2.10" "redis==5.2.1"` (or the whole
> `requirements-prod.txt` on macOS/Linux).

## 5. Configure environment variables

### How settings are read

`backend/config/settings.py` reads **environment variables**. On start it also
loads `backend/.env` (a simple `KEY=value` file) with a small built-in loader
(`load_dotenv()` at the top of `settings.py`). **Real environment variables
always win** over `.env` values.

`backend/.env` is git-ignored. **Never commit it.**

> ⚠️ **Gap:** `backend/.env.example` only lists the three Stripe/payment
> variables, although the root `DEPLOYMENT.md` says it "lists every one of
> them". The complete list is in the table below and in
> [DEPLOYMENT.md §3](DEPLOYMENT.md#3-environment-variables).

### Minimal development `.env`

Create `backend/.env` with:

```dotenv
# Development mode. Turns on: SQLite, console e-mail, CORS/CSRF for
# localhost:5173, a throwaway SECRET_KEY, the browsable API.
DJANGO_DEBUG=1
```

That single line is enough. With `DJANGO_DEBUG=1`:

| Behaviour | Development (`DEBUG` on) | Production (`DEBUG` off) |
|---|---|---|
| `DJANGO_SECRET_KEY` | Falls back to a local-only key | **Required** — startup fails without it |
| Database | `backend/db.sqlite3` if no `DATABASE_URL`/`POSTGRES_DB` | **Required** — refuses to fall back to SQLite |
| `ALLOWED_HOSTS` | `localhost,127.0.0.1` | Must be set (`DJANGO_ALLOWED_HOSTS`) |
| CORS / CSRF trusted origins | `http://localhost:5173`, `http://127.0.0.1:5173` | From `DJANGO_CORS_ORIGINS` / `DJANGO_CSRF_ORIGINS` + `DJANGO_FRONTEND_URL` |
| E-mail | Printed to the `runserver` console | SMTP (`EMAIL_*`) |
| Celery | Eager (inline) unless `CELERY_BROKER_URL` is set | Same rule |
| HTTPS redirect, secure cookies, HSTS | Off | On |
| Browsable API | On | JSON only |

### Fuller development `.env` (optional features)

Add only what you need. **Use test/sandbox keys locally.**

```dotenv
DJANGO_DEBUG=1

# Local Postgres from docker-compose (otherwise SQLite is used)
# DATABASE_URL=postgres://plsm:<password>@127.0.0.1:5433/plsm

# Background worker + shared cache (otherwise tasks run inline, cache is local)
# CELERY_BROKER_URL=redis://127.0.0.1:6380/0
# REDIS_URL=redis://127.0.0.1:6380/1

# Stripe test mode (see backend/.env.example)
# STRIPE_SECRET_KEY=sk_test_...
# STRIPE_WEBHOOK_SECRET=whsec_...
# DJANGO_FRONTEND_URL=http://localhost:5173

# AI features (chat assistant, document reading, label reading, sorting)
# OPENAI_API_KEY=...

# Courier tracking: real 17TRACK key, or the fake provider for development
# SEVENTEEN_TRACK_API_KEY=...
# TRACKING_MOCK_PROVIDER=1
```

The password for the docker-compose database is in `backend/docker-compose.yml`
(`POSTGRES_PASSWORD`). Copy it from there; it is for local use only.

The **complete** list of variables, with defaults, is in
[DEPLOYMENT.md §3](DEPLOYMENT.md#3-environment-variables).

### Frontend environment variable

The frontend has **one** optional build-time variable:

| Variable | Default | Purpose |
|---|---|---|
| `VITE_API_BASE_URL` | unset → `/api` (same origin) | Only for a deployment that cannot proxy `/api` to Django. Downgrade: needs `DJANGO_CROSS_SITE_COOKIES=1` and Safari users will not stay signed in. See `frontend/src/api/client.js`. |

Leave it unset for development — the Vite dev server proxies `/api`, `/admin`
and `/static` to `http://127.0.0.1:8000` (`frontend/vite.config.js`).

## 6. Set up the database

### Option A — SQLite (default, zero setup)

Nothing to do. With `DJANGO_DEBUG=1` and no `DATABASE_URL`, Django uses
`backend/db.sqlite3`. This is what CI uses too.

### Option B — PostgreSQL + Redis in Docker (closer to production)

```bash
cd backend
docker compose up -d        # Postgres 16 on 127.0.0.1:5433, Redis 7 on 127.0.0.1:6380
docker compose ps           # both should be "healthy"
```

Then set `DATABASE_URL` (and optionally `CELERY_BROKER_URL`, `REDIS_URL`) in
`backend/.env` as shown above, and install `psycopg[binary]` / `redis`.

How the database is chosen (`backend/config/settings.py`):

1. `DATABASE_URL` set → parse it (`database_from_url()`).
2. else `POSTGRES_DB` set → build from `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_HOST` (default `localhost`), `POSTGRES_PORT` (default `5432`).
3. else, if `DEBUG` → SQLite at `backend/db.sqlite3`.
4. else → `ImproperlyConfigured` ("No database is configured").

SSL is required automatically for non-private hosts when `DEBUG` is off
(`DJANGO_DB_SSL_REQUIRE`, default `not DEBUG`).

## 7. Migrations and seed data

```bash
cd backend
python manage.py migrate            # create / update every table
python manage.py createsuperuser    # your admin account (use your e-mail as username)
```

A superuser always keeps `is_staff` and is treated as an administrator
(`User._sync_role()` in `backend/accounts/models.py`), so it can open
`/dashboard` and `/admin/`.

### Seed data

| What | How | Notes |
|---|---|---|
| Couriers (PostNL, DHL, …) | Automatic, in migration `tracking/migrations/0002_seed_carriers.py` | |
| Invoice ports and charge types | Automatic, in `invoicing/migrations/0006_seed_ports_and_charges.py` | Editable later on *Dashboard → Invoices → Settings*. |
| Demo customers, shipments, enquiries | `python manage.py seed_demo` | **Development only** — refuses to run when `DEBUG` is off. Demo e-mail addresses end in `.invalid`. |
| Remove demo data | `python manage.py seed_demo --clear` | Removes only what it created. |
| Fresh demo data | `python manage.py seed_demo --fresh` | `--clear` then add. |
| Test shipments on your own account | `python manage.py seed_demo --for you@example.com` | Tracking numbers start `PLSM-DEMO-`. |
| Open invoices to test online payment | `python manage.py create_test_invoices` | Development only; creates three open `PaymentInvoice` rows. |

The demo accounts share one known development password, set in
`backend/staff/management/commands/seed_demo.py`. They exist to be looked at;
never run this against a real database.

## 8. Install the frontend dependencies

```bash
cd frontend
npm install          # or: npm ci   (exact versions from package-lock.json, as CI does)
```

`npm run dev` and `npm run build` first run `frontend/scripts/copy-ocr.js`
(`predev` / `prebuild`), which copies the Tesseract OCR language data into
`public/ocr/` for the warehouse label reader.

## 9. Start the development servers

Two terminals:

```bash
# Terminal 1 — API on http://127.0.0.1:8000
cd backend
.venv\Scripts\activate           # or: source .venv/bin/activate
python manage.py runserver

# Terminal 2 — React on http://localhost:5173
cd frontend
npm run dev
```

Open **http://localhost:5173** (not :8000). The browser only ever talks to
:5173; Vite forwards `/api/*`, `/admin/*` and `/static/*` to Django, so the
session cookie stays first-party.

Optional third terminal, only if `CELERY_BROKER_URL` is set:

```bash
cd backend
celery -A config worker --loglevel=info
```

Useful development URLs:

| URL | What |
|---|---|
| http://localhost:5173/ | Public website |
| http://localhost:5173/login | Sign in |
| http://localhost:5173/dashboard | Office dashboard (staff) |
| http://localhost:5173/warehouse | Warehouse floor |
| http://localhost:5173/admin/ | Django admin (proxied) |
| http://localhost:5173/api/health/ | Liveness probe → `{"status": "ok"}` |
| http://127.0.0.1:8000/api/profile/ | DRF's browsable API for one endpoint (DEBUG only; sign in via `/admin/` first) |

## 10. Build the production application

### Frontend

```bash
cd frontend
npm ci
npm run build        # output in frontend/dist/
npm run preview      # optional: serve dist/ locally to check it
```

`vite build` runs the custom **prerender** plugin (`frontend/scripts/prerender.js`),
which writes an `index.html` per public route listed in
`frontend/scripts/routes.js` (with its own title, description and social
tags) and generates `dist/sitemap.xml`.

### Backend

The production backend is built as a Docker image:

```bash
cd backend
docker build -t plsm-api .
```

The `Dockerfile` (Python 3.12-slim) installs `requirements-prod.txt`, installs
the PostgreSQL 18 client (for `pg_dump`), runs `collectstatic`, and starts
`entrypoint.sh` as a non-root user (uid 10001). `entrypoint.sh` runs
`migrate`, `createcachetable`, then gunicorn on `$PORT` (default 8000).

Deployment itself: [DEPLOYMENT.md](DEPLOYMENT.md).

## 11. Optional services (Redis, Celery, Postgres, Stripe, AI)

Everything below is **"inert unless configured"**: the site works without it,
and the feature switches on when its variable is set.

| Service | Variable(s) | Without it |
|---|---|---|
| PostgreSQL | `DATABASE_URL` or `POSTGRES_*` | SQLite (dev only) |
| Celery worker | `CELERY_BROKER_URL` | Tasks run inline in the request |
| Redis cache | `REDIS_URL` | Local-memory cache (dev) / Postgres `django_cache` table (prod) |
| SMTP e-mail | `EMAIL_HOST`, `EMAIL_HOST_USER`, `EMAIL_HOST_PASSWORD`, `DJANGO_FROM_EMAIL` | Console (dev); no e-mail (prod) |
| Object storage | `AWS_STORAGE_BUCKET_NAME` (+ keys, endpoint) | Files in `backend/media/` |
| Stripe | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Checkout answers 503 "not available" |
| OpenAI | `OPENAI_API_KEY` | AI features off; manual flows still work |
| 17TRACK | `SEVENTEEN_TRACK_API_KEY` | Staff update courier status by hand |
| Mock tracking | `TRACKING_MOCK_PROVIDER=1` (DEBUG only) | — |
| Sentry | `SENTRY_DSN` | Errors only in logs |

To test the Stripe webhook locally (Stripe CLI):

```bash
stripe listen --forward-to localhost:8000/api/payments/webhook/
# copy the printed whsec_... into STRIPE_WEBHOOK_SECRET in backend/.env, restart runserver
python manage.py create_test_invoices
# open http://localhost:5173/pay and enter one of the printed invoice numbers
```

The `/pay` page is only shown when the *Pay online* switch is on
(Dashboard → Website, `SiteSettings.show_pay_online`).

## 12. Checklist: is it working?

| Check | Expected |
|---|---|
| `python manage.py check` | `System check identified no issues` |
| `python manage.py makemigrations --check --dry-run` | `No changes detected` |
| http://localhost:5173/api/health/ | `{"status": "ok"}` |
| http://localhost:5173/api/ready/ | `200` with database and cache OK |
| http://localhost:5173/ | Home page in Dutch; language switcher shows NL/EN |
| Sign in at `/login` with the superuser | Redirect; `/dashboard` opens |
| `python manage.py test` | All tests pass |
| `npm run test:run` (in `frontend/`) | All tests pass |

If anything fails, see [TROUBLESHOOTING.md](TROUBLESHOOTING.md).
