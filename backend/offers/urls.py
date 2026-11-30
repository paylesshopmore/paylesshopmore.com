"""The customer's offer routes, mounted under /api/ by config/urls.py.

The office's half is routed by staff/urls.py, under /api/staff/offers/.
"""

from rest_framework.routers import DefaultRouter

from . import customer_views

router = DefaultRouter()
# basename: get_queryset is overridden. Gives offer-list and offer-pdf.
router.register("offers", customer_views.MyOfferViewSet, basename="offer")

urlpatterns = router.urls
