# Frontend Documentation (React)

Everything under `frontend/`. Covers source-code structure (brief §4) and the
user interface (brief §9). Page-by-page mapping to backend endpoints is in
[WEBSITE-MAP.md](WEBSITE-MAP.md).

**Contents**

1. [Tooling and scripts](#1-tooling-and-scripts)
2. [Important files](#2-important-files)
3. [Routing and navigation](#3-routing-and-navigation)
4. [Route guards](#4-route-guards)
5. [State: contexts and hooks](#5-state-contexts-and-hooks)
6. [The API layer](#6-the-api-layer)
7. [Components](#7-reusable-components)
8. [Domain logic modules](#8-domain-logic-modules)
9. [Internationalisation (i18n)](#9-internationalisation-i18n)
10. [Styling system](#10-styling-system)
11. [Page layouts](#11-page-layouts)
12. [Responsive design](#12-responsive-design)
13. [Design guidelines](#13-design-guidelines)
14. [Accessibility notes](#14-accessibility-notes)

---

## 1. Tooling and scripts

From `frontend/package.json`:

| Command | What it does |
|---|---|
| `npm run dev` | Copies OCR data (`predev`), starts Vite on :5173 with the `/api` proxy |
| `npm run build` | Copies OCR data (`prebuild`), production build + prerender → `dist/` |
| `npm run preview` | Serves `dist/` locally |
| `npm run lint` | ESLint (`eslint.config.js`: recommended + react-hooks + react-refresh) |
| `npm test` | Vitest in watch mode |
| `npm run test:run` | Vitest once |
| `npm run coverage` | Vitest with V8 coverage (thresholds in `vite.config.js`) — what CI runs |
| `npm run images` | Re-generate optimised photographs from `src/images` (uses `sharp`) |
| `npm run logos` | Optimise shop logos |
| `npm run check:images` | CI check: committed optimised images match their sources |
| `npm run check:origins` | Runs `../scripts/check-origins.mjs` |

## 2. Important files

| File | Purpose |
|---|---|
| `frontend/index.html` | HTML shell, fonts, default meta and social-card tags. |
| `frontend/src/main.jsx` | Entry point: error reporting, router, language and auth providers. |
| `frontend/src/App.jsx` | The route table, lazy-loaded pages, guards, site switches, maintenance mode. |
| `frontend/src/index.css` | Global CSS variables (brand colours, font), base element styles, desktop page zoom. |
| `frontend/src/api/client.js` | The only place that calls `fetch` for the API. |
| `frontend/src/auth/AuthContext.jsx` | Who is signed in; sign-in/out functions; reacts to 403s. |
| `frontend/src/i18n/LanguageContext.jsx` | Language detection, persistence, `t()` lookup with fallback. |
| `frontend/src/i18n/translations.js` | Main NL/EN dictionary (≈466 KB). |
| `frontend/src/pages/Dashboard/DashboardLayout.jsx` | Office dashboard shell: sidebar groups, role filtering, top bar. |
| `frontend/src/pages/Warehouse/WarehouseLayout.jsx` | Warehouse shell, idle timeout UI, section access. |
| `frontend/src/pages/Dashboard/useCollection.js` | Shared list logic for dashboard tables. |
| `frontend/scripts/prerender.js` | Vite plugin: per-route HTML + sitemap. |
| `frontend/scripts/routes.js` | Public routes with title/description — the SEO source of truth. |
| `frontend/vite.config.js` | Plugins, dev proxy, Vitest config, coverage thresholds. |

## 3. Routing and navigation

React Router 7 `<Routes>` in `src/App.jsx`. Most pages are loaded with
`React.lazy()` (69 lazy imports) so each area is its own JS chunk.

### 3.1 Route map

| Area | Paths | Guard |
|---|---|---|
| Public | `/`, `/services`, `/tutorial`, `/contact`, `/privacy`, `/terms`, `/about-us`*, `/faq`, `/calculator`*, `/pay`*, `/pay/success`, `/blog`, `/blog/:slug`, `/destinations`, `/destinations/:slug`, `/booking` | none |
| Tracking | `/tracking` | signed in |
| Auth | `/login`, `/signup` (redirect if already signed in), `/two-factor`, `/forgot-password`, `/reset-password/:uid/:token` | — |
| Customer | `/profile`, `/prealert` | `RequireAuth` |
| Office dashboard | `/dashboard` (+ `quotes`, `messages`, `feedback`, `packages`, `bookings`, `invoices`, `invoices/new`, `invoices/:id/edit`, `invoices/settings`, `documents`, `measurements`, `customers`, `workers`, `warehouse-access`, `floor-devices`, `shops`, `courier-tracking`, `prealerts`, `blog`, `security`, `login-activity`, `website`, `reports`, `system`, `document-review`, `supplier-invoices`) | `RequireStaff` |
| Warehouse | `/warehouse/login` (open), `/warehouse` (+ `scan`, `packages/:id`, `profile`, `pin`, `unassigned`, `assign/:sheetId`, `intake`, `manager` → `workers`, `activity`, `packages`, `intakes`), `/warehouse/shipments/:id/label` | `RequireWarehouse` |
| Driver | `/driver` | `RequireDriver` |
| Redirects | `/dashboard/intake`, `/dashboard/scan` → warehouse; old `/warehouse/packages`, `measurements`, `packaging`, `damage`, `activity`, `shipments` → new places | — |
| Fallback | `*` → `NotFound` | — |

\* Hidden when its site switch is off (see §5.3): `/calculator` (`show_calculator`), `/pay` (`show_pay_online`), `/about-us` (`show_about_page`). With **maintenance mode** on, public pages show `pages/Maintenance` while staff areas keep working.

### 3.2 Navigation structure

- **Public header** (`components/Header/Header.jsx`): Home, Services, Tutorial, Booking, Calculator, Pay, Contact, a Destinations dropdown (one entry per island + "other"), language switcher, notification bell and account menu. The account menu adds *Dashboard*, *Warehouse* or *Manage* depending on the user's flags.
- **Footer** (`components/Footer/Footer.jsx`): site links, About, Blog, FAQ, Privacy, company details.
- **Dashboard sidebar** (`pages/Dashboard/DashboardLayout.jsx`): groups *Overview/Reports*, *Sales* (quotes, bookings, messages, feedback), *Shipments* (packages, measurements, pre-alerts, courier tracking), *Billing* (invoices, documents, document review), *People* (customers, workers, warehouse access, floor devices), *Website* (shops, blog, website*, security*, login activity, system*), *Warehouse* (links into `/warehouse`). Items marked `adminOnly` are hidden for non-admins; warehouse managers see only floor-management pages (`pages/Dashboard/managerAccess.js`). Badge "pills" show counts from `/api/staff/overview/`.
- **Warehouse layout** (`pages/Warehouse/WarehouseLayout.jsx`): sections allowed by the *Warehouse access* switches and the floor device's location.

## 4. Route guards

Guards are **presentation, not protection** — the API returns 403 regardless
of what the browser shows. They exist so people land somewhere useful.

```jsx
// frontend/src/components/RequireStaff/RequireStaff.jsx  (real code, comments added)
export default function RequireStaff({ children }) {
  const { isAuthenticated, isChecking, user } = useAuth();
  const location = useLocation();

  // Still asking the server "who am I?" — show a spinner, not a redirect.
  if (isChecking) return <Loading />;

  // Not signed in → login, and remember where they wanted to go.
  if (!isAuthenticated) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  // Password OK but the authenticator code is still owed.
  if (needsTwoFactor(user)) {
    return <Navigate to={TWO_FACTOR_PATH} replace state={{ from: location.pathname }} />;
  }

  // A warehouse manager may open only the floor-management pages.
  if (isManagerOnly(user)) {
    return mayOpen(user, location.pathname) ? children : <Navigate to={MANAGER_HOME} replace />;
  }

  // Signed in but not office staff: send warehouse people to the floor, others home.
  if (!user?.isStaff) {
    return <Navigate to={user?.isWarehouse ? '/warehouse' : '/'} replace />;
  }

  return children;
}
```

| Guard | Lets through | Otherwise |
|---|---|---|
| `RequireAuth` | any signed-in user (2FA done) | `/login` |
| `RequireStaff` | `isStaff`, or a manager on allowed pages | login / 2FA / `/warehouse` / `/` |
| `RequireWarehouse` | staff or warehouse with an open warehouse session | `/warehouse/login` |
| `RequireDriver` | role `driver` or staff | home |
| `RedirectIfSignedIn` | signed-out visitors (login/signup) | their home page (`auth/home.js`) |

## 5. State: contexts and hooks

No global state library. Shared state is React Context; everything else is
component state or fetched per page.

### 5.1 `AuthContext` — `src/auth/AuthContext.jsx`

- On mount it calls `getProfile()` (`GET /api/profile/`). Success → `user`; failure → signed out. While waiting, `state === 'checking'`.
- Exposes `signIn`, `signInWithCode`, `signInWithPin`, `signInWithEmailPin`, `unlockWarehouse`, `setupWarehousePin`, `signUp`, `signOut`, `refreshUser`. Each sign-in calls the API, then re-reads the profile — **the profile is the single source of truth** for who is signed in.
- Subscribes to `onAuthFailure` from `client.js`: when any request gets a 403, it re-reads the profile once to find out whether the session ended or the account lost a permission.
- Runs an idle check (every 5 s, `IDLE_CHECK_MS`) for floor sessions, using `lastHeardFromServer()` from the client — the browser's copy of the server's idle clock.

Read it with `useAuth()` (`src/auth/useAuth.js`).

### 5.2 `LanguageContext` — `src/i18n/LanguageContext.jsx`

- Detects language: `localStorage['plsm.language']` → browser languages → default `nl`.
- `t('path.to.key')` looks up the active dictionary, falls back to Dutch, then to the key itself (so a missing key is visible, not blank).
- Sets `<html lang>`.
- `auth/LanguageSync.jsx` writes the chosen language to the signed-in user's profile so e-mails arrive in it.

### 5.3 Other providers and hooks

| Name | File | What it gives you |
|---|---|---|
| Notifications | `components/Notifications/NotificationsProvider.jsx` | Polls `/api/notifications/` (as background requests), unread count, mark read. |
| Tutorial | `components/Tutorial/TutorialProvider.jsx` | Guided tours (`tutorialSteps.js`), progress in localStorage (`storage.js`). |
| Chat assistant | `components/ChatAssistant/ChatProvider.jsx` | The chat bubble; calls `/api/assistant/`; `bookingBridge.js` lets the bot pre-fill the booking form. |
| `useSiteSwitches()` | `hooks/useSiteSwitches.js` | `{showCalculator, showPayOnline, showAboutPage, maintenance}` from `GET /api/site/`, fetched once and shared; safe defaults on error. |
| `usePageMeta(title, description, path)` | `hooks/usePageMeta.js` | Sets `<title>`, meta description, canonical URL on the client (SITE_URL `https://paylesshopmore.com`). |
| `useShops()` | `hooks/useShops.js` | Webshop list from `/api/shops/`, falls back to `data/shops.js`. |
| `useSpeech()` | `hooks/useSpeech.js` | Browser speech synthesis (tutorial / robot guide). |
| `useInViewport()` | `hooks/useInViewport.js` | Lazy effects when an element scrolls into view. |
| `useDismiss()` | `hooks/useDismiss.js` | Close menus on outside click / Escape. |
| `useCollection()` | `pages/Dashboard/useCollection.js` | Dashboard tables: fetch, filter, debounced search (300 ms), paging, out-of-order response guard, update one row. |
| `useLoad()` | `pages/Warehouse/useLoad.js` | Simple load/error/retry for warehouse pages. |
| `useCamera()` | `pages/Warehouse/camera/useCamera.js` | Camera stream for the measuring station. |

`useCollection` excerpt — why it is written this way:

```js
// frontend/src/pages/Dashboard/useCollection.js
// Everything the fetch depends on, in one string, so the effect has a single
// dependency and the component can tell whether the answer it holds belongs to
// the current question (prevents a slow old response overwriting a new one).
const key = JSON.stringify({ filters, search, page, attempt });

useEffect(() => {
  let cancelled = false;
  fetcher({ ...filters, search, page })
    .then((data) => { if (!cancelled) setAnswer({ key, status: 'ready', data }); })
    .catch(() => { if (!cancelled) setAnswer({ key, status: 'error', data: NOTHING }); });
  return () => { cancelled = true; };   // ignore responses for an outdated question
}, [fetcher, key]);
```

## 6. The API layer

`src/api/client.js` exports `request(path, options)`, `apiUrl(path)`,
`ApiError`, `API_ERRORS`, `onAuthFailure`, `setReauthHandler`,
`lastHeardFromServer`. Every other `src/api/*.js` module is a thin set of
named functions on top of it.

| Module | Backend area |
|---|---|
| `auth.js` | `/api/auth/*` sign-in, sign-up, logout, password reset, warehouse unlock/PIN |
| `profile.js` | `/api/profile/`, addresses, packages, documents |
| `booking.js` | `/api/bookings/` (create + "mine") |
| `quote.js`, `contact.js` | `/api/quote/`, `/api/contact/` |
| `invoices.js` | `/api/invoices/` (customer) |
| `invoiceEditor.js` | `/api/staff/invoices/` editor endpoints |
| `payments.js` | `/api/payments/checkout/` |
| `notifications.js` | `/api/notifications/` |
| `prealerts.js` | `/api/prealerts/` |
| `tracking.js` | `/api/tracking/carriers/`, `/api/track/<number>/` |
| `twoFactor.js` | `/api/auth/2fa/*` |
| `shops.js`, `blog.js`, `site.js`, `about.js`, `pricing.js` | public read endpoints |
| `staff.js` (≈52 KB) | everything under `/api/staff/` |
| `warehouse.js` | warehouse endpoints under `/api/staff/` |
| `driver.js` | `/api/driver/deliveries/` |
| `loginActivity.js` | `/api/admin/login-activity/` |
| `feedback.js`, `assistant.js` | `/api/feedback/`, `/api/assistant/` |

### How `request()` works (real code, shortened, comments added)

```js
// frontend/src/api/client.js
export async function request(path, options = {}) {
  const { method = 'GET', body, formData, silentAuthFailure = false, background = false } = options;
  const headers = {};
  if (background) headers['X-Background-Refresh'] = '1';     // timer-driven, not user activity

  if (method !== 'GET' && method !== 'HEAD') {
    const token = await csrfToken();                         // reads cookie, or GET /auth/csrf/ first
    if (token) headers['X-CSRFToken'] = token;
  }
  // Do NOT set Content-Type for FormData — the browser adds the multipart boundary.
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  let response;
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      method, headers,
      credentials: 'include',                                // send/receive the session cookie
      body: formData ?? (body !== undefined ? JSON.stringify(body) : undefined),
    });
  } catch {
    throw new ApiError(API_ERRORS.UNAVAILABLE);              // network failure
  }
  // ... 204 → null; ok → JSON; 401/403/429/400/other → ApiError (see ARCHITECTURE.md §5.1)
}
```

Usage from a page:

```js
import { request, ApiError, API_ERRORS } from '../api/client';

try {
  const shops = await request('/shops/');
} catch (error) {
  if (error instanceof ApiError && error.code === API_ERRORS.RATE_LIMITED) {
    // show "too many requests, try again later"
  }
}
```

> ⚠️ **Gap (minor):** `API_ERRORS.NOT_IMPLEMENTED` and its comment ("Still
> used by the quote form, which has no endpoint yet") are stale: `/api/quote/`
> exists and `api/quote.js` uses it. Nothing else references the constant.

## 7. Reusable components

All in `src/components/<Name>/` with a `<Name>.module.css` and usually a
`<Name>.test.jsx`.

| Component | Purpose |
|---|---|
| `Header`, `Footer`, `NavDropdown`, `AccountMenu`, `LanguageSwitcher` (`LanguageMenu`, `flags.jsx`) | Site chrome and navigation |
| `RequireAuth`, `RequireStaff`, `RequireWarehouse`, `RequireDriver`, `RedirectIfSignedIn` | Route guards (§4) |
| `ReauthDialog` | "Confirm it's you" modal registered with `setReauthHandler` |
| `ErrorBoundary` | Catches render errors, reports them, shows a fallback instead of a blank page |
| `ConnectionError`, `Loading` | Standard error-with-retry and spinner states |
| `Hero`, `DestinationHero`, `Slideshow`, `StatsBand`, `Steps`, `ShopAndShip`, `ShopGrid`, `OrderCta` | Marketing sections |
| `QuoteForm`, `Contact`, `FileDrop` (`formatBytes.js`) | Forms and file upload with size/type checks |
| `TrackingPanel`, `CourierTracking`, `ShipmentTimeline` | Shipment tracking displays |
| `AttachmentList` (`OrderList`, `ProductList`, `ReceivedBadge`) | Booking orders/products with received state |
| `PhotoGallery`, `StoredPhoto` | Authenticated photo display (fetched through the API, not public URLs) |
| `Notifications` (`NotificationBell`, provider, `notificationText.js`) | In-app notifications |
| `Feedback` (`FeedbackButton`, `StarRating`) | Site and delivery feedback |
| `ChatAssistant` (`ChatPanel`, provider, `tools.js`) | AI chat bubble |
| `Tutorial` (`TutorialModal`, `TutorialStep`, `TutorialSpotlight`, `useTargetRect`, …), `PageGuide`, `RobotGuide`, `HelpDialog` | Onboarding tours and in-page help |
| `ScrollToTop` | Scroll reset on navigation |
| `Icons/icons.jsx` | Inline SVG icon set |

Dashboard-specific shared UI: `pages/Dashboard/ui.jsx`, `sheet.jsx`,
`gauges.jsx`, `icons.jsx`, `format.js`, `statuses.js`; warehouse:
`pages/Warehouse/opsUi.jsx`, `StagePill.jsx`, `icons.jsx`.

## 8. Domain logic modules

Pure functions, kept out of components so they can be unit-tested.

| Module | Does | Must stay in sync with |
|---|---|---|
| `calculator/calculate.js`, `calculator/rates.js` | Shipping price estimate, handling fee by value, input validation | `invoicing/pricing_views.py` (handling fee API) |
| `utils/volumeWeight.js` | Volume, volumetric weight (air ÷ 6000, sea ÷ 1000), chargeable weight | `backend/warehouse/models.py` `VOLUMETRIC_DIVISORS`, `invoicing/calculation.py` |
| `pages/Dashboard/invoice/invoiceMath.js` | Live invoice totals in the editor (preview only) | `backend/invoicing/calculation.py` (**the authority**) |
| `ocr/readLabel.js`, `ocr/labelFields.js` | Tesseract OCR of parcel labels, field extraction | — (AI alternative: `warehouse/label_ai.py`) |
| `measurement/*` | Camera measuring station (camera, calibration, API) | `docs/measurement-station.md` |
| `labels/code128.js` | Code 128 barcode for shipping labels | — |
| `utils/bookingReference.js`, `utils/phone.js` | Reference formatting, phone normalisation | — |
| `utils/errorReporting.js` | Sends `window.onerror` / unhandled rejections to `/api/client-errors/` | `ops/views.py` |

## 9. Internationalisation (i18n)

- Languages: **Dutch `nl` (default)** and **English `en`** (`LANGUAGES` in `src/i18n/translations.js`). Papiamentu (`pap`) is present but commented out.
- Dictionaries: `translations.js` (main) plus feature dictionaries `dashboardTranslations.js`, `invoiceTranslations.js`, `warehouseFlowTranslations.js`, `orderOverviewTranslations.js`, and per-page files in `src/i18n/pages/*.js`.
- Tests check that every key exists in both languages (`*Translations.test.js`, `dashboardPageKeys.test.js`).
- Translations awaiting review: [TRANSLATION_REVIEW.md](TRANSLATION_REVIEW.md).

To add text: add the key to **both** `nl` and `en`, then use `t('your.key')`.

## 10. Styling system

| Technique | Where | Rule |
|---|---|---|
| **CSS Modules** | `Component.module.css` next to each component/page | Default for all styling. Class names are scoped automatically (`styles.button`). |
| **Global CSS variables** | `src/index.css` `:root` | Brand tokens: `--font-sans` (Poppins + system stack), `--brand-yellow` `#fde047`, `--brand-yellow-light` `#fef08a`, `--brand-yellow-pale` `#fef9c3`, `--brand-yellow-deep` `#eab308`, `--brand-ink` `#0b2545`. |
| **Sass + Bootstrap 5.3.8 (scoped)** | `pages/Dashboard/invoice/invoice.scss` | Bootstrap is loaded *only inside* the invoice pages (`@include meta.load-css('bootstrap/scss/bootstrap')` within a wrapper), so it cannot leak into the rest of the site. |
| **Print CSS** | `pages/Dashboard/invoice/InvoiceTemplate.css` (`@media print`), `printSheet.js`, `printPdf.js` | Printable invoices/intake sheets. |
| Global base | `src/index.css`, `src/App.css` | Body font, heading rhythm, form controls inherit font. |

There is no Tailwind and no CSS-in-JS library.

## 11. Page layouts

| Layout | File | Structure |
|---|---|---|
| Public | `App.jsx` (Header + routes + Footer + chat/feedback buttons) | Full-width marketing sections; content constrained per section. |
| Customer profile | `pages/Profile/Profile.jsx` | Tabbed account page: shipments, bookings, invoices, documents, pre-alerts, addresses, settings, 2FA. |
| Office dashboard | `pages/Dashboard/DashboardLayout.jsx` | Resizable sidebar (`useSidebarWidth.js`) + top bar with search + content outlet. |
| Warehouse | `pages/Warehouse/WarehouseLayout.jsx` | Touch-friendly, large buttons, idle sign-out, section tabs. |
| Warehouse manager | `pages/Warehouse/ManagerLayout.jsx` | Nested inside warehouse layout. |
| Driver | `pages/Driver/DriverPage.jsx` | Single mobile list of deliveries with photo capture. |

## 12. Responsive design

- One main breakpoint: **1024 px** (`@media (max-width: 1024px)` for tablet/phone layouts; `@media (min-width: 1025px)` for desktop).
- On desktop the whole site can be scaled with `--page-zoom` (CSS `zoom` on `html`, `index.css`); code that measures the screen converts with `utils/pageZoom.js`.
- Warehouse and driver screens are designed phone-first (shared floor devices, scanners).

## 13. Design guidelines

Taken from the comments in `src/index.css` and existing components:

- **Colours:** blue/white ground; light yellow accent for primary buttons, badges and highlights, **always with navy (`--brand-ink`) text** — never yellow text on white (unreadable).
- **Typography:** Poppins via `--font-sans`; headings `line-height: 1.2`, slight negative tracking; body `line-height: 1.6`.
- **States:** every data view shows loading (`Loading`), error with retry (`ConnectionError`) and empty states.
- **Language:** all user-visible text comes from `t()`; Dutch first.
- **One component, one folder:** JSX + module CSS + test together.

## 14. Accessibility notes

✅ Existing: `<html lang>` follows the chosen language; menus close on Escape
and outside click (`hooks/useDismiss.js`); `ReauthDialog` moves focus to its
password field when it opens; route changes reset scroll; colour guidance
avoids low-contrast yellow text.

💡 Recommendations: add an automated a11y check (e.g. `vitest-axe` in
component tests); check that focus returns to the triggering element when
`ReauthDialog` and the tutorial modals close; give icon-only buttons (`NotificationBell`,
camera controls) visible or `aria-label` text; run a keyboard-only pass over
the warehouse flows.
