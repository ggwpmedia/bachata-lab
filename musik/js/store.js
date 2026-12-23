// Speicherung: Songs (Analyse) in localStorage, Audio in IndexedDB - sofort und offline auf diesem Gerät.
// Zusätzlich dauerhaft auf dem Server (cloud), getrennt je Bibliotheks-Code: so bleiben Songs erhalten und sind auf jedem Gerät da.
const get = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
const set = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
export const norm = s => (s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\(.*?\)|\[.*?\]/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
export const songKey = (artist, title) => norm(artist) + "|" + norm(title);

// Server für Suche, Audio-Proxy und Song-Bibliothek. Leer = derselbe Server wie die App; auf GitHub Pages (Bachata Lab unter /musik/)
// setzt index.html window.MUSIC_API auf den Cloudflare-Worker.
export const API = (typeof window !== "undefined" && window.MUSIC_API) || "";
export const SCHEMA = 5;   // Version des Song-Formats (einzige Quelle). Ältere Songs werden beim Öffnen umgestellt bzw. neu ausgewertet, nie gelöscht.
export const library = {
  all: () => Object.values(get("songs", {})).sort((a, b) => b.saved - a.saved),
  get: id => get("songs", {})[id] || null,
  findByKey: key => library.all().find(s => s.key === key && !s.partial) || null,
  save(song) { const m = get("songs", {}); m[song.id] = { ...song, saved: Date.now() }; return set("songs", m); },
  remove(id) { const m = get("songs", {}); delete m[id]; set("songs", m); idb().then(db => db.transaction("audio", "readwrite").objectStore("audio").delete(id)).catch(() => {}); },
};
const idb = () => new Promise((res, rej) => { const r = indexedDB.open("bachata", 1); r.onupgradeneeded = () => r.result.createObjectStore("audio"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
// Audio als Bytes + Typ ablegen (manche Handy-Browser speichern Blob-Objekte nicht zuverlässig); ältere Einträge sind noch Blobs.
export async function putAudio(id, blob) { try { const rec = { buf: await blob.arrayBuffer(), type: blob.type || "" }, db = await idb(); await new Promise((res, rej) => { const t = db.transaction("audio", "readwrite"); t.objectStore("audio").put(rec, id); t.oncomplete = res; t.onerror = t.onabort = () => rej(t.error); }); return true; } catch { return false; } }
export async function getAudio(id) { try { const db = await idb(), v = await new Promise((res, rej) => { const r = db.transaction("audio").objectStore("audio").get(id); r.onsuccess = () => res(r.result || null); r.onerror = rej; }); return !v ? null : v instanceof Blob ? v : new Blob([v.buf], { type: v.type }); } catch { return null; } }

// ---- Server-Bibliothek (lib/library.mjs). Der Code ist der Schlüssel zur eigenen Bibliothek; er liegt nur auf den eigenen Geräten.
const newCode = () => { const a = crypto.getRandomValues(new Uint8Array(12)), abc = "abcdefghjkmnpqrstuvwxyz23456789"; return [...a].map((b, i) => (i && i % 4 === 0 ? "-" : "") + abc[b % abc.length]).join(""); };
export const cloud = {
  on: false,                                                         // wird gesetzt, sobald /api/ping den Song-Speicher meldet
  code() { let c = get("libcode", null); if (!c) { c = newCode(); set("libcode", c); } return c; },
  setCode(c) { c = String(c || "").trim(); if (c.length < 10) throw new Error("Der Code ist zu kurz (mindestens 10 Zeichen)."); set("libcode", c); set("cloudIds", {}); },
  known: () => get("cloudIds", {}),                                  // { id: Zeitstempel des letzten Hochladens } - spart unnötige Übertragungen
  _mark(id, v) { const k = get("cloudIds", {}); if (v) k[id] = v; else delete k[id]; set("cloudIds", k); },
  async _req(path, opt = {}) {
    const r = await fetch(API + "api/lib/" + path, { ...opt, headers: { "x-lib-code": cloud.code(), ...(opt.headers || {}) } });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || "Song-Speicher nicht erreichbar (" + r.status + ")");
    return r;
  },
  list: async () => (await (await cloud._req("songs")).json()).songs,
  getSong: async id => (await cloud._req("song?id=" + encodeURIComponent(id))).json(),
  getAudio: async id => (await cloud._req("audio?id=" + encodeURIComponent(id))).blob(),
  async putSong(song) { await cloud._req("song?id=" + encodeURIComponent(song.id), { method: "PUT", body: JSON.stringify(song), headers: { "content-type": "application/json" } }); cloud._mark(song.id, cloud.known()[song.id] || 1); },
  async putAudio(id, blob) { await cloud._req("audio?id=" + encodeURIComponent(id), { method: "PUT", body: blob, headers: { "content-type": blob.type || "application/octet-stream" } }); cloud._mark(id, Date.now()); },
  getStem: async (id, ch) => (await cloud._req("stem?id=" + encodeURIComponent(id) + "&ch=" + ch)).blob(),
  async remove(id) { cloud._mark(id, 0); await cloud._req("song?id=" + encodeURIComponent(id), { method: "DELETE" }); },
};
