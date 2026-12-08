"""Make today's daily report (dailyreport/sections.py).

    python manage.py generate_daily_report            # now, whatever the time
    python manage.py generate_daily_report --if-due   # for the scheduled job

Run the second form every 15 minutes. It does nothing until
DAILY_REPORT_TIME (default 08:00) on the Netherlands clock, then makes the
report once. Summer and winter time are handled, and changing the time needs
no change to the schedule. A report that came out incomplete is tried again.
Either way there is one report per date: running again updates it.
"""

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from dailyreport import service


class Command(BaseCommand):
    help = "Make (or update) today's daily report for staff."

    def add_arguments(self, parser):
        parser.add_argument("--if-due", action="store_true", help="Only when it is time and there is work to do.")

    def handle(self, *args, **options):
        if options["if_due"]:
            try:
                run_at = service.parse_run_time(settings.DAILY_REPORT_TIME)
            except ValueError:
                raise CommandError(f"DAILY_REPORT_TIME must be HH:MM, not {settings.DAILY_REPORT_TIME!r}.") from None
            if not service.due(run_at):
                return

        report = service.generate()
        failed = [name for name, section in report.sections.items() if not section.get("available")]
        if failed:
            # A failed run, so the scheduler shows it. The report is saved.
            raise CommandError(f"Report {report.report_date} saved, but unavailable: {', '.join(failed)}.")
        self.stdout.write(f"Daily report for {report.report_date} saved.")
