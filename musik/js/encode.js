// Macht aus einer Tondatei eine, die alle Geräte abspielen und die in den Song-Speicher passt. MP3 und AAC bleiben unverändert; WAV, FLAC,
// Videos, Opus-Aufnahmen aus Chrome (für ältere iPhones nicht lesbar) und sehr große Dateien werden einmalig in MP3 umgewandelt.
const BIG = 12 * 1048576, FIT = 28 * 1048576, STEP = 1152 * 64;
const head = async (blob, n) => String.fromCharCode(...new Uint8Array(await blob.slice(0, n).arrayBuffer()));

// Dateityp aus den ersten Bytes: Handys melden ihn oft leer oder ungenau, der Speicher nimmt aber nur Audio an.
const KINDS = [[/^ID3|^\xff[\xe2\xe3\xf2\xf3\xfa\xfb]/, "audio/mpeg", "mp3"], [/^....ftyp/s, "audio/mp4", "m4a"], [/^RIFF....WAVE/s, "audio/wav", "wav"], [/^OggS/, "audio/ogg", "ogg"], [/^fLaC/, "audio/flac", "flac"],
  [/^\x1aE\xdf\xa3/, "audio/webm", "webm"], [/^FORM....AIF/s, "audio/aiff", "aif"], [/^\xff[\xf0\xf1\xf8\xf9]/, "audio/aac", "aac"]];
export async function audioKind(blob) {
  const h = await head(blob, 16), k = KINDS.find(([re]) => re.test(h));
  return k ? { type: k[1], ext: k[2] } : { type: /^audio\/[\w.+-]+/.exec(blob.type)?.[0] || "audio/mpeg", ext: "audio" };
}
export const needsMp3 = async blob => { const { type } = await audioKind(blob); return !["audio/mpeg", "audio/mp4"].includes(type) || blob.size > BIG || /^video\//.test(blob.type) || (type === "audio/mp4" && /Opus/.test(await head(blob, 4096))); };

export async function portable(blob, onProgress = () => {}) {
  if (!await needsMp3(blob)) return blob;
  const ctx = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(2, 1, 44100), ab = await blob.arrayBuffer();
  const buf = await new Promise((res, rej) => { const p = ctx.decodeAudioData(ab, res, rej); p?.catch?.(rej); }), ch = Math.min(2, buf.numberOfChannels);
  const kbps = (ch > 1 ? [160, 128, 96, 64, 48] : [96, 64, 48]).find(k => k * 125 * buf.duration <= FIT) || 48, pcm = [...Array(ch)].map((_, c) => buf.getChannelData(c));
  const w = new Worker(new URL("./encode-worker.js", import.meta.url), { type: "module" });
  const ask = (msg, move = []) => new Promise((res, rej) => { w.onmessage = e => e.data.err ? rej(new Error(e.data.err)) : res(e.data); w.onerror = () => rej(new Error("Umwandlung nicht möglich")); w.postMessage(msg, move); });
  try {
    await ask({ start: true, channels: ch, rate: buf.sampleRate, kbps });
    for (let i = 0; i < buf.length; i += STEP) {
      const [l, r] = pcm.map(x => { const part = x.subarray(i, i + STEP), o = new Int16Array(part.length); for (let k = 0; k < o.length; k++) o[k] = Math.max(-1, Math.min(1, part[k])) * 32767; return o; });
      await ask({ l, r }, r ? [l.buffer, r.buffer] : [l.buffer]); onProgress(Math.min(1, (i + STEP) / buf.length));
    }
    return (await ask({ end: true })).blob;
  } finally { w.terminate(); }
}
