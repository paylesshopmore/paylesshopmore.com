"""Raising a notification, and getting the e-mail on its way.

Called from the two places a customer-visible event actually happens:
Invoice.mark_sent() and PackageViewSet.perform_update(). Functions rather than
post_save signals, for the reasons invoicing/services.py sets out at length —
Package.save() runs for plenty of reasons that are not news, and a signal would
have to guess which ones were.

Every function here follows the same shape: write the row inside the caller's
transaction, then queue the e-mail with transaction.on_commit so the worker
cannot read a notification that has not landed yet.
"""

import logging
from datetime import timedelta

from django.db import transaction

from .models import Notification

logger = logging.getLogger(__name__)


def _queue_email(notification):
    """Hand the e-mail to a worker once the surrounding transaction commits.

    Failures to *queue* are swallowed, for the same reason approving an invoice
    swallows them: this runs from an on_commit hook, after the event it is
    about is already committed, so raising here would report a status change or
    an invoice send as a 500 when it plainly succeeded. The notification row is
    written either way, so the customer still sees it in their profile — only
    the copy in their inbox is lost, and `emailed_at` stays null to say so.
    """

    def send():
        # Imported at call time: tasks.py imports this module's models, and at
        # import time Celery's autodiscovery is still walking the app list.
        from .tasks import send_notification_email

        try:
            send_notification_email.delay(notification.pk)
        except Exception:
            logger.exception(
                "Notification %s was created but its e-mail could not be queued.",
                notification.pk,
            )

    transaction.on_commit(send)


def notify_invoice_sent(invoice):
    """Tell the customer their invoice is ready to download.

    Raised from Invoice.mark_sent(), which is a conditional UPDATE that can only
    succeed once — so this runs exactly once per invoice and needs no guard of
    its own against a second copy.
    """
    package = invoice.package

    # Imported here rather than at module scope: pdf.py imports reportlab, and
    # this module is imported by accounts and staff code that has no business
    # loading a PDF engine to send an e-mail.
    from invoicing.pdf import invoice_number

    notification = Notification.objects.create(
        user=package.user,
        kind=Notification.Kind.INVOICE_SENT,
        invoice=invoice,
        package=package,
        context={
            "invoice_number": invoice_number(invoice),
            "tracking_number": package.tracking_number,
            # Signs the e-mail: the member of staff who made the invoice.
            "employee": invoice.created_by.get_full_name().strip() if invoice.created_by else "",
        },
    )

    _queue_email(notification)
    return notification


def notify_shipment_received(package):
    """Tell the customer the warehouse has their goods.

    The first step of the customer's timeline ("Received at our warehouse",
    accounts/public.py) is the warehouse's own doing rather than a status the
    office sets, so notify_shipment_status never sees it. Called once, by
    accounts.warehouse.move_warehouse_stage, the moment a package is first
    received. Returns the notification, or None for a package with no owner.
    """
    if package.user_id is None:
        return None

    notification = Notification.objects.create(
        user=package.user,
        kind=Notification.Kind.SHIPMENT_STATUS,
        package=package,
        context={
            "tracking_number": package.tracking_number,
            # Not a Package.Status: a step of the public timeline. The e-mail
            # wording and the React app both know it (notifications/messages.py,
            # `notifications.status.received` in translations.js).
            "status": "received",
            "previous_status": package.status,
        },
    )

    _queue_email(notification)
    return notification


def notify_package_photos(customer, package, photo_ids, reference=""):
    """Tell the customer there are new photos of their package: a notification
    on their profile and an e-mail with the photos attached.

    Called when an admin or manager sends them (warehouse/photo_review.py).
    A "shipment status" notification with its own status code, like
    notify_item_received. `package` is None for goods that have only an intake
    number so far. `photo_ids` records which photos were sent, so the e-mail
    attaches exactly those (notifications/tasks.py).
    """
    notification = Notification.objects.create(
        user=customer,
        kind=Notification.Kind.SHIPMENT_STATUS,
        package=package,
        context={
            "tracking_number": package.tracking_number if package else reference,
            "status": "photos_added",
            "photo_ids": photo_ids,
        },
    )

    _queue_email(notification)
    return notification


def notify_item_received(row):
    """Tell the customer an admin confirmed that something they ordered has
    arrived at the warehouse (the "Product ontvangen" / "Bestelling ontvangen"
    buttons on Dashboard -> Bookings, staff/views.py BookingViewSet).

    `row` is a BookingProduct (one item) or a BookingOrder (everything from one
    store). One notification per press: the caller only calls this when the
    press really changed the row from "not received" to "received", so a
    double-click or a retry never produces a second one.

    It is a "shipment status" notification with its own status code, the same
    way courier news is ("courier_delivered", tracking/sync.py). The facts go
    in `context`; the words are made later (notifications/messages.py for the
    e-mail, notificationText.js for the bell). Returns the notification, or
    None when the booking has no customer account (it was sent without
    signing in), so there is nobody to tell.
    """
    # A product knows its order; a store order is the row itself.
    is_product = hasattr(row, "order")
    booking = row.booking
    if booking.user_id is None:
        return None

    package = booking.package
    notification = Notification.objects.create(
        user=booking.user,
        kind=Notification.Kind.SHIPMENT_STATUS,
        package=package,
        context={
            # The shipment's number once there is one, else the booking's.
            "tracking_number": (package.tracking_number if package else booking.shipping_number) or "",
            "status": "item_received" if is_product else "order_received",
            "shop": row.order.shop_name if is_product else row.shop_name,
            # What was received: the product, or the store order's description.
            "item": row.description,
        },
    )

    _queue_email(notification)
    return notification


def _notify_order_document_requested(order, status):
    """Tell the customer the office wants a document for one of their store
    orders. Shared by the two requests below; `status` is the notification's
    own code ("invoice_requested" or "confirmation_requested").

    A "shipment status" notification, like notify_item_received: the facts go in
    `context` (shop, item, and the BOOKING NUMBER so the customer sees which
    booking it is about) and the words are made later - notifications/messages.py
    for the e-mail, notificationText.js for the bell. Returns the notification,
    or None when the booking has no customer account.
    """
    booking = order.booking
    if booking.user_id is None:
        return None

    package = booking.package
    notification = Notification.objects.create(
        user=booking.user,
        kind=Notification.Kind.SHIPMENT_STATUS,
        package=package,
        context={
            "tracking_number": (package.tracking_number if package else booking.shipping_number) or "",
            "status": status,
            "shop": order.shop_name,
            "item": order.description,
            "booking_number": booking.reference,
            # Which store order was asked about, so the office can be shown
            # whether the customer has read THIS request (find_invoice_request).
            "order_id": order.pk,
        },
    )

    _queue_email(notification)
    return notification


def notify_invoice_requested(order):
    """The office is missing the invoice of this store order ("Factuur
    opvragen" on Dashboard -> Bookings). `order` is a BookingOrder."""
    return _notify_order_document_requested(order, "invoice_requested")


def find_invoice_request(order):
    """The notification of the LATEST invoice request for this store order, or
    None. The office uses it to see whether the customer has read the request
    (`read_at`) and whether the e-mail went out (`emailed_at`).

    Requests sent before the order's id was stored in `context` are matched on
    the shop and the item instead - and on the booking number where it has one
    (the oldest notifications do not).
    """
    booking = order.booking
    if order.invoice_requested_at is None or booking.user_id is None:
        return None

    # The notification is made just after the request is stamped. The minute of
    # slack keeps an older request's notification from being taken for this one.
    recent = Notification.objects.filter(
        user_id=booking.user_id,
        context__status="invoice_requested",
        created_at__gte=order.invoice_requested_at - timedelta(minutes=1),
    ).order_by("-created_at")

    for notification in recent:
        context = notification.context
        if "order_id" in context:
            if context["order_id"] == order.pk:
                return notification
        elif (
            context.get("booking_number", booking.reference) == booking.reference
            and context.get("shop") == order.shop_name
            and context.get("item") == order.description
        ):
            return notification
    return None


def notify_confirmation_requested(order):
    """The office asks for the webshop's ORDER CONFIRMATION ("Request Order
    Confirmation"). `order` is a BookingOrder."""
    return _notify_order_document_requested(order, "confirmation_requested")


def notify_shipment_status(package, previous_status):
    """Tell the customer their shipment has moved.

    `previous_status` is what it was before the save, and a status that has not
    actually changed raises nothing — entering a state is the event, being in it
    is not. That is the same before-and-after comparison the caller already
    makes to stamp shipped_at, and the same one that stops every later edit to a
    package from being announced as news.

    Returns the notification, or None when there was nothing to say.
    """
    if package.status == previous_status:
        return None

    notification = Notification.objects.create(
        user=package.user,
        kind=Notification.Kind.SHIPMENT_STATUS,
        package=package,
        context={
            "tracking_number": package.tracking_number,
            "status": package.status,
            "previous_status": previous_status,
        },
    )

    _queue_email(notification)
    return notification
