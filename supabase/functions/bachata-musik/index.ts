// Server-Funktionen der Musik-Ansicht von Bachata Lab (Supabase Edge Function).
//   POST find               q=<Songname oder Link>  -> Treffer (links.mjs)
//   GET  audio?u=<Adresse>  offizielle 30-s-Hörprobe oder direkter Audio-Link -> Audiodaten
//   GET  alt/songs | alt/song?id= | alt/audio?id= | alt/stem?id=&ch=     (Kopfzeile x-lib-code)
//        nur lesend: Songs der bisherigen Musicality-Bibliothek (Cloudflare), um sie ins eigene Konto zu übernehmen
// Zugriff nur mit Login: Die Plattform prüft die Signatur des Tokens (verify_jwt), hier muss es zu einem angemeldeten Konto gehören.
// links.mjs ist eine Kopie von lib/links.mjs aus ggwpmedia/bachata-musicality (tools/sync-musik.sh).
import { audioHeaders, fetchAudio, find } from "./links.mjs";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, x-client-info, content-type, x-lib-code",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-max-age": "86400",
};
const OLD_LIBRARY = ["https://bachata-musicality.hello-gameofjones.workers.dev", "https://bachata-musicality-staging.hello-gameofjones.workers.dev"];
const MAX_AUDIO = 30 * 1024 * 1024, PER_MINUTE = 90, AUDIO_PER_MINUTE = 20;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });

// Konto aus dem (bereits geprüften) Token; der öffentliche Schlüssel allein (Rolle anon) reicht nicht.
function userOf(req: Request): string | null {
  try {
    const part = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").split(".")[1];
    const claims = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/")));
    return claims.role === "authenticated" && claims.sub ? claims.sub : null;
  } catch { return null; }
}
// Einfache Bremse je Konto und Instanz: gegen Endlosschleifen im Browser und gegen massenhafte Audio-Abrufe
const recent = new Map<string, number[]>();
function tooFast(key: string, limit: number): boolean {
  const now = Date.now(), list = (recent.get(key) || []).filter((t) => now - t < 60_000); list.push(now);
  if (recent.size > 1000) recent.clear();
  recent.set(key, list); return list.length > limit;
}

// Die Song-Bibliothek gibt es je nach Stand nur auf einem der beiden Server: den nehmen, der sie anbietet.
let oldHost = "";
async function oldLibrary(): Promise<string> {
  if (oldHost) return oldHost;
  for (const host of OLD_LIBRARY) {
    try { const r = await fetch(host + "/api/ping", { signal: AbortSignal.timeout(8000) }); if (r.ok && (await r.json()).library) return oldHost = host; } catch { /* nächster */ }
  }
  throw fail("Die bisherige Musicality-Bibliothek ist gerade nicht erreichbar. Bitte später noch einmal versuchen.", 502);
}
async function fromOldLibrary(what: string, params: URLSearchParams, code: string): Promise<Response> {
  if (!["songs", "song", "audio", "stem"].includes(what)) throw fail("Unbekannte Anfrage.", 404);
  if (code.length < 10 || code.length > 64) throw fail("Der Bibliotheks-Code ist zu kurz (mindestens 10 Zeichen).");
  const q = new URLSearchParams(), id = params.get("id") || "", ch = params.get("ch") || "";
  if (what !== "songs") { if (!/^[\w-]{1,64}$/.test(id)) throw fail("Ungültige Song-ID."); q.set("id", id); }
  if (what === "stem") { if (!/^[a-z]{2,12}$/.test(ch)) throw fail("Unbekannte Spur."); q.set("ch", ch); }
  const r = await fetch(`${await oldLibrary()}/api/lib/${what}?${q}`, { headers: { "x-lib-code": code }, signal: AbortSignal.timeout(60_000) });
  return new Response(r.body, { status: r.status, headers: { ...CORS, "content-type": r.headers.get("content-type") || "application/octet-stream", "x-content-type-options": "nosniff", "cache-control": "no-store" } });
}

export async function handler(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  try {
    const user = userOf(req); if (!user) throw fail("Bitte melde dich zuerst an.", 401);
    const url = new URL(req.url), path = url.pathname.replace(/^.*?\/bachata-musik\/?/, "").replace(/\/+$/, "");
    if (tooFast(user, PER_MINUTE) || (path === "audio" && tooFast(user + "|audio", AUDIO_PER_MINUTE))) throw fail("Zu viele Anfragen – bitte kurz warten.", 429);
    if (path === "find" && req.method === "POST") {
      const type = req.headers.get("content-type") || "";
      const q = type.includes("json") ? (await req.json())?.q : (await req.formData()).get("q");
      return json(await find(String(q ?? "")));
    }
    if (path === "audio" && req.method === "GET") {
      const { buf, type } = await fetchAudio(url.searchParams.get("u") || "", { dnsCheck: false, maxBytes: MAX_AUDIO });
      return new Response(buf, { headers: { ...CORS, ...audioHeaders(type) } });
    }
    if (path.startsWith("alt/") && req.method === "GET") return await fromOldLibrary(path.slice(4), url.searchParams, (req.headers.get("x-lib-code") || "").trim());
    throw fail("Unbekannte Anfrage.", 404);
  } catch (e) {
    const err = e as Error & { status?: number }, status = err.status && err.status >= 400 && err.status < 600 ? err.status : 502;
    if (!err.status) console.error("bachata-musik:", err.message);
    return json({ detail: err.status ? err.message : "Die Quelle ist gerade nicht erreichbar. Bitte gleich noch einmal versuchen." }, status);
  }
}

// In Supabase (Deno) startet die Funktion hier; die lokalen Tests rufen handler() direkt auf.
declare const Deno: { serve(h: (req: Request) => Promise<Response>): void } | undefined;
if (typeof Deno !== "undefined") Deno.serve(handler);
