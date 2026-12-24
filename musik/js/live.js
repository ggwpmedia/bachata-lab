// Live mitschneiden: Mikrofon -> Merkmale (gleiche Pipeline wie bei Dateien) -> alle paar Sekunden komplette Neu-Analyse
// des bisher Gehörten. Nach dem Song liegt die ganze Struktur vor und kann gespeichert werden.
import { FrameExtractor, LowBandStream, analyzeFeatures, SR, HOP, N, NMEL } from "./analyzer.js";

export class Live {
  constructor() { this.fx = new FrameExtractor(); this.reset(); }
  reset() {
    this.pend = new Float32Array(N * 8); this.plen = 0; this.fed = 0;
    this.on = []; this.low = []; this.rms = []; this.br = []; this.ce = []; this.dbs = []; this.prevDb = null; this.prevLow = 0;
    this.result = null; this.lastRun = 0; this.level = 0; this.lowS = new LowBandStream();   // Tiefen für die Bass-Erkennung der 1
  }
  get time() { return this.fed / SR; }
  feed(x) {
    if (this.plen + x.length > this.pend.length) { const n = new Float32Array((this.plen + x.length) * 2); n.set(this.pend.subarray(0, this.plen)); this.pend = n; }
    this.pend.set(x, this.plen); this.plen += x.length; this.fed += x.length; this.lowS.feed(x);
    let pos = 0;
    while (this.plen - pos >= N) { this._frame(pos); pos += HOP; }
    this.pend.copyWithin(0, pos, this.plen); this.plen -= pos;
    if (this.time - this.lastRun >= 4 && this.time >= 12) { this.lastRun = this.time; this.analyzeNow(); }
  }
  _frame(pos) {
    const f = this.fx.process(this.pend, pos); let flux = 0;
    if (this.prevDb) for (let m = 0; m < NMEL; m++) flux += Math.max(0, f.db[m] - this.prevDb[m]);
    this.prevDb = Float32Array.from(f.db); this.dbs.push(this.prevDb);
    this.on.push(flux / NMEL); this.low.push(Math.max(0, f.low - this.prevLow)); this.prevLow = f.low;
    this.rms.push(f.rms); this.br.push(f.bright); this.ce.push(f.cent); this.level = 0.9 * this.level + 0.1 * f.rms;
  }
  analyzeNow() {
    const T = this.rms.length, db = new Float32Array(T * NMEL); this.dbs.forEach((d, i) => db.set(d, i * NMEL));
    try { this.result = analyzeFeatures({ T, db, rms: Float64Array.from(this.rms), cent: Float64Array.from(this.ce), bright: Float64Array.from(this.br), onset: Float64Array.from(this.on), lowEnv: Float64Array.from(this.low), low: this.lowS.low }, T * HOP / SR); }
    catch (e) { /* noch zu wenig Material */ }
    return this.result;
  }
  // Zustand für Zeitpunkt t (Sekunden seit Start) aus der letzten Analyse
  at(t) {
    const r = this.result; if (!r) return null;
    const B = r.beats; let lo = 0, hi = B.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; B[m] <= t ? lo = m : hi = m - 1; }
    const iv = B.length > 1 ? (B.at(-1) - B[0]) / (B.length - 1) : 0.5, k = lo + Math.floor((t - B[lo]) / iv);   // über das Ende hinaus fortschreiben
    const sec = r.sections.find(s => k >= s.start_beat && k < s.end_beat) || r.sections.at(-1);
    return { bpm: r.bpm, beat: k, count: ((k - r.phase) % 8 + 8) % 8 + 1, label: sec?.label, result: r };
  }
}
