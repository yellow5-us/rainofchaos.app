"""Each game's catalog (names and icons) and gold fees, rebuilt by the hourly job (SPEC.md §1).

The catalog maps every currency id that trades to its name and icon URL. Names come from RePoE's base_items.json
(metadata id -> name); the few cards missing from it are matched from their ids against the trade site's card list.
Icons are GGG CDN URLs from the trade site's static data (name -> image); otherwise from the item's art file in RePoE,
which the CDN also serves (/image/Art/...png); cards without either share the generic card icon. Path of Exile 2 uses
its own exports and trade site; it has no cards, and the CDN doesn't serve its art files by path, so items without a
trade-site image get no icon (the site shows its "?" placeholder).

A currency already in the catalog stays while it trades or the trade site still lists it, so one that isn't trading
this hour keeps its name; one the game retired (neither) is dropped.

Gold fees (gold per unit received, the game's CurrencyExchange GoldPurchaseFee) come from poedb, one page per game, a
row per currency: its name, then the fee ("Chaos Orb 15", "Vivid Crystallised Lifeforce 1/8"). poedb's fee is written
for every currency it lists; one it doesn't list keeps the fee it has; fees of ids no longer in the catalog are dropped.

A source that fails or looks broken (no entries, or a rebuild that would drop more than MAX_DROP of the catalog) raises
SourceError, and the job keeps the files it has.

Local run, without touching S3 (reads the site's files, writes to a folder; default html/data):
    python3 job/catalog.py [poe1|poe2] [out dir]
"""

import html
import json
import re
import urllib.error
import urllib.request

CDN = "https://web.poecdn.com"
CARD_ICON = CDN + "/image/Art/2DItems/Divination/InventoryIcon.png?scale=1"
MAX_DROP = 0.25  # the most of the catalog one rebuild may drop
GAMES = {
    "poe1": {"repoe": "https://repoe-fork.github.io/base_items.json",
             "static": "https://www.pathofexile.com/api/trade/data/static",
             "gold": "https://poedb.tw/us/Currency_Exchange", "art": True,
             "catalog_key": "html/data/catalog.json", "gold_key": "html/data/gold.json"},
    "poe2": {"repoe": "https://repoe-fork.github.io/poe2/base_items.json",
             "static": "https://www.pathofexile.com/api/trade2/data/static",
             "gold": "https://poe2db.tw/us/Currency_Exchange", "art": False,
             "catalog_key": "html/data/poe2/catalog.json", "gold_key": "html/data/poe2/gold.json"},
}


class SourceError(Exception):
    pass


def squash(text):
    return re.sub(r"[^a-z0-9]", "", text.lower())


def build_catalog(old, ids, repoe, static, art=True):
    """The new catalog from the old one, the trading ids, RePoE's base items and the trade site's static data.
    Returns (catalog, report): report lists the ids "added", the names "renamed" ("old -> new"), "dropped" and
    "unnamed" (ids no source names), and the names with "noIcon"."""
    if not repoe or not static.get("result"):
        raise SourceError("RePoE or the trade site's static data is empty")
    names, arts = {}, {}
    for metadata_id, item in repoe.items():
        short = metadata_id.rsplit("/", 1)[-1]
        names.setdefault(short, item.get("name"))
        dds = (item.get("visual_identity") or {}).get("dds_file")
        if dds and art:
            arts.setdefault(short, f"{CDN}/image/{dds.removesuffix('.dds')}.png?scale=1")
    images, cards, listed = {}, {}, set()
    for group in static["result"]:
        for entry in group["entries"]:
            listed.add(entry["text"])
            if entry.get("image"):
                images.setdefault(entry["text"], CDN + entry["image"])
            if group["id"] == "Cards":
                cards[squash(entry["text"])] = entry["text"]

    catalog = {i: c for i, c in old.items() if i in ids or c.get("name") in listed}
    dropped = sorted(c.get("name") or i for i, c in old.items() if i not in catalog)
    if len(dropped) > MAX_DROP * len(old):
        raise SourceError(f"would drop {len(dropped)} of {len(old)} currencies")
    report = {"added": [], "renamed": [], "dropped": dropped, "unnamed": [], "noIcon": []}
    for id_ in sorted(ids):
        is_card = id_.startswith("DivinationCard")
        name = names.get(id_)
        if not name and is_card:  # a few cards are missing from RePoE; match them by name instead
            card = squash(id_.removeprefix("DivinationCard"))
            name = cards.get(card) or cards.get(card.removeprefix("the"))  # ids sometimes add "The"
        if not name:
            report["unnamed"].append(id_)
            continue
        icon = images.get(name) or arts.get(id_) or (CARD_ICON if is_card else None)
        if not icon:
            report["noIcon"].append(name)
        if id_ not in old:
            report["added"].append(id_)
        elif old[id_].get("name") != name:
            report["renamed"].append(f"{old[id_].get('name')} -> {name}")
        catalog[id_] = {"name": name, "icon": icon}
    return catalog, report


def fee(text):
    """"6,250" -> 6250, "1/8" -> 0.125; None for anything else."""
    text = text.strip().replace(",", "")
    if re.fullmatch(r"\d+", text):
        return int(text)
    if m := re.fullmatch(r"(\d+)/(\d+)", text):
        return int(m[1]) / int(m[2])
    return None


def listed_fees(page):
    """poedb's fee rows ({name: fee text}); SourceError when the page has none (its layout changed)."""
    listed = {}
    for name, text in re.findall(r'href="[^"]*">([^<]+)</a><span>([^<]*)</span>', page):
        listed.setdefault(html.unescape(name).strip(), text)
    if not listed:
        raise SourceError("no gold fees on poedb's page (has it changed?)")
    return listed


def build_gold(old, catalog, listed):
    """The new gold list from the old one, the catalog and poedb's rows. Returns (gold, report): report lists the
    names "changed" ("name: old -> new"), the ids "dropped" and the names with "noFee"."""
    gold = {cid: v for cid, v in old.items() if cid in catalog}
    report = {"changed": [], "dropped": sorted(cid for cid in old if cid not in catalog), "noFee": []}
    for cid, item in sorted(catalog.items()):
        value = fee(listed.get(item["name"], ""))
        if value is None:
            report["noFee"].append(item["name"])
            continue
        if cid in gold and gold[cid] != value:
            report["changed"].append(f"{item['name']}: {gold[cid]} -> {value}")
        gold[cid] = value
    return gold, report


def rebuild(game, ids, old_catalog, old_gold, get_json, get_text):
    """Both files for one game ("poe1" or "poe2") and their reports: (catalog, gold, {"catalog": ..., "gold": ...})."""
    cfg = GAMES[game]
    # The small sources first, so one that refuses fails the rebuild before RePoE's 8 MB are fetched.
    static, listed = get_json(cfg["static"]), listed_fees(get_text(cfg["gold"]))
    catalog, cat_report = build_catalog(old_catalog, ids, get_json(cfg["repoe"]), static, cfg["art"])
    gold, gold_report = build_gold(old_gold, catalog, listed)
    return catalog, gold, {"catalog": cat_report, "gold": gold_report}


def trading_ids(rates):
    """Every currency id in a rates.json (or the job's state), in any league."""
    return {x for lg in rates["leagues"].values() for p in lg["pairs"].values() for x in (p["a"], p["b"])}


def getter(user_agent):
    """get_json and get_text for urllib with the job's User-Agent. A source that fails raises SourceError naming it."""
    def get_text(url):
        req = urllib.request.Request(url, headers={"User-Agent": user_agent})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            raise SourceError(f"{url}: HTTP {e.code}") from e
        except (urllib.error.URLError, TimeoutError) as e:
            raise SourceError(f"{url}: {getattr(e, 'reason', e)}") from e
    return (lambda url: json.loads(get_text(url))), get_text


def dump(data):
    return json.dumps(data, indent=0, sort_keys=True, ensure_ascii=False) + "\n"


if __name__ == "__main__":
    import pathlib
    import sys

    args = sys.argv[1:]
    game = args.pop(0) if args and args[0] in GAMES else "poe1"
    out = pathlib.Path(args[0] if args else pathlib.Path(__file__).resolve().parent.parent / "html/data")
    site = "https://rainofchaos.app"
    get_json, get_text = getter(f"rainofchaos/1.0 (+{site})")
    data = "" if game == "poe1" else "/poe2"
    rates = get_json(f"{site}{data}/rates.json")
    catalog, gold, report = rebuild(game, trading_ids(rates), get_json(f"{site}/data{data}/catalog.json"),
                                    get_json(f"{site}/data{data}/gold.json"), get_json, get_text)
    folder = out / "poe2" if game == "poe2" else out
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "catalog.json").write_text(dump(catalog))
    (folder / "gold.json").write_text(dump(gold))
    print(f"{len(catalog)} currencies, {len(gold)} fees -> {folder}")
    print(json.dumps(report, indent=1))
