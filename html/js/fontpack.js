// Font packs (SPEC.md §4.7): what the price reader knows about a font, built from frames of the game in that font whose
// pair and rows are known. Used by Font Pack (#/font-pack, js/fontpage.js) and by the tests (tests/packs.html), which build
// each pack from its frames in tests/fonts/<id>/. Nothing here needs the font itself: the window is found by its
// buttons, and the rows, banners, column heads and name boxes sit at fixed places in it.
import { clean, learn, learnNames, packGlyphs, packModel, packNames, takeMasters, unpackGlyphs } from "./learn.js";
import { AT, bannerOf, cropLum, findWindows, headsOf, nameBoxes, nameOf, nameText, readNames, toLum, unpackNames } from "./snip.js";
import { findAll, unpackModel } from "./rows.js";

// The characters a pack needs from the rows, and a row as typed: "363:1 1,089", "<355:1 4,009,739" (the "worse than"
// row's arrow first), "1:2.90 19".
export const ROW_CHARS = [..."0123456789.,:<>"];
export const ROW_FORMAT = /^[<>]?\d+(\.\d+)?:\d+(\.\d+)? \d{1,3}(,\d{3})*$/;
// A read row as typed.
export const rowText = (r) => `${r.want.text}:${r.have.text} ${r.stock.toLocaleString("en-US")}`;

// A frame (ImageData) as a shot: its window in the game's `style` ("poe1" or "poe2"), or null when there's none.
export function shotOf(data, style) {
  const win = findWindows(data, style)[0];
  return win ? { data, lum: toLum(data), win, style } : null;
}

// Where a shot's lists are: the window's span, its row spacing and each list's first row (its baseline).
function placeOf({ win }) {
  const span = win.right - win.left, lay = win.at ?? AT;
  return { span, mid: (win.left + win.right) / 2, P: lay.pitch * span,
    first: { available: win.y + lay.available * span, competing: win.y + lay.competing * span } };
}
// Slots per list: 5 prices and the "worse than" row.
export const SLOTS = 6;
// One row's strip, from 0.72 of a row spacing above its baseline to a quarter below (its text reaches about half a
// spacing up, its commas a little below): as { x, y, w, h } in the frame.
export function rowBox(shot, list, k) {
  const { span, mid, P, first } = placeOf(shot);
  const y = first[list] + k * P;
  return { x: Math.round(mid - 0.19 * span), y: Math.round(y - 0.72 * P), w: Math.round(0.38 * span), h: Math.round(0.97 * P) };
}
const cropOf = (shot, b) => cropLum(shot.lum, b.x, b.y, b.w, b.h);
// The hover box's lists, as one strip from Available's banner to below Competing's last row.
function listsBox(shot) {
  const { span, mid, P, first } = placeOf(shot);
  const y0 = Math.round(first.available - 2 * P), y1 = Math.round(first.competing + (SLOTS - 0.5) * P);
  return { x: Math.round(mid - 0.19 * span), y: y0, w: Math.round(0.38 * span), h: y1 - y0 };
}
// A shot's rows as typed, by place: [[list, k, text], ...].
const typed = (s) => ["available", "competing"].flatMap((list) => (s.rows?.[list] ?? []).map((text, k) => [list, k, text]).filter(([, , t]) => t));

// What a pack still needs: the row characters and the name letters (of `letters`, those the names to read use) that
// no shot's typed rows or names have.
export function missing(shots, letters) {
  const rows = new Set(shots.flatMap((s) => typed(s).flatMap(([, , t]) => [...t.replace(/ /g, "")])));
  const names = new Set(shots.flatMap((s) => [...`${s.want ?? ""}${s.have ?? ""}`.replace(/ /g, "")]));
  return { rows: ROW_CHARS.filter((c) => !rows.has(c)), letters: [...letters].filter((c) => !names.has(c)) };
}

// A pack from shots ({ data, lum, win, style, want, have, rows: { available: [text or "", ...], competing } }): the line
// reader's examples from every typed row, cut by place; the masters from the shot with the most typed rows (the largest
// of those), and from the others the characters it lacks; the banners and column heads from that shot; the letters
// from every shot's name boxes. Returns { pack, skipped } (skipped: names whose letters couldn't be laid out).
export function buildPack(shots) {
  const glyphs = [];
  for (const s of shots) for (const [list, k, text] of typed(s)) learn(cropOf(s, rowBox(s, list, k)), [[text]], glyphs);
  const lines = unpackGlyphs(packGlyphs(clean(glyphs)));
  const ranked = [...shots].sort((a, b) => typed(b).length - typed(a).length || placeOf(b).span - placeOf(a).span);
  const mastersOf = (s) => {
    const got = takeMasters(cropOf(s, listsBox(s)), typed(s).map(([, , t]) => t), lines);
    return { ...got, P: got.P ?? placeOf(s).P };
  };
  const main = ranked[0], model = mastersOf(main);
  // Characters (at each size) the main shot lacks, from the others.
  const key = (m) => `${m.ch}${m.small ? "s" : ""}`;
  const have = new Set(model.masters.map(key));
  model.more = [];
  for (const s of ranked.slice(1)) {
    const got = mastersOf(s), add = got.masters.filter((m) => !have.has(key(m)));
    if (!add.length || !got.H) continue;
    add.forEach((m) => have.add(key(m)));
    model.more.push({ ...got, masters: add });
  }
  const { first } = placeOf(main);
  model.banners = { available: bannerOf(main.lum, main.win, first.available), competing: bannerOf(main.lum, main.win, first.competing) };
  model.heads = { [main.style]: headsOf(main.lum, main.win, first.available) };
  const samples = shots.flatMap((s) => {
    const boxes = nameBoxesOf(s);
    return [[boxes.left, s.want], [boxes.right, s.have]].filter(([b, name]) => b && name).map(([b, name]) => ({ text: nameText(s.lum, b), name }));
  });
  const names = learnNames(samples);
  return { pack: { names: packNames(names), rows: packModel(model) }, skipped: names.skipped };
}
// A shot's I Want and I Have boxes ({ left, right }, each { x0, y0, x1, y1 } or null), found from the window alone.
export const nameBoxesOf = (s) => nameBoxes(s.lum, nameplace(s));
// The lists' place, as the name boxes are found from it.
function nameplace(s) {
  const { first, P } = placeOf(s);
  return { firstY: first.available, pitch: P, win: { left: s.win.left, right: s.win.right, button: s.win.button } };
}

// Each shot read back with a pack, among `names` (the catalog's): its names and every typed row must read as given.
// Returns per shot { ok, names: [want, have] read, wrong: [what read differently] }.
export function checkPack(pack, shots, names) {
  const model = unpackModel(pack.rows), letters = unpackNames(pack);
  return shots.map((s) => {
    const got = findAll(s.data, s.lum, model, [s.win], s.style), wrong = [];
    const read = readNames(s.lum, got.place ?? nameplace(s), letters);
    const pair = [nameOf(read.left, letters, names), nameOf(read.right, letters, names)];
    if (s.want && pair[0] !== s.want) wrong.push(`I Want reads as ${pair[0] ?? "no name for certain"}`);
    if (s.have && pair[1] !== s.have) wrong.push(`I Have reads as ${pair[1] ?? "no name for certain"}`);
    for (const list of ["available", "competing"]) {
      const want = s.rows?.[list] ?? [], read = (got[list] ?? []).map(rowText);
      // The "worse than" row isn't in what's read (its arrow is dropped): its text is checked without it.
      const name = list === "available" ? "Available Trades" : "Competing Trades";
      want.forEach((t, k) => { if (t && !/^[<>]/.test(t) && read[k] !== t) wrong.push(`${name} row ${k + 1} reads as ${read[k] ?? "nothing"}`); });
    }
    return { ok: !wrong.length, names: pair, wrong };
  });
}
