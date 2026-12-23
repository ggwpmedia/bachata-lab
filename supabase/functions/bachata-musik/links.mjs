// Links (Spotify, YouTube, Apple Music, direkte Audio-URL, Freitext) -> Titel/Künstler -> Audioquelle.
// Es wird KEIN Audio von Spotify/YouTube geladen (Nutzungsbedingungen). Audio = offizielle 30-s-iTunes-Vorschau oder direkte Audio-URL.
const UA = { "User-Agent": "Mozilla/5.0 (BachataMusicality)" };
const AUDIO_EXT = /\.(mp3|m4a|aac|wav|flac|ogg|opus)$/i;
const norm = s => (s || "").toLowerCase().replace(/\(.*?\)|\[.*?\]/g, " ").replace(/\b(official|video|lyrics?|audio|hd|4k|remaster(ed)?|ft|feat)\b\.?/g, " ").replace(/[^a-z0-9áéíóúñü]+/g, " ").trim();
const cleanTitle = t => t.replace(/\s*[\(\[](official|lyric|audio|video|hd|4k|remaster|letra|oficial).*?[\)\]]/ig, "").replace(/\s*[|｜•].*\b(official|oficial|video|v[ií]deo|lyrics?|letra|audio|visuali[sz]er)\b.*$/i, "").trim();
const unesc = s => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const fail = (msg, status = 404) => Object.assign(new Error(msg), { status });

export function detect(text) {
  const t = text.trim();
  if (/spotify\.com|spotify:track/.test(t)) return ["spotify", (t.match(/track\/([A-Za-z0-9]+)/) || t.match(/spotify:track:([A-Za-z0-9]+)/) || [])[1] || null];
  if (/youtube\.com|youtu\.be/.test(t)) {
    try { const u = new URL(/:\/\//.test(t) ? t : "https://" + t); return ["youtube", u.searchParams.get("v") || (/youtu\.be|\/shorts\//.test(u.href) ? u.pathname.split("/").filter(Boolean).pop() : null)]; } catch { return ["youtube", null]; }
  }
  if (/music\.apple\.com|itunes\.apple\.com/.test(t)) { try { const u = new URL(t); return ["apple", u.searchParams.get("i") || (t.match(/\/(?:album|song)\/[^/]*\/(\d+)/) || [])[1] || null]; } catch { return ["apple", null]; } }
  return ["text", t];
}
// iTunes begrenzt Anfragen pro IP (429): kurz warten und wiederholen; auf Cloudflare zusätzlich eine Stunde zwischenspeichern.
const getJson = async (url, params) => {
  for (let i = 0; ; i++) {
    const r = await fetch(url + (params ? "?" + new URLSearchParams(params) : ""), { headers: UA, cf: { cacheEverything: true, cacheTtl: 3600 } });
    if (r.status === 429 && i < 3) { await new Promise(res => setTimeout(res, 700 * (i + 1))); continue; }
    if (!r.ok) throw fail(r.status === 429 ? "Der Suchdienst ist gerade überlastet – bitte in einer Minute erneut versuchen." : `Quelle antwortet mit ${r.status}`, 502);
    return r.json();
  }
};

async function metaSpotify(id) {
  const r = await fetch(`https://open.spotify.com/track/${id}`, { headers: UA, redirect: "follow" }), html = await r.text();
  const og = p => unesc((html.match(new RegExp(`<meta property="${p}" content="([^"]*)"`)) || [, ""])[1]);
  let title = og("og:title"); const desc = og("og:description"), artist = desc.includes("·") ? desc.split("·")[0].trim() : "";
  if (!title) title = (await getJson("https://open.spotify.com/oembed", { url: `https://open.spotify.com/track/${id}` })).title || "";
  return { title, artist, cover: og("og:image") || null };
}
async function metaYoutube(id) {
  const o = await getJson("https://www.youtube.com/oembed", { url: `https://www.youtube.com/watch?v=${id}`, format: "json" });
  let title = cleanTitle(o.title), artist = (o.author_name || "").replace(/\s*-\s*Topic$|VEVO$|\s+(official|oficial)$/i, "").trim();
  const parts = title.split(/\s+[-–—]\s+/);
  if (parts.length > 1) { artist = parts[0].trim(); title = parts.slice(1).join(" - ").trim(); }
  else if (artist && title.toLowerCase().endsWith(artist.toLowerCase()) && title.length > artist.length + 2) title = title.slice(0, -artist.length).trim();   // "La Bachata Manuel Turizo"
  return { title, artist, cover: o.thumbnail_url || null };
}
// Apple Music: Die Titelseite nennt Titel und Künstler ("„La Bachata“ von Manuel Turizo bei Apple Music"). Die iTunes-Abfrage per ID
// lehnt Server-Adressen oft ab (403) und ist deshalb nur der zweite Versuch; zuletzt hilft der Name aus der Adresse.
async function metaApple(link, id) {
  try {
    const html = await (await fetch(link, { headers: UA, redirect: "follow", signal: AbortSignal.timeout(10000) })).text(), m = re => unesc((html.match(re) || [, ""])[1]).trim();
    const title = m(/<meta name="apple:title" content="([^"]*)"/), og = m(/<meta property="og:title" content="([^"]*)"/).replace(/[„“”«»]/g, "").trim();
    if (title && m(/<meta property="og:type" content="([^"]*)"/) === "music.song" && og.startsWith(title)) return { title, artist: og.slice(title.length).replace(/^\s*\S+\s+/, "").replace(/\s+\S+\s+Apple\s+Music.*$/i, "").trim(), cover: m(/<meta property="og:image" content="([^"]*)"/) || null };
  } catch { /* nächster Versuch */ }
  try { const x = await itunesLookup(id, (link.match(/apple\.com\/([a-z]{2})\//) || [])[1]); if (x) return { title: x.trackName, artist: x.artistName, cover: x.artworkUrl100 || null }; } catch { /* nächster Versuch */ }
  const slug = decodeURIComponent((link.match(/\/(?:album|song)\/([^/]+)\/\d+/) || [])[1] || "").replace(/-/g, " ").trim();
  if (!slug) throw fail("Apple-Music-Titel nicht gefunden.");
  return { title: slug, artist: "", cover: null };
}
const itunesSearch = async (term, limit = 8) => ((await getJson("https://itunes.apple.com/search", { term, media: "music", entity: "song", limit })).results || []).filter(x => x.previewUrl);
// Deezer: kostenlose Suche mit offizieller 30-s-Vorschau, ohne Schlüssel; auf geteilten Server-IPs zuverlässiger als iTunes.
const deezerSearch = async (term, limit = 8) => ((await getJson("https://api.deezer.com/search", { q: term, limit })).data || []).filter(x => x.preview)
  .map(x => ({ trackName: x.title, artistName: x.artist?.name || "", artworkUrl100: x.album?.cover_medium || null, previewUrl: x.preview, provider: "deezer" }));
// Derselbe Song steht oft mehrfach in den Treffern (Album, Single, Sammlung): nur einmal zeigen. Remix/Live bleiben eigene Treffer.
const uniq = list => { const seen = new Set(); return list.filter(x => { const k = (x.trackName + "|" + x.artistName).toLowerCase().replace(/\s+/g, " ").trim(); return !seen.has(k) && seen.add(k); }); };
const searchTracks = async (term, limit = 8) => { try { const r = uniq(await deezerSearch(term, limit * 2)); if (r.length) return r.slice(0, limit); } catch { /* Fallback */ } return uniq(await itunesSearch(term, limit * 2)).slice(0, limit); };
const itunesLookup = async (id, country) => ((await getJson("https://itunes.apple.com/lookup", { id, entity: "song", ...(country ? { country } : {}) })).results || []).find(x => x.kind === "song");
const item = (x, extra = {}) => ({ title: x.trackName, artist: x.artistName, cover: x.artworkUrl100, audio_url: x.previewUrl, full: false, provider: x.provider || "itunes", ...extra });

// Ein Treffer gilt nur als sicher, wenn Titel UND Künstler passen. Rückgabe: [Treffer, Punkte]; Punkte = Titel (0-2) + Künstler (0-1).
const words = s => norm(s).split(" ").filter(w => w.length > 2);
export function bestMatch(cands, title, artist) {
  const nt = norm(title), wa = words(artist);
  const score = x => {
    const t = norm(x.trackName), a = norm(x.artistName);
    const ts = nt && t === nt ? 2 : nt && (t.includes(nt) || nt.includes(t)) ? 1 : 0;
    const as = wa.length && wa.some(w => a.includes(w)) ? 1 : 0;
    return ts + as;
  };
  const ranked = cands.map(x => [x, score(x)]).sort((a, b) => b[1] - a[1]);
  return ranked[0] || [null, 0];
}

// spotify.link / youtube-Kurzlinks: einmal der Weiterleitung folgen.
async function expandShort(t) {
  if (!/^https?:\/\/(spotify\.link|spoti\.fi|link\.tospotify\.com)\//i.test(t)) return t;
  try { const r = await fetch(t, { headers: UA, redirect: "follow", signal: AbortSignal.timeout(8000) }); return r.url || t; } catch { return t; }
}

// -> { items, direct, note? }.  direct=true: eindeutiger Treffer (Link); sonst Trefferliste zum Auswählen.
export async function find(text) {
  const t = (text || "").trim();
  if (t.length > 500) throw fail("Eingabe zu lang.", 400);
  if (/^https:\/\/\S+$/.test(t) && AUDIO_EXT.test(new URL(t).pathname)) {                 // direkter Audio-Link (z. B. freie Musik)
    const name = decodeURIComponent(new URL(t).pathname.split("/").pop()).replace(/\.\w+$/, "").replace(/[_-]+/g, " ");
    return { items: [{ title: name, artist: "", cover: null, audio_url: t, full: true, provider: "audio" }], direct: true };
  }
  const link = await expandShort(t), [kind, id] = detect(link);
  if (kind === "text") { const items = (await searchTracks(t, 10)).map(x => item(x)); if (!items.length) throw fail("Nichts gefunden."); return { items, direct: false }; }
  if (!id) throw fail("Link nicht erkannt.");
  const meta = kind === "spotify" ? await metaSpotify(id) : kind === "apple" ? await metaApple(link, id) : await metaYoutube(id), term = `${meta.artist} ${meta.title}`.trim();
  let [x, sc] = bestMatch(await searchTracks(term), meta.title, meta.artist);
  if (!x && meta.artist) [x, sc] = bestMatch(await searchTracks(meta.title), meta.title, meta.artist);
  if (x && meta.artist && sc >= 3) return { items: [{ title: meta.title, artist: meta.artist, cover: meta.cover || x.artworkUrl100, audio_url: x.previewUrl, full: false, provider: kind }], direct: true };
  // Kein sicherer Treffer: lieber Kandidaten zur Auswahl (30-s-Vorschau) als gar nichts
  const cands = (await searchTracks(meta.title, 10)).map(c => item(c));
  if (!cands.length) throw fail(`Keine Vorschau gefunden für „${term}“. Bitte Datei hinzufügen oder live mitschneiden.`);
  return { items: cands, direct: false, note: `Kein sicherer Treffer für „${term}“ – bitte den richtigen auswählen.` };
}

// Audio-Proxy: nur https, keine privaten Ziele (SSRF-Schutz). dnsCheck=false auf Workers (dort gibt es kein node:dns und keinen Zugriff auf private Netze).
const TRUSTED = new Set(["audio-ssl.itunes.apple.com"]), trusted = h => TRUSTED.has(h) || /\.dzcdn\.net$/.test(h);   // offizielle Vorschau-Server
const isPrivate = ip => /^(10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip) || /^(::1|fc|fd|fe80)/i.test(ip);
const MAX_HOPS = 3, TIMEOUT_MS = 20000;
const parseHttps = u => { let url; try { url = new URL(u); } catch { throw fail("Adresse ungültig.", 400); } if (url.protocol !== "https:") throw fail("Nur https-Adressen.", 400); return url; };
async function assertPublic(url, dnsCheck) {
  if (trusted(url.hostname)) return;
  if (/^(localhost$|\[|\d+\.\d+\.\d+\.\d+$)/.test(url.hostname)) throw fail("Adresse nicht erlaubt.", 400);
  if (dnsCheck) { const dns = (await import("node:dns/promises")).default; const addrs = await dns.lookup(url.hostname, { all: true }).catch(() => []); if (!addrs.length || addrs.some(a => isPrivate(a.address))) throw fail("Adresse nicht erlaubt.", 400); }
}
// Nur echte Audiodateien durchlassen (nie fremdes HTML/JS unter unserer Domain ausliefern): Typ prüfen, Größe beim Lesen begrenzen, Weiterleitungen neu prüfen.
export async function fetchAudio(u, { dnsCheck = true, maxBytes = 6 * 1024 * 1024 } = {}) {
  let url = parseHttps(u);
  for (let hop = 0; ; hop++) {
    await assertPublic(url, dnsCheck);
    const r = await fetch(url, { headers: UA, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
    const loc = r.headers.get("location");
    if (r.status >= 300 && r.status < 400 && loc) { if (hop >= MAX_HOPS) throw fail("Zu viele Weiterleitungen.", 502); url = parseHttps(new URL(loc, url).href); continue; }
    if (!r.ok) throw fail(`Quelle antwortet mit ${r.status}`, 502);
    const raw = (r.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    const type = /^audio\//.test(raw) ? raw : raw === "video/mp4" ? "audio/mp4" : /^(application\/octet-stream|binary\/octet-stream|)$/.test(raw) ? "application/octet-stream" : null;
    if (!type) throw fail("Die Adresse liefert keine Audiodatei.", 415);
    const tooBig = () => fail(`Datei zu groß für den Online-Abruf (max. ${Math.round(maxBytes / 1048576)} MB) – bitte als Datei hinzufügen.`, 413);
    if (Number(r.headers.get("content-length") || 0) > maxBytes) throw tooBig();
    const chunks = []; let n = 0;
    for await (const c of r.body) { n += c.byteLength; if (n > maxBytes) throw tooBig(); chunks.push(c); }
    const buf = new Uint8Array(n); let o = 0; for (const c of chunks) { buf.set(c, o); o += c.byteLength; }
    return { buf: buf.buffer, type };
  }
}
// Sichere Antwort-Header für den Audio-Proxy (in beiden Wrappern verwenden).
export const audioHeaders = type => ({ "content-type": type, "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox", "cache-control": "public, max-age=86400" });
