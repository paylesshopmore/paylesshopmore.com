"""GET /api/staff/daily-report/[?date=YYYY-MM-DD]. Read only."""

from datetime import date

from django.conf import settings
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from staff.permissions import IsStaffOrWarehouseManager

from . import service
from .models import DailyReport

# Dates offered in the picker.
MAX_DATES = 366


class DailyReportView(APIView):
    """Who sees what:

    admins              everything, any date
    office workers      everything, the latest report
    warehouse managers  the warehouse sections, any date
    anybody else        nothing
    """

    permission_classes = [IsStaffOrWarehouseManager]

    def get(self, request):
        user = request.user
        office = user.is_staff
        can_browse = user.is_admin or user.is_warehouse_manager
        latest = DailyReport.objects.order_by("-report_date").first()

        wanted = request.query_params.get("date")
        report = latest
        if wanted:
            try:
                day = date.fromisoformat(wanted)
            except ValueError:
                raise ValidationError({"date": ["Use YYYY-MM-DD."]}) from None
            if not can_browse and (latest is None or day != latest.report_date):
                raise PermissionDenied("Only admins and managers can open earlier reports.")
            report = DailyReport.objects.filter(report_date=day).first()
            if report is None:
                raise NotFound("There is no report for that date.")

        dates = DailyReport.objects.values_list("report_date", flat=True)[:MAX_DATES] if can_browse else []
        return Response(
            {
                "can_browse": can_browse,
                "dates": [day.isoformat() for day in dates],
                "run_time": settings.DAILY_REPORT_TIME,
                # So a scheduled job that stopped is visible on the page.
                "last_generated": latest.generated_at.isoformat() if latest else None,
                "missed": service.missed(latest, service.parse_run_time(settings.DAILY_REPORT_TIME)),
                "report": self._show(report, office) if report else None,
            }
        )

    def _show(self, report, office):
        names = report.sections.keys() if office else service.WAREHOUSE_SECTIONS
        built = {name: report.sections[name] for name in names if name in report.sections}
        return {
            "date": report.report_date.isoformat(),
            "generated_at": report.generated_at.isoformat(),
            "sections": service.with_names(built),
            "summary": report.summary.get("all" if office else "warehouse", {"status": "off"}),
        }
