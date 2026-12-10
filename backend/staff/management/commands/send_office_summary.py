"""E-mail the office's daily summary (staff/daily_summary.py).

    python manage.py send_office_summary                  # about yesterday (the default)
    python manage.py send_office_summary --date 2026-09-14

Meant for the morning: it runs right after the warehouse report in the same
scheduled job (daily-reports in .do/app.yaml). "Waiting now" is counted at the moment
it runs; the activity is the given day's. Goes to the same office staff as
the warehouse report. The AI's "Start with" lines are added when
OPENAI_API_KEY is set; without it the e-mail has only the numbers.
"""

from datetime import date, timedelta

from django.core.management.base import BaseCommand, CommandError
from django.utils import timezone

from notifications import internal_alerts
from staff import daily_summary


class Command(BaseCommand):
    help = "E-mail the office's daily summary: yesterday's activity and what is waiting now."

    def add_arguments(self, parser):
        parser.add_argument("--date", help="The day to report on, YYYY-MM-DD. Default: yesterday.")

    def handle(self, *args, **options):
        if options.get("date"):
            try:
                day = date.fromisoformat(options["date"])
            except ValueError:
                raise CommandError("--date must be YYYY-MM-DD.") from None
        else:
            day = timezone.localdate() - timedelta(days=1)

        if not internal_alerts.is_enabled("daily_office_summary"):
            self.stdout.write("The daily office summary e-mail is switched off; nothing sent.")
            return

        data = daily_summary.build(day)
        body = daily_summary.to_text(data, daily_summary.write_highlights(data))
        internal_alerts.send_alert("daily_office_summary", f"Daily summary {data['date']}", body)

        self.stdout.write(f"Daily summary for {data['date']} sent to the shared inbox.")
