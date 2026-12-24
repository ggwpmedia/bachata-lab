import { analyze, toMono22k, channels22k } from "./analyzer.js";
import { host, device } from "./host.js";
import { isVideo, soundTrack } from "./videoton.js";
import { library, songKey, putAudio, getAudio, adoptDeviceSongs, SCHEMA, cloud, request } from "./store.js";
import { getCtx, audioMode, createPlayer, clockPlayer } from "./player.js";
import { CHANNELS, separate } from "./stems.js";
import { Live } from "./live.js";
import { grid, posOfBeat, beatAt, nearestBeat, setCountOne, shiftCountOne, scaleTempo, setType, setRhythm, setSectionStart, splitAt, mergePrev, addEvent, removeEvent, nextPhraseBeat, sectionIndexAt, applyVocal, applyMambo } from "./edit.js";
import { TYPES, RHYTHMS, RHYTHM_COLORS, deriveStructure, hintOpts } from "./structure.js";

const TAG = { bam: "BAM", bambam: "BAM BAM", stop: "STOP", fill: "FILL" };
const RNAME = { Derecho: "Derecho", Majao: "Majao", Mambo: "Mambo", Frei: "Kein Rhythmus" };
const $ = id => host.root.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const fmt = t => Math.floor(t / 60) + ":" + String(Math.floor(t % 60)).padStart(2, "0");
const put = (id, v) => { const e = $(id); if (e.textContent !== v) e.textContent = v; };   // im Bildtakt: nur anfassen, was sich ändert
const icon = id => `<svg class="icon"><use href="#${id}"/></svg>`;
// Ladebalken oben auf dem Bildschirm: busy(Text, Anteil 0..1 oder null = läuft), busy() blendet ihn aus
const busy = (label, frac = null) => {
  const el = $("busy"); el.hidden = !label; if (!label) return;
  $("busylbl").textContent = label; $("busypct").textContent = frac == null ? "" : Math.round(frac * 100) + " %";
  $("busybar").classList.toggle("ind", frac == null); $("busybar").style.width = frac == null ? "" : Math.max(2, frac * 100) + "%";
};
const status = (m, err) => { $("status").textContent = m || ""; $("status").className = err ? "hint warn" : "hint"; };
const saveMsg = m => { $("savemsg").textContent = m; $("savemsg").classList.toggle("warn", m.startsWith("⚠")); };
// Ansichten: home (Songliste), live (Mitschneiden), song. „Zurück“ landet wieder an derselben Stelle der Liste.
let view = "home", listY = 0;
const scrollY = y => { if (host.visible()) window.scrollTo(0, y); };
const show = v => {
  if (v === view) return; if (view === "home" && host.visible()) listY = window.scrollY;
  for (const id of ["home", "live", "song"]) $(id).hidden = id !== v;
  view = v; scrollY(v === "home" ? listY : 0); host.onView(v);
};
const idOf = s => "s" + [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(36);

const HINTV = 3;   // Version der KI-Auswertung: steigt, wenn neue Hinweise (z. B. Percussion-Hüllkurven) dazukommen -> gespeicherte Songs werden einmal neu abgeglichen
let S = null, P = null, G = null, curBuf = null, saved = false, blob = null, server = false, lastSec = -2, editSec = -1, sepBusy = false, oneAll = true;

// ============================================================ Songs erzeugen
async function decode(b) {
  const ab = b.arrayBuffer ? await b.arrayBuffer() : await new Response(b).arrayBuffer(), c = getCtx();
  try { return await new Promise((res, rej) => { const p = c.decodeAudioData(ab, res, rej); p?.catch?.(rej); }); }
  catch { throw new Error(`Der Browser kann diese Datei nicht als Audio lesen${b.name ? ` („${b.name}“, ${b.type || "Typ unbekannt"})` : ""}. Bitte MP3, M4A oder WAV verwenden.`); }
}
// Analyse im Hintergrund-Thread (die Seite bleibt bedienbar); wo das nicht geht, direkt.
function analyzeAsync(y, opts = {}, onProgress = () => {}) {
  return new Promise((res, rej) => {
    const direct = () => { try { res(analyze(y, undefined, opts)); } catch (e) { rej(e); } };
    let w; try { w = new Worker(new URL("./analyze-worker.js", import.meta.url), { type: "module" }); } catch { return direct(); }
    w.onmessage = e => { if (e.data.progress != null) return onProgress(e.data.progress); w.terminate(); e.data.err ? rej(new Error(e.data.err)) : res(e.data.ok); };
    w.onerror = () => { w.terminate(); direct(); };
    w.postMessage({ y, opts });
  });
}
async function songFromBlob(b, meta) {
  status(""); busy("Lese Audio …", 0.02); const buf = await decode(b);
  const label = `Analysiere den ganzen Song (${fmt(buf.duration)}) …`; busy(label, 0.05); await new Promise(r => setTimeout(r, 30));
  const res = deriveStructure(await analyzeAsync(toMono22k(buf), {}, p => busy(label, p))); busy("Fertig", 1);
  const title = meta.title || "Unbenannt", artist = meta.artist || "";
  return { buf, song: { ...res, id: meta.id || idOf(songKey(artist, title) + res.duration), key: songKey(artist, title), title, artist, cover: meta.cover || null, source: meta.source || "file", stems: meta.stems || null, mix: { on: {} }, v: SCHEMA } };
}
async function openNew(b, meta) {
  try {
    if (isVideo(b)) {   // aus Videos nur die Tonspur weiterverwenden: große Handyvideos passen nicht in den Speicher
      busy("Hole den Ton aus dem Video …", 0.01); const sound = await soundTrack(b).catch(() => null);
      if (!sound && b.size > 250 * 1048576) throw new Error("Aus diesem Video lässt sich der Ton nicht holen, und zum Laden ist es zu groß. Bitte eine Audiodatei (MP3, M4A) verwenden."); b = sound || b;
    }
    const { song, buf } = await songFromBlob(b, meta); status(""); await openSong(song, b, false, buf); busy(); return true;
  } catch (e) { console.error(e); busy(); status("⚠ " + (e?.message || "Analyse fehlgeschlagen."), true); show("home"); return false; }
}
const nameOf = f => (f.name || "Unbenannt").replace(/\.[^.]+$/, "").replace(/[_]+/g, " ").trim();
function pickFile(input, metaOf) {
  input.onchange = e => { const f = e.target.files?.[0]; e.target.value = ""; if (!f) return status("⚠ Es wurde keine Datei übergeben – bitte noch einmal wählen.", true); status(`Datei „${f.name}“ (${(f.size / 1048576).toFixed(1)} MB) gewählt …`); openNew(f, metaOf(f)); };
}
pickFile($("file"), f => { const m = nameOf(f).match(/^(.+?)\s+[-–]\s+(.+)$/); return m ? { artist: m[1], title: m[2] } : { title: nameOf(f) }; });
pickFile($("addfile"), () => ({ title: S.title, artist: S.artist, cover: S.cover, source: "file" }));
$("demo").onclick = async () => {
  try { const b = window.__DEMO_B64 ? new Blob([Uint8Array.from(atob(window.__DEMO_B64), c => c.charCodeAt(0))], { type: "audio/mpeg" }) : await (await fetch(host.base + "demo/demo-bachata.mp3")).blob();
    await openNew(b, { title: "Demo (synthetisch)", id: "demo", stems: Object.fromEntries(CHANNELS.map(c => [c.id, `${host.base}demo/stems/${c.id}.mp3`])) }); } catch (e) { status("⚠ " + e.message, true); }
};

// ============================================================ Links & Suche (nur mit Server)
let results = [], shown = 6;
const savedAs = x => { const key = songKey(x.artist, x.title), s = library.findByKey(key); return s ? { id: s.id } : (s => s && { id: s.id, far: true })(cloudList.find(c => !c.partial && songKey(c.artist, c.title) === key)); };
function renderResults(n = shown) {
  shown = n; const rest = results.length - n;
  $("results").innerHTML = results.length ? `<div class="sec-head"><h2 class="sec">Treffer</h2><button class="link" data-close>Schließen</button></div>` + results.slice(0, n).map((x, i) => `<article class="mini" role="button" tabindex="0" data-i="${i}">${cov(x.cover)}<div class="g"><h3>${esc(x.title)}</h3><div class="sub">${esc(x.artist || "")}</div></div><span class="tag">${savedAs(x) ? "✓ gespeichert" : x.full ? "ganzer Song" : "Hörprobe"}</span></article>`).join("") + (rest > 0 ? `<button class="btn sm" data-more>${rest} weitere anzeigen</button>` : "") : "";
}
async function go() {
  const q = $("q").value.trim(); if (q.length < 2) return;
  if (!server) return status("⚠ Suche und Links brauchen die Online-Version der App (diese Seite hier kann nur Datei, Demo und Live).", true);
  $("q").blur(); status("Suche …"); results = []; renderResults(6);
  try {
    const fd = new FormData(); fd.append("q", q);
    const r = await request("find", { method: "POST", body: fd }), j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.detail || "Nicht gefunden");
    const found = j.items || []; status(found.length ? j.note || "" : "Nichts gefunden. Probier es mit Titel und Künstler oder wähle eine Datei.");
    if (j.direct) return pick(found[0]);
    results = found; renderResults();
  } catch (e) { status("⚠ " + e.message, true); }
}
async function pick(x) {
  const known = savedAs(x); if (known) { status(""); return known.far ? openCloud(known.id) : openSaved(known.id); }
  try {
    status(""); busy(x.full ? "Lade Song …" : "Lade Hörprobe …");
    const r = await request("audio?u=" + encodeURIComponent(x.audio_url)); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || "Audio nicht abrufbar");
    await openNew(await r.blob(), { title: x.title, artist: x.artist, cover: x.cover, source: x.provider || "link" });
  } catch (e) { busy(); status("⚠ " + e.message, true); }
}
const cov = c => c ? `<img class="cov" src="${esc(c)}" alt="" loading="lazy">` : `<div class="cov">${icon("i-music")}</div>`;
$("results").onclick = e => { const m = e.target.closest(".mini"); if (m) pick(results[+m.dataset.i]); else if (e.target.closest("[data-more]")) renderResults(99); else if (e.target.closest("[data-close]")) { results = []; $("q").value = ""; renderResults(); } };
$("go").onclick = go; $("q").addEventListener("keydown", e => e.key === "Enter" && go());
$("q").oninput = () => { if (!$("q").value) { results = []; renderResults(); status(""); } };
// Cover, die nicht (mehr) laden, durch das Noten-Symbol ersetzen
host.root.addEventListener("error", e => { const t = e.target; if (t.id === "cover") { if (t.src !== NOCOVER) t.src = NOCOVER; } else if (t.matches?.("img.cov")) t.outerHTML = cov(); }, true);
host.root.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.getAttribute?.("role") === "button") e.target.click(); });   // Karten und Listenzeilen auch per Tastatur

// ============================================================ Meine Songs (dieses Gerät + dauerhaft auf dem Server)
let cloudList = [], editId = null, delId = null, cloudMsg = "", codeEdit = false;
const inCloud = id => cloudList.find(c => c.id === id), OLD_APP = "https://bachata-musicality-staging.hello-gameofjones.workers.dev/";
function renderLib() {
  const local = library.all(), ids = new Set(local.map(s => s.id)), all = [...local.map(s => [s, false]), ...cloudList.filter(c => !ids.has(c.id)).map(c => [c, true])].sort((a, b) => (b[0].saved || 0) - (a[0].saved || 0));
  const place = (s, far) => far ? (cloud.local ? "in der Bibliothek" : cloud.account ? "" : "nur in der Cloud") : !cloud.on || s.id === "demo" ? "" : cloud.known()[s.id] ? (cloud.account ? "" : "in der Cloud") : cloud.account ? "noch nicht im Konto" : "";
  $("lib").innerHTML = all.map(([s, far]) => {
    const ed = editId === s.id, tags = [s.partial && "Ausschnitt", s.source === "live" && "Aufnahme", inCloud(s.id)?.stems && "KI-Spuren", place(s, far)].filter(Boolean);
    return `<article class="mini" role="button" tabindex="0" data-id="${esc(s.id)}"${far ? " data-far" : ""}>${cov(s.cover)}<div class="g"><h3>${esc(s.title)}</h3><div class="sub">${[esc(s.artist), Math.round(s.bpm) + "&nbsp;BPM", fmt(s.duration)].filter(Boolean).join(" · ")}</div>${tags.length ? `<div class="tags">${tags.map(t => `<span class="tag">${t}</span>`).join("")}</div>` : ""}</div>
      <button class="pbtn" data-ed aria-label="${esc(s.title)} umbenennen oder löschen" aria-expanded="${ed}">${icon(ed ? "i-x" : "i-pen")}</button>${ed ? `<div class="edit"><input type="text" class="field" data-f="title" value="${esc(s.title)}" placeholder="Titel" aria-label="Titel"><input type="text" class="field" data-f="artist" value="${esc(s.artist)}" placeholder="Künstler" aria-label="Künstler"><div class="row"><button class="btn sm primary" data-ok>Übernehmen</button><button class="btn sm danger" data-del>Löschen</button></div></div>` : ""}</article>`;
  }).join("") || '<div class="empty"><b>Noch keine Songs</b>Such einen Song, wähle eine Datei oder schneide live mit. Nach dem Speichern steht er hier.</div>';
  if (results.length) renderResults();
}
$("lib").onclick = ev => {
  const t = ev.target, e = t.closest(".mini"); if (!e) return; const id = e.dataset.id, val = f => e.querySelector(`[data-f="${f}"]`).value;
  if (t.closest("[data-ed]")) { editId = editId === id ? null : id; delId = null; return renderLib(); }
  if (t.closest("[data-ok]")) return rename(id, val("title"), val("artist"));
  if (t.closest("[data-del]")) { if (delId === id) return removeSong(id); delId = id; t.textContent = "Wirklich löschen?"; return; }
  if (t.closest(".edit")) return;
  e.dataset.far !== undefined ? openCloud(id) : openSaved(id);
};
$("lib").onkeydown = ev => { if (ev.key === "Enter" && ev.target.matches("input")) ev.target.closest(".mini").querySelector("[data-ok]").click(); };
async function rename(id, title, artist) {
  editId = null; const here = library.get(id);
  try {
    const s = here || await cloud.getSong(id); s.title = title.trim() || s.title; s.artist = artist.trim(); s.key = songKey(s.artist, s.title); s.edited = Date.now();
    if (here) library.save(s, here.saved);
    if (inCloud(id)) Object.assign(inCloud(id), { title: s.title, artist: s.artist }); renderLib();
    if (cloud.on && id !== "demo") await cloud.putSong(s);
  } catch (e) { cloudMsg = "⚠ " + e.message; renderCloud(); renderLib(); }
}
function removeSong(id) {
  editId = delId = null; library.remove(id); cloudList = cloudList.filter(c => c.id !== id); renderLib(); renderCloud();
  if (cloud.on && id !== "demo") cloud.remove(id).catch(() => { /* beim nächsten Abgleich */ });
}
function renderCloud() {
  const el = $("cloud"), msg = cloudMsg ? `<span class="full">${esc(cloudMsg)}</span>` : "";
  if (!cloud.on) { el.textContent = "Gespeicherte Songs liegen nur auf diesem Gerät."; return; }
  if (cloud.account) {                                                          // Bachata Lab: Songs liegen im Konto; Übernahme aus der bisherigen Musicality-Bibliothek
    const mb = cloudList.reduce((a, c) => a + (c.bytes || 0), 0) / 1048576, size = (mb < 10 ? mb.toFixed(1).replace(".", ",") : Math.round(mb)) + " MB";
    el.innerHTML = codeEdit ? `<span class="full">Den Bibliotheks-Code zeigt die <a href="${OLD_APP}" target="_blank" rel="noopener">bisherige App</a> auf der Startseite unter „Meine Songs“. Öffne sie auf dem Gerät, auf dem du die Songs gespeichert hast. Alles kommt mit Audio, Korrekturen und KI-Spuren hierher.</span><input type="text" class="field" id="codein" placeholder="z. B. abcd-efgh-jkmn" autocapitalize="off" autocomplete="off" aria-label="Bibliotheks-Code"><button class="btn sm primary" id="codeok">Übernehmen</button><button class="btn sm" id="codeno">Abbrechen</button>`
      : `<span class="full">${cloudMsg ? esc(cloudMsg) : cloudList.length ? `${cloudList.length} ${cloudList.length === 1 ? "Song" : "Songs"} in deinem Konto · ${size}` : "Gespeicherte Songs liegen in deinem Konto und sind auf allen Geräten da."}</span>` + (cloud.linked() ? '<span>Verbunden mit deiner Musicality-Bibliothek.</span><button class="link" id="codeoff">Trennen</button>' : '<button class="link" id="codeset">Songs aus Bachata Musicality übernehmen</button>');
    const on = (id, fn) => { if ($(id)) $(id).onclick = fn; }, say = m => { cloudMsg = m; renderCloud(); };
    on("codeset", () => { codeEdit = true; renderCloud(); $("codein").focus(); }); on("codeno", () => { codeEdit = false; renderCloud(); });
    on("codeoff", async () => { try { await cloud.unlink(); say("Verbindung getrennt. Deine Songs bleiben im Konto."); } catch (e) { say("⚠ " + e.message); } });
    on("codeok", async () => {
      const code = $("codein").value; codeEdit = false; say("Suche deine Songs …");
      try { const n = await cloud.link(code, say); cloudList = await cloud.list(); cloudMsg = n ? `✓ ${n} ${n === 1 ? "Song" : "Songs"} übernommen.` : "✓ Alle Songs sind schon da."; } catch (e) { cloudMsg = "⚠ " + e.message; }
      renderCloud(); renderLib();
    });
    return;
  }
  if (cloud.local) {                                                            // lokales Programm: Bibliothek auf dem Rechner, online nur auf Knopfdruck
    const typed = $("onlinecode")?.value ?? onlineCode();                        // Eingetipptes bleibt stehen, wenn der Abgleich im Hintergrund neu zeichnet
    el.innerHTML = `<span class="full">Bibliothek auf diesem Rechner. Gespeicherte Songs trennt die KI hier automatisch. Online (fürs Handy) kommt nur, was du am Song mit „Online veröffentlichen“ schickst.</span>
      <span class="full">Code deiner Online-Bibliothek:</span><input type="text" class="field" id="onlinecode" value="${esc(typed)}" placeholder="z. B. abcd-efgh-jkmn" aria-label="Code deiner Online-Bibliothek"><button class="btn sm" id="onlineok">Merken</button>${msg}`;
    $("onlineok").onclick = () => { try { localStorage.setItem("onlinecode", $("onlinecode").value.trim()); cloudMsg = "✓ Code gemerkt."; } catch { cloudMsg = "⚠ Konnte den Code nicht speichern."; } renderCloud(); };
    return;
  }
  el.innerHTML = codeEdit ? `<input type="text" class="field" id="codein" placeholder="Bibliotheks-Code eingeben" aria-label="Bibliotheks-Code"><button class="btn sm primary" id="codeok">Übernehmen</button><button class="btn sm" id="codeno">Abbrechen</button>`
    : `<span>Gespeicherte Songs bleiben dauerhaft erhalten. Dein Bibliotheks-Code:</span><code>${esc(cloud.code())}</code><button class="btn sm" id="codecopy">Kopieren</button><button class="link" id="codeset">Code von anderem Gerät eingeben</button>${msg}`;
  if (codeEdit) {
    $("codeno").onclick = () => { codeEdit = false; renderCloud(); };
    $("codeok").onclick = () => { try { cloud.setCode($("codein").value); codeEdit = false; cloudMsg = ""; cloudList = []; renderCloud(); syncCloud(); } catch (e) { cloudMsg = "⚠ " + e.message; codeEdit = false; renderCloud(); } };
  } else {
    $("codecopy").onclick = async () => { try { await navigator.clipboard.writeText(cloud.code()); cloudMsg = "Code kopiert. Mit diesem Code siehst du deine Songs auf jedem Gerät."; } catch { cloudMsg = "Code bitte von Hand markieren und kopieren."; } renderCloud(); };
    $("codeset").onclick = () => { codeEdit = true; renderCloud(); $("codein").focus(); };
  }
}
const onlineCode = () => { try { return localStorage.getItem("onlinecode") || ""; } catch { return ""; } };
// ---- KI-Status (nur im lokalen Programm): Fortschritt der Trennung, danach Ergebnis übernehmen und auf Wunsch online veröffentlichen
let kiState = null, kiMsg = "", kiWasMine = false, kiDone = false;
function renderKI() {
  const el = $("kistat"); if (!S) return;
  const mine = kiState?.id === S.id, bar = f => `<span class="meter"><i style="width:${Math.round(f * 100)}%"></i></span>`;
  let h = "";
  if (!cloud.local && P?.kind !== "audio") { el.hidden = true; return; }
  if (S.stems === "cloud") h = "✓ Instrumente per KI getrennt" + (S.hinted ? ", Zählung und Teile mit der KI abgeglichen." : ".") + (cloud.local ? ` <button class="btn sm" id="publish">Online veröffentlichen</button>` : "");
  else if (!cloud.local) { el.hidden = true; return; }
  else if (kiDone) h = `✓ Die KI ist fertig. <button class="btn sm primary" id="kiload">Ergebnis anzeigen</button>`;
  else if (!saved || S.id === "demo") h = S.id === "demo" ? "Die Demo hat schon echte Einzelspuren." : "Nach dem Speichern trennt die KI auf diesem Rechner die Instrumente und gleicht Zählung und Teile ab.";
  else if (mine) h = `KI trennt die Instrumente … ${Math.round((kiState.frac || 0) * 100)} %` + bar(kiState.frac || 0);
  else if (kiState) h = `KI wartet – gerade wird „${esc(kiState.title)}“ getrennt.`;
  else h = esc(kiMsg || "KI startet gleich …");
  el.hidden = false; el.innerHTML = h;
  $("kiload") && ($("kiload").onclick = async () => { kiDone = false; busy("Lade das Ergebnis der KI …"); try { cloudList = await cloud.list(); } catch { /* */ } busy(); P?.stop?.(); await openSaved(S.id); });
  $("publish") && ($("publish").onclick = publish);
}
async function publish() {
  const code = onlineCode(); if (!code) { saveMsg("⚠ Bitte zuerst auf der Startseite unter „Meine Songs“ den Code deiner Online-Bibliothek eintragen."); return; }
  clearTimeout(cloudTimer); busy("Veröffentliche das Ergebnis online …");
  try {
    if (!saved) await $("save").onclick(); else { library.save(S); await cloud.putSong(S); }            // aktuellen Stand (mit Korrekturen/Anmerkungen) zuerst sichern
    const r = await request("publish?id=" + encodeURIComponent(S.id), { method: "POST", headers: { "x-online-code": code } }), j = await r.json().catch(() => ({}));
    saveMsg(r.ok && j.ok ? "✓ Online veröffentlicht. In Bachata Lab erscheint der Song unter „Musik“, sobald dort dein Code eingetragen ist." + (j.note || "") : "⚠ " + (j.detail || "Veröffentlichen fehlgeschlagen."));
  } catch (e) { saveMsg("⚠ " + e.message); }
  busy();
}
async function pollKI() {
  try {
    const j = await (await request("ping", { cache: "no-store" })).json(); kiState = j.ki || null; kiMsg = j.status || "";
    if (S && saved) { if (kiState?.id === S.id) kiWasMine = true; else if (kiWasMine) { kiWasMine = false; kiDone = true; } }
    if (view === "song") renderKI();
  } catch { /* Programm beendet? */ }
}
// Abgleich: Liste vom Server holen; Songs, die nur auf diesem Gerät liegen, nachträglich hochladen.
let syncing = false;
async function syncCloud() {
  if (!cloud.on || syncing) return; syncing = true; const say = m => { cloudMsg = m; renderCloud(); };
  try {
    if (cloud.sync) { cloudList = await cloud.sync({ library, getAudio, say }); cloudMsg = ""; }                     // Konto: in beide Richtungen (account.js)
    else {
      cloudList = await cloud.list(); if (!editId) renderLib();
      const have = new Map(cloudList.map(c => [c.id, c])), todo = [];
      for (const s of library.all()) { if (s.id === "demo") continue; const c = have.get(s.id), k = cloud.known()[s.id]; if (c?.audio || k > 1) continue; const a = await getAudio(s.id); if ((!c && !k) || a) todo.push([s, !c && !k, a]); }   // k: schon von diesem Gerät hochgeladen (die Server-Liste kann kurz nachhinken)
      let n = 0;
      for (const [s, needSong, a] of todo) {
        say(`Sichere Songs dauerhaft … ${++n}/${todo.length}`);
        try { if (needSong) await cloud.putSong(s); if (a) await cloud.putAudio(s.id, a); } catch (e) { say("⚠ " + e.message); break; }
      }
      if (n && !cloudMsg.startsWith("⚠")) { cloudMsg = "Alle Songs sind dauerhaft gesichert."; cloudList = await cloud.list(); }
    }
  } catch (e) { cloudMsg = "⚠ " + e.message; }
  syncing = false; if (!codeEdit) renderCloud(); if (!editId) renderLib();
}
async function openCloud(id) {
  try { busy("Lade Song …"); const song = await cloud.getSong(id); library.save(song, inCloud(id)?.saved); busy(); status(""); await openSaved(id, song); }
  catch (e) { busy(); status("⚠ " + e.message, true); }
}
const legacy = s => ({ ...s, events: s.events || [], v: SCHEMA, partial: s.partial ?? s.duration < 90, mix: { on: {} } });
async function openSaved(id, s = library.get(id)) {
  if (!s) return; let b = await getAudio(id), lost = "";
  if (!b && cloud.on && id !== "demo" && (inCloud(id) ? inCloud(id).audio : cloud.known()[id])) {   // Audio liegt nur im Song-Speicher (anderes Gerät, oder der Browser hat aufgeräumt)
    try { busy("Lade Audio …"); b = await cloud.getAudio(id); putAudio(id, b); } catch (e) { b = null; lost = "⚠ Audio nicht geladen: " + e.message; } busy();
  }
  if (s.v >= 3 && s.v < SCHEMA) s = { ...s, v: SCHEMA, mix: { on: s.mix?.on || {} } };   // Format 3/4 -> 5: Rhythmus/Songteil werden beim Öffnen abgeleitet
  else if (s.v !== SCHEMA) {                               // altes Format: aus dem gespeicherten Audio neu auswerten, sonst nur Lücken füllen
    if (b) { try { status("Aktualisiere gespeicherten Song …"); const n = (await songFromBlob(b, s)).song; n.id = s.id; library.save(n); s = n; status(""); } catch { s = legacy(s); } }
    else s = legacy(s);
  }
  try { await openSong(s, b, true); if (lost) saveMsg(lost); } catch (e) { console.error(e); status("⚠ " + (e.message || "Song konnte nicht geöffnet werden."), true); show("home"); }
}

// ============================================================ Song-Ansicht
async function openSong(song, audioBlob, isSaved, buf) {
  if (!song || !Array.isArray(song.sections) || !song.beats) { status("⚠ Song konnte nicht geöffnet werden (altes Format) – bitte neu analysieren.", true); return; }
  buf ||= audioBlob ? await decode(audioBlob) : null;
  if (cloud.on && !song.manual && inCloud(song.id)?.stems && (!song.vocal || song.hintv !== HINTV)) {
    // KI-Spuren vorhanden: Das lokale Programm liefert, wo gesungen wird, und (aus der Bass-Spur) einen Hinweis auf die 1.
    try {
      const c = await cloud.getSong(song.id), h = c.hint;
      const opts = hintOpts(h);
      if (opts && buf) {                                                          // andere Zählung als geschätzt: damit neu auswerten
        const label = "Übernehme die Zählung aus der KI-Bass-Spur …"; busy(label, 0.02); const res = await analyzeAsync(toMono22k(buf), opts, p => busy(label, p));
        for (const k of ["sections", "events", "phase", "anchors", "n_phrases", "lead_in_beats", "confidence", "notes"]) song[k] = res[k]; busy();
      }
      song.hinted = !!h; song.hintv = HINTV;
      if (c.vocal) { song.vocal = c.vocal; deriveStructure(song); applyVocal(song); applyMambo(song, h?.vlevel); deriveStructure(song); }
      if (isSaved) library.save(song);
    } catch { busy(); /* ohne geht es auch */ }
  }
  kiWasMine = false; kiDone = false; P?.close(); S = deriveStructure(song); S.events ||= []; if (inCloud(S.id)?.stems) S.stems = "cloud"; S.anchors ||= []; G = grid(S); blob = audioBlob; saved = isSaved; lastSec = -2; editSec = -1; S.mix = { on: S.mix?.on || {} };
  curBuf = buf; P = curBuf ? createPlayer(curBuf) : clockPlayer(S.duration);
  show("song"); scrollY(0);
  $("title").value = S.title; $("artist").value = S.artist || ""; $("lenbadge").textContent = fmt(S.duration);
  $("cover").src = S.cover || NOCOVER; $("fx-msg").textContent = ""; saveMsg("");
  renderPartial(); $("notes").innerHTML = (S.notes || []).filter(n => $("partial").hidden || !n.startsWith("Nur ein Ausschnitt")).map(n => "⚠ " + esc(n)).join("<br>");
  $("instr").hidden = P.kind !== "audio"; $("mixprog").textContent = ""; $("fx-reset").hidden = !blob;
  loopMode = 0; paintPractice(); setPlayIcon(false, true); oneAll = !S.anchors.length; paintScope();
  renderSave(); renderAll(); renderToggles(); renderRemarks(); buildDots($("counts")); phrasingKey = ""; $("remarkform").hidden = true; $("remarkbar").hidden = false; renderKI();
  if (P.kind === "clock") $("next").textContent = "Kein Audio gespeichert: ▶ drücken, wenn der Song in deiner Musik-App startet.";
}
const NOCOVER = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" fill="#1e3160"/><path d="M20 32V17l12-2.5V29" fill="none" stroke="#a9b6d6" stroke-width="2.4" stroke-linejoin="round"/><circle cx="17" cy="32" r="3" fill="none" stroke="#a9b6d6" stroke-width="2.4"/><circle cx="29" cy="29" r="3" fill="none" stroke="#a9b6d6" stroke-width="2.4"/></svg>');
// Hinweis bei Ausschnitten und Songs ohne Ton: So kommt man zum ganzen Song
function renderPartial() {
  const silent = P.kind === "clock", sample = S.duration < 35 && !["file", "live"].includes(S.source);
  $("partial").hidden = S.id === "demo" || !(S.partial || silent);
  $("partialtxt").innerHTML = silent ? "<b>Kein Audio gespeichert.</b> ▶ startet eine Stoppuhr: drücken, wenn der Song in deiner Musik-App beginnt. Zum Abspielen hier brauchst du die Song-Datei oder eine Aufnahme."
    : `<b>${sample ? "Das ist die 30-Sekunden-Hörprobe." : "Das ist nur ein Ausschnitt."}</b> Den kompletten Aufbau bekommst du mit der Song-Datei oder einer Aufnahme über das Mikrofon.`;
}
function renderSave() {
  const b = $("save"); b.textContent = saved ? "✓ Gespeichert" : cloud.local && S?.id !== "demo" ? "In der Bibliothek speichern" : "Speichern";
  b.className = saved ? "btn sm" : "btn sm primary"; b.disabled = saved;
}
let cloudTimer = 0;
async function pushCloud(withAudio) {
  if (!cloud.on || !saved || S.id === "demo") return; const song = S, b = blob, where = cloud.local ? "auf diesem Rechner" : cloud.account ? "in deinem Konto" : "in der Cloud";
  const say = m => { if (S === song) saveMsg(m); }; let done = false;
  try {
    say("Wird gesichert …"); await cloud.putSong(song); done = true;
    if (withAudio && b) { say(cloud.account ? "Bereite das Audio vor …" : `Lade Audio hoch (${(b.size / 1048576).toFixed(1).replace(".", ",")} MB) …`); await cloud.putAudio(song.id, b, say); }
    say(`Gesichert ${where}.`);
  } catch (e) { say(done ? "⚠ Aufbau gesichert, das Audio nur auf diesem Gerät: " + e.message : `⚠ Auf diesem Gerät gespeichert, aber nicht ${where}: ${e.message}`); }
}
function persist() { if (!saved) return; S.edited = Date.now(); library.save(S); clearTimeout(cloudTimer); cloudTimer = setTimeout(() => pushCloud(false), 1500); }
$("save").onclick = async () => {
  if (saved) return; S.edited = Date.now(); const ok = library.save(S), audioOk = blob ? await putAudio(S.id, blob) : true, online = cloud.on && S.id !== "demo";
  saved = ok || online; renderSave();
  if (!saved) return saveMsg("⚠ Speichern nicht möglich (Browser blockiert den Speicher oder er ist voll).");
  saveMsg(audioOk || online ? "Gespeichert." : "⚠ Aufbau gespeichert, das Audio passte nicht in den Gerätespeicher."); await pushCloud(true); renderKI();
  // Der ganze Song ersetzt die vorher gespeicherte Hörprobe, außer es stecken Korrekturen oder Anmerkungen darin
  const old = !S?.partial && library.all().find(s => s.partial && s.key === S.key && !["file", "live"].includes(s.source) && !s.manual && !s.remarks?.length); if (old) removeSong(old.id);
};
$("back").onclick = () => { P?.close(); P = null; tell(); show("home"); renderLib(); if (cloud.on) syncCloud(); };
for (const f of ["title", "artist"]) $(f).onchange = () => {
  const v = $(f).value.trim(); if (f === "title" && !v) { $(f).value = S.title; return; }
  S[f] = v; S.key = songKey(S.artist, S.title); persist(); $("fx-msg").textContent = "✓ Umbenannt.";
};

let playIcon = null;
function setPlayIcon(p, force) { if (p === playIcon && !force) return; playIcon = p; $("play").innerHTML = icon(p ? "i-pause" : "i-play"); }
const rc = r => RHYTHM_COLORS[r] || RHYTHM_COLORS.Frei;
function renderAll() { $("meta").textContent = metaText(); paintBpm(); renderBars(); renderAufbau(); renderEvents(); }
// Zwei Zeitleisten untereinander: Rhythmus (benachbarte gleiche Abschnitte verschmelzen) und Songteile; Breite = Länge in Counts.
function renderBars() {
  const rb = $("rhythmbar"), pb = $("partbar"), D = S.duration, pct = t => Math.max(0, Math.min(100, t / D * 100)); rb.innerHTML = ""; pb.innerHTML = "";
  const blk = (parent, text, color, a, b, from, to) => { const e = document.createElement("div"); e.className = "blk"; e.innerHTML = "<span></span>"; e.title = text; e.style.left = `calc(${pct(a)}% + 1.5px)`; e.style.width = `calc(${pct(b) - pct(a)}% - 3px)`; if (color) e.style.setProperty("--c", color); e.dataset.from = from; e.dataset.to = to; e.onclick = () => playFrom(a); parent.appendChild(e); };
  for (let i = 0; i < S.sections.length;) { let j = i; while (j + 1 < S.sections.length && S.sections[j + 1].rhythm === S.sections[i].rhythm) j++; const s = S.sections[i];
    blk(rb, s.rhythm === "Frei" ? "" : s.rhythm, rc(s.rhythm), s.start_time, S.sections[j].end_time, i, j); i = j + 1; }
  S.sections.forEach((s, i) => blk(pb, s.type, null, s.start_time, s.end_time, i, i));
  S.sections.forEach((s, i) => { if (!i) return;                       // Griff an jeder Grenze: ziehen verschiebt den Anfang des Teils (rastet auf die nächste 1)
    const h = document.createElement("i"); h.className = "hd"; h.style.left = pct(s.start_time) + "%"; h.title = "Grenze verschieben";
    h.onpointerdown = ev => { ev.preventDefault(); h.setPointerCapture(ev.pointerId); h.classList.add("drag"); let t = s.start_time;
      h.onpointermove = e => { const r = pb.getBoundingClientRect(); t = Math.max(0, Math.min(D, (e.clientX - r.left) / r.width * D)); h.style.left = pct(t) + "%"; };
      h.onpointerup = h.onpointercancel = () => { h.onpointermove = h.onpointerup = h.onpointercancel = null; edit(() => setSectionStart(S, i, nearestBeat(S, t)), "Grenze verschoben (auf die nächste 1 gerastet)."); }; };
    pb.appendChild(h); });
  for (const b of [rb, pb]) { const ph = document.createElement("i"); ph.className = "ph"; b.appendChild(ph); }
  $("legend").innerHTML = RHYTHMS.filter(r => r !== "Frei" && S.sections.some(s => s.rhythm === r)).map(r => `<span style="--c:${rc(r)}">${r}</span>`).join("");
  $("seekdur").textContent = fmt(D); fitLabels();
}
// Beschriftung der Blöcke: ganzes Wort, sonst Kürzel, sonst nur Farbe (die Legende und das große Wort sagen, was es ist)
const SHORT = { Derecho: "Der", Majao: "Maj", Mambo: "Mam", Intro: "In", Verse: "V", "Pre-Chorus": "Pre", Chorus: "Ch", Bridge: "Br", Instrumental: "Instr.", Break: "Bk", Outro: "Out" };
function fitLabels() {
  let todo = ["rhythmbar", "partbar"].flatMap(id => [...$(id).querySelectorAll(".blk")]);
  for (const text of [e => e.title, e => SHORT[e.title] || "", () => ""]) {
    for (const e of todo) e.firstChild.textContent = text(e);
    todo = todo.filter(e => e.firstChild.offsetWidth > e.clientWidth - 4); if (!todo.length) return;
  }
}
new ResizeObserver(fitLabels).observe($("rhythmbar"));
// Positionsleiste: tippen oder ziehen spult vor und zurück
{ const sk = $("seek"); let drag = false; const to = e => { const r = sk.getBoundingClientRect(); P?.seek(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * S.duration); };
  sk.onpointerdown = e => { e.preventDefault(); drag = true; sk.setPointerCapture(e.pointerId); to(e); }; sk.onpointermove = e => drag && to(e); sk.onpointerup = sk.onpointercancel = () => { drag = false; }; }
const taktRange = s => { const a = posOfBeat(S, s.start_beat, G).takt, b = posOfBeat(S, s.end_beat - 1, G).takt; return `Takt ${a}–${b}`; };
function renderAufbau() {
  editSec = Math.min(editSec, S.sections.length - 1);
  const chips = (names, on, attr, label = n => n) => names.map(n => `<button class="chip${n === on ? " on" : ""}" data-${attr}="${n}">${label(n)}</button>`).join("");
  $("aufbau").innerHTML = S.sections.map((s, i) => `<div class="li" data-i="${i}" style="--c:${rc(s.rhythm)}"><span class="sw"></span><div class="g"><b>${s.rhythm === "Frei" ? s.type : s.rhythm}</b>${s.rhythm === "Frei" ? "" : " · " + s.type}<small>${taktRange(s)} · ${s.n_phrases} ${s.n_phrases === 1 ? "Phrase" : "Phrasen"}</small></div><span class="tm">${fmt(s.start_time)}</span><button class="pbtn s" data-ed="${i}" aria-label="Teil bearbeiten" aria-expanded="${i === editSec}">${icon(i === editSec ? "i-x" : "i-pen")}</button></div>`
    + (i === editSec ? `<div class="ed"><div class="lbl">Rhythmus</div><div class="chips">${chips(RHYTHMS, s.rhythm, "r", n => RNAME[n])}</div><div class="lbl">Songteil</div><div class="chips">${chips(TYPES, s.type, "t")}</div>${i ? '<div class="row"><button class="btn sm" data-start>Beginnt an der jetzigen Stelle</button><button class="btn sm" data-merge>Mit dem Teil davor verbinden</button></div>' : ""}</div>` : "")).join("");
  $("aufbau").querySelectorAll(".li").forEach(li => li.onclick = ev => {
    const i = +li.dataset.i; if (ev.target.closest("[data-ed]")) { editSec = editSec === i ? -1 : i; lastSec = -2; return renderAufbau(); }
    playFrom(S.sections[i].start_time);
  });
  const ed = $("aufbau").querySelector(".ed"); if (!ed) return;
  ed.querySelectorAll("[data-r]").forEach(c => c.onclick = () => edit(() => setRhythm(S, editSec, c.dataset.r), "Rhythmus geändert."));
  ed.querySelectorAll("[data-t]").forEach(c => c.onclick = () => edit(() => setType(S, editSec, c.dataset.t), "Songteil geändert."));
  ed.querySelector("[data-start]")?.addEventListener("click", () => edit(() => setSectionStart(S, editSec, curBeat()), "Der Teil beginnt jetzt an dieser Stelle (auf der nächsten 1)."));
  ed.querySelector("[data-merge]")?.addEventListener("click", () => { const i = editSec; editSec = -1; edit(() => mergePrev(S, i), "Teile verbunden."); });
}
function renderEvents() {
  $("evlist").innerHTML = S.events.length ? S.events.map((e, i) => `<div class="li" data-t="${Math.max(0, e.time - 8 * 60 / S.bpm)}"><div class="g"><b>${TAG[e.kind]}</b><small>Takt ${posOfBeat(S, e.beat, G).takt} · Count ${e.count}</small></div><span class="tm">${fmt(e.time)}</span><button class="pbtn s" data-rm="${i}" aria-label="Marker löschen">${icon("i-x")}</button></div>`).join("") : '<div class="hint">Keine besonderen Stellen erkannt.</div>';
  $("evlist").querySelectorAll(".li").forEach(li => li.onclick = ev => { const rm = ev.target.closest("[data-rm]"); rm ? edit(() => removeEvent(S, +rm.dataset.rm), "Marker gelöscht.") : playFrom(+li.dataset.t); });
}
// ---- Anmerkungen: "Hier stimmt etwas nicht" – Stelle + Art + Text, gespeichert im Song (S.remarks), ausgewertet von tools/measure.mjs
const RKINDS = ["Rhythmus", "Songteil", "Die 1 / Zählung", "Grenze zu früh/spät", "Besondere Stelle", "Instrumente", "Sonstiges"];
let rmAt = null, rmKind = null;
$("rm-kinds").innerHTML = RKINDS.map(k => `<button class="chip" data-k="${k}">${k}</button>`).join("");
$("rm-kinds").querySelectorAll(".chip").forEach(c => c.onclick = () => { rmKind = c.dataset.k; $("rm-kinds").querySelectorAll(".chip").forEach(x => x.classList.toggle("on", x === c)); });
$("rm-open").onclick = () => {
  if (P.playing()) P.toggle();
  const t = heard(), k = beatAt(S, t), p = posOfBeat(S, k, G), sec = S.sections[sectionIndexAt(S, k)];
  rmAt = { t: +t.toFixed(2), beat: k, takt: p.takt, count: p.count, rhythm: sec?.rhythm || null, type: sec?.type || null }; rmKind = null;
  $("rm-pos").textContent = `Bei ${fmt(t)} · Takt ${p.takt} · Count ${p.count}` + (sec ? ` · angezeigt: ${sec.rhythm === "Frei" ? sec.type : sec.rhythm + " / " + sec.type}` : "");
  $("rm-kinds").querySelectorAll(".chip").forEach(x => x.classList.remove("on")); $("rm-text").value = "";
  $("remarkform").hidden = false; $("remarkbar").hidden = true; $("rm-text").focus();
};
$("rm-cancel").onclick = () => { $("remarkform").hidden = true; $("remarkbar").hidden = false; };
$("rm-save").onclick = async () => {
  const text = $("rm-text").value.trim(); if (!rmKind && !text) { $("rm-pos").textContent = "Bitte eine Art antippen oder kurz beschreiben."; return; }
  (S.remarks ||= []).push({ ...rmAt, kind: rmKind || "Sonstiges", text, at: Date.now() });
  $("remarkform").hidden = true; $("remarkbar").hidden = false; renderRemarks();
  if (!saved) await $("save").onclick(); else persist();
  $("fx-msg").textContent = "✓ Anmerkung gespeichert" + (saved ? "." : " – bitte den Song speichern, sonst geht sie verloren.");
};
function renderRemarks() {
  const r = S.remarks || []; $("remarkcard").hidden = !r.length;
  $("remarklist").innerHTML = r.map((x, i) => `<div class="li" data-t="${x.t}"><div class="g"><b>${esc(x.kind)}</b> <small>${fmt(x.t)} · Takt ${x.takt} · Count ${x.count}${x.text ? " · " + esc(x.text) : ""}</small></div><button class="pbtn s" data-rm="${i}" aria-label="Anmerkung löschen">${icon("i-x")}</button></div>`).join("");
  $("remarklist").querySelectorAll(".li").forEach(li => li.onclick = ev => { const rm = ev.target.closest("[data-rm]"); if (rm) { S.remarks.splice(+rm.dataset.rm, 1); persist(); return renderRemarks(); } playFrom(Math.max(0, +li.dataset.t - 4)); });
}
$("fx-ev").innerHTML = Object.entries(TAG).map(([k, v]) => `<button class="chip" data-k="${k}">${v}</button>`).join("");
$("fx-ev").querySelectorAll(".chip").forEach(c => c.onclick = () => edit(() => addEvent(S, nearestBeat(S, heard()), c.dataset.k), "Marker gesetzt."));
$("fx-split").onclick = () => { const k = curBeat(); edit(() => splitAt(S, k), "Neuer Teil ab der nächsten 1 – Rhythmus und Songteil unten wählen."); editSec = S.sections.reduce((best, x, i) => Math.abs(x.start_beat - k) < Math.abs(S.sections[best].start_beat - k) ? i : best, 0); renderAufbau(); };

const playFrom = async t => { await P.seek(Math.max(0, t)); if (!P.playing()) await P.toggle(); };   // Tipp = abspielen
// Was man gerade hört, liegt um die Ausgabe-Verzögerung (z. B. Bluetooth) hinter der Abspielposition.
const lat = () => { if (P?.kind !== "audio" || !P.playing()) return 0; const c = getCtx(); return (Math.min(0.5, (c.outputLatency || 0) + (c.baseLatency || 0)) + P.latency()) * P.rate(); };
const heard = () => { const h = P.time() - lat(), l = P.loop(); return Math.max(0, l && h < l[0] - 0.005 ? h + l[1] - l[0] : h); };   // in der Schleife: gehört wird noch ihr Ende
const curBeat = () => beatAt(S, heard());
function edit(fn, msg) {
  fn(); G = grid(S); lastSec = -2; phrasingKey = ""; S.manual = true; persist(); P.setLoop(null);   // Schleife gleich am neuen Raster ausrichten
  renderAll(); $("fx-msg").textContent = "✓ " + msg;
}
const metaText = () => `${S.bpm} BPM · ${fmt(S.duration)} · ${S.sections.length} Teile · ${S.manual ? "von dir korrigiert" : "automatisch erkannt (Sicherheit " + Math.round(S.confidence * 100) + " %)"}`;
// ---- Die 1 setzen: direkt am Zähler. "Ganzer Song" rückt die ganze Zählung, "Ab hier" nur ab der aktuellen Stelle.
function paintScope() { $("onescope").querySelectorAll("button").forEach(b => b.classList.toggle("on", (b.dataset.all === "1") === oneAll)); }
$("onescope").querySelectorAll("button").forEach(b => b.onclick = () => { oneAll = b.dataset.all === "1"; paintScope(); });
$("fx-one").onclick = () => edit(() => setCountOne(S, nearestBeat(S, heard()), oneAll), oneAll ? "Hier ist jetzt die 1 – die Zählung des ganzen Songs wurde angepasst." : "Ab hier beginnt die Zählung neu mit 1.");
$("fx-back").onclick = () => edit(() => shiftCountOne(S, -1, oneAll ? null : curBeat()), "Die 1 liegt einen Count früher" + (oneAll ? "." : " (ab dieser Stelle)."));
$("fx-fwd").onclick = () => edit(() => shiftCountOne(S, 1, oneAll ? null : curBeat()), "Die 1 liegt einen Count später" + (oneAll ? "." : " (ab dieser Stelle)."));
$("fx-fast").onclick = () => edit(() => scaleTempo(S, 2), "Tempo verdoppelt.");
$("fx-slow").onclick = () => { if (S.beats.length < 40) return; edit(() => scaleTempo(S, 0.5), "Tempo halbiert."); };
$("fx-reset").onclick = async () => {
  const b = $("fx-reset"), txt = "Automatisch neu auswerten"; if (!blob) return;
  if (b.dataset.sure !== "1") { b.dataset.sure = "1"; b.textContent = "Sicher? Deine Korrekturen gehen verloren – nochmal tippen"; setTimeout(() => { b.dataset.sure = ""; b.textContent = txt; }, 5000); return; }
  b.dataset.sure = ""; b.textContent = txt; P?.stop?.();
  const keep = { id: S.id, title: S.title, artist: S.artist, cover: S.cover, source: S.source, stems: S.stems === "cloud" ? null : S.stems, remarks: S.remarks }, wasSaved = saved, bl = blob;
  if (await openNew(bl, keep)) { S.remarks = keep.remarks || []; if (wasSaved) { saved = true; S.hinted = undefined; S.hintv = 0; renderSave(); persist(); } renderRemarks(); $("fx-msg").textContent = "✓ Neu ausgewertet, deine früheren Korrekturen sind verworfen."; }
};
$("fx-export").onclick = () => {   // Referenzdaten: deine Korrekturen als Messlatte für die Analyse
  const ref = { title: S.title, artist: S.artist, bpm: S.bpm, phase: S.phase, anchors: S.anchors, duration: S.duration, sections: S.sections.map(s => ({ rhythm: s.rhythm, type: s.type, start_beat: s.start_beat, start_time: s.start_time })), events: S.events.map(e => ({ kind: e.kind, beat: e.beat, time: e.time })) };
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(ref, null, 2)], { type: "application/json" })); a.download = (S.title || "song").replace(/[^\w-]+/g, "_") + ".referenz.json"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  $("fx-msg").textContent = "✓ Datei mit deinen Korrekturen erstellt.";
};

// ---- Steuerleiste
$("play").onclick = () => P.toggle();
const beatTime = k => S.beats[Math.max(0, Math.min(S.beats.length - 1, k))];
const secIdx = () => sectionIndexAt(S, curBeat());
$("prevsec").onclick = () => { const i = secIdx(), s = S.sections[Math.max(0, i)]; P.seek(i > 0 && P.time() - s.start_time < 2 ? S.sections[i - 1].start_time : s.start_time); };
$("nextsec").onclick = () => { const i = secIdx(), n = S.sections[i + 1]; P.seek(n ? n.start_time : Math.max(0, S.duration - 0.5)); };
$("prevph").onclick = () => { const k = curBeat(), p = posOfBeat(S, k, G); P.seek(beatTime(k - p.start < 2 ? posOfBeat(S, p.start - 1, G).start : p.start)); };
$("nextph").onclick = () => P.seek(beatTime(nextPhraseBeat(S, curBeat())));

// ---- Üben: langsamer bei gleicher Tonhöhe, Teil oder 8er-Phrase wiederholen, hörbare Counts. Die Schleife selbst läuft im Player.
const LOOPS = [["", "Wiederholen ist aus."], ["Teil", "Der aktuelle Teil wird wiederholt."], ["8", "Die aktuelle Phrase (8 Counts) wird wiederholt."]];
let loopMode = 0, clickOn = device.get("click", false), clicks = [];
const comma = n => String(n).replace(".", ",");
const paintBpm = () => { const r = P?.rate() ?? 1; $("bpmbadge").textContent = Math.round(S.bpm * r) + " BPM" + (r < 1 ? ` (${comma(r)}×)` : ""); };
function paintPractice(msg = "") {
  const r = P?.rate() ?? 1, mark = (b, on, cls = "primary") => { b.classList.toggle(cls, on); b.setAttribute("aria-pressed", on); };
  $("practice").hidden = $("loop").hidden = P?.kind !== "audio"; $("practicemsg").textContent = msg;
  paintBpm();
  $("speed").querySelectorAll("button").forEach(b => mark(b, +b.dataset.r === r)); $("loops").querySelectorAll("button").forEach(b => mark(b, +b.dataset.l === loopMode)); mark($("clickbtn"), clickOn);
  mark($("loop"), loopMode > 0, "on"); $("loop").dataset.mode = LOOPS[loopMode][0]; $("loop").title = LOOPS[loopMode][1]; $("loop").setAttribute("aria-label", "Wiederholen: " + (["aus", "aktueller Teil", "aktuelle Phrase"][loopMode]));
}
$("speed").onclick = async e => {
  const r = +e.target.closest("[data-r]")?.dataset.r; if (!r || !P) return; const kept = await P.setRate(r);
  paintPractice(r === 1 ? "" : kept ? `Tempo ${comma(r)}×, die Tonhöhe bleibt gleich.` : `Tempo ${comma(r)}×. Dieser Browser kann die Tonhöhe nicht halten, es klingt tiefer.`);
};
$("clickbtn").onclick = () => { clickOn = !clickOn; device.set("click", clickOn); paintPractice(clickOn ? "Du hörst jeden Count: die 1 hoch, die 5 mittel, die anderen leise." : ""); };
// Bereich der Schleife um die Stelle t; kurz vor einer Grenze zählt schon der nächste Teil (Teilanfänge sind auf Millisekunden gerundet)
function loopRange(t) {
  const B = S.beats, k = beatAt(S, t + 0.03), at = i => B[i] ?? S.duration; if (k < G.first || k >= G.end) return null;
  if (loopMode === 2) { const p = posOfBeat(S, k, G); return [at(p.start), at(p.start + p.len)]; }
  const sec = S.sections[sectionIndexAt(S, k)]; return sec ? [at(sec.start_beat), at(sec.end_beat)] : null;
}
function setLoopMode(m) {
  loopMode = m; P.setLoop(null); const r = m && loopRange(heard()), raw = P.time();
  if (r) { P.setLoop(r); if (raw >= r[1]) P.seek(r[0]); }
  paintPractice(LOOPS[m][1]);
}
$("loops").onclick = e => { const m = +e.target.closest("[data-l]")?.dataset.l; if (m && P) setLoopMode(loopMode === m ? 0 : m); };
$("loop").onclick = () => setLoopMode((loopMode + 1) % 3);   // aus -> aktueller Teil -> aktuelle Phrase -> aus
// Klicks 0,2 s im Voraus planen; was nach Pause, Sprung oder Tempowechsel nicht mehr passt, wieder verwerfen
function click(when, count) {
  const c = getCtx(), o = c.createOscillator(), g = c.createGain(), [f, v] = count === 1 ? [1568, 0.5] : count === 5 ? [1175, 0.32] : [880, 0.16];
  o.frequency.value = f; g.gain.setValueAtTime(0, when); g.gain.linearRampToValueAtTime(v, when + 0.002); g.gain.exponentialRampToValueAtTime(0.0005, when + 0.05);
  o.connect(g); g.connect(c.destination); o.start(when); o.stop(when + 0.06); return { when, count, off: () => g.disconnect() };
}
function scheduleClicks() {
  if (!clicks.length && !(clickOn && P?.playing())) return;
  const now = getCtx().currentTime, plan = []; clicks = clicks.filter(x => x.when > now);
  if (clickOn && P?.kind === "audio" && P.playing()) {
    const B = S.beats, t = P.time() - P.latency() * P.rate(), loop = P.loop(); let k = beatAt(S, t); if (B[k] < t) k++;
    for (let n = 0; n < 4 && k < B.length; n++, k++) {
      if (loop && B[k] >= loop[1] - 0.005) k = beatAt(S, loop[0] + 0.005);
      const when = P.ctxTimeOf(B[k]) + P.latency(); if (when > now + 0.2) break; plan.push([when, posOfBeat(S, k, G).count]);
    }
  }
  const same = (x, [w, c]) => Math.abs(x.when - w) < 0.01 && x.count === c;
  clicks = clicks.filter(x => plan.some(p => same(x, p)) || x.off()); for (const p of plan) if (!clicks.some(x => same(x, p))) clicks.push(click(Math.max(p[0], now), p[1]));
}
// Kurze Erklärung zum aktuellen Teil: was man hört und wofür der Teil typisch ist
const TIPS = {
  Derecho: "Güira auf allen Achteln, gleichmäßiger Grundrhythmus. Typisch für Grundschritt, Führung und ruhigere Figuren.",
  Majao: "Güira und Bongo auf den Schlägen, mehr Kraft. Typisch für größere, betonte Bewegungen.",
  Mambo: "Instrumentaler Höhepunkt, die Gitarre führt. Raum für Footwork, Shines und Spielereien.",
  Intro: "Die Band setzt ein. Ankommen, Verbindung aufbauen, auf die erste 1 warten.",
  Break: "Pause in der Musik. Stehen bleiben, eine Pose halten oder die Stille tanzen.",
  Outro: "Der Song klingt aus. Zeit für ein schönes Ende.",
};
const tipFor = sec => sec.rhythm !== "Frei" ? TIPS[sec.rhythm] : TIPS[sec.type] || "Kein fester Rhythmus in diesem Teil.";
// Leertaste = Abspielen/Pause, außer beim Tippen oder auf einem Knopf (hier oder in der umgebenden Seite)
document.addEventListener("keydown", e => {
  const at = host.root.activeElement || document.activeElement;
  if (e.code === "Space" && P && view === "song" && host.visible() && !/INPUT|TEXTAREA|SELECT|BUTTON/.test(at?.tagName) && !document.querySelector("dialog[open]")) { e.preventDefault(); P.toggle(); }
});

// ---- Instrumente: Schalter je Kanal + Auswahl; die Trennung startet beim ersten Gebrauch
const isOn = id => S.mix.on[id] !== false;
function renderToggles() {
  $("toggles").innerHTML = CHANNELS.map(c => `<div class="tg${isOn(c.id) ? " on" : ""}" data-c="${c.id}" role="button" tabindex="0" aria-pressed="${isOn(c.id)}" style="--ic:${c.color}"><span class="ic"></span><span class="nm">${c.name}</span><button class="solo" data-solo="${c.id}" title="Nur dieses Instrument">Solo</button></div>`).join("");
  $("toggles").querySelectorAll(".tg").forEach(b => b.onclick = ev => {
    const solo = ev.target.closest("[data-solo]");
    if (solo) return applyMix(() => { for (const c of CHANNELS) S.mix.on[c.id] = c.id === solo.dataset.solo; });
    applyMix(() => { S.mix.on[b.dataset.c] = !isOn(b.dataset.c); });
  });
  $("mixinfo").textContent = S.stems === "cloud" ? "KI-Spuren (Demucs, auf deinem Rechner erzeugt): Gesang, Bass und Gitarre sind per KI getrennt; Bongo und Güira stammen aus der Schlagwerk-Spur, „Weitere“ ist alles Übrige (z. B. Klavier)." : S.stems ? "Echte Einzelspuren: Jedes Instrument ist sauber getrennt." : "Automatisch aus dem fertigen Song herausgerechnet (ohne KI). Weil sich die Instrumente im Song überlagern, bleibt in jedem Kanal etwas von den anderen hörbar. „Weitere“ enthält alles, was zu keinem der fünf Instrumente passt.";
}
async function applyMix(change) {
  if (P.kind !== "audio" || sepBusy) return;
  change();
  const gains = Object.fromEntries(CHANNELS.map(c => [c.id, isOn(c.id) ? 1 : 0]));
  if (!P.hasStems() && Object.values(gains).some(g => g === 0)) {
    sepBusy = true; renderToggles();
    try {
      let bufs = null;
      if (S.stems) {                                                              // echte Einzelspuren (z. B. Demo): laden statt rechnen
        try {
          let n = 0; bufs = {};
          await Promise.all(CHANNELS.map(async c => {
            let ab;
            if (S.stems === "cloud") { const key = S.id + "/" + c.id; let b = await getAudio(key); if (!b) { b = await cloud.getStem(S.id, c.id); putAudio(key, b); } ab = await b.arrayBuffer(); }   // KI-Spuren aus der Cloud, danach auf dem Gerät
            else { const r = await fetch(S.stems[c.id]); if (!r.ok) throw new Error(c.id); ab = await r.arrayBuffer(); }
            bufs[c.id] = await getCtx().decodeAudioData(ab); $("mixprog").textContent = `Lade Spuren … ${++n}/${CHANNELS.length}`; }));
        } catch { bufs = null; $("mixprog").textContent = "Einzelspuren nicht ladbar – trenne automatisch …"; S.stems = null; renderToggles(); }
      }
      if (!bufs) {
        if (curBuf.duration > 420) { $("mixprog").textContent = "⚠ Zu lang für die Trennung im Browser (max. 7 Minuten)."; S.mix.on = {}; renderToggles(); sepBusy = false; return; }
        const ch = channels22k(curBuf), st = await separate(ch[0], ch[1] || ch[0], 22050, f => { $("mixprog").textContent = `Trenne Instrumente … ${Math.round(f * 100)} % (einmalig)`; });
        bufs = {}; for (const c of CHANNELS) { const b = getCtx().createBuffer(1, st[c.id].length, 22050); b.copyToChannel(st[c.id], 0); bufs[c.id] = b; }
      }
      P.setStems(bufs); $("mixprog").textContent = "";
    } catch (e) { $("mixprog").textContent = "⚠ Trennung fehlgeschlagen: " + (e.message || e); S.mix.on = {}; }
    sepBusy = false;
  }
  renderToggles(); if (P.hasStems()) P.setGains(gains); if (saved) library.save(S);
}

// ---- Zähl-Kreise (Song und Live)
function buildDots(root, n = 8) { root.innerHTML = ""; const pill = document.createElement("div"); pill.className = "pill"; for (let i = 1; i <= n; i++) { const d = document.createElement("div"); d.className = "dot8"; d.innerHTML = '<span class="n"></span><small></small>'; pill.appendChild(d); } root.appendChild(pill); }
function paintCounts(root, count, tags, len = 8) {
  [...root.firstChild.children].forEach((c, i) => { const on = i + 1 === count; c.classList.toggle("on", on); c.classList.toggle("off", i >= len); c.firstChild.textContent = i + 1; const t = tags?.[i + 1]; c.classList.toggle("ev", !!t); c.lastChild.textContent = t ? TAG[t] : ((i + 1) % 4 === 0 && i < len ? "TAP" : ""); });
}
buildDots($("counts")); buildDots($("livecounts"));
let phrasingKey = "";
function tick() {
  requestAnimationFrame(tick);
  try { frame(); } catch (e) { if (!tick.err) { tick.err = 1; console.error(e); } }
}
// Meldet der umgebenden App, was läuft (Mini-Player), und hält beim Abspielen den Bildschirm an
let told = "", awake = null;
function tell() {
  const on = !!P?.playing(), key = P ? [S.id, S.title, on].join("|") : ""; if (key === told) return; told = key;
  host.onPlay(P ? { title: S.title, artist: S.artist, playing: on } : null);
  if (on && !awake) navigator.wakeLock?.request("screen").then(w => { awake = w; w.onrelease = () => { awake = null; }; if (!P?.playing()) w.release(); }, () => {}); else if (!on) awake?.release();
}
function frame() {
  tell(); scheduleClicks(); if (!host.visible() && !P?.playing()) return;
  if (view === "song" && S && P) {
    const raw = P.time(), t = heard(), B = S.beats, lo = beatAt(S, t);
    setPlayIcon(P.playing());
    const si = lo < G.first || lo >= G.end ? -1 : sectionIndexAt(S, lo), sec = S.sections[si];
    if (loopMode && !P.loop()) { const r = loopRange(raw); if (r && raw < r[1]) P.setLoop(r); }   // nach einem Sprung: Schleife an der neuen Stelle
    const x = Math.max(0, Math.min(100, raw / S.duration * 100)) + "%";
    for (const id of ["rhythmbar", "partbar"]) { const ph = $(id).querySelector(".ph"); if (ph) ph.style.left = x; }
    $("seekfill").style.width = x; $("seekknob").style.left = x; put("seekcur", fmt(raw));
    if (si !== lastSec) {
      lastSec = si;
      for (const id of ["rhythmbar", "partbar"]) $(id).querySelectorAll(".blk").forEach(b => b.classList.toggle("on", si >= +b.dataset.from && si <= +b.dataset.to));
      $("aufbau").querySelectorAll(".li").forEach(li => li.classList.toggle("on", +li.dataset.i === si));
    }
    if (!sec) { put("fw", lo < G.first ? "Auftakt" : "Ende"); $("fw").style.color = "var(--ink-2)"; put("partnow", ""); put("fwtip", lo < G.first ? "Gleich geht es los, die erste 1 kommt." : ""); $("phrasing").innerHTML = ""; phrasingKey = ""; if (P.kind !== "clock" || P.playing()) put("next", ""); paintCounts($("counts"), 0); return; }
    $("main").style.setProperty("--fw", rc(sec.rhythm)); $("fw").style.color = ""; put("fw", sec.rhythm === "Frei" ? sec.type : sec.rhythm); put("fwtip", tipFor(sec));
    const pos = posOfBeat(S, lo, G), phr = pos.phrase - 1, tags = {};
    for (const e of S.events) if (e.phrase === phr) tags[e.count] = e.kind;
    const key = si + ":" + sec.n_phrases + ":" + sec.start_beat + ":" + G.starts.length;
    if (key !== phrasingKey) { phrasingKey = key; $("phrasing").innerHTML = '<div class="pill">' + Array.from({ length: sec.n_phrases }, (_, i) => { const p = sec.start_phrase + i, short = (G.starts[p + 1] ?? G.end) - G.starts[p] < 8; return `<div class="dot8${short ? " short" : ""}">${i + 1}</div>`; }).join("") + "</div>"; }
    const cur = phr - sec.start_phrase, line = (sec.rhythm === "Frei" ? "" : sec.type + " · ") + `Phrase ${cur + 1} von ${sec.n_phrases}`; put("partnow", line); [...$("phrasing").firstChild.children].forEach((d, i) => { d.classList.toggle("on", i === cur); });
    paintCounts($("counts"), pos.count, tags, pos.len);
    const ne = S.events.find(e => e.beat > lo), ns = S.sections[si + 1];
    put("next", `Takt ${pos.takt}` + (ne ? ` · ${TAG[ne.kind]} in ${ne.beat - lo} Counts` : "") + (ns ? ` · ${ns.rhythm === "Frei" ? ns.type : ns.rhythm} in ${ns.start_beat - lo}` : ""));
  }
  if (view === "live" && live) paintLive();
}

// ============================================================ Live mitschneiden (Analyse läuft mit, der Ton wird aufgenommen)
let live = null, lctx = null, stream = null, node = null, wake = null, rec = null, recChunks = [], pcm = null, liveFor = null;   // liveFor: Song, dessen Ausschnitt die Aufnahme ersetzt
const fullName = m => [m.artist, m.title].filter(Boolean).join(" - ");
$("livebtn").onclick = () => startLive(null);
$("addlive").onclick = () => startLive({ title: S.title, artist: S.artist, cover: S.cover });
async function startLive(target) {
  P?.stop?.();
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("Mikrofon nicht verfügbar (HTTPS nötig).");
    audioMode("play-and-record"); lctx = getCtx(); await lctx.resume();
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  } catch (e) { audioMode("playback"); const m = "⚠ " + (e.name === "NotAllowedError" ? "Mikrofon-Zugriff verweigert. Erlaube ihn in den Einstellungen des Browsers für diese Seite." : e.name === "NotFoundError" ? "Kein Mikrofon gefunden." : e.message); view === "song" ? $("partialtxt").textContent = m : status(m, true); return; }
  P = null; liveFor = target; $("livename").value = target ? fullName(target) : "";
  live = new Live(); show("live"); $("livestat").textContent = "Höre zu …"; $("livelabel").textContent = "Höre zu …";
  rec = null; recChunks = [];
  try { const mime = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm"].find(m => window.MediaRecorder?.isTypeSupported?.(m)); if (window.MediaRecorder) { rec = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 128000 } : undefined); rec.ondataavailable = e => { if (e.data?.size) recChunks.push(e.data); }; rec.start(1000); } } catch { rec = null; }
  pcm = rec ? null : [];                                               // ohne Recorder: Rohdaten sammeln und später als WAV speichern
  const ratio = lctx.sampleRate / 22050, src = lctx.createMediaStreamSource(stream); node = lctx.createScriptProcessor(2048, 1, 1);
  let frac = 0, acc = 0, cnt = 0;
  node.onaudioprocess = e => { const x = e.inputBuffer.getChannelData(0), out = new Float32Array(Math.ceil(x.length / ratio) + 1); let n = 0;
    for (let i = 0; i < x.length; i++) { acc += x[i]; cnt++; if (++frac >= ratio) { out[n++] = acc / cnt; acc = 0; cnt = 0; frac -= ratio; } }
    const part = out.subarray(0, n); if (pcm) pcm.push(part.slice()); if (!live) return; live.feed(part); live.lastPT = lctx.currentTime; live.ptTime = live.time; };
  const mute = lctx.createGain(); mute.gain.value = 0; src.connect(node); node.connect(mute); mute.connect(lctx.destination);
  try { wake = await navigator.wakeLock?.request("screen"); } catch { /* optional */ }
}
function wavBlob(chunks, sr) {
  const n = chunks.reduce((a, c) => a + c.length, 0), v = new DataView(new ArrayBuffer(44 + n * 2)), str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); str(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, "data"); v.setUint32(40, n * 2, true);
  let o = 44; for (const c of chunks) for (let i = 0; i < c.length; i++, o += 2) v.setInt16(o, Math.max(-1, Math.min(1, c[i])) * 32767, true);
  return new Blob([v.buffer], { type: "audio/wav" });
}
async function recording() {
  if (rec) { if (rec.state !== "inactive") await new Promise(r => { rec.onstop = r; try { rec.stop(); } catch { r(); } setTimeout(r, 3000); }); return recChunks.length ? new Blob(recChunks, { type: (rec.mimeType || "audio/webm").split(";")[0] }) : null; }
  return pcm?.length ? wavBlob(pcm, 22050) : null;
}
function stopLive() { node?.disconnect(); stream?.getTracks().forEach(t => t.stop()); wake?.release?.(); node = stream = wake = rec = pcm = null; live = null; audioMode("playback"); }
function paintLive() {
  $("livemeter").style.width = Math.min(100, live.level * 600) + "%";
  const t = live.ptTime != null ? live.ptTime + (lctx.currentTime - live.lastPT) : live.time, st = live.at(t);
  if (!st) { $("livestat").textContent = `Höre zu … ${Math.round(live.time)} s (ab ca. 12 s erscheint das Tempo)`; return; }
  $("livestat").textContent = `${st.bpm} BPM · ${fmt(live.time)} aufgenommen`;
  const r = ["Derecho", "Majao", "Mambo"].includes(st.label) ? st.label : "Frei";
  $("livelabel").textContent = st.label || "–"; $("live").style.setProperty("--fw", rc(r));
  paintCounts($("livecounts"), st.count);
}
$("livecancel").onclick = async () => { await recording(); stopLive(); show("home"); status(""); renderLib(); };
$("livestop").onclick = async () => {
  const name = $("livename").value.trim(), r = live?.analyzeNow(), dur = live?.time || 0, audio = await recording(); stopLive(); show("home");
  if (dur < 20) return status("⚠ Zu kurz für eine Auswertung – mindestens ca. 20 Sekunden mitschneiden.", true);
  let meta = { title: name || "Aufnahme " + new Date().toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }), artist: "" };
  if (liveFor && name === fullName(liveFor)) meta = liveFor;
  else if (name && server) { try { busy("Suche den Titel …"); const fd = new FormData(); fd.append("q", name); const j = await (await request("find", { method: "POST", body: fd })).json(); const x = j.items?.[0]; if (x) meta = { title: x.title, artist: x.artist, cover: x.cover }; } catch { /* Name bleibt */ } busy(); }
  if (audio && audio.size > 2000 && await openNew(audio, { ...meta, source: "live" })) return;      // Normalfall: die Aufnahme wird wie eine Datei ausgewertet und abgespielt
  if (!r) return status("⚠ Die Aufnahme konnte nicht ausgewertet werden.", true);
  status(""); await openSong({ ...r, id: idOf(songKey(meta.artist, meta.title) + Math.round(dur)), key: songKey(meta.artist, meta.title), ...meta, source: "live", mix: { on: {} }, v: SCHEMA }, null, false);   // Rückfall: ohne Ton, mit Stoppuhr
};

async function start() {
  renderLib(); tick();
  try { const r = await request("ping", { cache: "no-store" }), j = r.ok && await r.json(); if (j?.ok) { server = true; cloud.on = !!j.library; cloud.local = !!j.local; } } catch { /* ohne Server: Datei, Demo und Live */ }
  if (cloud.local) setInterval(pollKI, 2000);
  await adoptDeviceSongs(); renderCloud(); renderLib(); await syncCloud();
}
start();
// Steuerung für die umgebende App
export const controls = {
  back: () => { if (view === "song") $("back").onclick(); return view === "home"; },   // false: es läuft gerade eine Aufnahme
  pause: () => { if (P?.playing()) P.toggle(); }, toggle: () => P?.toggle(),
  refresh: () => { if (view === "home") syncCloud(); },
};
window.__app = { get S() { return S; }, get P() { return P; }, get G() { return G; } };   // für Tests
