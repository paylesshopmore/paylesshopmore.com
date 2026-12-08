# Changelog

All notable changes to PayLessShopMore, newest first. Format based on
[Keep a Changelog](https://keepachangelog.com/): sections **Added**,
**Changed**, **Fixed**, **Removed**, **Security**, plus **Incidents**.

**How to use it:** add an entry with every release (merge to `main`). When
something breaks, this is the first place to look for "what changed
recently?" — and after an incident, write it down under *Incidents* so the
next person knows.

---

## [Unreleased]

### Added
- Complete developer documentation set in `docs/`: README, INSTALLATION, ARCHITECTURE, FRONTEND, BACKEND, DATABASE, API, SECURITY, FEATURES, TESTING, DEPLOYMENT, TROUBLESHOOTING, CONTRIBUTING, MAINTENANCE, CHANGELOG (checked against the code on 2026-11-26).

---

## History reconstructed from the code (before 2026-11-26)

> ⚠️ This section was **not** taken from Git history (which was not
> available while writing it). It is reconstructed from the database
> migration files, which are named after the feature they introduced, and
> their file dates. Dates are approximate (± a few days). For exact history
> run `git log --oneline` in the repository.

### 2026-11-20 — Online payments and website switches
- **Added:** online invoice payment with Stripe Checkout (`payments`, migration `payments/0001_initial`).
- **Added:** "Pay online" switch (`accounts/0037_pay_online`), editable **About us** page (`0038_about_page`), **maintenance mode** (`0039_maintenance_mode`), About-page switch (`0040_show_about_page`).

### 2026-11-12 / 13 — Login activity, product receipts, order documents
- **Added:** login activity log, map, suspicious-login rules, blocked IPs (`loginactivity/0001_initial`).
- **Added:** product receipts — counting ordered products per delivery (`warehouse/0015_product_receipts`, `bookings/0011_office_received`).
- **Added:** webshop order number, invoice and confirmation requests to the customer (`bookings/0012_…`, `0013_confirmation_request`).

### 2026-11-05 – 11-09 — Booking products and intake workflow
- **Added:** products per webshop order with office price check (`bookings/0009_booking_products`), office e-mail for new bookings (`0010_booking_office_emailed_at`).
- **Added:** intake sheets tied to customers, manager review, intake numbering and freed references (`warehouse/0011`–`0014`).
- **Added:** PIN must-change after a manager-issued PIN; floor account audit events (`accounts/0035`, `0036`).
- **Docs:** Software Developer Handbook volume 1 written.

### 2026-10-19 – 10-26 — Security, tracking, pre-alerts, AI
- **Security:** two-factor sign-in with policy and encrypted secrets (`accounts/0029_two_factor`).
- **Added:** courier tracking with 17TRACK and carrier adapters (`tracking/0001`–`0008`).
- **Added:** customer pre-alerts (`prealerts/0001`, `0002`).
- **Added:** customer numbers (`accounts/0030`, `0031`).
- **Added:** AI document review (`docreview/0001_initial`).
- **Added:** office replies to contact messages and quotes; AI sorting of messages (`enquiries/0002`–`0004`).

### 2026-10-07 – 10-14 — Warehouse sign-in and invoice editor
- **Added:** e-mailed warehouse sign-in codes, floor devices and PINs, floor locations (`accounts/0017`–`0020`, `0025`), warehouse manager role (`0027`).
- **Added:** full invoice editor with ports and charge types (`invoicing/0005_invoice_editor`, `0006_seed_ports_and_charges`); site settings with company details (`accounts/0023`, `0024`).
- **Changed:** e-mail addresses unique regardless of case (`accounts/0022`).

### 2026-09-11 – 09-15 — Warehouse and roles
- **Added:** warehouse app: intake sheets, measurements, packaging, damage, activity (`warehouse/0001`–`0005`).
- **Added:** roles (customer, office, admin, warehouse, driver) and warehouse stages (`accounts/0012`–`0016`); driver proof of delivery (`0015_delivery_confirmation`).

### 2026-09-03 – 09-07 — First version
- **Added:** custom user, addresses, packages (`accounts/0001`), contact and quote forms (`enquiries/0001`), booking form (`bookings/0001`), invoices with review (`invoicing/0001`–`0004`), shipment timeline events (`accounts/0007`, `0008`).

---

## Incidents

Record every production incident here, newest first.

| Date | What broke | Cause | Fix | Follow-up |
|---|---|---|---|---|
| _yyyy-mm-dd_ | _e.g. invoices not sent for 2 hours_ | _Redis broker down_ | _restarted; `rerender_invoices`_ | _add alert on queue_ |

---

## Template for a release entry

```markdown
## [YYYY-MM-DD] — short title

### Added
- …
### Changed
- …
### Fixed
- …
### Security
- …
### Deploy notes
- New environment variables: … (see DEPLOYMENT.md §3)
- Migrations: app/00NN_name — backward compatible? yes/no
- Manual steps after deploy: …
```
