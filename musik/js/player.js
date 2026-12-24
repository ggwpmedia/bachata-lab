// Wiedergabe über Web Audio: Original oder getrennte Instrumenten-Kanäle; dazu eine Stoppuhr für Songs ohne eigenes Audio.
import { CHANNELS } from "./stems.js";
let actx = null;
export const getCtx = () => actx ||= new (window.AudioContext || window.webkitAudioContext)();
// iPhone: Ohne "playback" bleibt Web Audio stumm, sobald der Stummschalter an ist; fürs Mitschneiden "play-and-record".
export const audioMode = m => { try { if (navigator.audioSession) navigator.audioSession.type = m; } catch { /* ältere Geräte */ } };

// Wiedergabe. Original: Stereo-Datei unverändert. Instrumenten-Modus: die sechs getrennten Kanäle (stems.js) einzeln regelbar.
// Solange alle Regler auf 100 % stehen, läuft das Original (volle Klangqualität); erst beim Verstellen wird auf die Kanäle gewechselt.
export function createPlayer(buf) {
  const c = getCtx(), master = c.createGain(); master.connect(c.destination);
  let stems = null, gains = {}, mode = "original", srcs = [], startedAt = 0, offset = 0, playing = false;
  const chans = () => CHANNELS.map(ch => ({ id: ch.id, buf: stems?.[ch.id] })).filter(x => x.buf);
  const stopAll = () => { for (const s of srcs) { s.onended = null; try { s.stop(); } catch (e) { /* */ } s.disconnect(); } srcs = []; };
  const time = () => Math.min(buf.duration, playing ? offset + (c.currentTime - startedAt) : offset);
  const wantMode = () => stems && CHANNELS.some(ch => (gains[ch.id] ?? 1) < 0.999 || (gains[ch.id] ?? 1) > 1.001) ? "stems" : "original";
  const start = async () => {
    audioMode("playback"); await c.resume(); stopAll(); mode = wantMode(); const when = c.currentTime + 0.02, fade = c.createGain();
    fade.gain.setValueAtTime(0, when); fade.gain.linearRampToValueAtTime(1, when + 0.02); fade.connect(master);   // kurzes Einblenden gegen Knackser beim (Neu-)Start
    const make = (b, g) => { const s = c.createBufferSource(); s.buffer = b; const gn = c.createGain(); gn.gain.value = g; s.connect(gn); gn.connect(fade); s.start(when, offset); srcs.push(s); s._gain = gn; return s; };
    if (mode === "original") make(buf, 1).onended = () => { if (playing && time() >= buf.duration - 0.05) { playing = false; offset = 0; } };
    else for (const ch of chans()) make(ch.buf, gains[ch.id] ?? 1);
    startedAt = when; playing = true;
  };
  return {
    kind: "audio", duration: buf.duration, time, playing: () => playing,
    toggle: async () => { if (playing) { offset = time(); playing = false; stopAll(); } else await start(); },
    seek: async t => { offset = Math.max(0, Math.min(buf.duration - 0.01, t)); if (playing) await start(); },
    hasStems: () => !!stems, setStems: s => { stems = s; },
    setGains: g => {
      gains = { ...g };
      if (playing && wantMode() !== mode) { offset = time(); start(); return; }          // Original <-> Kanäle wechseln (an gleicher Stelle)
      if (mode === "stems") srcs.forEach((s, i) => s._gain.gain.setTargetAtTime(gains[chans()[i]?.id] ?? 1, c.currentTime, 0.04));
    },
    debug: () => ({ mode, active: chans().map((c, i) => [c.id, mode === "stems" ? srcs[i]?._gain.gain.value : null]) }),   // für Tests
    stop: () => { playing = false; stopAll(); },
  };
}

// Song ohne Audio (z. B. live mitgeschnitten): Stoppuhr, die man startet, wenn der Song in der Streaming-App losgeht.
export function clockPlayer(duration) {
  let base = 0, startedAt = 0, playing = false;
  const time = () => Math.min(duration, playing ? base + (performance.now() - startedAt) / 1000 : base);
  return {
    kind: "clock", duration, time, playing: () => playing,
    toggle() { if (playing) { base = time(); playing = false; } else { startedAt = performance.now(); playing = true; } },
    seek(t) { base = Math.max(0, Math.min(duration, t)); startedAt = performance.now(); },
    stop() { playing = false; },
  };
}
