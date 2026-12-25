// Bedient die Figuren-Bibliothek gegen das echte Supabase: Tutorial per YouTube-Link, eigenes Video (unverändert und zugeschnitten/verkleinert),
// Tempo und Übungsschleife, Filter, Abgleich mit einem zweiten Gerät, Löschen samt Video. Wegwerf-Konten werden am Ende gelöscht.
//   node tests/live-lab.mjs chromium|webkit [Adresse der App]
import path from "node:path"; import { signUp, cleanUp, files } from "./live-backend.mjs"; import { engine, ROOT, wait, check, note, open, device, enter, tokenOf, finish } from "./live-common.mjs";

const VIDEO = path.join(ROOT, "tests/probe-video.mov"), helper = await signUp("lab-h"), mail = `labtest-lab-${engine}-${Date.now()}@${helper.email.split("@")[1]}`, pw = "T" + crypto.randomUUID(); let me = null, browser = await open();
const tab = (p, t) => p.locator(`[data-tab=${t}]:visible`).click(), card = (p, t) => p.locator("#libList .card", { hasText: t }), closed = (p, d, ms = 60000) => p.waitForSelector(`#${d}[open]`, { state: "detached", timeout: ms });
const show = async (p, t) => { await tab(p, "lib"); await card(p, t).locator(".info").click(); await p.waitForSelector("#detailDlg[open]"); };
const add = async (p, t, fill) => { await p.locator("[data-add]:visible").first().click(); await p.waitForSelector("#editDlg[open]"); const info = await fill(); await p.fill("#fTitle", t); await p.click("#saveBtn"); await closed(p, "editDlg"); return info; };
const pick = async (p) => { await p.setInputFiles("#fFile", VIDEO); await p.waitForFunction(() => /MB/.test(document.querySelector("#fFileInfo").textContent) && !/gelesen/.test(document.querySelector("#fFileInfo").textContent)); return `${await p.textContent("#fFileInfo")} · ${await p.textContent("#vEst")}`; };
const synced = (p) => p.waitForFunction(() => document.querySelector("#sync").textContent.trim() === "Sync");
// Läuft das Video in der offenen Figur? (stumm, sonst verlangt der Browser einen Fingertipp)
const plays = (p) => p.evaluate(async () => { const v = document.querySelector("#vid"), t0 = performance.now(); while (v.readyState < 2 && performance.now() - t0 < 20000) await new Promise((r) => setTimeout(r, 100)); v.muted = true; await v.play().catch(() => {}); await new Promise((r) => setTimeout(r, 1500)); return { time: v.currentTime, duration: v.duration, w: v.videoWidth, h: v.videoHeight, err: v.error?.message || "" }; });
try {
  const a = await device(browser, "Gerät 1"); await enter(a, mail, pw, true); me = await tokenOf(a); check("Konto angelegt", !!me.id);

  // ---- Tutorial per YouTube-Link
  const title = await add(a, "Testfigur YouTube", async () => { await a.fill("#fLink1", "https://www.youtube.com/watch?v=dhHGdBBF7Xk"); await a.waitForFunction(() => document.querySelector("#fTitle").value.trim().length > 3, null, { timeout: 15000 }).catch(() => {}); const t = await a.inputValue("#fTitle"); await a.click("#fStatusSel [data-s=lernen]"); return t; });
  check("YouTube-Link: Titel wird geholt", title.length > 3, title); await tab(a, "lib"); await card(a, "Testfigur YouTube").waitFor(); check("Karte mit Vorschaubild", await a.waitForFunction(() => document.querySelector("#libList .card img")?.naturalWidth > 0, null, { timeout: 15000 }).then(() => true, () => false));
  await show(a, "Testfigur YouTube"); const ready = await a.waitForSelector("[data-rate='0.5']:not([disabled])", { timeout: 25000 }).then(() => true, () => false); check("YouTube-Player mit Tempo und Schleife", ready, ready ? "" : await a.textContent("#loopHint"));
  if (ready) {
    const st = await a.evaluate(async () => { const y = YT.get("ytp"); y.mute(); y.playVideo(); for (let i = 0; i < 40 && y.getPlayerState() !== 1; i++) await new Promise((r) => setTimeout(r, 250)); return y.getPlayerState(); });
    if (st === 1) { await a.click("[data-rate='0.5']"); await wait(1200); const r = await a.evaluate(() => YT.get("ytp").getPlaybackRate()); check("YouTube: halbes Tempo", r === 0.5, r + "×");
      await a.click("[data-rate='1']"); await a.click("#setA"); await wait(2500); await a.click("#setB"); await a.click("#loopTgl"); const seen = []; for (let i = 0; i < 40; i++) { seen.push(await a.evaluate(() => YT.get("ytp").getCurrentTime())); await wait(200); } const back = seen.filter((t, i) => i && t < seen[i - 1] - 0.5).length; check("YouTube: Übungsschleife", back >= 1, `${Math.min(...seen.slice(5)).toFixed(1)}–${Math.max(...seen).toFixed(1)} s, ${back}× zurück`); } else note("YouTube: Abspielen", `in dieser Testumgebung nicht möglich (Zustand ${st})`);
  }
  await a.shot("lab-1-youtube"); await a.locator("#detailDlg [data-close]").first().click(); await closed(a, "detailDlg");

  // ---- eigenes Video: unverändert hochladen, abspielen, Tempo, Übungsschleife
  let info = await add(a, "Testfigur Video", () => pick(a)); check("Eigenes Video erkannt und hochgeladen", /0:24/.test(info), info); await show(a, "Testfigur Video"); let v = await plays(a); check("Eigenes Video spielt", v.time > 0.5 && Math.abs(v.duration - 24) < 1, JSON.stringify(v));
  // Zeitverlauf mitschreiben: zeigt, ob der Browser beim Tempowechsel oder Springen hängen bleibt
  await a.evaluate(() => { const v = document.querySelector("#vid"); let t = v.currentTime, at = performance.now(); window.__halt = { max: 0, bei: "" }; const i = setInterval(() => { if (!v.isConnected) return clearInterval(i); const now = performance.now(); if (v.currentTime !== t || v.paused) { t = v.currentTime; at = now; } else if (now - at > window.__halt.max) window.__halt = { max: Math.round(now - at), bei: `${t.toFixed(2)} s, ${v.playbackRate}×, bereit ${v.readyState}${v.seeking ? ", springt" : ""}` }; }, 50); });
  await a.click("[data-rate='0.5']"); check("Eigenes Video: halbes Tempo", await a.evaluate(() => document.querySelector("#vid").playbackRate) === 0.5); await a.click("[data-rate='1']");
  const from = await a.evaluate(() => document.querySelector("#vid").currentTime); await a.click("#setA"); await a.waitForFunction((t) => document.querySelector("#vid").currentTime > t + 1.7, from, { timeout: 20000 }); await a.click("#setB"); await a.click("#loopTgl"); const loop = await a.evaluate(async () => { const v = document.querySelector("#vid"), seen = []; for (let i = 0; i < 50; i++) { seen.push(v.currentTime); await new Promise((r) => setTimeout(r, 100)); } return { min: Math.min(...seen.slice(5)), max: Math.max(...seen), back: seen.filter((t, i) => i && t < seen[i - 1]).length }; });
  check("Übungsschleife im eigenen Video", loop.back >= 1 && loop.max - loop.min < 3.2, `${loop.min.toFixed(1)}–${loop.max.toFixed(1)} s, ${loop.back}× zurück`); const halt = await a.evaluate(() => window.__halt); note("Eigenes Video: längster Stillstand", `${halt.max} ms (${halt.bei})`); await a.shot("lab-2-video"); await a.locator("#detailDlg [data-close]").first().click(); await closed(a, "detailDlg");

  // ---- eigenes Video zugeschnitten und verkleinert
  let small = false; info = await (async () => { await a.locator("[data-add]:visible").first().click(); await a.waitForSelector("#editDlg[open]"); await pick(a); await a.selectOption("#vQual", "sd"); await a.fill("#vFrom", "0:02"); await a.fill("#vTo", "0:07"); const e = await a.textContent("#vEst"); small = /Ergebnis ca/.test(e); if (!small) { await a.locator("#editDlg [data-close]").first().click(); await closed(a, "editDlg"); return e; } await a.fill("#fTitle", "Testfigur Ausschnitt"); await a.click("#saveBtn"); await closed(a, "editDlg", 90000); return e; })();
  if (small) { await show(a, "Testfigur Ausschnitt"); v = await plays(a); check("Zugeschnittenes, verkleinertes Video spielt", v.time > 0.5 && v.w > 0 && (!isFinite(v.duration) || Math.abs(v.duration - 5) < 1.2), JSON.stringify(v)); await a.locator("#detailDlg [data-close]").first().click(); await closed(a, "detailDlg"); } else note("Verkleinern im Browser", info);

  // ---- Suche, Status-Filter
  await tab(a, "lib"); await a.fill("#tab-lib #q", "youtube"); await wait(500); const hits = await a.textContent("#res"); await a.fill("#tab-lib #q", ""); await wait(400); await a.locator("#quickStatus [data-v=lernen]").click(); await wait(300); const learn = await a.textContent("#res"); await a.locator("#quickStatus [data-v=all]").click(); check("Suche und Status-Filter", /^1 von/.test(hits) && /^1 von/.test(learn), `${hits} · ${learn}`); await synced(a);

  // ---- zweites Gerät: sieht alles, spielt das Video, „Geübt“ kommt zurück
  const b = await device(browser, "Gerät 2"); await enter(b, mail, pw, false); await tab(b, "lib"); await card(b, "Testfigur Video").waitFor(); check("Zweites Gerät sieht alle Figuren", await b.locator("#libList .card").count() === (small ? 3 : 2), await b.textContent("#res"));
  await show(b, "Testfigur Video"); v = await plays(b); check("Zweites Gerät spielt das eigene Video", v.time > 0.5, JSON.stringify(v)); const box = await b.locator("#pl").boundingBox(); check("Hochkant-Video wird groß gezeigt", box.height > box.width * 1.3, `${Math.round(box.width)}×${Math.round(box.height)}`); check("Übungsschleife ist mitgekommen", /\d:\d\d – \d:\d\d/.test(await b.textContent("#loopOut")), await b.textContent("#loopOut")); await b.click("#dPracBtn"); await synced(b); await wait(800);
  await a.reload(); await a.waitForSelector("#appView:not([hidden])"); await synced(a); await wait(1200); await show(a, "Testfigur Video"); check("„Geübt“ kommt auf Gerät 1 an", (await a.textContent("#dPrac")) === "1", await a.textContent("#dLast")); await a.locator("#detailDlg [data-close]").first().click(); await closed(a, "detailDlg");

  // ---- Löschen: Figur und Videodatei sind weg
  const before = (await files({ ...me }, "bachata-videos")).length; for (const t of ["Testfigur Video", ...(small ? ["Testfigur Ausschnitt"] : [])]) { await show(a, t); await plays(a); await a.click("#dDel"); await a.click("#cYes"); await closed(a, "detailDlg"); } await synced(a); await wait(1500);
  const left = await files({ ...me }, "bachata-videos"); check("Löschen entfernt Figur und Video", before === (small ? 2 : 1) && left.length === 0 && await a.locator("#libList .card").count() === 1, `${before} Dateien vorher, ${left.length} danach`);
} catch (e) {
  check("Ablauf ohne Abbruch", false, e.message.split("\n")[0]); console.log(e.stack.split("\n").slice(0, 25).join("\n"));
  for (const [i, p] of browser.contexts().flatMap((c) => c.pages()).entries()) await Promise.race([p.shot("lab-abbruch-" + i), wait(8000)]).catch(() => {});
} finally {
  await browser.close().catch(() => {}); for (const u of [me, helper]) if (u) check("Testkonto gelöscht", (await cleanUp(u)).status < 300);
}
finish();
