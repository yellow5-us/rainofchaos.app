// Font Pack (#/font-pack, SPEC.md §4.7): the player shares the game's window and shows the pairs listed, each saved as
// it holds still with both lists showing; types what the rows say; and builds the pack (js/fontpack.js). It's read back
// against every pair saved, can be used in this browser at once (the import window's Font lists it), and downloads as a
// zip (the frames, their labels and the pack) to send in by a Font Pack issue or a PR.
// The page is drawn from `state` by the app's render (fontPackPage), so a redraw keeps everything; while sharing, its
// parts change without one.
import { buildPack, checkPack, missing, nameBoxesOf, ROW_FORMAT, rowBox, shotOf, SLOTS } from "./fontpack.js";
import { zip } from "./zip.js";

const ISSUE = "https://github.com/yellow5-us/rainofchaos.app/issues/new?template=font-pack.yml";
// What the import window reads: the pack made here.
const LOCAL_PACK_KEY = "rainofchaos:font-pack";
const LOOK_EVERY = 300;
const LISTS = ["available", "competing"];
const CHECK = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const RETRY = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12a7 7 0 1 1-2.05-4.95"/><path d="M19.5 4v4h-4"/></svg>`;

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
// The app's: { game, render, icon(id), nameOf(id), names() (the catalog's), league() (its rates), hubs(), windowName,
// fontsChanged(), fonts() (the fonts the reader knows, [{ id, name }]), fontId() (the one picked), pickFont(id) }.
let app = null;
const state = { name: "", pairs: null, shots: [], at: 0, watch: null, status: "", built: null, used: "" };

export function setupFontPack(env) { app = env; }

// The pairs to show, as ids: the hubs first (their lists have every digit), then the busiest currencies whose names have
// letters not seen yet, until every letter of the game's currency names is in one, each against the first hub.
function choosePairs() {
  const volume = {};
  for (const p of Object.values(app.league()?.pairs ?? {})) { volume[p.a] = (volume[p.a] ?? 0) + (p.dayA ?? 0); volume[p.b] = (volume[p.b] ?? 0) + (p.dayB ?? 0); }
  const named = new Set(app.names()), [hub, other] = app.hubs();
  const busiest = Object.keys(volume).filter((id) => !app.hubs().includes(id) && named.has(app.nameOf(id))).sort((a, b) => volume[b] - volume[a]);
  const seen = new Set([...`${app.nameOf(hub)}${app.nameOf(other)}`]), pairs = [[hub, other]];
  const gain = (id) => new Set([...app.nameOf(id)].filter((c) => c !== " " && !seen.has(c))).size;
  for (;;) {
    const next = busiest.reduce((best, id) => (gain(id) > (best ? gain(best) : 0) ? id : best), null);
    if (!next) break;
    [...app.nameOf(next)].forEach((c) => seen.add(c));
    pairs.push([next, hub]);
  }
  return pairs;
}
const letters = () => new Set(app.names().flatMap((n) => [...n.replace(/ /g, "")]));
const savedFor = (i) => state.shots.find((s) => s.pair === i);

// ---------- the page ----------
export function fontPackPage() {
  if (!state.shots.length) state.pairs = choosePairs(); // the league's busiest, until a pair is saved
  const sharing = !!state.watch;
  return `<article class="guide font-pack">
    <section>
      <h2>Currently Supported Fonts</h2>
      <p>Pick the font your game uses.</p>
      <ul class="fp-fonts" id="fp-fonts">${app.fonts().map((f) => `<li><label><input type="radio" name="fp-font" value="${esc(f.id)}"${f.id === app.fontId() ? " checked" : ""}> ${esc(f.name)}</label></li>`).join("")}</ul>
    </section>
    <section>
      <h2>Your font</h2>
      <p>Does your game use another font? Teach it to the price reader here.</p>
      <p class="fp-start"><label>Font name <input id="fp-name" type="text" value="${esc(state.name)}" placeholder="Fira Sans" autocomplete="off"></label>
        <button type="button" id="fp-share">${sharing ? "Stop Sharing" : `Share ${esc(app.windowName)}`}</button></p>
      <p id="fp-status" class="muted" role="status">${esc(state.status)}</p>
    </section>
    <section>
      <h2>Pairs</h2>
      <p>In the game, open each pair in the <b>Currency Exchange</b>. Hover over <b>Market Ratio</b> and hold <b>Alt</b> until it's saved.</p>
      <table class="fp-pairs" id="fp-pairs">${pairRows()}</table>
    </section>
    <section>
      <h2>Prices</h2>
      <div id="fp-prices">${prices()}</div>
    </section>
    <section>
      <h2>Finish</h2>
      <div id="fp-finish">${finish()}</div>
    </section>
  </article>`;
}
function pairRows() {
  return state.pairs.map(([want, have], i) => {
    const saved = savedFor(i), now = !saved && i === state.at;
    // A saved pair shows its frame's two name boxes, to check it's the pair asked for.
    const box = (src, side) => (src ? `<img src="${src}" alt="${side} as saved">` : `<span class="muted">${side} not found</span>`);
    // Saved: a green check, then the button to save it again; not yet: an empty box.
    return `<tr class="${now ? "fp-now" : ""}"><td>${app.icon(want)} ${esc(app.nameOf(want))}</td><td>${app.icon(have)} ${esc(app.nameOf(have))}</td>
      <td class="fp-state">${saved ? `<span class="fp-check on" role="img" aria-label="Saved" title="Saved">${CHECK}</span><button type="button" class="fp-again" data-fp-again="${i}" title="Save again" aria-label="Save again">${RETRY}</button>`
        : `<span class="fp-check" role="img" aria-label="Not saved yet" title="Not saved yet"></span>`}</td>
      <td class="fp-boxes">${saved ? `${box(saved.names[0], "I Want")}${box(saved.names[1], "I Have")}` : ""}</td></tr>`;
  }).join("");
}
function prices() {
  if (!state.shots.length) return `<p class="muted">Each pair you save shows here, to type its prices.</p>`;
  const need = missing(typedShots(), letters()).rows;
  return `<p>Type what each row says, as <b>363:1 1,089</b>. A list's last row starts with its arrow, as <b>&lt;355:1 4,009,739</b>. Skip any you like.</p>
    ${need.length ? `<p class="fp-need">Still needed: ${need.map((c) => `<b>${esc(c)}</b>`).join(" ")}</p>` : `<p class="fp-saved">That's every character.</p>`}
    ${state.shots.map((s, i) => `<div class="fp-shot"><h3>${app.icon(s.ids[0])} ${esc(s.want)} / ${app.icon(s.ids[1])} ${esc(s.have)}</h3>
      ${LISTS.map((list) => `<table class="fp-rows"><tr><th colspan="2">${list === "available" ? "Available Trades" : "Competing Trades"}</th></tr>
        ${s.rows[list].map((text, k) => `<tr><td><img src="${s.images[list][k]}" alt=""></td><td><input type="text" id="fp-row-${i}-${list}-${k}"
          data-fp-row="${i}|${list}|${k}" value="${esc(text)}" autocomplete="off" spellcheck="false" aria-label="${list === "available" ? "Available" : "Competing"} row ${k + 1}"${rowOk(list, k, text.trim()) ? "" : ` aria-invalid="true"`}></td></tr>`).join("")}</table>`).join("")}</div>`).join("")}`;
}
function finish() {
  if (!state.shots.length) return `<p class="muted">Save a pair and type its prices first.</p>`;
  const b = state.built, why = buildBlocked();
  return `<p><button type="button" id="fp-build"${why ? ` disabled title="${esc(why)}"` : ""}>Build Font Pack</button></p>
    ${!b ? "" : `<p>${b.bad.length ? "These didn't read back as typed:" : "Every pair reads back as typed."}</p>
      ${b.bad.length ? `<ul>${b.bad.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
      <p><button type="button" id="fp-use">Use in This Browser</button> <a id="fp-download" class="button" href="${b.url}" download="${esc(b.file)}">Download</a></p>
      <p>To add it for everyone, <a href="${ISSUE}" target="_blank" rel="noopener">open a Font Pack issue</a> and attach the download.</p>
      ${state.used ? `<p class="muted" role="status">${esc(state.used)}</p>` : ""}`}`;
}
// Why Build Font Pack can't be clicked yet, or "".
const buildBlocked = () => (!state.name.trim() ? "Name the font first"
  : missing(typedShots(), letters()).rows.length ? "Type rows with every character first" : "");
// Parts drawn again while sharing or typing, without the whole page (and so without losing the focus).
function redraw(...parts) {
  const draw = { pairs: pairRows, prices, finish };
  for (const p of parts) { const el = $(`#fp-${p}`); if (el) el.innerHTML = draw[p](); }
}
function setStatus(text) {
  state.status = text;
  const el = $("#fp-status");
  if (el) el.textContent = text;
}

// ---------- sharing ----------
async function share() {
  if (state.watch) { stopFontPackShare(); app.render(); return; }
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
  } catch {
    setStatus("Sharing was cancelled.");
    return;
  }
  const video = Object.assign(document.createElement("video"), { srcObject: stream, muted: true });
  await video.play();
  const watch = state.watch = { stream, video, canvas: document.createElement("canvas"), last: null, taken: null };
  stream.getVideoTracks()[0].onended = () => { if (state.watch === watch) { stopFontPackShare(); setStatus("Sharing stopped."); app.render(); } };
  state.status = "Waiting for the Currency Exchange window.";
  app.render();
  const look = () => { if (state.watch !== watch) return; lookAt(watch); watch.timer = setTimeout(look, LOOK_EVERY); };
  look();
}
export function stopFontPackShare() {
  const w = state.watch;
  if (!w) return;
  clearTimeout(w.timer);
  w.stream.getTracks().forEach((t) => t.stop());
  state.watch = null;
}
// A frame's grey levels where the lists' first rows are: two looks alike mean it holds still; text in both means both
// lists show (Alt held).
function rowsSeen(shot) {
  const { lum, w } = shot.lum, sig = [];
  const text = LISTS.map((list) => {
    const b = rowBox(shot, list, 0);
    let lo = 255, hi = 0, sum = 0;
    for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) { const v = lum[y * w + x] ?? 0; lo = Math.min(lo, v); hi = Math.max(hi, v); sum += v; }
    sig.push(sum / (b.w * b.h));
    return hi - lo > 60;
  });
  return { both: text.every(Boolean), sig };
}
const alike = (a, b) => a && b && a.every((v, i) => Math.abs(v - b[i]) < 1);
function lookAt(watch) {
  if (state.at >= state.pairs.length) { setStatus("Every pair is saved."); return; }
  const { video, canvas } = watch;
  if (!video.videoWidth) return;
  [canvas.width, canvas.height] = [video.videoWidth, video.videoHeight];
  const g = canvas.getContext("2d", { willReadFrequently: true });
  g.drawImage(video, 0, 0);
  const shot = shotOf(g.getImageData(0, 0, canvas.width, canvas.height), app.game.window);
  if (!shot) { watch.last = null; setStatus("Can't see the Currency Exchange window."); return; }
  const seen = rowsSeen(shot);
  if (!seen.both) { watch.last = null; setStatus("Hover over Market Ratio and hold Alt."); return; }
  if (alike(seen.sig, watch.last) && !alike(seen.sig, watch.taken)) save(watch, canvas, shot, seen.sig);
  watch.last = seen.sig;
}
// The window and a margin round it (as the test frames are cut), kept for the pair to show.
function save(watch, canvas, shot, sig) {
  const { win } = shot, span = win.right - win.left;
  const x0 = Math.max(0, Math.round(win.left - 0.1 * span)), y0 = Math.max(0, Math.round(win.y - 0.06 * span));
  const x1 = Math.min(canvas.width, Math.round(win.right + 0.1 * span)), y1 = Math.min(canvas.height, Math.round(win.y + 1.2 * span));
  const cut = Object.assign(document.createElement("canvas"), { width: x1 - x0, height: y1 - y0 }), g = cut.getContext("2d");
  g.drawImage(canvas, x0, y0, x1 - x0, y1 - y0, 0, 0, x1 - x0, y1 - y0);
  const mine = shotOf(g.getImageData(0, 0, cut.width, cut.height), app.game.window);
  if (!mine) return;
  const ids = state.pairs[state.at], [want, have] = ids.map(app.nameOf);
  const images = Object.fromEntries(LISTS.map((l) => [l, Array.from({ length: SLOTS }, (_, k) => rowImage(mine, l, k))]));
  const boxes = nameBoxesOf(mine), names = [boxes.left, boxes.right].map((b) => b && imageOf(mine, { x: b.x0, y: b.y0, w: b.x1 - b.x0 + 1, h: b.y1 - b.y0 + 1 }));
  state.shots = [...state.shots.filter((s) => s.pair !== state.at), { ...mine, pair: state.at, ids, want, have, images, names,
    png: cut.toDataURL("image/png"), rows: Object.fromEntries(LISTS.map((l) => [l, new Array(SLOTS).fill("")])) }].sort((a, b) => a.pair - b.pair);
  watch.taken = sig;
  const next = state.pairs.findIndex((_, i) => !savedFor(i));
  state.at = next < 0 ? state.pairs.length : next;
  state.built = null;
  setStatus(`Saved ${want} and ${have}.`);
  redraw("pairs", "prices", "finish");
}
const rowImage = (shot, list, k) => imageOf(shot, rowBox(shot, list, k));
// A part of a shot ({ x, y, w, h }) as a PNG data URL.
function imageOf(shot, b) {
  const c = Object.assign(document.createElement("canvas"), { width: b.w, height: b.h });
  c.getContext("2d").putImageData(shot.data, -b.x, -b.y, b.x, b.y, b.w, b.h);
  return c.toDataURL("image/png");
}

// ---------- the prices ----------
// A row as typed: right for its place (only the last row of a list starts with its arrow, < for Available, > for
// Competing), or empty.
function rowOk(list, k, text) {
  if (!text) return true;
  const arrow = k === SLOTS - 1 ? (list === "available" ? "<" : ">") : "";
  return ROW_FORMAT.test(text) && (arrow ? text.startsWith(arrow) : !/^[<>]/.test(text));
}
const typedShots = () => state.shots.map((s) => ({ ...s, rows: Object.fromEntries(LISTS.map((l) => [l, s.rows[l].map((t, k) => (rowOk(l, k, t.trim()) ? t.trim() : ""))])) }));

// ---------- building ----------
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "font";
function build() {
  const name = state.name.trim(), shots = typedShots(), { pack } = buildPack(shots);
  const bad = checkPack(pack, shots, app.names()).flatMap((c, i) => c.wrong.map((w) => `${shots[i].want} / ${shots[i].have}: ${w}`));
  if (state.built?.url) URL.revokeObjectURL(state.built.url);
  const files = filesOf({ name, style: app.game.window, pack, shots });
  state.built = { name, pack, bad, url: URL.createObjectURL(zip(files)), file: `${slug(name)}-font-pack.zip` };
  state.used = "";
  redraw("finish");
}
// The zip: each frame (01.png, ...), labels.json ({ name, style, shots: [{ file, want, have, rows }] }) and pack.json.
function filesOf({ name, style, pack, shots }) {
  const text = (s) => new TextEncoder().encode(`${s}\n`);
  const frames = shots.map((s, i) => ({ name: `${String(i + 1).padStart(2, "0")}.png`, bytes: Uint8Array.from(atob(s.png.split(",")[1]), (c) => c.charCodeAt(0)) }));
  const labels = { name, style, shots: shots.map((s, i) => ({ file: frames[i].name, want: s.want, have: s.have, rows: s.rows })) };
  return [...frames, { name: "labels.json", bytes: text(JSON.stringify(labels, null, 1)) }, { name: "pack.json", bytes: text(JSON.stringify(pack)) }];
}
function useHere() {
  try {
    localStorage.setItem(LOCAL_PACK_KEY, JSON.stringify({ name: state.built.name, pack: state.built.pack }));
    app.fontsChanged();
    app.pickFont("local");
    state.used = `Picked, as ${state.built.name} (made here).`;
  } catch {
    state.used = "This browser doesn't let the site save it.";
  }
  app.render(); // Currently Supported Fonts and the import window's Font list it
}

// ---------- events (the app hands on those in #main) ----------
export function fontPackClick(e) {
  const t = e.target;
  if (t.closest("#fp-share")) share();
  else if (t.closest("#fp-build")) build();
  else if (t.closest("#fp-use")) useHere();
  else if (t.closest("[data-fp-again]")) {
    state.at = Number(t.closest("[data-fp-again]").dataset.fpAgain);
    state.shots = state.shots.filter((s) => s.pair !== state.at);
    if (state.watch) state.watch.taken = null;
    state.built = null;
    redraw("pairs", "prices", "finish");
  } else return false;
  return true;
}
export function fontPackInput(e) {
  const t = e.target;
  if (t.id === "fp-name") {
    state.name = t.value;
    const b = $("#fp-build");
    if (b) Object.assign(b, { disabled: !!buildBlocked(), title: buildBlocked() });
    return true;
  }
  if (!t.dataset.fpRow) return false;
  const [i, list, k] = t.dataset.fpRow.split("|"), text = t.value.trim();
  state.shots[i].rows[list][k] = t.value;
  if (rowOk(list, Number(k), text)) t.removeAttribute("aria-invalid"); else t.setAttribute("aria-invalid", "true");
  state.built = null;
  const need = missing(typedShots(), letters()).rows, line = $(".fp-need, #fp-prices > .fp-saved");
  if (line) line.outerHTML = need.length ? `<p class="fp-need">Still needed: ${need.map((c) => `<b>${esc(c)}</b>`).join(" ")}</p>` : `<p class="fp-saved">That's every character.</p>`;
  redraw("finish");
  return true;
}
