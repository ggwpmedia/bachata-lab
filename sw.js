// Service Worker: macht Bachata Lab installierbar und hält App und Musik-Ansicht offline verfügbar.
// Netz zuerst, damit Updates sofort ankommen ("no-cache": beim Server nachfragen, sonst passen die Dateien nach einem Update kurz nicht zusammen).
// Ohne Netz oder bei sehr langsamer Verbindung kommt alles aus dem Cache. Daten, Videos und Audio laufen unverändert übers Netz.
const CACHE = "bachatalab-v9";
const MUSIC = /\/lab\/$/.test(new URL("./", self.location).pathname) ? "../" : "musik/";   // unter /lab/ liegt die Musik-App eine Ebene höher
const ASSETS = ["./", "index.html", "manifest.webmanifest", "icon.svg", "icon-180.png", "icon-192.png", "icon-512.png",
  "vendor/supabase.js", "vendor/fonts.css", "vendor/sora-latin.woff2", "vendor/sora-latin-ext.woff2", "vendor/jetbrains-mono-latin.woff2"];
const MODULES = ["index.html", ...["account", "analyze-worker", "analyzer", "app", "edit", "embed", "encode", "encode-worker", "fft", "host", "live", "player", "stems", "store", "structure", "videoton", "vendor/lamejs"].map((n) => `js/${n}.js`)].map((f) => MUSIC + f);
const OWN = new Set([...ASSETS, ...MODULES].map((a) => new URL(a, self.location).pathname));
const fresh = (u) => new Request(u, { cache: "reload" });

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all([c.addAll(ASSETS.map(fresh)), Promise.allSettled(MODULES.map((u) => c.add(fresh(u))))])));
  self.skipWaiting();
});
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k.startsWith("bachatalab-")).map((k) => caches.delete(k))))); self.clients.claim(); });

let offlineUntil = 0;   // nach einem Aussetzer kurz direkt aus dem Cache antworten, statt für jede Datei neu zu warten
async function answer(req, key) {
  const cached = await caches.match(key);
  if (cached && Date.now() < offlineUntil) return cached;
  const net = fetch(req, { cache: "no-cache" }).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(key, copy)); } return res; });
  if (!cached) return net;
  try { const res = await Promise.race([net, new Promise((r) => setTimeout(r, 5000))]); if (res) return res; } catch { /* kein Netz */ }
  net.catch(() => {}); offlineUntil = Date.now() + 15000; return cached;
}
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method === "GET" && url.origin === location.origin && OWN.has(url.pathname)) e.respondWith(answer(e.request, url.origin + url.pathname));
});
