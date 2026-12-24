// Bachata-Analyse komplett im Browser (kein Server nötig). Läuft auch in Node (für Tests).
// Eingabe: Mono-Audio als Float32Array bei 22050 Hz. Ausgabe: gleiches Schema wie das Python-Backend.
import { fft } from "./fft.js";
import { grid } from "./edit.js";
export const SR = 22050, N = 1024, HOP = 512, PHRASE = 8, NMEL = 40;
const FPS = SR / HOP;
let PROG = () => {};                                       // Fortschritt 0..1 (für den Ladebalken), gesetzt über opts.onProgress

// ---------- Mathe-Helfer
const mean = (a, i = 0, j = a.length) => { let s = 0; for (let k = i; k < j; k++) s += a[k]; return j > i ? s / (j - i) : 0; };
const sorted = a => Float64Array.from(a).sort();
const median = a => { const s = sorted(a); return s.length ? s[s.length >> 1] : 0; };
function percentile(a, p) { const s = sorted(a); if (!s.length) return 0; const x = (p / 100) * (s.length - 1), i = Math.floor(x); return s[i] + (s[Math.min(i + 1, s.length - 1)] - s[i]) * (x - i); }
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// ---------- FFT -> Leistungsspektrum (FFT selbst: fft.js)
const win = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
function fftPower(re, im, out) { fft(re, im, N); for (let i = 0; i <= N / 2; i++) out[i] = re[i] * re[i] + im[i] * im[i]; }

// ---------- Mel-Filterbank
const hz2mel = f => 2595 * Math.log10(1 + f / 700), mel2hz = m => 700 * (10 ** (m / 2595) - 1);
function melBank() {
  const fmin = 30, fmax = 8000, pts = [];
  for (let i = 0; i < NMEL + 2; i++) pts.push(mel2hz(hz2mel(fmin) + (hz2mel(fmax) - hz2mel(fmin)) * i / (NMEL + 1)));
  const bins = pts.map(f => f * N / SR), bank = [];
  for (let m = 0; m < NMEL; m++) {
    const w = new Float64Array(N / 2 + 1);
    for (let k = 0; k <= N / 2; k++) {
      if (k >= bins[m] && k <= bins[m + 1]) w[k] = (k - bins[m]) / (bins[m + 1] - bins[m] || 1);
      else if (k > bins[m + 1] && k <= bins[m + 2]) w[k] = (bins[m + 2] - k) / (bins[m + 2] - bins[m + 1] || 1);
    }
    bank.push(w);
  }
  return { bank, centers: pts.slice(1, -1) };
}

// ---------- Frame-Features
function frameFeatures(y) {
  const T = Math.max(1, Math.floor((y.length - N) / HOP) + 1), { bank, centers } = melBank();
  const re = new Float64Array(N), im = new Float64Array(N), pw = new Float64Array(N / 2 + 1);
  const db = new Float32Array(T * NMEL), rms = new Float64Array(T), cent = new Float64Array(T), bright = new Float64Array(T), lowE = new Float64Array(T);
  const hiStart = centers.findIndex(f => f > 2000), loEnd = centers.findIndex(f => f > 600);
  for (let t = 0; t < T; t++) {
    let e = 0;
    for (let i = 0; i < N; i++) { const v = y[t * HOP + i] || 0; re[i] = v * win[i]; im[i] = 0; e += v * v; }
    rms[t] = Math.sqrt(e / N); if (t % 500 === 0) PROG(0.05 + 0.55 * t / T);
    fftPower(re, im, pw);
    let tot = 0, wc = 0, hi = 0, lo = 0;
    for (let m = 0; m < NMEL; m++) {
      let s = 0; const w = bank[m]; for (let k = 0; k <= N / 2; k++) if (w[k]) s += w[k] * pw[k];
      db[t * NMEL + m] = 10 * Math.log10(s + 1e-8);
      tot += s; wc += s * centers[m]; if (m >= hiStart) hi += s; if (m < loEnd) lo += s;
    }
    cent[t] = wc / (tot + 1e-12); bright[t] = hi / (tot + 1e-12); lowE[t] = Math.sqrt(lo);
  }
  // Onset-Stärke: Spektralfluss (dB) und Bass-Fluss (linear)
  const onset = new Float64Array(T), lowEnv = new Float64Array(T);
  for (let t = 1; t < T; t++) {
    let f = 0; for (let m = 0; m < NMEL; m++) f += Math.max(0, db[t * NMEL + m] - db[(t - 1) * NMEL + m]);
    onset[t] = f / NMEL; lowEnv[t] = Math.max(0, lowE[t] - lowE[t - 1]);
  }
  return { T, db, rms, cent, bright, onset, lowEnv };
}
const at = (arr, t) => { const x = t * FPS, i = Math.floor(x); if (i < 0 || i >= arr.length - 1) return 0; return arr[i] + (arr[i + 1] - arr[i]) * (x - i); };
const slice = (arr, t0, t1) => { const a = Math.max(0, Math.floor(t0 * FPS)), b = Math.max(a + 1, Math.floor(t1 * FPS)); return arr.subarray(a, Math.min(b, arr.length)); };
const maxOf = a => { let m = 0; for (const v of a) if (v > m) m = v; return m; };

// ---------- Tempo + Gitter (konstantes Tempo, Bass auf dem Beat)
function fitGrid(env, duration) {
  let best = { score: -1 };
  const scoreOf = (bpm, off) => { const iv = 60 / bpm; let s = 0, n = 0; for (let t = off; t < duration - 0.1; t += iv) { s += at(env, t); n++; } return n ? s / n : 0; };
  const allScores = [];
  for (let bpm = 88; bpm <= 160; bpm += 0.5) {
    PROG(0.6 + 0.3 * (bpm - 88) / 72);
    const iv = 60 / bpm, prior = Math.exp(-0.5 * ((bpm - 125) / 30) ** 2);
    let bo = 0, bs = -1;
    for (let off = 0; off < iv; off += 0.5 / FPS) { const s = scoreOf(bpm, off); if (s > bs) { bs = s; bo = off; } }
    allScores.push(bs);
    const sc = bs * (0.6 + 0.4 * prior);
    if (sc > best.score) best = { score: sc, raw: bs, bpm, off: bo };
  }
  // Feinabstimmung
  let { bpm, off } = best, fine = best.raw;
  for (let b = best.bpm - 0.6; b <= best.bpm + 0.6; b += 0.05) for (let o = off - 0.03; o <= off + 0.03; o += 0.005) {
    const s = scoreOf(b, o); if (s > fine) { fine = s; bpm = b; off = o; }
  }
  const b1 = bpm, o1 = off;                                                  // dritte Stufe: sehr fein, damit das Raster über Minuten nicht wegläuft
  for (let b = b1 - 0.06; b <= b1 + 0.06; b += 0.005) for (let o = o1 - 0.01; o <= o1 + 0.01; o += 0.002) {
    const s = scoreOf(b, o); if (s > fine) { fine = s; bpm = b; off = o; }
  }
  const salience = fine / (mean(allScores) + 1e-9);
  return { bpm, off: ((off % (60 / bpm)) + 60 / bpm) % (60 / bpm), salience };
}

// ---------- Bass aus dem Mix: Tiefpass (~140 Hz, zweimal 2. Ordnung, vor- und rückwärts = ohne Verzögerung), dann auf 1378 Hz verkleinert.
// Daraus der Basston je Schlag - er wechselt am Taktanfang und bleibt über zwei Takte gleich, wenn beide zur selben 8er-Phrase gehören.
const LOW_DEC = 16, LOW_K = Math.tan(Math.PI * 140 / SR), LOW_Q = [0.5412, 1.3066];   // Butterworth 4. Ordnung als zwei Biquads
const biquad = Q => { const k = LOW_K, n = 1 / (1 + k / Q + k * k), b0 = k * k * n; return { b0, b1: 2 * b0, b2: b0, a1: 2 * (k * k - 1) * n, a2: (1 - k / Q + k * k) * n }; };
function lowBand(y) {
  let x = Float64Array.from(y);
  for (const Q of LOW_Q) for (const dir of [1, -1]) {
    const { b0, b1, b2, a1, a2 } = biquad(Q);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0; const L = x.length;
    for (let j = 0; j < L; j++) { const i = dir > 0 ? j : L - 1 - j, v = x[i], o = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = v; y2 = y1; y1 = o; x[i] = o; }
  }
  const out = new Float32Array(Math.floor(x.length / LOW_DEC)); for (let i = 0; i < out.length; i++) out[i] = x[i * LOW_DEC]; return out;
}
// Dasselbe fortlaufend für den Live-Modus (nur vorwärts gefiltert: wenige Millisekunden Verzögerung, für den Basston egal)
export class LowBandStream {
  constructor() { this.st = LOW_Q.map(Q => ({ ...biquad(Q), x1: 0, x2: 0, y1: 0, y2: 0 })); this.n = 0; this.out = new Float32Array(1 << 16); this.len = 0; }
  feed(x) {
    for (let j = 0; j < x.length; j++) {
      let v = x[j]; for (const s of this.st) { const o = s.b0 * v + s.b1 * s.x1 + s.b2 * s.x2 - s.a1 * s.y1 - s.a2 * s.y2; s.x2 = s.x1; s.x1 = v; s.y2 = s.y1; s.y1 = o; v = o; }
      if (this.n++ % LOW_DEC === 0) { if (this.len === this.out.length) { const o = new Float32Array(this.out.length * 2); o.set(this.out); this.out = o; } this.out[this.len++] = v; }
    }
  }
  get low() { return this.out.subarray(0, this.len); }
}
// Wie count_hint in tools/stems_local.py (dort mit der KI-Bass-Spur): {bar: 0-3, phase: 0-7} oder Teile davon, sonst null.
function bassCount(low, bt) {
  const sr = SR / LOW_DEC, n = bt.length - 1, NF = 2048, re = new Float64Array(NF), im = new Float64Array(NF);
  if (n < 40) return null;
  const seg = k => [Math.floor(bt[k] * sr), Math.min(low.length, Math.floor(bt[k + 1] * sr))];
  const lvl = Array.from({ length: n }, (_, k) => { const [a, b] = seg(k); let e = 0; for (let i = a; i < b; i++) e += low[i] * low[i]; return b > a ? Math.sqrt(e / (b - a)) : 0; });
  const thr = 0.25 * percentile(lvl, 90), on = lvl.map(v => v > thr);
  const kLo = Math.ceil(38 * NF / sr), kHi = Math.floor(130 * NF / sr);
  const p = lvl.map((v, k) => {
    if (!on[k]) return -1; const [a, b] = seg(k); if (b - a < 128) return -1; re.fill(0); im.fill(0);
    for (let i = a; i < b && i - a < NF; i++) re[i - a] = low[i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * (i - a) / (b - a)));
    fft(re, im, NF); let best = kLo; for (let j = kLo; j <= kHi; j++) if (re[j] ** 2 + im[j] ** 2 > re[best] ** 2 + im[best] ** 2) best = j;
    return ((Math.round(12 * Math.log2(best * sr / NF / 55)) % 12) + 12) % 12;
  });
  const ent = []; for (let k = 4; k < n - 4; k++) if (on[k] && !on.slice(k - 4, k).some(Boolean) && on.slice(k, k + 4).filter(Boolean).length >= 2) ent.push(k);
  const ch = [0, 0, 0, 0]; for (let k = 1; k < n; k++) if (p[k] !== p[k - 1] && p[k] >= 0 && p[k - 1] >= 0) ch[k % 4]++;
  let bar = null;
  if (ent.length >= 2) { const m4 = [0, 0, 0, 0]; for (const k of ent) m4[k % 4]++; const mx = Math.max(...m4); if (mx >= 0.75 * ent.length) bar = m4.indexOf(mx); }
  const srt = [...ch].sort((a, b) => b - a); if (bar === null && ch.reduce((a, b) => a + b, 0) >= 16 && srt[0] >= 1.5 * srt[2]) bar = ch.indexOf(srt[0]);
  if (bar === null) return null;
  const bars = []; for (let k = bar; k < n; k += 4) bars.push(p[k]);
  const same = []; for (let j = 1; j < bars.length; j++) if (bars[j] === bars[j - 1] && bars[j] >= 0) same.push(j % 2);
  const odd = same.length ? same.reduce((a, b) => a + b, 0) / same.length : 0.5, h = { bar };
  if (same.length >= 5 && (odd >= 0.8 || odd <= 0.2)) h.phase = (bar + (odd >= 0.8 ? 0 : 4)) % 8;
  else { const e8 = ent.filter(k => k % 4 === bar).map(k => k % 8); if (e8.length >= 2 && e8.every(v => v === e8[0])) h.phase = e8[0]; }
  return h;
}

// ---------- Segmentierung
function novelty(F, L = 16) {
  const n = F.length, d = F[0].length, h = L / 2, nrm = [];
  const mu = new Float64Array(d); for (const r of F) for (let k = 0; k < d; k++) mu[k] += r[k] / n;
  for (const r of F) { let s = 0; const v = new Float64Array(d); for (let k = 0; k < d; k++) { v[k] = r[k] - mu[k]; s += v[k] * v[k]; } s = Math.sqrt(s) + 1e-9; for (let k = 0; k < d; k++) v[k] /= s; nrm.push(v); }
  const R = (i, j) => { let s = 0; for (let k = 0; k < d; k++) s += nrm[i][k] * nrm[j][k]; return s; };
  const nov = new Float64Array(n);
  for (let i = h; i < n - h; i++) {
    let A = 0, B = 0, C = 0;
    for (let a = 0; a < h; a++) for (let b = 0; b < h; b++) { A += R(i - h + a, i - h + b); B += R(i + a, i + b); C += R(i - h + a, i + b); }
    nov[i] = (A + B - 2 * C) / (h * h);
  }
  return nov;
}
function findPeaks(x, minH, dist) {
  const c = []; for (let i = 1; i < x.length - 1; i++) if (x[i] >= minH && x[i] > x[i - 1] && x[i] >= x[i + 1]) c.push(i);
  c.sort((a, b) => x[b] - x[a]); const keep = [];
  for (const i of c) if (keep.every(j => Math.abs(i - j) >= dist)) keep.push(i);
  return keep.sort((a, b) => a - b);
}
// ---------- Wechsel der Zählung: Stellen, ab denen die Grenzen dauerhaft auf einem anderen Count liegen
function phaseChanges(peaks, nov) {
  const w = peaks.map(p => nov[p]), out = [];
  const mode = (a, b) => { const v = new Float64Array(PHRASE); let tot = 0; for (let i = a; i < b; i++) { v[peaks[i] % PHRASE] += w[i]; tot += w[i]; } const m = v.indexOf(Math.max(...v)); return { m, wt: v[m], tot }; };
  const split = (a, b, depth) => {
    if (b - a < 5 || depth > 2) return;
    const all = mode(a, b); let best = null;
    for (let j = a + 2; j <= b - 2; j++) {
      const l = mode(a, j), r = mode(j, b); if (l.m === r.m) continue;
      if (Math.min(j - a, b - j) < 3 && (l.m + 4) % PHRASE !== r.m) continue;     // bei wenig Belegen nur der übliche Fall: ein halber Takt (4 Counts)
      const gain = l.wt + r.wt - all.wt; if (!best || gain > best.gain) best = { j, l, r, gain }; }
    if (!best || best.gain < 0.2 * all.tot || best.l.wt < 0.65 * best.l.tot || best.r.wt < 0.65 * best.r.tot) return;
    let q = best.j; while (q < b && peaks[q] % PHRASE !== best.r.m) q++;
    split(a, best.j, depth + 1); if (q < b) out.push(peaks[q]); split(best.j, b, depth + 1);
  };
  split(0, peaks.length, 0);
  return out.sort((a, b) => a - b);
}

// ---------- Besondere Stellen: Hits ("Bam"/"Bam Bam"), Stopps, Fills
function detectEvents(ff, bt, ps, end, iv) {
  const phase = ps[0], nPhr = ps.length;
  const { onset, rms } = ff, n = bt.length, pk = [], sub = [], rb = [], rise = [];
  for (let k = 0; k < n; k++) {
    rise.push(maxOf(slice(rms, bt[k] - 0.03, bt[k] + 0.15)) / (mean(slice(rms, bt[k] - 0.12, bt[k] - 0.02)) + 1e-9));   // Anstieg gegenüber den 100 ms davor
    pk.push(maxOf(slice(rms, bt[k] - 0.03, bt[k] + 0.15)));      // Lautstärke-Spitze am Beat
    sub.push(maxOf(slice(rms, bt[k] + 0.5 * iv - 0.03, bt[k] + 0.5 * iv + 0.15)));
    rb.push(mean(slice(rms, bt[k], bt[k] + 0.9 * iv)));
  }
  // Vergleichspegel = das Lautere von Davor und Danach: ein Hit ragt aus beiden Seiten heraus, ein Übergang laut->leise (oder umgekehrt) nicht
  const lm = (arr, k) => Math.max(median(arr.slice(Math.max(0, k - 12), k)), median(arr.slice(k + 1, k + 13))) + 1e-9;
  const ev = [], add = (k, kind, strength) => ev.push({ beat: k, kind, strength });
  for (let k = Math.max(phase, 1); k < n - 1; k++) {
    const rel = pk[k] / lm(pk, k), relNext = pk[k + 1] / lm(pk, k + 1), relSub = sub[k] / lm(sub, k);
    // Hit = deutlich lauter als die Umgebung UND plötzlicher Anstieg (ein dauerhaft lauter Abschnitt ist kein Hit)
    if ((rel >= 1.7 || (rel >= 1.5 && rise[k] >= 1.6)) && pk[k] >= pk[k - 1] && pk[k] >= pk[k + 1]) add(k, relSub >= 1.4 || relNext >= 1.4 ? "bambam" : "bam", rel);
    if (rb[k] / lm(rb, k) < 0.35 && rb[k - 1] / lm(rb, k - 1) >= 0.35 && Math.max(...rb.slice(k + 1, k + 17)) / lm(rb, k) >= 0.6) add(k, "stop", 9);   // nur wenn die Musik danach zurückkommt (Songende ist kein STOP)
  }
  const ratios = [], lvl = median(rb);
  for (let p = 0; p < nPhr; p++) { const s0 = ps[p], full = (ps[p + 1] ?? end) - s0 === PHRASE; ratios.push(full && mean(slice(rms, bt[s0], bt[s0 + 6])) > 0.1 * lvl ? mean(slice(rms, bt[s0 + 6], bt[Math.min(s0 + PHRASE, n - 1)])) / (mean(slice(rms, bt[s0], bt[s0 + 6])) + 1e-9) : 0); }   // stille Phrasen (Break) haben keinen Fill
  const thr = Math.max(1.35, 1.3 * median(ratios.filter(r => r > 0)));
  ratios.forEach((r, p) => { if (r > thr && ratios[p] < 5) add(ps[p] + 6, "fill", r); });
  const prio = { stop: 3, bambam: 2, bam: 1, fill: 0 };
  ev.sort((a, b) => a.beat - b.beat || prio[b.kind] - prio[a.kind]);
  const keep = [];                                       // Nachbarn (<=1 Beat) zusammenfassen, stärkstes gewinnt
  for (const e of ev) { const l = keep[keep.length - 1]; if (l && e.beat - l.beat <= 1) { if (prio[e.kind] > prio[l.kind] || (prio[e.kind] === prio[l.kind] && e.strength > l.strength)) keep[keep.length - 1] = e; } else keep.push(e); }
  const top = keep.sort((a, b) => b.strength - a.strength).slice(0, Math.max(8, nPhr)).sort((a, b) => a.beat - b.beat);
  const phOf = k => { let p = 0; while (p + 1 < nPhr && ps[p + 1] <= k) p++; return p; };
  return top.filter(e => e.beat < end).map(e => { const p = phOf(e.beat); return { ...e, strength: +e.strength.toFixed(1), time: +bt[e.beat].toFixed(3), phrase: p, count: e.beat - ps[p] + 1 }; });
}

// ---------- Hauptfunktion
export function extractFeatures(y) { return frameFeatures(y); }
// opts.phase (und opts.anchors): Zählung vorgeben statt schätzen; opts.bar (0-3): nur der Taktanfang ist bekannt.
// opts.guira: Güira-Muster je Beat aus der KI-Güira-Spur. Alles Hinweise des lokalen KI-Programms (tools/stems_local.py, hints).
export function analyze(y, sr = SR, opts = {}) {
  if (sr !== SR) throw new Error("Audio muss 22050 Hz Mono sein");
  PROG = opts.onProgress || (() => {});
  try { const r = analyzeFeatures({ ...frameFeatures(y), low: lowBand(y) }, y.length / SR, opts); PROG(1); return r; } finally { PROG = () => {}; }
}
export function analyzeFeatures(ff, duration, opts = {}) {
  if (duration < 15) throw new Error("Audio zu kurz (<15 s).");
  const { T, db, rms, cent, bright, onset, lowEnv } = ff;
  const mO = mean(onset) + 1e-9, mL = mean(lowEnv) + 1e-9;
  const env = Float64Array.from(onset, (v, i) => v / mO + 1.5 * lowEnv[i] / mL);
  const { bpm, off, salience } = fitGrid(env, duration), iv = 60 / bpm;
  const bt = []; let t0 = off; while (t0 - iv >= -0.1 * iv) t0 -= iv;
  for (let t = Math.max(t0, 0); t < duration; t += iv) bt.push(t);
  // Hinweise des lokalen KI-Programms (tools/stems_local.py, hints): Anschlag-Hüllkurve der Güira, Zeit einer 1 / eines Taktanfangs
  const kiEnv = k => typeof opts[k] === "string" && opts[k].length > 100 ? Float64Array.from(opts[k], c => ((parseInt(c, 36) || 0) / 35) ** 2) : null;
  const GE = kiEnv("genv");
  const nB = bt.length;
  const nearestBeat = t => { let b = 0; for (let k = 1; k < nB; k++) if (Math.abs(bt[k] - t) < Math.abs(bt[b] - t)) b = k; return b; };
  if (Number.isFinite(opts.one_t) && !Number.isInteger(opts.phase)) opts = { ...opts, phase: nearestBeat(opts.one_t) };
  if (Number.isFinite(opts.bar_t) && !Number.isInteger(opts.bar)) opts = { ...opts, bar: nearestBeat(opts.bar_t) % 4 };
  if (GE && typeof opts.guira !== "string") {                                // Güira-Muster je Schlag aus der KI-Güira-Spur: Anteil auf dem „und“
    const pk = t => { let m = 0; for (let f = Math.max(0, Math.round((t - 0.03) * FPS)); f <= Math.round((t + 0.05) * FPS) && f < GE.length; f++) m = Math.max(m, GE[f]); return m; };
    const on = bt.map(t => pk(t)), an = bt.map(t => pk(t + iv / 2)), sum = on.map((v, k) => v + an[k]), thr = 0.15 * percentile(sum, 90);
    opts = { ...opts, guira: on.map((v, k) => sum[k] <= thr || sum[k] <= 1e-9 ? "-" : String(Math.round(9 * an[k] / sum[k]))).join("") };
  }

  // Beat-synchrone Klangfarbe (20 Bänder) + Pegel
  const F = bt.map((t, k) => {
    const a = Math.max(0, Math.floor(t * FPS)), b = Math.min(T, Math.max(a + 1, Math.floor((bt[k + 1] ?? duration) * FPS))), v = new Float64Array(21);
    for (let m = 0; m < 20; m++) { let s = 0; for (let f = a; f < b; f++) s += db[f * NMEL + 2 * m] + db[f * NMEL + 2 * m + 1]; v[m] = s / (2 * Math.max(1, b - a)); }
    v[20] = Math.log1p(mean(rms, a, b) * 50) * 3 * 20; return v;
  });
  const nov = novelty(F, 16), nmax = maxOf(nov);
  const peaks = findPeaks(nov, Math.max(0.05, 0.25 * nmax), 4);

  const votes = new Float64Array(PHRASE); for (const p of peaks) votes[p % PHRASE] += nov[p];
  const vs = votes.reduce((a, b) => a + b, 0);
  let phase, phaseConf;
  if (vs > 0 && peaks.length >= 2) { phase = votes.indexOf(Math.max(...votes)); phaseConf = Math.max(...votes) / vs; }
  else { const prof = Array.from({ length: PHRASE }, (_, k) => { let s = 0, c = 0; for (let i = k; i < nB; i += PHRASE) { s += maxOf(slice(lowEnv, bt[i] - 0.04, bt[i] + 0.1)); c++; } return s / Math.max(c, 1); }); phase = prof.indexOf(Math.max(...prof)); phaseConf = 0.3; }

  // Wechselt die Zählung mitten im Song (halbe Phrase, eingeschobene Takte)? Dann fallen die Abschnittsgrenzen ab dort dauerhaft
  // auf einen anderen Count. Nur bei klarer Lage (mehrere übereinstimmende Grenzen davor und danach) wird ein Anker gesetzt.
  const given = Number.isInteger(opts.phase); if (given) { phase = ((opts.phase % PHRASE) + PHRASE) % PHRASE; phaseConf = 1; }
  // Ohne Vorgabe: Hinweis aus dem Bass im Mix (Taktanfang und, wenn eindeutig, die 1). Abschnitts-Anker werden trotzdem gesucht.
  const mixBass = !given && !Number.isInteger(opts.bar) && ff.low && opts.mixBass !== false ? bassCount(ff.low, bt) : null;
  if (mixBass && Number.isInteger(mixBass.phase)) { phase = mixBass.phase; phaseConf = Math.max(phaseConf, 0.6); }
  else if (mixBass) opts = { ...opts, bar: mixBass.bar };
  if (!given && !Number.isInteger(mixBass?.phase) && Number.isInteger(opts.bar)) { const o = ((opts.bar % 4) + 4) % 4; if (phase % 4 !== o) { phase = votes[o] >= votes[o + 4] ? o : o + 4; phaseConf = 0.3; } }   // Taktanfang bekannt: nur noch 1 oder 5
  const anchors = given ? (opts.anchors || []) : phaseConf > 0.3 ? phaseChanges(peaks, nov) : [];
  if (anchors.length && !given && !Number.isInteger(mixBass?.phase)) { const v = new Float64Array(PHRASE); for (const p of peaks) if (p < anchors[0]) v[p % PHRASE] += nov[p]; phase = v.indexOf(Math.max(...v)); }
  const { starts: ps, end: gEnd } = grid({ beats: bt, phase, anchors });
  const nPhr = ps.length, pe = i => ps[i + 1] ?? gEnd;
  if (nPhr < 3) throw new Error("Zu wenige Takte für eine Analyse.");
  const phT = Array.from({ length: nPhr }, (_, i) => [bt[ps[i]], bt[Math.min(pe(i), nB - 1)]]);
  const Fp = phT.map(([a, b]) => [mean(slice(rms, a, b)), mean(slice(bright, a, b)), mean(slice(onset, a, b)), mean(slice(cent, a, b)), mean(slice(lowEnv, a, b))]);   // letzter Wert: Bass-Anschläge
  // Güira (Höhen > 4 kHz): Anteil der Schläge auf den Auftakten ("und"). Derecho/Mambo: Down+Up -> hoch. Majao: nur Downbeats -> niedrig.
  const gS = melBank().centers.findIndex(f => f > 6000), G = new Float64Array(T);
  // Lineare Leistung im Hochband (nicht dB): Güira-Rauschen dominiert dort, Gitarren-/Bongo-Anschläge tragen kaum bei; dB-Fluss würde auch sie verstärken.
  let prevHi = 0;
  for (let t = 0; t < T; t++) { let pw = 0; for (let m = gS; m < NMEL; m++) pw += 10 ** (db[t * NMEL + m] / 10); G[t] = Math.max(0, pw - prevHi); prevHi = pw; }
  const OS = [], GA = [], S16 = [];                       // S16: Anteil der Güira-Schläge auf den Sechzehnteln dazwischen (Mambo: Güira spielt doppelt so dicht)
  for (let i = 0; i < nPhr; i++) {
    let on = 0, off = 0; const ratios = [], r16 = [];
    for (let b = ps[i]; b < pe(i); b++) {
      const t = bt[b], o = maxOf(slice(G, t - 0.03, t + 0.07)), f = maxOf(slice(G, t + 0.5 * iv - 0.04, t + 0.5 * iv + 0.07));
      on += o; off += f; ratios.push(o + f > 1e-12 ? f / (o + f) : 0.5);
      const q = maxOf(slice(G, t + 0.25 * iv - 0.03, t + 0.25 * iv + 0.05)) + maxOf(slice(G, t + 0.75 * iv - 0.03, t + 0.75 * iv + 0.05)); r16.push(o + f + q > 1e-12 ? q / (o + f + q) : 0);
    }
    S16.push(median(r16)); OS.push(on + off > 1e-12 ? median(ratios) : 0.5); GA.push((on + off) / (pe(i) - ps[i]));     // Median: einzelne Hits/Fills verfälschen das Muster nicht
  }
  // Phrasen mit einem einzelnen Hit (Hochband-Ausreißer gegenüber beiden Nachbarn): Güira-Muster dort von den Nachbarn übernehmen
  for (let i = 1; i < nPhr - 1; i++) if (GA[i] > 1.8 * Math.max(GA[i - 1], GA[i + 1])) { OS[i] = (OS[i - 1] + OS[i + 1]) / 2; GA[i] = Math.max(GA[i - 1], GA[i + 1]); }
  // KI-Güira-Spur vorhanden (opts.guira: je Beat "0"-"9" = Anteil auf dem „und“, "-" = keine Güira): Muster daraus statt aus dem Mix
  const KI = new Array(nPhr).fill(false);
  if (typeof opts.guira === "string" && opts.guira.length >= nB * 0.8) for (let i = 0; i < nPhr; i++) {
    const v = []; for (let k = ps[i]; k < pe(i); k++) { const c = opts.guira[k]; if (c >= "0" && c <= "9") v.push(+c / 9); }
    if (v.length >= (pe(i) - ps[i]) / 2) { OS[i] = median(v); KI[i] = true; } else if (!v.length) GA[i] = Math.min(GA[i], 0.1 * (median(GA) + 1e-9));
  }
  const gaMed = median(GA) + 1e-9;
  const med = [0, 1, 2, 3, 4].map(k => median(Fp.map(r => r[k])) + 1e-9);
  const Fr = Fp.map(r => r.map((v, k) => v / med[k]));

  // Phrasen-Distanz (Klangfarbe) + Pegelsprung
  const pb = Array.from({ length: nPhr }, (_, i) => { const v = new Float64Array(21); for (let b = ps[i]; b < pe(i); b++) for (let k = 0; k < 21; k++) v[k] += F[b][k] / (pe(i) - ps[i]); return v; });
  const mu = new Float64Array(21), sd = new Float64Array(21);
  for (const v of pb) for (let k = 0; k < 21; k++) mu[k] += v[k] / nPhr;
  for (const v of pb) for (let k = 0; k < 21; k++) sd[k] += (v[k] - mu[k]) ** 2 / nPhr;
  const pz = pb.map(v => Array.from(v, (x, k) => (x - mu[k]) / (Math.sqrt(sd[k]) + 1e-9)));
  const dist = new Float64Array(nPhr), jump = new Float64Array(nPhr);
  for (let i = 1; i < nPhr; i++) {
    let s = 0; for (let k = 0; k < 21; k++) s += (pz[i][k] - pz[i - 1][k]) ** 2; dist[i] = Math.sqrt(s);
    for (let k = 0; k < 3; k++) jump[i] += Math.abs(Math.log(Fr[i][k] + 1e-3) - Math.log(Fr[i - 1][k] + 1e-3));
  }
  const d1 = dist.subarray(1), j1 = jump.subarray(1), p90d = percentile(d1, 90) + 1e-9, p90j = percentile(j1, 90) + 1e-9;
  const gj = Float64Array.from(OS, (v, i) => i ? Math.abs(v - OS[i - 1]) + 0.5 * Math.abs(Math.log((GA[i] + 1e-6) / (GA[i - 1] + 1e-6))) : 0), p90g = percentile(gj.subarray(1), 90) + 1e-9;
  const strength = Float64Array.from(dist, (d, i) => (d / p90d + 1.5 * jump[i] / p90j + 1.5 * gj[i] / p90g) / 4);
  const s1 = strength.subarray(1), base = median(s1), mad = median(Float64Array.from(s1, v => Math.abs(v - base))) + 1e-9, thr = Math.max(base + 4 * mad, 0.4);
  // Break = kurze Pause MITTEN im Song (umgeben von Musik) oder echte Stille. Leise Anfänge/Enden sind Intro/Outro, kein Break.
  const rmsP = Fp.map(r => r[0]), p90r = percentile(rmsP, 90) + 1e-12, quiet = Fr.map(r => r[0] < 0.45), isBreak = quiet.map(() => false);
  for (let a = 0; a < nPhr;) {
    if (!quiet[a]) { a++; continue; }
    let b = a; while (b < nPhr && quiet[b]) b++;
    const interior = a > 0 && b < nPhr, silent = rmsP.slice(a, b).every(v => v < 0.03 * p90r);
    if (interior && (b - a <= 2 || silent)) for (let i = a; i < b; i++) isBreak[i] = true;
    a = b;
  }
  // Güira-Muster wechselt (Derecho <-> Majao): Mittel über je 2 Phrasen vor/nach der Stelle, nur wo dort überhaupt Güira spielt
  const win = (i0, i1, arr) => { const v = arr.slice(Math.max(0, i0), Math.min(nPhr, i1)); return v.length ? mean(v) : NaN; };
  const winMin = (i0, i1, arr) => { const v = arr.slice(Math.max(0, i0), Math.min(nPhr, i1)); return v.length ? Math.min(...v) : 0; };
  const gcs = Float64Array.from({ length: nPhr + 1 }, (_, i) => i < 1 || i >= nPhr || isBreak[i] || isBreak[i - 1] || !(winMin(i - 2, i, GA) > 0.5 * gaMed && winMin(i, i + 2, GA) > 0.5 * gaMed) ? 0 : Math.abs(win(i, i + 2, OS) - win(i - 2, i, OS)));
  const osNoise = median(Array.from({ length: nPhr - 1 }, (_, i) => Math.abs(OS[i + 1] - OS[i])).filter((_, i) => GA[i] > 0.5 * gaMed && GA[i + 1] > 0.5 * gaMed)) || 0.03, gThr = Math.max(0.08, 1.5 * osNoise);
  const guiraChange = i => gcs[i] >= gThr && gcs[i] >= gcs[i - 1] && gcs[i] > gcs[i + 1];   // nur die Spitze der Änderung zählt als Grenze
  // letzte Phrase: keine eigene Grenze (Ausklang/Stille am Ende verfälscht sie)
  const cand = []; for (let i = 1; i < nPhr - 1; i++) { if (strength[i] > thr) cand.push([strength[i], i]); if (isBreak[i] !== isBreak[i - 1]) cand.push([9, i]);
    if (guiraChange(i)) cand.push([3 + 10 * gcs[i], i]); }
  const strong = cand.filter(c => c[0] < 3 && c[0] > thr).map(c => c[1]);
  for (let q = cand.length - 1; q >= 0; q--) if (cand[q][0] >= 3 && cand[q][0] < 8 && strong.some(g => Math.abs(g - cand[q][1]) === 1)) cand.splice(q, 1);   // Güira-Wechsel neben echter Klangänderung: die genauere Grenze gewinnt
  cand.sort((a, b) => b[0] - a[0]);
  let bounds = [0];
  for (const [s, i] of cand) if (!bounds.includes(i) && (s >= 9 || bounds.every(b => Math.abs(i - b) >= 2))) bounds.push(i);
  bounds = [...new Set(bounds)].sort((a, b) => a - b); bounds.push(nPhr);
  for (let changed = true; changed;) {
    changed = false;
    for (let k = 0; k < bounds.length - 1; k++) {
      const a = bounds[k], b = bounds[k + 1];
      if (b - a < 2 && !isBreak.slice(a, b).every(Boolean) && bounds.length > 2) { bounds.splice(k > 0 ? k : 1, 1); changed = true; break; }
    }
  }
  const robustOS = (a, b) => { const v = OS.slice(a, b), m = median(v), mad = median(v.map(x => Math.abs(x - m))) + 0.02; const keep = v.filter(x => Math.abs(x - m) <= 3 * mad); return keep.length ? median(keep) : m; };
  const mkSeg = (a, b) => ({ a, b, f: [0, 1, 2, 3, 4].map(c => mean(Fr.slice(a, b).map(r => r[c]))), os: robustOS(a, b), s16: median(S16.slice(a, b)), ga: mean(GA.slice(a, b)) / gaMed, brk: isBreak.slice(a, b).filter(Boolean).length / (b - a) > 0.5, ki: KI.slice(a, b).filter(Boolean).length / (b - a) >= 0.5 });
  let segs = []; for (let k = 0; k < bounds.length - 1; k++) segs.push(mkSeg(bounds[k], bounds[k + 1]));
  // Grenzen, die nur ein einzelner Hit/Fill verursacht hat, nicht aber ein anderes Klangbild (Pegel, Dichte, Güira-Muster), wieder verschmelzen
  const similar = (x, y) => !x.brk && !y.brk && Math.abs(x.os - y.os) < 0.05 && Math.abs(Math.log((x.f[0] + 1e-3) / (y.f[0] + 1e-3))) < 0.3 && Math.abs(Math.log((x.f[2] + 1e-3) / (y.f[2] + 1e-3))) < 0.3;
  for (let ch = true; ch;) { ch = false; for (let k = 0; k + 1 < segs.length; k++) if (similar(segs[k], segs[k + 1])) { segs.splice(k, 2, mkSeg(segs[k].a, segs[k + 1].b)); ch = true; break; } }

  // Jeder ganze Song beginnt mit einem Intro. Klingt der erste Teil nicht eindeutig danach (wenig Bass oder leiser) und ist er lang,
  // endet das Intro an der deutlichsten Änderung innerhalb der ersten 6 Phrasen, sonst nach 2 Phrasen - die Grenze ist verschiebbar.
  const introLike = g => g.f[4] < 0.35 || g.f[0] < 0.75;
  if (duration >= 90 && !segs[0].brk && !introLike(segs[0]) && segs[0].b - segs[0].a > 4) {
    let j = 2, best = 0; for (let i = 1; i <= Math.min(6, segs[0].b - 2); i++) if (strength[i] > best) { best = strength[i]; j = i; }
    if (best < base + 2 * mad) j = 2;
    segs.splice(0, 1, mkSeg(0, j), mkSeg(j, segs[0].b));
  }
  // Labels
  const labels = segs.map(s => s.brk ? "Break" : null), last = segs.length - 1;
  const partial = duration < 90;                                             // Ausschnitt: kein Anfang/Ende bekannt
  if (last > 0 && segs[last].brk && !partial) labels[last] = "Outro";                    // ausklingende Stille am Ende ist kein Break
  if (!partial && labels[0] === null && last > 0) labels[0] = "Intro";
  if (!partial && labels[last] === null && (segs[last].f[0] < 0.9 || segs[last].b - segs[last].a <= 2)) labels[last] = "Outro";
  const rest = labels.map((l, k) => l === null ? k : -1).filter(k => k >= 0);
  if (rest.length) {
    // Bachata-Musicality: Derecho = Güira auf Down+Up (ruhig, Strophe); Majao = Güira nur Downbeats (Refrain, treibend);
    // Mambo = instrumentaler Höhepunkt nach dem ersten Majao (Güira wieder durchgehend, höchste Energie).
    // Güira-Muster in Gruppen teilen (1D-k-Means, k=3: nur Down / Down+Up / Mambo-Ausreißer). Die niedrigste Gruppe ist Majao, sofern sie klar abgesetzt ist.
    const os = rest.map(k => segs[k].os).sort((a, b) => a - b);
    let cs = [os[0], os[os.length >> 1], os.at(-1)];
    for (let it = 0; it < 15; it++) { const g = [[], [], []]; for (const v of os) g[cs.reduce((bi, c, i) => Math.abs(v - c) < Math.abs(v - cs[bi]) ? i : bi, 0)].push(v); cs = g.map((x, i) => x.length ? mean(x) : cs[i]); }
    cs.sort((a, b) => a - b);
    const gap = cs[1] - cs[0] >= 0.06 ? cs[1] - cs[0] : cs[2] - cs[0] >= 0.06 ? cs[2] - cs[0] : 0;
    const osThr = gap ? (cs[0] + (cs[1] - cs[0] >= 0.06 ? cs[1] : cs[2])) / 2 : 0, hasSplit = rest.length >= 2 && gap > 0;
    // Mambo kommt nicht mehr aus "lautester Nicht-Majao-Teil": an echten Songs (Dardos, La Bachata) lag das durchweg falsch.
    // Mambo-Belege sind die Güira-Sechzehntel (unten) und, mit KI-Spuren, weniger Gesang im Majao-Muster (edit.applyMambo).
    if (hasSplit) for (const k of rest) labels[k] = segs[k].os < osThr ? "Majao" : "Derecho";
    else if (partial || rest.length === 1) {                                // einzelner Teil: nur das Güira-Muster entscheidet
      for (const k of rest) labels[k] = segs[k].os < 0.38 ? "Majao" : "Derecho";
    } else {                                                                  // Güira unauffällig: Rückfall auf Energie-Stufen
      const lv = rest.map(k => { const f = segs[k].f; return f[0] + 0.8 * f[1] + 0.8 * f[2] + 0.3 * f[3]; });
      const lo = percentile(lv, 40), hi = percentile(lv, 75), spread = Math.max(...lv) - Math.min(...lv);
      rest.forEach((k, i) => { labels[k] = spread < 0.15 ? "Derecho" : (lv[i] >= hi && lv[i] > lo) ? "Mambo" : lv[i] > lo ? "Majao" : "Derecho"; });
    }
  }
  // Mambo am Güira-Muster: deutlich mehr Schläge auf den Sechzehnteln als im übrigen Song (unabhängig von der Lautstärke)
  if (rest.length >= 2) { const m16 = median(rest.map(k => segs[k].s16)); for (const k of rest) if (labels[k] !== "Majao" && segs[k].b - segs[k].a >= 3 && segs[k].s16 >= 0.3 && segs[k].s16 >= m16 + 0.12 && segs[k].os <= 0.8) labels[k] = "Mambo"; }   // os > 0,8 (fast nur „und“): Raster dort versetzt, kein Mambo-Beleg   // mind. 3 Phrasen: ein kurzer Fill ist kein Mambo
  // Mit KI-Güira-Spur: Derecho/Majao Phrase für Phrase aus dem Güira-Muster (Anteil auf dem „und“: Derecho ~0,4, Majao ~0-0,15).
  // Abschnitte werden an jedem Wechsel geteilt (Stücke unter 2 Phrasen zählen zum Nachbarn); Intro/Outro/Break bleiben, wie sie sind.
  if (KI.some(Boolean)) {
    const out = [], outL = [];
    segs.forEach((g, k) => {
      const L = labels[k];
      if (!["Derecho", "Majao", "Mambo"].includes(L)) { out.push(g); outL.push(L); return; }
      const pr = []; for (let i = g.a; i < g.b; i++) pr.push(!KI[i] ? null : OS[i] < 0.22 ? "Majao" : "Derecho");
      for (let i = 0; i < pr.length; i++) if (pr[i] === null) pr[i] = pr[i - 1] ?? pr.find(x => x) ?? (L === "Majao" ? "Majao" : "Derecho");
      for (let i = 0; i < pr.length;) { let j = i + 1; while (j < pr.length && pr[j] === pr[i]) j++; if (j - i < 2 && (i > 0 || j < pr.length)) pr.fill(i > 0 ? pr[i - 1] : pr[j], i, j); i = j; }
      for (let i = 0; i < pr.length;) { let j = i + 1; while (j < pr.length && pr[j] === pr[i]) j++;
        out.push(mkSeg(g.a + i, g.a + j)); outL.push(L === "Mambo" ? (pr[i] === "Majao" ? "Majao" : "Mambo") : pr[i]); i = j; }
    });
    segs = out; labels.length = 0; labels.push(...outL);
  }
  const sections = segs.map((s, k) => {
    const b0 = ps[s.a], b1 = s.b < nPhr ? ps[s.b] : gEnd;
    return {
      label: labels[k], start_phrase: s.a, end_phrase: s.b, n_phrases: s.b - s.a, n_counts: b1 - b0,
      start_beat: b0, end_beat: Math.min(b1, nB), start_time: +bt[Math.min(b0, nB - 1)].toFixed(3),
      end_time: b1 < nB ? +bt[b1].toFixed(3) : +duration.toFixed(2),
      guira_off: +s.os.toFixed(2), guira_amt: +s.ga.toFixed(2), ...(s.ki ? { guira_ki: true } : {}), guira_16: +s.s16.toFixed(2), bass: +s.f[4].toFixed(2), energy: +s.f[0].toFixed(2), density: +s.f[2].toFixed(2), percussive: +s.f[1].toFixed(2),
    };
  });
  const events = detectEvents(ff, bt, ps, gEnd, iv);
  // Sicherheit: Ein klarer Puls (Tempo-Salienz) ist Voraussetzung; Count 1 zählt nur mit mehreren, übereinstimmenden Abschnittsgrenzen.
  const sal = clamp((salience - 1.15) / 0.6, 0, 1), phaseRel = peaks.length >= 3 ? clamp((phaseConf - 1 / PHRASE) / (0.5 - 1 / PHRASE), 0, 1) : 0;
  const conf = clamp(sal * (0.55 + 0.45 * phaseRel), 0, 1);
  const notes = [];
  if (partial) notes.push("Nur ein Ausschnitt (" + Math.round(duration) + " s) – für die komplette Struktur wird der ganze Song gebraucht.");
  if (conf < 0.5) notes.push("Geringe Konfidenz: Struktur bitte beim Hören gegenprüfen.");
  return { partial, events, duration: +duration.toFixed(2), bpm: +bpm.toFixed(1), beats: bt.map(t => +t.toFixed(3)), phase, anchors, lead_in_beats: phase, n_phrases: nPhr, sections, confidence: +conf.toFixed(2), notes };
}

// ---------- Browser: AudioBuffer -> 22050 Hz (Box-Filter), je Kanal bzw. gemischt zu Mono
export function channels22k(buf) {
  const n = buf.length, r = SR / buf.sampleRate, out = new Float32Array(Math.floor(n * r)), box = Math.max(1, Math.round(1 / r)), res = [];
  for (let c = 0; c < Math.min(2, buf.numberOfChannels); c++) {
    const d = buf.getChannelData(c), o = new Float32Array(out.length);
    for (let i = 0; i < o.length; i++) { const p = Math.floor(i / r); let t = 0, k = 0; for (let j = 0; j < box && p + j < n; j++) { t += d[p + j]; k++; } o[i] = t / k; }
    res.push(o);
  }
  return res;
}
export function toMono22k(buf) { const ch = channels22k(buf); return ch.length === 1 ? ch[0] : ch[0].map((v, i) => (v + ch[1][i]) / 2); }

// ---------- Streaming: ein Frame (N Samples ab `start`) -> Merkmale (für den Live-Modus)
export class FrameExtractor {
  constructor() {
    const { bank, centers } = melBank();
    this.bank = bank; this.centers = centers;
    this.hiStart = centers.findIndex(f => f > 2000); this.loEnd = centers.findIndex(f => f > 600);
    this.re = new Float64Array(N); this.im = new Float64Array(N); this.pw = new Float64Array(N / 2 + 1);
    this.db = new Float32Array(NMEL);
  }
  process(y, start) {
    const { re, im, pw, bank, centers, db } = this; let e = 0;
    for (let i = 0; i < N; i++) { const v = y[start + i] || 0; re[i] = v * win[i]; im[i] = 0; e += v * v; }
    fftPower(re, im, pw);
    let tot = 0, wc = 0, hi = 0, lo = 0;
    for (let m = 0; m < NMEL; m++) {
      let s = 0; const w = bank[m]; for (let k = 0; k <= N / 2; k++) if (w[k]) s += w[k] * pw[k];
      db[m] = 10 * Math.log10(s + 1e-8); tot += s; wc += s * centers[m]; if (m >= this.hiStart) hi += s; if (m < this.loEnd) lo += s;
    }
    return { rms: Math.sqrt(e / N), cent: wc / (tot + 1e-12), bright: hi / (tot + 1e-12), low: Math.sqrt(lo), db };
  }
}
