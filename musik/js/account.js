// Song-Speicher im Konto von Bachata Lab (Supabase): Analyse in der Tabelle bachata_songs, Audio im privaten Speicher bachata-audio,
// Suche und Hörproben über die Server-Funktion bachata-musik. `cloud` hat die Schnittstelle der Code-Bibliothek aus store.js,
// dazu sync() (Abgleich in beide Richtungen) und link() (Songs der bisherigen Musicality-Bibliothek ins Konto übernehmen).
import { device, marks } from "./host.js";
const SONGS = "bachata_songs", SETTINGS = "bachata_settings", AUDIO = "bachata-audio", MAX_AUDIO = 30 * 1048576;
const COLS = "id,title,artist,bpm,duration,partial,cover,audio_path,audio_bytes,stems_code,edited,updated_at,alt:data->alt";
const cut = (s, n) => String(s ?? "").slice(0, n);

// Dateityp aus den ersten Bytes: Handys melden ihn oft leer oder ungenau, der Speicher nimmt aber nur Audio an.
const KINDS = [[/^ID3|^\xff[\xe2\xe3\xf2\xf3\xfa\xfb]/, "audio/mpeg", "mp3"], [/^....ftyp/s, "audio/mp4", "m4a"], [/^RIFF....WAVE/s, "audio/wav", "wav"], [/^OggS/, "audio/ogg", "ogg"], [/^fLaC/, "audio/flac", "flac"],
  [/^\x1aE\xdf\xa3/, "audio/webm", "webm"], [/^FORM....AIF/s, "audio/aiff", "aif"], [/^\xff[\xf0\xf1\xf8\xf9]/, "audio/aac", "aac"]];
export async function audioKind(blob) {
  const head = String.fromCharCode(...new Uint8Array(await blob.slice(0, 16).arrayBuffer())), k = KINDS.find(([re]) => re.test(head));
  return k ? { type: k[1], ext: k[2] } : { type: /^audio\/[\w.+-]+/.exec(blob.type)?.[0] || "audio/mpeg", ext: "audio" };
}

export function accountServices({ sb, url, key, user }) {
  let rows = new Map(), linked = null, skip = [];                      // letzte Liste aus dem Konto; verknüpfter Bibliotheks-Code; dort liegende Songs, die man hier gelöscht hat
  const plain = m => /fetch|network|load failed|timeout/i.test(m || "") ? "Keine Verbindung zum Internet." : /exceeded|too large|payload/i.test(m || "") ? "Die Datei ist zu groß für den Speicher." : m || "Unbekannter Fehler";
  const ok = ({ data, error }) => { if (error) throw new Error(plain(error.message)); return data; };
  const call = async (path, opt = {}) => {
    const { data } = await sb.auth.getSession(), token = data?.session?.access_token; if (!token) throw new Error("Bitte melde dich neu an.");
    try { return await fetch(`${url}/functions/v1/bachata-musik/${path}`, { ...opt, headers: { apikey: key, authorization: "Bearer " + token, ...(opt.headers || {}) } }); }
    catch (e) { throw new Error(plain(e.message)); }
  };
  const pathOf = async id => rows.has(id) ? rows.get(id).audio_path : ok(await sb.from(SONGS).select("audio_path").eq("id", id).maybeSingle())?.audio_path || null;

  // ---- bisherige Musicality-Bibliothek (nur lesend)
  const old = async (path, code) => { const r = await call("alt/" + path, { headers: { "x-lib-code": code } }); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || `Die bisherige Bibliothek antwortet nicht (${r.status}).`); return r; };
  const oldSongs = async code => (await (await old("songs", code)).json()).songs || [];
  const settings = async () => { if (linked === null) { const s = ok(await sb.from(SETTINGS).select("lib_code,lib_skip").maybeSingle()); skip = s?.lib_skip || []; linked = s?.lib_code || ""; } return linked; };
  // Neue und geänderte Songs übernehmen. Was hier im Konto schon bearbeitet wurde, bleibt; dazu kommen dann nur die Ergebnisse der KI.
  async function takeOver(code, list, say) {
    await cloud.list(); let n = 0;
    const todo = list.filter(o => { const c = rows.get(o.id); return !c && skip.includes(o.id) ? false : !c || (o.saved || 0) > (c.alt || 0) || (o.audio && !c.audio_path) || (o.stems && !c.stems_code); });
    for (const o of todo) {
      say(`Übernehme „${o.title}“ … ${++n}/${todo.length}`);
      const c = rows.get(o.id), q = "?id=" + encodeURIComponent(o.id), at = o.saved || Date.now();
      if (!c || at > (c.alt || 0)) {
        const theirs = await (await old("song" + q, code)).json();
        if (!c || c.edited <= (c.alt || 0)) await cloud.putSong({ ...theirs, id: o.id, alt: at, edited: at });
        else { const mine = await cloud.getSong(o.id); await cloud.putSong({ ...mine, ...(theirs.vocal ? { vocal: theirs.vocal } : {}), ...(theirs.hint ? { hint: theirs.hint, hintv: 0 } : {}), alt: at, edited: Date.now() }); }
      }
      if (o.audio && !c?.audio_path) await cloud.putAudio(o.id, await (await old("audio" + q, code)).blob());
      if (o.stems && !c?.stems_code) ok(await sb.from(SONGS).update({ stems_code: code }).eq("id", o.id));
    }
    return n;
  }

  const cloud = {
    on: true, account: true, known: marks.all,
    async list() {
      const data = ok(await sb.from(SONGS).select(COLS).order("updated_at", { ascending: false })), gone = device.get("deleted", []);
      rows = new Map(data.map(r => [r.id, { ...r, edited: +r.edited || 0, alt: +r.alt || 0 }]));
      return [...rows.values()].filter(r => !gone.includes(r.id)).map(r => ({ id: r.id, title: r.title, artist: r.artist, bpm: r.bpm, duration: r.duration, partial: r.partial, cover: r.cover, audio: !!r.audio_path, bytes: +r.audio_bytes || 0, stems: !!r.stems_code, edited: r.edited, saved: Date.parse(r.updated_at) }));
    },
    async getSong(id) { const r = ok(await sb.from(SONGS).select("data,edited").eq("id", id).maybeSingle()); if (!r) throw new Error("Song nicht gefunden."); return { ...r.data, id, edited: +r.edited || 0 }; },
    async putSong(song) {
      const { saved, mix, ...data } = song, edited = song.edited ||= Date.now(); data.edited = edited;   // saved und mix gelten nur auf dem jeweiligen Gerät
      ok(await sb.from(SONGS).upsert({ id: song.id, title: cut(song.title, 200) || "Unbenannt", artist: cut(song.artist, 200), bpm: +song.bpm || 0, duration: +song.duration || 0, partial: !!song.partial, cover: /^https:\/\//.test(song.cover || "") ? cut(song.cover, 500) : null, data, edited }, { onConflict: "user_id,id" }));
      marks.set(song.id, edited);
    },
    async putAudio(id, blob) {
      if (blob.size > MAX_AUDIO) throw new Error(`Die Datei ist mit ${Math.round(blob.size / 1048576)} MB zu groß für den Speicher (max. 30 MB).`);
      const { type, ext } = await audioKind(blob), path = `${user.id}/${id}.${ext}`, before = await pathOf(id);
      ok(await sb.storage.from(AUDIO).upload(path, new Blob([blob], { type }), { contentType: type, upsert: true }));   // Blob neu einpacken: gespeichert wird blob.type, nicht contentType
      ok(await sb.from(SONGS).update({ audio_path: path, audio_bytes: blob.size }).eq("id", id));
      if (before && before !== path) await sb.storage.from(AUDIO).remove([before]);
      if (rows.has(id)) Object.assign(rows.get(id), { audio_path: path, audio_bytes: blob.size });
    },
    async getAudio(id) { const p = await pathOf(id); if (!p) throw new Error("Zu diesem Song ist kein Audio gespeichert."); return ok(await sb.storage.from(AUDIO).download(p)); },
    async getStem(id, ch) { const code = rows.get(id)?.stems_code; if (!code) throw new Error("Keine Einzelspuren vorhanden."); return (await old(`stem?id=${encodeURIComponent(id)}&ch=${ch}`, code)).blob(); },
    // Löschen klappt auch ohne Netz: vorgemerkt und beim nächsten Abgleich nachgeholt
    async remove(id) {
      marks.set(id, 0); device.set("deleted", [...new Set([...device.get("deleted", []), id])]);
      if (await settings() && !skip.includes(id)) { skip = [...skip, id].slice(-900); ok(await sb.from(SETTINGS).update({ lib_skip: skip }).eq("user_id", user.id)); }   // sonst käme er aus der verknüpften Bibliothek zurück
      const p = await pathOf(id); if (p) ok(await sb.storage.from(AUDIO).remove([p]));
      ok(await sb.from(SONGS).delete().eq("id", id)); rows.delete(id); device.set("deleted", device.get("deleted", []).filter(x => x !== id));
    },
    // Abgleich: Der neuere Stand gewinnt, auf einem anderen Gerät Gelöschtes verschwindet auch hier, neue Songs werden samt Audio hochgeladen.
    async sync({ library, getAudio, say = () => {} }) {
      for (const id of device.get("deleted", [])) await cloud.remove(id);
      if (await settings() && Date.now() - device.get("altAt", 0) > 600000) { try { await takeOver(linked, await oldSongs(linked), say); device.set("altAt", Date.now()); } catch { /* beim nächsten Mal */ } }
      const list = await cloud.list(), have = new Map(list.map(c => [c.id, c])), up = [];
      for (const s of library.all()) {
        if (s.id === "demo") continue;
        const c = have.get(s.id), mine = s.edited || 0;
        if (!c && marks.all()[s.id]) { if (list.length < 1000) { library.remove(s.id); marks.set(s.id, 0); } continue; }   // ab 1000 Zeilen liefert der Server die Liste nicht vollständig
        if (c && c.edited > mine) { const song = await cloud.getSong(s.id); if ((library.get(s.id)?.edited || 0) <= mine) { library.save(song, c.saved); marks.set(s.id, c.edited); } }
        const a = c?.audio ? null : await getAudio(s.id), song = !c || mine > c.edited; if (song || a) up.push([s, song, a]);
      }
      let n = 0, failed = "";
      for (const [s, song, a] of up) {
        say(`Sichere Songs im Konto … ${++n}/${up.length}`);
        try { if (song) await cloud.putSong(s); if (a) await cloud.putAudio(s.id, a); } catch (e) { failed = `„${s.title}“: ${e.message}`; }
      }
      if (failed) throw new Error(failed);
      return up.length ? cloud.list() : list;
    },
    linked: () => linked || "",
    async link(code, say) {
      code = String(code || "").trim(); if (code.length < 10) throw new Error("Der Code ist zu kurz (mindestens 10 Zeichen).");
      const list = await oldSongs(code); if (!list.length) throw new Error("Unter diesem Code sind keine Songs gespeichert. Bitte prüfe den Code.");
      skip = []; const n = await takeOver(code, list, say);
      ok(await sb.from(SETTINGS).upsert({ user_id: user.id, lib_code: code, lib_skip: [] }, { onConflict: "user_id" })); linked = code; device.set("altAt", Date.now()); return n;
    },
    async unlink() { ok(await sb.from(SETTINGS).delete().eq("user_id", user.id)); linked = ""; skip = []; },
  };
  const request = async (path, opt) => path === "ping" ? new Response(JSON.stringify({ ok: true, library: true })) : call(path, opt);
  return { request, cloud };
}
