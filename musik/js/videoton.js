// Holt aus einem Handyvideo (MP4/MOV) nur die Tonspur. Das ganze Video in den Speicher zu laden bringt Handys schnell zum Absturz, und nicht
// jeder Browser liest den Ton aus einem Video; hier werden nur das Inhaltsverzeichnis ("moov") und die Tonstücke gelesen.
// Ergebnis: AAC mit ADTS-Köpfen, das spielt überall. null = keine AAC-Spur gefunden, dann versucht es der Browser mit der ganzen Datei.
const RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
const view = async (blob, a, b) => new DataView(await blob.slice(a, b).arrayBuffer());
const tag = (v, o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
const u64 = (v, o) => v.getUint32(o) * 2 ** 32 + v.getUint32(o + 4);
const sizeOf = (v, o, rest) => { const n = v.getUint32(o); return n === 1 ? u64(v, o + 8) : n || rest; };   // 1 = lange Größenangabe, 0 = bis zum Ende

function* boxes(v, { from, to }) {
  for (let a = from; a + 8 <= to;) { const n = sizeOf(v, a, to - a); if (n < 8) return; yield { type: tag(v, a + 4), from: a + (v.getUint32(a) === 1 ? 16 : 8), to: Math.min(to, a + n) }; a += n; }
}
const find = (v, box, ...path) => { for (const t of path) { let hit = null; for (const b of boxes(v, box)) if (b.type === t) { hit = b; break; } if (!hit) return null; box = hit; } return box; };

// Einstellungen des AAC-Stroms aus dem "esds"-Kasten: {profile, rate (Index), channels}
function aacConfig(v, { from, to }) {
  let p = from; while (p + 4 < to && tag(v, p) !== "esds") p++; if (p + 4 >= to) return null; p += 8;
  const enter = want => { if (v.getUint8(p++) !== want) return false; while (v.getUint8(p++) & 0x80); return true; };   // Kennung und Länge überlesen
  if (!enter(3)) return null; const flags = v.getUint8(p + 2); p += 3 + (flags & 0x80 ? 2 : 0) + (flags & 0x40 ? 1 + v.getUint8(p + (flags & 0x80 ? 2 : 0)) : 0) + (flags & 0x20 ? 2 : 0);
  if (!enter(4) || ![0x40, 0x66, 0x67, 0x68].includes(v.getUint8(p))) return null; p += 13; if (!enter(5)) return null;
  let bit = 0; const bits = n => { let x = 0; while (n--) { x = x * 2 + (v.getUint8(p + (bit >> 3)) >> (7 - bit % 8) & 1); bit++; } return x; }, rate = () => { const i = bits(4); return i === 15 ? RATES.indexOf(bits(24)) : i; };
  let type = bits(5); const r = rate(), channels = bits(4); if (type === 5 || type === 29) { rate(); type = bits(5); }   // HE-AAC: dahinter steht der eigentliche Typ
  return type >= 1 && type <= 4 && r >= 0 && r < 13 && channels ? { profile: type - 1, rate: r, channels } : null;
}

export const isVideo = f => /^video\//.test(f.type) || /\.(mp4|m4v|mov)$/i.test(f.name || "");
export async function soundTrack(file) {
  let v = null;
  for (let at = 0; at + 8 <= file.size;) { const h = await view(file, at, at + 16), n = h.byteLength < 16 ? 0 : sizeOf(h, 0, file.size - at); if (n < 8) break; if (tag(h, 4) === "moov") { v = await view(file, at, at + n); break; } at += n; }
  const moov = v && find(v, { from: 0, to: v.byteLength }, "moov"); if (!moov) return null;
  for (const trak of boxes(v, moov)) {
    const hdlr = trak.type === "trak" && find(v, trak, "mdia", "hdlr"), stbl = hdlr && tag(v, hdlr.from + 8) === "soun" && find(v, trak, "mdia", "minf", "stbl"); if (!stbl) continue;
    const [stsd, stsz, stsc, stco, co64] = ["stsd", "stsz", "stsc", "stco", "co64"].map(t => find(v, stbl, t)), co = stco || co64; if (!stsd || !stsz || !stsc || !co) continue;
    const cfg = tag(v, stsd.from + 12) === "mp4a" && aacConfig(v, stsd), count = v.getUint32(stsz.from + 8), same = v.getUint32(stsz.from + 4); if (!cfg || !count) continue;
    const size = i => same || v.getUint32(stsz.from + 12 + 4 * i), chunks = v.getUint32(co.from + 4), runs = v.getUint32(stsc.from + 4), out = new Uint8Array(Array.from({ length: count }, (_, i) => size(i) + 7).reduce((a, b) => a + b, 0));
    // Tonstücke liegen zwischen den Bildern verstreut: je Stück Anfang und Länge bestimmen, dann gruppenweise lesen
    const parts = []; for (let c = 0, r = 0, i = 0; c < chunks && i < count; c++) {
      while (r + 1 < runs && v.getUint32(stsc.from + 8 + 12 * (r + 1)) <= c + 1) r++;
      const n = Math.min(count - i, v.getUint32(stsc.from + 12 + 12 * r)), from = stco ? v.getUint32(co.from + 8 + 4 * c) : u64(v, co.from + 8 + 8 * c); let len = 0; for (let k = 0; k < n; k++) len += size(i + k); parts.push({ from, len, i, n }); i += n;
    }
    let o = 0;
    for (let g = 0; g < parts.length; g += 16) for (const [k, buf] of (await Promise.all(parts.slice(g, g + 16).map(p => file.slice(p.from, p.from + p.len).arrayBuffer()))).entries()) {
      const { i, n, len } = parts[g + k]; if (buf.byteLength < len) return null; let q = 0;
      for (let s = i; s < i + n; s++) { const z = size(s), l = z + 7; out.set([255, 0xf1, cfg.profile << 6 | cfg.rate << 2 | cfg.channels >> 2, (cfg.channels & 3) << 6 | l >> 11, l >> 3 & 255, (l & 7) << 5 | 31, 0xfc], o); out.set(new Uint8Array(buf, q, z), o + 7); o += l; q += z; }
    }
    return new File([out.subarray(0, o)], (file.name || "Video").replace(/\.[^.]+$/, "") + ".aac", { type: "audio/aac" });
  }
  return null;
}
