# Deployment

How PayLessShopMore runs in production, how to configure it, how to update it
and how to protect its data. The original step-by-step notes are kept at the
repository root: [`../DEPLOYMENT.md`](../DEPLOYMENT.md) and
[`../DIGITALOCEAN_DEPLOYMENT.md`](../DIGITALOCEAN_DEPLOYMENT.md). When a
deploy fails, go to [TROUBLESHOOTING.md §5](TROUBLESHOOTING.md#5-the-site-will-not-start-or-a-deploy-failed).

**Contents**

1. [Production requirements](#1-production-requirements)
2. [Hosting configuration (DigitalOcean App Platform)](#2-hosting-configuration-digitalocean-app-platform)
3. [Environment variables](#3-environment-variables)
4. [Domain configuration](#4-domain-configuration)
5. [Database deployment](#5-database-deployment)
6. [Updating the application](#6-updating-the-application)
7. [Scheduled jobs](#7-scheduled-jobs)
8. [Backup and recovery](#8-backup-and-recovery)
9. [Go-live checklist](#9-go-live-checklist)
10. [Deploying somewhere else](#10-deploying-somewhere-else)

---

## 1. Production requirements

| Need | Minimum | Current (`.do/app.yaml`) |
|---|---|---|
| Web service for the API | 1 container, 1 GB RAM, Python 3.12 (Docker) | `api`: 1 × `apps-s-1vcpu-1gb`, gunicorn `WEB_CONCURRENCY=2`, timeout 60 s |
| Static hosting for the React build | Any static host/CDN with SPA fallback to `index.html` | `frontend` static site, `catchall_document: index.html` |
| **Same origin** for site and API | `/api`, `/admin`, `/static` routed to Django; everything else to the static site | DigitalOcean routes with `preserve_path_prefix: true` |
| PostgreSQL | 14+ (pg_dump client is 18) | Managed PG 17, `production: false` (dev tier) |
| HTTPS | Required (secure cookies, HSTS, camera access) | DigitalOcean certificates |
| Private S3-compatible bucket for uploads | Needed before real customers | Configure via `AWS_*` (see §3) |
| Private bucket for backups | Separate from the uploads bucket | `BACKUP_S3_*` |
| SMTP | Password resets, codes, notifications, reports | `EMAIL_*` |
| Redis *(optional)* | Shared cache/rate limits; Celery broker | Not in the committed spec |
| Celery worker *(optional)* | Only if `CELERY_BROKER_URL` is set | Commented out |
| Scheduled jobs | Backups, tracking, reports, log purge | Commented out — **enable at least `database-backup`** |

## 2. Hosting configuration (DigitalOcean App Platform)

`.do/app.yaml` describes one App (region `ams`) with:

| Component | Type | Source | Notes |
|---|---|---|---|
| `frontend` | Static site | `frontend/`, `npm run build` → `dist` | Deploys on push to `main`; route `/` |
| `api` | Web service | `backend/Dockerfile`, port 8000 | Deploys on push to `main`; routes `/api`, `/admin`, `/static` (preserve prefix); health check (initial delay 30 s, period 10 s, 6 failures) |
| `db` | Managed PostgreSQL 17 | — | `${db.DATABASE_URL}` |
| `worker` | Worker (commented out) | same image | `celery -A config worker --loglevel=info --concurrency 2 --max-tasks-per-child 100` |
| `jobs` (commented out) | Scheduled | same image | See §7 |

What the image does on start (`backend/entrypoint.sh`):

```text
==> Database target: postgres://***:***@host/db      (password hidden)
==> Running migrations                                (python manage.py migrate --noinput; exits on failure)
==> Ensuring the cache table                          (createcachetable)
==> Starting gunicorn on port 8000                    (config.wsgi:application, workers=$WEB_CONCURRENCY, timeout 60)
```

Non-secret values committed in the spec: `DJANGO_DEBUG=0`,
`DJANGO_ALLOWED_HOSTS=${APP_DOMAIN}`, `DJANGO_FRONTEND_URL=${APP_URL}`,
`DJANGO_CLIENT_IP_HEADER=Do-Connecting-Ip`, `DJANGO_NUM_PROXIES=1`,
`LOGIN_GEO_PROVIDER=none`, `DJANGO_HSTS_SECONDS=300`, `WEB_CONCURRENCY=2`.
**Secrets are added in the dashboard as encrypted variables, never in the
file.** `.do/local/` holds developer-machine copies and is git-ignored.

> **Static site headers:** a DigitalOcean static site cannot add custom
> headers, so `X-Frame-Options` and friends are only on `/api` and `/admin`
> (sent by Django). The React pages rely on the CSP in `frontend/index.html`.

## 3. Environment variables

Read by `backend/config/settings.py` (plus `.env` in development). Set them on
the `api` component **and** on any worker/job that needs them. Names only —
never put values in Git.

### 3.1 Required in production

| Variable | Default | Purpose |
|---|---|---|
| `DJANGO_DEBUG` | `False` | Must be `0`/unset in production. |
| `DJANGO_SECRET_KEY` | — (start-up error) | Signs sessions, reset tokens. Never change casually ([TROUBLESHOOTING §20.4](TROUBLESHOOTING.md#204-rotating-secrets)). |
| `DATABASE_URL` | — (start-up error) | `postgres://…`. Alternative: `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_HOST` (`localhost`), `POSTGRES_PORT` (`5432`). |
| `DJANGO_ALLOWED_HOSTS` | `localhost,127.0.0.1` in DEBUG, else empty | Hostnames served (comma-separated). |
| `DJANGO_FRONTEND_URL` | `http://localhost:5173` | Public `https://` origin; used in e-mail links and Stripe redirects, and added to CORS/CSRF trusted origins. |
| `DJANGO_TWO_FACTOR_ENCRYPTION_KEYS` | derived from `SECRET_KEY` (`plsm.W004`) | Fernet key(s), newest first. **Never lose it.** |
| `DJANGO_TWO_FACTOR_MINIMUM_MODE` | none (`plsm.W007`) | Set `required_admins`. |
| `AWS_STORAGE_BUCKET_NAME` (+ below) | local disk (`plsm.W006`) | Private uploads bucket. |
| `EMAIL_HOST`, `EMAIL_HOST_USER`, `EMAIL_HOST_PASSWORD`, `DJANGO_FROM_EMAIL` | none | Outgoing mail. |

### 3.2 Networking, proxies, cookies, HTTPS

| Variable | Default | Purpose |
|---|---|---|
| `DJANGO_CLIENT_IP_HEADER` | empty | Header with the real visitor IP (DigitalOcean: `Do-Connecting-Ip`). |
| `DJANGO_NUM_PROXIES` | unset (`plsm.W001`) | Proxies in front, for `X-Forwarded-For` (DigitalOcean: `1`). |
| `DJANGO_CORS_ORIGINS` | localhost:5173 in DEBUG | Extra allowed origins (comma-separated). |
| `DJANGO_CORS_ORIGIN_REGEX` | empty | Regex origins (e.g. preview deployments). |
| `DJANGO_CSRF_ORIGINS` | localhost:5173 in DEBUG | Extra CSRF-trusted origins. |
| `DJANGO_CROSS_SITE_COOKIES` | `False` | `SameSite=None` for a cross-origin API (downgrade; avoid). |
| `DJANGO_SESSION_COOKIE_AGE` | `1209600` (14 days) | Session length (sliding). |
| `DJANGO_HSTS_SECONDS` | `31536000` (spec sets `300`) | HSTS max-age. Raise to a year once the domain is final. |
| `DJANGO_HSTS_INCLUDE_SUBDOMAINS`, `DJANGO_HSTS_PRELOAD` | `False` | Only if every subdomain is HTTPS. |
| `DJANGO_ADMIN_ALLOWED_IPS` | empty (all) | Restrict `/admin/` by IP (needs `DJANGO_NUM_PROXIES`, `plsm.W002`). |
| `DJANGO_PUBLIC_REQUEST_MAX_BYTES` | `26214400` (25 MB) | Max anonymous upload request. |

### 3.3 Database tuning

| Variable | Default | Purpose |
|---|---|---|
| `DJANGO_CONN_MAX_AGE` | `60` | Persistent DB connection seconds. |
| `DJANGO_DB_SSL_REQUIRE` | `not DEBUG` | Require SSL for non-private hosts. |
| `DJANGO_DB_CONNECT_TIMEOUT` | `10` | Seconds. |

### 3.4 Sign-in, sessions, limits

| Variable | Default | Purpose |
|---|---|---|
| `DJANGO_LOGIN_FAILURE_LIMIT` | `10` | Failed logins per account per address per window. |
| `DJANGO_LOGIN_FAILURE_ACCOUNT_LIMIT` | `50` | Failed logins per account from all addresses. |
| `DJANGO_LOGIN_FAILURE_WINDOW` | `3600` | Window in seconds. |
| `DJANGO_RESET_MAILS_PER_ADDRESS` | `3` | Reset mails per address per hour. |
| `DJANGO_PASSWORD_RESET_TIMEOUT` | `3600` | Reset link lifetime (s). |
| `DJANGO_STAFF_IDLE_MINUTES` | `60` | Staff idle sign-out. |
| `DJANGO_REAUTH_WINDOW_MINUTES` | `10` | "Confirm it's you" window. |
| `DJANGO_TWO_FACTOR_FORCE_DISABLED` | `False` | Development only; ignored when DEBUG off (`plsm.W003`). |
| `DJANGO_SITE_LIMIT_SIGNUP` / `_CONTACT` / `_QUOTE` / `_BOOKING` / `_ASSISTANT` / `_FEEDBACK` | 100 / 200 / 200 / 200 / 2000 / 300 per hour | Site-wide ceilings (`config/abuse.py`). |
| `WAREHOUSE_CODE_MINUTES` | `15` | Sign-in code lifetime. |
| `WAREHOUSE_CODE_ON_SCREEN` | `auto` | Show codes to the admin when e-mail cannot be sent (`1`/`0`/`auto`). |
| `WAREHOUSE_SESSION_IDLE_MINUTES` | `30` | Floor session idle sign-out. |
| `TRUSTED_DEVICE_DAYS` | `30` | How long a browser stays trusted for a worker's PIN after their last password sign-in. |
| `WAREHOUSE_LOCK_MINUTES` | `10` | Idle minutes before a trusted-device warehouse session locks and asks for the PIN again. |
| `WAREHOUSE_PIN_NEEDS_TRUSTED_DEVICE` | `1` | A PIN is only accepted from a registered floor device or a browser trusted for that worker. `0` lifts this for the e-mail + PIN form only - a rollout aid for the day workers have not yet signed in once with a password. |
| `WAREHOUSE_NOTIFY_EMAIL` | `loods@paylesshopmore.com` | Mailbox told when a customer announces a parcel (pre-alert). Empty sends nothing. |
| `WAREHOUSE_DEFAULT_LOCATION` | `PAYLESSHOPMORE` | Default warehouse location code. |
| `WAREHOUSE_LOCATIONS` | `PAYLESSHOPMORE` | Allowed location codes (comma-separated). |
| `LOGIN_ACTIVITY_RETENTION_DAYS` | `90` | Login log retention (`purge_login_activity`). |
| `LOGIN_GEO_PROVIDER` | `ipwhois` (spec: `none`) | `ipwhois`, `maxmind`, `none`. |
| `LOGIN_GEO_MAXMIND_PATH` | empty | Path to a MaxMind DB (needs `geoip2`). |

### 3.5 E-mail

| Variable | Default | Purpose |
|---|---|---|
| `DJANGO_EMAIL_BACKEND` | console (DEBUG) / SMTP | Override the backend. |
| `EMAIL_HOST` / `EMAIL_PORT` / `EMAIL_USE_TLS` | — / `587` / `True` | SMTP server. |
| `EMAIL_HOST_USER` / `EMAIL_HOST_PASSWORD` | — | SMTP credentials. |
| `DJANGO_FROM_EMAIL` | `PayLesShopMore.com <app@paylesshopmore.com>` | Sender. |
| `DJANGO_REPLY_TO_EMAIL` | `info@paylesshopmore.com` | Reply-To and default office recipient. |
| `DJANGO_BOOKING_NOTIFY_EMAILS` | reply-to | New-booking recipients. |
| `DJANGO_FEEDBACK_NOTIFY_EMAILS` | reply-to | Feedback recipients. |

### 3.6 Files

| Variable | Default | Purpose |
|---|---|---|
| `AWS_STORAGE_BUCKET_NAME` | empty → local disk | Uploads bucket (private). |
| `AWS_S3_ENDPOINT_URL` | none | e.g. `https://ams3.digitaloceanspaces.com`. |
| `AWS_S3_REGION_NAME` | `auto` | e.g. `ams3`. |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | — | Bucket credentials. |
| `AWS_S3_ADDRESSING_STYLE` | `virtual` | `path` for some providers. |

### 3.7 Background work, cache, monitoring

| Variable | Default | Purpose |
|---|---|---|
| `CELERY_BROKER_URL` | empty → tasks inline | Redis URL for Celery. **Only set it if a worker runs.** |
| `REDIS_URL` | empty → DB cache (prod) | Shared cache for rate limits/lockouts. |
| `DJANGO_LOG_LEVEL` | `INFO` | Log volume. |
| `SENTRY_DSN` | empty | Error reporting. |
| `SENTRY_ENVIRONMENT` | `production` | |
| `SENTRY_RELEASE` | none | e.g. the commit SHA. |
| `SENTRY_TRACES_SAMPLE_RATE` | `0` | Performance tracing share. |
| `WEB_CONCURRENCY` | `3` (spec `2`) | gunicorn workers. |
| `PORT` | `8000` | gunicorn port. |

### 3.8 Integrations and AI

| Variable | Default | Purpose |
|---|---|---|
| `STRIPE_SECRET_KEY` | empty → checkout 503 | Stripe API key. |
| `STRIPE_WEBHOOK_SECRET` | empty → webhook 503 | Webhook signing secret. |
| `SEVENTEEN_TRACK_API_KEY` | empty → manual tracking | 17TRACK key (also verifies its webhook). |
| `TRACKING_POLL_HOURS` | `6` | Hours between polls of one shipment. |
| `TRACKING_MOCK_PROVIDER` | `False` | Fake tracking (DEBUG only). |
| `OPENAI_API_KEY` | empty → AI off | OpenAI. |
| `DOCUMENT_AI_MODEL` | `gpt-5.5` | Model for document/label reading. |
| `DOCUMENT_AI_AUTO` | on when a key exists | Read uploaded documents automatically. |
| `ASSISTANT_ENABLED` | on when a key exists | Chat assistant. |
| `ASSISTANT_AI_MODEL` | `DOCUMENT_AI_MODEL` | Model for the assistant. |
| `ASSISTANT_AI_REASONING` | `low` | Reasoning effort. |

### 3.9 Backups (on the backup job)

| Variable | Default | Purpose |
|---|---|---|
| `BACKUP_S3_BUCKET` | empty | Private backup bucket (must differ from uploads bucket). |
| `BACKUP_S3_PREFIX` | `backups/` | Key prefix. |
| `BACKUP_S3_ENDPOINT_URL`, `BACKUP_S3_REGION`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY` | fall back to `AWS_*` | Credentials. |
| `BACKUP_DIR` | `backend/backups` in DEBUG | Folder destination instead of a bucket. |
| `BACKUP_KEEP_DAYS` / `BACKUP_KEEP_MIN` | `30` / `7` | Retention. |
| `PG_DUMP_PATH` | `pg_dump` | Path to the binary. |

### 3.10 Frontend (build time)

| Variable | Default | Purpose |
|---|---|---|
| `VITE_API_BASE_URL` | `/api` | Only for a cross-origin API (not recommended). |

## 4. Domain configuration

1. DigitalOcean → App → **Settings → Domains → Add Domain**; follow the DNS instructions (CNAME, or let DigitalOcean manage the zone).
2. `DJANGO_ALLOWED_HOSTS` and `DJANGO_FRONTEND_URL` follow `${APP_DOMAIN}`/`${APP_URL}` automatically. If you serve both `www.` and the bare domain, redirect one to the other or add both.
3. The domain is also hard-coded in four files — keep them in step and run `node scripts/check-origins.mjs`:
   `frontend/scripts/routes.js` (prerender/sitemap), `frontend/src/hooks/usePageMeta.js` (`SITE_URL`), `frontend/index.html` (social tags), `.do/app.yaml`.
4. Update the Stripe webhook URL and the 17TRACK webhook URL to the new domain.
5. Once HTTPS works on the final domain, raise `DJANGO_HSTS_SECONDS` to `31536000`.
6. 💡 Set SPF, DKIM and DMARC records for the sending domain of `DJANGO_FROM_EMAIL`.

## 5. Database deployment

- Create a managed PostgreSQL cluster in Amsterdam; add the App under **Trusted Sources**; put its connection string in `DATABASE_URL` (encrypted).
- Migrations run **automatically on every start** (`entrypoint.sh`). A failing migration means the API does not start.
- First admin: Console → `python manage.py createsuperuser`.
- Consider a production-tier cluster (the spec says `production: false`) — check backups/standby/maintenance windows of the tier.
- Write migrations that are **compatible with the previous code** (add columns nullable first, remove columns in a later release) so a rollback of code still works.

## 6. Updating the application

### 6.1 Normal release

1. Work on a branch; open a PR; CI must be green ([TESTING.md §4](TESTING.md#4-what-runs-automatically)).
2. For risky releases (migrations that change data, big refactors): run `python manage.py backup_database` in the Console first 🟠.
3. Merge to `main` → DigitalOcean builds and deploys the changed component(s) automatically.
4. Watch **Activity** → deploy logs (migrations, `plsm.W…` warnings).
5. Run the **Smoke** workflow and the post-deploy checks ([TESTING.md §5.1](TESTING.md#51-after-every-deploy-10-minutes)).
6. Record the change in [CHANGELOG.md](CHANGELOG.md).

### 6.2 Changing environment variables

DigitalOcean → component → **Settings → Environment Variables** → save →
the component redeploys. Variables needed by jobs/workers must be set there
too.

### 6.3 Rollback

Activity → previous deployment → **Rollback** (code only; migrations are not
undone). Details: [TROUBLESHOOTING.md §5.3](TROUBLESHOOTING.md#53-rolling-back-a-bad-deploy).

## 7. Scheduled jobs

Defined (commented out) in `.do/app.yaml`. Uncomment, give them the same
secrets as `api`, and apply the spec (Settings → App Spec → Edit).

| Job | Cron (UTC) | Command | Purpose |
|---|---|---|---|
| `daily-reports` | `0 6 * * *` | `python manage.py send_warehouse_report --yesterday; python manage.py send_office_summary` | Morning e-mails |
| `carrier-tracking` | `15 */2 * * *` | `python manage.py sync_carrier_tracking` | Tracking safety net |
| `database-backup` | `0 3 * * *` | `python manage.py backup_database` | Nightly backup |
| `purge-login-activity` | `30 3 * * *` | `python manage.py purge_login_activity` | Delete login rows older than 90 days |

Optional (not in the spec): `python manage.py send_webhooks` every few
minutes if webhooks are used without a Celery worker.

## 8. Backup and recovery

- **Backups:** `backup_database` → `pg_dump --format=custom` → private bucket; keeps 30 days, never fewer than 7; writes a `BackupRun`; e-mails admins and reports to Sentry on failure. Setup: [BACKUPS.md](BACKUPS.md) §2.
- **Uploads** live in the uploads bucket — enable versioning/lifecycle at the provider for protection against deletion. 💡
- **Secrets** (secret key, 2FA keys, API keys) are not in any backup: keep them in a password manager.
- **Restore** and disaster scenarios: [TROUBLESHOOTING.md §19](TROUBLESHOOTING.md#19-backups-restore-and-disaster-recovery).
- **Test a restore** every few months into a scratch database.

## 9. Go-live checklist

| ✓ | Item |
|---|---|
| ☐ | `DJANGO_DEBUG` off; `DJANGO_SECRET_KEY`, `DJANGO_TWO_FACTOR_ENCRYPTION_KEYS` set and stored safely |
| ☐ | `DJANGO_TWO_FACTOR_MINIMUM_MODE=required_admins`; admins have 2FA |
| ☐ | Deploy log shows **no** `plsm.W…` warnings |
| ☐ | `python manage.py check --deploy` reviewed |
| ☐ | Uploads bucket set; `check_storage` OK |
| ☐ | SMTP works (password reset received) |
| ☐ | `database-backup` job enabled; first backup OK on System page; a restore tested |
| ☐ | Custom domain + HTTPS; `check-origins` passes; HSTS raised |
| ☐ | Stripe live keys and webhook (if payments used); test payment done |
| ☐ | 17TRACK key + webhook + `carrier-tracking` job (if tracking used) |
| ☐ | `SENTRY_DSN` set; a test error appears |
| ☐ | Smoke workflow green; `SMOKE_SITE` repository variable set |
| ☐ | Production-tier database considered |

## 10. Deploying somewhere else

Anything that can run the Docker image and serve static files works, as long
as: `/api`, `/admin`, `/static` reach the container on the **same origin** as
the site; the SPA falls back to `index.html`; HTTPS is terminated in front
(Django trusts `X-Forwarded-Proto`); `DJANGO_CLIENT_IP_HEADER` /
`DJANGO_NUM_PROXIES` match your proxy chain; and the start command is
`entrypoint.sh` (or `migrate` + `createcachetable` + gunicorn). The settings
comments also mention Railway, Neon and Supabase as portability notes.
