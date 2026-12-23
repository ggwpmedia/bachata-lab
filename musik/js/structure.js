// Zwei getrennte Ebenen je Abschnitt:
//   rhythm = der Bachata-Rhythmus: Derecho | Majao | Mambo (oder "Frei" = ohne festen Rhythmus, z. B. ruhiges Intro, Pause, Ausklang)
//   type   = der Songteil: Intro, Verse, Pre-Chorus, Chorus, Bridge, Instrumental, Break, Outro
// Die Analyse liefert pro Abschnitt ein Roh-Label (Intro/Derecho/Majao/Mambo/Break/Outro) samt Güira-Werten; daraus wird hier abgeleitet.
// Der Rhythmus wird gehört (Güira-Muster, Energie); der Songteil ist eine Schätzung aus der Abfolge und vom Nutzer per Tipp korrigierbar.
export const RHYTHMS = ["Derecho", "Majao", "Mambo", "Frei"];
export const TYPES = ["Intro", "Verse", "Pre-Chorus", "Chorus", "Bridge", "Instrumental", "Break", "Outro"];
// Hinweise des KI-Programms -> Optionen für analyze() (Ältere Songs haben noch phase/bar/guira je Schlag, neuere Zeiten und Hüllkurven.)
export const hintOpts = (h, skip = {}) => {
  if (!h) return null; const o = {};
  for (const k of ["one_t", "bar_t", "phase", "bar", "genv", "guira"]) if (h[k] !== undefined && !skip[k]) o[k] = h[k];
  if (o.one_t !== undefined || o.bar_t !== undefined) { delete o.phase; delete o.bar; }
  if (o.genv) delete o.guira;
  return Object.keys(o).length ? o : null;
};
export const RHYTHM_COLORS = { Derecho: "var(--Derecho)", Majao: "var(--Majao)", Mambo: "var(--Mambo)", Frei: "var(--Frei)" };

// Rhythmus aus dem Roh-Label; Intro/Outro mit hörbarer Güira bekommen ihren Rhythmus aus dem Güira-Muster, sonst "Frei".
export function rhythmOf(s) {
  if (["Derecho", "Majao", "Mambo"].includes(s.label)) return s.label;
  // guira_ki: Die KI-Güira-Spur zeigt in den meisten Schlägen eine Güira - dann hat auch das Intro/Outro schon einen Rhythmus
  if ((s.label === "Intro" || s.label === "Outro") && (s.guira_ki || s.guira_amt >= 0.6) && s.guira_off != null) return s.guira_off < 0.3 ? "Majao" : "Derecho";
  return "Frei";
}

// Songteil-Regeln (Beispiel: Intro, Verse, Pre-Chorus, Chorus, Verse, Pre-Chorus, Chorus, Instrumental, Bridge, Chorus, Outro):
//  Majao = Chorus (gibt es kein Majao: die lauteren, mehrfach vorkommenden Derecho-Teile) | Mambo = Instrumental
//  Derecho direkt vor einem Chorus (max. 4 Phrasen, nicht der erste Teil nach dem Intro) = Pre-Chorus
//  Derecho nach dem 2. Chorus (nicht am Ende) = Bridge | übriges Derecho = Verse | Intro/Break/Outro bleiben
export function deriveStructure(S) {
  const secs = S.sections;
  for (const s of secs) {                                   // Songs im Format 4 (type/framework) übernehmen
    if (s.framework && !s.rhythm) { s.rhythm = s.type === "Mambo" ? "Mambo" : ["Intro", "Break", "Outro"].includes(s.type) && s.label !== "Derecho" && s.label !== "Majao" ? "Frei" : s.framework; if (s.type === "Mambo") s.type = "Instrumental"; }
    delete s.framework;
    if (!RHYTHMS.includes(s.rhythm)) s.rhythm = rhythmOf(s);
  }
  const raw = s => s.label, der = secs.filter(s => raw(s) === "Derecho"), hasMajao = secs.some(s => raw(s) === "Majao");
  const eMed = der.length ? der.reduce((a, s) => a + (s.energy ?? 1), 0) / der.length : 1;
  const loud = s => raw(s) === "Derecho" && (s.energy ?? 1) >= 1.08 * eMed, loudN = der.filter(loud).length;
  const isChorus = s => raw(s) === "Majao" || (!hasMajao && loudN >= 2 && loudN < der.length && loud(s));
  // Mit KI-Spuren (tools/stems_local.py) ist bekannt, wo gesungen wird (S.vocal: je Sekunde "1"/"0"): Teile ohne Gesang sind
  // Intro (am Anfang), Outro (am Ende) oder Instrumental; ein Anfang mit Gesang ist schon Strophe.
  const sung = s => { if (!S.vocal || s.start_time == null) return null; const a = Math.floor(s.start_time), b = Math.max(a + 1, Math.floor(s.end_time)); let n = 0; for (let i = a; i < b; i++) n += S.vocal[i] === "1"; return n / (b - a) >= 0.5; };
  let chorusSeen = 0, firstBody = true;
  secs.forEach((s, i) => {
    if (s.type && TYPES.includes(s.type)) { if (s.type === "Chorus") chorusSeen++; if (!["Intro", "Break"].includes(s.type)) firstBody = false; return; }   // schon (vom Nutzer) gesetzt
    const next = secs[i + 1];
    let type;
    if (isChorus(s)) { type = "Chorus"; chorusSeen++; firstBody = false; }
    else if (raw(s) === "Derecho") {
      if (next && isChorus(next) && !firstBody && s.n_phrases <= 4) type = "Pre-Chorus";
      else if (chorusSeen >= 2 && i < secs.length - 1 && next && raw(next) !== "Outro") type = "Bridge";
      else type = "Verse";
      firstBody = false;
    } else if (raw(s) === "Mambo") { type = "Instrumental"; firstBody = false; }
    else type = TYPES.includes(raw(s)) ? raw(s) : "Verse";
    const v = sung(s);
    if (v === false && type !== "Break") type = i === 0 ? "Intro" : i === secs.length - 1 ? "Outro" : "Instrumental";
    s.type = type;
  });
  // Zwei gleiche Teile hintereinander (gleicher Rhythmus, gleicher Songteil) sind ein Teil
  for (let i = secs.length - 1; i > 0; i--) {
    const a = secs[i - 1], b = secs[i]; if (a.rhythm !== b.rhythm || a.type !== b.type) continue;
    for (const k of ["end_beat", "end_time", "end_phrase"]) if (b[k] !== undefined) a[k] = b[k];
    a.n_phrases = (a.n_phrases || 0) + (b.n_phrases || 0); if (a.n_counts !== undefined) a.n_counts += b.n_counts || 0;
    secs.splice(i, 1);
  }
  return S;
}
