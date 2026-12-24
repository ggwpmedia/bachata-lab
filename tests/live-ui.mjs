// Bedient die echte App im Browser gegen das echte Supabase: Konto anlegen, Song suchen, Hörprobe, Datei, Instrumente, zweites Gerät,
// Übernahme aus der bisherigen Musicality-Bibliothek, Mitschneiden. Wegwerf-Konten und -Songs werden am Ende gelöscht.
//   node tests/live-ui.mjs chromium|webkit [Adresse der App]      (ohne Adresse: die Dateien dieses Checkouts über einen lokalen Server)
import http from "node:http"; import fs from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url";
import * as playwright from "playwright";
import { signUp, cleanUp } from "./live-backend.mjs";

const [engine = "chromium", given = ""] = process.argv.slice(2), ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), SHOTS = path.join(ROOT, "shots"); fs.mkdirSync(SHOTS, { recursive: true });
const OLD = "https://bachata-musicality-staging.hello-gameofjones.workers.dev/api/lib/", CODE = "labtest-" + crypto.randomUUID().slice(0, 12), DEMO = fs.readFileSync(path.join(ROOT, "musik/demo/demo-bachata.mp3"));
let bad = 0, url = given; const wait = (ms) => new Promise((r) => setTimeout(r, ms)), problems = [];
const check = (name, ok, info = "") => { console.log(`${ok ? "ok    " : "FEHLER"} ${name}${info ? "  – " + String(info).replace(/\s+/g, " ").slice(0, 220) : ""}`); if (!ok) bad++; };
const note = (name, info) => console.log(`info   ${name}  – ${String(info).slice(0, 220)}`);
if (!url) {
  const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".mp3": "audio/mpeg", ".png": "image/png", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json" };
  await new Promise((ok) => http.createServer((q, r) => { let f = path.join(ROOT, decodeURIComponent(new URL(q.url, "http://x").pathname).replace(/^\/bachata-lab/, "")); if (f.endsWith("/")) f += "index.html"; if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); } r.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(r); }).listen(8099, "127.0.0.1", ok));
  url = "http://localhost:8099/bachata-lab/";
}
const phone = engine === "webkit" ? playwright.devices["iPhone 14"] : playwright.devices["Pixel 7"];
const open = (args = []) => playwright[engine].launch(engine === "chromium" ? { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", ...args] } : {});
const device = async (browser, name) => {
  const ctx = await browser.newContext({ ...phone, deviceScaleFactor: 1.5, locale: "de-DE", timezoneId: "Europe/Berlin", ...(engine === "chromium" ? { permissions: ["microphone"] } : {}) }), p = await ctx.newPage(); p.setDefaultTimeout(45000);
  p.on("pageerror", (e) => problems.push(`${name}: ${e.message}`)); p.on("console", (m) => { if (m.type() === "error") problems.push(`${name} [Konsole] ${m.text().slice(0, 200)} ${m.location().url.slice(0, 120)}`); });
  p.shot = async (n) => { await p.screenshot({ path: path.join(SHOTS, `${engine}-${n}.jpg`), type: "jpeg", quality: 70 }); if (process.env.LOG_SHOTS) console.log(`BILD ${engine}-${n} ${(await p.screenshot({ type: "jpeg", quality: 45, scale: "css" })).toString("base64")}`); }; p.app = (fn, a) => p.evaluate(fn, a);
  p.msg = (id, re, ms = 45000) => p.waitForFunction(([i, r]) => new RegExp(r).test(document.querySelector("#musicApp").shadowRoot.getElementById(i).textContent), [id, re.source], { timeout: ms });
  return p;
};
const enter = async (p, mail, pw, isNew) => { await p.goto(url); await p.waitForSelector("#authView:not([hidden])"); if (isNew) await p.click("#authToggle"); await p.fill("#aEmail", mail); await p.fill("#aPw", pw); await p.click("#authSubmit"); await p.waitForSelector("#appView:not([hidden])"); };
const music = async (p) => { await p.locator("[data-tab=music]:visible").click(); await p.waitForSelector("#cloud .link"); };
const tokenOf = (p) => p.evaluate(() => { const k = Object.keys(localStorage).find((x) => /^sb-.*-auth-token$/.test(x)), s = JSON.parse(localStorage.getItem(k)); return { token: s.access_token, id: s.user.id }; });
const song = () => ({ time: window.__app.P?.time?.() ?? -1, kind: window.__app.P?.kind, playing: window.__app.P?.playing?.(), title: window.__app.S?.title, bpm: window.__app.S?.bpm, n: window.__app.S?.sections?.length, partial: window.__app.S?.partial });

const helper = await signUp("ui-h"), host = helper.email.split("@")[1], mail = `labtest-ui-${engine}-${Date.now()}@${host}`, pw = "T" + crypto.randomUUID(); let me = null, browser = await open();
try {
  const a = await device(browser, "Gerät 1"); await enter(a, mail, pw, true); me = await tokenOf(a); check("Konto über die Oberfläche angelegt", !!me.id);
  await music(a); check("Musik öffnet in derselben Seite", a.context().pages().length === 1 && a.url().endsWith("#music") && await a.isVisible(".nav"), a.url()); await a.shot("1-musik");

  // ---- Suche nach Namen
  await a.fill("#musicApp #q", "la bachata manuel turizo"); let t = Date.now(); await a.click("#go"); await a.waitForSelector("#results .mini"); const titles = await a.locator("#results .mini h3").allTextContents();
  check("Songsuche", /la bachata/i.test(titles[0]), `${titles.length} Treffer in ${Date.now() - t} ms: ${titles.slice(0, 3).join(" | ")}`); await wait(1200); await a.shot("2-suche");
  const covers = await a.evaluate(() => [...document.querySelector("#musicApp").shadowRoot.querySelectorAll("#results img.cov")].map((i) => i.naturalWidth)); check("Cover-Bilder laden", covers.length > 0 && covers.every((w) => w > 0), covers.join(","));
  t = Date.now(); await a.locator("#results .mini").first().click(); await a.waitForSelector("#song:not([hidden])"); let s = await a.app(song); check("Hörprobe geladen und ausgewertet", s.kind === "audio" && s.partial && s.bpm > 60, `${s.title}, ${s.bpm} BPM, ${s.n} Teile, ${Date.now() - t} ms`); await a.shot("3-hoerprobe");
  await a.click("#play"); await wait(2500); s = await a.app(song); check("Hörprobe spielt", s.playing && s.time > 1, `${s.time.toFixed(1)} s`); await a.click("#play");
  await a.click("#save"); await a.msg("savemsg", /Gesichert in deinem Konto|⚠/); check("Hörprobe gespeichert", /Gesichert/.test(await a.textContent("#savemsg")), await a.textContent("#savemsg")); await a.click("#back");
  // ---- Spotify- und YouTube-Link
  for (const [name, link, re] of [["Spotify-Link", "https://open.spotify.com/track/5ww2BF9slyYgNOk37BlC4u", /./], ["YouTube-Link", "https://www.youtube.com/watch?v=QFs3PIZb3js", /propuesta|./i]]) {
    await a.fill("#musicApp #q", link); await a.click("#go"); await a.waitForFunction(() => { const r = document.querySelector("#musicApp").shadowRoot; return !r.getElementById("song").hidden || r.querySelector("#results .mini") || /⚠|Nichts/.test(r.getElementById("status").textContent); });
    if (await a.isVisible("#results .mini")) await a.locator("#results .mini").first().click(); await a.waitForSelector("#song:not([hidden])"); s = await a.app(song); check(name, s.kind === "audio" && re.test(s.title), `${s.title}, ${s.bpm} BPM`); await a.click("#back");
  }
  // ---- eigene Datei: ganzer Song
  t = Date.now(); await a.locator("#musicApp #file").setInputFiles({ name: "Testband - Ganzer Song.mp3", mimeType: "audio/mpeg", buffer: DEMO }); await a.waitForFunction(() => window.__app.S?.title === "Ganzer Song"); s = await a.app(song); check("Datei: ganzer Song ausgewertet", s.kind === "audio" && !s.partial && s.n >= 6 && Math.abs(s.bpm - 124) < 1, `${s.bpm} BPM, ${s.n} Teile, ${Date.now() - t} ms`);
  await a.click("#play"); await wait(3000); s = await a.app(song); check("Ganzer Song spielt", s.playing && s.time > 1.5, `${s.time.toFixed(1)} s`); await a.shot("4-song");
  await a.locator("[data-tab=home]:visible").click(); await wait(400); check("Mini-Player in anderen Bereichen", await a.isVisible("#miniPlay"), await a.textContent("#miniOpen")); await a.shot("5-mini"); await a.click("#miniTgl"); await a.click("#miniOpen"); await a.waitForSelector("#song:not([hidden])");
  t = Date.now(); await a.locator("[data-c=gesang]").click({ position: { x: 20, y: 20 } }); await a.waitForFunction(() => window.__app.P.hasStems(), null, { timeout: 90000 }); check("Instrumente trennen", true, `${Date.now() - t} ms`); await a.locator("#instr").scrollIntoViewIfNeeded(); await a.shot("6-instrumente");
  await a.click("#save"); await a.msg("savemsg", /Gesichert in deinem Konto|⚠/); check("Ganzer Song samt Audio im Konto", /Gesichert/.test(await a.textContent("#savemsg")), await a.textContent("#savemsg"));
  const data = await a.app(() => JSON.parse(JSON.stringify(window.__app.S))); await a.click("#back"); await wait(1500); check("Songliste", await a.locator("#lib .mini").count() === 2, await a.textContent("#cloud")); await a.shot("7-liste");

  // ---- bisherige Bibliothek: Testsong unter einem Wegwerf-Code ablegen (für den Schritt weiter unten)
  const put = async (what, body, type) => (await fetch(`${OLD}${what}?id=alttest`, { method: "PUT", headers: { "x-lib-code": CODE, "content-type": type }, body })).status;
  note("Testsong in die bisherige Bibliothek", [await put("song", JSON.stringify({ ...data, id: "alttest", title: "Aus der alten App", artist: "Früher", key: "frueher|aus der alten app", stems: null }), "application/json"), await put("audio", DEMO, "audio/mpeg")].join(" / "));

  // ---- zweites Gerät
  const b = await device(browser, "Gerät 2"); await enter(b, mail, pw, false); await music(b); await b.waitForFunction(() => document.querySelector("#musicApp").shadowRoot.querySelectorAll("#lib .mini").length === 2); check("Zweites Gerät sieht beide Songs", true);
  t = Date.now(); await b.locator("#lib .mini", { hasText: "Ganzer Song" }).click(); await b.waitForSelector("#song:not([hidden])"); s = await b.app(song); check("Zweites Gerät lädt das Audio", s.kind === "audio", `${Date.now() - t} ms`); await b.app(() => window.__app.P.seek(20)); const phase = await b.app(() => window.__app.S.phase); await b.click("#fx-fwd"); await wait(1700); await b.msg("savemsg", /Gesichert in deinem Konto|⚠/);
  await a.locator("[data-tab=home]:visible").click(); await a.locator("[data-tab=music]:visible").click(); await wait(2500); await a.locator("#lib .mini", { hasText: "Ganzer Song" }).click(); await a.waitForSelector("#song:not([hidden])"); check("Korrektur kommt auf Gerät 1 an", await a.app((p) => window.__app.S.phase !== p && window.__app.S.manual === true, phase), `Zählung ${phase} -> ${await a.app(() => window.__app.S.phase)}`); await a.click("#back");

  // ---- Übernahme aus der bisherigen App (deren Speicher braucht bis zu einer Minute, bis neue Einträge überall sichtbar sind)
  let took = ""; for (let i = 0; i < 9; i++) { await a.click("#codeset"); await a.fill("#codein", CODE); await a.click("#codeok"); await a.msg("cloud", /übernommen\.|schon da|⚠/); took = await a.textContent("#cloud .full"); if (!/keine Songs/.test(took)) break; await wait(10000); }
  check("Songs aus der bisherigen App übernehmen", /1 Song übernommen/.test(took) && await a.locator("#lib .mini", { hasText: "Aus der alten App" }).count() === 1, took); await a.locator("#lib .mini", { hasText: "Aus der alten App" }).click(); await a.waitForSelector("#song:not([hidden])"); s = await a.app(song); check("Übernommener Song hat Audio", s.kind === "audio", s.title); await a.click("#back"); await wait(800);
  await a.locator("#lib .mini", { hasText: "Aus der alten App" }).locator("[data-ed]").click(); await a.click("#lib [data-del]"); await a.click("#lib [data-del]"); await wait(1500); await a.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.endsWith(".altAt")) localStorage.setItem(k, "0"); }); await a.reload(); await a.waitForSelector("#lib .mini"); await wait(3500); check("Gelöschter Song kommt nicht zurück", await a.locator("#lib .mini", { hasText: "Aus der alten App" }).count() === 0 && await a.locator("#lib .mini").count() === 2, (await a.locator("#lib .mini h3").allTextContents()).join(" | "));

  // ---- Töne verschiedener Aufnahmegeräte: Kann dieser Browser sie abspielen?
  for (const f of ["tests/probe.webm", "tests/probe.mp4"]) if (fs.existsSync(path.join(ROOT, f))) note("Dateityp " + f, await a.evaluate(async (b64) => { try { const c = new (window.AudioContext || window.webkitAudioContext)(), d = await c.decodeAudioData(Uint8Array.from(atob(b64), (x) => x.charCodeAt(0)).buffer); return "lesbar, " + d.duration.toFixed(1) + " s"; } catch (e) { return "NICHT lesbar: " + e.message; } }, fs.readFileSync(path.join(ROOT, f)).toString("base64")));

  // ---- Umwandlung in MP3 (WAV, Videos, Chrome-Aufnahmen): läuft der Encoder hier, und bleibt der Ton an seiner Stelle?
  const mp3 = await a.evaluate(async (base) => {
    const SR = 44100, n = SR * 6, v = new DataView(new ArrayBuffer(44 + n * 2)), str = (o, t) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0))), at = [1, 2.5, 4]; str(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); str(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, SR, true); v.setUint32(28, SR * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, "data"); v.setUint32(40, n * 2, true);
    for (const t of at) for (let i = 0; i < 40; i++) v.setInt16(44 + (t * SR + i) * 2, 26000 * Math.sin(i * 0.9) * Math.exp(-i / 12), true);
    const { portable } = await import(base + "musik/js/encode.js"), wav = new Blob([v.buffer], { type: "audio/wav" }), t0 = performance.now(), out = await portable(wav), ms = Math.round(performance.now() - t0), dec = async (b) => (await new OfflineAudioContext(1, 1, SR).decodeAudioData(await b.arrayBuffer())).getChannelData(0), x = await dec(wav), y = await dec(out);
    const peak = (d, c) => { let p = c - 600; for (let i = c - 600; i < c + 2400; i++) if (Math.abs(d[i]) > Math.abs(d[p])) p = i; return p; }; return { type: out.type, ms, off: at.map((t) => peak(y, t * SR) - peak(x, t * SR)) };
  }, url);
  check("Umwandlung in MP3", mp3.type === "audio/mpeg" && mp3.off.every((o) => Math.abs(o) < 1200), `Versatz ${mp3.off.join("/")} Samples (${(mp3.off[0] / 44.1).toFixed(1)} ms), ${mp3.ms} ms für 6 s`);

  // ---- Mitschneiden (nur Chromium: der Demo-Song kommt als Mikrofonsignal)
  if (engine === "chromium") {
    const wav = path.join(ROOT, "mic.wav"); fs.writeFileSync(wav, Buffer.from(await a.evaluate(async () => { const c = new AudioContext({ sampleRate: 48000 }), d = await c.decodeAudioData(await (await fetch("musik/demo/demo-bachata.mp3")).arrayBuffer()), x = d.getChannelData(0), n = x.length, v = new DataView(new ArrayBuffer(44 + n * 2)), str = (o, t) => [...t].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0))); str(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); str(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 48000, true); v.setUint32(28, 96000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, "data"); v.setUint32(40, n * 2, true); for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x[i])) * 32767, true); const u = new Uint8Array(v.buffer); let o = ""; for (let i = 0; i < u.length; i += 32768) o += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(o); }), "base64"));
    await browser.close(); browser = await open([`--use-file-for-fake-audio-capture=${wav}%noloop`]); const m = await device(browser, "Mikrofon"); await enter(m, mail, pw, false); await music(m); await m.click("#livebtn"); await m.waitForSelector("#live:not([hidden])"); await wait(35000); const st = await m.textContent("#livestat"), lab = await m.textContent("#livelabel"); await m.shot("8-live"); await m.fill("#livename", "Mitschnitt"); await m.click("#livestop"); await m.waitForSelector("#song:not([hidden])"); s = await m.app(song);
    check("Live: Tempo während der Aufnahme", /12[34](\.\d)? BPM/.test(st), `${st} · ${lab}`); check("Aufnahme ausgewertet und abspielbar", s.kind === "audio" && Math.abs(s.bpm - 124) < 1.5, `${s.title}, ${s.bpm} BPM, ${s.n} Teile`); await m.shot("9-aufnahme");
    await m.click("#save"); await m.msg("savemsg", /Gesichert in deinem Konto|⚠/); check("Aufnahme im Konto", /Gesichert/.test(await m.textContent("#savemsg")), await m.textContent("#savemsg"));
  }
  // ---- offline (nur auf der veröffentlichten Seite: dort läuft der Service Worker)
  if (url.startsWith("https:") && engine === "chromium") {
    const ctx = browser.contexts()[0], m = ctx.pages()[0]; await m.goto(url + "#music"); await wait(4000); await ctx.setOffline(true); await m.reload(); await m.waitForSelector("#lib .mini", { timeout: 20000 }).catch(() => {}); check("Start ohne Internet", await m.locator("#lib .mini").count() > 0, `${await m.locator("#lib .mini").count()} Songs`); await m.shot("10-offline"); await ctx.setOffline(false);
  }
} catch (e) {
  check("Ablauf ohne Abbruch", false, e.message.split("\n")[0]); console.log(e.stack.split("\n").slice(0, 40).join("\n"));
  for (const [i, p] of browser.contexts().flatMap((c) => c.pages()).entries()) await Promise.race([p.shot("abbruch-" + i), wait(8000)]).catch(() => {});
}
finally {
  await browser.close().catch(() => {});
  note("Testsong aus der bisherigen Bibliothek gelöscht", (await fetch(`${OLD}song?id=alttest`, { method: "DELETE", headers: { "x-lib-code": CODE } }).catch(() => ({}))).status);
  for (const u of [me, helper]) if (u) check("Testkonto gelöscht", (await cleanUp(u)).status < 300);
}
const own = problems.filter((x) => !/youtube|ytimg|ERR_INTERNET|ERR_FAILED|fetch/i.test(x)); check("Keine Fehler in der Browser-Konsole", !own.length, own.slice(0, 4).join(" || "));
console.log(bad ? `\n${bad} Prüfung(en) fehlgeschlagen` : "\nAlles in Ordnung"); process.exit(bad ? 1 : 0);
