// Make a Font Pack (font-pack.html, SPEC.md §4.7): the player shares the game's window and shows the pairs listed, which
// are captured as they hold still with both lists showing; types what rows say; and builds the pack (js/fontpack.js).
// It's read back against every capture, can be used in this browser at once (the import window's Font lists it), and
// downloads as a zip (the frames, their labels and the pack) to send in by a Font Pack issue or a PR.
import { buildPack, checkPack, missing, ROW_FORMAT, rowBox, shotOf, SLOTS } from "./fontpack.js";
import { zip } from "./zip.js";

const GAMES = {
  poe1: { hub: ["Chaos Orb", "Divine Orb"], catalog: "/data/catalog.json", rates: "/rates.json" },
  poe2: { hub: ["Exalted Orb", "Chaos Orb"], catalog: "/data/poe2/catalog.json", rates: "/poe2/rates.json" },
};
const ISSUE = "https://github.com/yellow5-us/rainofchaos.app/issues/new?template=font-pack.yml";
// What the import window reads: the pack made here, and the font picked.
const LOCAL_PACK_KEY = "rainofchaos:font-pack", FONT_KEY = "rainofchaos:font";
const LOOK_EVERY = 300;
const LISTS = ["available", "competing"];

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const state = { game: "poe1", names: [], letters: new Set(), pairs: [], shots: [], at: 0, watch: null, pack: null };

// The pairs to show: the hubs first (their lists have every digit), then the busiest currencies whose names have letters
// not seen yet, until every letter of the game's currency names is in one.
async function choosePairs() {
  const g = GAMES[state.game];
  const [catalog, rates] = await Promise.all([g.catalog, g.rates].map((u) => fetch(u).then((r) => r.json())));
  state.names = [...new Set(Object.values(catalog).map((c) => c.name).filter(Boolean))];
  state.letters = new Set(state.names.flatMap((n) => [...n.replace(/ /g, "")]));
  const league = Object.values(rates.leagues).sort((a, b) => (b.chaosVolume ?? 0) - (a.chaosVolume ?? 0))[0];
  const volume = {};
  for (const p of Object.values(league?.pairs ?? {})) { volume[p.a] = (volume[p.a] ?? 0) + (p.dayA ?? 0); volume[p.b] = (volume[p.b] ?? 0) + (p.dayB ?? 0); }
  const busiest = Object.keys(volume).sort((a, b) => volume[b] - volume[a]).map((id) => catalog[id]?.name).filter((n) => n && !g.hub.includes(n));
  const seen = new Set([...g.hub.join("")]), pairs = [g.hub];
  for (;;) {
    const gain = (n) => new Set([...n].filter((c) => c !== " " && !seen.has(c))).size;
    const next = busiest.reduce((best, n) => (gain(n) > (best ? gain(best) : 0) ? n : best), null);
    if (!next) break;
    [...next].forEach((c) => seen.add(c));
    pairs.push([next, g.hub[0]]);
  }
  state.pairs = pairs;
  state.shots = [];
  state.at = 0;
  drawPairs();
  drawShots();
}

function status(text) { $("#fp-status").textContent = text; }

function drawPairs() {
  const shotOfPair = (i) => state.shots.find((s) => s.pair === i);
  $("#fp-pairs").innerHTML = state.pairs.map(([want, have], i) => `<li class="${i === state.at && !shotOfPair(i) ? "fp-now" : ""}">
    I Want <b>${esc(want)}</b>, I Have <b>${esc(have)}</b>: ${shotOfPair(i) ? `<span class="fp-done">Captured</span> <button type="button" data-again="${i}">Capture again</button>`
      : i === state.at ? "<span>Show it now</span>" : "<span class=\"muted\">Waiting</span>"}</li>`).join("");
}

// ---------- capturing ----------
async function share() {
  stopSharing();
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
  } catch {
    status("Sharing was cancelled.");
    return;
  }
  const video = Object.assign(document.createElement("video"), { srcObject: stream, muted: true });
  await video.play();
  const watch = state.watch = { stream, video, canvas: document.createElement("canvas"), last: null, taken: null };
  stream.getVideoTracks()[0].onended = () => { if (state.watch === watch) { stopSharing(); status("Sharing stopped."); } };
  status("Waiting for the Currency Exchange window.");
  const look = () => { if (state.watch !== watch) return; lookAt(watch); watch.timer = setTimeout(look, LOOK_EVERY); };
  look();
}
function stopSharing() {
  const w = state.watch;
  if (!w) return;
  clearTimeout(w.timer);
  w.stream.getTracks().forEach((t) => t.stop());
  state.watch = null;
}
// A frame's grey levels where the lists' first rows are: two looks alike mean it holds still; text in both means both
// lists show (Alt held).
function rowsSeen(shot) {
  const at = LISTS.map((list) => rowBox(shot, list, 0)), { lum, w } = shot.lum;
  const sig = [], text = at.map((b) => {
    let lo = 255, hi = 0, sum = 0;
    for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) { const v = lum[y * w + x] ?? 0; lo = Math.min(lo, v); hi = Math.max(hi, v); sum += v; }
    sig.push(sum / (b.w * b.h));
    return hi - lo > 60;
  });
  return { both: text.every(Boolean), sig };
}
const alike = (a, b) => a && b && a.every((v, i) => Math.abs(v - b[i]) < 1);
function lookAt(watch) {
  if (state.at >= state.pairs.length) { status("Every pair is captured."); return; }
  const { video, canvas } = watch;
  if (!video.videoWidth) return;
  [canvas.width, canvas.height] = [video.videoWidth, video.videoHeight];
  const g = canvas.getContext("2d", { willReadFrequently: true });
  g.drawImage(video, 0, 0);
  const shot = shotOf(g.getImageData(0, 0, canvas.width, canvas.height), state.game);
  if (!shot) { watch.last = null; status("Can't see the Currency Exchange window."); return; }
  const seen = rowsSeen(shot), [want, have] = state.pairs[state.at];
  if (!seen.both) { watch.last = null; status(`Show ${want} and ${have}, hover over Market Ratio and hold Alt.`); return; }
  if (alike(seen.sig, watch.last) && !alike(seen.sig, watch.taken)) capture(watch, canvas, shot, seen.sig);
  watch.last = seen.sig;
}
// The window and a margin round it (as the test frames are cut), kept as the capture.
function capture(watch, canvas, shot, sig) {
  const { win } = shot, span = win.right - win.left;
  const x0 = Math.max(0, Math.round(win.left - 0.1 * span)), y0 = Math.max(0, Math.round(win.y - 0.06 * span));
  const x1 = Math.min(canvas.width, Math.round(win.right + 0.1 * span)), y1 = Math.min(canvas.height, Math.round(win.y + 1.2 * span));
  const cut = Object.assign(document.createElement("canvas"), { width: x1 - x0, height: y1 - y0 }), g = cut.getContext("2d");
  g.drawImage(canvas, x0, y0, x1 - x0, y1 - y0, 0, 0, x1 - x0, y1 - y0);
  const mine = shotOf(g.getImageData(0, 0, cut.width, cut.height), state.game);
  if (!mine) return;
  const [want, have] = state.pairs[state.at];
  state.shots = state.shots.filter((s) => s.pair !== state.at);
  state.shots.push({ ...mine, pair: state.at, want, have, png: cut.toDataURL("image/png"),
    rows: Object.fromEntries(LISTS.map((l) => [l, new Array(SLOTS).fill("")])) });
  state.shots.sort((a, b) => a.pair - b.pair);
  watch.taken = sig;
  state.at = state.pairs.findIndex((_, i) => !state.shots.some((s) => s.pair === i));
  if (state.at < 0) state.at = state.pairs.length;
  status(`Captured ${want} and ${have}.`);
  drawPairs();
  drawShots();
}

// ---------- typing the rows ----------
function rowImage(shot, list, k) {
  const b = rowBox(shot, list, k), c = Object.assign(document.createElement("canvas"), { width: b.w, height: b.h });
  c.getContext("2d").putImageData(shot.data, -b.x, -b.y, b.x, b.y, b.w, b.h);
  return c.toDataURL("image/png");
}
// A row as typed: right for its place (only the last row of a list starts with its arrow, < for Available, > for
// Competing), or empty.
function rowOk(list, k, text) {
  if (!text) return true;
  const arrow = k === SLOTS - 1 ? (list === "available" ? "<" : ">") : "";
  return ROW_FORMAT.test(text) && (arrow ? text.startsWith(arrow) : !/^[<>]/.test(text));
}
function drawShots() {
  $("#fp-shots").innerHTML = state.shots.map((s, i) => `<div class="fp-shot"><h3>${esc(s.want)} / ${esc(s.have)}</h3>
    ${LISTS.map((list) => `<div class="fp-list"><h4>${list === "available" ? "Available Trades" : "Competing Trades"}</h4>
      ${s.rows[list].map((text, k) => `<label class="fp-row"><img src="${rowImage(s, list, k)}" alt="Row ${k + 1}">
        <input type="text" data-shot="${i}" data-list="${list}" data-k="${k}" value="${esc(text)}" autocomplete="off" spellcheck="false"
          aria-label="${list === "available" ? "Available" : "Competing"} row ${k + 1}"${rowOk(list, k, text) ? "" : " aria-invalid=\"true\""}></label>`).join("")}</div>`).join("")}</div>`).join("");
  drawMissing();
}
function drawMissing() {
  const m = missing(shotsTyped(), state.letters);
  const parts = [m.rows.length && `characters in rows: ${m.rows.join(" ")}`, m.letters.length && `letters in names (capture more pairs): ${m.letters.join(" ")}`].filter(Boolean);
  $("#fp-missing").textContent = !state.shots.length ? "" : parts.length ? `Still missing ${parts.join("; ")}.` : "Nothing is missing.";
  $("#fp-build").disabled = !state.shots.length || !$("#fp-name").value.trim();
}

// ---------- building ----------
const shotsTyped = () => state.shots.map((s) => ({ ...s, rows: Object.fromEntries(LISTS.map((l) => [l, s.rows[l].map((t, k) => (rowOk(l, k, t) ? t.trim() : ""))])) }));
function build() {
  const name = $("#fp-name").value.trim(), shots = shotsTyped();
  const { pack, skipped } = buildPack(shots), checks = checkPack(pack, shots, state.names);
  state.pack = { name, style: state.game, pack, shots };
  const bad = checks.filter((c) => !c.ok).length;
  $("#fp-result").innerHTML = `<p>${bad ? `${bad} of ${checks.length} captures don't read back as typed:` : "Every capture reads back as typed."}</p>
    <ul>${checks.map((c, i) => `<li>${esc(shots[i].want)} / ${esc(shots[i].have)}: ${c.ok ? "reads back" : esc(c.wrong.join("; "))}</li>`).join("")}</ul>
    ${skipped.length ? `<p class="muted">Letters not learned from: ${esc(skipped.join("; "))}</p>` : ""}
    <p><button id="fp-use" type="button">Use it in this browser</button> <a id="fp-download" class="button" href="#">Download</a></p>
    <p>To add it to the site for everyone, <a href="${ISSUE}" target="_blank" rel="noopener">open a Font Pack issue</a> and attach the download.</p>
    <p id="fp-used" class="muted" role="status"></p>`;
  const blob = zip(filesOf(state.pack)), a = $("#fp-download");
  Object.assign(a, { href: URL.createObjectURL(blob), download: `${slug(name)}-font-pack.zip` });
}
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "font";
// The zip: each capture (01.png, ...), labels.json ({ name, style, shots: [{ file, want, have, rows }] }) and pack.json.
function filesOf({ name, style, pack, shots }) {
  const bytes = (s) => new TextEncoder().encode(`${JSON.stringify(s, null, 1)}\n`);
  const frames = shots.map((s, i) => ({ name: `${String(i + 1).padStart(2, "0")}.png`, bytes: Uint8Array.from(atob(s.png.split(",")[1]), (c) => c.charCodeAt(0)) }));
  const labels = { name, style, shots: shots.map((s, i) => ({ file: frames[i].name, want: s.want, have: s.have, rows: s.rows })) };
  return [...frames, { name: "labels.json", bytes: bytes(labels) }, { name: "pack.json", bytes: new TextEncoder().encode(`${JSON.stringify(pack)}\n`) }];
}
function useHere() {
  try {
    localStorage.setItem(LOCAL_PACK_KEY, JSON.stringify({ name: state.pack.name, pack: state.pack.pack }));
    localStorage.setItem(FONT_KEY, "local");
    $("#fp-used").textContent = `Picked under Font in the import window, as ${state.pack.name} (made here).`;
  } catch {
    $("#fp-used").textContent = "This browser doesn't let the site save it.";
  }
}

// ---------- events ----------
$("#fp-game").addEventListener("change", (e) => { state.game = e.target.value; choosePairs(); });
$("#fp-name").addEventListener("input", drawMissing);
$("#fp-share").addEventListener("click", share);
$("#fp-build").addEventListener("click", build);
$("#fp-pairs").addEventListener("click", (e) => {
  const again = e.target.closest("[data-again]");
  if (!again) return;
  state.at = Number(again.dataset.again);
  state.shots = state.shots.filter((s) => s.pair !== state.at);
  if (state.watch) state.watch.taken = null;
  drawPairs();
  drawShots();
});
$("#fp-shots").addEventListener("input", (e) => {
  const { shot, list, k } = e.target.dataset;
  if (shot == null) return;
  state.shots[shot].rows[list][k] = e.target.value;
  const ok = rowOk(list, Number(k), e.target.value.trim());
  if (ok) e.target.removeAttribute("aria-invalid"); else e.target.setAttribute("aria-invalid", "true");
  drawMissing();
});
$("#font-pack").addEventListener("click", (e) => { if (e.target.id === "fp-use") useHere(); });
choosePairs();
