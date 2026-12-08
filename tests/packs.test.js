// Font pack tests (SPEC.md §4.7): js/fontpack.js, which builds font packs, and js/zip.js. Browser only: open packs.html.
// A pack built from the default font's frames as a player would make one (rows typed, names known) reads the test frames
// as the shipped pack does; and every contributed pack (data/fonts/index.json, its frames in tests/fonts/<id>/) is built
// again from its frames and reads them. The button downloads every contributed pack, built again.
import { buildPack, checkPack, rowText, shotOf } from "../html/js/fontpack.js";
import { findAll, unpackModel } from "../html/js/rows.js";
import { nameOf, readNames, unpackNames } from "../html/js/snip.js";
import { zip } from "../html/js/zip.js";

let failed = 0;
function eq(actual, expected, name) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`}`);
}
async function dataOf(src) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const c = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height }), g = c.getContext("2d");
  g.drawImage(img, 0, 0);
  return g.getImageData(0, 0, c.width, c.height);
}
const catalog = await (await fetch("/tests/pages/data/catalog.json")).json();
const catalogNames = [...new Set(Object.values(catalog).map((c) => c.name).filter(Boolean))];

// The default font, as a player would teach it: the largest frame with every row typed (its lists have every digit),
// two with small ratios for the small digits it lacks, and frames whose names give more letters.
const MADE = [
  { file: "size-full.png", want: "Chaos Orb", have: "Divine Orb", rows: {
    available: ["363:1 1,089", "362:1 18,824", "360:1 11,160", "356:1 36,668", "355:1 20,590", "<355:1 4,009,739"],
    competing: ["366:1 181", "366.50:1 10", "367:1 97", "368:1 9", "369:1 5", ">369:1 3,028"] } },
  { file: "small-eights-window.png", rows: {
    available: ["130:1 29,250", "129.20:1 50,000", "128.21:1 40,000", "128.11:1 545,100", "124:1 405,852", "<124:1 7,356,470"],
    competing: ["158.68:1 334", "159:1 843", "159.98:1 850", "162.70:1 140", "162.79:1 10,320", ">162.79:1 14,469"] } },
  { file: "small-four-window.png", rows: {
    available: ["103:1 309", "102.17:1 47,000", "100:1 20,200", "98.67:1 888", "94.12:1 9,318", "<94.12:1 67,780"], competing: ["500:1 119"] } },
  { file: "ember-short-prices-window.png", want: "Divine Orb", have: "Grand Eldritch Ember" },
  { file: "one-available-row-window.png", want: "Divine Orb", have: "Wild Crystallised Lifeforce" },
  { file: "sulphur-close-stock-window.png", want: "Divine Orb", have: "Dead Man's Sulphur" },
];
const shots = [];
for (const m of MADE) {
  const shot = shotOf(await dataOf(`snips/${m.file}`), "poe1");
  eq(!!shot, true, `${m.file}: its window is found`);
  if (shot) shots.push({ ...shot, ...m });
}
const t0 = performance.now(), { pack, skipped } = buildPack(shots);
console.log(`     built in ${Math.round(performance.now() - t0)} ms`);
eq(skipped, [], "every name's letters laid out");
for (const [i, r] of checkPack(pack, shots, catalogNames).entries()) eq(r.wrong, [], `${MADE[i].file}: reads back as made`);

// The test frames read with it as with the shipped pack: the same lists, and each name the same or not certain (never
// another): its letters come from a few large frames, the shipped pack's from 111 name boxes at every size.
const shipped = await (await fetch("../html/data/fonts/default.json", { cache: "no-cache" })).json();
const readers = [shipped, pack].map((p) => ({ model: unpackModel(p.rows), names: unpackNames(p) }));
const FRAMES = ["size-2.png", "size-3.png", "size-4.png", "size-5.png", "size-6.png", "size-7.png", "size-8.png", "size-9.png", "size-10.png",
  "size-small-no-available.png", "size-small-no-competing.png", "wide-vivid-lifeforce.png", "firefox-share-1280x960.png", "inv-open-1280x960.png",
  "inv-open-2125x960.png", "stash-open-2125x960.png", "stash-inv-open-1280x960.png", "vivid-small-ratios-window.png", "sulphur-millions-window.png",
  "stock-touching-ratio-window.png", "sparse-row-2371x1334.png", "wild-lifeforce-window.png"];
for (const file of FRAMES) {
  const data = await dataOf(`snips/${file}`), shot = shotOf(data, "poe1");
  const [a, b] = readers.map((r) => {
    const got = findAll(data, shot.lum, r.model, null, "poe1"), n = readNames(shot.lum, got.place, r.names);
    return { lists: [got.available?.map(rowText) ?? null, got.competing?.map(rowText) ?? null], names: [nameOf(n.left, r.names, catalogNames), nameOf(n.right, r.names, catalogNames)] };
  });
  eq(b.lists, a.lists, `${file}: lists as the shipped pack reads them`);
  eq(b.names.map((n, i) => n === null || n === a.names[i]), [true, true], `${file}: names as the shipped pack reads them, or not certain`);
}

// Every contributed pack (tests/fonts/<id>/labels.json: { name, style, shots: [{ file, want, have, rows }] }): the shipped
// one and one built again from its frames (the button's download) both read them back. Not compared byte for byte: a
// pack built in another browser may differ in its last digits.
const index = await (await fetch("../html/data/fonts/index.json", { cache: "no-cache" })).json();
const built = {};
for (const { id } of index.filter((f) => f.id !== "default")) {
  const labels = await (await fetch(`fonts/${id}/labels.json`, { cache: "no-cache" })).json(), mine = [];
  for (const s of labels.shots) mine.push({ ...shotOf(await dataOf(`fonts/${id}/${s.file}`), labels.style), ...s });
  const got = buildPack(mine), ship = await (await fetch(`../html/data/fonts/${id}.json`, { cache: "no-cache" })).json();
  built[`${id}.json`] = JSON.stringify(got.pack);
  for (const [what, pack] of [["shipped", ship], ["built again", got.pack]]) {
    for (const [i, r] of checkPack(pack, mine, catalogNames).entries()) eq(r.wrong, [], `${id} (${what}): ${labels.shots[i].file} reads back`);
  }
}
window.buildPacks = () => built;

// A font pack's zip (js/zip.js): each file stored as it is under its name, then the directory, and the end record
// saying how many there are.
{
  const files = [{ name: "01.png", bytes: Uint8Array.from([137, 80, 78, 71, 1, 2, 3]) }, { name: "labels.json", bytes: new TextEncoder().encode("{}\n") }];
  const bytes = new Uint8Array(await zip(files).arrayBuffer()), view = new DataView(bytes.buffer), end = bytes.length - 22;
  const first = 30 + files[0].name.length, second = first + files[0].bytes.length;
  eq([view.getUint32(0, true), new TextDecoder().decode(bytes.slice(30, first)), [...bytes.slice(first, first + 7)]],
    [0x04034b50, "01.png", [...files[0].bytes]], "zip: the first file stored under its name");
  eq([view.getUint32(second, true), new TextDecoder().decode(bytes.slice(second + 30, second + 30 + 11))], [0x04034b50, "labels.json"], "zip: then the second");
  eq([view.getUint32(end, true), view.getUint16(end + 10, true), view.getUint32(view.getUint32(end + 16, true), true)], [0x06054b50, 2, 0x02014b50],
    "zip: the end record counts 2 files and points at the directory");
}

console.log(failed ? `\n${failed} FAILED` : "\nall passed");
if (failed) document.title = "FAILED";
