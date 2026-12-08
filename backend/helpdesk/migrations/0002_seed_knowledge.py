"""The facts the assistant used to have written into the code, as knowledge
base entries, so an admin can now change them on the AI Helpdesk page.

Only added to an empty knowledge base, so running this twice (or after an
admin has written their own) changes nothing.

Phone and e-mail are not here: they come from the settings.
"""

from django.db import migrations

FACTS = [
    (
        "Warehouse address to use at a webshop's checkout",
        "First name = the customer's own first name, last name = \"Pay less Shop More\", "
        "Hertzstraat 10, 2652 XX Berkel en Rodenrijs, Netherlands.",
    ),
    (
        "Shipping destinations",
        "We ship to Aruba, Bonaire and Curaçao. The booking form also offers Sint Maarten, "
        "Suriname and \"other\" destinations; the online calculator only has prices for Aruba, "
        "Bonaire and Curaçao, so for other places ask for a quote.",
    ),
    (
        "Sea freight and delivery times",
        "For large, heavy or bulky shipments. Days at sea: Aruba about 16 (port Oranjestad), "
        "Curaçao about 17 (Willemstad), Bonaire about 18 (Kralendijk). Customs clearance on the "
        "island takes about a week and a half more.",
    ),
    (
        "Air freight and delivery times",
        "Faster. Hand in by Thursday 12:00 and it flies at the weekend. Clearance takes about 3-4 days.",
    ),
    (
        "Receiving, measuring and delivery",
        "We receive parcels at the warehouse, measure and weigh them and combine them into one "
        "shipment. Our local agent contacts the recipient a few days before arrival and can arrange "
        "delivery to an address.",
    ),
    ("Groupage", "No need to fill a whole container; you share it with others."),
    (
        "Documents customs needs",
        "New goods: the invoice. Used goods: an itemised packing list with values. Vehicles: invoice "
        "or statement of value (motorbikes/scooters from Germany are not accepted).",
    ),
    (
        "Insurance",
        "Goods are NOT insured by default. Transport insurance can be added on the booking form: "
        "premium 1.5% of goods value + shipping costs, minimum EUR 95; excess 1% of the insured "
        "value (min EUR 250, max EUR 750). Glass and pressed-wood items are always excluded.",
    ),
    (
        "Local costs at the destination",
        "Unloading and customs are paid to the local agent and are not in our prices; they cannot be "
        "paid in advance because customs may set the value. Emigrants can import their goods "
        "duty-free if deregistered in the Netherlands and registered on the island.",
    ),
    (
        "Payment",
        "Cash or bank transfer; the full amount before the goods leave Rotterdam. A down payment may "
        "be asked to guarantee a spot on the boat.",
    ),
    (
        "Cars",
        "Bring them to our warehouse in Rotterdam (we do not drive customers' vehicles). Goods may "
        "travel in the car with a packing list. We can deregister the car with the RDW.",
    ),
    (
        "Pick-up from home",
        "Possible; the price depends on volume and place. No standard weekend pick-ups.",
    ),
    (
        "Bookings on the website",
        "Fill in the form on the Booking page, add your orders, agree to the terms and sign. With an "
        "account, your bookings and their status are on your profile page.",
    ),
    (
        "Pre-alerts",
        "A pre-alert tells us a parcel is on its way to our warehouse. Sign in and use the pre-alert "
        "page: give the webshop, the courier and the courier's tracking number. You can follow its "
        "status on your profile page.",
    ),
    (
        "Tracking, invoices and the profile page",
        "After signing in, your profile page shows your shipments with Track & Trace, package photos "
        "and measurements once the warehouse has made them, bookings, quote requests, offers, "
        "invoices (to view or download once we have sent them) and your support tickets. The bell at "
        "the top of the site shows news about your shipments.",
    ),
]


def seed(apps, schema_editor):
    KnowledgeEntry = apps.get_model("helpdesk", "KnowledgeEntry")
    if KnowledgeEntry.objects.exists():
        return
    KnowledgeEntry.objects.bulk_create(
        KnowledgeEntry(question_en=question, answer_en=answer, position=(index + 1) * 10)
        for index, (question, answer) in enumerate(FACTS)
    )


class Migration(migrations.Migration):
    dependencies = [("helpdesk", "0001_initial")]

    operations = [migrations.RunPython(seed, migrations.RunPython.noop)]
