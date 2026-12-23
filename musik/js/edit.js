// Korrekturen am Analyseergebnis (reine Funktionen, ohne Browser): Count 1, Tempo, Abschnitte, Rhythmus/Songteil, Marker.
// Zählraster: S.phase = erste 1 des Songs; S.anchors = Beats, an denen die Zählung neu mit 1 beginnt (z. B. nach einem halben Takt
// oder einer Pause). Dazwischen dauert jede Phrase 8 Counts; vor einem Anker darf eine Phrase kürzer sein.
// Abschnitte beginnen immer auf einem Phrasenanfang, Takt = 4 Counts.
export const PHRASE = 8, TAKT = 4;
const mod = (a, m) => ((a % m) + m) % m;
import { TYPES, RHYTHMS, rhythmOf } from "./structure.js";

// Phrasenanfänge (Beat-Indizes) aus phase + anchors. end = Ende der letzten vollständigen Phrase.
export function grid(S) {
  const n = S.beats.length, first = mod(S.phase, PHRASE), anchors = [...new Set(S.anchors || [])].filter(a => a > first && a < n).sort((a, b) => a - b);
  const starts = [], takt0 = []; let b = first, ai = 0, tk = 0;
  while (b < n) {
    while (ai < anchors.length && anchors[ai] <= b) ai++;
    const nx = ai < anchors.length && anchors[ai] < b + PHRASE ? anchors[ai] : b + PHRASE;
    if (nx > n) break;
    starts.push(b); takt0.push(tk); tk += Math.ceil((nx - b) / TAKT); b = nx;
  }
  return { first, starts, takt0, end: b };
}
const idxOf = (starts, k) => { let lo = 0, hi = starts.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; starts[m] <= k ? lo = m : hi = m - 1; } return lo; };

// Position (Takt / Phrase / Count) zu einem Beat-Index. Takt und Phrase zählen ab 1; vor der ersten 1 ist es der Auftakt.
export function posOfBeat(S, k, g = grid(S)) {
  if (!g.starts.length || k < g.first) { const r = k - g.first; return { beat: k, pre: true, takt: Math.floor(r / TAKT) + 1, phrase: Math.floor(r / PHRASE) + 1, count: mod(r, PHRASE) + 1, start: g.first + PHRASE * Math.floor(r / PHRASE), len: PHRASE }; }
  const p = idxOf(g.starts, k), s = g.starts[p], r = k - s, len = (g.starts[p + 1] ?? g.end) - s;
  return { beat: k, pre: false, takt: g.takt0[p] + Math.floor(r / TAKT) + 1, phrase: p + 1 + (p === g.starts.length - 1 ? Math.floor(r / PHRASE) : 0), count: mod(r, PHRASE) + 1, start: s + (p === g.starts.length - 1 ? PHRASE * Math.floor(r / PHRASE) : 0), len };
}
export function beatAt(S, t) {
  const B = S.beats; let lo = 0, hi = B.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; B[m] <= t ? lo = m : hi = m - 1; }
  return lo;
}
// Nächstgelegener Beat (für "Hier ist die 1": man tippt eher knapp neben als genau auf den Schlag)
export function nearestBeat(S, t) { const k = beatAt(S, t), B = S.beats; return k + 1 < B.length && B[k + 1] - t < t - B[k] ? k + 1 : k; }
export const fmtPos = p => p.pre ? "Auftakt" : `Takt ${p.takt} · Count ${p.count}`;

// Leitet alle abhängigen Felder neu ab: rastert Abschnittsanfänge auf Phrasen, sortiert, entfernt Doppelte, erneuert Zeiten und Events.
export function recompute(S) {
  const B = S.beats, n = B.length;
  S.phase = mod(S.phase, PHRASE);
  let g = grid(S);
  S.anchors = (S.anchors || []).filter(a => g.starts.includes(a) && g.starts[g.starts.indexOf(a) - 1] !== a - PHRASE);   // nur Anker behalten, die das Raster wirklich ändern
  g = grid(S);
  const st = g.starts, snap = b => { if (!st.length) return g.first; const p = idxOf(st, b), nx = st[p + 1] ?? g.end; return b - st[p] <= nx - b || p === st.length - 1 ? st[p] : nx >= g.end ? st[p] : nx; };
  const secs = S.sections.map(s => ({ ...s, start_beat: snap(s.start_beat) })).sort((a, b) => a.start_beat - b.start_beat);
  const out = [];
  for (const s of secs) if (!out.length || s.start_beat > out.at(-1).start_beat) out.push(s);
  if (out.length) out[0].start_beat = g.first;
  out.forEach((s, i) => {
    s.end_beat = i + 1 < out.length ? out[i + 1].start_beat : g.end;
    s.start_phrase = st.indexOf(s.start_beat); s.end_phrase = s.end_beat >= g.end ? st.length : st.indexOf(s.end_beat);
    s.n_phrases = s.end_phrase - s.start_phrase; s.n_counts = s.end_beat - s.start_beat;
    s.start_time = +B[Math.min(s.start_beat, n - 1)].toFixed(3);
    s.end_time = s.end_beat < n ? +B[s.end_beat].toFixed(3) : +S.duration.toFixed(2);
  });
  S.sections = out; S.n_phrases = st.length; S.lead_in_beats = S.phase;
  S.events = (S.events || []).filter(e => e.beat >= 0 && e.beat < n).sort((a, b) => a.beat - b.beat).map(e => {
    const p = posOfBeat(S, e.beat, g); return { ...e, time: +B[e.beat].toFixed(3), phrase: p.phrase - 1, count: p.count };
  });
  S.manual = true;
  return S;
}

// "Hier ist die 1". all = true: die ganze Zählung des Songs rückt so, dass hier eine 1 liegt. Sonst gilt die neue 1 erst ab dieser
// Stelle; was davor liegt, bleibt unverändert (die Phrase davor wird notfalls kürzer).
export function setCountOne(S, beat, all = false) {
  const g = grid(S);
  if (all) return shiftCountOne(S, mod(beat - posOfBeat(S, beat, g).start, PHRASE));
  if (beat < g.first + PHRASE) S.phase = mod(beat, PHRASE);
  else { S.anchors = (S.anchors || []).filter(a => Math.abs(a - beat) >= PHRASE); S.anchors.push(beat); }
  return recompute(S);
}
// Die 1 um d Counts verschieben: für den ganzen Song oder (from = aktueller Beat) nur ab der Phrase, in der man gerade ist.
export function shiftCountOne(S, d, from = null) {
  if (from == null) { S.phase += d; S.anchors = (S.anchors || []).map(a => a + d); return recompute(S); }
  return setCountOne(S, posOfBeat(S, from).start + d);
}

// Tempo verdoppeln (jeder Beat wird zu zwei) oder halbieren (jeder zweite Beat entfällt). Raster und Abschnitte werden angepasst.
export function scaleTempo(S, factor) {
  const B = S.beats;
  if (factor === 2) {
    const nb = []; B.forEach((t, i) => { nb.push(t); nb.push(t + ((B[i + 1] ?? t + (t - B[i - 1] || 0.5)) - t) / 2); });
    S.beats = nb.map(t => +t.toFixed(3)); S.bpm = +(S.bpm * 2).toFixed(1); S.phase *= 2; S.anchors = (S.anchors || []).map(a => a * 2);
    S.sections.forEach(s => { s.start_beat *= 2; }); S.events.forEach(e => { e.beat *= 2; });
  } else if (factor === 0.5) {
    S.beats = B.filter((_, i) => i % 2 === 0); S.bpm = +(S.bpm / 2).toFixed(1); S.phase = Math.round(S.phase / 2); S.anchors = (S.anchors || []).map(a => Math.round(a / 2));
    S.sections.forEach(s => { s.start_beat = Math.round(s.start_beat / 2); });
    const seen = new Set(); S.events = S.events.map(e => ({ ...e, beat: Math.round(e.beat / 2) })).filter(e => !seen.has(e.beat) && seen.add(e.beat));
  } else throw new Error("Faktor 2 oder 0.5");
  return recompute(S);
}

export const setType = (S, i, type) => { if (!TYPES.includes(type)) throw new Error("Unbekannter Songteil"); S.sections[i].type = type; S.manual = true; return S; };
export const setRhythm = (S, i, r) => { if (!RHYTHMS.includes(r)) throw new Error("Unbekannter Rhythmus"); S.sections[i].rhythm = r; S.manual = true; return S; };
export const setSectionStart = (S, i, beat) => { S.sections[i].start_beat = beat; return recompute(S); };
// Neuer Abschnitt ab der Phrase bei `beat`: übernimmt Rhythmus und Songteil des Abschnitts, in dem er liegt, außer es wird etwas angegeben.
export function splitAt(S, beat, { rhythm, type } = {}) {
  const cur = S.sections[sectionIndexAt(S, beat)] || S.sections.at(-1) || {};
  S.sections.push({ label: cur.label, guira_off: cur.guira_off, energy: cur.energy, rhythm: rhythm || cur.rhythm || rhythmOf(cur), type: type || cur.type || "Verse", start_beat: beat });
  return recompute(S);
}
export function mergePrev(S, i) { if (i > 0) S.sections.splice(i, 1); return recompute(S); }
export function addEvent(S, beat, kind) { S.events = S.events.filter(e => e.beat !== beat); S.events.push({ beat, kind, strength: 0, manual: true }); return recompute(S); }
export function removeEvent(S, idx) { S.events.splice(idx, 1); return recompute(S); }

// Navigation: Beginn der Phrase / der nächsten Phrase / des Teils zu einem Beat
export const phraseStartBeat = (S, k) => posOfBeat(S, k).start;
export const nextPhraseBeat = (S, k) => { const p = posOfBeat(S, k); return p.start + p.len; };
export const sectionIndexAt = (S, k) => S.sections.findIndex(s => k >= s.start_beat && k < s.end_beat);

// Mit KI-Spuren ist bekannt, wo gesungen wird (S.vocal: je Sekunde "1"/"0"). Damit werden die Teile geschärft:
// Abschnitte werden dort geteilt, wo der Gesang für mindestens 2 Phrasen ein- oder aussetzt; Teile ohne Gesang sind am Anfang
// Intro, am Ende Outro und mitten im Song Mambo (instrumental, die Gitarre führt). Songteile mit Gesang werden neu abgeleitet.
// Mambo im Majao-Muster: Der instrumentale Höhepunkt hat das Güira-Muster des Majao, aber deutlich weniger Gesang. Mit dem Gesangspegel
// aus der KI-Spur (lv: je Sekunde 0-9a-z) werden Majao-Phrasen mit unter 78 % des üblichen Majao-Gesangs (mind. 2 Phrasen am Stück) zu Mambo.
export function applyMambo(S, lv) {
  if (typeof lv !== "string" || !lv.length) return S;
  const g = grid(S), B = S.beats, n = g.starts.length, L = c => parseInt(c, 36) / 35 || 0;
  const lvl = g.starts.map((s0, p) => { const a = Math.floor(B[s0]), b = Math.max(a + 1, Math.floor(B[Math.min(g.starts[p + 1] ?? g.end, B.length - 1)])); let t = 0, c = 0; for (let i = a; i < b && i < lv.length; i++) { t += L(lv[i]); c++; } return c ? t / c : 0; });
  const secOf = p => S.sections.findIndex(s => p >= s.start_phrase && p < s.end_phrase), maj = [];
  for (let p = 0; p < n; p++) if (S.sections[secOf(p)]?.rhythm === "Majao") maj.push(lvl[p]);
  if (maj.length < 4) return S;
  const med = [...maj].sort((x, y) => x - y)[maj.length >> 1]; if (med <= 0.05) return S;
  const out = [], manual = S.manual;
  for (const s of S.sections) {
    if (s.rhythm !== "Majao") { out.push(s); continue; }
    const low = []; for (let p = s.start_phrase; p < s.end_phrase; p++) low.push(lvl[p] < 0.78 * med);
    for (let i = 0; i < low.length;) { let j = i + 1; while (j < low.length && low[j] === low[i]) j++; if (low[i] && j - i < 2) low.fill(false, i, j); i = j; }
    for (let i = 0; i < low.length;) { let j = i + 1; while (j < low.length && low[j] === low[i]) j++;
      out.push(low[i] ? { ...s, start_beat: g.starts[s.start_phrase + i], rhythm: "Mambo", label: "Mambo", type: "Instrumental" } : { ...s, start_beat: g.starts[s.start_phrase + i] }); i = j; }
  }
  S.sections = out; recompute(S); S.manual = manual;
  return S;
}

export function applyVocal(S) {
  if (!S.vocal) return S;
  const g = grid(S), B = S.beats, n = g.starts.length, sung = [];
  for (let p = 0; p < n; p++) { const a = Math.floor(B[g.starts[p]]), b = Math.max(a + 1, Math.floor(B[Math.min((g.starts[p + 1] ?? g.end), B.length - 1)])); let c = 0; for (let i = a; i < b; i++) c += S.vocal[i] === "1"; sung.push(c / (b - a) >= 0.4); }
  for (let p = 1; p < n - 1; p++) if (sung[p - 1] === sung[p + 1]) sung[p] = sung[p - 1];        // einzelne Ausreißer glätten
  const out = [], manual = S.manual;
  S.sections.forEach((s, si) => {
    let a = s.start_phrase; const end = s.end_phrase, keep = s.rhythm === "Frei" && s.label === "Break", v = sung.slice(0, end);
    for (let i = a; i < end;) { let j = i + 1; while (j < end && v[j] === v[i]) j++;              // Stücke unter 2 Phrasen dem Nachbarn zuschlagen
      if (j - i < 2 && (i > a || j < end)) v.fill(i > a ? v[i - 1] : v[j], i, j); i = j; }
    while (a < end) {
      let b = a + 1; while (b < end && (keep || v[b] === v[a])) b++;
      const voc = keep ? null : v[a], x = { ...s, start_beat: g.starts[a] };
      // alles ohne Gesang vor dem ersten Einsatz gehört zum Intro
      if (voc === false) { const first = si === 0 && a === s.start_phrase, last = si === S.sections.length - 1 && b === end;
        if (first || out.every(o => o.type === "Intro")) x.type = "Intro"; else if (last) x.type = "Outro"; else { x.type = "Instrumental"; x.rhythm = "Mambo"; x.label = "Mambo"; } }
      else if (voc === true) { if ((x.type === "Intro" && out.length) || x.type === "Instrumental" || x.type === "Outro") delete x.type; if (x.rhythm === "Mambo" || x.rhythm === "Frei") { x.rhythm = x.guira_off != null && x.guira_off < 0.3 ? "Majao" : "Derecho"; x.label = x.rhythm; } }
      out.push(x); a = b;
    }
  });
  S.sections = out; recompute(S); S.manual = manual;
  return S;
}
