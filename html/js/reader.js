// The price reader, in a worker (SPEC.md §4.7): watching hands it each frame to read as a bitmap, so the page never
// waits on a read. Started with the catalog's names and the font to read ({ names, font }); it loads that font pack
// (data/fonts/<font>.json, or for "local", one made in the browser, the `pack` sent with it) and answers { ready } or
// { failed }. { font, pack } reads with another pack from then on. Then each frame ({ id, bitmap, style, last, crops, debug }) is answered with what's in it (`read`).
// A second worker, a helper (this same script, started with { names, helper: true }), reads Competing's rows while
// this one reads the rest, and then the I Have name while this one reads I Want; without it, this one reads it all.
import { cropLum, findWindows, hoverBoxOf, nameBoxes, nameOf, rankNames, readName, toLum, unpackNames } from "./snip.js";
import { findAll, hoverCrop, joinRows, rowsIn, unpackModel } from "./rows.js";

let reader = null, helper = null;
// A font pack's letters and row model, with the catalog's names.
async function packOf(font, all, pack) {
  if (!/^[a-z0-9-]+$/.test(font) || (font === "local" && !pack)) throw new Error(`no font ${font}`);
  const json = font === "local" ? pack : await (await fetch(`/data/fonts/${font}.json`)).json();
  return { names: unpackNames(json), model: unpackModel(json.rows), all };
}
// Reads with another font pack from now on, the helper too.
async function setFont(font, pack) {
  reader = await packOf(font, reader.all, pack);
  if (helper) await helper({ font, pack });
  return { font };
}
onmessage = async ({ data: m }) => {
  if (m.names) {
    try {
      reader = await packOf(m.font, m.names, m.pack);
      if (!m.helper) helper = await startHelper(m.names, m.font, m.pack);
      postMessage({ ready: true });
    } catch (e) {
      postMessage({ failed: String(e) });
    }
    return;
  }
  try {
    postMessage({ id: m.id, ...(m.font ? await setFont(m.font, m.pack) : m.lower ? lower(m) : m.side ? side(m) : await read(m)) });
  } catch (e) {
    postMessage({ id: m.id, failed: String(e) });
  }
};

// The helper, as a function that hands it a frame and resolves to its answer; null if it can't be started. One that dies,
// or doesn't answer within HELPER_WAIT (a read takes a second at most), is let go: what it was asked answers { failed },
// and this worker reads it all itself from then on.
const HELPER_WAIT = 5000;
async function startHelper(names, font, pack) {
  try {
    const worker = new Worker(new URL("./reader.js", import.meta.url), { type: "module" });
    const ok = await new Promise((done) => {
      worker.onmessage = ({ data }) => done(!!data.ready);
      worker.onerror = () => done(false);
      worker.postMessage({ names, font, pack, helper: true });
    });
    if (!ok) { worker.terminate(); return null; }
    let id = 0, gone = false;
    const waiting = new Map();
    const drop = (why) => {
      if (gone) return;
      gone = true;
      worker.terminate();
      helper = null;
      for (const done of waiting.values()) done({ failed: why });
      waiting.clear();
    };
    worker.onmessage = ({ data }) => { waiting.get(data.id)?.(data); waiting.delete(data.id); };
    worker.onerror = worker.onmessageerror = () => drop("helper failed");
    return (msg, transfer) => new Promise((done) => {
      if (gone) { done({ failed: "helper gone" }); return; }
      msg.id = ++id;
      const timer = setTimeout(() => drop("helper timed out"), HELPER_WAIT);
      waiting.set(msg.id, (data) => { clearTimeout(timer); done(data); });
      worker.postMessage(msg, transfer);
    });
  } catch {
    return null;
  }
}

// A frame's pixels (and their luminance), with how long drawing, copying them out and making them grey took. The canvas
// is kept while frames stay one size, and so are grey buffers handed back (`done`): a frame's grey is 8 to 15 MB.
let canvas = null;
const greys = [];
function pixelsOf(bitmap) {
  const t0 = performance.now();
  if (canvas?.width !== bitmap.width || canvas.height !== bitmap.height) canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const g = canvas.getContext("2d", { willReadFrequently: true });
  g.clearRect(0, 0, canvas.width, canvas.height);
  g.drawImage(bitmap, 0, 0);
  bitmap.close();
  const t1 = performance.now(), data = g.getImageData(0, 0, canvas.width, canvas.height), t2 = performance.now();
  const i = greys.findIndex((l) => l.length === data.width * data.height);
  const img = toLum(data, i >= 0 ? greys.splice(i, 1)[0] : undefined), t3 = performance.now();
  return { data, img, at: t3, parts: { draw: t1 - t0, copy: t2 - t1, grey: t3 - t2 } };
}
const done = (img) => greys.length < 2 && greys.push(img.lum);
// Where the window may be: its buttons as found, else where it last was (`last`, when the frame misses it).
const windowsIn = (data, style, last) => {
  const wins = findWindows(data, style);
  return wins.length || !last ? wins : [last];
};

// The helper's parts of a frame, cut out of it by the reader: Competing's rows in the first window's hover box ({ box,
// slots }: hoverCrop's and hoverBoxOf's) as { lines }, and the I Have name ({ box, at, debug }: the box's pixels and
// where the name box is in them) as nameIn's.
const lower = ({ box, slots }) => ({ lines: rowsIn(box, reader.model, slots, [2]) });
const side = ({ box, at, debug }) => nameIn(box, at, debug);
// A name box (`b`, nameBoxes') cut out of the frame, for the helper: { box, at }, `at` the name box in the cut's terms.
const nameCut = (img, b) => ({ box: cropLum(img, b.x0, b.y0, b.x1 - b.x0 + 1, b.y1 - b.y0 + 1),
  at: { ...b, x0: 0, y0: 0, x1: b.x1 - b.x0, y1: b.y1 - b.y0, text: b.text && { ...b.text, at: b.text.at - b.x0 } } });
// The name boxes of a frame from the lists' place: { left (I Want), right (I Have) }, nameBoxes', none without the names.
const boxesOf = (img, place) => (reader.names ? nameBoxes(img, place) : {});
// A name box (`box`, nameBoxes') as the catalog's name ({ name }, null when not certain) and, with `debug`, the nearest
// two (`rank`). A box seen lately isn't read again.
function nameIn(img, box, debug) {
  const seen = box && seenBox(img, box);
  if (seen?.got && (seen.got.rank || !debug)) return seen.got;
  const text = box && readName(img, box);
  const got = { name: (text && nameOf(text, reader.names, reader.all)) || null,
    rank: debug && (text ? rankNames(text, reader.names, reader.all, 2).map((r) => `${r.name} ${r.cost.toFixed(2)}`).join(" / ") : "no box") };
  if (text) seen.got = got;
  else if (seen && !seen.got) boxesSeen.splice(boxesSeen.indexOf(seen), 1); // no text: nothing to remember
  boxesSeen.length = Math.min(boxesSeen.length, NAMES_KEPT);
  return got;
}
// The last NAMES_KEPT name boxes read, with what they read as: a box whose every pixel is within NAME_SAME grey levels
// of one of them, at the same size, reads as it did, without reading it or matching it against the catalog again (the
// game draws a box alike each time; another name, or a cursor over it, changes many pixels by far more). Returns the box
// kept, first in the list ({ size, lum, got }, `got` null for a box new to it).
const NAMES_KEPT = 8, NAME_SAME = 24, boxesSeen = [];
function seenBox(img, b) {
  const size = [b.x1 - b.x0 + 1, b.y1 - b.y0 + 1], { lum } = cropLum(img, b.x0, b.y0, ...size);
  const alike = (k) => k.size[0] === size[0] && k.size[1] === size[1] && k.lum.every((v, i) => Math.abs(v - lum[i]) <= NAME_SAME);
  const i = boxesSeen.findIndex(alike), box = i >= 0 ? boxesSeen.splice(i, 1)[0] : { size, lum, got: null };
  boxesSeen.unshift(box);
  return box;
}

// One frame: { same } when a reading waiting on its second read (`crops`, keyCrops') is still there as it was; else the
// lists (`found`, findAll's), the names as the catalog's (null when not certain; `ranks`, with `debug`, the nearest of
// each), the reading's `crops`, and how long its parts took. Once the window is found, the helper gets Competing's rows
// to read, and once the lists are, the I Have name.
async function read({ bitmap, style, last, crops, debug }) {
  const { data, img, at, parts } = pixelsOf(bitmap);
  try {
    if (crops && sameKeys(img, crops)) return { same: true };
    const wins = windowsIn(data, style, last), help = helper, hover = help && wins.length && hoverBoxOf(img, wins[0]);
    let first = null;
    if (hover) {
      const box = hoverCrop(img, hover), asked = help({ lower: true, box, slots: hover.slots }, [box.lum.buffer]);
      const upper = rowsIn(hoverCrop(img, hover), reader.model, hover.slots, [0, 1]), { lines } = await asked;
      first = upper && lines ? joinRows(upper, lines, wins[0]) : null;
    }
    const found = findAll(data, img, reader.model, wins, style, first);
    const readable = (found.available && found.competing) || found.empty;
    let names = null, ranks = false;
    if (readable && found.place) {
      const boxes = boxesOf(img, found.place), cut = helper && boxes.right && nameCut(img, boxes.right);
      const there = cut && helper({ side: true, ...cut, debug }, [cut.box.lum.buffer]);
      const left = nameIn(img, boxes.left, debug), got = there && await there;
      const right = got && !got.failed ? got : nameIn(img, boxes.right, debug);
      names = [left.name, right.name];
      ranks = debug && [left.rank, right.rank];
    }
    const t4 = performance.now();
    return { found, names, ranks, crops: names?.every(Boolean) ? keyCrops(img, found) : null,
      parts: { ...parts, find: t4 - at } };
  } finally {
    done(img);
  }
}

// What a reading rests on, as pixels: the two name boxes and the first row (its best price) of each list read. A later
// frame whose pixels there are the same (within KEY_SAME grey levels on average) reads the same, so it confirms the
// reading without reading it again; anything else there (a cursor, a new stock) is read as usual.
const KEY_SAME = 6;
function keyCrops(img, found) {
  const p = found.place;
  if (!p) return null;
  const { left, right } = nameBoxes(img, p);
  const firstRow = (y) => y != null && [Math.round(p.x0 - 0.3 * p.pitch), Math.round(y - 0.5 * p.pitch), Math.round(p.x1 - p.x0 + 0.6 * p.pitch), Math.round(p.pitch)];
  const rects = [left && [left.x0, left.y0, left.x1 - left.x0 + 1, left.y1 - left.y0 + 1], right && [right.x0, right.y0, right.x1 - right.x0 + 1, right.y1 - right.y0 + 1],
    ...["available", "competing"].filter((k) => found[k]).map((k) => firstRow(p.firstRows[k]))];
  if (rects.some((r) => !r || r[0] < 0 || r[1] < 0 || r[2] < 1 || r[3] < 1 || r[0] + r[2] > img.w || r[1] + r[3] > img.h)) return null;
  return rects.map((r) => ({ r, lum: cropLum(img, ...r).lum }));
}
function sameKeys(img, crops) {
  if (crops.some(({ r }) => r[0] + r[2] > img.w || r[1] + r[3] > img.h)) return false;
  return crops.every(({ r, lum }) => {
    const now = cropLum(img, ...r).lum;
    let d = 0;
    for (let i = 0; i < lum.length; i++) d += Math.abs(now[i] - lum[i]);
    return d / lum.length <= KEY_SAME;
  });
}
