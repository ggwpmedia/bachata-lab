// Minimaler Service Worker: macht Bachata Lab installierbar und hält die Startseite offline verfügbar.
// Er kümmert sich nur um die eigenen Dateien; Musicality (/musik/) und alles andere laufen unverändert übers Netz.
const CACHE = "bachatalab-v7";
const ASSETS = ["./", "./index.html", "./manifest.webmanifest", "./icon.svg"];
const OWN = new Set(ASSETS.map((a) => new URL(a, self.location).pathname));
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS))); self.skipWaiting(); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))); self.clients.claim(); });
self.addEventListener("fetch", (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin || !OWN.has(url.pathname)) return;
  // Netzwerk zuerst, damit Updates sofort ankommen; offline aus dem Cache.
  e.respondWith(fetch(req).then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); return res; }).catch(() => caches.match(req, { ignoreSearch: true })));
});
