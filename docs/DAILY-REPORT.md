# The daily report

A saved report for staff, made every morning and shown on the dashboard's
Overview. It only reads: replies, invoices and record changes happen on the
pages its rows link to.

## Turning it on

1. `python manage.py migrate`
2. Add a scheduled job that runs **every 15 minutes**:

       python manage.py generate_daily_report --if-due

   (In `.do/app.yaml` it is written out, commented, as `daily-report`.)
   It does nothing until 08:00 on the Netherlands clock (`Europe/Amsterdam`,
   summer and winter time included), then makes the report once. If a part
   failed, later runs try again, four times in all.

To make one by hand: `python manage.py generate_daily_report`. Running twice
on one day updates that day's report.

| Setting (environment) | Default | Meaning |
|---|---|---|
| `DAILY_REPORT_TIME` | `08:00` | When it is made, Netherlands time |
| `DAILY_REPORT_PAYMENT_DAYS` | `14` | A sent, unpaid invoice is overdue after this |
| `DAILY_REPORT_TRACKING_STALE_HOURS` | `72` | Older courier data is "Tracking needs checking" |
| `OPENAI_API_KEY` | | Needed for the written summary only |

## What the six numbers count

| Section | Rule |
|---|---|
| Packages received yesterday | Shipments by receipt time, midnight to midnight Netherlands time. Goods with only an intake sheet count by the sheet's receipt date, or the day it was started. |
| Pending invoices | Draft, sent back for changes, awaiting approval, approved but not sent. Overdue payments are listed apart and not in this number. |
| Unanswered messages | Contact messages and support tickets not marked handled, with no e-mailed staff reply since the customer last wrote. AI chat answers, automatic mails and replies that failed to send do not count. Quote requests and AI chats without a ticket are not included. |
| Unassigned packages | The warehouse's "Unassigned" list. A suggested customer changes nothing. |
| Delayed shipments | The courier reports a delay, or the expected date has passed and it is not delivered. With no or old tracking it is "Tracking needs checking" instead, counted apart. Shipments that arrived at the destination and await handover are not delayed. |
| Bookings requiring attention | Not yet confirmed; no invoice/receipt, no declared value or missing emigration papers (the customs check); a promised packing list that is not there; missing measurements. |

A part that cannot be read is shown as **unavailable**, never as zero.

## Who sees what

| Account | Report | Earlier dates |
|---|---|---|
| Admin | Everything | Yes |
| Office worker | Everything | No: the latest only |
| Warehouse manager (`/dashboard/daily-report`) | Received, unassigned, delayed | Yes |
| Anybody else | Nothing | |

## The summary

The AI gets counts only, no names, message text or record numbers. Its text is
dropped if it contains a figure that was not given to it. It is written in
English. If it fails, the report shows without it.

## What is stored

One row per date (`dailyreport.DailyReport`): counts, statuses, record numbers
and ids. Customer names and message subjects are looked up when the report is
opened, so deleting an account also removes the name from old reports.

Code: `backend/dailyreport/`, `frontend/src/pages/Dashboard/DailyReport.jsx`.
