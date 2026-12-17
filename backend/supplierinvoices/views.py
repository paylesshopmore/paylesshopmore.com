"""The supplier invoice API.

Staff (office and admins), under /api/staff/supplier-invoices/ :

    GET    /                       the list: ONE ROW PER SUPPLIER INVOICE
                                   (?booking= ?order= ?status= ?quarter=2026-Q4 ?search=
                                    ?needs_review=1 ?duplicates=1)
    GET    /summary/               totals: ?view=order|quarter|vat &year= &currency= &booking=
    GET    /<id>/                  everything about one invoice
    GET    /<id>/file/             the original PDF (private, served after the check below)
    POST   /<id>/fields/           {"changes": {...}, "reason": "..."}   correct the extraction
    POST   /<id>/acknowledge/      {"code": "recon:vat_sum", "note": "..."}
    POST   /<id>/review/           "the extraction is correct"
    POST   /<id>/reread/           read the PDF again
    POST   /<id>/order/            {"order": 12 | null}   another store on the SAME booking
    POST   /<id>/duplicate/        {"decision": "duplicate"|"not_duplicate", "reason": "..."}
    POST   /<id>/credit-for/       {"invoice": 5 | null}  which invoice a credit note corrects
    POST   /<id>/assessment/       {"addressed_to", "purchaser", "role", "note"}
    GET    /<id>/evidence-candidates/   documents a reviewer may attach as support
    POST   /<id>/adjustments/      {"kind": "refund", "vat_amount": "4.20", "credit_note": 7, "note": ""}
    --- administrators only ---
    POST   /check-upload/          multipart: booking, file   -> exact copies already stored
    POST   /upload/                multipart: booking, file, order?, note?   add a PDF received by e-mail
    POST   /<id>/share/            {"visible": true}   "Zichtbaar voor klant" on or off
    --- authorised reviewers only (admins) ---
    POST   /<id>/confirm-vat/      {"amount", "reason", "documents": [ids], "tax_period"}
    POST   /<id>/withdraw-vat/     {"reason"}
    POST   /<id>/tax-period/       {"tax_period": "2026-Q4"}

The signed-in customer, under /api/bookings/mine/<booking_id>/supplier-invoices/ :

    GET    /                       the invoices they uploaded + the ones an administrator shared (no amounts)
    GET    /<id>/file/             that PDF

Customers never reach /api/staff/. A booking or invoice that is not theirs
answers 404, the same as one that does not exist.
"""

import io
import logging
from datetime import date

from django.http import FileResponse, Http404
from django.shortcuts import get_object_or_404
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.parsers import MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from bookings.models import Booking, BookingOrder
from bookings.serializers import validate_attachment
from staff.permissions import IsStaff

from . import extraction, reports, serializers, services
from .models import SupplierInvoice

logger = logging.getLogger(__name__)


def _answer(call, on_crash=None):
    """Run a service action; turn its errors into 400 / 403 answers.

    Anything unexpected is logged WITH its traceback and answered as a 500 that
    carries a short sentence (never the error itself), so the page can show it
    instead of an HTML error page. `on_crash` lets the caller write the failed
    attempt to the history: the action's own transaction was rolled back, so it
    cannot have written it.
    """
    try:
        return call()
    except services.NotAllowed as error:
        return Response({"detail": str(error)}, status=status.HTTP_403_FORBIDDEN)
    except services.NeedsConfirmation as error:
        # 409: nothing was done. The page asks, then repeats the request with confirm_overwrite.
        return Response({"detail": str(error), "needs_confirmation": True}, status=status.HTTP_409_CONFLICT)
    except services.ReviewError as error:
        return Response({"detail": str(error)}, status=status.HTTP_400_BAD_REQUEST)
    except SupplierInvoice.DoesNotExist:
        raise Http404 from None
    except Exception:  # noqa: BLE001 - the traceback goes to the log, not to the person
        logger.exception("A supplier invoice action failed.")
        if on_crash is not None:
            on_crash()
        return Response(
            {"detail": "The server hit an error and did not do this. Nothing was changed."},
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )


def _upload_inputs(request):
    """The customer, the booking and the file of an administrator's "add supplier invoice" form.

    Both are optional ("Unassigned" is allowed), but a booking must belong to the selected customer:
    that is decided here, on the server, whatever the form showed. Only administrators may upload.
    Returns (booking, customer, uploaded)."""
    if not request.user.is_admin:
        raise PermissionDenied("Only an administrator can add a supplier invoice.")
    customer = booking = None
    if str(request.data.get("customer", "")).isdigit():
        try:
            customer = services._customer_account(int(request.data["customer"]))
        except services.ReviewError as error:
            raise ValidationError({"customer": str(error)}) from None
    if str(request.data.get("booking", "")).isdigit():
        booking = get_object_or_404(Booking, pk=int(request.data["booking"]))
        if customer is not None and booking.user_id != customer.pk:
            raise ValidationError({"booking": "That booking does not belong to the selected customer."})
    uploaded = request.FILES.get("file")
    if uploaded is None:
        raise ValidationError({"file": "Choose the PDF, JPG or PNG you received."})
    if validate_attachment(uploaded) not in ("application/pdf", "image/png", "image/jpeg"):
        raise ValidationError({"file": "Only a PDF, JPG or PNG can be added as a supplier invoice."})
    return booking, customer, uploaded


def pdf_response(invoice):
    """Our stored copy of the PDF. The type is fixed (never taken from the
    upload), the file is sandboxed, and it is only ever served after a view
    checked who is asking."""
    try:
        with invoice.file.open("rb") as handle:
            data = handle.read()
    except (FileNotFoundError, OSError):
        raise Http404("The original document is no longer stored.") from None
    # One of three fixed types, found from the file's own bytes when it was uploaded.
    content_type = invoice.content_type if invoice.content_type in extraction.EXTENSIONS else "application/pdf"
    name = f"invoice-{invoice.pk}{extraction.EXTENSIONS[content_type]}"
    response = FileResponse(io.BytesIO(data), content_type=content_type, as_attachment=False, filename=name)
    response["Content-Disposition"] = f'inline; filename="{name}"'
    response["X-Content-Type-Options"] = "nosniff"
    response["Content-Security-Policy"] = "default-src 'none'; sandbox"
    response["Cache-Control"] = "private, no-store"
    return response


class StaffSupplierInvoiceViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    permission_classes = [IsStaff]
    pagination_class = None

    def get_queryset(self):
        invoices = SupplierInvoice.objects.select_related("booking", "order", "customer")
        params = self.request.query_params
        if params.get("booking", "").isdigit():
            invoices = invoices.filter(booking_id=params["booking"])
        if params.get("order", "").isdigit():
            invoices = invoices.filter(order_id=params["order"])
        if params.get("status") in SupplierInvoice.Status.values:
            invoices = invoices.filter(status=params["status"])
        if params.get("needs_review") == "1":
            invoices = invoices.exclude(status=SupplierInvoice.Status.REVIEWED)
        if params.get("duplicates") == "1":
            invoices = invoices.filter(duplicate_status=SupplierInvoice.DuplicateStatus.SUSPECTED)
        if params.get("currency"):
            invoices = invoices.filter(currency=params["currency"].upper()[:3])
        quarter = params.get("quarter", "")
        if len(quarter) == 7 and quarter[:4].isdigit() and quarter[5] == "Q" and quarter[6] in "1234":
            first = (int(quarter[6]) - 1) * 3 + 1
            invoices = invoices.filter(
                invoice_date__year=int(quarter[:4]), invoice_date__month__gte=first, invoice_date__month__lte=first + 2
            )
        if params.get("customer", "").isdigit():
            invoices = invoices.filter(customer_id=int(params["customer"]))
        if params.get("year", "").isdigit() and len(params["year"]) == 4:
            invoices = invoices.filter(invoice_date__year=int(params["year"]))
        for name, lookup in (("date_from", "invoice_date__gte"), ("date_to", "invoice_date__lte")):
            if params.get(name):
                try:
                    invoices = invoices.filter(**{lookup: date.fromisoformat(params[name])})
                except ValueError:
                    raise ValidationError({name: "Use a date like 2026-05-15."}) from None
        if params.get("ids"):
            # The ticked rows. Still inside every other filter above, so nothing outside them can be reached.
            invoices = invoices.filter(pk__in=[int(part) for part in params["ids"].split(",") if part.strip().isdigit()][:2000])
        from django.db.models import Q

        supplier = params.get("supplier", "").strip()
        if supplier:
            invoices = invoices.filter(Q(supplier_name__icontains=supplier) | Q(supplier_vat_id__icontains=supplier))
        term = params.get("search", "").strip()
        if term:
            invoices = invoices.filter(
                Q(supplier_name__icontains=term)
                | Q(invoice_number__icontains=term)
                | Q(order_reference__icontains=term)
                | Q(customer__email__icontains=term)
                | Q(booking__shipping_number__icontains=term)
            )
        return invoices.prefetch_related("adjustments")

    @action(detail=False, methods=["get"])
    def totals(self, request):
        """The totals of the overview, per currency, over EVERYTHING the filters match (not one page).

        Same filters as the list; `ids=1,2,3` narrows it to the ticked rows; `include_unreviewed=1`
        also counts invoices nobody has checked yet. What was left out is counted, by reason."""
        include = request.query_params.get("include_unreviewed") == "1"
        data = reports.overview_totals(self.get_queryset(), include_unreviewed=include)
        data["selected"] = bool(request.query_params.get("ids"))
        return Response(data)

    def list(self, request):
        services.recover_interrupted()
        return Response([reports.row(invoice) for invoice in self.get_queryset()])

    def retrieve(self, request, pk=None):
        services.recover_interrupted()
        invoice = get_object_or_404(self.get_queryset(), pk=pk)
        return Response(serializers.staff_detail(invoice, request.user))

    def _detail(self, invoice):
        invoice = self.get_queryset().get(pk=invoice.pk)
        return Response(serializers.staff_detail(invoice, self.request.user))

    @action(detail=False, methods=["get"])
    def summary(self, request):
        view = request.query_params.get("view", "order")
        if view not in ("order", "quarter", "vat"):
            raise ValidationError({"view": "One of: order, quarter, vat."})
        year = request.query_params.get("year", "")
        return Response(reports.build(self.get_queryset(), view, year if year.isdigit() else None))

    @action(detail=False, methods=["post"], url_path="check-upload", parser_classes=[MultiPartParser])
    def check_upload(self, request):
        """Before saving: is this exact PDF already stored? The form shows the answer."""
        _booking, _customer, uploaded = _upload_inputs(request)
        copies = services.exact_copies(uploaded.read())
        return Response(
            [
                {
                    "id": copy.pk,
                    "booking_id": copy.booking_id,
                    "shipping_number": copy.booking.shipping_number if copy.booking else "",
                    "original_name": copy.original_name,
                    "uploaded_at": copy.created_at.isoformat(),
                }
                for copy in copies
            ]
        )

    @action(detail=False, methods=["post"], url_path="upload", parser_classes=[MultiPartParser])
    def upload(self, request):
        """An administrator adds a supplier invoice PDF received by e-mail."""
        booking, customer, uploaded = _upload_inputs(request)
        order = None
        if str(request.data.get("order", "")).isdigit():
            if booking is None:
                raise ValidationError({"order": "A store can only be chosen together with a booking."})
            order = get_object_or_404(BookingOrder, pk=int(request.data["order"]), booking=booking)

        def add():
            invoice = services.create_from_email(
                booking, request.user, uploaded, order=order, note=str(request.data.get("note", "")), customer=customer
            )
            response = self._detail(invoice)
            response.status_code = status.HTTP_201_CREATED
            return response

        return _answer(add)

    @action(detail=True, methods=["post"])
    def assign(self, request, pk=None):
        """Body {"customer"?, "booking"?, "order"?, "reason"?}: put the invoice on a booking, move it, or empty = unassigned."""
        data = request.data
        return _answer(
            lambda: self._detail(
                services.assign(
                    int(pk),
                    request.user,
                    customer_id=data.get("customer"),
                    booking_id=data.get("booking"),
                    order_id=data.get("order"),
                    reason=str(data.get("reason", "")),
                )
            )
        )

    @action(detail=False, methods=["get"])
    def customers(self, request):
        """The customer picker of the upload form: accounts matching ?search=, at most 20."""
        if not request.user.is_admin:
            raise PermissionDenied("Only an administrator can add a supplier invoice.")
        from django.contrib.auth import get_user_model
        from django.db.models import Q

        users = get_user_model().objects.filter(is_staff=False, is_warehouse=False, is_active=True)
        term = request.query_params.get("search", "").strip()
        for word in term.split()[:4]:
            users = users.filter(Q(email__icontains=word) | Q(first_name__icontains=word) | Q(last_name__icontains=word))
        return Response(
            [
                {"id": user.pk, "name": services.person(user), "email": user.email}
                for user in users.order_by("first_name", "last_name", "email")[:20]
            ]
        )

    @action(detail=False, methods=["get"], url_path=r"customers/(?P<customer_id>\d+)/bookings")
    def customer_bookings(self, request, customer_id=None):
        """The bookings of ONE customer, with their stores: the second step of the upload form."""
        if not request.user.is_admin:
            raise PermissionDenied("Only an administrator can add a supplier invoice.")
        bookings = Booking.objects.filter(user_id=int(customer_id)).prefetch_related("orders").order_by("-created_at")[:100]
        return Response(
            [
                {
                    "id": booking.pk,
                    "shipping_number": booking.shipping_number,
                    "status": booking.status,
                    "orders": [{"id": order.pk, "shop_name": order.shop_name} for order in booking.orders.all()],
                }
                for booking in bookings
            ]
        )

    @action(detail=True, methods=["post"])
    def share(self, request, pk=None):
        """Body {"visible": true|false}: "Zichtbaar voor klant" on or off."""
        return _answer(
            lambda: self._detail(
                services.set_visibility(
                    int(pk), request.user, bool(request.data.get("visible")), str(request.data.get("reason", ""))
                )
            )
        )

    @action(detail=True, methods=["get"])
    def file(self, request, pk=None):
        return pdf_response(get_object_or_404(self.get_queryset(), pk=pk))

    @action(detail=True, methods=["post"])
    def fields(self, request, pk=None):
        changes = request.data.get("changes")
        if not isinstance(changes, dict):
            raise ValidationError({"changes": "Send the changed fields as an object."})
        return _answer(
            lambda: self._detail(
                services.edit_fields(int(pk), request.user, changes, str(request.data.get("reason", "")))
            )
        )

    @action(detail=True, methods=["post"])
    def acknowledge(self, request, pk=None):
        return _answer(
            lambda: self._detail(
                services.acknowledge_flag(
                    int(pk), request.user, str(request.data.get("code", "")), str(request.data.get("note", ""))
                )
            )
        )

    @action(detail=True, methods=["post"])
    def review(self, request, pk=None):
        return _answer(lambda: self._detail(services.mark_reviewed(int(pk), request.user)))

    @action(detail=True, methods=["post"])
    def reread(self, request, pk=None):
        # 202 Accepted: the reading happens in the background; the page looks again for the result.
        def accepted():
            confirmed = request.data.get("confirm_overwrite") is True
            response = self._detail(services.request_read(int(pk), request.user, confirm_overwrite=confirmed))
            response.status_code = status.HTTP_202_ACCEPTED
            return response

        return _answer(
            accepted,
            on_crash=lambda: services.note_failed_attempt(
                int(pk), request.user, "Read again could not be started (server error). Nothing was changed."
            ),
        )

    @action(detail=True, methods=["post"])
    def order(self, request, pk=None):
        return _answer(
            lambda: self._detail(
                services.set_order(
                    int(pk), request.user, request.data.get("order"), str(request.data.get("reason", ""))
                )
            )
        )

    @action(detail=True, methods=["post"])
    def duplicate(self, request, pk=None):
        return _answer(
            lambda: self._detail(
                services.decide_duplicate(
                    int(pk), request.user, str(request.data.get("decision", "")), str(request.data.get("reason", ""))
                )
            )
        )

    @action(detail=True, methods=["post"], url_path="credit-for")
    def credit_for(self, request, pk=None):
        return _answer(
            lambda: self._detail(services.link_credit_note(int(pk), request.user, request.data.get("invoice")))
        )

    @action(detail=True, methods=["post"])
    def assessment(self, request, pk=None):
        changes = {name: request.data[name] for name in ("addressed_to", "purchaser", "role") if name in request.data}
        note = request.data.get("note")
        return _answer(
            lambda: self._detail(
                services.edit_assessment(int(pk), request.user, changes, str(note) if note is not None else None)
            )
        )

    @action(detail=True, methods=["get"], url_path="evidence-candidates")
    def evidence_candidates(self, request, pk=None):
        invoice = get_object_or_404(self.get_queryset(), pk=pk)
        return Response(
            [
                {
                    "id": document.pk,
                    "name": document.original_name or f"Document {document.pk}",
                    "kind": document.kind,
                    "kind_label": document.get_kind_display(),
                    "created_at": document.created_at.isoformat(),
                }
                for document in services.evidence_candidates(invoice)
            ]
        )

    @action(detail=True, methods=["post"])
    def adjustments(self, request, pk=None):
        def add():
            services.add_adjustment(
                int(pk),
                request.user,
                str(request.data.get("kind", "")),
                request.data.get("vat_amount"),
                request.data.get("credit_note"),
                str(request.data.get("note", "")),
            )
            return self._detail(SupplierInvoice(pk=int(pk)))

        return _answer(add)

    @action(detail=True, methods=["post"], url_path="confirm-vat")
    def confirm_vat(self, request, pk=None):
        documents = request.data.get("documents") or []
        if not isinstance(documents, list):
            raise ValidationError({"documents": "Send a list of document ids."})
        return _answer(
            lambda: self._detail(
                services.confirm_vat(
                    int(pk),
                    request.user,
                    request.data.get("amount"),
                    str(request.data.get("reason", "")),
                    documents,
                    request.data.get("tax_period"),
                )
            )
        )

    @action(detail=True, methods=["post"], url_path="withdraw-vat")
    def withdraw_vat(self, request, pk=None):
        return _answer(
            lambda: self._detail(services.withdraw_vat(int(pk), request.user, str(request.data.get("reason", ""))))
        )

    @action(detail=True, methods=["post"], url_path="tax-period")
    def tax_period(self, request, pk=None):
        return _answer(
            lambda: self._detail(
                services.set_tax_period(int(pk), request.user, str(request.data.get("tax_period", "")))
            )
        )


# ---------------------------------------------------------------- the customer


class _MyBooking:
    """Finds the signed-in customer's own booking, or 404."""

    permission_classes = [IsAuthenticated]

    def booking(self, request, booking_id):
        return get_object_or_404(Booking, pk=booking_id, user=request.user)


def customer_visible(booking):
    """The supplier invoices a customer may see on THEIR booking: what they
    uploaded themselves, plus what an administrator added and then explicitly
    shared ("Zichtbaar voor klant"). Everything else stays staff-only."""
    from django.db.models import Q

    return SupplierInvoice.objects.filter(booking=booking).filter(
        Q(source=SupplierInvoice.Source.CUSTOMER_UPLOAD) | Q(visible_to_customer=True)
    )


class MySupplierInvoiceListView(_MyBooking, APIView):
    """GET: the supplier invoices the signed-in customer may see on one of their own bookings
    (status words and the PDF; no amounts, notes or VAT review)."""

    def get(self, request, booking_id):
        booking = self.booking(request, booking_id)
        invoices = customer_visible(booking).select_related("order")
        return Response([serializers.customer_row(invoice) for invoice in invoices])


class MySupplierInvoiceFileView(_MyBooking, APIView):
    """GET: the customer's own uploaded PDF."""

    def get(self, request, booking_id, invoice_id):
        booking = self.booking(request, booking_id)
        invoice = get_object_or_404(customer_visible(booking), pk=invoice_id)
        return pdf_response(invoice)
