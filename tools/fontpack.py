"""Add a font pack from the Font Pack page's zip (SPEC.md §4.7): its frames and labels go to tests/fonts/<id>/, its pack
to html/data/fonts/<id>.json, and its name to html/data/fonts/index.json. The id is the font's name in lower case with
dashes ("Fira Sans" -> fira-sans) unless --id says otherwise; --replace replaces a pack of that id.
Then run the packs tests, which build the pack again from its frames and read them back with it:
    python3 tools/fontpack.py add <zip> [--id ID] [--replace]
    python3 tools/pagecheck.py --suite packs
"""

import argparse
import json
import pathlib
import re
import shutil
import sys
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
FONTS = ROOT / "html/data/fonts"
FRAMES = ROOT / "tests/fonts"


def slug(name):
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


def add(path, given_id=None, replace=False):
    with zipfile.ZipFile(path) as z:
        try:
            labels, pack = json.loads(z.read("labels.json")), json.loads(z.read("pack.json"))
        except KeyError as e:
            sys.exit(f"{path}: not a font pack ({e.args[0]})")
        name, style, shots = labels.get("name", "").strip(), labels.get("style"), labels.get("shots") or []
        if not name or style not in ("poe1", "poe2") or not shots or not {"names", "rows"} <= pack.keys():
            sys.exit(f"{path}: its labels.json or pack.json isn't a font pack's")
        # Only the frames the labels name, each a plain file name: nothing else in the zip is written anywhere.
        files = [s.get("file", "") for s in shots]
        if bad := [f for f in files if not re.fullmatch(r"\d{2,3}\.png", f) or f not in z.namelist()]:
            sys.exit(f"{path}: frames missing or misnamed: {', '.join(bad)}")
        font_id = given_id or slug(name)
        if not re.fullmatch(r"[a-z0-9-]+", font_id) or font_id in ("default", "local"):
            sys.exit(f"can't use the id {font_id!r}: pass another with --id")
        index_path = FONTS / "index.json"
        index = json.loads(index_path.read_text())
        if any(f["id"] == font_id for f in index) and not replace:
            sys.exit(f"there's already a font pack {font_id!r}: pass --replace to replace it, or --id for another id")
        dest = FRAMES / font_id
        if dest.exists():
            shutil.rmtree(dest)
        dest.mkdir(parents=True)
        for f in files:
            (dest / f).write_bytes(z.read(f))
    (dest / "labels.json").write_text(json.dumps(labels, indent=1) + "\n")
    (FONTS / f"{font_id}.json").write_text(json.dumps(pack, separators=(",", ":")) + "\n")
    index = [f for f in index if f["id"] != font_id] + [{"id": font_id, "name": name}]
    index_path.write_text("[\n" + ",\n".join(f"  {json.dumps(f)}" for f in index) + "\n]\n")
    print(f"{name} ({style}): {len(files)} frames -> {dest.relative_to(ROOT)}, pack -> html/data/fonts/{font_id}.json")
    print("Now: python3 tools/pagecheck.py --suite packs")


def main():
    p = argparse.ArgumentParser(description="Add a font pack from the Font Pack page's zip.")
    sub = p.add_subparsers(dest="cmd", required=True)
    a = sub.add_parser("add", help="add a font pack's zip")
    a.add_argument("zip")
    a.add_argument("--id", help="the pack's id (default: its name, lower case with dashes)")
    a.add_argument("--replace", action="store_true", help="replace a pack with that id")
    args = p.parse_args()
    add(args.zip, args.id, args.replace)


if __name__ == "__main__":
    main()
