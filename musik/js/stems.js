// Instrumenten-Trennung OHNE KI: Harmonisch/Perkussiv-Trennung mit Medianfiltern (HPSS) + Mitte/Seite + Frequenzbereiche.
// Sechs Kanäle, die sich zum Original (Mono-Mix) wieder aufaddieren:
//   Bass (Tiefen, mittig) · Gesang (gehaltene Töne, mittig) · Gitarre (gehaltene/gezupfte Töne, seitlich)
//   Bongo (kurze Anschläge in den Mitten) · Güira (Anschläge/Rauschen in den Höhen) · Weitere (alles, was zu keinem davon passt)
// Es bleibt eine Näherung: Aus einem fertigen Mix lassen sich Instrumente so nicht vollständig herauslösen. Wie gut es gelingt,
// misst tests/stems.test.mjs am Testsong mit bekannten Einzelspuren.
import { fft } from "./fft.js";

export const CHANNELS = [
  { id: "bass", name: "Bass", color: "#5b8cff" }, { id: "gesang", name: "Gesang", color: "#ff6b9d" }, { id: "gitarre", name: "Gitarre", color: "#ffb347" },
  { id: "bongo", name: "Bongo", color: "#3ddc97" }, { id: "guira", name: "Güira", color: "#38d9e8" }, { id: "rest", name: "Weitere", color: "#a58cff" },
];
const N = 1024, HOP = 256, NB = N / 2 + 1, SPAN_T = 8, SPAN_F = 20, EPS = 1e-12;
const win = Float64Array.from({ length: N }, (_, i) => Math.sin(Math.PI * (i + 0.5) / N)), WSUM = N / (2 * HOP);   // Sinusfenster: Analyse x Synthese summiert sich bei 75 % Überlappung zu 2
const tick = () => new Promise(r => setTimeout(r, 0));
const sig = (x, mid, w) => 1 / (1 + Math.exp(-(x - mid) / w));                                  // weiche Schwelle 0..1
// Median eines kleinen Fensters (Einfügesortieren in einen Puffer)
function medianOf(buf, n) { for (let i = 1; i < n; i++) { const v = buf[i]; let j = i - 1; while (j >= 0 && buf[j] > v) { buf[j + 1] = buf[j]; j--; } buf[j + 1] = v; } return buf[n >> 1]; }

export async function separate(L, R, sr, onProgress = () => {}) {
  const n = L.length, T = Math.floor(n / HOP) + 4, f = k => k * sr / N;
  const low = new Float32Array(NB), lowmid = new Float32Array(NB), hi = new Float32Array(NB), mid = new Float32Array(NB);
  for (let k = 0; k < NB; k++) { const fk = Math.max(f(k), 1); low[k] = 1 / (1 + (fk / 125) ** 6); lowmid[k] = 1 / (1 + (fk / 330) ** 6) - low[k]; hi[k] = 1 / (1 + (3800 / fk) ** 6); mid[k] = Math.max(0, 1 - low[k] - lowmid[k] - hi[k]); }
  const re = new Float64Array(N), im = new Float64Array(N), re2 = new Float64Array(N), im2 = new Float64Array(N);
  const frame = (t, x, y, ore, oim) => { const s = (t - 3) * HOP; for (let i = 0; i < N; i++) { const j = s + i, v = j >= 0 && j < n ? (y ? (x[j] + y[j]) / 2 : x[j]) : 0; ore[i] = v * win[i]; oim[i] = 0; } fft(ore, oim, N); };

  // Durchgang 1: Betragsspektrum des Mono-Mix
  const mag = new Float32Array(T * NB);
  for (let t = 0; t < T; t++) {
    frame(t, L, R, re, im); for (let k = 0; k < NB; k++) mag[t * NB + k] = Math.hypot(re[k], im[k]);
    if (t % 256 === 0) { onProgress(0.1 * t / T); await tick(); }
  }
  // Durchgang 2: Median über die Zeit je Frequenz = gehaltene Töne (harmonisch)
  const He = new Float32Array(T * NB), buf = new Float32Array(2 * Math.max(SPAN_T, SPAN_F) + 1);
  for (let k = 0; k < NB; k++) {
    for (let t = 0; t < T; t++) { let c = 0; for (let d = -SPAN_T; d <= SPAN_T; d++) { const u = t + d; if (u >= 0 && u < T) buf[c++] = mag[u * NB + k]; } He[t * NB + k] = medianOf(buf, c); }
    if (k % 32 === 0) { onProgress(0.1 + 0.3 * k / NB); await tick(); }
  }

  // Durchgang 3: Masken je Zeit-Frequenz-Punkt, 5 Kanäle zurückrechnen ("Weitere" = Mix minus Summe)
  const ids = ["bass", "gesang", "gitarre", "bongo", "guira"], out = Object.fromEntries(CHANNELS.map(c => [c.id, new Float32Array(n)]));
  const mre = new Float64Array(NB), mim = new Float64Array(NB), cen = new Float32Array(NB), pm = new Float32Array(NB), M = Object.fromEntries(ids.map(id => [id, new Float32Array(NB)]));
  for (let t = 0; t < T; t++) {
    frame(t, L, null, re, im); frame(t, R, null, re2, im2);                    // L und R einzeln: nur für die Mitten-Maske
    for (let k = 0; k < NB; k++) {
      const a = Math.hypot(re[k], im[k]), b = Math.hypot(re2[k], im2[k]), c = 2 * a * b / (a * a + b * b + EPS);   // 1 = genau in der Mitte, kleiner = seitlich
      cen[k] = sig(c, 0.93, 0.025); mre[k] = (re[k] + re2[k]) / 2; mim[k] = (im[k] + im2[k]) / 2;
    }
    for (let k = 0; k < NB; k++) {                                              // Median über die Frequenz = breite, kurze Anschläge (perkussiv)
      let c = 0; for (let d = -SPAN_F; d <= SPAN_F; d++) { const u = k + d; if (u >= 0 && u < NB) buf[c++] = mag[t * NB + u]; }
      const pe = medianOf(buf, c), he = He[t * NB + k], p2 = pe * pe, h2 = he * he;
      pm[k] = p2 * p2 / (p2 * p2 + h2 * h2 + EPS);                              // scharfe Wiener-Maske: 1 = Anschlag, 0 = gehaltener Ton
    }
    for (let k = 0; k < NB; k++) {
      const p = pm[k], h = 1 - p, c = cen[k];
      M.bass[k] = low[k] + lowmid[k] * c * h;                                   // Tiefen; darüber nur mittig + gehalten (Bass-Obertöne)
      M.guira[k] = hi[k] * p;
      M.bongo[k] = (mid[k] + lowmid[k]) * p;                                    // kurze Anschläge in den Mitten - egal ob mittig oder seitlich gemischt
      M.gesang[k] = mid[k] * h * c;                                             // gehaltene Töne in der Mitte
      M.gitarre[k] = (mid[k] + lowmid[k] + hi[k]) * h * (1 - c);                // gehaltene/ausklingende Töne an den Seiten
    }
    for (const id of ids) {
      const m = M[id];
      for (let k = 0; k < NB; k++) { re[k] = mre[k] * m[k]; im[k] = mim[k] * m[k]; }
      for (let k = 1; k < N / 2; k++) { re[N - k] = re[k]; im[N - k] = -im[k]; }  // Hermitesche Ergänzung -> reelles Signal
      im[0] = 0; im[N / 2] = 0; fft(re, im, N, true);
      const o = out[id], s = (t - 3) * HOP; for (let i = 0; i < N; i++) { const j = s + i; if (j >= 0 && j < n) o[j] += re[i] * win[i] / WSUM; }
    }
    if (t % 64 === 0) { onProgress(0.4 + 0.6 * t / T); await tick(); }
  }
  const rest = out.rest; for (let j = 0; j < n; j++) rest[j] = (L[j] + R[j]) / 2 - out.bass[j] - out.gesang[j] - out.gitarre[j] - out.bongo[j] - out.guira[j];
  onProgress(1); return out;
}
