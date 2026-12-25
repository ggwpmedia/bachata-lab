// Prüft die echten Server-Teile (Supabase) von außen: Login, Songsuche, Hörprobe, Song-Tabelle, Audio-Speicher, Trennung der Konten.
// Legt zwei Wegwerf-Konten an und löscht sie am Ende samt allen Dateien wieder.   Aufruf: node tests/live-backend.mjs
import fs from "node:fs";
const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
const URL_ = process.env.SUPABASE || html.match(/SUPABASE_URL = "([^"]+)"/)[1], KEY = html.match(/SUPABASE_KEY = "([^"]+)"/)[1];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0;
const check = (name, ok, info = "") => { console.log(`${ok ? "ok    " : "FEHLER"} ${name}${info ? "  – " + info : ""}`); if (!ok) bad++; };
export const call = async (path, { token, headers, ...opt } = {}) => {
  const r = await fetch(URL_ + path, { ...opt, headers: { apikey: KEY, ...(token ? { authorization: "Bearer " + token } : {}), ...headers }, signal: AbortSignal.timeout(60000) });
  const type = r.headers.get("content-type") || "", body = type.includes("json") ? await r.json().catch(() => null) : new Uint8Array(await r.arrayBuffer());
  return { status: r.status, type, body };
};
export const post = (body, token, headers) => ({ method: "POST", token, headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

export async function signUp(tag) {
  for (const host of ["bachatalab.test", "example.org", "users.noreply.github.com"]) {
    const email = `labtest-${tag}-${Date.now()}@${host}`, password = "T" + crypto.randomUUID();
    const r = await call("/auth/v1/signup", post({ email, password }));
    if (r.body?.access_token) return { email, password, token: r.body.access_token, id: r.body.user.id };
    console.log(`       Anmeldung mit @${host}: ${r.status} ${JSON.stringify(r.body).slice(0, 160)}`); await wait(1000);
  }
  throw new Error("Kein Testkonto möglich");
}
// Alle Dateien eines Kontos (Videos liegen je Figur in einem Unterordner; Ordner haben keine id)
export async function files(user, bucket, prefix = user.id) {
  const list = await call(`/storage/v1/object/list/${bucket}`, post({ prefix, limit: 1000 }, user.token)), out = [];
  for (const f of Array.isArray(list.body) ? list.body : []) out.push(...(f.id ? [`${prefix}/${f.name}`] : await files(user, bucket, `${prefix}/${f.name}`)));
  return out;
}
export async function cleanUp(user) {
  for (const bucket of ["bachata-audio", "bachata-videos"]) {
    const names = await files(user, bucket);
    if (names.length) await call(`/storage/v1/object/${bucket}`, { method: "DELETE", token: user.token, headers: { "content-type": "application/json" }, body: JSON.stringify({ prefixes: names }) });
  }
  return call("/functions/v1/delete-account", post({}, user.token));
}

async function main() {
  const fn = "/functions/v1/bachata-musik/";
  check("Suche ohne Login wird abgelehnt", (await call(fn + "find", post({ q: "x" }))).status === 401);
  const a = await signUp("a"), b = await signUp("b");
  try {
    for (const [name, q, direct] of [
      ["Suche nach Name", "la bachata manuel turizo", false],
      ["Spotify-Link", "https://open.spotify.com/track/5ww2BF9slyYgNOk37BlC4u", true],
      ["YouTube-Link", "https://www.youtube.com/watch?v=QFs3PIZb3js", true],
      ["Apple-Music-Link", "https://music.apple.com/de/album/la-bachata/1624563280?i=1624563284", true],
    ]) {
      const t = Date.now(), r = await call(fn + "find", post({ q }, a.token)), x = r.body?.items?.[0];
      check(name, r.status === 200 && !!x?.audio_url && (!direct || r.body.direct), x ? `${x.title} | ${x.artist} (${r.body.items.length} Treffer, ${direct ? "eindeutig: " + r.body.direct + ", " : ""}${Date.now() - t} ms)` : `${r.status} ${JSON.stringify(r.body).slice(0, 160)}`);
      if (x?.audio_url) { const au = await call(fn + "audio?u=" + encodeURIComponent(x.audio_url), { token: a.token }); check("  Hörprobe dazu", au.status === 200 && au.type.startsWith("audio/") && au.body.length > 100000, `${au.status} ${au.type} ${au.body?.length ?? 0} Bytes`); }
    }
    const direct = await call(fn + "audio?u=" + encodeURIComponent("https://ggwpmedia.github.io/bachata-lab/musik/demo/demo-bachata.mp3"), { token: a.token });
    check("Direkter Audio-Link", direct.status === 200 && direct.body.length > 200000, `${direct.status} ${direct.body?.length ?? 0} Bytes`);
    check("Webseite statt Audio wird abgelehnt", (await call(fn + "audio?u=" + encodeURIComponent("https://github.com/"), { token: a.token })).status === 415);
    check("Alte Bibliothek erreichbar", (await call(fn + "alt/songs", { token: a.token, headers: { "x-lib-code": "labtest-leer-000" } })).body?.songs?.length === 0);

    // Song speichern, ändern, wieder lesen
    const song = { id: "test1", title: "Testsong", artist: "Test", bpm: 124, duration: 121, data: { schema: 5, sections: [] }, edited: 1 };
    const up = await call("/rest/v1/bachata_songs?on_conflict=user_id,id", post(song, a.token, { prefer: "resolution=merge-duplicates" }));
    check("Song speichern", up.status === 201 || up.status === 200, `${up.status} ${up.body?.message || ""}`);
    const up2 = await call("/rest/v1/bachata_songs?on_conflict=user_id,id", post({ ...song, title: "Neuer Name", edited: 2 }, a.token, { prefer: "resolution=merge-duplicates" }));
    const got = await call("/rest/v1/bachata_songs?select=id,title,edited", { token: a.token });
    check("Song ändern und lesen", up2.status < 300 && got.body?.length === 1 && got.body[0].title === "Neuer Name", JSON.stringify(got.body).slice(0, 120));
    const bytes = new Uint8Array(50000).fill(7), path = `${a.id}/test1.mp3`;
    const f1 = await call(`/storage/v1/object/bachata-audio/${path}`, { method: "POST", token: a.token, headers: { "content-type": "audio/mpeg", "x-upsert": "true" }, body: bytes });
    const f2 = await call(`/storage/v1/object/bachata-audio/${path}`, { token: a.token });
    check("Audio hochladen und laden", f1.status === 200 && f2.body?.length === 50000, `${f1.status} ${f1.body?.message || ""} / ${f2.status} ${f2.body?.length}`);

    // Fremdes Konto und unangemeldete Besucher sehen nichts
    const other = await call("/rest/v1/bachata_songs?select=id", { token: b.token }), otherFile = await call(`/storage/v1/object/bachata-audio/${path}`, { token: b.token }), anon = await call("/rest/v1/bachata_songs?select=id");
    check("Anderes Konto sieht weder Song noch Audio", other.body?.length === 0 && otherFile.status >= 400, `Songs ${JSON.stringify(other.body)} / Audio ${otherFile.status}`);
    const foreign = await call(`/storage/v1/object/bachata-audio/${a.id}/fremd.mp3`, { method: "POST", token: b.token, headers: { "content-type": "audio/mpeg" }, body: bytes });
    check("Anderes Konto kann nicht in fremde Ordner schreiben", foreign.status >= 400, String(foreign.status));
    check("Ohne Login keine Songs", anon.status === 401 || anon.status === 403 || anon.body?.length === 0, `${anon.status}`);
  } finally {
    for (const u of [a, b]) { const r = await cleanUp(u); check("Testkonto gelöscht", r.status < 300, `${r.status}`); }
    check("Testkonto existiert nicht mehr", (await call("/auth/v1/token?grant_type=password", post({ email: a.email, password: a.password }))).status === 400);
  }
  console.log(bad ? `\n${bad} Prüfung(en) fehlgeschlagen` : "\nAlles in Ordnung"); process.exit(bad ? 1 : 0);
}
if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
