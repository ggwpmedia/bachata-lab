// Gemeinsame FFT (radix-2, in place) für Analyse und Instrumenten-Trennung. n = Zweierpotenz.
const tables = new Map();
function table(n) {
  let t = tables.get(n); if (t) return t;
  const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2), rev = new Uint32Array(n), bits = Math.log2(n);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(-2 * Math.PI * i / n); sin[i] = Math.sin(-2 * Math.PI * i / n); }
  for (let i = 0; i < n; i++) { let r = 0; for (let k = 0; k < bits; k++) if (i >> k & 1) r |= 1 << (bits - 1 - k); rev[i] = r; }
  tables.set(n, t = { cos, sin, rev }); return t;
}
export function fft(re, im, n, inverse = false) {
  const { cos, sin, rev } = table(n), sg = inverse ? -1 : 1;
  for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1, step = n / size;
    for (let s = 0; s < n; s += size) for (let k = 0; k < half; k++) {
      const c = cos[k * step], sn = sg * sin[k * step], a = s + k, b = a + half;
      const tr = re[b] * c - im[b] * sn, ti = re[b] * sn + im[b] * c;
      re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}
