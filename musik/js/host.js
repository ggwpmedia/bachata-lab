// Umgebung der App. Standard: eigenständige Seite. In Bachata Lab setzt embed.js diese Werte, bevor app.js startet:
// Dort liegen alle Elemente in einem Shadow DOM, Suche und Song-Speicher laufen über das Konto.
export const host = {
  root: typeof document !== "undefined" ? document : null,   // hier sucht app.js seine Elemente (Seite oder Shadow DOM)
  base: "",                                                  // Ordner der Musik-App, relativ zur Seite (für demo/…)
  space: "",                                                 // Namensraum der Songs auf diesem Gerät (je Konto)
  request: null,                                             // (Pfad, Optionen) => Response; ersetzt api/… desselben Servers
  cloud: null,                                               // Song-Speicher mit der Schnittstelle von `cloud` in store.js (account.js)
  visible: () => true,                                       // wird die Musik-Ansicht gerade gezeigt?
  onView: () => {},                                          // meldet die Ansicht: "home" | "live" | "song"
  onPlay: () => {},                                          // meldet { title, artist, playing } des geöffneten Songs, null = keiner
};
// Gerätespeicher (localStorage) im Namensraum des Kontos
export const device = {
  get(k, d) { try { const v = localStorage.getItem(host.space + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(host.space + k, JSON.stringify(v)); return true; } catch { return false; } },
};
// Merkzettel { Song-ID: Stand des letzten Hochladens } - spart unnötige Übertragungen
export const marks = { all: () => device.get("cloudIds", {}), set(id, v) { const k = marks.all(); if (v) k[id] = v; else delete k[id]; device.set("cloudIds", k); } };
