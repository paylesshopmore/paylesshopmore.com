"""The warehouse mailbox: the mail sent to the warehouse's address, read in
the dashboard by admins and warehouse managers (not the rest of the office:
it is the floor's inbox). Mounted at /api/staff/warehouse-mail/."""

from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers
from rest_framework import status as http_status
from rest_framework.response import Response
from rest_framework.views import APIView

from staff.permissions import IsWarehouseManager

from .models import WarehouseMail


class WarehouseMailSerializer(serializers.ModelSerializer):
    unread = serializers.SerializerMethodField()
    prealert_reference = serializers.CharField(source="prealert.reference", default="", read_only=True)

    class Meta:
        model = WarehouseMail
        fields = [
            "id",
            "to_address",
            "subject",
            "body",
            "status",
            "error",
            "created_at",
            "read_at",
            "unread",
            "prealert",
            "prealert_reference",
        ]
        read_only_fields = fields

    def get_unread(self, obj):
        return obj.read_at is None


class MailListView(APIView):
    """GET: the newest mail first, with how many are unread."""

    permission_classes = [IsWarehouseManager]

    def get(self, request):
        mails = WarehouseMail.objects.select_related("prealert")[:200]
        return Response(
            {
                "unread": WarehouseMail.objects.filter(read_at__isnull=True).count(),
                "results": WarehouseMailSerializer(mails, many=True).data,
            }
        )


class MailReadView(APIView):
    """POST: mark a mail as read (opening it does this)."""

    permission_classes = [IsWarehouseManager]

    def post(self, request, pk):
        mail = get_object_or_404(WarehouseMail, pk=pk)
        if mail.read_at is None:
            WarehouseMail.objects.filter(pk=pk, read_at__isnull=True).update(
                read_at=timezone.now(), read_by=request.user
            )
        return Response(status=http_status.HTTP_204_NO_CONTENT)
