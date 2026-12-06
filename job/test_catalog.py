import unittest

import catalog
import rates
import test_rates

REPOE = {
    "Metadata/Items/Currency/CurrencyRerollRare": {"name": "Chaos Orb", "visual_identity": {"dds_file": "Art/Chaos.dds"}},
    "Metadata/Items/Threads/ThreadAbyss": {"name": "Abyss Thread", "visual_identity": {"dds_file": "Art/Abyss.dds"}},
    "Metadata/Items/Scarabs/ScarabUber1": {"name": "Horned Scarab of Bloodlines"},
    "Metadata/Items/Currency/OldButListed": {"name": "Still Listed"},
}
STATIC = {"result": [
    {"id": "Currency", "entries": [{"text": "Chaos Orb", "image": "/chaos.png"}, {"text": "Abyss Thread"},
                                   {"text": "Still Listed"}]},
    {"id": "Cards", "entries": [{"text": "Wolf's Legacy", "image": "/wolf.png"}]},
]}
OLD = {"CurrencyRerollRare": {"name": "Chaos Orb", "icon": "x"}, "ScarabUber1": {"name": "Horned Scarab of Bloodlines", "icon": "s"},
       "OldButListed": {"name": "Still Listed", "icon": "l"}, "A": {"name": "A"}, "B": {"name": "B"}, "C": {"name": "C"},
       "D": {"name": "D"}, "E": {"name": "E"}}
TRADING = {"CurrencyRerollRare", "ThreadAbyss", "A", "B", "C", "D", "E"}


class CatalogTests(unittest.TestCase):
    def test_adds_new_ids_with_names_and_icons(self):
        new, report = catalog.build_catalog(OLD, TRADING, REPOE, STATIC)
        self.assertEqual(new["CurrencyRerollRare"], {"name": "Chaos Orb", "icon": "https://web.poecdn.com/chaos.png"})
        self.assertEqual(new["ThreadAbyss"], {"name": "Abyss Thread", "icon": "https://web.poecdn.com/image/Art/Abyss.png?scale=1"})
        self.assertEqual(report["added"], ["ThreadAbyss"])

    def test_drops_retired_and_keeps_listed(self):
        new, report = catalog.build_catalog(OLD, TRADING, REPOE, STATIC)
        self.assertNotIn("ScarabUber1", new)  # not trading, not on the trade site
        self.assertIn("OldButListed", new)  # not trading this hour, but the trade site lists it
        self.assertEqual(report["dropped"], ["Horned Scarab of Bloodlines"])

    def test_refuses_to_drop_too_much(self):
        with self.assertRaises(catalog.SourceError):
            catalog.build_catalog(OLD, {"CurrencyRerollRare"}, REPOE, STATIC)

    def test_refuses_empty_sources(self):
        for repoe, static in (({}, STATIC), (REPOE, {"result": []})):
            with self.assertRaises(catalog.SourceError):
                catalog.build_catalog(OLD, TRADING, repoe, static)

    def test_cards_missing_from_repoe_match_the_trade_site_even_with_the_ids_extra_the(self):
        new, _ = catalog.build_catalog({}, {"DivinationCardTheWolfsLegacy"}, REPOE, STATIC)
        self.assertEqual(new["DivinationCardTheWolfsLegacy"], {"name": "Wolf's Legacy", "icon": "https://web.poecdn.com/wolf.png"})

    def test_reports_unnamed_and_renamed(self):
        old = {**OLD, "ThreadAbyss": {"name": "Thread Abyss", "icon": None}}
        new, report = catalog.build_catalog(old, TRADING | {"Nameless"}, REPOE, STATIC)
        self.assertEqual(report["unnamed"], ["A", "B", "C", "D", "E", "Nameless"])
        self.assertEqual(report["renamed"], ["Thread Abyss -> Abyss Thread"])
        self.assertEqual(new["A"], {"name": "A"})  # kept as it was while no source names it

    def test_poe2_has_no_art_icons(self):
        new, report = catalog.build_catalog({}, {"ThreadAbyss"}, REPOE, STATIC, art=False)
        self.assertEqual(new["ThreadAbyss"]["icon"], None)
        self.assertEqual(report["noIcon"], ["Abyss Thread"])


PAGE = ('<a href="/us/Chaos_Orb">Chaos Orb</a><span>15</span><a href="/us/x">Abyss Thread</a><span>100</span>'
        '<a href="/us/y">Vivid &amp; Lifeforce</a><span>1/8</span>')


class GoldTests(unittest.TestCase):
    def test_reads_poedb_rows(self):
        self.assertEqual(catalog.listed_fees(PAGE), {"Chaos Orb": "15", "Abyss Thread": "100", "Vivid & Lifeforce": "1/8"})
        self.assertEqual([catalog.fee("6,250"), catalog.fee("1/8"), catalog.fee("?")], [6250, 0.125, None])

    def test_an_empty_page_raises(self):
        with self.assertRaises(catalog.SourceError):
            catalog.listed_fees("<html>changed</html>")

    def test_matches_poedb_keeps_unlisted_drops_retired(self):
        names = {"CurrencyRerollRare": {"name": "Chaos Orb"}, "ThreadAbyss": {"name": "Abyss Thread"}, "Q": {"name": "Q"}}
        old = {"CurrencyRerollRare": 10, "Q": 7, "ScarabUber1": 300}
        gold, report = catalog.build_gold(old, names, catalog.listed_fees(PAGE))
        self.assertEqual(gold, {"CurrencyRerollRare": 15, "ThreadAbyss": 100, "Q": 7})
        self.assertEqual(report, {"changed": ["Chaos Orb: 10 -> 15"], "dropped": ["ScarabUber1"], "noFee": ["Q"]})


class DueTests(unittest.TestCase):
    NOW = 1_800_000_000

    def test_an_unknown_id_is_due(self):
        state = {"catalogAt": self.NOW}
        self.assertTrue(rates.catalog_due(state, {"A", "New"}, {"A": {}}, self.NOW))
        self.assertFalse(rates.catalog_due(state, {"A"}, {"A": {}}, self.NOW))

    def test_an_id_the_last_rebuild_could_not_name_waits_for_the_day(self):
        state = {"catalogAt": self.NOW, "catalogUnnamed": ["New"]}
        self.assertFalse(rates.catalog_due(state, {"A", "New"}, {"A": {}}, self.NOW + 3600))
        self.assertTrue(rates.catalog_due(state, {"A", "New"}, {"A": {}}, self.NOW + rates.CATALOG_EVERY))


class GetterTests(unittest.TestCase):
    def test_a_refused_source_is_named(self):
        import urllib.error
        import urllib.request
        real = urllib.request.urlopen

        def refuse(req, timeout):
            raise urllib.error.HTTPError(req.full_url, 403, "Forbidden", {}, None)
        urllib.request.urlopen = refuse
        try:
            with self.assertRaisesRegex(catalog.SourceError, r"^https://poedb.tw/us/Currency_Exchange: HTTP 403$"):
                catalog.getter("ua")[1]("https://poedb.tw/us/Currency_Exchange")
        finally:
            urllib.request.urlopen = real

    def test_the_small_sources_come_first(self):
        asked = []

        def get(url):
            asked.append(url)
            raise catalog.SourceError(url)
        with self.assertRaises(catalog.SourceError):
            catalog.rebuild("poe1", set(), {}, {}, get, get)
        self.assertEqual(asked, [catalog.GAMES["poe1"]["static"]])

class HandlerCatalogTests(unittest.TestCase):
    """The hourly run rebuilds a game's catalog and gold fees in the bucket when due, and keeps them when it can't."""

    run_handler = test_rates.HandlerTests.run_handler

    def setUp(self):
        self.real = catalog.getter
        self.sources = {catalog.GAMES[g][k]: v for g in catalog.GAMES for k, v in (("repoe", REPOE), ("static", STATIC))}
        self.sources.update({catalog.GAMES[g]["gold"]: PAGE for g in catalog.GAMES})
        catalog.getter = lambda ua: (self.sources.__getitem__, self.sources.__getitem__)

    def tearDown(self):
        catalog.getter = self.real

    def bucket(self, state=None, **files):
        """A bucket resuming at the last finished hour, with the catalogs and gold lists given (as objects)."""
        hour = int(rates.time.time()) // rates.HOUR * rates.HOUR - rates.HOUR
        body = rates.json.dumps({**rates.empty_state(), "nextChangeId": hour, **(state or {})}).encode()
        store = {"job/state.json": {"Body": body}, "job/poe2/state.json": {"Body": body}}
        store.update({k: {"Body": rates.json.dumps(v).encode()} for k, v in files.items()})
        return hour, store

    def files(self, names=None, gold=None):
        return {f"html/data/{p}catalog.json": names or {"CurrencyRerollRare": {"name": "Chaos Orb"}} for p in ("", "poe2/")} | \
            {f"html/data/{p}gold.json": gold or {} for p in ("", "poe2/")}

    def test_new_currency_rebuilds_both_files(self):
        hour, store = self.bucket(**self.files(gold={"CurrencyRerollRare": 10}))
        result, written, log = self.run_handler(pages={hour: [test_rates.market("Covens", test_rates.C, "Metadata/Items/Threads/ThreadAbyss", 5, 1)]},
                                                store=store)
        self.assertEqual(result["failed"], [])
        names = rates.json.loads(written["html/data/catalog.json"])
        self.assertEqual(names["ThreadAbyss"]["name"], "Abyss Thread")
        self.assertEqual(rates.json.loads(written["html/data/gold.json"]), {"CurrencyRerollRare": 15, "ThreadAbyss": 100})
        self.assertEqual(store["html/data/catalog.json"]["CacheControl"], "max-age=300")
        state = rates.json.loads(store["job/state.json"]["Body"])
        self.assertGreater(state["catalogAt"], 0)
        self.assertTrue(any('"catalog": {"currencies": 2' in line for line in log))

    def test_nothing_new_within_the_day_leaves_them(self):
        now = int(rates.time.time())
        names = {"CurrencyRerollRare": {"name": "Chaos Orb"}, "CurrencyModValues": {"name": "Divine Orb"}}
        hour, store = self.bucket({"catalogAt": now}, **self.files(names))
        result, written, _ = self.run_handler(pages={hour: [test_rates.market("Covens", test_rates.C, test_rates.D, 5, 1)]}, store=store)
        self.assertEqual(result["failed"], [])
        self.assertFalse([k for k in written if k.startswith("html/data/")])

    def test_a_broken_source_keeps_the_files(self):
        self.sources[catalog.GAMES["poe1"]["gold"]] = "<html>changed</html>"
        hour, store = self.bucket(**self.files())
        result, written, log = self.run_handler(pages={hour: [test_rates.market("Covens", test_rates.C, "Metadata/Items/Threads/ThreadAbyss", 5, 1)]},
                                                store=store)
        self.assertEqual(result["failed"], ["poe1/catalog"])
        self.assertNotIn("html/data/catalog.json", written)
        self.assertIn("html/rates.json", written)
        self.assertIn("html/data/poe2/catalog.json", written)  # the other game still rebuilds
        self.assertTrue(any('"catalog": "kept"' in line for line in log))

    def test_never_starts_a_catalog_from_nothing(self):
        hour, store = self.bucket()
        result, written, _ = self.run_handler(pages={hour: [test_rates.market("Covens", test_rates.C, test_rates.D, 5, 1)]}, store=store)
        self.assertEqual(result["failed"], ["poe1/catalog", "poe2/catalog"])
        self.assertFalse([k for k in written if k.startswith("html/data/")])


if __name__ == "__main__":
    unittest.main()
