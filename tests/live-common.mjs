// Gemeinsames der Oberflächen-Tests (live-ui.mjs, live-lab.mjs): App bereitstellen, Geräte öffnen, anmelden, Ergebnisse melden
import http from "node:http"; import fs from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url";
import * as playwright from "playwright";

export const [engine = "chromium", given = ""] = process.argv.slice(2), ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), SHOTS = path.join(ROOT, "shots"); fs.mkdirSync(SHOTS, { recursive: true });
export const wait = (ms) => new Promise((r) => setTimeout(r, ms)), problems = []; let bad = 0;
export const check = (name, ok, info = "") => { console.log(`${ok ? "ok    " : "FEHLER"} ${name}${info ? "  – " + String(info).replace(/\s+/g, " ").slice(0, 220) : ""}`); if (!ok) bad++; };
export const note = (name, info) => console.log(`info   ${name}  – ${String(info).slice(0, 220)}`);
export let url = given;
if (!url) {
  const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".mp3": "audio/mpeg", ".png": "image/png", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json" };
  await new Promise((ok) => http.createServer((q, r) => { let f = path.join(ROOT, decodeURIComponent(new URL(q.url, "http://x").pathname).replace(/^\/bachata-lab/, "")); if (f.endsWith("/")) f += "index.html"; if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); } r.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(r); }).listen(8099, "127.0.0.1", ok));
  url = "http://localhost:8099/bachata-lab/";
}
const phone = engine === "webkit" ? playwright.devices["iPhone 14"] : playwright.devices["Pixel 7"];
export const open = (args = []) => playwright[engine].launch(engine === "chromium" ? { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", ...args] } : {});
export const device = async (browser, name, opt = {}) => {
  const ctx = await browser.newContext({ ...phone, deviceScaleFactor: 1.5, locale: "de-DE", timezoneId: "Europe/Berlin", ...(engine === "chromium" ? { permissions: ["microphone"] } : {}), ...opt }), p = await ctx.newPage(); p.setDefaultTimeout(45000);
  p.on("pageerror", (e) => problems.push(`${name}: ${e.message}`)); p.on("console", (m) => { if (m.type() === "error") problems.push(`${name} [Konsole] ${m.text().slice(0, 200)} ${m.location().url.slice(0, 120)}`); });
  p.shot = async (n) => { await p.screenshot({ path: path.join(SHOTS, `${engine}-${n}.jpg`), type: "jpeg", quality: 70 }); if (process.env.LOG_SHOTS) console.log(`BILD ${engine}-${n} ${(await p.screenshot({ type: "jpeg", quality: 45, scale: "css" })).toString("base64")}`); }; p.app = (fn, a) => p.evaluate(fn, a);
  p.msg = (id, re, ms = 45000) => p.waitForFunction(([i, r]) => new RegExp(r).test(document.querySelector("#musicApp").shadowRoot.getElementById(i).textContent), [id, re.source], { timeout: ms });
  return p;
};
export const enter = async (p, mail, pw, isNew) => { await p.goto(url); await p.waitForSelector("#authView:not([hidden])"); if (isNew) await p.click("#authToggle"); await p.fill("#aEmail", mail); await p.fill("#aPw", pw); await p.click("#authSubmit"); await p.waitForSelector("#appView:not([hidden])"); };
export const tokenOf = (p) => p.evaluate(() => { const k = Object.keys(localStorage).find((x) => /^sb-.*-auth-token$/.test(x)), s = JSON.parse(localStorage.getItem(k)); return { token: s.access_token, id: s.user.id }; });
// Fehler in der Konsole melden (YouTube selbst, die Bedienleiste von Safari und bewusst getrennte Verbindungen zählen nicht) und mit dem passenden Ergebnis enden
export const finish = () => { const own = problems.filter((x) => !/youtube|ytimg|ERR_INTERNET|ERR_FAILED|fetch|WebGL: context lost|iconName = /i.test(x)); check("Keine Fehler in der Browser-Konsole", !own.length, own.slice(0, 4).join(" || ")); console.log(bad ? `\n${bad} Prüfung(en) fehlgeschlagen` : "\nAlles in Ordnung"); process.exit(bad ? 1 : 0); };
