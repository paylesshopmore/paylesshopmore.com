# Testing

How the project is tested, how to run the tests, how to test by hand, and how
to write tests for new work. If a test or CI step is failing, also see
[TROUBLESHOOTING.md §23](TROUBLESHOOTING.md#23-tests-and-ci-failing).

**Contents**

1. [What exists](#1-what-exists)
2. [Running the backend tests](#2-running-the-backend-tests)
3. [Running the frontend tests](#3-running-the-frontend-tests)
4. [What runs automatically](#4-what-runs-automatically)
5. [Manual testing](#5-manual-testing)
6. [Testing guidelines for new features](#6-testing-guidelines-for-new-features)
7. [Gaps and recommendations](#7-gaps-and-recommendations)

---

## 1. What exists

### Backend (Django)

**1,818 test methods in 74 files** (`backend/<app>/tests.py` and
`backend/<app>/test_*.py`), counted on 2026-11-26.

| App | Tests | App | Tests |
|---|---|---|---|
| accounts | 496 | integrations | 29 |
| warehouse | 369 | config | 28 |
| invoicing | 234 | enquiries | 26 |
| staff | 167 | shops | 26 |
| bookings | 144 | docreview | 25 |
| tracking | 78 | feedback | 18 |
| loginactivity | 76 | assistant | 16 |
| prealerts | 41 | ops | 14 |
| | | notifications | 11 |
| | | blog | 10 |
| | | payments | 10 |

Test base classes used: `ThrottleFreeAPITestCase` (74 classes — the project
default for API tests), `APITestCase` (21), `TestCase` (21),
`SimpleTestCase` (10), `TransactionTestCase` (1).

Notable suites (read these to learn the rules):

| File | Guards |
|---|---|
| `config/test_access_matrix.py` | Who may call which endpoint — the permission matrix across roles. |
| `accounts/test_shipment_lock.py` | The shipment lock tiers and status transitions. |
| `accounts/test_security.py`, `test_twofactor.py`, `test_reauth.py`, `test_signin_codes.py`, `test_floor.py` | Sign-in, lockouts, 2FA, re-auth, codes, PINs. |
| `invoicing/tests.py`, `test_invoice_editor.py`, `test_calculation.py` (+ `fixtures/calculation_cases.json`) | Invoice state machine, editor, money arithmetic. |
| `staff/test_dashboard_contract.py` | The JSON shape the dashboard depends on. |
| `staff/test_query_counts.py` | Number of SQL queries per list (performance regressions). |
| `warehouse/test_operations.py`, `test_receipts.py`, `test_intake_numbers.py` | Floor rules, product receipts, intake numbering. |
| `payments/tests.py` | Amount comes from the DB; signed webhook only; paid once. |
| `config/test_checks.py` | The `plsm.W…` system checks. |

External services are never called in tests: Stripe, OpenAI and 17TRACK are
replaced with `unittest.mock.patch`, and settings with `override_settings`
(231 uses).

### Frontend (React)

**130 test files** (`*.test.js` / `*.test.jsx`) next to the code they test,
run by **Vitest** in a **jsdom** browser simulation with **Testing Library**.
Setup: `frontend/src/test/setup.js`; helpers: `frontend/src/test/utils.jsx`.
Coverage thresholds (CI fails below): statements 34 %, lines 34 %,
functions 46 %, branches 69 % (`frontend/vite.config.js`).

Covered areas include: API client and modules, auth context and guards,
calculator and volume-weight maths, invoice maths and editor, i18n key
completeness (`dashboardPageKeys.test.js`, `*Translations.test.js`),
prerender/SEO routes (`test/prerender.test.js`, `test/seo-routes.test.js`),
OCR label fields, Code 128 labels, measurement station config, and most
pages (Booking, Login, Profile, Dashboard pages, Warehouse pages).

## 2. Running the backend tests

From `backend/` with the virtualenv active. Tests use a throw-away test
database (SQLite by default) — your data is never touched.

```bash
python manage.py test                              # everything (~1,800 tests)
python manage.py test accounts                     # one app
python manage.py test accounts.test_twofactor      # one file
python manage.py test accounts.test_twofactor.SomeTestClass             # one class
python manage.py test accounts.test_twofactor.SomeTestClass.test_name   # one test
python manage.py test --parallel                   # faster on multi-core machines
python manage.py test --keepdb                     # reuse the test DB between runs
python manage.py test --verbosity 2                # list every test (what CI does)
```

Against PostgreSQL (recommended before merging migrations or DB-specific
code): `docker compose up -d` in `backend/`, set `DATABASE_URL` to the local
Postgres in `.env`, install `psycopg[binary]`, then run the same commands.

What `TESTING` changes (`config/settings.py`, active when `test` is in the
command): fast MD5 password hashing, quieter `django.request`/`celery` logs,
site-wide abuse ceilings effectively disabled, login geolocation off.

Lint (also in CI): `ruff check .` (config: `backend/ruff.toml`).

## 3. Running the frontend tests

From `frontend/`:

```bash
npm test                 # watch mode while you work
npm run test:run         # once
npm run coverage         # once, with coverage report (what CI runs); HTML in frontend/coverage/
npx vitest run src/pages/Login          # only tests under a folder
npx vitest run -t "shows an error"      # only tests whose name matches
npm run lint             # ESLint
```

## 4. What runs automatically

| When | What | Where |
|---|---|---|
| `git push` (after `git config core.hooksPath .githooks`) | Only the parts relevant to what changed: Django suite if `backend/` changed, ESLint + Vitest if `frontend/` changed, origins check if a domain file changed | `.githooks/pre-push` |
| Every push / PR (GitHub) | **Django:** ruff, `check`, `check --deploy` (informational), missing-migrations check, full test suite. **React:** `npm ci`, `npm audit --audit-level=high`, lint, image check, tests with coverage, build. **Origins:** `scripts/check-origins.mjs` | `.github/workflows/ci.yml` |
| 06:20 and 18:20 UTC daily, or manually | Smoke test of the live site (GET only) | `.github/workflows/smoke.yml`, `scripts/smoke.mjs` |
| Mondays | Dependabot PRs for pip, npm, GitHub Actions (Django/React majors held back) | `.github/dependabot.yml` |

CI does **not** deploy. DigitalOcean deploys `main` on push independently —
so a red CI does not stop a deploy. Keep `main` green.

## 5. Manual testing

Run these after a deploy, after upgrading dependencies, or when changing the
area. Use a test account and Stripe **test** keys. Each row: steps →
expected result.

### 5.1 After every deploy (10 minutes)

| # | Steps | Expected |
|---|---|---|
| 1 | Open `/api/health/` and `/api/ready/` | `{"status":"ok"}`; ready `200` with database/cache `ok` |
| 2 | Run the **Smoke** workflow from GitHub Actions | All checks green |
| 3 | Open `/` in a private window; switch NL ↔ EN | Page loads; texts change language |
| 4 | Open a deep link directly, e.g. `/destinations/curacao`, and refresh | Page loads (no 404) |
| 5 | Sign in as a test customer | Lands on profile; shipments listed |
| 6 | Sign in as staff, open Dashboard → Overview and System | Counters load; System shows backups/e-mail status |
| 7 | Submit the contact form | Success message; message appears in Dashboard → Messages |
| 8 | Dashboard → System, or Console `python manage.py check_storage` | Storage OK (bucket in use) |

### 5.2 Customer journey

| Steps | Expected |
|---|---|
| Sign up with a new e-mail and a 12+ character password | Account created and signed in; customer number assigned |
| Sign up again with the same e-mail in different case | "An account with this e-mail address already exists." |
| Forgot password → open the link from the e-mail within 1 hour → set a new password | Can sign in with the new password; old link no longer works |
| Fill in the booking form with one shop, two products (https links), a screenshot | Booking appears in "My bookings" and in Dashboard → Bookings; office e-mail sent |
| Create a pre-alert with a courier and tracking number | Listed in profile; visible in Dashboard → Pre-alerts |
| Delete the account (Profile → settings) | Signed out; account gone, or anonymised if it had shipments |

### 5.3 Office

| Steps | Expected |
|---|---|
| Bookings → open → send to warehouse | Shipment created; visible to the customer under "My shipments" |
| Packages → set status paid → create invoice → submit → approve (as another reviewer) | Invoice goes draft → pending_review → approved → sent; PDF downloadable; customer notified |
| Try editing a shipment that is *in transit* | 409 "This shipment has already been sent…" |
| Customers → change a role (admin) | "Confirm it's you" dialog appears if the password was not typed in the last 10 minutes |
| Website → turn maintenance on; open `/` in a private window; turn it off | Public site shows "We will be back soon"; dashboard keeps working |

### 5.4 Warehouse

| Steps | Expected |
|---|---|
| Workers → send a sign-in code to a warehouse worker; sign in with it at `/warehouse/login` | Signed in; asked to set a PIN |
| Enter a wrong PIN 5 times | PIN locked; manager can reset/issue |
| Scan a package barcode | Package page opens |
| Set stage *received → measured* as a worker; try *packed* | First allowed; second refused ("…That step belongs to the office.") |
| Create an intake sheet, add a photo, release it | Handover e-mail to staff; sheet read-only; manager can review |
| Leave the device idle 30 minutes | Worker signed out |

### 5.5 Payments (Stripe test mode)

| Steps | Expected |
|---|---|
| `python manage.py create_test_invoices` (dev) or create a `PaymentInvoice` in admin | Open invoice exists |
| `/pay` → enter the number → pay with Stripe test card `4242 4242 4242 4242` | Redirect to Stripe, then `/pay/success` |
| Check the row in admin | Status **paid**, `paid_at` and Stripe session id set (only after the webhook arrived) |
| Enter the same number again | "We could not find an open invoice with that number." |

### 5.6 Security spot checks

| Steps | Expected |
|---|---|
| As a customer, call `GET /api/staff/overview/` | 403 "This area is for staff accounts only." |
| As a customer, open `/api/packages/<id of another customer's shipment>/` | 404 |
| 11 wrong passwords for one account from one browser | 429 lockout |
| Turn 2FA to *required for administrators*; sign in as admin | Redirected to set up / enter the code |

## 6. Testing guidelines for new features

1. **Every bug fix starts with a failing test** that reproduces it.
2. **Backend API tests** extend `config.testing.ThrottleFreeAPITestCase` (no flaky 429s between tests). Use `config.testing.ReauthenticatedAPIClient` when testing sensitive admin actions.
3. **Test the permission matrix** for new endpoints: anonymous, customer, warehouse, manager, office, admin — add the route to `config/test_access_matrix.py` if it follows its pattern.
4. **Test refusals as well as success**: locked shipments (409), wrong role (403), invalid input (400), other customer's object (404).
5. **Never call external services** in tests: `mock.patch` Stripe/OpenAI/17TRACK/HTTP; use `override_settings` for keys.
6. **Files:** use `override_settings(MEDIA_ROOT=<temp dir>)` so tests do not write into `backend/media/` (several suites already do; `shops/tests.py` does not — see §7).
7. **Money and measurements:** add cases to `invoicing/fixtures/calculation_cases.json`; when you change a formula, change the frontend copy (`invoiceMath.js`, `volumeWeight.js`) and its test too.
8. **Lists:** if you add a list endpoint used by the dashboard, add a query-count assertion like `staff/test_query_counts.py`.
9. **Frontend:** test behaviour through the UI (Testing Library queries by role/label/text), mock `src/api/*` modules rather than `fetch`, and add translation keys in **both** languages (the i18n tests fail otherwise).
10. **Migrations:** run `makemigrations --check` and, for constraint/data migrations, the suite on PostgreSQL.

## 7. Gaps and recommendations

| | Finding | Recommendation |
|---|---|---|
| ⚠️ | CI tests run on **SQLite**; production is **PostgreSQL**. | 💡 Add a Postgres service to `ci.yml` (at least nightly). |
| ⚠️ | `shops/tests.py` and `warehouse/tests.py` do not override `MEDIA_ROOT`, so test runs can leave files in `backend/media/` (handbook risk R6). | 💡 Set a temporary `MEDIA_ROOT` under `TESTING` in `settings.py`, or per suite. |
| ⚠️ | No end-to-end browser tests (a real browser driving frontend + backend together). | 💡 Add a small Playwright suite for the journeys in §5 (sign-in, booking, invoice approval, warehouse scan). |
| ⚠️ | Frontend coverage thresholds are low (34 % statements). | 💡 Raise them gradually as tests are added. |
| ⚠️ | No load/performance tests. | 💡 A simple k6/Locust script against staging for the dashboard lists and the scanner endpoints. |
| ⚠️ | No automated accessibility checks. | 💡 `vitest-axe` in component tests. |
| ⚠️ | CI being red does not block DigitalOcean's deploy-on-push. | 💡 Protect `main` with required status checks, or deploy from a branch CI updates. |
