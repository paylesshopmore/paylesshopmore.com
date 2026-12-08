from django.db import models


class DailyReport(models.Model):
    """The morning report for one day (Netherlands calendar date).

    A snapshot: counts, statuses and record numbers as they were when it was
    made. Customer names and message subjects are NOT copied in; they are
    looked up when the report is shown (service.with_names), so a deleted
    account does not live on in old reports.
    """

    # One report per date: a retry updates this row.
    report_date = models.DateField(unique=True)
    generated_at = models.DateTimeField()
    # {"received": {...}, "invoices": {...}, ...}: see sections.py.
    sections = models.JSONField(default=dict)
    # {"all": {"status", "text", "priorities"}, "warehouse": {...}}: see ai.py.
    summary = models.JSONField(default=dict)
    # How many times it has been generated, so retrying stops.
    attempts = models.PositiveSmallIntegerField(default=1)

    class Meta:
        ordering = ["-report_date"]

    def __str__(self):
        return f"Daily report {self.report_date}"
