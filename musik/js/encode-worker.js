// MP3-Umwandlung im Hintergrund-Thread (aufgerufen von encode.js). Encoder: lamejs, siehe vendor/LICENSE-lamejs.txt.
import { Mp3Encoder } from "./vendor/lamejs.js";
const DELAY = 1105;   // so viele Samples schiebt der Encoder den Ton nach hinten: am Anfang weglassen, damit Counts und Ton übereinanderliegen (gemessen in tests/encode.test.mjs)

export function createEncoder(channels, rate, kbps) {
  const enc = new Mp3Encoder(channels, rate, kbps); let skip = DELAY;
  return {
    add(l, r) { const n = Math.min(skip, l.length); skip -= n; if (n) { l = l.subarray(n); r = r?.subarray(n); } return l.length ? enc.encodeBuffer(l, r) : new Uint8Array(0); },
    end() { const pad = new Int16Array(DELAY); return [enc.encodeBuffer(pad, channels > 1 ? pad : undefined), enc.flush()]; },   // das weggelassene Stück hinten wieder auffüllen, sonst fehlt das Ende
  };
}
if (typeof WorkerGlobalScope !== "undefined") {
  let enc, parts;
  self.onmessage = ({ data: d }) => {
    try {
      if (d.start) { enc = createEncoder(d.channels, d.rate, d.kbps); parts = []; } else if (d.end) parts.push(...enc.end()); else parts.push(enc.add(d.l, d.r).slice());
      self.postMessage(d.end ? { blob: new Blob(parts, { type: "audio/mpeg" }) } : {});
    } catch (e) { self.postMessage({ err: e.message || "Umwandlung fehlgeschlagen" }); }
  };
}
