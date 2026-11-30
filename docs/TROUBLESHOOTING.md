# Troubleshooting Guide

**This is the document to open when something is broken.** It starts from
what you *see* — an error message, a log line, a blank page, a customer
complaint — and takes you to the cause and the fix.

Every message quoted here was copied from the source code on 2026-11-26, with
the file it comes from, so you can search the code for it.

**How to use it**

1. Do the [first five minutes](#1-the-first-five-minutes) checklist.
2. Find your symptom in the [symptom finder](#2-symptom-finder) and jump to its runbook.
3. Have an exact message? Search this page (Ctrl+F) or the indexes:
   - [Appendix A — every message a user can see](#appendix-a-every-message-a-user-can-see)
   - [Appendix B — every warning/error the backend logs](#appendix-b-every-warning-and-error-the-backend-logs)
   - [Appendix C — startup errors and `plsm.W…` warnings](#appendix-c-startup-errors-and-system-check-warnings)

**Command safety markers** (same as the handbook):

| Marker | Meaning |
|---|---|
| 🟢 SAFE | Only reads. Run it freely while diagnosing. |
| 🟠 CHANGES STATE | Writes, restarts, migrates or sends something. Read the explanation first. |
| 🔴 DESTRUCTIVE | Deletes or overwrites data. Only after a verified backup ([§19](#19-backups-restore-and-disaster-recovery)). |

**Where to run commands**

| Environment | How you get a shell | Working directory |
|---|---|---|
| Production (DigitalOcean) | App → `api` component → **Console** tab | `/app` (the `backend/` folder) — run `python manage.py …` directly |
| Your computer | Terminal, virtualenv activated (`.venv\Scripts\activate` on Windows) | `backend/` |

---

## Contents

1. [The first five minutes](#1-the-first-five-minutes)
2. [Symptom finder](#2-symptom-finder)
3. [Diagnostic toolbox](#3-diagnostic-toolbox)
4. [Application logs](#4-application-logs)
5. [The site will not start / a deploy failed](#5-the-site-will-not-start-or-a-deploy-failed)
6. [Website and browser problems](#6-website-and-browser-problems)
7. [Signing in, accounts and two-factor](#7-signing-in-accounts-and-two-factor)
8. [Warehouse floor](#8-warehouse-floor)
9. [Shipments and bookings](#9-shipments-and-bookings)
10. [Invoices and PDFs](#10-invoices-and-pdfs)
11. [Online payments (Stripe)](#11-online-payments-stripe)
12. [E-mail](#12-e-mail)
13. [Uploaded files, photos and documents](#13-uploaded-files-photos-and-documents)
14. [Courier tracking](#14-courier-tracking)
15. [AI features](#15-ai-features)
16. [Integrations: API keys and webhooks](#16-integrations-api-keys-and-webhooks)
17. [Background jobs (Celery) and scheduled jobs](#17-background-jobs-celery-and-scheduled-jobs)
18. [Database](#18-database)
19. [Backups, restore and disaster recovery](#19-backups-restore-and-disaster-recovery)
20. [Security incidents](#20-security-incidents)
21. [Performance and rate limits](#21-performance-and-rate-limits)
22. [Development environment problems](#22-development-environment-problems)
23. [Tests and CI failing](#23-tests-and-ci-failing)
24. [Debugging procedures (step by step)](#24-debugging-procedures-step-by-step)
25. [Escalation and what to write down](#25-escalation-and-what-to-write-down)
- [Appendix A — every message a user can see](#appendix-a-every-message-a-user-can-see)
- [Appendix B — every warning and error the backend logs](#appendix-b-every-warning-and-error-the-backend-logs)
- [Appendix C — startup errors and system-check warnings](#appendix-c-startup-errors-and-system-check-warnings)

---

## 1. The first five minutes

Work down this list. Stop at the first thing that is wrong — that is usually
the cause of everything after it.

| # | Check | How | Healthy answer | If not |
|---|---|---|---|---|
| 1 | Is the API process alive? | Open `https://<site>/api/health/` 🟢 | `{"status": "ok"}` | Process down or not routed → [§5](#5-the-site-will-not-start-or-a-deploy-failed) |
| 2 | Can it reach the database and cache? | Open `https://<site>/api/ready/` 🟢 | `200` and `{"status":"ok","checks":{"database":"ok","cache":"ok"}}` | `503` → `checks` says which → [§18](#18-database) / [§21](#21-performance-and-rate-limits) |
| 3 | Does the website load? | Open `https://<site>/` in a private window | Home page | Blank page / old version → [§6](#6-website-and-browser-problems) |
| 4 | Was there a deploy just now? | DigitalOcean → App → **Activity** | Last deploy green | Failed or just finished → [§5](#5-the-site-will-not-start-or-a-deploy-failed); consider rolling back |
| 5 | What do the logs say? | DigitalOcean → App → `api` → **Runtime Logs** | No `ERROR` lines | Look the line up in [Appendix B](#appendix-b-every-warning-and-error-the-backend-logs) |
| 6 | What does the System page say? | Dashboard → **System** (admins) — `GET /api/staff/system/` | Backups OK, e-mail ready, Sentry on | Follow the item that is red |
| 7 | Is it one person or everyone? | Ask; try yourself in a private window | — | One person → account, browser, lockout ([§7](#7-signing-in-accounts-and-two-factor)) |
| 8 | Run the smoke test | GitHub → Actions → **Smoke** → *Run workflow* (or `node scripts/smoke.mjs https://<site>` 🟢) | All checks pass | The failing check names the layer |

> The smoke test (`scripts/smoke.mjs`) checks: API health *through the site's
> own origin*, the home page is prerendered, a deep link opens cold, Django's
> security headers are present on `/api`, and `robots.txt` does not block
> everything. It only sends GET requests, so it is safe against production.

---

## 2. Symptom finder

| What you see | Go to |
|---|---|
| Deploy failed / "Migrations failed -- the web process will not start" | [§5.1](#51-deploy-log-messages) |
| Every page `400 Bad Request` | [§5.1](#51-deploy-log-messages) |
| Site loads but every API call is `404` | [§5.1](#51-deploy-log-messages) |
| `/api/ready/` says `503` | [§18.1](#181-the-database-is-unreachable) |
| Blank white page | [§6.1](#61-blank-white-page) |
| "Could not connect" box with a Retry button | [§6.2](#62-could-not-connect-with-a-retry-button) |
| Forms fail with 403 / "CSRF verification failed" | [§6.3](#63-forms-fail-with-403-csrf) |
| Customers see "We will be back soon" | [§6.5](#65-the-site-shows-we-will-be-back-soon) |
| Calculator / Pay / About page disappeared | [§6.6](#66-a-page-or-menu-item-disappeared) |
| "Unable to log in with the credentials provided." | [§7.1](#71-cannot-sign-in-with-a-password) |
| "Too many failed sign-ins for this account. Try again later." | [§7.2](#72-locked-out-429) |
| Password-reset e-mail never arrives | [§7.4](#74-password-reset-problems) |
| "Enter the code from your authenticator app first." | [§7.5](#75-two-factor-2fa) |
| Lost phone / authenticator | [§7.6](#76-lost-phone-or-authenticator) |
| Staff member suddenly signed out | [§7.7](#77-unexpectedly-signed-out) |
| "This area is for staff accounts only." | [§7.8](#78-wrong-permissions-403) |
| Warehouse worker cannot get in (code/PIN) | [§8.1](#81-warehouse-sign-in) |
| "This part of the warehouse app is not available here…" | [§8.3](#83-a-warehouse-section-is-not-available) |
| Scanner / camera does not work | [§8.5](#85-scanner-camera-and-label-reading) |
| "This shipment can no longer be changed." (409) | [§9.1](#91-a-shipment-cannot-be-changed-409) |
| Invoice approved but no PDF / customer got nothing | [§10.1](#101-approved-but-no-pdf-and-not-sent) |
| "Online payment is not available right now." | [§11.1](#111-online-payment-is-not-available-right-now) |
| Customer paid but invoice still "open" | [§11.3](#113-customer-paid-but-the-invoice-is-still-open) |
| No e-mails at all | [§12.1](#121-no-e-mail-arrives-at-all) |
| Photos / documents / PDFs missing after a deploy | [§13.1](#131-files-disappeared-after-a-deploy) |
| Courier tracking not updating | [§14](#14-courier-tracking) |
| "The assistant is not available." / AI buttons fail | [§15](#15-ai-features) |
| Another program gets `401` / `403` from our API | [§16.1](#161-an-integration-gets-401-or-403) |
| Webhooks to another program fail | [§16.2](#162-outgoing-webhooks-fail) |
| "Database backup FAILED" e-mail | [§19.1](#191-a-backup-failed) |
| Data deleted / wrong migration / need to restore | [§19.3](#193-disaster-recovery-scenarios) |
| Suspicious logins / account possibly compromised | [§20](#20-security-incidents) |
| Site is slow, or users get "Request was throttled" | [§21](#21-performance-and-rate-limits) |
| `npm run dev` / `runserver` problems on your PC | [§22](#22-development-environment-problems) |
| CI is red | [§23](#23-tests-and-ci-failing) |

---

## 3. Diagnostic toolbox

### 3.1 URLs

| URL | Who | Tells you |
|---|---|---|
| `/api/health/` | anyone | Process alive and routed. Touches nothing. 🟢 |
| `/api/ready/` | anyone | Database and cache reachable (`503` + which one when not). 🟢 |
| `/api/site/` | anyone | Website switches: calculator, pay online, about page, maintenance. 🟢 |
| `/api/staff/system/` (Dashboard → System) | admin | Backups (last success, recent runs, errors), Sentry on/off, e-mail ready. 🟢 |
| `/api/staff/request-origin/` | admin | The IP address and headers the server sees — for proxy/rate-limit problems (`plsm.W001`). 🟢 |
| `/api/staff/overview/` | staff | Dashboard counters. 🟢 |
| `/admin/` | staff | Raw data for every model; `BackupRun`, `WebhookDelivery`, `TrackingSyncLog`, `LoginActivity`, `DocumentJob`… 🟢 to read |

### 3.2 Management commands

| Command | Safety | Use it to |
|---|---|---|
| `python manage.py check` | 🟢 | Find configuration problems. Shows `plsm.W001`–`W007` ([Appendix C](#appendix-c-startup-errors-and-system-check-warnings)). |
| `python manage.py check --deploy` | 🟢 | Django's production-security checklist. |
| `python manage.py showmigrations` | 🟢 | See which migrations are applied (`[X]`) or missing (`[ ]`). |
| `python manage.py makemigrations --check --dry-run` | 🟢 | Model changed without a migration? |
| `python manage.py check_storage` | 🟠 writes+deletes one test file | Are uploads stored in the bucket, or on the throw-away disk? |
| `python manage.py read_document <file>` | 🟢 (saves nothing; costs one AI call) | Does `OPENAI_API_KEY` work? |
| `python manage.py rerender_invoices --dry-run` | 🟢 | List invoices approved but never rendered. |
| `python manage.py rerender_invoices` | 🟠 queues PDF renders (and sending) | Fix them. |
| `python manage.py send_webhooks` | 🟠 sends HTTP requests | Push due webhook deliveries now. |
| `python manage.py sync_carrier_tracking --limit 20` | 🟠 calls 17TRACK | Force a tracking poll. |
| `python manage.py purge_login_activity --dry-run` | 🟢 | How many old login rows would go. |
| `python manage.py backup_database` | 🟠 writes a backup, prunes old ones | Make a backup now (do this before risky changes). |
| `python manage.py reset_two_factor <email>` | 🟠 | Last-resort lost-phone recovery for an admin. |
| `python manage.py createsuperuser` | 🟠 | Get an admin account when nobody can sign in. |
| `python manage.py changepassword <username>` | 🟠 | Set a password from the server (Django built-in). |
| `python manage.py dbshell` | 🟢 to read / 🔴 if you write | Direct SQL. Prefer the Django shell. |
| `python manage.py shell` | depends on what you type | Inspect objects (examples in [§3.3](#33-django-shell-recipes)). |

### 3.3 Django shell recipes

Open with `python manage.py shell`. All of these only **read** 🟢 unless
marked.

```python
# Who is this user and what may they do?
from accounts.models import User
u = User.objects.get(email__iexact="someone@example.com")
u.role, u.is_staff, u.is_warehouse, u.is_superuser, u.is_active
u.is_admin, u.can_use_warehouse, u.is_warehouse_manager

# A shipment, its status, stage and whether it is locked
from accounts.models import Package
p = Package.objects.get(tracking_number="PLSM-…")
p.status, p.warehouse_stage, p.locked, p.locked_for_customer, p.lock_reason
list(p.events.values_list("kind", "at"))        # the customer timeline

# An invoice and its review state
from invoicing.models import Invoice
inv = Invoice.objects.get(package=p)
inv.status, inv.reviewed_by, inv.sent_at, bool(inv.pdf)

# Invoices approved but without a PDF (the classic "stuck" case)
Invoice.objects.filter(status="approved", pdf="").values_list("pk", "reference")

# Last 10 webhook deliveries that failed
from integrations.models import WebhookDelivery
WebhookDelivery.objects.filter(status="failed").values("endpoint__name", "event_type", "attempts", "last_status_code", "last_error")[:10]

# Last tracking sync calls
from tracking.models import TrackingSyncLog
TrackingSyncLog.objects.values("created_at", "kind", "ok", "http_status", "message")[:10]

# Last backups
from ops.models import BackupRun
BackupRun.objects.values("started_at", "status", "size_bytes", "error")[:5]

# Failed sign-ins for an address in the last hour
from loginactivity.models import LoginActivity
from django.utils import timezone; from datetime import timedelta
LoginActivity.objects.filter(identifier__iexact="someone@example.com",
    created_at__gte=timezone.now()-timedelta(hours=1)).values("status", "ip_address", "flags")

# Is e-mail configured the way you think?
from django.conf import settings
settings.EMAIL_BACKEND, settings.EMAIL_HOST, settings.DEFAULT_FROM_EMAIL

# Is Celery eager (no broker) or queued?
settings.CELERY_TASK_ALWAYS_EAGER, bool(settings.CELERY_BROKER_URL)
```

### 3.4 In the browser

| Tool | What to look at |
|---|---|
| DevTools → **Network** | The failing request: URL, status code, response body (the `detail` text). Filter by `api`. |
| DevTools → **Console** | JavaScript errors; failed chunk loads after a deploy. |
| DevTools → **Application → Cookies** | `sessionid` (signed in) and `csrftoken` present for the site's domain. `plsm_floor_device` on floor devices. |
| DevTools → **Application → Local Storage** | `plsm.language` (chosen language), tutorial progress. |
| Private/incognito window | Rules out old cache, extensions and stale cookies. |

---

## 4. Application logs

### 4.1 Where the logs are

| Source | Where to read it | Contains |
|---|---|---|
| Django / gunicorn (production) | DigitalOcean → App → `api` → **Runtime Logs** | One line per event: access log (each request), `django.request` 4xx/5xx with tracebacks, app warnings/errors |
| Build | DigitalOcean → App → **Activity** → the deploy → **Build logs** | `pip install`, `collectstatic` (backend); `npm run build`, prerender (frontend) |
| Deploy / start-up | **Deploy logs** of the same deploy | `entrypoint.sh` output: `==> Running migrations`, `==> Ensuring the cache table`, `==> Starting gunicorn`, system-check warnings |
| Scheduled jobs / worker (when enabled) | The job's / worker's own **Runtime Logs** | `backup_database`, `sync_carrier_tracking`, reports; Celery task logs |
| Browser errors | Same Runtime Logs, lines starting **`Browser error:`** (`ops/views.py`) | Uncaught JS errors and render failures reported by `utils/errorReporting.js` |
| Sentry (if `SENTRY_DSN` set) | sentry.io project | Unhandled exceptions with stack traces; cron monitor for missed backups |
| Development | The `runserver` terminal; the Vite terminal; browser console | Same lines; e-mails are printed here too (console backend) |
| GitHub Actions | Repository → **Actions** | CI and smoke results |

With the `doctl` command-line tool installed and authenticated, the same
runtime logs are available from a terminal:
`doctl apps logs <app-id> api --type run --follow` 🟢.

### 4.2 Reading the log

- Volume is set by `DJANGO_LOG_LEVEL` (default `INFO`). Set `DEBUG` temporarily for more detail; set it back afterwards 🟠 (needs a redeploy).
- `ERROR` lines followed by a `Traceback` come from `logger.exception(...)` — the traceback's **last line** is the real error; the line just above it says where.
- Every 4xx/5xx is logged by `django.request` with the path. Thousands of 403/404s are normal (bots, signed-out visitors).
- Personal data is deliberately kept out of logs and Sentry (IDs, not names/addresses).

### 4.3 What a log line means

[Appendix B](#appendix-b-every-warning-and-error-the-backend-logs) lists
**every** warning and error the backend can write, with the file. The ones you
are most likely to meet, and what to do:

| Log line (start) | Meaning | Do |
|---|---|---|
| `Invoice … was approved but its render could not be queued. It is still APPROVED and can be re-queued.` | Broker (Redis) down or unreachable at approval time | Fix the broker, then `rerender_invoices` → [§10.1](#101-approved-but-no-pdf-and-not-sent) |
| `Readiness check failed: database` / `…: cache` | DB or cache unreachable | [§18.1](#181-the-database-is-unreachable) |
| `Booking … came in, but nobody is set to be told. Set DJANGO_BOOKING_NOTIFY_EMAILS.` | No office recipient for new bookings | Set the variable → [§12.2](#122-a-particular-e-mail-does-not-arrive) |
| `Intake sheet … was released with nobody to tell…` | No staff account has an e-mail + `notify_warehouse` | Fix staff accounts → [§12.2](#122-a-particular-e-mail-does-not-arrive) |
| `STRIPE_SECRET_KEY is not set; cannot create a checkout.` | Payments not configured | [§11.1](#111-online-payment-is-not-available-right-now) |
| `STRIPE_WEBHOOK_SECRET is not set; rejecting webhook.` | Payments never marked paid | [§11.3](#113-customer-paid-but-the-invoice-is-still-open) |
| `Payment for … does not match the invoice; not marking paid.` | Amount/currency in Stripe ≠ `PaymentInvoice` | [§11.3](#113-customer-paid-but-the-invoice-is-still-open) |
| `Courier tracking via … stopped: …` | Tracking credentials rejected — sync stops | [§14](#14-courier-tracking) |
| `Rejected a 17TRACK webhook with a missing or wrong signature.` | Wrong key, or someone else posting | [§14](#14-courier-tracking) |
| `Webhook … to … failed for good: …` | All retries used | [§16.2](#162-outgoing-webhooks-fail) |
| `Database backup failed.` | See the `BackupRun.error` | [§19.1](#191-a-backup-failed) |
| `Warehouse PIN for user … locked after … wrong tries…` | Worker locked out | [§8.2](#82-pin-locked-or-device-cooling-off) |
| `Browser error: …` | A visitor's browser hit a JS error | [§6.1](#61-blank-white-page) |
| `SENTRY_DSN is set but sentry-sdk is not installed; error reporting is off.` | Image built without prod requirements | Rebuild from `backend/Dockerfile` |

---

## 5. The site will not start or a deploy failed

### 5.1 Deploy log messages

| Log says | Cause | Fix |
|---|---|---|
| `when there is no default process a command is required` | The `api` component is built from the repository root | Source directory must be `backend`, built with `backend/Dockerfile` (`.do/app.yaml`). |
| `!!! Migrations failed -- the web process will not start.` (from `entrypoint.sh`) | Almost always the database connection | Check `DATABASE_URL` on the `api` component (encrypted, full connection string); the App is in the database's **Trusted Sources**; `DJANGO_DB_SSL_REQUIRE=0` only if the DB is on a private network without TLS. Then redeploy. If it is a real migration error, see [§18.3](#183-migration-problems). |
| `DJANGO_SECRET_KEY must be set when DEBUG is off.` | Secret missing on `api` | Add it (encrypted). Generate: `python -c "from django.core.management.utils import get_random_secret_key; print(get_random_secret_key())"`. ⚠️ Never *change* it casually — see [§20.4](#204-rotating-secrets). |
| `No database is configured. Set DATABASE_URL (or the POSTGRES_* variables) when DJANGO_DEBUG is off.` | Neither `DATABASE_URL` nor `POSTGRES_DB` set | Set `DATABASE_URL`. |
| `DATABASE_URL must be a PostgreSQL URL, not '…'.` | Wrong scheme (e.g. `mysql://`) | Use `postgres://` / `postgresql://`. |
| `AWS_STORAGE_BUCKET_NAME is set but django-storages is not installed.` | Image built without `requirements-prod.txt` | Build with the Dockerfile (it installs `requirements-prod.txt`). |
| Health check failing, "service unavailable", no gunicorn line | Process never bound to the port (usually migrations failed, above) | Read the deploy log from the top; the first `!!!` or `Traceback` is the cause. |
| Every page `400 Bad Request` | `DJANGO_ALLOWED_HOSTS` does not include the hostname | Set it (the spec uses `${APP_DOMAIN}`; add a custom domain if you use one). |
| The site loads but every API call is `404` | An `api` route is missing `preserve_path_prefix: true` | Fix `routes` in `.do/app.yaml` (`/api`, `/admin`, `/static`). |
| `/admin/` has no styling | `collectstatic` did not run / WhiteNoise missing | Rebuild with the Dockerfile; check `/static` route. |
| Frontend build: `npm ci` fails | Lockfile out of sync with `package.json` | Run `npm install` locally, commit `package-lock.json`. |
| Frontend build: `vite build` fails | JS error or a missing import | Run `npm run build` locally; same error. |
| Build passes, deploy passes, but behaviour is old | Browser/CDN cache | Hard refresh; private window; check Activity shows the new commit. |

### 5.2 System-check warnings at start-up

These appear in the deploy log on every start (they run with `migrate`).
They do not stop the site but each one is a real problem. Full text and fix:
[Appendix C](#appendix-c-startup-errors-and-system-check-warnings).

| ID | One-line meaning |
|---|---|
| `plsm.W001` | `DJANGO_NUM_PROXIES` not set → per-IP rate limits can be bypassed |
| `plsm.W002` | Admin IP allow-list set without `DJANGO_NUM_PROXIES` → `/admin/` refused to **everybody** |
| `plsm.W003` | `DJANGO_TWO_FACTOR_FORCE_DISABLED` set in production (ignored) |
| `plsm.W004` | `DJANGO_TWO_FACTOR_ENCRYPTION_KEYS` not set → changing `SECRET_KEY` would break every authenticator |
| `plsm.W005` | `DJANGO_TWO_FACTOR_MINIMUM_MODE` has an unknown value |
| `plsm.W006` | No bucket → uploads lost on the next deploy |
| `plsm.W007` | 2FA for admins can be switched off from the Security page |

### 5.3 Rolling back a bad deploy

1. DigitalOcean → App → **Activity** → the last good deployment → **Rollback** 🟠. This redeploys the old code; it does **not** undo database migrations.
2. If the bad deploy ran a migration the old code cannot work with, either fix forward (preferred) or reverse the migration (`python manage.py migrate <app> <previous_number>` 🔴 — may drop columns/data; back up first).
3. Alternatively `git revert <commit>` and push to `main` (both components deploy on push).

---

## 6. Website and browser problems

### 6.1 Blank white page

| Cause | How to tell | Fix |
|---|---|---|
| A JavaScript chunk failed to load after a deploy (the old `index.html` asks for files that no longer exist) | Console: `Failed to fetch dynamically imported module` / `Loading chunk … failed` | Reload. `ErrorBoundary` already offers a Retry that does `window.location.reload()`. Persistent → CDN serving an old `index.html`; redeploy the frontend. |
| A render error in a page | Console shows the stack; Runtime Logs show `Browser error: …` | Reproduce locally (`npm run dev`), fix the component; add a test. |
| A component used outside the router/providers | Console: "useNavigate() may be used only in the context of a <Router>" | Keep the provider order in `src/main.jsx` (Router → Language → Auth). |
| Browser too old / JS disabled | Only one visitor affected | Ask them to update the browser. |

The `ErrorBoundary` (`src/components/ErrorBoundary/ErrorBoundary.jsx`) shows
the "could not connect" box instead of a blank page for render errors inside
it; a completely white page means the failure happened outside it (in
`main.jsx` or the boot of `App.jsx`).

### 6.2 "Could not connect" with a Retry button

`ConnectionError` is shown when an API call failed with a network error or a
status the page cannot handle (`ApiError` code `UNAVAILABLE`).

1. Open DevTools → Network, find the red `api/…` request.
2. **No response / `(failed)`** → API down or unreachable: [§1](#1-the-first-five-minutes) steps 1–2.
3. **`5xx`** → server error: find the traceback in Runtime Logs at that time.
4. **`403`** on every request → the session ended or the account lost a role; `AuthContext` re-reads `/api/profile/` and redirects. If it loops, see [§7.7](#77-unexpectedly-signed-out) / [§7.8](#78-wrong-permissions-403).
5. **`404`** on every `/api/…` → routing ([§5.1](#51-deploy-log-messages), `preserve_path_prefix`).

### 6.3 Forms fail with 403 (CSRF)

Symptom: signing in, contact form, booking etc. fail; the response is a 403
HTML page "CSRF verification failed", or a 403 on every POST while GETs work.

| Cause | Fix |
|---|---|
| The site's origin is not trusted | Production: `DJANGO_FRONTEND_URL` must be the exact `https://` origin the site is opened on (it is added to CORS/CSRF trusted origins automatically). Extra origins: `DJANGO_CSRF_ORIGINS`, `DJANGO_CORS_ORIGINS` (comma-separated, with scheme). |
| The four files that name the domain disagree | Run `node scripts/check-origins.mjs` 🟢 — it compares `frontend/scripts/routes.js`, `frontend/src/hooks/usePageMeta.js`, `frontend/index.html` and `.do/app.yaml`. CI runs it too. |
| Site opened on a different host than configured (e.g. `www.` vs bare domain) | Redirect one to the other, or add both origins. |
| The API is on a different origin (`VITE_API_BASE_URL` set) | Remove it and serve `/api` on the same origin. If impossible: `DJANGO_CROSS_SITE_COOKIES=1` (and accept Safari issues). |
| Cookie `csrftoken` blocked by the browser | Check DevTools → Application → Cookies. |

Development: open **http://localhost:5173**, not :8000 and not a LAN IP —
only `localhost:5173` and `127.0.0.1:5173` are trusted when `DEBUG` is on.

### 6.4 A deep link gives "Page not found"

- Opening `/dashboard/invoices` directly must return `index.html`. On DigitalOcean this is `catchall_document: index.html` in `.do/app.yaml`. If missing, every refresh on a sub-page 404s.
- The React `NotFound` page ("This page does not exist, or it has moved.") means the route is not in `src/App.jsx`, or it is hidden by a site switch ([§6.6](#66-a-page-or-menu-item-disappeared)).

### 6.5 The site shows "We will be back soon"

Maintenance mode is on (Dashboard → **Website**, `SiteSettings.maintenance_mode`).
Public pages close for everybody except signed-in staff and warehouse
accounts; `/login`, `/two-factor`, `/forgot-password`, `/reset-password` stay
open so staff can sign in. The API keeps running (Stripe webhooks and the
warehouse continue).

To switch it off: sign in at `/login` → Dashboard → Website → untick
maintenance. If nobody can reach the dashboard: Django admin → **Site
settings** → untick, or in the shell 🟠:

```python
from accounts.models import SiteSettings
s = SiteSettings.load(); s.maintenance_mode = False; s.save()
```

### 6.6 A page or menu item disappeared

`/calculator`, `/pay` and `/about-us` are controlled by switches in Dashboard
→ Website (`show_calculator`, `show_pay_online`, `show_about_page`), read by
`useSiteSwitches()` from `GET /api/site/`. If `/api/site/` fails, the
frontend falls back to defaults (calculator and about **on**, pay **off**,
maintenance **off**). Dashboard menu items marked admin-only (Website,
Security, System) are hidden for office workers by design.

### 6.7 Language problems

- Language is stored in the browser (`localStorage['plsm.language']`) and, for signed-in users, on the account (`User.language`) so e-mails match.
- Text shows a key like `dashboard.office.nav.foo` → the translation key is missing in **both** `nl` and `en`; add it (`src/i18n/…`). If it shows Dutch on the English site, the key is missing only in `en`.

### 6.8 Search engines / link previews show the wrong text or domain

Titles and descriptions for public pages are written at **build time** from
`frontend/scripts/routes.js` (prerender). Edit there, rebuild. The domain in
previews comes from `index.html` and `usePageMeta.js` — keep them in step
with `scripts/check-origins.mjs`.

---

## 7. Signing in, accounts and two-factor

Sign-in limits at a glance:

| Limit | Value | Where |
|---|---|---|
| Login throttle per client address | 10/hour (`login` scope; also sign-up) | `REST_FRAMEWORK` |
| Failed logins per account **from one address** | 10 per hour (`DJANGO_LOGIN_FAILURE_LIMIT`, `…_WINDOW`) | `accounts/lockout.py` |
| Failed logins per account **from all addresses** | 50 per hour (`DJANGO_LOGIN_FAILURE_ACCOUNT_LIMIT`) | `accounts/lockout.py` |
| Password-reset mails | 5/hour per client, 3/hour per address (`DJANGO_RESET_MAILS_PER_ADDRESS`) | throttle + lockout |
| Reset link valid | 1 hour (`DJANGO_PASSWORD_RESET_TIMEOUT` = 3600 s) | settings |
| 2FA wrong codes | 5 per 15 minutes, then locked | `accounts/twofactor.py` |
| Re-auth window | 10 minutes (`DJANGO_REAUTH_WINDOW_MINUTES`) | `accounts/reauth.py` |
| Staff idle sign-out | 60 minutes (`DJANGO_STAFF_IDLE_MINUTES`, minimum 5) | `accounts/staff_sessions.py` |
| Warehouse code/PIN session idle | 30 minutes (`WAREHOUSE_SESSION_IDLE_MINUTES`) | `accounts/middleware.py` |
| Customer session | 14 days, sliding (`DJANGO_SESSION_COOKIE_AGE`) | settings |

### 7.1 Cannot sign in with a password

Message: **"Unable to log in with the credentials provided."** (HTTP 401) —
deliberately the same for "no such account" and "wrong password".

| Check | How | Fix |
|---|---|---|
| Account exists, under which e-mail? | Shell: `User.objects.filter(email__iexact="…")` 🟢 | Typos; old address. |
| Active? | `u.is_active` | Dashboard → Customers → switch on (staff), or admin. |
| Anonymised/erased? | `u.anonymised_at` set | Cannot sign in by design; create a new account. |
| Password right? | Ask them to use "Forgot password" | Or set one: `python manage.py changepassword <username>` 🟠 |
| Blocked IP? | Admin → Blocked IP addresses | Remove the entry if wrong. |
| Superuser made with `createsuperuser` and a username ≠ e-mail | Sign-in uses the e-mail; it is looked up to the username (`LoginSerializer`) | Make sure the superuser has an e-mail address set. |

### 7.2 Locked out (429)

Messages: **"Too many failed sign-ins for this account. Try again later."**,
**"Request was throttled. Expected available in N seconds."**

- Wait for the window (1 hour by default). The owner signing in from their **usual** address is only blocked by the per-address counter, not by a stranger's failures elsewhere (unless 50 failures came from many addresses).
- To clear all counters now 🟠 (also resets every rate limit for everyone):
  ```python
  from django.core.cache import cache; cache.clear()
  ```
- If many accounts are being hit: [§20.1](#201-suspicious-sign-ins).
- If **everyone** behind one office network is throttled together: the server may be seeing the proxy's IP instead of the visitor's → `plsm.W001`, check `/api/staff/request-origin/`, set `DJANGO_CLIENT_IP_HEADER=Do-Connecting-Ip` and `DJANGO_NUM_PROXIES=1` on DigitalOcean.

### 7.3 Sign-up problems

| Message | Meaning |
|---|---|
| "An account with this e-mail address already exists." (`code: email_taken`) | Case-insensitive duplicate. Use "Forgot password". |
| Password errors (too short, too common, all numeric, too similar) | Django validators; minimum **12** characters. |
| "We are receiving an unusual number of requests right now…" | Site-wide sign-up ceiling (`DJANGO_SITE_LIMIT_SIGNUP`, 100/hour across all visitors) — a bot wave. Wait, or raise temporarily. |

### 7.4 Password-reset problems

- The form always answers success (204) whether or not the address exists — so "I got the success message" proves nothing.
- No e-mail: check e-mail works at all ([§12.1](#121-no-e-mail-arrives-at-all)); 3 mails per address per hour max; spam folder.
- Link "invalid": it expires after 1 hour, is single-use, and is invalidated by changing the password or `DJANGO_SECRET_KEY`.
- The link is built from `DJANGO_FRONTEND_URL` — if that is wrong, the link points to the wrong site.

### 7.5 Two-factor (2FA)

| Symptom / message | Cause | Fix |
|---|---|---|
| "Enter the code from your authenticator app first." (403, `code: two_factor_required`) | Signed in with a password, 2FA still owed | Go to `/two-factor` and enter the code. On `/admin/`: "Two-factor sign-in needed" page → sign in on the website first. |
| Code always wrong | Phone clock off by more than ~30 s (codes are accepted for the previous, current and next 30-second slot), or the code was already used | Set the phone to automatic time; wait for the next code. |
| "Too many wrong codes. Wait 15 minutes and try again." | 5 failures in 15 min | Wait. |
| "Two-factor sign-in is required for your account, so it cannot be turned off." | Policy (`required_admins`/`required_all`) or `DJANGO_TWO_FACTOR_MINIMUM_MODE` | Expected. |
| Every user suddenly cannot pass 2FA after a config change | `DJANGO_SECRET_KEY` changed while `DJANGO_TWO_FACTOR_ENCRYPTION_KEYS` was unset (`plsm.W004`), or the encryption key was replaced without rotation | Put the **old** key back first in the list: `DJANGO_TWO_FACTOR_ENCRYPTION_KEYS=NEW,OLD`, then `rotate_two_factor_key` ([§20.4](#204-rotating-secrets)). If the old key is lost: every user must have 2FA reset. |
| A new sign-in asks for the code again | By design: each new sign-in restarts verification (`staff_sessions.py`) | — |

### 7.6 Lost phone or authenticator

In this order (from `docs/TWO-FACTOR.md`):

1. A **recovery code** instead of the app code (10 were shown at setup; each works once).
2. **Another admin**: Dashboard → Workers/Customers → **Reset 2FA** (needs re-auth). The person is signed out everywhere and sets 2FA up again.
3. **The last admin** with no codes: on the server console 🟠
   `python manage.py reset_two_factor their@email.com`

There is no public bypass.

### 7.7 Unexpectedly signed out

| Who | Likely cause |
|---|---|
| Office/admin | 60 minutes without activity (`DJANGO_STAFF_IDLE_MINUTES`). Background refreshes do not count as activity. |
| Warehouse worker (code/PIN session) | 30 minutes idle (`WAREHOUSE_SESSION_IDLE_MINUTES`). |
| Anyone | Another admin pressed **Sign out everywhere**, or changed their role/active state; password changed; `DJANGO_SECRET_KEY` changed (signs everybody out). |
| Customers on Safari only | API on a different origin (third-party cookie) — see [§6.3](#63-forms-fail-with-403-csrf). |
| Everybody, after a deploy | Sessions are in the database, so a deploy does not sign people out — unless the secret key changed. |

### 7.8 Wrong permissions (403)

| Message | Means |
|---|---|
| "This area is for staff accounts only." | `is_staff` false. Role must be `office` or `admin` (or superuser). |
| "Only an admin can do this." | Role `admin` or superuser needed. |
| "Only an admin or a warehouse manager can do this." | Manager-level floor management. |
| "This area is for warehouse and office accounts only." | Warehouse endpoint; account lacks `is_warehouse`, or the warehouse session is not unlocked. |
| "This area is for drivers and office accounts only." | Driver pages. |
| "Please confirm your password to continue." (`reauth_required`) | Sensitive action; type the password (and 2FA code). If the dialog keeps returning, the session cookie is not being kept ([§6.3](#63-forms-fail-with-403-csrf)). |
| "Only an admin can change roles." / "You cannot change your own role." | By design. Use another admin, or `/admin/`, or the shell. |

To fix a role from the shell 🟠 (flags follow automatically):

```python
from accounts.models import User
u = User.objects.get(email__iexact="someone@example.com")
u.role = User.Role.OFFICE      # CUSTOMER, ADMIN, OFFICE, WAREHOUSE, MANAGER, DRIVER
u.save()
```

### 7.9 Nobody can get into the dashboard (all admins locked out)

On the server console: `python manage.py createsuperuser` 🟠 (a superuser is
always treated as admin), sign in, then repair the other accounts.

---

## 8. Warehouse floor

### 8.1 Warehouse sign-in

Ways in: e-mailed **4-digit code** (warehouse-only accounts), **PIN on a
registered floor device**, **e-mail + PIN** at `/warehouse/login` on another
computer, or a password account **unlocking** the warehouse with e-mail + PIN.

| Message / symptom | Cause | Fix |
|---|---|---|
| Code e-mail never arrives | No real mail server | With `WAREHOUSE_CODE_ON_SCREEN=auto` (default) the code is **shown on screen to the admin** whenever the mail backend is console/dummy/file or SMTP has no `EMAIL_HOST`. Otherwise fix e-mail ([§12](#12-e-mail)). |
| "The code could not be e-mailed. Try again in a moment." | SMTP error while sending | Check SMTP settings/logs (`Could not e-mail a sign-in code to user …`). |
| "That code does not work. Check it, or ask an admin for a new one." | Wrong, expired (15 min, `WAREHOUSE_CODE_MINUTES`), already used, 5 attempts used, or not a warehouse-only account — deliberately the same message | Issue a new code. |
| "That account's role is … Sign-in codes are only for warehouse workers…" | Codes only for role `warehouse` | Office/admin/manager sign in with a password. |
| "Superusers sign in with a password, not a code." | — | — |
| "That account is switched off or has been erased…" | Inactive/anonymised | Reactivate in Customers/Workers. |
| "To set your PIN, sign in with a code an admin e-mailed you." | PIN setup requires a fresh code session | Issue a code first. |
| "Choose your own PIN first." | The PIN was generated by a manager (`must_change`) | Worker sets their own PIN at `/warehouse/pin`. |
| "That PIN is too easy to guess. Avoid repeats and runs like 1234." | Weak PIN rules | Choose another. |
| "That e-mail address or PIN is not right." | `/warehouse/login` with e-mail + PIN failed | Check both; see PIN lock below. |
| Floor device shows no "Who is working?" list | Device not registered, revoked, or its cookie (`plsm_floor_device`) was cleared | Register it again **on that device**: an admin or manager signs in on the device itself, opens Dashboard → Floor devices → register (this sets the device cookie in that browser), then signs out. Clearing the browser's cookies means registering again. |

### 8.2 PIN locked or device cooling off

| Rule | Value | Unlock |
|---|---|---|
| Wrong PINs in a row (per worker) | 5 → PIN locked | Manager/admin: Workers → **Reset PIN** (worker then sets a new one after a code) or **Issue PIN** (shown once, must be changed) |
| Wrong PINs in total within 30 days (per worker, does not reset on success) | 10 → PIN locked | Same |
| Wrong PINs on one device (any worker) | 10 per 15 minutes → "Too many wrong PINs on this device. Wait a few minutes." | Wait 15 minutes |

The audit of who signed in where, and PIN events: Dashboard → Floor devices →
events (`GET /api/staff/floor-events/`), log lines `Warehouse PIN for user …
locked after …`.

### 8.3 A warehouse section is not available

Message: **"This part of the warehouse app is not available here: it is
switched off, or this device is not allowed in the location where this work
is done."**

1. Dashboard → **Warehouse access**: is the section switched on for workers?
2. Dashboard → **Floor devices**: once any *Floor location* exists, a device may only be used for the sections of the locations granted to it. Grant the location.
3. Managers and office staff are not limited by these switches.

### 8.4 Workflow refusals on the floor

| Message | Meaning / fix |
|---|---|
| "Warehouse workers cannot set a package to … That step belongs to the office." | Workers may only set *received*, *waiting for measurement*, *measured*. Office/manager does the rest. |
| "This package cannot be changed in its current state." | Shipment locked (in transit or later). |
| "This intake sheet has been released and can no longer be changed." | Handed over. A manager can reopen: "Only a manager can reopen an intake that was handed over." |
| "Only the worker who started this intake, or a manager, can change it." | By design. |
| "This intake is archived. A manager has to bring it back first." | Unarchive in Manager → Intakes. |
| "This intake is not empty, so it cannot be deleted. Archive it instead." | Only empty sheets can be deleted (keeps intake numbers honest). |
| "These goods are already under a customer. Ask a manager to change it." | Reassignment is a manager action (recorded in `IntakeAssignment`). |
| "Only the office can assign sea or air freight." | Freight is an office decision. |
| "No shipment has this code." / "No customer order has this courier tracking number." | Scan did not match. Check the barcode; try manual search; maybe the customer has not added the tracking code to their booking yet. |
| Log: `Could not give intake sheet … a number after … tries` | Number allocation collided 10 times (heavy concurrency). Retry; if persistent, inspect `IntakeNumber` rows. |

### 8.5 Scanner, camera and label reading

| Symptom | Cause | Fix |
|---|---|---|
| Camera does not start | Browsers only allow the camera on **HTTPS** (or `localhost`); permission denied | Use the https site; allow camera in browser settings; another app may be using the camera. |
| Barcodes not recognised | Lighting/focus; unsupported symbology | Use the hand scanner (keyboard input) or type the code. |
| OCR "Scan label" slow/empty | Tesseract data not copied | `npm run dev`/`build` run `frontend/scripts/copy-ocr.js` first; check `frontend/public/ocr/` exists in the build. |
| "The label could not be read by AI just now." | OpenAI failed/not configured (`Reading a label with AI failed`) | Fill in by hand; see [§15](#15-ai-features). |
| Camera measuring wrong sizes | Calibration | See `docs/measurement-station.md` §6 (calibration procedure) and `docs/camera-frame.md`. |

---

## 9. Shipments and bookings

### 9.1 A shipment cannot be changed (409)

Messages: **"This shipment can no longer be changed."**, **"This shipment has
already been sent and can no longer be changed. Anything bought now will
travel as a separate shipment with its own tracking number."**, **"This
shipment is packed and ready to leave, so it can no longer be added to
online. Ask the office if something has to go with it."**, **"This shipment
was cancelled and can no longer be changed."**

These are rules, not bugs (`Package.can_change`, `check_transition` in
`backend/accounts/models.py`):

| Status | Customer may change | Staff may change |
|---|---|---|
| quoted, paid, purchased | yes | yes |
| ready_for_shipping | no | yes |
| in_transit, arrived, delivered, cancelled | no | no (only arrival dates etc.; frozen fields are user, address, description, weight, value) |

Status moves only **forward** (stages may be skipped); "cancelled" only
before it leaves; delivered/cancelled are final.

**If a correction is genuinely required** (data entry mistake on a locked
shipment), a developer can do a deliberate data repair in the shell 🔴 —
`Package.save(force_unlock=True)` exists for exactly this; write down why,
back up first, and tell the office.

### 9.2 Booking form problems

| Message | Fix |
|---|---|
| "The terms and conditions have to be accepted to place a booking." / "Please type your full name to sign." | Form validation. |
| "Only secure links starting with https:// can be added." / "Paste the full link, for example https://www.bol.com/..." | Product links must be full https URLs. |
| "… is larger than … MB." / "only a PNG, JPG, WebP or PDF can be added." / "… is named … but is not one." | File checks (content is checked, not just the name). |
| "That is too much to send at once (more than 25 MB). Send fewer or smaller files." (413) | Whole request over `DJANGO_PUBLIC_REQUEST_MAX_BYTES`. |
| "At most … products can be added to one store." | Limit per webshop row. |
| "This booking has been shipped or cancelled; documents can no longer be changed." | Expected. |
| Office not e-mailed about a new booking | Log `Booking … came in, but nobody is set to be told.` → set `DJANGO_BOOKING_NOTIFY_EMAILS`; or `…the office e-mail could not be queued` → broker problem ([§17](#17-background-jobs-celery-and-scheduled-jobs)). The booking itself is saved. |

### 9.3 Booking does not appear under "My shipments"

A booking becomes a shipment only when the office starts working on it
(`bookings/shipments.py`). Until then it is under **My bookings**. A booking
sent while signed out has no `user` and appears only for staff.

### 9.4 Customer cannot track a shipment

`/api/track/<number>/` requires being **signed in**. "No shipment found with
that tracking number." → wrong number, or it belongs to another customer
(objects of others are invisible by design).

---

## 10. Invoices and PDFs

### 10.1 Approved but no PDF and not sent

Flow: `draft → pending_review → approved → (PDF rendered by a Celery task)
→ sent`. The PDF render and the customer notification happen **after** the
approval, in `render_approved_invoice`.

| Cause | How to tell | Fix |
|---|---|---|
| `CELERY_BROKER_URL` set but **no worker running** | Invoices stay `approved`; `rerender_invoices --dry-run` lists them | Start the worker (`.do/app.yaml` worker block) or unset `CELERY_BROKER_URL` to go back to inline rendering; then `python manage.py rerender_invoices` 🟠 |
| Broker down when approving | Log: `Invoice … was approved but its render could not be queued…` | Fix Redis, then `rerender_invoices` |
| Render failed (storage) | Task retries 3× on `OSError`; storage errors in logs | Fix storage ([§13](#13-uploaded-files-photos-and-documents)), `check_storage`, then `rerender_invoices` |

```bash
python manage.py rerender_invoices --dry-run        # 🟢 list what is stuck
python manage.py rerender_invoices --invoice 42     # 🟠 just one
python manage.py rerender_invoices --min-age 10     # 🟠 only those stuck for a while
python manage.py rerender_invoices                  # 🟠 everything stuck
```

The task is idempotent: running it twice never produces two PDFs.

### 10.2 Invoice editor refusals

| Message | Meaning |
|---|---|
| "An invoice already exists for this shipment." (409) | One invoice per shipment. Open the existing one (its id is in the response). |
| "An invoice can only be raised for a shipment that has been paid for. This one is …" | Mark the shipment paid first. |
| "This invoice can no longer be changed." / "This invoice is not in a state where that is allowed." | State machine: only draft/rejected are editable. |
| "That invoice number is already used by another invoice." | Choose another reference. |
| "An invoice cannot be dated in the future." | — |
| "Add at least one charge." / "An invoice can have at most … lines." | — |
| "That file is not a PDF…" | Uploaded documents must be real PDFs. |
| "Only an admin can change the invoice settings." / "Only an admin can delete an invoice." | Admin role. |

### 10.3 Wrong totals, VAT or numbering

- All numbers come from `backend/invoicing/calculation.py` (server) — the editor's live preview (`invoiceMath.js`) can differ only if the two copies drift; the saved/PDF value is the server's.
- VAT rates, insurance rate/minimum, number prefix/digits/year: Dashboard → Invoices → **Settings** (`InvoiceSettings`, admin).
- Volume weight uses ÷ 6000 (air). Sea uses ÷ 1000 in the warehouse; both sides have the same constants — change them together (`warehouse/models.py`, `utils/volumeWeight.js`).

### 10.4 Customer did not get the invoice e-mail/notification

Check in this order: invoice status is `sent`; customer has `notify_shipping`
on and a valid e-mail; log `Notification … was created but its e-mail could
not be queued.`; e-mail works ([§12](#12-e-mail)). The invoice is also
visible in the customer's profile (`/api/invoices/`).

---

## 11. Online payments (Stripe)

How it works: the office creates a `PaymentInvoice` (Django admin →
*Payments*) with the number printed on the invoice (`PLSM-` + 4–8 digits)
and the amount **in cents**. The customer enters the number on `/pay`,
is sent to Stripe Checkout, and Stripe's **webhook** marks it paid.

> ⚠️ `PaymentInvoice` is not linked to `invoicing.Invoice` or the shipment.
> "Paid" here does not change the invoice or shipment status — reconcile by
> hand.

### 11.1 "Online payment is not available right now."

| Cause | Fix |
|---|---|
| `STRIPE_SECRET_KEY` not set (log: `STRIPE_SECRET_KEY is not set; cannot create a checkout.`) | Set it on `api` (encrypted). Test key `sk_test_…` until live. |
| Stripe refused (log: `Stripe refused to create a checkout for …` with traceback) | Read the Stripe error in the traceback: wrong/revoked key, account not activated, currency unsupported. |
| The `/pay` page is not even shown | Switch *Pay online* on (Dashboard → Website). |

### 11.2 "We could not find an open invoice with that number."

Deliberately the same for: number does not exist, wrong format, **already
paid**. Check admin → Payments: does a row with exactly that number exist,
status `open`? Format must be `PLSM-1234` … `PLSM-12345678`. The throttle is
20 attempts/hour per visitor.

### 11.3 Customer paid but the invoice is still "open"

| Check | Fix |
|---|---|
| Stripe Dashboard → Developers → Webhooks: is there an endpoint `https://<site>/api/payments/webhook/` with events `checkout.session.completed` and `checkout.session.async_payment_succeeded`? | Add it. |
| Delivery attempts show `503` | `STRIPE_WEBHOOK_SECRET` not set (log says so). Set it to the endpoint's signing secret (`whsec_…`). |
| Attempts show `400` | Wrong signing secret (test vs live, or another endpoint's secret). |
| Attempts show `200` but still open | `payment_status` not yet `paid` (delayed method — wait for `async_payment_succeeded`), or log `Payment for … does not match the invoice; not marking paid.` → amount/currency in Stripe ≠ the row; investigate before marking paid by hand. |
| Need to mark paid manually | Admin → Payments → set status Paid and `paid_at`, note the Stripe session id 🟠 |

Local testing: `stripe listen --forward-to localhost:8000/api/payments/webhook/`
and use the printed `whsec_…`.

---

## 12. E-mail

### 12.1 No e-mail arrives at all

| Check | Fix |
|---|---|
| `settings.EMAIL_BACKEND` (shell) | In production it must be SMTP (default when `DEBUG` off). With `DEBUG` on, mails are only printed to the console. `DJANGO_EMAIL_BACKEND` overrides. |
| `EMAIL_HOST`, `EMAIL_PORT` (587), `EMAIL_HOST_USER`, `EMAIL_HOST_PASSWORD`, `EMAIL_USE_TLS` (true) | Set from your mail provider. |
| `DJANGO_FROM_EMAIL` | Must be an address the provider allows you to send from. |
| System page says e-mail not ready | Missing settings above. |
| Test it 🟠 | Shell: `from django.core.mail import send_mail; send_mail("Test", "Test", None, ["you@example.com"])` — an exception here shows the SMTP error. |
| Mails go to spam | 💡 Configure SPF, DKIM and DMARC for the sending domain at your DNS provider. |
| Celery broker set but no worker | Notification/report mails are tasks → [§17](#17-background-jobs-celery-and-scheduled-jobs). |

### 12.2 A particular e-mail does not arrive

| E-mail | Recipients come from | Log when nobody is set |
|---|---|---|
| New booking (to office) | `DJANGO_BOOKING_NOTIFY_EMAILS` (default `DJANGO_REPLY_TO_EMAIL`) | `Booking … came in, but nobody is set to be told.` |
| New feedback / delivery review | `DJANGO_FEEDBACK_NOTIFY_EMAILS` | `Feedback … came in, but nobody is set to be told` |
| Intake sheet released (handover) | Staff accounts with an e-mail and `notify_warehouse` on (`warehouse/recipients.py`) | `Intake sheet … was released with nobody to tell…` |
| Damage report | Office accounts with e-mail and warehouse e-mails on | `Damage report … has nobody in the office to tell…` |
| Customer notifications (invoice sent, status change) | The customer, if `notify_shipping` | `Notification … was created but its e-mail could not be queued.` |
| Replies to contact/quote | The enquirer | `Reply … could not be e-mailed.` (the reply row stores `send_error`) |
| Daily warehouse report / office summary | Scheduled jobs (`send_warehouse_report`, `send_office_summary`) | Job not enabled → [§17.2](#172-scheduled-jobs) |
| Backup failure alert | All admins | `Could not e-mail the admins about the failed backup.` |
| Password reset / sign-in code | The user | see [§7.4](#74-password-reset-problems), [§8.1](#81-warehouse-sign-in) |

---

## 13. Uploaded files, photos and documents

### 13.1 Files disappeared after a deploy

Symptom: broken photos, "missing" documents or invoice PDFs, while the
database still lists them. Deploy log shows **`plsm.W006`**.

Cause: `AWS_STORAGE_BUCKET_NAME` is not set, so uploads were written to the
container's disk, which DigitalOcean replaces on every deploy.

Fix:
1. Create a **private** S3-compatible bucket (e.g. a DigitalOcean Space in `ams3`) and an access key.
2. Set on `api`: `AWS_STORAGE_BUCKET_NAME`, `AWS_S3_ENDPOINT_URL` (e.g. `https://ams3.digitaloceanspaces.com`), `AWS_S3_REGION_NAME` (`ams3`), `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`.
3. Redeploy, then in the Console: `python manage.py check_storage` 🟠 — must end with OK.
4. Files lost before this are gone; invoice PDFs can be re-created (`rerender_invoices --invoice <id>` only re-renders *approved* invoices without a PDF; for sent ones a developer must clear `pdf` and re-run the render deliberately 🔴). Photos and customer documents must be uploaded again.

### 13.2 Upload refused

| Message | Rule |
|---|---|
| "That file is empty." | 0 bytes. |
| "That file is larger than … MB." | Per-file limits: documents/quotes 10 MB, blog cover 5 MB, shop logo 2 MB. |
| "Only a PDF, JPG or PNG can be uploaded." / "Please choose a PDF, JPG or PNG file." | Type check. |
| "That file is named … but is not one. Upload the original PDF, JPG or PNG." | The content does not match the extension (renamed file). |
| "That is too much to send at once (more than … MB)…" (413) | Anonymous request over 25 MB in total. |
| "The request must say how large it is." | Client sent no `Content-Length` (some proxies/tools); use a normal browser. |

### 13.3 A file cannot be downloaded

Private files are streamed by views that check the requester — never public
URLs. `404` usually means "not yours" or the file is missing from storage
(see 13.1). Staff: check the record in `/admin/` has a file name; then
`check_storage`.

---

## 14. Courier tracking

How it works (`docs/TRACKING.md`, `backend/tracking/sync.py`): updates arrive
by **push** (17TRACK webhook) and **poll** (`sync_carrier_tracking`, meant to
run every 2 hours as the `carrier-tracking` job). Without
`SEVENTEEN_TRACK_API_KEY`, customers and staff can still enter couriers and
numbers, and staff update statuses by hand.

| Symptom | Cause | Fix |
|---|---|---|
| Nothing updates automatically | No `SEVENTEEN_TRACK_API_KEY` | Set it; see `docs/TRACKING.md` §Setting it up. |
| Updates only arrive occasionally | Webhook not set up in 17TRACK, or the poll job is commented out in `.do/app.yaml` | Configure the webhook URL `https://<site>/api/tracking/webhooks/17track/`; enable the `carrier-tracking` job. |
| Log: `Rejected a 17TRACK webhook with a missing or wrong signature.` | Key used by 17TRACK ≠ `SEVENTEEN_TRACK_API_KEY` | Use the same key; redeploy. |
| Log: `Courier tracking via … stopped: …` | Credentials rejected (`CredentialsError`) — the whole sync run stops | Fix the key / carrier credentials; Dashboard → Courier tracking integrations → **Test**. |
| Log: `Courier tracking call to … refused: …` | The provider refused one batch (not temporary) | Read the message; often an unsupported carrier/number. |
| One shipment never updates | After failures the next check backs off: 15 min, 30, 60 … up to 24 h; shipments older than 60 days or finished are not polled | Staff → Courier tracking → **Refresh** (limited to 60/hour), or correct the number/carrier ("correct number" keeps a record). |
| "Automatic tracking is not available for this shipment." | Carrier not trackable / no provider | Update by hand (add event). |
| "This carrier's API calls are not built yet." | Adapter for that carrier is a stub (`tracking/adapters/`) | Use 17TRACK. |
| "Not configured: set … on the server." | Carrier integration missing its env variables | Set the named variables. |

Diagnose: admin → *Tracking sync logs* (each call: ok, HTTP status,
message), and on a `CarrierShipment`: `sync_failures`, `last_sync_error`,
`next_sync_at`. Development: `TRACKING_MOCK_PROVIDER=1` (DEBUG only).

---

## 15. AI features

All AI features use OpenAI and are **off unless `OPENAI_API_KEY` is set**:
chat assistant, AI document review, contact-message sorting, label reading,
pre-alert screenshot reading, reply drafts, customs-check notes, daily
summary highlights. Every one has a manual fallback.

| Symptom / message | Cause | Fix |
|---|---|---|
| "The assistant is not available." | `ASSISTANT_ENABLED` false (defaults to true only when a key exists) | Set `OPENAI_API_KEY` (and optionally `ASSISTANT_ENABLED=1`). |
| "The assistant could not answer just now." (log: `The chat assistant failed`) | OpenAI error, quota, model name | Read the traceback; check billing/quota; `ASSISTANT_AI_MODEL`. |
| "The AI could not write a draft just now." | Same, for reply drafts | Same. |
| "The label could not be read by AI just now." / "The screenshot could not be read just now. Please fill in the form yourself." | Same | Fill in by hand. |
| Messages not sorted (no topic/urgency) | Log `Sorting contact message … failed`, or no key | Dashboard → Messages → **Sort** to retry. |
| Document review jobs stuck `queued` | No Celery worker with a broker set; or `DOCUMENT_AI_AUTO` off | Start the worker / unset broker; Retry in Dashboard → Document review. |
| Document job `failed` | 3 automatic attempts failed (`DocumentJobAttempt.error`) | Open it, read the error, **Retry**, or resolve by hand. |
| Wrong model / not found errors | `DOCUMENT_AI_MODEL` (default `gpt-5.5`) or `ASSISTANT_AI_MODEL` not available on your OpenAI account | Set a model your account has. |

Test the key without the website: `python manage.py read_document some.pdf`
🟢 (costs one call, saves nothing).

---

## 16. Integrations: API keys and webhooks

### 16.1 An integration gets 401 or 403

| Response | Cause | Fix |
|---|---|---|
| `401` "Invalid or expired API key." | Wrong key, revoked, expired, or header format wrong | Header must be exactly `Authorization: Bearer plsm_<prefix>_<secret>`. Check the key in Dashboard → Integrations (admin) — prefix, revoked/expiry. Secrets are shown only once: if lost, create a new key and revoke the old. |
| `403` "This API key does not have the scope this route needs." | Key lacks the scope | `shipments:read`, `invoices:read`, `events:write`, `documents:write`. Create a key with the right scopes. |
| `429` | 3000 requests/hour per key | Use `?updated_since=` instead of fetching everything. |
| `400` on `events/` | `type` must be lowercase letters/digits/`._:-`; `data` must be an object, not too large | Fix the payload. |
| Events accepted but nothing happens | Inbound events are stored only — **no handler processes them yet** | Expected; see `integrations/views.py`. |

Test: `curl -H "Authorization: Bearer <key>" https://<site>/api/integrations/v1/ping/` 🟢 → `{"ok": true, …}`.

### 16.2 Outgoing webhooks fail

Each event becomes a `WebhookDelivery` per endpoint, sent with a 10-second
timeout and retried after **1 min, 5 min, 30 min, 2 h, 6 h** (6 attempts in
total), then marked failed (log: `Webhook … to … failed for good: …`).

1. Dashboard → Integrations → **Deliveries**: status, attempts, last status code, last error.
2. Common causes: receiver URL wrong/down, receiver rejects the signature (they use the wrong secret), receiver slower than 10 s.
3. **Retry** a failed delivery from the same page; **Test** sends a `ping`.
4. Without a Celery worker, retries are not scheduled automatically: run `python manage.py send_webhooks` 🟠 (or a scheduled job).

---

## 17. Background jobs (Celery) and scheduled jobs

### 17.1 Celery

| Situation | Behaviour |
|---|---|
| `CELERY_BROKER_URL` **unset** | Tasks run **inline** inside the request (eager). Everything works; approvals that render PDFs are slower. |
| Broker set **and** worker running | Tasks queued and run by the worker. |
| Broker set, **no worker** | ⚠️ Tasks pile up and never run: no invoice PDFs, no notification e-mails, no document AI, no webhook deliveries. |
| Broker set but unreachable | Queuing fails; logs like `… could not be queued` (the main action still succeeds). |

Fix a "broker but no worker" situation: enable the `worker` component in
`.do/app.yaml` (`celery -A config worker --loglevel=info --concurrency 2
--max-tasks-per-child 100`, same env vars as `api`), **or** remove
`CELERY_BROKER_URL` to go back to inline. Then repair the backlog:
`rerender_invoices`, `send_webhooks`, Document review → Retry.

### 17.2 Scheduled jobs

There is **no Celery beat**. Recurring work is management commands run as
DigitalOcean scheduled jobs. In the committed `.do/app.yaml` the `jobs:`
block is **commented out**:

| Job | Schedule (UTC) | Command | If it is not running |
|---|---|---|---|
| `daily-reports` | `0 6 * * *` | `send_warehouse_report --yesterday; send_office_summary` | No morning e-mails |
| `carrier-tracking` | `15 */2 * * *` | `sync_carrier_tracking` | Tracking only via webhooks |
| `database-backup` | `0 3 * * *` | `backup_database` | **No application backups** |
| `purge-login-activity` | `30 3 * * *` | `purge_login_activity` | Login log grows beyond 90 days |

Check in DigitalOcean whether the jobs exist (the dashboard may differ from
the committed spec). Each job needs the same secrets as `api`.

---

## 18. Database

### 18.1 The database is unreachable

`/api/ready/` → `503` with `"database": "error"`; log `Readiness check failed:
database` with the real error in the traceback.

| Traceback says | Fix |
|---|---|
| `could not connect` / `timeout expired` | DB down or not reachable: DigitalOcean → Databases → cluster status; App in **Trusted Sources**; `DJANGO_DB_CONNECT_TIMEOUT` (10 s). |
| `password authentication failed` | `DATABASE_URL` credentials changed — copy the current connection string. |
| `SSL … required` / `server does not support SSL` | `DJANGO_DB_SSL_REQUIRE` (default on in production for non-private hosts). Set `0` only for a private network without TLS. |
| `too many connections` | Lower `WEB_CONCURRENCY`, `DJANGO_CONN_MAX_AGE` (60 s persistent connections), or use a connection pool on the cluster. |
| `"cache": "error"` instead | Redis (`REDIS_URL`) down, or the `django_cache` table missing — `python manage.py createcachetable` 🟠 (entrypoint does this on start). |

### 18.2 Data looks wrong

1. Find the row in `/admin/` or the shell ([§3.3](#33-django-shell-recipes)).
2. For shipments, read the **timeline** (`PackageEvent`) and the warehouse **activity** (`PackageActivity`) — they are append-only and say who did what, when.
3. Invoices: `InvoiceHistory` keeps a snapshot per action.
4. Intakes: `IntakeAssignment`, `IntakeReview`, `ProductReceiptChange`.
5. Fix through the UI where possible (keeps the audit trail). Direct edits 🔴 bypass rules; append-only tables refuse updates on purpose (`ImmutableRecord`).

### 18.3 Migration problems

| Problem | Fix |
|---|---|
| CI: "Missing migrations" | `python manage.py makemigrations` and commit the file. |
| `InconsistentMigrationHistory` | Migrations applied out of order on that DB (e.g. a branch's migration). Compare `showmigrations` with the files; never delete applied migration files. |
| Two `0016_…` in one app (conflict after a merge) | `python manage.py makemigrations --merge` and commit. |
| Migration works on SQLite but fails on Postgres | CI uses SQLite. Test against `docker compose up -d` Postgres locally before deploying. |
| Migration fails in production | The web process does not start (`entrypoint.sh`). Roll back the code ([§5.3](#53-rolling-back-a-bad-deploy)) or fix forward. Read the exact SQL error in the deploy log. |
| Long migration on a big table | Runs during start-up, health check may fail meanwhile (`initial_delay_seconds: 30`, `failure_threshold: 6` in the spec). Run it from the Console first, then deploy. |

### 18.4 SQLite "database is locked" (development)

Two processes writing at once (runserver + a long shell/test). Close the
other process, or use the docker-compose Postgres.

---

## 19. Backups, restore and disaster recovery

### 19.1 A backup failed

You get an e-mail "Database backup FAILED", the System page shows red, and
the log says `Database backup failed.` The reason is in `BackupRun.error`:

| Error | Fix |
|---|---|
| `No backup destination is set. Set BACKUP_S3_BUCKET (and its keys)…` | Configure the bucket variables on the **job** ([BACKUPS.md](BACKUPS.md) §2). |
| `BACKUP_S3_BUCKET is the same bucket as the public media files…` | Use a separate private bucket. |
| `pg_dump was not found (…)` | Run in the Docker image (it installs `postgresql-client-18`), or set `PG_DUMP_PATH`. |
| `pg_dump failed: … server version mismatch …` | The server is newer than the client (18). Raise `PG_CLIENT_VERSION` in `backend/Dockerfile`. |
| `boto3 is not installed…` | Image without `requirements-prod.txt`. |
| Access denied / bucket not found | Wrong `BACKUP_S3_*` keys or endpoint. |

**No e-mail and no red System page, but no backups either?** The
`database-backup` job is probably not enabled ([§17.2](#172-scheduled-jobs)).
DigitalOcean's own managed-database backups are separate — check what your
cluster tier provides.

### 19.2 Restore

Full procedure: [BACKUPS.md §3](BACKUPS.md). Summary:

```bash
# 1. Download the .dump from the private bucket.
pg_restore --list db-YYYY-MM-DD_030000.dump                      # 🟢 see what is inside
# 2a. Safest: into a NEW empty database, check it, then point DATABASE_URL at it.
pg_restore --no-owner --no-privileges --dbname "postgresql://USER:PASS@HOST:PORT/NEWDB" db-….dump   # 🟠
# 2b. Over the live database (replaces everything!)
pg_restore --clean --if-exists --no-owner --no-privileges --dbname "$DATABASE_URL" db-….dump        # 🔴
```

Practise a restore into a test database before you need it.

### 19.3 Disaster recovery scenarios

| Scenario | Do this |
|---|---|
| **Someone deleted important data through the UI** | Do not restore over live (you lose everything since). Restore last night's backup into a **new** database, copy the missing rows across (shell / SQL), then drop the copy. |
| **A deploy broke the site** | Roll back ([§5.3](#53-rolling-back-a-bad-deploy)). |
| **A migration destroyed data** | Stop deploys. Back up the current state. Restore the last good backup into a new DB; decide between switching over (losing newer data) or copying rows back. |
| **Database cluster lost** | Create a new cluster, restore the latest dump, set `DATABASE_URL`, redeploy. |
| **Uploads lost** (no bucket) | See [§13.1](#131-files-disappeared-after-a-deploy). Set up the bucket first so it never happens again. |
| **`DJANGO_SECRET_KEY` lost/changed** | Everybody is signed out; reset links die; 2FA breaks **unless** `DJANGO_TWO_FACTOR_ENCRYPTION_KEYS` was set. If it was not: reset 2FA for all users (shell loop over `TwoFactorDevice`). |
| **`DJANGO_TWO_FACTOR_ENCRYPTION_KEYS` lost** | Every authenticator is unreadable: every 2FA user needs a reset (admins via `reset_two_factor`). Set a new key. |
| **Admin locked out** | `createsuperuser` / `reset_two_factor` in the Console ([§7.9](#79-nobody-can-get-into-the-dashboard-all-admins-locked-out)). |
| **GitHub repository lost** | Every developer clone is a full copy; push one to a new remote and reconnect the App. |
| **DigitalOcean account inaccessible** | You need: a recent DB dump (bucket), the bucket of uploads, and the secrets (keep them in a password manager). Rebuild from [DEPLOYMENT.md](DEPLOYMENT.md). |

---

## 20. Security incidents

### 20.1 Suspicious sign-ins

1. Dashboard → **Login activity**: map, stats, *Suspicious* list. Flags include `blocked_ip`, `many_failures_ip`, `many_failures_account`, `success_after_failures`, `many_countries`, `new_device`, `new_country`. Thresholds: Django admin → *Security settings* (failures per IP/account 5 in 15 min, countries 3 in 60 min by default).
2. Block an address: Django admin → **Blocked IP addresses** → add. Password, e-mailed-code and `/warehouse/login` sign-ins from a blocked address are refused (floor-device PIN sign-in does not check the list).
3. Export for evidence: Login activity → Export (CSV).

### 20.2 An account may be compromised

1. Dashboard → Customers/Workers → the account → **Sign out everywhere** 🟠.
2. Reset its password (`changepassword`) and, for staff, **Reset 2FA** so it is set up again.
3. If it is a staff/admin account: review recent `InvoiceHistory`, role changes (log: `Admin … changed the role of user …`), e-mail changes (`Staff user … changed the e-mail address of user …`), API keys and webhooks created (Dashboard → Integrations).
4. Turn on stricter 2FA: Dashboard → Security → `required_admins` or `required_all`.

### 20.3 A secret leaked

| Secret | Do |
|---|---|
| API key (integration) | Dashboard → Integrations → **Revoke**; create a new one. |
| Webhook signing secret | Delete and recreate the endpoint; give the receiver the new secret. |
| Stripe secret key / webhook secret | Roll the key in the Stripe Dashboard; update `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET`; redeploy. |
| OpenAI / 17TRACK key | Revoke at the provider; set the new one. |
| SMTP password, bucket keys, `DATABASE_URL` password | Rotate at the provider; update the variable; redeploy. |
| `DJANGO_SECRET_KEY` | See [§20.4](#204-rotating-secrets). |
| A secret committed to Git | Rotate it first (removing it from history does not un-leak it). Then clean history if required. `backend/.env` and `.do/local/` must stay git-ignored. |

### 20.4 Rotating secrets

- **`DJANGO_SECRET_KEY`**: replacing it signs everybody out and invalidates reset links and signed values. Make sure `DJANGO_TWO_FACTOR_ENCRYPTION_KEYS` is set **before**, or every 2FA device becomes unreadable.
- **2FA encryption key** (no downtime):
  1. `DJANGO_TWO_FACTOR_ENCRYPTION_KEYS=NEW_KEY,OLD_KEY` (new first), deploy.
  2. `python manage.py rotate_two_factor_key` 🟠
  3. `DJANGO_TWO_FACTOR_ENCRYPTION_KEYS=NEW_KEY`, deploy.

---

## 21. Performance and rate limits

| Symptom | Cause | Fix |
|---|---|---|
| "Request was throttled. Expected available in N seconds." | A rate limit (see [API.md §4](API.md#4-rate-limits)) | Wait. If legitimate users hit it constantly, raise that scope's rate in `REST_FRAMEWORK['DEFAULT_THROTTLE_RATES']`. |
| Everyone throttled together | All visitors appear to have one IP | `plsm.W001`; set `DJANGO_CLIENT_IP_HEADER` and `DJANGO_NUM_PROXIES` ([§7.2](#72-locked-out-429)). |
| "We are receiving an unusual number of requests right now…" | Site-wide ceiling per public form (`config/abuse.py`, per hour, all visitors): signup 100, contact 200, quote 200, booking 200, assistant 2000, feedback 300 | Likely a bot wave; it clears within the hour. Adjust with `DJANGO_SITE_LIMIT_<NAME>`. |
| Requests take > 60 s then fail (502/504) | gunicorn `--timeout 60` kills the worker | Find the slow view in logs; move heavy work to a task; check DB queries. |
| Slow under load | 1 instance, 1 vCPU/1 GB, `WEB_CONCURRENCY=2` | Raise instance size/count in `.do/app.yaml`; with >1 instance you need Redis (`REDIS_URL`) so rate limits and lockouts are shared, and a bucket for files. |
| Slow without Redis | Cache in the Postgres `django_cache` table | Set `REDIS_URL`. |
| Dashboard tables slow | Large page sizes | `page_size` max is 200; keep filters on. `staff/test_query_counts.py` guards query counts. |
| Approving invoices slow | Inline (eager) PDF rendering | Add a broker + worker. |

---

## 22. Development environment problems

| Problem | Fix |
|---|---|
| `python` is 3.13/3.11 and installs fail | Use Python **3.12**. |
| `pip install` fails building a package | You installed `requirements-prod.txt` on Windows (gunicorn/psycopg). Use `requirements-dev.txt`. |
| `ImproperlyConfigured: DJANGO_SECRET_KEY must be set…` locally | `backend/.env` missing `DJANGO_DEBUG=1`. |
| `node` engine warning / odd build errors | Use Node **22** (`nvm use`). |
| `npm run dev`: proxy error `ECONNREFUSED 127.0.0.1:8000` | Django is not running — start `python manage.py runserver`. |
| Port 5173 or 8000 in use | Stop the other process, or `runserver 8001` and change the proxy target in `vite.config.js` locally (do not commit). |
| Signed in on :8000 but not on :5173 | Cookies are per origin — always use http://localhost:5173. |
| E-mails "not sent" locally | They are printed in the runserver terminal (console backend). |
| Warehouse code never arrives locally | It is shown on screen (`WAREHOUSE_CODE_ON_SCREEN=auto`) and printed in the console. |
| 2FA in the way locally | `DJANGO_TWO_FACTOR_FORCE_DISABLED=1` in `.env` (works only with DEBUG). |
| Camera/scanner on a phone against your PC | Needs HTTPS (or localhost) — use a tunnel with HTTPS or test on the deployed site. |
| Need data to look at | `python manage.py seed_demo` (`--clear`, `--fresh`, `--for you@example.com`). |
| Tracking without a key | `TRACKING_MOCK_PROVIDER=1`. |
| Pre-push hook blocks the push | It runs the tests for what changed; fix them. `git push --no-verify` skips (not recommended). |

---

## 23. Tests and CI failing

| CI step (`.github/workflows/ci.yml`) | Fails because | Fix locally |
|---|---|---|
| Django → Lint | ruff rule | `ruff check .` then `ruff check --fix .` (in `backend/`) |
| Django → System checks | Config/import error | `python manage.py check` |
| Django → Deployment checks | `continue-on-error`: never blocks; read it anyway | `DJANGO_DEBUG=0 … python manage.py check --deploy` |
| Django → Missing migrations | Model changed without migration | `python manage.py makemigrations` |
| Django → Tests | A test failed | `python manage.py test <app>` / `python manage.py test <app>.tests.<Class>.<test>` |
| React → Audit dependencies | High-severity npm advisory | `npm audit`; update the package (Dependabot PRs) |
| React → Lint | ESLint | `npm run lint` |
| React → Images | Optimised images not regenerated | `npm run images` and commit |
| React → Tests | Vitest failure or coverage below thresholds (statements/lines 34 %, functions 46 %, branches 69 %) | `npm run coverage` |
| React → Build | Build error | `npm run build` |
| Origins | Domain differs between the 4 files | `node scripts/check-origins.mjs` |
| Smoke (scheduled) | The live site failed a check | The step name says which: API through origin, prerender, deep link, headers, robots.txt |

Flaky `429` in backend tests: use `config.testing.ThrottleFreeAPITestCase`
(clears throttle counters between tests). Sensitive admin actions in tests:
use `ReauthenticatedAPIClient`.

---

## 24. Debugging procedures (step by step)

### 24.1 A backend bug

1. **Reproduce** with the exact request: DevTools → Network → right-click → *Copy as cURL*; or the browsable API (DEBUG) at the same URL.
2. **Find the code**: URL → `config/urls.py` → app `urls.py` → view ([API.md](API.md) lists every route).
3. **Read the log** at that time for the traceback; the last line is the error, the frames above show the path.
4. **Inspect data** in the shell ([§3.3](#33-django-shell-recipes)).
5. **Write a failing test** in the app's `tests.py`/`test_*.py` that reproduces it.
6. Fix; run the app's tests, then the whole suite.
7. If the rule is on a model (`save()`, state machine), fix it there, not in one view.

### 24.2 A frontend bug

1. Reproduce in `npm run dev`; open DevTools Console and Network.
2. Red API request? It is probably a backend issue → 24.1. Response OK but the page wrong → frontend.
3. Find the page: route in `src/App.jsx` → `src/pages/…`; API call in `src/api/…`.
4. Add `console.log` or a breakpoint (`debugger;`); React DevTools to inspect props/state/context (`AuthContext` `user`).
5. Write a failing Vitest test next to the component; fix; `npm run test:run`.

### 24.3 "It works on my computer but not in production"

| Difference | Check |
|---|---|
| SQLite vs PostgreSQL | Case sensitivity, constraints, JSON queries — test with docker-compose Postgres. |
| DEBUG on vs off | Static files, ALLOWED_HOSTS, HTTPS-only cookies, browsable API, error pages. |
| Eager Celery vs broker | Tasks may not run at all in production without a worker. |
| Console e-mail vs SMTP | SMTP auth/TLS errors. |
| Local disk vs bucket | Permissions, missing bucket config (`check_storage`). |
| Same origin via Vite proxy vs DigitalOcean routes | `preserve_path_prefix`, CSRF trusted origins. |
| Env vars | Compare the `api` component's variables with your `.env` (names, not values). |

### 24.4 Collect before asking for help

- Exact time (with time zone), URL, user (e-mail/role), what was clicked.
- Screenshot of the message, and the failing request's status + response body.
- Matching log lines (Runtime Logs) and Sentry event link.
- Commit deployed (Activity tab) and whether it started after a deploy.

---

## 25. Escalation and what to write down

After any incident, add a short note to [CHANGELOG.md](CHANGELOG.md) under
"Incidents" (date, what broke, cause, fix, follow-up) and, if this guide was
missing something, **add it here**. A runbook nobody updates goes stale.

| Area | External party |
|---|---|
| Hosting, database, Spaces | DigitalOcean support / status page |
| Payments | Stripe Dashboard → Developers → Events/Webhooks; Stripe support |
| Tracking | 17TRACK account dashboard |
| AI | OpenAI platform → Usage / API keys |
| E-mail delivery | Your SMTP provider's logs |
| Errors | Sentry project (if `SENTRY_DSN` set) |

---

## Appendix A: every message a user can see

Generated from the backend source (API `detail` texts, permission messages,
validation errors). `…` stands for a value filled in at runtime. Search the
quoted text in the code to find every place it is raised.

| Message (as the user sees it) | Raised in |
|---|---|
| A BTW number contains only letters and digits. | `backend/staff/invoice_config.py:141` |
| A cover must be a PNG, JPEG or WebP file. | `backend/blog/serializers.py:116` |
| A cover picture must be 5 MB or smaller. | `backend/blog/serializers.py:114` |
| A KVK number contains only digits. | `backend/staff/invoice_config.py:134` |
| A line is at most … characters. | `backend/warehouse/serializers.py:504` |
| A logo must be 2 MB or smaller. | `backend/shops/serializers.py:88` |
| A logo must be a PNG, JPEG or WebP file. | `backend/shops/serializers.py:92` |
| A post needs a title. | `backend/blog/serializers.py:101` |
| A post needs some text. | `backend/blog/serializers.py:106` |
| A product link cannot contain spaces. | `backend/bookings/models.py:482` |
| A scan has at most … lines of text. | `backend/warehouse/serializers.py:500` |
| A scan's source is 'ai' or 'device'. | `backend/warehouse/serializers.py:509` |
| A shop needs a name. | `backend/shops/serializers.py:79` |
| A warehouse manager can only open warehouse worker accounts. | `backend/staff/views.py:1552` |
| A warehouse manager can only reset the PINs of warehouse workers. | `backend/staff/floor.py:245` |
| Add at least one charge. | `backend/invoicing/serializers.py:434` |
| An account with this e-mail address already exists. | `backend/accounts/serializers.py:106` |
| An invoice already exists for this shipment. | `backend/invoicing/errors.py:29` |
| An invoice can have at most … lines. | `backend/invoicing/serializers.py:436` |
| An invoice can only be raised for a shipment that has been paid for. This one is …. | `backend/staff/views.py:543` |
| An invoice cannot be dated in the future. | `backend/invoicing/serializers.py:259` |
| At most 50 different box sizes. | `backend/invoicing/serializers.py:429` |
| At most … products can be added to one store. | `backend/bookings/serializers.py:141` |
| At most … scans per sheet. | `backend/warehouse/serializers.py:493` |
| Automatic tracking is not available for this shipment. | `backend/tracking/staff_views.py:390` |
| Choose the sections as a list. | `backend/staff/floor.py:92` |
| Confirm that you have read the list of restricted items. | `backend/prealerts/serializers.py:168` |
| Delivery addresses are changed by the office. | `backend/staff/views.py:1873` |
| Each scan needs a list of lines. | `backend/warehouse/serializers.py:497` |
| Enter the code from your authenticator app first. | `backend/accounts/middleware.py:111` |
| Enter who receives the package. | `backend/prealerts/serializers.py:163` |
| Expected a list. | `backend/warehouse/serializers.py:491` |
| Expected an object. | `backend/warehouse/serializers.py:471` |
| Give the location a name. | `backend/staff/floor.py:87` |
| Invalid Content-Length. | `backend/config/request_limits.py:52` |
| Invalid invoice number. | `backend/payments/serializers.py:19` |
| Invalid signature. | `backend/tracking/views.py:79` |
| No customer order has this courier tracking number. | `backend/warehouse/views.py:837` |
| No shipment found with that tracking number. | `backend/accounts/public.py:201` |
| No shipment has this code. | `backend/warehouse/shipments.py:468` |
| Not configured: set … on the server. | `backend/tracking/integration_views.py:157` |
| Online payment is not available right now. | `backend/payments/views.py:40` |
| Only a cancelled booking can be deleted. | `backend/staff/views.py:775` |
| Only a manager can reopen an intake that was handed over. | `backend/warehouse/views.py:687` |
| Only a PDF, JPG or PNG can be uploaded. | `backend/accounts/serializers.py:546` |
| Only a warehouse manager or an admin can review sheets. | `backend/warehouse/review.py:202` |
| Only an admin can change roles. | `backend/staff/views.py:1927` |
| Only an admin can change the details of a staff account. | `backend/staff/views.py:1767` |
| Only an admin can change the invoice settings. | `backend/staff/invoice_config.py:35` |
| Only an admin can create accounts with a staff role. | `backend/staff/views.py:1554` |
| Only an admin can delete accounts. | `backend/staff/views.py:1833` |
| Only an admin can delete an invoice. | `backend/staff/invoice_editor.py:378` |
| Only an admin can delete bookings. | `backend/staff/views.py:771` |
| Only an admin can do this. | `backend/staff/permissions.py:42` |
| Only an admin can mark an order as received. | `backend/staff/views.py:945` |
| Only an admin can reset two-factor sign-in. | `backend/staff/views.py:2071` |
| Only an admin or a warehouse manager can do this. | `backend/staff/permissions.py:58` |
| Only secure links starting with https:// can be added. | `backend/bookings/models.py:488` |
| Only staff can file a document. | `backend/accounts/views.py:1159` |
| Only the office can assign sea or air freight. | `backend/warehouse/views.py:114` |
| Only the worker who started this intake, or a manager, can change it. | `backend/warehouse/views.py:96` |
| Paste the full link, for example https://www.bol.com/... | `backend/bookings/models.py:490` |
| Pick a moment in the future, or leave it empty. | `backend/integrations/staff_api.py:118` |
| Please choose a PDF, JPG or PNG file. | `backend/enquiries/serializers.py:76` |
| Please confirm your password to continue. | `backend/accounts/reauth.py:59` |
| Please type your full name to sign. | `backend/bookings/serializers.py:502` |
| read_at must be a date and time. | `backend/warehouse/serializers.py:512` |
| Say what is in the package. | `backend/prealerts/serializers.py:157` |
| Sign in with your code first. | `backend/accounts/twofactor_views.py:114` |
| Start the setup first. | `backend/accounts/twofactor_views.py:92` |
| Superuser accounts are managed in the Django admin. | `backend/staff/views.py:1837` |
| That code does not work. Check it, or ask an admin for a new one. | `backend/accounts/views.py:550` |
| That does not look like an IBAN (e.g. NL00BANK0123456789). | `backend/staff/invoice_config.py:151` |
| That e-mail address or PIN is not right. | `backend/accounts/views.py:459` |
| That file is empty. | `backend/accounts/serializers.py:534` |
| That file is larger than 10 MB. | `backend/enquiries/serializers.py:68` |
| That file is larger than … MB. | `backend/accounts/serializers.py:538` |
| That file is named … but is not one. Upload the original PDF, JPG or PNG. | `backend/accounts/serializers.py:557` |
| That file is not a PDF. Invoices are sent to customers as PDFs, so only a PDF can be attached to one. | `backend/invoicing/serializers.py:707` |
| That file is not a PNG, JPEG or WebP picture, whatever its name says. | `backend/blog/serializers.py:125` |
| That invoice number is already used by another invoice. | `backend/invoicing/serializers.py:421` |
| That is too much to send at once (more than … MB). Send fewer or smaller files. | `backend/config/request_limits.py:57` |
| That shipment was not found. | `backend/feedback/views.py:128` |
| That worker has no PIN to reset. | `backend/staff/floor.py:250` |
| The AI could not write a draft just now. | `backend/staff/views.py:309` |
| The assistant could not answer just now. | `backend/assistant/views.py:124` |
| The assistant is not available. | `backend/assistant/views.py:106` |
| The code could not be e-mailed. Try again in a moment. | `backend/staff/views.py:2091` |
| The label could not be read by AI just now. | `backend/warehouse/views.py:270` |
| The request must say how large it is. | `backend/config/request_limits.py:46` |
| The screenshot could not be read just now. Please fill in the form yourself. | `backend/prealerts/views.py:201` |
| The screenshot sent with the booking cannot be removed. | `backend/bookings/views.py:298` |
| The terms and conditions have to be accepted to place a booking. | `backend/bookings/serializers.py:494` |
| The value cannot be negative. | `backend/bookings/serializers.py:507` |
| These goods are already under a customer. Ask a manager to change it. | `backend/warehouse/customers.py:332` |
| This account can only be changed in Django's admin. | `backend/staff/views.py:1761` |
| This account has already been erased. | `backend/staff/views.py:1839` |
| This account has been erased. | `backend/staff/views.py:1747` |
| This API key does not have the scope this route needs. | `backend/integrations/permissions.py:14` |
| This area is for drivers and office accounts only. | `backend/staff/permissions.py:85` |
| This area is for staff accounts only. | `backend/staff/permissions.py:27` |
| This area is for warehouse and office accounts only. | `backend/staff/permissions.py:107` |
| This booking has been shipped or cancelled; documents can no longer be changed. | `backend/bookings/views.py:268` |
| This carrier's API calls are not built yet. | `backend/tracking/integration_views.py:154` |
| This device has been revoked; it cannot be given access. | `backend/staff/floor.py:177` |
| This intake is archived. A manager has to bring it back first. | `backend/warehouse/views.py:103` |
| This intake is not empty, so it cannot be deleted. Archive it instead. | `backend/warehouse/intake_numbers.py:217` |
| This intake sheet has been released and can no longer be changed. | `backend/warehouse/views.py:84` |
| This invoice can no longer be changed. | `backend/staff/invoice_editor.py:94` |
| This invoice is not in a state where that is allowed. | `backend/staff/views.py:1011` |
| This is for warehouse workers. | `backend/accounts/views.py:488` |
| This is not a valid link. | `backend/bookings/models.py:486` |
| This package cannot be changed in its current state. | `backend/warehouse/operations.py:160` |
| This parcel is already at our warehouse; contact us to change it. | `backend/prealerts/views.py:222` |
| This part of the warehouse app is not available here: it is switched off, or this device is not allowed in the location where this work is done. | `backend/warehouse/access.py:74` |
| This shipment can no longer be changed. | `backend/accounts/views.py:72` |
| This shipment cannot be marked delivered. | `backend/accounts/driver.py:34` |
| This source is switched by its server settings, not here. | `backend/tracking/integration_views.py:113` |
| To set your PIN, sign in with a code an admin e-mailed you. | `backend/accounts/views.py:579` |
| Too many failed attempts for this account. Try again later. | `backend/accounts/views.py:1251` |
| Too many failed sign-ins for this account. Try again later. | `backend/accounts/views.py:194` |
| Too many wrong codes. Wait 15 minutes and try again. | `backend/accounts/views.py:1264` |
| Too many wrong PINs on this device. Wait a few minutes. | `backend/accounts/views.py:399` |
| Two-factor is already turned on. Lost your phone? Use a recovery code, or ask an admin to reset it. | `backend/accounts/twofactor_views.py:78` |
| Two-factor is not turned on. | `backend/accounts/twofactor_views.py:130` |
| Two-factor sign-in is required for your account, so it cannot be turned off. | `backend/accounts/twofactor_views.py:126` |
| Unable to log in with the credentials provided. | `backend/accounts/serializers.py:208` |
| Unknown field(s): …. | `backend/warehouse/serializers.py:474` |
| Unknown section: …. | `backend/staff/floor.py:95` |
| Unknown section: …. | `backend/warehouse/access.py:92` |
| Use only letters, digits and dashes. | `backend/invoicing/serializers.py:413` |
| Use Sign out on your own account instead. | `backend/staff/views.py:2049` |
| Warehouse operations need a warehouse or office account. | `backend/warehouse/operations.py:188` |
| Warehouse workers cannot set a package to …. That step belongs to the office. | `backend/warehouse/operations.py:282` |
| We are receiving an unusual number of requests right now. Please try again in a little while. | `backend/config/abuse.py:51` |
| We could not find an open invoice with that number. | `backend/payments/views.py:36` |
| You cannot change your own role. | `backend/staff/views.py:1929` |
| You cannot delete your own account from here. | `backend/staff/views.py:1835` |
| You cannot reset your own two-factor sign-in from here. | `backend/staff/views.py:2073` |
| You cannot switch your own account off. | `backend/staff/views.py:2000` |
| You have already reviewed this shipment. Thank you! | `backend/feedback/views.py:145` |
| Your current password is not correct. | `backend/accounts/serializers.py:238` |
| Your message is too long. | `backend/enquiries/serializers.py:38` |
| Your message must be at least 10 characters. | `backend/enquiries/serializers.py:32` |
| Your password is not right. | `backend/accounts/twofactor_views.py:134` |
| … is empty. | `backend/bookings/serializers.py:64` |
| … is larger than … MB. | `backend/bookings/serializers.py:68` |
| … is named … but is not one. | `backend/bookings/serializers.py:84` |
| …: only a PNG, JPG, WebP or PDF can be added. | `backend/bookings/serializers.py:73` |

## Appendix B: every warning and error the backend logs

Generated from every `logger.error/exception/warning` call in the backend.
`ERROR+traceback` lines come with a stack trace in the log.

| Level | Log message | Written by |
|---|---|---|
| ERROR | DJANGO_ADMIN_ALLOWED_IPS has an entry that is not an IP address: %r | `backend/config/admin_access.py:37` |
| ERROR | Browser error: … (…) | `backend/ops/views.py:138` |
| ERROR | STRIPE_WEBHOOK_SECRET is not set; rejecting webhook. | `backend/payments/views.py:104` |
| ERROR | Payment for … does not match the invoice; not marking paid. | `backend/payments/views.py:151` |
| ERROR | STRIPE_SECRET_KEY is not set; cannot create a checkout. | `backend/payments/views.py:59` |
| ERROR | Courier tracking via … stopped: … | `backend/tracking/sync.py:318` |
| ERROR | Could not give intake sheet … a number after … tries | `backend/warehouse/intake_numbers.py:100` |
| ERROR+traceback | Could not record a … event for package …. The thing it describes still happened; only the record of it is missing. | `backend/accounts/events.py:49` |
| ERROR+traceback | The chat assistant failed | `backend/assistant/views.py:122` |
| ERROR+traceback | Booking … was saved but the office e-mail could not be queued. | `backend/bookings/views.py:66` |
| ERROR+traceback | Readiness check failed: database | `backend/config/health.py:49` |
| ERROR+traceback | Readiness check failed: cache | `backend/config/health.py:56` |
| ERROR+traceback | Document job … could not be queued. | `backend/docreview/pipeline.py:127` |
| ERROR+traceback | Reply … to contact message … could not be e-mailed. | `backend/enquiries/replies.py:108` |
| ERROR+traceback | Reply … to quote request … could not be e-mailed. | `backend/enquiries/replies.py:159` |
| ERROR+traceback | Sorting contact message … failed | `backend/enquiries/sorting.py:106` |
| ERROR+traceback | Feedback … was saved but its e-mail could not be queued. | `backend/feedback/views.py:47` |
| ERROR+traceback | Could not queue a webhook for a … event on package …. | `backend/integrations/webhooks.py:124` |
| ERROR+traceback | Invoice … was approved but its render could not be queued. It is still APPROVED and can be re-queued. | `backend/invoicing/models.py:534` |
| ERROR+traceback | Could not record a sign-in attempt. | `backend/loginactivity/recorder.py:108` |
| ERROR+traceback | Could not check the IP block list; treating the address as not blocked. | `backend/loginactivity/security.py:102` |
| ERROR+traceback | Notification … was created but its e-mail could not be queued. | `backend/notifications/services.py:42` |
| ERROR+traceback | Could not e-mail the admins about the failed backup. | `backend/ops/backup.py:259` |
| ERROR+traceback | Database backup failed. | `backend/ops/backup.py:282` |
| ERROR+traceback | Stripe refused to create a checkout for … | `backend/payments/views.py:92` |
| ERROR+traceback | Reading a pre-alert screenshot failed | `backend/prealerts/views.py:199` |
| ERROR+traceback | The customs check's AI notes failed for package … | `backend/staff/customs_check.py:305` |
| ERROR+traceback | Writing the daily summary's highlights failed | `backend/staff/daily_summary.py:195` |
| ERROR+traceback | Could not e-mail a sign-in code to user …. | `backend/staff/views.py:2159` |
| ERROR+traceback | Drafting a reply to quote request … failed | `backend/staff/views.py:307` |
| ERROR+traceback | Drafting a reply to contact message … failed | `backend/staff/views.py:437` |
| ERROR+traceback | Could not notify the customer about the missing … of order …. | `backend/staff/views.py:930` |
| ERROR+traceback | Could not notify the customer about received … …. | `backend/staff/views.py:967` |
| ERROR+traceback | Could not note the sync on integration …. | `backend/tracking/sync.py:204` |
| ERROR+traceback | Could not close the courier tracking of package …. | `backend/tracking/sync.py:474` |
| ERROR+traceback | Could not notify about courier shipment …. | `backend/tracking/sync.py:503` |
| ERROR+traceback | Immediate tracking sync failed for shipment …. | `backend/tracking/sync.py:91` |
| ERROR+traceback | Damage report … was saved but its e-mail could not be queued. | `backend/warehouse/operations.py:685` |
| ERROR+traceback | Intake sheet … was released but its e-mail could not be queued. The handover stands; only the mail is missing. | `backend/warehouse/services.py:46` |
| ERROR+traceback | Reading a label with AI failed | `backend/warehouse/views.py:268` |
| WARNING | Warehouse PIN for user … locked after … wrong tries on device …. | `backend/accounts/floor.py:498` |
| WARNING | Warehouse PIN for user … locked after … wrong tries in … days. | `backend/accounts/floor.py:522` |
| WARNING | Sign-in code for user … used up its … attempts without a match. | `backend/accounts/signin_codes.py:227` |
| WARNING | Two-factor policy changed from … to … by user …. | `backend/accounts/twofactor.py:469` |
| WARNING | Booking … came in, but nobody is set to be told. Set DJANGO_BOOKING_NOTIFY_EMAILS. | `backend/bookings/tasks.py:41` |
| WARNING | SENTRY_DSN is set but sentry-sdk is not installed; error reporting is off. | `backend/config/settings.py:1144` |
| WARNING | Feedback … came in, but nobody is set to be told (DJANGO_FEEDBACK_NOTIFY_EMAILS). | `backend/feedback/tasks.py:83` |
| WARNING | Webhook … to … failed for good: … | `backend/integrations/tasks.py:67` |
| WARNING | Invoice …: could not read the size of …. | `backend/invoicing/models.py:624` |
| WARNING | Geolocation lookup failed (…). | `backend/loginactivity/geo.py:155` |
| WARNING | LOGIN_GEO_PROVIDER is 'maxmind' but the geoip2 package is not installed. | `backend/loginactivity/geo.py:98` |
| WARNING | Could not queue the place lookup for sign-in …. | `backend/loginactivity/recorder.py:123` |
| WARNING | Could not send a check-in to Sentry. | `backend/ops/monitoring.py:49` |
| WARNING | Staff user … changed the e-mail address of user …. | `backend/staff/views.py:1804` |
| WARNING | Admin … changed the role of user … from … to …. | `backend/staff/views.py:1962` |
| WARNING | User … signed user … out everywhere. | `backend/staff/views.py:2057` |
| WARNING | Courier tracking call to … refused: … | `backend/tracking/sync.py:321` |
| WARNING | Rejected a 17TRACK webhook with a missing or wrong signature. | `backend/tracking/views.py:78` |
| WARNING | Damage report … has nobody in the office to tell. Check that office accounts have e-mail addresses and warehouse e-mails turned on. | `backend/warehouse/tasks.py:177` |
| WARNING | Photo … of damage report … is missing. | `backend/warehouse/tasks.py:205` |
| WARNING | Intake sheet … is not released; nothing was sent. | `backend/warehouse/tasks.py:77` |
| WARNING | Intake sheet … was released with nobody to tell. Check that staff accounts have work addresses and notify_warehouse set. | `backend/warehouse/tasks.py:86` |

## Appendix C: startup errors and system-check warnings

### Errors that stop the backend from starting (`ImproperlyConfigured`)

| Message | Fix |
|---|---|
| `DJANGO_SECRET_KEY must be set when DEBUG is off. Generate one with: python -c "from django.core.management.utils import get_random_secret_key; print(get_random_secret_key())"` | Set the variable (encrypted) on the `api` component and on every job/worker. |
| `No database is configured. Set DATABASE_URL (or the POSTGRES_* variables) when DJANGO_DEBUG is off.` | Set `DATABASE_URL`. |
| `DATABASE_URL must be a PostgreSQL URL, not '…'.` | Use a `postgres://` URL. |
| `AWS_STORAGE_BUCKET_NAME is set but django-storages is not installed. Add it with: pip install -r requirements-prod.txt` | Build with `backend/Dockerfile`. |

### System-check warnings (`config/checks.py`)

Shown by `python manage.py check` and in the deploy log on every start.

| ID | Warning (from the code) | Fix (the code's own hint) |
|---|---|---|
| `plsm.W001` | DJANGO_NUM_PROXIES is not set, so every per-address rate limit (login, signup, password reset, the public forms) reads the client address from the whole X-Forwarded-For header, which the client controls. A client that changes it on every request is never throttled. The site-wide ceilings in config/abuse.py still apply. | Sign in as an admin and open `/api/staff/request-origin/` both through the site and directly on the backend's own domain, then set `DJANGO_NUM_PROXIES` to the number of proxies that appended to X-Forwarded-For. On DigitalOcean: `DJANGO_CLIENT_IP_HEADER=Do-Connecting-Ip` and `DJANGO_NUM_PROXIES=1`. |
| `plsm.W002` | DJANGO_ADMIN_ALLOWED_IPS is set but DJANGO_NUM_PROXIES is not, so the real visitor address cannot be known and /admin/ is refused to everybody. | Set `DJANGO_NUM_PROXIES`, or clear `DJANGO_ADMIN_ALLOWED_IPS`. |
| `plsm.W003` | DJANGO_TWO_FACTOR_FORCE_DISABLED is set, but DEBUG is off, so it is IGNORED: two-factor follows the Security page as normal. | Remove the variable in production. |
| `plsm.W004` | DJANGO_TWO_FACTOR_ENCRYPTION_KEYS is not set, so authenticator secrets are encrypted with a key derived from DJANGO_SECRET_KEY. Changing the secret key would then make every authenticator unreadable. | Set it to the output of `python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"` and keep it with your other secrets. |
| `plsm.W005` | DJANGO_TWO_FACTOR_MINIMUM_MODE='…' is not a mode, so no minimum applies. | Use one of `disabled`, `optional`, `required_admins`, `required_all`. |
| `plsm.W006` | Uploaded files (package and damage photos, invoice PDFs, documents) are saved on this container's own disk, which is replaced on every deploy. They are gone after the next deploy, while the database still lists them. | Set `AWS_STORAGE_BUCKET_NAME` and the `AWS_*` variables for a private S3-compatible bucket ([§13.1](#131-files-disappeared-after-a-deploy)). |
| `plsm.W007` | DJANGO_TWO_FACTOR_MINIMUM_MODE is not at least "required_admins", so the Security page can turn two-factor off for administrators. | Set `DJANGO_TWO_FACTOR_MINIMUM_MODE=required_admins`. |

Also logged (not a check): `DJANGO_ADMIN_ALLOWED_IPS has an entry that is not an IP address: '…'` (`config/admin_access.py`) — fix the list.
