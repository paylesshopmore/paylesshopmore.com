# Maintenance

What to do regularly so problems are caught before customers notice, how to
keep dependencies and the database healthy, the known limitations of the
current system, and recommended improvements. When something has already
gone wrong: [TROUBLESHOOTING.md](TROUBLESHOOTING.md).

**Contents**

1. [Routine checklist](#1-routine-checklist)
2. [Dependency updates](#2-dependency-updates)
3. [Database maintenance](#3-database-maintenance)
4. [Performance monitoring](#4-performance-monitoring)
5. [Backup procedures](#5-backup-procedures)
6. [Known limitations](#6-known-limitations)
7. [Future improvements](#7-future-improvements)
8. [Risk register](#8-risk-register)

---

## 1. Routine checklist

### Daily (5 minutes)

| Check | Where | Healthy |
|---|---|---|
| Last night's backup | Dashboard → System | Newest backup **OK**, with a size, from today 03:00 UTC |
| Errors | Sentry, or DigitalOcean Runtime Logs filtered on `ERROR` | Nothing new |
| Smoke test | GitHub → Actions → Smoke (runs 06:20 and 18:20 UTC) | Green |
| Stuck invoices | `python manage.py rerender_invoices --dry-run` 🟢 | Nothing listed |
| Review queues | Dashboard → Document review, Warehouse manager → review, Messages (urgent first) | Not growing |

### Weekly

| Check | Where |
|---|---|
| Dependabot pull requests (Mondays) | GitHub → Pull requests — merge when CI is green; read release notes for majors |
| Failed webhook deliveries | Dashboard → Integrations → Deliveries |
| Courier tracking errors | Admin → Tracking sync logs (`ok = false`), shipments with high `sync_failures` |
| Suspicious sign-ins | Dashboard → Login activity → Suspicious |
| Disk/bucket usage | DigitalOcean → Spaces; database size |

### Monthly

| Check | How |
|---|---|
| Test a **restore** of a backup into a scratch database | [BACKUPS.md §3](BACKUPS.md) |
| Review staff accounts and roles; switch off leavers | Dashboard → Workers / Customers |
| Review API keys (unused, never-expiring) | Dashboard → Integrations |
| `python manage.py check --deploy` and the deploy log for `plsm.W…` | Console |
| `npm audit` / `pip list --outdated` locally | — |
| Database: slow queries, size, connections | DigitalOcean database **Insights** |

### Yearly

- Renew/rotate provider keys you rotate on a schedule (Stripe restricted keys, bucket keys).
- Review the DigitalOcean plan sizes and database tier.
- Review the risk register (§8) and this documentation.

## 2. Dependency updates

| Ecosystem | Pinned in | Update with |
|---|---|---|
| Python | `backend/requirements*.txt` (exact versions) | Dependabot PR, or edit the pin → `pip install -r requirements-dev.txt` → `python manage.py test` |
| Node | `frontend/package.json` + `package-lock.json` | Dependabot PR, or `npm install <pkg>@<version>` → `npm run coverage && npm run build` |
| GitHub Actions | `.github/workflows/*.yml` | Dependabot |
| Docker base image | `backend/Dockerfile` (`python:3.12-slim`) | Bump deliberately; rebuild |
| PostgreSQL client | `PG_CLIENT_VERSION=18` in the Dockerfile | Must be ≥ the server version |

Rules:
- Dependabot groups updates weekly and **holds back Django and React major versions** — upgrade those by hand following the official upgrade guides, on a branch, with the full test suite and a manual test pass.
- `ruff` is pinned exactly; a new ruff can add lint failures — fix them in the same PR.
- After any backend dependency change: `python manage.py check`, full tests, deploy, smoke.
- After a frontend change: lint, coverage, build, open the site, check the warehouse scanner and OCR on a phone.

## 3. Database maintenance

| Task | How / frequency |
|---|---|
| Migrations | Applied automatically on deploy. Check `showmigrations` after a deploy if in doubt. |
| Login log cleanup | `purge_login_activity` daily (scheduled job), keeps `LOGIN_ACTIVITY_RETENTION_DAYS` (90). |
| Sessions table | Django keeps expired sessions; run `python manage.py clearsessions` 🟠 weekly (💡 add as a scheduled job). |
| Cache table | `django_cache` (when no Redis) self-culls; nothing to do. |
| Webhook deliveries / tracking sync logs / document job attempts | Grow forever. 💡 Add a periodic cleanup for rows older than e.g. 180 days. |
| Vacuum/analyze | Managed by PostgreSQL autovacuum on DigitalOcean. |
| Indexes | Models declare indexes for filtered columns; check slow queries in the database insights before adding more. |
| Data fixes | Prefer the UI (keeps audit trails). Use the shell only with a backup and a written note. |

## 4. Performance monitoring

| What | Tool |
|---|---|
| Errors and slow transactions | Sentry (`SENTRY_DSN`; `SENTRY_TRACES_SAMPLE_RATE` > 0 for performance traces) |
| CPU/memory/restarts | DigitalOcean App → Insights |
| Database load, slow queries, connections | DigitalOcean database Insights |
| Request log | Runtime Logs (gunicorn access log) |
| Query counts per list | `staff/test_query_counts.py` (fails when an N+1 sneaks in) |
| Rate-limit pressure | Many `429` in logs → review throttles ([API.md §4](API.md#4-rate-limits)) |
| Front-end size | `npm run build` output; keep pages lazy-loaded |

Capacity steps, in order: add Redis (`REDIS_URL`) → add a Celery worker →
increase `WEB_CONCURRENCY`/instance size → more instances (needs Redis and a
bucket) → production database tier / read replica.

## 5. Backup procedures

| What | How | Kept |
|---|---|---|
| Database | `backup_database` nightly at 03:00 UTC to a private bucket ([BACKUPS.md](BACKUPS.md)) | 30 days, min 7 |
| Before risky changes | `python manage.py backup_database` in the Console | Same rotation |
| Uploads | In the uploads bucket — 💡 enable bucket versioning / lifecycle rules at the provider | Provider-dependent |
| Secrets | Password manager (never only in DigitalOcean) | — |
| Code | GitHub + every developer clone | — |

Restore and disaster scenarios: [TROUBLESHOOTING.md §19](TROUBLESHOOTING.md#19-backups-restore-and-disaster-recovery).

## 6. Known limitations

| Limitation | Effect |
|---|---|
| Scheduled jobs and Celery worker are commented out in `.do/app.yaml` | No application backups, tracking polling or daily reports unless enabled in the dashboard. |
| Uploads on local disk unless a bucket is set | Files lost on every deploy (`plsm.W006`). |
| Single API instance, dev-tier database | Limited capacity and availability. |
| Tests run on SQLite, production on PostgreSQL | DB-specific bugs can reach production. |
| Online payments not linked to invoices/shipments | Manual reconciliation. |
| Inbound integration events not processed | Stored only. |
| Several carrier adapters are stubs | Use 17TRACK. |
| No e-mail verification at sign-up | Unverified addresses. |
| Only Dutch and English | Papiamentu prepared but disabled. |
| Static site cannot send security headers | CSP via `<meta>` in `index.html` only. |
| No end-to-end browser tests | Journeys verified manually. |
| Root `node_modules/` exists and was partly tracked in Git | Repository noise (`git rm -r --cached node_modules`). |
| No top-level README; `frontend/README.md` is the Vite template | New developers may miss `docs/`. |
| `backend/.env.example` lists only Stripe variables while two deployment docs say it lists all | Use [DEPLOYMENT.md §3](DEPLOYMENT.md#3-environment-variables). |
| Floor-device PIN sign-in does not check the IP block list | Minor (devices are registered). |
| Some log/audit tables grow without cleanup | Storage growth over years. |

## 7. Future improvements

Prioritised suggestions (none of these exist yet):

| Priority | Improvement | Why |
|---|---|---|
| High | Enable `database-backup` job and test a restore | Data safety |
| High | Configure the uploads bucket (`AWS_*`) | Files survive deploys |
| High | Set `DJANGO_TWO_FACTOR_ENCRYPTION_KEYS`, `DJANGO_TWO_FACTOR_MINIMUM_MODE=required_admins` | Admin account safety |
| High | Protect `main` (required CI + review) | Deploys happen on push |
| Medium | Link `PaymentInvoice` to invoices; notify on payment | Less manual work, fewer mistakes |
| Medium | PostgreSQL service in CI | Catch DB-specific bugs |
| Medium | Enable `carrier-tracking` and `daily-reports` jobs; add `clearsessions` and cleanup jobs | Operations |
| Medium | Redis + Celery worker | Faster approvals; shared rate limits |
| Medium | E-mail verification at sign-up | Account integrity |
| Medium | Raise HSTS to one year | Security |
| Low | Playwright end-to-end tests; raise coverage thresholds | Confidence |
| Low | Accessibility checks (`vitest-axe`) | Inclusiveness |
| Low | Process inbound integration events; finish carrier adapters | Automation |
| Low | Papiamentu translation | Customers on the islands |
| Low | Top-level README pointing to `docs/`; replace `frontend/README.md` | Onboarding |
| Low | Remove stale "not implemented" constants/texts in the frontend | Code hygiene |

## 8. Risk register

Carried over from the handbook ([vol-01 §16](handbook/vol-01-architecture.md)) and re-checked on 2026-11-26.

| # | Risk | Status on 2026-11-26 |
|---|---|---|
| R1 | Backup job commented out | **Open** in the committed spec — confirm in the dashboard |
| R2 | Uploads lost without bucket | **Open** unless `AWS_STORAGE_BUCKET_NAME` is set in production |
| R3 | Database `production: false` | **Open** |
| R4 | Tracking and report jobs commented out | **Open** |
| R5 | Tests on SQLite only | **Open** |
| R6 | Tests write into `backend/media/` | **Open** (`shops/tests.py` has no `MEDIA_ROOT` override) |
| R7 | HSTS 300 s | **Open** (`.do/app.yaml`) |
| R8 | Root `node_modules/` tracked | **Open** — check with `git ls-files node_modules | head` |
| R9 | Settings comments mention other hosts | Informational |
| R10 | Secrets on the developer machine | **Verify** they were never committed |
| R11 | Footer links to missing `/about-us` and `/cookies` | **Resolved**: `/about-us` exists; footer no longer links `/cookies`. `docs/WEBSITE-MAP.md` §8 is outdated. |
| R12 | Payments not linked to invoices | **New** |
| R13 | `.env.example` incomplete vs docs | **New** |
| R14 | PIN sign-in skips IP block list | **New**, low |
