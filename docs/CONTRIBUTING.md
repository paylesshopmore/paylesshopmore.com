# Developer Guide (Contributing)

How to make changes the way this codebase already does them. Read
[ARCHITECTURE.md](ARCHITECTURE.md) first. If something you changed breaks,
[TROUBLESHOOTING.md §24](TROUBLESHOOTING.md#24-debugging-procedures-step-by-step)
has the debugging procedure.

**Contents**

1. [Workflow summary](#1-workflow-summary)
2. [How to add a new page](#2-how-to-add-a-new-page)
3. [How to add a new component](#3-how-to-add-a-new-component)
4. [How to create a new API endpoint](#4-how-to-create-a-new-api-endpoint)
5. [How to modify the database](#5-how-to-modify-the-database)
6. [How to add a new feature (checklist)](#6-how-to-add-a-new-feature-checklist)
7. [Coding conventions](#7-coding-conventions)
8. [Git workflow](#8-git-workflow)
9. [Keeping the docs true](#9-keeping-the-docs-true)

---

## 1. Workflow summary

```bash
git switch -c feature/short-name          # branch from main
# … code + tests …
cd backend  && ruff check . && python manage.py test <app>
cd frontend && npm run lint && npm run test:run
git commit -m "Short imperative summary"
git push -u origin feature/short-name      # pre-push hook runs the relevant checks
# open a pull request → CI green → review → merge → DigitalOcean deploys main
```

## 2. How to add a new page

Example: a public page `/shipping-rules`.

1. **Create the page folder** `frontend/src/pages/ShippingRules/`:

   ```jsx
   // frontend/src/pages/ShippingRules/ShippingRules.jsx
   import { useLanguage } from '../../i18n/useLanguage';   // gives t()
   import { usePageMeta } from '../../hooks/usePageMeta';  // <title>, description, canonical
   import styles from './ShippingRules.module.css';         // scoped styles

   export default function ShippingRules() {
     const { t } = useLanguage();
     // Title and description for the browser tab and search engines.
     usePageMeta(t('shippingRules.title'), t('shippingRules.summary'), '/shipping-rules');

     return (
       <main className={styles.page}>
         <h1>{t('shippingRules.title')}</h1>
         <p>{t('shippingRules.intro')}</p>
       </main>
     );
   }
   ```

2. **Add the text** in **both** languages in `frontend/src/i18n/translations.js` (`nl` and `en`) — or a per-page file in `src/i18n/pages/`. The i18n tests fail if a key is missing in one language.
3. **Register the route** in `frontend/src/App.jsx`, lazy-loaded like the others:
   ```jsx
   const ShippingRules = lazy(() => import('./pages/ShippingRules/ShippingRules'));
   // inside <Routes>:
   <Route path="/shipping-rules" element={<ShippingRules />} />
   ```
   Private page? Wrap the element in `RequireAuth` / `RequireStaff` / `RequireWarehouse` / `RequireDriver` — and remember the **API must enforce access too**.
   Dashboard page? Add it as a child route under `/dashboard` and a link in `GROUPS` in `pages/Dashboard/DashboardLayout.jsx` (set `adminOnly` if needed; check `managerAccess.js` for manager visibility).
4. **SEO (public pages only):** add it to `frontend/scripts/routes.js` so it is prerendered and in the sitemap. Then `node scripts/check-origins.mjs`.
5. **Navigation:** add to `NAV_LINKS` in `components/Header/Header.jsx` and/or the footer lists in `components/Footer/Footer.jsx` if it should be linked.
6. **Test:** `ShippingRules.test.jsx` next to it (render with the helpers in `src/test/utils.jsx`, assert visible text).
7. **Docs:** add a row to [WEBSITE-MAP.md](WEBSITE-MAP.md) and [FRONTEND.md §3](FRONTEND.md#3-routing-and-navigation).

## 3. How to add a new component

1. Folder `frontend/src/components/<Name>/` with `<Name>.jsx`, `<Name>.module.css`, `<Name>.test.jsx`.
2. A component receives data through props and calls APIs only through `src/api/*` functions (never `fetch` directly).
3. Show the three states for anything loaded: `<Loading />`, `<ConnectionError onRetry={…} />`, and an empty state.
4. All user-visible text through `t()`.
5. Use the brand variables from `src/index.css` (`var(--brand-ink)`, `var(--brand-yellow)` …) instead of new colours.
6. Interactive elements: real `<button>`/`<a>`, labels for inputs, `aria-label` for icon-only buttons; close popovers with `useDismiss`.

## 4. How to create a new API endpoint

Example: staff list of "late shipments".

1. **Decide the app** that owns the data (here `staff` for an office view over `accounts.Package`).
2. **Serializer** (shape and validation) in the app's `serializers.py`:
   ```python
   class LateShipmentSerializer(serializers.ModelSerializer):
       class Meta:
           model = Package
           fields = ["id", "tracking_number", "status", "warehouse_stage", "warehouse_stage_at"]
   ```
3. **View** in `views.py` — always set `permission_classes` explicitly (default is `IsAuthenticated`, which is too open for staff data):
   ```python
   from .permissions import IsStaff

   class LateShipmentListView(generics.ListAPIView):
       """Shipments waiting longer than their stage allows. Staff only."""
       permission_classes = [IsStaff]           # server-side access control
       serializer_class = LateShipmentSerializer

       def get_queryset(self):
           # select_related avoids one extra query per row
           return Package.objects.select_related("user").filter(...).order_by("warehouse_stage_at")
   ```
   For many actions on one resource, use a `ViewSet` + `@action` like `staff/views.py`.
4. **Route** in the app's `urls.py` (`staff/urls.py` → mounted at `/api/staff/`):
   ```python
   path("late-shipments/", views.LateShipmentListView.as_view(), name="staff-late-shipments"),
   ```
5. **Rules on the model, actions in a service.** If writes must obey a rule everywhere, put it on the model (`save()`/methods). Multi-step writes go in a service function wrapped in `transaction.atomic()`; queue side effects with `transaction.on_commit(...)`.
6. **Sensitive admin action?** Call `require_recent_reauth(request)` after the permission check.
7. **Public endpoint?** `AllowAny`, a `throttle_scope` (add the rate to `DEFAULT_THROTTLE_RATES`), `config.abuse.check/record` for site-wide ceilings, same answers for "not found" vs "not allowed".
8. **Frontend function** in `src/api/staff.js`:
   ```js
   export function listLateShipments() {
     return request('/staff/late-shipments/');
   }
   ```
9. **Tests** (`ThrottleFreeAPITestCase`): success for staff, 403 for customer/warehouse, 403/401 anonymous, the business rule, query count for lists.
10. **Docs:** add the row to [API.md](API.md).

## 5. How to modify the database

1. Edit the model in `backend/<app>/models.py`. Follow the conventions in [DATABASE.md §2](DATABASE.md#2-conventions): choose `on_delete` deliberately, `related_name`, `created_at`/`updated_at`, `TextChoices` for enums, indexes for filtered columns, DB constraints for invariants.
2. Create the migration with a meaningful name:
   ```bash
   python manage.py makemigrations <app> --name what_it_does
   python manage.py migrate
   python manage.py sqlmigrate <app> <number>     # read the SQL
   ```
3. Existing rows? Add the column nullable or with a default; back-fill in a `RunPython` data migration (with a reverse); tighten later.
4. Register in `admin.py` if staff need to see it.
5. Test on PostgreSQL if you add constraints, change types or write data migrations (`docker compose up -d`).
6. Update [DATABASE.md](DATABASE.md) (the table reference is generated from the models — regenerate or add the rows).
7. Production applies migrations on deploy; back up first for risky ones (`backup_database`).

**Never** edit or delete a migration that has been deployed; write a new one.

## 6. How to add a new feature (checklist)

| ✓ | Step |
|---|---|
| ☐ | Write down the rule set: who may do it (roles), when (statuses), what is recorded |
| ☐ | Model changes + migration ([§5](#5-how-to-modify-the-database)) |
| ☐ | Business rules on the model or in a service module; audit rows if it is evidence |
| ☐ | Endpoint(s) with explicit permissions ([§4](#4-how-to-create-a-new-api-endpoint)) |
| ☐ | Background work as a task (idempotent; takes an id), queued on commit |
| ☐ | Optional external service → "inert unless configured" (env var, graceful message) |
| ☐ | Page/components ([§2](#2-how-to-add-a-new-page), [§3](#3-how-to-add-a-new-component)), NL + EN text |
| ☐ | Backend tests incl. refusals; frontend tests |
| ☐ | Log messages that say what happened and what to do (they end up in [TROUBLESHOOTING Appendix B](TROUBLESHOOTING.md#appendix-b-every-warning-and-error-the-backend-logs)) |
| ☐ | Docs: FEATURES, API, DATABASE, TROUBLESHOOTING (how it fails), CHANGELOG |
| ☐ | Manual test on staging/production after deploy ([TESTING §5](TESTING.md#5-manual-testing)) |

## 7. Coding conventions

### General
- **Explain why, not what.** The codebase uses long explanatory comments and module docstrings ("READ THIS FIRST"). Keep that style for non-obvious decisions.
- **Server is the authority** for permissions, money and state transitions. The browser only previews.
- **One place per rule.** If two views need the same rule, it belongs on the model or in a service.
- **No secrets in code**; settings come from environment variables via `config/settings.py`.

### Python / Django
- Python 3.12, formatted and linted with **ruff** (`backend/ruff.toml`); run `ruff check .` and `ruff format .`.
- Apps: `models.py`, `serializers.py`, `views.py`, `urls.py`, `admin.py`, `tasks.py`, tests `tests.py`/`test_<topic>.py`; service modules named by purpose.
- `select_related`/`prefetch_related` on list views; paginate lists.
- Use `transaction.atomic()` for multi-row writes; `transaction.on_commit()` for tasks and e-mails.
- Money as `Decimal` (never float); quantise with `ROUND_HALF_UP`.
- Log with `logger = logging.getLogger(__name__)`; `logger.exception` inside `except`; never log personal data or secrets.
- Error messages are sentences a user can act on.

### JavaScript / React
- Function components and hooks only (except `ErrorBoundary`); no global state library.
- ESLint config `frontend/eslint.config.js` (react-hooks rules enforced).
- File names: `PascalCase.jsx` components, `camelCase.js` helpers, `*.module.css` styles, tests next to code.
- API calls only through `src/api/*`; handle `ApiError` codes.
- Text only through `t()`; add NL + EN.
- Keep domain maths in pure modules with tests (and in sync with the backend copy).

## 8. Git workflow

- `main` is production: every push to `main` deploys both components on DigitalOcean.
- Work on short-lived branches: `feature/…`, `fix/…`, `docs/…`, `chore/…`.
- Enable the hook once per clone: `git config core.hooksPath .githooks` (pre-push runs only the relevant lint/tests).
- Commit messages: imperative summary line (≤ 72 chars), body explaining why.
- Open a pull request; CI (`ci.yml`) must be green; squash or merge.
- Dependabot opens grouped update PRs on Mondays — review the changelog of anything major.
- Never commit `backend/.env`, `.do/local/`, `db.sqlite3`, `media/`, `node_modules/`.
- Tag releases if you want easy rollbacks: `git tag -a v2026.11.26 -m "…"`.

💡 Recommended: protect `main` with required status checks (CI) and at
least one review, because DigitalOcean deploys whatever reaches `main`.

## 9. Keeping the docs true

- Change code → update the doc that names it, in the same pull request.
- New error message or log line → add the symptom and fix to [TROUBLESHOOTING.md](TROUBLESHOOTING.md).
- New environment variable → [DEPLOYMENT.md §3](DEPLOYMENT.md#3-environment-variables) (and `backend/.env.example`).
- New endpoint → [API.md](API.md). New model/field → [DATABASE.md](DATABASE.md).
- Every release → [CHANGELOG.md](CHANGELOG.md).
