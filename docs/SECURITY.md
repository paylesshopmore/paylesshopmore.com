# Authentication and Security

How people sign in, what each role may do, how sessions work, and how the
application protects data. For incidents (compromised account, leaked key)
go straight to [TROUBLESHOOTING.md §20](TROUBLESHOOTING.md#20-security-incidents).
Two-factor in depth: [TWO-FACTOR.md](TWO-FACTOR.md).

> No real passwords, keys or tokens appear in this document — only the names
> of the settings that hold them.

**Contents**

1. [Login and registration](#1-login-and-registration)
2. [Password management](#2-password-management)
3. [User roles and permissions](#3-user-roles-and-permissions)
4. [Sessions](#4-sessions)
5. [Two-factor authentication](#5-two-factor-authentication)
6. [Re-authentication for sensitive actions](#6-re-authentication-for-sensitive-actions)
7. [Rate limiting and abuse protection](#7-rate-limiting-and-abuse-protection)
8. [Input validation](#8-input-validation)
9. [Security configuration (HTTP)](#9-security-configuration-http)
10. [Sensitive data protection](#10-sensitive-data-protection)
11. [Login activity monitoring](#11-login-activity-monitoring)
12. [API keys and webhooks](#12-api-keys-and-webhooks)
13. [Findings and recommendations](#13-findings-and-recommendations)

---

## 1. Login and registration

### Registration (`POST /api/auth/signup/`, `accounts.views.SignupView`)

- Public; fields `first_name`, `last_name`, `email`, `phone_number`, `password` (all required) — `SignupSerializer`.
- E-mail lower-cased; unique case-insensitively (DB constraint `user_email_ci_unique`).
- Duplicate e-mail → 400 with `code: email_taken`.
- Throttle `login` (10/hour per client) + site-wide ceiling (100 sign-ups/hour across all visitors).
- The new account has role `customer` and is signed in immediately.
- ⚠️ No e-mail-address verification step (see §13).

### Ways to sign in

| Method | Who | Endpoint | Protection |
|---|---|---|---|
| E-mail + password | Everyone | `POST /api/auth/login/` | Throttle 10/h; per-account lockout; blocked IPs; one message for all failures; 2FA |
| E-mailed 4-digit code | Warehouse-only accounts (role `warehouse`) | `POST /api/auth/code-login/` | 5 tries per code, 15 min lifetime, HMAC-stored, same answer for every failure, never for staff/superusers |
| Name + 4-digit PIN on a floor device | Warehouse workers | `GET /api/auth/floor/`, `POST /api/auth/pin-login/` | Only on registered devices (HttpOnly device cookie); PIN lock after 5 wrong in a row or 10 in 30 days; device cool-off after 10 wrong in 15 min; weak PINs refused |
| E-mail + PIN at `/warehouse/login` | Warehouse workers on another computer | `POST /api/auth/warehouse-login/` | Same PIN counters |
| Unlock warehouse after password sign-in | Workers with a password | `POST /api/auth/warehouse-unlock/` | PIN check |
| Django admin login | Staff | `/admin/login/` | Throttled and shares the per-account lockout (`config/admin_login.py`); optional IP allow-list; 2FA enforced |

Every path calls `loginactivity.recorder.record()` (log + rules) and, on
success, Django's `user_logged_in` signal runs `accounts/staff_sessions.py`
(restart 2FA verification; short idle timeout for staff).

### Login code path (real code)

```python
# backend/accounts/views.py — LoginView.post (shortened)
blocked = refuse_blocked_address(request, "password", username)   # BlockedIP list
if blocked is not None:
    return blocked
failures = lockout.account_key(username)          # one counter per account, even for unknown names
if lockout.is_locked(failures, request):
    return Response({"detail": "Too many failed sign-ins for this account. Try again later."}, status=429)
serializer = LoginSerializer(data=request.data, context={"request": request})
if not serializer.is_valid():
    lockout.record_failure(failures, request)
    return Response({"detail": "Unable to log in with the credentials provided."}, status=401)
login(request, serializer.validated_data["user"])   # new session id (prevents session fixation)
return Response(UserSerializer(user).data | {"two_factor": twofactor.state(request)})
```

## 2. Password management

| Aspect | Implementation |
|---|---|
| Hashing | **Argon2id** first (`PASSWORD_HASHERS`); PBKDF2 kept to read older hashes, upgraded on next login. |
| Rules | Django validators: minimum **12** characters, not similar to user attributes, not a common password, not all digits. |
| Change | `POST /api/profile/password/` (current password required). Changing the e-mail also requires `current_password`. |
| Reset | `POST /api/auth/password-reset/` → always `204`; mail with a link to `/reset-password/<uid>/<token>`; token valid 1 h (`DJANGO_PASSWORD_RESET_TIMEOUT`), single use; max 3 mails per address per hour + 5 requests/hour per client. `POST /api/auth/password-reset/confirm/` sets the new password. |
| Admin reset | `python manage.py changepassword <username>`, or the admin. |
| Account deletion | `POST /api/profile/delete/` (password required): deleted, or **anonymised** if the customer has shipments (tax records). |

## 3. User roles and permissions

### 3.1 Roles → flags (`accounts.models.User`)

| Role | `is_staff` | `is_warehouse` | Can |
|---|---|---|---|
| `customer` | ✗ | ✗ | Own profile, addresses, shipments, bookings, invoices, documents, pre-alerts |
| `office` | ✓ | ✓ | Office dashboard and warehouse; Django admin |
| `admin` | ✓ | ✗ | Everything office can, plus roles, deleting accounts, security/site settings, invoice settings, integrations, system status |
| `warehouse` | ✗ | ✓ | Warehouse floor only, limited stages and sections |
| `manager` | ✗ | ✓ | Whole floor without section limits, plus workers' accounts/codes/PINs, floor devices/locations, access switches; not invoices/customers/admin |
| `driver` | ✗ | ✗ | `/driver` deliveries and proof of delivery |
| superuser | ✓ (always) | — | Treated as admin (`is_admin`) |

Flags are **derived from the role** in `User.save()`; never set `is_staff`
by hand on a non-superuser — change the role.

### 3.2 Permission classes (server-side, the real protection)

See [BACKEND.md §4](BACKEND.md#4-permission-classes) for the code. Summary:
`IsStaff`, `IsAdmin`, `IsWarehouseManager`, `IsStaffOrWarehouseManager`,
`IsDriverOrStaff`, `IsWarehouseOrStaff`, `ReadStaffWriteAdmin`,
`SectionAllowed`, `HasApiKeyScope`. Default for every DRF view:
`IsAuthenticated`. Per-endpoint permissions: [API.md §5](API.md#5-endpoint-reference).

### 3.3 Object-level rules

- Customer endpoints filter by `request.user` → other customers' objects answer **404**, not 403 (no information leak).
- Shipments obey the lock tiers on the model (`Package.can_change`), whatever endpoint is used.
- Warehouse workers: allowed stages `received`, `awaiting_measurement`, `measured` only (`warehouse/operations.py`).
- Staff cannot change their own role, switch themselves off, reset their own 2FA, or delete themselves from the dashboard; superusers are only editable in Django admin.

### 3.4 Frontend guards

`RequireAuth`, `RequireStaff`, `RequireWarehouse`, `RequireDriver` only
redirect; they are not security. Anything hidden in the UI is still refused
by the API.

## 4. Sessions

| Setting | Value |
|---|---|
| Mechanism | Django database sessions, cookie `sessionid` (`HttpOnly`, `Secure` in prod, `SameSite=Lax`) |
| Lifetime | 14 days, sliding (`SESSION_SAVE_EVERY_REQUEST = True`) for customers |
| Staff idle timeout | 60 min (`DJANGO_STAFF_IDLE_MINUTES`, min 5) |
| Floor (code/PIN) idle timeout | 30 min (`WAREHOUSE_SESSION_IDLE_MINUTES`) — background polling (`X-Background-Refresh: 1`) does not count as activity |
| CSRF | Cookie `csrftoken` (readable by JS by design), header `X-CSRFToken` on writes; trusted origins from `DJANGO_FRONTEND_URL` + `DJANGO_CSRF_ORIGINS` |
| Sign out everywhere | Dashboard → customer/worker → *Sign out everywhere* (staff), and automatically on 2FA reset |
| Server-side revocation | Possible at any time (sessions are rows), unlike JWTs |

The browser keeps its own copy of the idle clock (`lastHeardFromServer()` in
`api/client.js`, checked by `AuthContext`) so it can sign out visibly.

## 5. Two-factor authentication

- TOTP (RFC 6238): 6 digits, 30-second steps, previous/current/next step accepted, replay blocked (`last_used_step`). Issuer `PayLessShopMore`.
- Policy (`TwoFactorPolicy.mode`, Dashboard → Security): `disabled`, `optional`, `required_admins` (admins, superusers, warehouse managers), `required_all`. `DJANGO_TWO_FACTOR_MINIMUM_MODE` sets a floor the dashboard cannot go below.
- Floor sessions (code/PIN) are not asked for 2FA.
- 10 single-use recovery codes, hashed.
- 5 wrong codes per 15 min → temporary lock.
- Secrets encrypted with Fernet (`DJANGO_TWO_FACTOR_ENCRYPTION_KEYS`, key rotation supported).
- Every change is audited in `TwoFactorAuditEvent` (never secrets/codes).
- Until verified, `TwoFactorMiddleware` refuses everything except the 2FA, logout, CSRF, login, profile-read, health and admin-login routes (403 `two_factor_required`).

## 6. Re-authentication for sensitive actions

`accounts.reauth.require_recent_reauth(request)` → 403
`{"code": "reauth_required", "needs_code": …}` unless the password (and 2FA
code where needed) was confirmed in the last 10 minutes. Used for: creating
staff accounts and some account edits, deleting accounts, changing roles,
resetting someone's 2FA, creating/revoking API keys, creating/changing/
deleting webhooks. The React client shows `ReauthDialog` and retries once.

## 7. Rate limiting and abuse protection

| Layer | What | Where |
|---|---|---|
| Per-client throttles | anon 60/h, user 1000/h, plus ~22 named scopes | `REST_FRAMEWORK` ([API.md §4](API.md#4-rate-limits)) |
| Per-account lockout | 10 failures per account per address, 50 per account overall, per hour | `accounts/lockout.py` |
| Site-wide ceilings | Per public form per hour, independent of IP | `config/abuse.py` |
| Request size | 25 MB for anonymous uploads (413) | `config/request_limits.py` |
| Real client IP | From `Do-Connecting-Ip` / `DJANGO_NUM_PROXIES` | `config/client_ip.py` |
| Blocked IPs | Refused at password, e-mailed-code and `/warehouse/login` sign-in (`refuse_blocked_address` in `accounts/views.py`); **not** checked by floor-device PIN sign-in | `loginactivity.BlockedIP` |
| Pagination cap | `page_size` ≤ 200 | `config/pagination.py` |

## 8. Input validation

- **Serializers** validate types, lengths, required fields and business rules (e.g. booking terms accepted, product links must be `https://`, dates not in the future).
- **Files:** size limits per kind, allowed types (PDF/JPG/PNG/WebP), and the **content is checked against the extension** ("That file is named … but is not one").
- **Money** computed on the server (`invoicing/calculation.py`); Stripe amounts from the DB.
- **ORM only** — no raw SQL string building, so SQL injection is avoided by construction.
- **Output:** JSON only for the API; React escapes rendered text by default; blog bodies are turned into elements by `pages/Blog/parseBody.js` rather than injected as HTML.
- **Enumeration resistance:** same answers for unknown vs wrong (login, reset, codes, checkout).

## 9. Security configuration (HTTP)

When `DEBUG` is off (`config/settings.py`):

| Setting | Value |
|---|---|
| `SECURE_SSL_REDIRECT` | `True` (health/ready exempt) |
| `SESSION_COOKIE_SECURE`, `CSRF_COOKIE_SECURE` | `True` |
| `SECURE_HSTS_SECONDS` | `DJANGO_HSTS_SECONDS` (default 1 year; spec 300 s) |
| `SECURE_CONTENT_TYPE_NOSNIFF` | `True` |
| `SECURE_PROXY_SSL_HEADER` | `X-Forwarded-Proto: https` |
| `SECURE_REFERRER_POLICY` | `same-origin` |
| `X_FRAME_OPTIONS` | `DENY` |
| API CSP | `default-src 'none'; frame-ancestors 'none'` on JSON answers (`config/security_headers.py`) |
| Site CSP | In `frontend/index.html` (static host cannot send headers) |
| CORS | Only listed origins, credentials allowed |
| Admin | `/admin/` throttled, lockout, 2FA, optional IP allow-list |
| Container | Non-root user (uid 10001) |
| Startup checks | `plsm.W001`–`W007` warn about unsafe configuration |

## 10. Sensitive data protection

| Data | Protection |
|---|---|
| Passwords | Argon2id hashes |
| 2FA secrets | Fernet-encrypted; recovery codes hashed |
| Warehouse codes | HMAC-SHA256 under the secret key |
| PINs | Hashed (`WarehousePin.pin_hash`) |
| API keys | Only a SHA-256 hash and a prefix are stored; shown once |
| Webhook secrets | Shown once on creation |
| Floor device tokens | Hashed; cookie is HttpOnly |
| Uploaded files | Private bucket; streamed only after a permission check |
| Logs / Sentry | IDs, not personal data; Sentry configured without PII |
| Login log | Session fingerprint is a short hash, never the session key; kept 90 days |
| Backups | Private bucket, separate from uploads; refused if the same |
| Secrets | Environment variables only (`backend/.env` and `.do/local/` git-ignored) |
| Customers leaving | Deletion or anonymisation (`User.anonymise()`) |

## 11. Login activity monitoring

Every attempt is a `LoginActivity` row (IP, browser, OS, device, method,
status, place). `loginactivity/security.py` flags: `blocked_ip`,
`many_failures_ip`, `many_failures_account`, `success_after_failures`,
`many_countries`, `new_device`, `new_country`. Thresholds in
`SecuritySettings` (admin). Staff see the map, statistics, suspicious list
and CSV export in Dashboard → Login activity.

## 12. API keys and webhooks

- API keys work **only** on `/api/integrations/v1/` (`ApiKeyAuthentication` is not a default), act as a non-person `IntegrationUser` (never staff), have scopes, optional expiry, revocation, `last_used_at`, and their own throttle (3000/h).
- Outgoing webhooks are signed with the endpoint's secret; receivers must verify ([INTEGRATIONS.md](INTEGRATIONS.md)).
- Incoming webhooks verify signatures (Stripe, 17TRACK) and are CSRF-exempt only for that reason.

## 13. Findings and recommendations

| | Finding | Recommendation |
|---|---|---|
| ⚠️ | No e-mail verification on sign-up — anyone can register with someone else's address. | 💡 Send a confirmation link before notifications are mailed to the address. |
| ⚠️ | HSTS is 300 s in the committed spec. | 💡 Raise to `31536000` once the final domain is confirmed (`DEPLOYMENT.md §4`). |
| ⚠️ | 2FA default is `disabled` until an admin changes it; minimum mode only enforced if `DJANGO_TWO_FACTOR_MINIMUM_MODE` is set. | 💡 Set `required_admins` (deploy warning `plsm.W007` otherwise). |
| ⚠️ | Static site cannot send security headers; relies on the `<meta>` CSP in `index.html`. | 💡 Put a CDN/proxy in front that adds headers, if stricter policy is needed. |
| ⚠️ | Real secrets exist on the developer machine (`backend/.env`, `.do/local/`). | 💡 Confirm they were never committed: `git log --all -- backend/.env .do/local` 🟢; rotate anything that was. |
| ⚠️ | Production database tier is `production: false`. | 💡 Review backup/availability guarantees. |
| ⚠️ | The IP block list is not consulted by floor-device PIN sign-in (`PinLoginView`). Floor devices must already be registered, so the exposure is small. | 💡 Call `refuse_blocked_address` in `PinLoginView` too, for consistency. |
| ✅ | Session cookies, Argon2id, lockouts, re-auth, 2FA, encrypted secrets, private files, enumeration resistance, signed webhooks are all implemented. | — |
