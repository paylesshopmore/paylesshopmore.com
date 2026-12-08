"""Is the recipient's address on the island the booking goes to?

There is no list of every street and neighbourhood on the islands, so this does
not try to prove an address right. It catches what is clearly wrong: a Dutch
postcode, a Dutch city, or the name or capital of another destination. Only the
city box is matched against names - Curaçao has streets called after Dutch
cities ("Kaya Rotterdam").
"""

import re
import unicodedata

# "1234 AB": only the Netherlands writes addresses like this.
DUTCH_POSTCODE = re.compile(r"\b[1-9]\d{3} ?[A-Z]{2}\b")

DUTCH_CITIES = {
    "alkmaar", "almere", "amersfoort", "amstelveen", "amsterdam", "apeldoorn", "arnhem",
    "berkel en rodenrijs", "breda", "capelle aan den ijssel", "delft", "den bosch", "den haag",
    "deventer", "dordrecht", "ede", "eindhoven", "emmen", "enschede", "gouda", "groningen",
    "haarlem", "heerlen", "helmond", "hilversum", "hoofddorp", "leeuwarden", "leiden", "lelystad",
    "maastricht", "nijmegen", "oss", "purmerend", "roosendaal", "rotterdam", "s-gravenhage",
    "s-hertogenbosch", "schiedam", "spijkenisse", "the hague", "tilburg", "utrecht", "venlo",
    "vlaardingen", "zaandam", "zoetermeer", "zwolle",
}

# By Booking.Destination: names that can only mean that destination.
ISLAND_NAMES = {
    "AW": {"aruba", "oranjestad", "san nicolas"},
    "BQ": {"bonaire", "kralendijk"},
    "CW": {"curacao", "willemstad"},
    "SX": {"sint maarten", "st maarten", "philipsburg"},
    "SR": {"suriname", "paramaribo"},
}


def _plain(text):
    """Lower case, without accents, apostrophes or double spaces: "'s-Gravenhage " -> "s-gravenhage"."""
    text = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode()
    return " ".join(text.lower().replace("'", "").replace(".", "").replace(",", " ").split())


def address_problem(destination, address, city):
    """"netherlands", "other_island" or None. "other" destinations are not checked."""
    if destination not in ISLAND_NAMES:
        return None
    if DUTCH_POSTCODE.search(f"{address or ''} {city or ''}"):
        return "netherlands"

    town = _plain(city)
    if town in DUTCH_CITIES or town in {"nederland", "netherlands", "holland"}:
        return "netherlands"
    for code, names in ISLAND_NAMES.items():
        if code != destination and town in names:
            return "other_island"
    return None
