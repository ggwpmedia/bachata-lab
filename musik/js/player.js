// Wiedergabe über Web Audio: Original oder getrennte Instrumenten-Kanäle, auch langsamer und in Schleife; dazu eine Stoppuhr für Songs ohne eigenes Audio.
import { CHANNELS } from "./stems.js";
let actx = null;
export const getCtx = () => actx ||= new (window.AudioContext || window.webkitAudioContext)();
// iPhone: Ohne "playback" bleibt Web Audio stumm, sobald der Stummschalter an ist; fürs Mitschneiden "play-and-record".
export const audioMode = m => { try { if (navigator.audioSession) navigator.audioSession.type = m; } catch { /* ältere Geräte */ } };

// Langsamer üben bei gleicher Tonhöhe: Die Quellen laufen mit playbackRate < 1 (tiefer), ein AudioWorklet hebt die Tonhöhe wieder an.
// Der Lese-Kopf läuft dem Eingang mit "ratio" hinterher und springt immer wieder ein Stück (8-26 ms) zurück. Gesprungen wird dorthin, wo
// die Wellenform am besten passt (sonst wabern die Töne), und nie so, dass ein Anschlag zweimal zu hören ist; tests/shift.test.mjs misst beides.
// Als Text, damit es auch im Einzeldatei-Build (tools/build_single.py) ohne eigene Datei geladen werden kann.
export const SHIFT_SRC = `class PitchShift extends AudioWorkletProcessor {
  static get parameterDescriptors() { return [{ name: "ratio", defaultValue: 1, minValue: 1, maxValue: 2, automationRate: "k-rate" }]; }
  constructor() {
    super(); const ms = this.ms = n => Math.round(sampleRate * n / 1000);
    this.L = ms(170); this.buf = [new Float32Array(this.L), new Float32Array(this.L)]; this.w = this.n = 0; this.alive = true; this.port.onmessage = () => { this.alive = false; };
    this.F = ms(10); this.N = ms(14); this.lo = ms(8); this.hi = ms(26); this.min = this.N + 4; this.soft = this.min + ms(7);   // F: Überblendung, N: Vergleichsfenster, lo..hi: Sprungweite
    this.d = this.soft; this.old = this.f = 0; this.on = [-1e9, -1e9, -1e9]; this.pm = this.e = this.slow = 0;                // d: Verzögerung des Lese-Kopfs, old/f: auslaufender Kopf, on: letzte Anschläge
  }
  at(b, d) { let x = this.w - d; if (x < 0) x += this.L; const i = x | 0, j = i + 1 === this.L ? 0 : i + 1; return b[i] + (b[j] - b[i]) * (x - i); }
  // Größte Sprungweite, bei der kein Anschlag zweimal zu hören ist (0 = jetzt nicht springen)
  room(ratio) { const r = this.n - this.d; let hi = this.hi; for (const o of this.on) { if (o > r + this.F * ratio + this.ms(1) || o < r - hi - this.ms(4)) continue; hi = Math.min(hi, r - o - this.ms(4)); } return hi >= this.lo ? hi : 0; }
  // Sprungweite, bei der das ältere Stück am besten zum aktuellen passt (normierte Korrelation, erst grob, dann genau)
  jump(hi) {
    const [A, B] = this.buf, L = this.L, N = this.N, at = (d, k) => { let i = (this.w - (d | 0) + k) % L; if (i < 0) i += L; return A[i] + B[i]; };
    const score = (s, st) => { let xy = 0, yy = 1e-9; for (let k = 0; k < N; k += st) { const y = at(this.d + s, k); xy += at(this.d, k) * y; yy += y * y; } return xy / Math.sqrt(yy); };
    let best = this.lo, m = -Infinity; const look = (a, b, step, st) => { for (let s = a; s <= b; s += step) { const v = score(s, st); if (v > m) { m = v; best = s; } } };
    look(this.lo, hi, 6, 6); const c = best; m = -Infinity; look(Math.max(this.lo, c - 6), Math.min(hi, c + 6), 1, 3); return best;
  }
  process(inputs, outputs, params) {
    const inp = inputs[0], out = outputs[0], n = out[0].length, ratio = params.ratio[0], step = ratio - 1, F = this.F, H = this.ms(1);
    for (let k = 0; k < n; k++) {
      let m = 0; for (let c = 0; c < 2; c++) m += this.buf[c][this.w] = (inp[c] || inp[0] || [])[k] || 0;
      this.e += (m - this.pm) ** 2; this.pm = m; this.n++;
      if (this.n % H === 0) { if (this.e > 6 * this.slow + 1e-5 && this.n - this.on[2] > 20 * H) { this.on.shift(); this.on.push(this.n - H); } this.slow += (this.e - this.slow) * 0.06; this.e = 0; }   // Anschlag: Energie springt plötzlich an
      this.d -= step;
      if (this.f) { this.old -= step; this.f--; }
      else if (this.d < this.soft) { const hi = this.room(ratio) || (this.d < this.min ? this.hi : 0); if (hi) { this.old = this.d; this.d += this.jump(hi); this.f = F; } }
      const g = this.f / F; for (let c = 0; c < out.length; c++) { const b = this.buf[c % 2], v = this.at(b, this.d); out[c][k] = g ? v + (this.at(b, this.old) - v) * g : v; }
      this.w = this.w + 1 === this.L ? 0 : this.w + 1;
    }
    return this.alive;
  }
}
registerProcessor("pitch-shift", PitchShift);`;
const SHIFT_LAT = 0.021;   // mittlere Verzögerung der Anschläge darin (Sekunden), gemessen
let shiftReady = null;
const loadShift = c => shiftReady ||= (c.audioWorklet ? c.audioWorklet.addModule(URL.createObjectURL(new Blob([SHIFT_SRC], { type: "text/javascript" }))).then(() => true, () => false) : Promise.resolve(false));

// Wiedergabe. Original: Stereo-Datei unverändert. Instrumenten-Modus: die sechs getrennten Kanäle (stems.js) einzeln regelbar.
// Solange alle Regler auf 100 % stehen, läuft das Original (volle Klangqualität); erst beim Verstellen wird auf die Kanäle gewechselt.
export function createPlayer(buf) {
  const c = getCtx(), master = c.createGain(); master.connect(c.destination);
  let stems = null, gains = {}, mode = "original", srcs = [], startedAt = 0, offset = 0, playing = false, rate = 1, shift = null, loop = null;   // loop: [von, bis] in Sekunden
  const chans = () => CHANNELS.map(ch => ({ id: ch.id, buf: stems?.[ch.id] })).filter(x => x.buf);
  const stopAll = () => { for (const s of srcs) { s.onended = null; try { s.stop(); } catch (e) { /* */ } s.disconnect(); } srcs = []; };
  const wrap = t => loop && t >= loop[1] ? loop[0] + (t - loop[1]) % (loop[1] - loop[0]) : t;
  const time = () => Math.min(buf.duration, playing ? wrap(offset + Math.max(0, c.currentTime - startedAt) * rate) : offset);
  const at = t => { offset = t; startedAt = Math.max(startedAt, c.currentTime); };          // neuer Bezugspunkt für time()
  const wantMode = () => stems && CHANNELS.some(ch => (gains[ch.id] ?? 1) < 0.999 || (gains[ch.id] ?? 1) > 1.001) ? "stems" : "original";
  // Die Schleife macht die Audio-Quelle selbst: lückenlos, auf den Abtastwert genau und auch bei gesperrtem Bildschirm
  const loopSrc = s => { if (loop) { s.loopStart = loop[0]; s.loopEnd = loop[1]; } s.loop = !!loop; };
  const start = async () => {
    audioMode("playback"); await c.resume(); stopAll(); mode = wantMode(); const when = c.currentTime + 0.02, fade = c.createGain();
    fade.gain.setValueAtTime(0, when); fade.gain.linearRampToValueAtTime(1, when + 0.02); fade.connect(rate !== 1 && shift ? shift : master);   // kurzes Einblenden gegen Knackser beim (Neu-)Start
    const make = (b, g) => { const s = c.createBufferSource(); s.buffer = b; s.playbackRate.value = rate; loopSrc(s); const gn = c.createGain(); gn.gain.value = g; s.connect(gn); gn.connect(fade); s.start(when, offset); srcs.push(s); s._gain = gn; return s; };
    if (mode === "original") make(buf, 1); else for (const ch of chans()) make(ch.buf, gains[ch.id] ?? 1);
    startedAt = when; playing = true;
    if (srcs[0]) srcs[0].onended = () => { if (playing && time() >= buf.duration - 0.1) { playing = false; offset = 0; } };
  };
  return {
    kind: "audio", duration: buf.duration, time, playing: () => playing,
    toggle: async () => { if (playing) { offset = time(); playing = false; stopAll(); } else await start(); },
    seek: async t => { t = Math.max(0, Math.min(buf.duration - 0.01, t)); if (loop && (t < loop[0] - 0.01 || t >= loop[1])) loop = null; at(t); if (playing) await start(); },   // Sprung aus der Schleife hebt sie auf
    hasStems: () => !!stems, setStems: s => { stems = s; },
    rate: () => rate, latency: () => rate !== 1 && shift ? SHIFT_LAT : 0,
    // Tempo (0,5-1): gibt zurück, ob die Tonhöhe erhalten bleibt (ohne AudioWorklet klingt es tiefer)
    async setRate(r) {
      r = Math.max(0.5, Math.min(1, r)); if (r === rate) return !!shift || r === 1;
      if (r !== 1 && !shift && await loadShift(c)) { shift = new AudioWorkletNode(c, "pitch-shift", { outputChannelCount: [2] }); shift.connect(master); }
      const t = time(); rate = r; at(t); if (shift) shift.parameters.get("ratio").setValueAtTime(1 / r, c.currentTime);
      if (playing) await start();
      return !!shift || r === 1;
    },
    loop: () => loop,
    setLoop(r) { const t = time(); loop = r && r[1] - r[0] > 0.2 ? [Math.max(0, r[0]), Math.min(buf.duration, r[1])] : null; at(t); srcs.forEach(loopSrc); },   // erst mit der alten Schleife die Stelle bestimmen
    // Zeitpunkt im AudioContext, zu dem die Stelle t (Sekunden im Song) als Nächstes erklingt - für den Zähl-Klick
    ctxTimeOf(t) { let d = t - time(); if (loop && d < -0.02 && t >= loop[0]) d += loop[1] - loop[0]; return Math.max(c.currentTime, startedAt) + d / rate; },
    setGains: g => {
      gains = { ...g };
      if (playing && wantMode() !== mode) { at(time()); start(); return; }          // Original <-> Kanäle wechseln (an gleicher Stelle)
      if (mode === "stems") srcs.forEach((s, i) => s._gain.gain.setTargetAtTime(gains[chans()[i]?.id] ?? 1, c.currentTime, 0.04));
    },
    debug: () => ({ mode, active: chans().map((c, i) => [c.id, mode === "stems" ? srcs[i]?._gain.gain.value : null]) }),   // für Tests
    stop: () => { offset = time(); playing = false; stopAll(); },
    close() { this.stop(); shift?.port.postMessage("ende"); shift?.disconnect(); master.disconnect(); },   // endgültig, wenn ein anderer Song geöffnet wird
  };
}

// Song ohne Audio (z. B. live mitgeschnitten): Stoppuhr, die man startet, wenn der Song in der Streaming-App losgeht.
export function clockPlayer(duration) {
  let base = 0, startedAt = 0, playing = false;
  const time = () => Math.min(duration, playing ? base + (performance.now() - startedAt) / 1000 : base);
  return {
    kind: "clock", duration, time, playing: () => playing, rate: () => 1, setRate: async () => false, latency: () => 0, loop: () => null, setLoop() {}, ctxTimeOf: () => Infinity,
    toggle() { if (playing) { base = time(); playing = false; } else { startedAt = performance.now(); playing = true; } },
    seek(t) { base = Math.max(0, Math.min(duration, t)); startedAt = performance.now(); },
    stop() { base = time(); playing = false; }, close() { playing = false; },
  };
}
