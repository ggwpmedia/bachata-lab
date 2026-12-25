// Geht mit einer gefüllten Bibliothek durch alle Ansichten und Dialoge und meldet, was über den Bildschirmrand oder aus Knöpfen herausragt.
//   node tests/live-layout.mjs chromium|webkit [Adresse der App]      (ohne Supabase: node tests/local.mjs live-layout.mjs)
import path from "node:path"; import { signUp, cleanUp, call, post } from "./live-backend.mjs"; import { ROOT, wait, check, open, device, enter, finish } from "./live-common.mjs";

const me = await signUp("layout"), browser = await open(), found = []; let views = 0;
const STYLES = ["Sensual", "Dominicana", "Moderna", "Fusion", "BachaZouk", "Tradicional"], CATS = ["Grundschritte", "Drehungen", "Body Movement", "Footwork", "Dips & Tricks", "Kombination"], NAMES = ["Grundschritt seitlich", "Hammerlock mit doppelter Drehung und Schulterrolle", "Body Wave", "Box Step", "Sombrero"];
const rows = Array.from({ length: 24 }, (_, i) => ({ id: crypto.randomUUID(), user_id: me.id, title: NAMES[i % 5] + (i > 4 ? ` ${i}` : ""), style: STYLES[i % 6], category: CATS[(i * 5) % 6], level: 1 + (i % 5), role: "Beide", status: ["offen", "wunsch", "lernen", "kann"][i % 4], confidence: i * 4, practice_count: i,
  last_practiced: i % 4 > 1 ? new Date(Date.now() - (i + 20) * 864e5).toISOString() : null, links: [`https://www.youtube.com/watch?v=dhHGdBBF7Xk&list=PLxxxxxxxxxxxxxxxxxxxxxxxxxxxxx&index=${i}`], tags: ["paar", "langerschlagwortname"], counts: "1-2-3-tap 5-6-7-tap", teacher: "Howcast", created_at: new Date(Date.now() - i * 6e4).toISOString() }));

// Gemessen wird gegen die eingestellte Breite: Handy-Browser zoomen bei zu breitem Inhalt heraus, innerWidth wächst dann mit
const scan = (p, width) => p.evaluate((W) => {
  const out = new Set(), dialog = [...document.querySelectorAll("dialog[open]")].pop(), up = (x) => x.parentElement || x.getRootNode().host;
  const name = (el) => `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}.${String(el.className?.baseVal ?? el.className).trim().replace(/\s+/g, ".")}`, text = (el) => `„${el.textContent.trim().replace(/\s+/g, " ").slice(0, 34)}“`;
  // Seitlich verschiebbare Leisten und sauber abgeschnittene Inhalte sind Absicht
  const intended = (el) => { for (let x = up(el); x; x = up(x)) { const o = getComputedStyle(x).overflowX, r = x.getBoundingClientRect(); if (/auto|scroll/.test(o) && x.scrollWidth > x.clientWidth + 1 && !x.matches("html, body, dialog, .dlg-body")) return true; if (/hidden|clip/.test(o) && r.right <= W + 1 && r.left >= -1) return true; } return false; };
  const visit = (el) => {
    const cs = getComputedStyle(el), r = el.getBoundingClientRect(); if (cs.display === "none" || cs.visibility === "hidden") return;
    if (r.width && r.height && r.bottom > 0) {
      if ((r.right > W + 1 || r.left < -1) && cs.position !== "fixed" && !intended(el)) out.add(`${name(el)} ${Math.round(r.left)}…${Math.round(r.right)} von ${W} ${text(el)}`);
      if (el.matches("button, h1, h2, h3, .btn") && el.scrollWidth > el.clientWidth + 2 && cs.overflowX === "visible") out.add(`Text zu breit: ${name(el)} ${text(el)}`);
    }
    if (el.shadowRoot) for (const c of el.shadowRoot.children) visit(c); for (const c of el.children) visit(c);
  };
  for (const c of dialog ? [dialog] : document.body.children) if (c.tagName !== "DIALOG" || c.open) visit(c);
  return [...out].slice(0, 5);
}, width);
async function walk(width) {
  const wide = width > 700, p = await device(browser, `${width} breit`, { viewport: { width, height: wide ? 900 : 780 }, deviceScaleFactor: 1, ...(wide ? { isMobile: false, hasTouch: false, userAgent: undefined } : {}) }); await enter(p, me.email, me.password, false); await p.waitForSelector("#tab-home .hero");
  const look = async (name, shot) => { await wait(350); views++; for (const x of await scan(p, width)) found.push(`${width} ${name}: ${x}`); if (shot && width === 390) await p.shot("layout-" + shot); };
  const tab = (t) => p.locator(`[data-tab=${t}]:visible`).click(), close = (d) => p.evaluate((i) => document.getElementById(i).close(), d);
  await look("Lernen", "1-lernen"); await p.locator("#tab-home [data-style]").first().click(); await look("Stil", "2-stil"); await close("styleDlg");
  await tab("lib"); await look("Bibliothek", "3-bibliothek"); await p.click("#openFilters"); await look("Filter", "4-filter"); await close("filterDlg");
  await p.locator("#libList .card .info").first().click(); await wait(500); await look("Figur", "5-figur"); await p.click("#dDel"); await look("Löschfrage"); await close("confirmDlg"); await close("detailDlg");
  await p.locator("[data-add]:visible").first().click(); await p.fill("#fLink1", rows[0].links[0]); await p.setInputFiles("#fFile", path.join(ROOT, "tests/probe-video.mov")); await wait(700); await p.evaluate(() => { document.querySelector("#moreBox").open = true; }); await look("Bearbeiten", "6-bearbeiten"); await close("editDlg");
  await tab("board"); await look("Board", "7-board"); await p.click("#menuBtn"); await look("Menü", "8-menue"); await close("menuDlg");
  await tab("music"); await p.waitForSelector("#cloud .link"); await look("Musik", "9-musik"); await p.locator("#cloud .link").first().click(); await look("Songs übernehmen");
  await p.evaluate(() => document.querySelector("#musicApp").shadowRoot.querySelectorAll("details").forEach((d) => { d.open = true; })); await p.locator("#musicApp").getByText("Demo", { exact: true }).first().click(); await p.waitForFunction(() => window.__app?.S?.sections?.length > 2); await wait(600); await look("Song", "10-song");
  await p.evaluate(() => document.querySelector("#musicApp").shadowRoot.querySelectorAll("details").forEach((d) => { d.open = true; })); await look("Song mit Begriffen"); await tab("lib"); await look("Mini-Player"); await p.context().close();
}
try {
  const r = await call("/rest/v1/bachata_tutorials", post(rows, me.token, { prefer: "return=minimal" })); check("Bibliothek gefüllt", r.status < 300, r.status);
  await Promise.all([320, 390].map(walk)); await Promise.all([768, 1280].map(walk));
  for (const x of found) console.log("       " + x.slice(0, 220)); check("Nichts ragt über den Rand", !found.length, `${views} Ansichten in vier Breiten, ${found.length} Auffälligkeiten`);
} catch (e) { check("Ablauf ohne Abbruch", false, e.message.split("\n")[0]); console.log(e.stack.split("\n").slice(0, 20).join("\n")); } finally { await browser.close().catch(() => {}); check("Testkonto gelöscht", (await cleanUp(me)).status < 300); }
finish();
