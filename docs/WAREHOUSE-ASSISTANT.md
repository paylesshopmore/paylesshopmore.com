# The warehouse assistant

Help on `/warehouse` for the intake desk. It reads, compares and points things
out; **a person always decides**. Nothing is merged, deleted or linked by itself.

## What it does

| Feature | Where | Rule |
|---|---|---|
| Scan label | Intake sheet, "Shipment" step | Fills only empty boxes (courier, tracking number, recipient, booking/reference). A box it could not read stays empty. The worker checks and saves. |
| Possible duplicates | While typing or scanning on the sheet, and in the list | Same normalised tracking number and the same courier (an unknown courier matches any). |
| Suggested customers | `/warehouse/assign/:sheetId` | Pre-alert or booking tracking number first, then reference numbers. A name alone is marked as weak. |
| Needs invoice | `/warehouse/checks?list=invoices` | Measured, not cancelled or delivered, and no invoice on the package or its booking. A rejected invoice counts as none; draft, waiting and approved show "Invoice in progress"; sent ones drop off. |
| Missing measurements | `/warehouse/checks?list=measurements` | Length, width, height and actual weight, for every line on the sheet. |

## Who may do what

The server checks every request.

- The lists follow the warehouse access switches (intake, measurements,
  invoices). A list somebody may not see is not counted for them either.
- Workers can **flag** a duplicate or say it is **several pieces of one
  shipment**. Only a warehouse manager or the office can settle a flagged one,
  or mark it "not a duplicate" / "duplicate".
- Linking a customer uses the existing assignment rules.

## What is recorded

`IntakeCheck` rows (Django admin, read-only) keep, under the signed-in
account's ID: duplicate decisions, sheets flagged because the customer was
unclear, and corrections to what was read from a label (before, after, read).
Customer links are recorded by the existing assignment history.

## Photos

The label photo is sent to be read and is not stored. Photos for customers
still go through package photo review, as before.

## Setting up

- Run `python manage.py migrate` (adds the matching keys and fills them for
  existing sheets).
- AI label reading needs `OPENAI_API_KEY` in `backend/.env`. Without it the
  label is read on the device, which picks up less.

## Code

- Backend: `backend/warehouse/checks.py`, `matching_keys.py`, `label_ai.py`;
  tests in `test_checks.py`.
- Screens: `frontend/src/pages/Warehouse/` (`CheckCounts.jsx`,
  `WarehouseChecks.jsx`, `DuplicateWarning.jsx`, `AssignCustomer.jsx`) and
  `pages/Dashboard/Intake.jsx`.

The Papiamentu wording needs review by a native speaker.
