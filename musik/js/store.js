// Speicherung: Songs (Analyse) in localStorage, Audio in IndexedDB - sofort und offline auf diesem Gerät.
// Zusätzlich dauerhaft auf dem Server (cloud): im Konto von Bachata Lab (account.js) oder getrennt je Bibliotheks-Code.
import { host, device, marks } from "./host.js";
export const norm = s => (s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\(.*?\)|\[.*?\]/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
export const songKey = (artist, title) => norm(artist) + "|" + norm(title);

// Anfragen an den Server (Suche, Hörproben, Bibliothek): über die einbettende App oder api/… desselben Servers.
export const request = (path, opt) => host.request ? host.request(path, opt) : fetch("api/" + path, opt);
export const SCHEMA = 5;   // Version des Song-Formats (einzige Quelle). Ältere Songs werden beim Öffnen umgestellt bzw. neu ausgewertet, nie gelöscht.
export const library = {
  all: () => Object.values(device.get("songs", {})).sort((a, b) => b.saved - a.saved),
  get: id => device.get("songs", {})[id] || null,
  findByKey: k => library.all().find(s => s.key === k && !s.partial) || null,
  save(song, at = Date.now()) {
    const m = device.get("songs", {}); m[song.id] = { ...song, saved: at }; if (device.set("songs", m)) return true;
    // Gerätespeicher voll: älteste Songs, die sicher im Song-Speicher liegen, hier entfernen (sie bleiben in der Liste und laden beim Öffnen neu)
    const safe = cloud.on ? cloud.known() : {}, old = Object.values(m).filter(s => s.id !== song.id && safe[s.id]).sort((a, b) => a.saved - b.saved);
    for (const s of old) { delete m[s.id]; if (device.set("songs", m)) return true; }
    return false;
  },
  remove(id) { const m = device.get("songs", {}); delete m[id]; device.set("songs", m); dropAudio(id); },
};
const idb = (space = host.space) => new Promise((res, rej) => { const r = indexedDB.open(space + "bachata", 1); r.onupgradeneeded = () => r.result.createObjectStore("audio"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const dropAudio = id => { idb().then(db => { const t = db.transaction("audio", "readwrite").objectStore("audio"); t.delete(id); t.delete(IDBKeyRange.bound(id + "/", id + "/\uffff")); }).catch(() => {}); };   // samt geladenen Einzelspuren
// Audio als Bytes + Typ ablegen (manche Handy-Browser speichern Blob-Objekte nicht zuverlässig); ältere Einträge sind noch Blobs.
export async function putAudio(id, blob) { try { const rec = { buf: await blob.arrayBuffer(), type: blob.type || "" }, db = await idb(); await new Promise((res, rej) => { const t = db.transaction("audio", "readwrite"); t.objectStore("audio").put(rec, id); t.oncomplete = res; t.onerror = t.onabort = () => rej(t.error); }); return true; } catch { return false; } }
export async function getAudio(id, space) { try { const db = await idb(space), v = await new Promise((res, rej) => { const r = db.transaction("audio").objectStore("audio").get(id); r.onsuccess = () => res(r.result || null); r.onerror = rej; }); return !v ? null : v instanceof Blob ? v : new Blob([v.buf], { type: v.type }); } catch { return null; } }
// Songs, die auf diesem Gerät ohne Konto gespeichert wurden (eigenständige Seite), einmal in den Bereich des Kontos übernehmen.
export async function adoptDeviceSongs() {
  if (!host.space || device.get("adopted", 0)) return;
  try { const by = localStorage.getItem("songsAdoptedBy"); if (by && by !== host.space) return; localStorage.setItem("songsAdoptedBy", host.space); } catch { return; }   // nur das erste Konto auf diesem Gerät
  let old = {}; try { old = JSON.parse(localStorage.getItem("songs") || "{}"); } catch { /* nichts da */ }
  for (const s of Object.values(old)) {
    if (!s?.id || s.id === "demo" || library.get(s.id)) continue;
    if (!library.save({ ...s, edited: s.saved || Date.now() }, s.saved)) return;
    const a = await getAudio(s.id, ""); if (a) await putAudio(s.id, a);
  }
  device.set("adopted", 1);
}

// ---- Server-Bibliothek (lib/library.mjs). Der Code ist der Schlüssel zur eigenen Bibliothek; er liegt nur auf den eigenen Geräten.
const newCode = () => { const a = crypto.getRandomValues(new Uint8Array(12)), abc = "abcdefghjkmnpqrstuvwxyz23456789"; return [...a].map((b, i) => (i && i % 4 === 0 ? "-" : "") + abc[b % abc.length]).join(""); };
const codeLibrary = {
  on: false,                                                         // wird gesetzt, sobald /api/ping den Song-Speicher meldet
  code() { let c = device.get("libcode", null); if (!c) { c = newCode(); device.set("libcode", c); } return c; },
  setCode(c) { c = String(c || "").trim(); if (c.length < 10) throw new Error("Der Code ist zu kurz (mindestens 10 Zeichen)."); device.set("libcode", c); device.set("cloudIds", {}); },
  known: marks.all,
  async _req(path, opt = {}) {
    const r = await request("lib/" + path, { ...opt, headers: { "x-lib-code": codeLibrary.code(), ...(opt.headers || {}) } });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || "Song-Speicher nicht erreichbar (" + r.status + ")");
    return r;
  },
  list: async () => (await (await codeLibrary._req("songs")).json()).songs,
  getSong: async id => (await codeLibrary._req("song?id=" + encodeURIComponent(id))).json(),
  getAudio: async id => (await codeLibrary._req("audio?id=" + encodeURIComponent(id))).blob(),
  async putSong(song) { await codeLibrary._req("song?id=" + encodeURIComponent(song.id), { method: "PUT", body: JSON.stringify(song), headers: { "content-type": "application/json" } }); marks.set(song.id, marks.all()[song.id] || 1); },
  async putAudio(id, blob) { await codeLibrary._req("audio?id=" + encodeURIComponent(id), { method: "PUT", body: blob, headers: { "content-type": blob.type || "application/octet-stream" } }); marks.set(id, Date.now()); },
  getStem: async (id, ch) => (await codeLibrary._req("stem?id=" + encodeURIComponent(id) + "&ch=" + ch)).blob(),
  async remove(id) { marks.set(id, 0); await codeLibrary._req("song?id=" + encodeURIComponent(id), { method: "DELETE" }); },
};
export const cloud = host.cloud || codeLibrary;
